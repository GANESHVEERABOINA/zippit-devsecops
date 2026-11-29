# Architecture Decision Records (ADRs)

## ADR-001: Independent Domain-Driven Microservices (11 Services + API Gateway)
- **Status:** Accepted
- **Context:** Zippit requires distinct failure isolation, scaling profiles (high-read Catalog vs. strongly consistent Inventory/Payment), and independent DevOps CI/CD pipelines per service.
- **Decision:** Implement 11 bounded services (`auth`, `user`, `catalog`, `inventory`, `cart`, `order`, `payment`, `delivery`, `notification`, `support`, `store`) plus `api-gateway`, each packaged independently with its own `package.json`, `package-lock.json`, build artifact, and runtime configuration.
- **Rejected Alternatives:** Single modular monolith (prevents independent deployment boundaries); shared npm monorepo workspace requiring full-repo Docker build contexts (causes unnecessary multi-service rebuilds on single-service commits).
- **Trade-offs & Limitations:** Higher operational overhead (16 runtime processes, distributed tracing, saga compensation).

## ADR-002: PostgreSQL 16 with Database-Per-Service Ownership
- **Status:** Accepted
- **Context:** Transactional integrity for financial snapshots, inventory reservations, and order state transitions is mandatory.
- **Decision:** Use PostgreSQL with 11 logical databases (`zippit_auth` .. `zippit_stores`), separate runtime and migration database users, and Prisma ORM + versioned SQL migrations.
- **Rejected Alternatives:** MongoDB / MongoDB Atlas (prohibited; weaker relational ACID multi-row lock semantics for inventory/ledger); shared single database across services (violates tenant/schema ownership and causes tight coupling).

## ADR-003: PostGIS for Store Serviceability & Delivery Partner Discovery
- **Status:** Accepted
- **Context:** Hyperlocal radius filtering (3 km store delivery radius, 2 km / 5 km partner search) requires spherical Earth distance queries and spatial indexing.
- **Decision:** Activate `postgis` extension in `zippit_stores` and `zippit_delivery` using `geography(Point, 4326)` columns with `GIST` indexes and parameterized `ST_DWithin` / `ST_Distance` raw SQL via Prisma `$queryRaw`.
- **Rejected Alternatives:** Application-layer Haversine scan over all rows (does not scale spatially); external paid Maps/Routing APIs (violates zero paid routing API constraint for initial release).
- **Limitations:** Returns straight-line geodesic distance, not road-network driving distance or live traffic ETA.

## ADR-004: RabbitMQ Event-Driven Architecture with Transactional Outbox
- **Status:** Accepted
- **Context:** Order confirmation, payment outcomes, delivery dispatch, settlements, and notifications must remain decoupled and recoverable across crashes or Notification outages.
- **Decision:** Use RabbitMQ topic exchange `zippit.events` with durable queues, publisher confirms, bounded retry queues, `zippit.dlx` dead-letter queues, transactional `outbox_events`, and `processed_events` consumer idempotency tables.
- **Rejected Alternatives:** Synchronous REST-only chaining (causes cascading failures if Notification or Delivery experiences latency); Kafka (unnecessary ZooKeeper/KRaft partition complexity for current message routing requirements).

## ADR-005: Redis for Caching, Distributed Rate Limiting & Graceful Degradation
- **Status:** Accepted
- **Context:** Catalog browsing and nearby store discovery are read-heavy; Auth and Gateway require shared rate-limit counters across replicas.
- **Decision:** Use Redis 7.x for catalog/store discovery caching (explicit TTL + event-driven invalidation) and distributed rate limiting. Catalog/Store caches degrade gracefully to PostgreSQL on Redis outage; security-sensitive rate limiters switch to a bounded in-memory fail-safe limiter rather than opening unrestricted access.
- **Strong Consistency Rule:** Redis is NEVER used as authoritative stock during checkout; `inventory-service` enforces row-level PostgreSQL locks.

## ADR-006: Single-Store Orders for Initial Release
- **Status:** Accepted
- **Context:** Multi-store split carts introduce split delivery fees, multi-pickup logistics, partial payment captures, and complex partial cancellation sagas.
- **Decision:** Enforce single-store cart and checkout in v1. If a store cannot fulfill every item, Zippit explains the shortage and offers explicit customer-confirmed fallback to eligible alternative stores.

## ADR-007: Asymmetric External & Internal JWT Authentication + Integer Paise Money
- **Status:** Accepted
- **Context:** Network-level perimeter trust alone violates Zero-Trust microservice security; floating-point numbers cause rounding errors in INR totals and 10% commission splits.
- **Decision:** Sign external access tokens with RS256 (`kid` rotation), store refresh tokens hashed in DB via `HttpOnly` cookies, authenticate internal service calls with signed `X-Service-Token` JWTs (`iss`, `sub`, `aud`), and store all currency values in integer paise (`1 INR = 100 paise`).
