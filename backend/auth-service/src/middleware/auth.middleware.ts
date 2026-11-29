import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { ForbiddenError, UnauthorizedError } from '../lib/errors.js';
import type { AccessTokenClaims, JwtKeyManager } from '../lib/crypto.js';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AccessTokenClaims;
    callerService?: string;
    requestId: string;
    correlationId: string;
  }
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incomingReqId = req.header('x-request-id');
  const incomingCorrId = req.header('x-correlation-id');
  req.requestId = incomingReqId && incomingReqId.length <= 128 ? incomingReqId : crypto.randomUUID();
  req.correlationId = incomingCorrId && incomingCorrId.length <= 128 ? incomingCorrId : req.requestId;
  res.setHeader('X-Request-Id', req.requestId);
  res.setHeader('X-Correlation-Id', req.correlationId);
  next();
}

export function requireUserAuth(keyManager: JwtKeyManager, options?: { requireMfaForAdmin?: boolean }) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next(new UnauthorizedError('Missing bearer token'));
      return;
    }
    const token = authHeader.slice(7).trim();
    try {
      const claims = await keyManager.verifyAccessToken(token);
      if (claims.status === 'SUSPENDED') {
        next(new ForbiddenError('Account is suspended', 'ACCOUNT_SUSPENDED'));
        return;
      }
      if ((options?.requireMfaForAdmin ?? true) && claims.role === 'ADMIN' && !claims.mfaVerified) {
        next(new ForbiddenError('Administrator MFA verification required', 'MFA_REQUIRED'));
        return;
      }
      req.auth = claims;
      next();
    } catch {
      next(new UnauthorizedError('Invalid or expired access token'));
    }
  };
}

export function requireRoles(...roles: AccessTokenClaims['role'][]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(new ForbiddenError('Insufficient role privileges'));
      return;
    }
    next();
  };
}

export function requireInternalServiceAuth(
  keyManager: JwtKeyManager,
  serviceName: string,
  allowedCallers: string[],
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const serviceToken = req.header('x-service-token');
    if (!serviceToken) {
      next(new UnauthorizedError('Missing internal service identity token', 'MISSING_SERVICE_TOKEN'));
      return;
    }
    try {
      const { callerService } = await keyManager.verifyServiceToken(serviceToken, serviceName);
      if (!allowedCallers.includes(callerService)) {
        next(new ForbiddenError(`Caller service '${callerService}' is not authorized`));
        return;
      }
      req.callerService = callerService;
      next();
    } catch {
      next(new UnauthorizedError('Invalid internal service token', 'INVALID_SERVICE_TOKEN'));
    }
  };
}
