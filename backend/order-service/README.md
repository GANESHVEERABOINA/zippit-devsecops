# Zippit Order Service

**Port:** `5006` | **Database:** `zippit_orders`

Manages the explicit 15-state order lifecycle, store eligibility ranking (composite score over price, PostGIS distance, and fulfillment reliability), idempotent checkout orchestration, physical inventory reservation/commit/release compensations, 120s store confirmation expiry sweeps, transactional outbox events, and explicit customer confirmation for alternative store fallbacks.

## Commands
- `npm install`
- `npm run prisma:generate`
- `npm run migrate`
- `ALLOW_DEMO_SEED=true npm run seed`
- `npm run typecheck && npm run lint && npm test && npm run build`
