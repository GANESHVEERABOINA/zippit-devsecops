# ZIPPIT — API Contracts & OpenAPI Index

Every backend microservice and the API Gateway expose interactive OpenAPI documentation at:
- `GET /api/docs` (Swagger UI / Interactive Spec)
- `GET /api/docs.json` (Machine-readable OpenAPI 3.0 JSON for OWASP ZAP & contract verification)

## Standard Gateway Prefix (`/api/v1`)

| Prefix | Target Service | Port | Public / Auth Boundary |
|---|---|---:|---|
| `/api/v1/auth/*` | `auth-service` | `5001` | Public login/register/refresh/jwks + Authenticated MFA/logout/admin-users |
| `/api/v1/users/*` | `user-service` | `5002` | Authenticated Customer/User profile & addresses |
| `/api/v1/stores/*` | `store-service` | `5011` | Public nearby/store details + Store Owner registration/hours + Admin approvals |
| `/api/v1/catalog/*` | `catalog-service` | `5003` | Public categories/products/store listings + Store Owner listing management + Admin category management |
| `/api/v1/inventory/*` | `inventory-service` | `5004` | Store Owner stock/offline sales/reconciliation + Internal reservation/commit/release |
| `/api/v1/cart/*` | `cart-service` | `5005` | Authenticated Customer persistent single-store cart |
| `/api/v1/orders/*` | `order-service` | `5006` | Authenticated Customer checkout/tracking/cancel + Store confirm/reject/prep + Admin monitoring |
| `/api/v1/payments/*` | `payment-service` | `5007` | Authenticated Customer payment/refund + Store settlements + Partner earnings + Admin fee policy & analytics |
| `/api/v1/delivery/*` | `delivery-service` | `5008` | Delivery Partner onboarding/availability/offers/status + Admin approvals |
| `/api/v1/notifications/*` | `notification-service` | `5009` | Authenticated user notifications |
| `/api/v1/support/*` | `support-service` | `5010` | Authenticated feedback/tickets/disputes + Admin resolution |

## Standard Operational Endpoints (All 12 Backend Processes)
- `GET /health/live` — Process liveness (`200` when event loop alive)
- `GET /health/ready` — Bounded dependency readiness (`200` / `503` distinguishing mandatory vs. optional dependencies)
- `GET /metrics` — Prometheus exposition format (`prom-client`)
- `GET /api/docs` — OpenAPI documentation

## Standard Headers
- `Authorization: Bearer <accessToken>` — Required on authenticated user routes
- `X-Correlation-Id: <uuid>` — Propagated across all services and logs
- `X-Request-Id: <uuid>` — Per-hop request identifier
- `Idempotency-Key: <uuid>` — Required on checkout, payment simulation, and mutation retry endpoints
- `X-Service-Token: <signed-internal-jwt>` — Attached by Gateway / calling services; never accepted from untrusted clients
