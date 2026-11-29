# Zippit Auth Service (`auth-service`)

**Default Port:** `5001` | **Database:** `zippit_auth`

## Responsibilities
- Public registration (`CUSTOMER`, `STORE_OWNER`, `DELIVERY_PARTNER`; `ADMIN` registration forbidden)
- Argon2id password hashing + constant-time anti-enumeration verification
- RS256/EdDSA asymmetric JWT issuance with `kid` key rotation & JWKS (`/.well-known/jwks.json`)
- Opaque refresh tokens stored as SHA-256 hashes in PostgreSQL with `HttpOnly` cookie, CSRF token protection, single-use rotation, and family revocation on reuse
- Admin RFC 6238 TOTP MFA (AES-256-GCM encrypted secret at rest)
- Brute-force account lockout & Redis-backed rate limiting (with bounded in-memory fail-safe fallback)
- Append-only security audit logs & transactional outbox (`user.created`)

## Commands
```bash
npm ci
npm run prisma:generate
npm run migrate
npm run seed      # Non-production only (ALLOW_DEMO_SEED=true, SEED_DEMO_PASSWORD)
npm run lint
npm run typecheck
npm run test
npm run build
npm start
```
