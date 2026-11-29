import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../lib/errors.js';
import type { AuthService } from '../services/auth.service.js';
import type { JwtKeyManager } from '../lib/crypto.js';
import type { AppConfig } from '../config/env.js';
import { rateLimitMiddleware, type RateLimiterStore } from '../lib/rateLimit.js';
import { requireRoles, requireUserAuth } from '../middleware/auth.middleware.js';
import crypto from 'node:crypto';

const registerSchema = z.object({
  email: z.string().email().max(255),
  phone: z
    .string()
    .regex(/^\+?[0-9]{10,15}$/)
    .optional(),
  fullName: z.string().min(2).max(120),
  password: z.string().min(8).max(128),
  // Strictly forbid ADMIN in public registration schema too
  role: z.enum(['CUSTOMER', 'STORE_OWNER', 'DELIVERY_PARTNER']).default('CUSTOMER'),
});

const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
});

const mfaVerifySchema = z.object({
  mfaChallengeToken: z.string().min(10),
  totpCode: z.string().regex(/^\d{6}$/),
});

const statusUpdateSchema = z.object({
  status: z.enum(['ACTIVE', 'PENDING_APPROVAL', 'SUSPENDED']),
  reason: z.string().max(300).optional(),
});

const REFRESH_COOKIE_NAME = 'zippit_refresh';
const CSRF_COOKIE_NAME = 'zippit_csrf';

function setSessionCookies(res: Response, refreshToken: string, config: AppConfig): void {
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/api/v1/auth',
    maxAge: config.jwtRefreshTtlSeconds * 1000,
  });
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: config.jwtRefreshTtlSeconds * 1000,
  });
}

function clearSessionCookies(res: Response, config: AppConfig): void {
  res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/v1/auth', secure: config.cookieSecure, sameSite: 'lax' });
  res.clearCookie(CSRF_COOKIE_NAME, { path: '/', secure: config.cookieSecure, sameSite: 'lax' });
}

export function createAuthRouter(
  authService: AuthService,
  keyManager: JwtKeyManager,
  rateLimiter: RateLimiterStore,
  config: AppConfig,
): Router {
  const router = Router();

  router.get('/.well-known/jwks.json', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await keyManager.getJwks());
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/register',
    rateLimitMiddleware(rateLimiter, 'auth_register', 10, 60),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (req.body && typeof req.body === 'object' && 'role' in req.body && req.body.role === 'ADMIN') {
          throw new ForbiddenError('Public registration cannot grant administrator privileges', 'ADMIN_REGISTRATION_FORBIDDEN');
        }
        const parsed = registerSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError('Invalid registration payload', parsed.error.flatten());
        }
        const user = await authService.register(parsed.data, req.correlationId, req.ip);
        res.status(201).json({ user });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/login',
    rateLimitMiddleware(rateLimiter, 'auth_login', 15, 60),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError('Invalid login credentials format', parsed.error.flatten());
        }
        const result = await authService.login({
          email: parsed.data.email,
          password: parsed.data.password,
          ipAddress: req.ip,
          userAgent: req.header('user-agent'),
          correlationId: req.correlationId,
        });
        if (result.mfaRequired) {
          res.status(200).json({
            mfaRequired: true,
            mfaChallengeToken: result.mfaChallengeToken,
            user: result.user,
          });
          return;
        }
        if (result.refreshToken) {
          setSessionCookies(res, result.refreshToken, config);
        }
        res.status(200).json({
          mfaRequired: false,
          accessToken: result.accessToken,
          user: result.user,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/mfa/verify',
    rateLimitMiddleware(rateLimiter, 'auth_mfa', 10, 60),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = mfaVerifySchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError('Invalid MFA payload', parsed.error.flatten());
        }
        const result = await authService.verifyAdminMfa({
          challengeToken: parsed.data.mfaChallengeToken,
          totpCode: parsed.data.totpCode,
          correlationId: req.correlationId,
          ipAddress: req.ip,
          userAgent: req.header('user-agent'),
        });
        if (result.refreshToken) {
          setSessionCookies(res, result.refreshToken, config);
        }
        res.status(200).json({
          accessToken: result.accessToken,
          user: result.user,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/refresh',
    rateLimitMiddleware(rateLimiter, 'auth_refresh', 30, 60),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
        const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
        const csrfHeader = req.header('x-csrf-token');
        if (cookieToken && (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader)) {
          throw new ForbiddenError('CSRF validation failed', 'CSRF_MISMATCH');
        }
        const rawBodyToken =
          req.body && typeof req.body === 'object' && typeof (req.body as { refreshToken?: unknown }).refreshToken === 'string'
            ? (req.body as { refreshToken: string }).refreshToken
            : undefined;
        const token = cookieToken || rawBodyToken;
        if (!token) {
          throw new UnauthorizedError('Refresh token required');
        }
        const result = await authService.rotateRefreshToken({
          refreshToken: token,
          correlationId: req.correlationId,
          ipAddress: req.ip,
          userAgent: req.header('user-agent'),
        });
        if (result.refreshToken) {
          setSessionCookies(res, result.refreshToken, config);
        }
        res.status(200).json({
          accessToken: result.accessToken,
          user: result.user,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post('/logout', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
      const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
      const csrfHeader = req.header('x-csrf-token');
      if (cookieToken && csrfCookie && csrfHeader && csrfCookie !== csrfHeader) {
        throw new ForbiddenError('CSRF validation failed', 'CSRF_MISMATCH');
      }
      await authService.logout(cookieToken, req.auth?.sub, req.correlationId);
      clearSessionCookies(res, config);
      res.status(200).json({ loggedOut: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireUserAuth(keyManager), (req: Request, res: Response) => {
    res.json({ user: req.auth });
  });

  router.post(
    '/mfa/rotate',
    requireUserAuth(keyManager),
    requireRoles('ADMIN'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const result = await authService.rotateMfaSecret(req.auth!.sub, req.correlationId);
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/users',
    requireUserAuth(keyManager),
    requireRoles('ADMIN'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const roleParam = typeof req.query.role === 'string' ? req.query.role : undefined;
        const allowedRoles = new Set(['CUSTOMER', 'ADMIN', 'STORE_OWNER', 'DELIVERY_PARTNER']);
        const role = roleParam && allowedRoles.has(roleParam) ? (roleParam as 'CUSTOMER' | 'ADMIN' | 'STORE_OWNER' | 'DELIVERY_PARTNER') : undefined;
        const page = Number(req.query.page ?? 1);
        const limit = Number(req.query.limit ?? 50);
        res.json(await authService.listUsers(role, page, limit));
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/admin/users/:id/status',
    requireUserAuth(keyManager),
    requireRoles('ADMIN'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const idCheck = z.string().uuid().safeParse(req.params.id);
        if (!idCheck.success) throw new ValidationError('Invalid user ID');
        const parsed = statusUpdateSchema.safeParse(req.body);
        if (!parsed.success) throw new ValidationError('Invalid status update payload', parsed.error.flatten());
        const updated = await authService.updateAccountStatus({
          targetUserId: idCheck.data,
          status: parsed.data.status,
          actorUserId: req.auth!.sub,
          correlationId: req.correlationId,
          reason: parsed.data.reason,
        });
        res.json({ user: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/audit-logs',
    requireUserAuth(keyManager),
    requireRoles('ADMIN'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const page = Number(req.query.page ?? 1);
        const limit = Number(req.query.limit ?? 50);
        res.json(await authService.listAuditLogs(page, limit));
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
