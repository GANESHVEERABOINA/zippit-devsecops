# Zippit Support Service

**Port:** `5010` | **Database:** `zippit_support`

Handles customer order feedback & store ratings, multi-role support tickets, order disputes, refund approvals capped to requested amounts, administrative audit logging, and RabbitMQ outbox events.

## Commands
- `npm install && npm run prisma:generate && npm run migrate`
- `ALLOW_DEMO_SEED=true npm run seed`
- `npm run typecheck && npm run lint && npm test && npm run build`
