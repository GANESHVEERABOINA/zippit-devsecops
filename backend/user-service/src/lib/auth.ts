import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { jwtVerify, decodeJwt, importSPKI, type KeyLike } from 'jose';
import type { AppConfig } from '../config/env.js';
import { ForbiddenError, UnauthorizedError } from './errors.js';

export interface AccessTokenClaims {
  sub: string;
  role: 'CUSTOMER' | 'ADMIN' | 'STORE_OWNER' | 'DELIVERY_PARTNER';
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'SUSPENDED';
  mfaVerified: boolean;
  email: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AccessTokenClaims;
    callerService?: string;
    requestId: string;
    correlationId: string;
  }
}

export interface AuthVerifier {
  verifyUserToken: (token: string) => Promise<AccessTokenClaims>;
  verifyServiceToken: (token: string, expectedAudience: string) => Promise<{ callerService: string }>;
}

function detectAlg(pem: string): 'RS256' | 'EdDSA' {
  return pem.length < 400 ? 'EdDSA' : 'RS256';
}

export async function createAuthVerifier(config: AppConfig): Promise<AuthVerifier> {
  const userKeys = new Map<string, KeyLike>();
  userKeys.set('default', await importSPKI(config.jwtPublicKey, detectAlg(config.jwtPublicKey)));
  for (const [kid, pem] of Object.entries(config.jwtAdditionalPublicKeys)) {
    userKeys.set(kid, await importSPKI(pem, detectAlg(pem)));
  }

  const serviceKeys = new Map<string, KeyLike>();
  for (const [svc, pem] of Object.entries(config.internalServicePublicKeys)) {
    serviceKeys.set(svc, await importSPKI(pem, detectAlg(pem)));
  }

  return {
    async verifyUserToken(token) {
      const { payload } = await jwtVerify(
        token,
        async (header) => (header.kid ? userKeys.get(header.kid) : undefined) ?? userKeys.get('default')!,
        { issuer: config.jwtIssuer, audience: config.jwtAudience, algorithms: ['RS256', 'EdDSA'] },
      );
      return {
        sub: String(payload.sub),
        role: payload.role as AccessTokenClaims['role'],
        status: payload.status as AccessTokenClaims['status'],
        mfaVerified: Boolean(payload.mfaVerified),
        email: String(payload.email ?? ''),
      };
    },
    async verifyServiceToken(token, expectedAudience) {
      const decoded = decodeJwt(token);
      const { payload } = await jwtVerify(
        token,
        async (header) => {
          const caller = typeof header.kid === 'string' ? header.kid : String(decoded.sub ?? '');
          const pub = serviceKeys.get(caller);
          if (!pub) throw new Error(`Untrusted caller: ${caller}`);
          return pub;
        },
        { issuer: 'zippit-internal', audience: expectedAudience, algorithms: ['RS256', 'EdDSA'] },
      );
      return { callerService: String(payload.sub) };
    },
  };
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const reqId = req.header('x-request-id');
  const corrId = req.header('x-correlation-id');
  req.requestId = reqId && reqId.length <= 128 ? reqId : crypto.randomUUID();
  req.correlationId = corrId && corrId.length <= 128 ? corrId : req.requestId;
  res.setHeader('X-Request-Id', req.requestId);
  res.setHeader('X-Correlation-Id', req.correlationId);
  next();
}

export function requireUserAuth(verifier: AuthVerifier) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      next(new UnauthorizedError());
      return;
    }
    try {
      const claims = await verifier.verifyUserToken(header.slice(7).trim());
      if (claims.status === 'SUSPENDED') {
        next(new ForbiddenError('Account is suspended'));
        return;
      }
      if (claims.role === 'ADMIN' && !claims.mfaVerified) {
        next(new ForbiddenError('Admin MFA verification required'));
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
    if (!req.auth || !roles.includes(req.auth.role)) {
      next(new ForbiddenError('Insufficient role privileges'));
      return;
    }
    next();
  };
}

export function requireInternalCaller(verifier: AuthVerifier, serviceName: string, allowed: string[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = req.header('x-service-token');
    if (!token) {
      next(new UnauthorizedError('Missing X-Service-Token'));
      return;
    }
    try {
      const { callerService } = await verifier.verifyServiceToken(token, serviceName);
      if (!allowed.includes(callerService)) {
        next(new ForbiddenError(`Caller '${callerService}' not permitted`));
        return;
      }
      req.callerService = callerService;
      next();
    } catch {
      next(new UnauthorizedError('Invalid X-Service-Token'));
    }
  };
}
