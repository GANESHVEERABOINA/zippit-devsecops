# Zippit API Gateway

**Port:** `8080` | **Database:** Stateless (Redis optional for distributed rate limiting with bounded in-memory fallback)

Front door for all four Zippit frontend portals. Performs JWT validation, Admin MFA enforcement, strict stripping of client-forged `x-user-*`/`x-service-*` headers, hard blocking of `/internal/*` endpoints, Redis + memory-fallback rate limiting, CORS origin enforcement, request/correlation ID propagation, and bounded upstream timeouts.

## Commands
- `npm install && npm run typecheck && npm run lint && npm test && npm run build`
