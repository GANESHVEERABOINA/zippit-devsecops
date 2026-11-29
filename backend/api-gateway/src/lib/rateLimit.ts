import type { Request, Response, NextFunction } from 'express';
import { Redis } from 'ioredis';

export interface RateLimiterStore {
  increment(key: string, windowMs: number): Promise<{ count: number; resetEpochMs: number }>;
  isRedisUp(): boolean;
  close(): Promise<void>;
}

export function createRateLimiterStore(redisUrl?: string): RateLimiterStore {
  const memory = new Map<string, { count: number; resetEpochMs: number }>();
  const MAX_MEM_KEYS = 10_000;
  let redis: Redis | null = null;
  let redisReady = false;

  if (redisUrl) {
    redis = new Redis(redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: true });
    redis.on('ready', () => { redisReady = true; });
    redis.on('error', () => { redisReady = false; });
    redis.on('close', () => { redisReady = false; });
    void redis.connect().catch(() => { redisReady = false; });
  }

  function memoryIncrement(key: string, windowMs: number) {
    const now = Date.now();
    const existing = memory.get(key);
    if (!existing || existing.resetEpochMs <= now) {
      if (memory.size >= MAX_MEM_KEYS) {
        const firstKey = memory.keys().next().value;
        if (firstKey) memory.delete(firstKey);
      }
      const next = { count: 1, resetEpochMs: now + windowMs };
      memory.set(key, next);
      return next;
    }
    existing.count += 1;
    return existing;
  }

  return {
    async increment(key: string, windowMs: number) {
      if (redis && redisReady) {
        try {
          const count = await redis.incr(`zippit:rl:${key}`);
          if (count === 1) await redis.pexpire(`zippit:rl:${key}`, windowMs);
          const ttl = await redis.pttl(`zippit:rl:${key}`);
          return { count, resetEpochMs: Date.now() + (ttl > 0 ? ttl : windowMs) };
        } catch {
          redisReady = false;
        }
      }
      return memoryIncrement(key, windowMs);
    },
    isRedisUp: () => redisReady,
    close: async () => {
      if (redis) await redis.quit().catch(() => {});
    },
  };
}

export function rateLimitMiddleware(
  store: RateLimiterStore,
  opts: { scope: string; windowMs: number; max: number },
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || 'unknown';
    const userKey = req.auth?.sub ? `u:${req.auth.sub}` : `ip:${ip}`;
    const { count, resetEpochMs } = await store.increment(`${opts.scope}:${userKey}`, opts.windowMs);
    res.setHeader('X-RateLimit-Limit', String(opts.max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, opts.max - count)));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(resetEpochMs / 1000)));
    if (count > opts.max) {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please slow down and retry shortly.',
          correlationId: req.correlationId,
        },
      });
      return;
    }
    next();
  };
}
