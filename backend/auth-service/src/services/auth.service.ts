import crypto from 'node:crypto';
import type { PrismaClient, UserRole, AccountStatus, AuditOutcome } from '@prisma/client';
import type { Logger } from 'pino';
import type { AppConfig } from '../config/env.js';
import {
  decryptSecret,
  dummyPasswordVerify,
  encryptSecret,
  generateBase32Secret,
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  verifyPassword,
  verifyTotpCode,
  type JwtKeyManager,
} from '../lib/crypto.js';
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../lib/errors.js';
import type { ServiceMetrics } from '../lib/metrics.js';

export type PublicRegisterRole = 'CUSTOMER' | 'STORE_OWNER' | 'DELIVERY_PARTNER';

export interface RegisterInput {
  email: string;
  phone?: string;
  fullName: string;
  password: string;
  role: PublicRegisterRole;
}

export interface LoginInput {
  email: string;
  password: string;
  ipAddress?: string;
  userAgent?: string;
  correlationId: string;
}

export interface AuthTokensResult {
  mfaRequired: boolean;
  mfaChallengeToken?: string;
  accessToken?: string;
  refreshToken?: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    role: UserRole;
    status: AccountStatus;
    mfaEnabled: boolean;
  };
}

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export interface MfaReplayStore {
  consumeOnce: (key: string, ttlSeconds: number) => Promise<boolean>;
  isConsumed: (key: string) => Promise<boolean>;
}

export class AuthService {
  private readonly fallbackReplayCache = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: AppConfig,
    private readonly keys: JwtKeyManager,
    private readonly metrics: ServiceMetrics,
    private readonly logger: Logger,
    private readonly replayStore?: MfaReplayStore,
  ) {}

  private async isReplayConsumed(key: string): Promise<boolean> {
    if (this.replayStore) return this.replayStore.isConsumed(key);
    const exp = this.fallbackReplayCache.get(key);
    if (exp === undefined) return false;
    if (exp <= Date.now()) {
      this.fallbackReplayCache.delete(key);
      return false;
    }
    return true;
  }

  private async consumeReplayOnce(key: string, ttlSeconds: number): Promise<boolean> {
    if (this.replayStore) return this.replayStore.consumeOnce(key, ttlSeconds);
    const now = Date.now();
    const exp = this.fallbackReplayCache.get(key);
    if (exp !== undefined && exp > now) return false;
    if (this.fallbackReplayCache.size >= 10_000) {
      for (const [k, e] of this.fallbackReplayCache.entries()) {
        if (e <= now) this.fallbackReplayCache.delete(k);
        if (this.fallbackReplayCache.size < 10_000) break;
      }
    }
    this.fallbackReplayCache.set(key, now + Math.max(1, Math.ceil(ttlSeconds)) * 1000);
    return true;
  }

  private async writeAudit(params: {
    actorUserId?: string;
    actorRole?: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    outcome: AuditOutcome;
    correlationId: string;
    ipAddress?: string;
    details?: Record<string, unknown>;
  }): Promise<void> {
    await this.prisma.securityAuditLog.create({
      data: {
        actorUserId: params.actorUserId ?? null,
        actorRole: params.actorRole ?? null,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId ?? null,
        outcome: params.outcome,
        correlationId: params.correlationId,
        ipAddress: params.ipAddress ?? null,
        details: params.details ? (params.details as object) : undefined,
      },
    });
  }

  private async issueSession(
    user: {
      id: string;
      email: string;
      fullName: string;
      role: UserRole;
      status: AccountStatus;
      mfaEnabled: boolean;
    },
    mfaVerified: boolean,
    meta: { familyId?: string; ipAddress?: string; userAgent?: string },
  ): Promise<AuthTokensResult> {
    const accessToken = await this.keys.signAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      mfaVerified,
    });
    const refreshToken = generateOpaqueToken(48);
    const refreshHash = hashOpaqueToken(refreshToken);
    const expiresAt = new Date(Date.now() + this.config.jwtRefreshTtlSeconds * 1000);
    const familyId = meta.familyId ?? crypto.randomUUID();

    await this.prisma.refreshToken.create({
      data: {
        id: crypto.randomUUID(),
        userId: user.id,
        tokenHash: refreshHash,
        familyId,
        expiresAt,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });

    return {
      mfaRequired: false,
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        status: user.status,
        mfaEnabled: user.mfaEnabled,
      },
    };
  }

  async register(input: RegisterInput, correlationId: string, ipAddress?: string): Promise<AuthTokensResult['user']> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      await this.writeAudit({
        action: 'AUTH_REGISTER',
        resourceType: 'user',
        outcome: 'FAILURE',
        correlationId,
        ipAddress,
        details: { reason: 'duplicate_email' },
      });
      throw new ConflictError('An account with these details already exists', 'ACCOUNT_EXISTS');
    }

    if (input.phone) {
      const existingPhone = await this.prisma.user.findUnique({ where: { phone: input.phone } });
      if (existingPhone) {
        throw new ConflictError('An account with these details already exists', 'ACCOUNT_EXISTS');
      }
    }

    const passwordHash = await hashPassword(input.password);
    const status: AccountStatus = input.role === 'CUSTOMER' ? 'ACTIVE' : 'PENDING_APPROVAL';
    const userId = crypto.randomUUID();
    const eventId = crypto.randomUUID();

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          id: userId,
          email: normalizedEmail,
          phone: input.phone ?? null,
          fullName: input.fullName.trim(),
          passwordHash,
          role: input.role,
          status,
          mfaEnabled: false,
        },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId,
          eventType: 'user.created',
          eventVersion: '1.0',
          correlationId,
          payload: {
            userId: user.id,
            role: user.role,
            status: user.status,
            fullName: user.fullName,
            email: user.email,
          },
        },
      });
      await tx.securityAuditLog.create({
        data: {
          actorUserId: user.id,
          actorRole: user.role,
          action: 'AUTH_REGISTER',
          resourceType: 'user',
          resourceId: user.id,
          outcome: 'SUCCESS',
          correlationId,
          ipAddress: ipAddress ?? null,
          details: { role: user.role, status: user.status },
        },
      });
      return user;
    });

    this.metrics.authOperationsTotal.inc({ operation: 'register', outcome: 'success' });

    return {
      id: created.id,
      email: created.email,
      fullName: created.fullName,
      role: created.role,
      status: created.status,
      mfaEnabled: created.mfaEnabled,
    };
  }

  async login(input: LoginInput): Promise<AuthTokensResult> {
    const email = input.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user) {
      await dummyPasswordVerify(input.password);
      this.metrics.authOperationsTotal.inc({ operation: 'login', outcome: 'failure' });
      await this.writeAudit({
        action: 'AUTH_LOGIN',
        resourceType: 'user',
        outcome: 'FAILURE',
        correlationId: input.correlationId,
        ipAddress: input.ipAddress,
        details: { reason: 'invalid_credentials' },
      });
      throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      this.metrics.authOperationsTotal.inc({ operation: 'login', outcome: 'locked' });
      await this.writeAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'AUTH_LOGIN',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'DENIED',
        correlationId: input.correlationId,
        ipAddress: input.ipAddress,
        details: { reason: 'account_locked' },
      });
      throw new UnauthorizedError('Account temporarily locked due to failed attempts', 'ACCOUNT_LOCKED');
    }

    const passwordOk = await verifyPassword(user.passwordHash, input.password);
    if (!passwordOk) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockedUntil: shouldLock ? new Date(Date.now() + LOCKOUT_DURATION_MS) : null,
        },
      });
      this.metrics.authOperationsTotal.inc({ operation: 'login', outcome: 'failure' });
      await this.writeAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'AUTH_LOGIN',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'FAILURE',
        correlationId: input.correlationId,
        ipAddress: input.ipAddress,
        details: { failedAttempts: nextAttempts, locked: shouldLock },
      });
      throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    if (user.status === 'SUSPENDED') {
      await this.writeAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'AUTH_LOGIN',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'DENIED',
        correlationId: input.correlationId,
        ipAddress: input.ipAddress,
        details: { reason: 'suspended' },
      });
      throw new ForbiddenError('Account is suspended', 'ACCOUNT_SUSPENDED');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });

    if (user.role === 'ADMIN') {
      if (!user.mfaEnabled || !user.mfaSecretEncrypted) {
        throw new ForbiddenError('Administrator MFA must be provisioned prior to login', 'MFA_NOT_CONFIGURED');
      }
      const mfaChallengeToken = await this.keys.signMfaChallengeToken(user.id);
      this.metrics.authOperationsTotal.inc({ operation: 'login_mfa_challenge', outcome: 'success' });
      return {
        mfaRequired: true,
        mfaChallengeToken,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          status: user.status,
          mfaEnabled: user.mfaEnabled,
        },
      };
    }

    const session = await this.issueSession(user, false, {
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
    });
    this.metrics.authOperationsTotal.inc({ operation: 'login', outcome: 'success' });
    await this.writeAudit({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'SUCCESS',
      correlationId: input.correlationId,
      ipAddress: input.ipAddress,
    });
    return session;
  }

  async verifyAdminMfa(params: {
    challengeToken: string;
    totpCode: string;
    correlationId: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthTokensResult> {
    let userId: string;
    let challengeJti: string | undefined;
    let challengeExp: number | undefined;
    try {
      ({ sub: userId, jti: challengeJti, exp: challengeExp } = await this.keys.verifyMfaChallengeToken(params.challengeToken));
    } catch {
      throw new UnauthorizedError('Invalid or expired MFA challenge token', 'INVALID_MFA_CHALLENGE');
    }

    const challengeKey = `mfa:challenge:${challengeJti ?? `${userId}:${params.challengeToken.slice(-24)}`}`;
    if (await this.isReplayConsumed(challengeKey)) {
      throw new UnauthorizedError('MFA challenge token has already been used', 'INVALID_MFA_CHALLENGE');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role !== 'ADMIN' || user.status !== 'ACTIVE' || !user.mfaSecretEncrypted) {
      throw new ForbiddenError('MFA verification rejected');
    }

    const secret = decryptSecret(user.mfaSecretEncrypted, this.config.mfaEncryptionKey);
    const normalizedTotp = params.totpCode.trim();
    const challengeTtl = challengeExp ? Math.max(30, challengeExp - Math.floor(Date.now() / 1000) + 5) : 300;
    const valid = verifyTotpCode(secret, normalizedTotp);
    if (valid) {
      // Prevent reusing a TOTP code already accepted within the 90s drift window
      const totpFresh = await this.consumeReplayOnce(`mfa:totp:${user.id}:${normalizedTotp}`, 95);
      if (!totpFresh) {
        throw new UnauthorizedError(
          'MFA verification code has already been used; wait for a new code',
          'MFA_CODE_REUSED',
        );
      }
      // Consume challenge token atomically so concurrent or subsequent replays fail
      const challengeFresh = await this.consumeReplayOnce(challengeKey, challengeTtl);
      if (!challengeFresh) {
        throw new UnauthorizedError('MFA challenge token has already been used', 'INVALID_MFA_CHALLENGE');
      }
    }
    if (!valid) {
      this.metrics.authOperationsTotal.inc({ operation: 'mfa_verify', outcome: 'failure' });
      await this.writeAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: 'ADMIN_MFA_VERIFY',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'FAILURE',
        correlationId: params.correlationId,
        ipAddress: params.ipAddress,
      });
      throw new UnauthorizedError('Invalid MFA verification code', 'INVALID_MFA_CODE');
    }

    this.metrics.authOperationsTotal.inc({ operation: 'mfa_verify', outcome: 'success' });
    await this.writeAudit({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'ADMIN_MFA_VERIFY',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'SUCCESS',
      correlationId: params.correlationId,
      ipAddress: params.ipAddress,
    });

    return this.issueSession(user, true, {
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    });
  }

  async rotateMfaSecret(userId: string, correlationId: string): Promise<{ otpauthUri: string; base32Secret: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundError('User not found');
    const secret = generateBase32Secret(20);
    const encrypted = encryptSecret(secret, this.config.mfaEncryptionKey);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { mfaEnabled: true, mfaSecretEncrypted: encrypted },
    });
    await this.writeAudit({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'ADMIN_MFA_ROTATE',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'SUCCESS',
      correlationId,
    });
    const issuer = encodeURIComponent('Zippit Admin');
    const label = encodeURIComponent(`Zippit Admin:${user.email}`);
    return {
      base32Secret: secret,
      otpauthUri: `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`,
    };
  }

  async rotateRefreshToken(params: {
    refreshToken: string;
    correlationId: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<AuthTokensResult> {
    const tokenHash = hashOpaqueToken(params.refreshToken);
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!record) {
      throw new UnauthorizedError('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
    }

    if (record.revokedAt) {
      // Reuse detection: revoke entire token family immediately
      await this.prisma.refreshToken.updateMany({
        where: { familyId: record.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.metrics.authOperationsTotal.inc({ operation: 'refresh_reuse_detected', outcome: 'revoked' });
      this.logger.warn({ userId: record.userId, familyId: record.familyId, correlationId: params.correlationId }, 'Refresh token reuse detected; family revoked');
      await this.writeAudit({
        actorUserId: record.userId,
        actorRole: record.user.role,
        action: 'REFRESH_TOKEN_REUSE',
        resourceType: 'refresh_token',
        resourceId: record.familyId,
        outcome: 'DENIED',
        correlationId: params.correlationId,
        ipAddress: params.ipAddress,
      });
      throw new UnauthorizedError('Refresh token reuse detected; session revoked', 'TOKEN_REUSE_DETECTED');
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedError('Refresh token expired', 'REFRESH_TOKEN_EXPIRED');
    }

    if (record.user.status === 'SUSPENDED') {
      throw new ForbiddenError('Account is suspended', 'ACCOUNT_SUSPENDED');
    }

    const newRefreshToken = generateOpaqueToken(48);
    const newHash = hashOpaqueToken(newRefreshToken);
    const newId = crypto.randomUUID();
    const newExpiresAt = new Date(Date.now() + this.config.jwtRefreshTtlSeconds * 1000);

    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.update({
        where: { id: record.id },
        data: { revokedAt: new Date(), replacedById: newId },
      });
      await tx.refreshToken.create({
        data: {
          id: newId,
          userId: record.userId,
          tokenHash: newHash,
          familyId: record.familyId,
          expiresAt: newExpiresAt,
          ipAddress: params.ipAddress ?? null,
          userAgent: params.userAgent ?? null,
        },
      });
    });

    const accessToken = await this.keys.signAccessToken({
      sub: record.user.id,
      email: record.user.email,
      role: record.user.role,
      status: record.user.status,
      mfaVerified: record.user.role === 'ADMIN',
    });

    this.metrics.authOperationsTotal.inc({ operation: 'refresh_rotate', outcome: 'success' });

    return {
      mfaRequired: false,
      accessToken,
      refreshToken: newRefreshToken,
      user: {
        id: record.user.id,
        email: record.user.email,
        fullName: record.user.fullName,
        role: record.user.role,
        status: record.user.status,
        mfaEnabled: record.user.mfaEnabled,
      },
    };
  }

  async logout(refreshToken: string | undefined, userId: string | undefined, correlationId: string): Promise<void> {
    if (refreshToken) {
      const tokenHash = hashOpaqueToken(refreshToken);
      const record = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
      if (record) {
        await this.prisma.refreshToken.updateMany({
          where: { familyId: record.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    } else if (userId) {
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    this.metrics.authOperationsTotal.inc({ operation: 'logout', outcome: 'success' });
    await this.writeAudit({
      actorUserId: userId,
      action: 'AUTH_LOGOUT',
      resourceType: 'session',
      outcome: 'SUCCESS',
      correlationId,
    });
  }

  async updateAccountStatus(params: {
    targetUserId: string;
    status: AccountStatus;
    actorUserId: string;
    correlationId: string;
    reason?: string;
  }) {
    if (params.targetUserId === params.actorUserId && params.status === 'SUSPENDED') {
      throw new ValidationError('Administrator cannot self-suspend');
    }
    const existing = await this.prisma.user.findUnique({ where: { id: params.targetUserId } });
    if (!existing) throw new NotFoundError('User not found');

    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id: params.targetUserId },
        data: { status: params.status },
      });
      if (params.status === 'SUSPENDED') {
        await tx.refreshToken.updateMany({
          where: { userId: u.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await tx.securityAuditLog.create({
        data: {
          actorUserId: params.actorUserId,
          actorRole: 'ADMIN',
          action: 'ADMIN_USER_STATUS_UPDATE',
          resourceType: 'user',
          resourceId: u.id,
          outcome: 'SUCCESS',
          correlationId: params.correlationId,
          details: { previousStatus: existing.status, newStatus: params.status, reason: params.reason ?? null },
        },
      });
      return u;
    });

    return {
      id: updated.id,
      email: updated.email,
      fullName: updated.fullName,
      role: updated.role,
      status: updated.status,
      mfaEnabled: updated.mfaEnabled,
      createdAt: updated.createdAt,
    };
  }

  async listUsers(role?: UserRole, page = 1, limit = 50) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const skip = (Math.max(page, 1) - 1) * safeLimit;
    const where = role ? { role } : {};
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          email: true,
          phone: true,
          fullName: true,
          role: true,
          status: true,
          mfaEnabled: true,
          createdAt: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page, limit: safeLimit };
  }

  async listAuditLogs(page = 1, limit = 50) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const skip = (Math.max(page, 1) - 1) * safeLimit;
    const [items, total] = await Promise.all([
      this.prisma.securityAuditLog.findMany({
        skip,
        take: safeLimit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.securityAuditLog.count(),
    ]);
    return { items, total, page, limit: safeLimit };
  }
}
