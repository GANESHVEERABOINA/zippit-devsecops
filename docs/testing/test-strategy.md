# ZIPPIT Testing Strategy

1. **Per-Service Unit & Supertest Integration Tests (`vitest run`):**
   Every microservice and gateway tests HTTP routing, Zod input validation, RBAC, IDOR guards, state machines, saga compensations, and concurrency/idempotency contracts using real Express apps, real JOSE JWT verification/signing, and deterministic in-memory Prisma/Redis doubles (enabling fast execution in isolated CI runners without requiring host DB daemons).
2. **Frontend Component & Security Tests (`vitest` + React Testing Library + `jsdom`):**
   Verify Zippit branding, INR formatting, TOTP MFA admin login gate, and zero JWT persistence in `localStorage`/`sessionStorage`.
3. **Cross-Service End-to-End & Security Playwright Suite (`tests/e2e`, `tests/security`):**
   Validates full multi-portal browser rendering and public gateway protections against the live running 16-app stack.
4. **Load Smoke Suite (`tests/load/api-gateway-smoke.js`, k6):**
   Benchmarks read-heavy storefront endpoints (`/stores/nearby`, `/catalog/categories`, `/catalog/listings`) under 50 VUs targeting p95 `< 300ms` and `< 1%` error rate.
