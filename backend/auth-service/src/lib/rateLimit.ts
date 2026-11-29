import { Redis } from 'ioredis';
import type { Request, Response, NextFunction } from 'express';
import type { Logger } from 'pino';
import { TooManyRequestsError } from './errors.js';

const MAX_ONCE_ENTRIES = 10_000;

function consumeOnceInMemory(cache: Map<string, number>, key: string, ttlSeconds: number): boolean {
  const now = Date.now();
  const existing = cache.get(key);
  if (existing !== undefined && existing > now) {
    return false;
  }
  if (cache.size >= MAX_ONCE_ENTRIES) {
    for (const [k, exp] of cache.entries()) {
      if (exp <= now) cache.delete(k);
      if (cache.size < MAX_ONCE_ENTRIES) break;
    }
    if (cache.size >= MAX_ONCE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
  }
  cache.set(key, now + Math.max(1, Math.ceil(ttlSeconds)) * 1000);
  return true;
}

function isConsumedInMemory(cache: Map<string, number>, key: string): boolean {
  const exp = cache.get(key);
  if (exp === undefined) return false;
  if (exp <= Date.now()) {
    cache.delete(key);
    return false;
  }
  return true;
}

export interface RateLimiterStore {
  consume: (key: string, limit: number, windowSeconds: number) => Promise<{ allowed: boolean; remaining: number }>;
  consumeOnce: (key: string, ttlSeconds: number) => Promise<boolean>;
  isConsumed: (key: string) => Promise<boolean>;
  ping: () => Promise<boolean>;
  close: () => Promise<void>;
}

class InMemoryWindowLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  consume(key: string, limit: number, windowSeconds: number): { allowed: boolean; remaining: number } {
    const now = Date.now();
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      // Bound map growth during abuse spikes
      if (this.buckets.size > 10_000) {
        const firstKey = this.buckets.keys().next().value;
        if (firstKey) this.buckets.delete(firstKey);
      }
      return { allowed: true, remaining: Math.max(0, limit - 1) };
    }
    existing.count += 1;
    return {
      allowed: existing.count <= limit,
      remaining: Math.max(0, limit - existing.count),
    };
  }
}

export function createRateLimiterStore(redisUrl: string | undefined, logger: Logger): RateLimiterStore {
  const memoryFallback = new InMemoryWindowLimiter();
  const onceFallback = new Map<string, number>();
  if (!redisUrl) {
    return {
      consume: async (key, limit, windowSeconds) => memoryFallback.consume(key, limit, windowSeconds),
      consumeOnce: async (key, ttlSeconds) => consumeOnceInMemory(onceFallback, key, ttlSeconds),
      isConsumed: async (key) => isConsumedInMemory(onceFallback, key),
      ping: async () => false,
      close: async () => {},
    };
  }

  const redis = new Redis(redisUrl, {
    keyPrefix: 'zippit:auth:rl:',
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });

  redis.on('error', (err) => {
    logger.warn({ err: err.message }, 'Redis rate-limiter warning; fallback active if disconnected');
  });

  return {
    async consume(key, limit, windowSeconds) {
      try {
        if (redis.status !== 'ready') {
          await redis.connect().catch(() => {});
        }
        const tx = redis.multi();
        tx.incr(key);
        tx.expire(key, windowSeconds, 'NX');
        const results = await tx.exec();
        const count = Number(results?.[0]?.[1] ?? 0);
        if (count > 0) {
          return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
        }
      } catch {
        // Security-sensitive rate limits must NOT open unrestricted during Redis outages:
        // tighten fallback cap to 50% of normal limit or at least 3 requests.
      }
      const fallbackCap = Math.max(3, Math.ceil(limit * 0.5));
      return memoryFallback.consume(`fallback:${key}`, fallbackCap, windowSeconds);
    },
    async ping() {
      try {
        const res = await Promise.race([
          redis.ping(),
          new Promise<string>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1000)),
        ]);
        return res === 'PONG';
      } catch {
        return false;
      }
    },
    async consumeOnce(key, ttlSeconds) {
      const ttl = Math.max(1, Math.ceil(ttlSeconds));
      const redisKey = `zippit:once:${key}`;
      try {
        const result = await redis.set(redisKey, '1', 'EX', ttl, 'NX');
        return result === 'OK';
      } catch (err) {
        logger.warn({ err, key }, 'Redis consumeOnce failed; falling back to memory store');
        return consumeOnceInMemory(onceFallback, key, ttl);
      }
    },
    async isConsumed(key) {
      const redisKey = `zippit:once:${key}`;
      try {
        const exists = await redis.exists(redisKey);
        return exists === 1;
      } catch (err) {
        logger.warn({ err, key }, 'Redis isConsumed failed; falling back to memory store');
        return isConsumedInMemory(onceFallback, key);
      }
    },
    async close() {
      await redis.quit().catch(() => redis.disconnect());
    },
  };
}

export function rateLimitMiddleware(
  store: RateLimiterStore,
  scope: string,
  limit: number,
  windowSeconds: number,
) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ip = req.ip || 'unknown';
    const result = await store.consume(`${scope}:${ip}`, limit, windowSeconds);
    res.setHeader('X-RateLimit-Limit', String(limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    if (!result.allowed) {
      next(new TooManyRequestsError('Too many attempts. Please try again later.'));
      return;
    }
    next();
  };
}
