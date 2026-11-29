# Zippit User Service (`user-service`)

**Default Port:** `5002` | **Database:** `zippit_users`

Manages user profiles, saved Hyderabad delivery addresses with coordinates, notification preferences, and `user.created` event consumption.

```bash
npm ci && npm run prisma:generate && npm run migrate && npm run lint && npm run typecheck && npm run test && npm run build
```
