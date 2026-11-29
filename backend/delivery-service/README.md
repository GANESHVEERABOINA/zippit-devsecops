# Zippit Delivery Service

**Port:** `5008` | **Database:** `zippit_delivery` (PostGIS enabled)

Handles delivery partner onboarding/approvals, availability state, live GPS heartbeats, PostGIS `ST_DWithin` 2km -> 5km nearest-partner lookup with `FOR UPDATE SKIP LOCKED`, 30-second offer timeout sweeps, strict customer PII redaction prior to offer acceptance and after delivery completion, and tracking progression.

## Commands
- `npm install`
- `npm run prisma:generate`
- `npm run migrate`
- `ALLOW_DEMO_SEED=true npm run seed`
- `npm run typecheck && npm run lint && npm test && npm run build`
