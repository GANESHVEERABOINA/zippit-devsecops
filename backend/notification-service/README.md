# Zippit Notification Service

**Port:** `5009` | **Database:** `zippit_notifications`

Consumes domain events from `zippit.events` via `notification.events.q` (with `notification.events.q.dlq`), deduplicates with `processed_events`, isolates per-user notifications, and catches external adapter errors non-blockingly.

## Commands
- `npm install && npm run prisma:generate && npm run migrate`
- `ALLOW_DEMO_SEED=true npm run seed`
- `npm run typecheck && npm run lint && npm test && npm run build`
