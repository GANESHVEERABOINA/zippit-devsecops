import crypto from 'node:crypto';
import argon2 from 'argon2';
import { SignJWT, jwtVerify, decodeJwt, exportJWK, importPKCS8, importSPKI, type KeyLike, type JWK } from 'jose';
import type { AppConfig } from '../config/env.js';

const ARGON_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
};

// Precomputed dummy Argon2id hash used to prevent timing-based account enumeration
const DUMMY_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$Y29uc3RhbnR0aW1lZHVtbXk$1wS6pQ+9vF1T7R4T3x4N8X9H6Z9q1r8p6K3L2M1N0O8';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, ARGON_OPTIONS);
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export async function dummyPasswordVerify(plain: string): Promise<void> {
  await verifyPassword(DUMMY_HASH, plain);
}

export function generateOpaqueToken(byteLength = 48): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateBase32Secret(byteLength = 20): string {
  const bytes = crypto.randomBytes(byteLength);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const normalized = input.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of normalized) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function computeTotpCode(secretBase32: string, timestampMs = Date.now(), stepSeconds = 30): string {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const key = decodeBase32(secretBase32);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  return (binary % 1_000_000).toString().padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, candidate: string, windowSteps = 1): boolean {
  if (!/^\d{6}$/.test(candidate)) return false;
  const now = Date.now();
  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const expected = computeTotpCode(secretBase32, now + offset * 30_000);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(candidate))) {
      return true;
    }
  }
  return false;
}

function normalizeAesKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }
  const b64 = Buffer.from(rawKey, 'base64');
  if (b64.length === 32) return b64;
  return crypto.createHash('sha256').update(rawKey).digest();
}

export function encryptSecret(plaintext: string, rawKey: string): string {
  const key = normalizeAesKey(rawKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(ciphertext: string, rawKey: string): string {
  const [ivStr, tagStr, dataStr] = ciphertext.split('.');
  if (!ivStr || !tagStr || !dataStr) throw new Error('Malformed encrypted secret');
  const key = normalizeAesKey(rawKey);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivStr, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagStr, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataStr, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export interface AccessTokenClaims {
  sub: string;
  role: 'CUSTOMER' | 'ADMIN' | 'STORE_OWNER' | 'DELIVERY_PARTNER';
  status: 'ACTIVE' | 'PENDING_APPROVAL' | 'SUSPENDED';
  mfaVerified: boolean;
  email: string;
}

export interface JwtKeyManager {
  signAccessToken: (claims: AccessTokenClaims) => Promise<string>;
  signMfaChallengeToken: (userId: string) => Promise<string>;
  verifyMfaChallengeToken: (token: string) => Promise<{ sub: string; jti?: string; exp?: number }>;
  verifyAccessToken: (token: string) => Promise<AccessTokenClaims>;
  verifyServiceToken: (token: string, expectedAudience: string) => Promise<{ callerService: string }>;
  signServiceToken: (targetAudience: string) => Promise<string>;
  getJwks: () => Promise<{ keys: JWK[] }>;
}

function detectSigningAlg(pem: string): 'RS256' | 'EdDSA' {
  return pem.includes('BEGIN PRIVATE KEY') || pem.includes('BEGIN PUBLIC KEY')
    ? pem.length < 400
      ? 'EdDSA'
      : 'RS256'
    : 'RS256';
}

export async function createJwtKeyManager(config: AppConfig): Promise<JwtKeyManager> {
  const alg = detectSigningAlg(config.jwtPrivateKey);
  const privateKey = await importPKCS8(config.jwtPrivateKey, alg);
  const publicKeys = new Map<string, { key: KeyLike; alg: string }>();

  const primaryPubAlg = detectSigningAlg(config.jwtPublicKey);
  publicKeys.set(config.jwtKeyId, {
    key: await importSPKI(config.jwtPublicKey, primaryPubAlg),
    alg: primaryPubAlg,
  });

  for (const [kid, pem] of Object.entries(config.jwtAdditionalPublicKeys)) {
    const kAlg = detectSigningAlg(pem);
    publicKeys.set(kid, { key: await importSPKI(pem, kAlg), alg: kAlg });
  }

  const internalAlg = detectSigningAlg(config.internalServicePrivateKey);
  const internalPriv = await importPKCS8(config.internalServicePrivateKey, internalAlg);
  const internalPubMap = new Map<string, KeyLike>();
  for (const [svc, pem] of Object.entries(config.internalServicePublicKeys)) {
    internalPubMap.set(svc, await importSPKI(pem, detectSigningAlg(pem)));
  }

  return {
    async signAccessToken(claims) {
      return new SignJWT({
        role: claims.role,
        status: claims.status,
        mfaVerified: claims.mfaVerified,
        email: claims.email,
      })
        .setProtectedHeader({ alg, kid: config.jwtKeyId, typ: 'JWT' })
        .setSubject(claims.sub)
        .setIssuer(config.jwtIssuer)
        .setAudience(config.jwtAudience)
        .setIssuedAt()
        .setJti(crypto.randomUUID())
        .setExpirationTime(`${config.jwtAccessTtlSeconds}s`)
        .sign(privateKey);
    },

    async signMfaChallengeToken(userId) {
      return new SignJWT({ purpose: 'mfa_challenge' })
        .setProtectedHeader({ alg, kid: config.jwtKeyId, typ: 'JWT' })
        .setSubject(userId)
        .setIssuer(config.jwtIssuer)
        .setAudience('zippit-mfa')
        .setIssuedAt()
        .setJti(crypto.randomUUID())
        .setExpirationTime('5m')
        .sign(privateKey);
    },

    async verifyMfaChallengeToken(token) {
      const { payload } = await jwtVerify(
        token,
        async (header) => {
          const entry = (header.kid ? publicKeys.get(header.kid) : undefined) ?? publicKeys.get(config.jwtKeyId);
          if (!entry) throw new Error('Unknown signing key');
          return entry.key;
        },
        { issuer: config.jwtIssuer, audience: 'zippit-mfa', algorithms: ['RS256', 'EdDSA'] },
      );
      if (!payload.sub || payload.purpose !== 'mfa_challenge') {
        throw new Error('Invalid MFA challenge token');
      }
      return {
        sub: payload.sub,
        jti: typeof payload.jti === 'string' && payload.jti.length > 0 ? payload.jti : undefined,
        exp: typeof payload.exp === 'number' ? payload.exp : undefined,
      };
    },

    async verifyAccessToken(token) {
      const { payload } = await jwtVerify(
        token,
        async (header) => {
          const entry = (header.kid ? publicKeys.get(header.kid) : undefined) ?? publicKeys.get(config.jwtKeyId);
          if (!entry) throw new Error('Unknown signing key');
          return entry.key;
        },
        { issuer: config.jwtIssuer, audience: config.jwtAudience, algorithms: ['RS256', 'EdDSA'] },
      );
      if (!payload.sub || !payload.role || !payload.status) {
        throw new Error('Incomplete JWT claims');
      }
      return {
        sub: payload.sub,
        role: payload.role as AccessTokenClaims['role'],
        status: payload.status as AccessTokenClaims['status'],
        mfaVerified: Boolean(payload.mfaVerified),
        email: String(payload.email ?? ''),
      };
    },

    async signServiceToken(targetAudience) {
      return new SignJWT({ svc: config.serviceName })
        .setProtectedHeader({ alg: internalAlg, kid: config.serviceName, typ: 'JWT' })
        .setSubject(config.serviceName)
        .setIssuer('zippit-internal')
        .setAudience(targetAudience)
        .setIssuedAt()
        .setJti(crypto.randomUUID())
        .setExpirationTime('60s')
        .sign(internalPriv);
    },

    async verifyServiceToken(token, expectedAudience) {
      const unverified = decodeJwt(token);
      const { payload } = await jwtVerify(
        token,
        async (header) => {
          const caller = typeof header.kid === 'string' ? header.kid : typeof unverified.sub === 'string' ? unverified.sub : '';
          const pub = internalPubMap.get(caller);
          if (!pub) throw new Error(`Untrusted internal caller: ${caller || 'unknown'}`);
          return pub;
        },
        { issuer: 'zippit-internal', audience: expectedAudience, algorithms: ['RS256', 'EdDSA'] },
      );
      if (!payload.sub) throw new Error('Missing caller subject');
      return { callerService: payload.sub };
    },

    async getJwks() {
      const keys: JWK[] = [];
      for (const [kid, entry] of publicKeys.entries()) {
        const jwk = await exportJWK(entry.key);
        keys.push({ ...jwk, kid, use: 'sig', alg: entry.alg });
      }
      return { keys };
    },
  };
}
