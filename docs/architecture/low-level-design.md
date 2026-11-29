# ZIPPIT — Low-Level Design & Workflow Sequences

## 1. Recoverable Order State Machine

```mermaid
stateDiagram-v2
    [*] --> PENDING_STORE_CONFIRMATION: Order created & stock reserved (120s TTL)
    PENDING_STORE_CONFIRMATION --> STORE_ACCEPTED: Store confirms physical stock
    PENDING_STORE_CONFIRMATION --> CANCELLED: Store rejects / Timeout (120s) / Customer cancels
    STORE_ACCEPTED --> PAYMENT_PENDING: Payment intent initiated
    PAYMENT_PENDING --> CONFIRMED: payment.succeeded
    PAYMENT_PENDING --> PAYMENT_FAILED: payment.failed (release reservation)
    PAYMENT_PENDING --> CANCELLED: Customer cancels before payment
    CONFIRMED --> PREPARING: Store starts packing (COMMIT stock once)
    CONFIRMED --> REFUND_PENDING: Customer cancels after payment
    PREPARING --> READY_FOR_PICKUP: Store packs order (emit order.ready_for_pickup)
    READY_FOR_PICKUP --> AWAITING_DELIVERY_PARTNER: Delivery dispatch started
    AWAITING_DELIVERY_PARTNER --> PARTNER_ASSIGNED: Partner accepts 30s offer
    PARTNER_ASSIGNED --> PICKED_UP: Partner confirms store pickup
    PICKED_UP --> OUT_FOR_DELIVERY: Partner departs store
    OUT_FOR_DELIVERY --> DELIVERED: Partner completes delivery (settlement triggered)
    REFUND_PENDING --> REFUNDED: payment.refunded
```

### Forbidden State Transitions
- Any direct jump skipping store confirmation (`PENDING_STORE_CONFIRMATION -> CONFIRMED`) is rejected (`409 Conflict`).
- Cancelling after `PICKED_UP` is rejected (customers must raise a Support Dispute instead).
- Double inventory commit is blocked via unique `reservationId` commit ledger in `zippit_inventory`.

---

## 2. Checkout & Inventory Reservation Sequence

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant GW as API Gateway
    participant ORD as Order Service
    participant ST as Store Service
    participant CAT as Catalog Service
    participant INV as Inventory Service
    participant RMQ as RabbitMQ

    C->>GW: POST /api/v1/orders (Idempotency-Key, deliveryCoords, storeId, items)
    GW->>ORD: Forward verified JWT + X-Service-Token
    ORD->>ORD: Check idempotency_keys (return cached response on replay)
    ORD->>ST: GET /internal/stores/:id/serviceability?lat&lng
    ST-->>ORD: Store approved, open, within 3km straight-line radius
    ORD->>CAT: POST /internal/catalog/quote (storeId, items)
    CAT-->>ORD: Authoritative INR prices in integer paise
    ORD->>INV: POST /internal/inventory/reserve (orderId, storeId, items, ttl=120s)
    INV->>INV: SELECT FOR UPDATE -> check on_hand - reserved >= qty -> increment reserved
    INV-->>ORD: Reservation ID + expiresAt
    ORD->>ORD: Save Order (PENDING_STORE_CONFIRMATION) + Outbox(order.created)
    ORD->>RMQ: Publish order.created
    ORD-->>C: 201 Created (order snapshot, 120s confirmation deadline)
```

---

## 3. Payment Success & Payment Failure Compensation Sequences

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant ORD as Order Service
    participant PAY as Payment Service
    participant INV as Inventory Service
    participant RMQ as RabbitMQ

    C->>ORD: POST /api/v1/orders/:id/pay (method, simulateOutcome)
    ORD->>PAY: POST /internal/payments/simulate (orderId, totalPaise, method)
    alt Simulated Payment Succeeds
        PAY->>PAY: Record immutable transaction + fee split (10% comm, ₹30 del, ₹5 fee)
        PAY->>RMQ: Publish payment.succeeded
        RMQ->>ORD: Consume payment.succeeded (idempotent via processed_events)
        ORD->>ORD: Transition PAYMENT_PENDING -> CONFIRMED + Outbox(order.confirmed)
    else Simulated Payment Fails
        PAY->>PAY: Record FAILED transaction
        PAY->>RMQ: Publish payment.failed
        RMQ->>ORD: Consume payment.failed
        ORD->>INV: POST /internal/inventory/release (orderId, reason=PAYMENT_FAILED)
        ORD->>ORD: Transition PAYMENT_PENDING -> PAYMENT_FAILED
    end
```

---

## 4. Store Rejection & Customer-Confirmed Fallback Sequence

```mermaid
sequenceDiagram
    autonumber
    actor S as Store Partner
    actor C as Customer
    participant ORD as Order Service
    participant INV as Inventory Service
    participant ST as Store Service
    participant CAT as Catalog Service

    S->>ORD: POST /api/v1/orders/:id/store-reject (reason, itemDiscrepancies)
    ORD->>INV: POST /internal/inventory/release (orderId)
    ORD->>INV: POST /internal/inventory/reconcile-discrepancy (storeId, itemDiscrepancies)
    ORD->>ST: Find nearby approved open stores within delivery radius
    ORD->>CAT: Fetch alternative store prices for identical canonical products
    ORD->>INV: Check real-time available stock at candidate stores
    ORD->>ORD: Rank eligible stores (100% fill > distance > price competitiveness)
    ORD-->>S: 200 Rejected & reservation released
    Note over ORD,C: Never auto-switch store or raise price silently
    C->>ORD: GET /api/v1/orders/:id/alternatives
    ORD-->>C: Eligible fallback stores with exact item-by-item price delta
    C->>ORD: POST /api/v1/orders/:id/confirm-alternative (newStoreId, expectedTotalPaise)
```

---

## 5. Replica-Safe Delivery Partner Assignment Sequence

```mermaid
sequenceDiagram
    autonumber
    participant ORD as Order Service
    participant RMQ as RabbitMQ
    participant DEL as Delivery Service (PostGIS)
    actor DP as Delivery Partner

    ORD->>RMQ: Publish order.ready_for_pickup (storeId, lat, lng)
    RMQ->>DEL: Consume order.ready_for_pickup (idempotent)
    DEL->>DEL: ST_DWithin(partner.location, store, 2000m) -> fallback 5000m
    DEL->>DEL: Filter APPROVED, ONLINE, fresh heartbeat (<10m), not locked
    DEL->>DEL: Transaction: SELECT FOR UPDATE SKIP LOCKED -> set partner OFFERED (30s)
    DEL->>RMQ: Publish delivery.assigned (partnerId, offerId, NO customer address yet)
    alt Partner Accepts within 30s
        DP->>DEL: POST /api/v1/delivery/offers/:id/accept
        DEL->>DEL: Mark partner BUSY, status=PARTNER_ASSIGNED, authorize address fetch
        DEL->>RMQ: Publish delivery.accepted
    else Partner Rejects or 30s Timeout Worker Fires
        DEL->>DEL: Release partner back to ONLINE, record rejection, pick next nearest partner
        DEL->>RMQ: Publish delivery.rejected
    end
```

---

## 6. Authentication & Service-to-Service Token Verification

1. **Client Login (`POST /api/v1/auth/login`)**:
   - Rate-limited via Redis (in-memory fallback if Redis is down).
   - Verifies password with Argon2id (constant-time dummy verify if account missing).
   - If `role === 'ADMIN'`: requires TOTP code verification via `/api/v1/auth/mfa/verify` before issuing full access/refresh tokens.
   - Issues RS256 access JWT (`15m`, `kid` header, `iss=zippit-auth`, `aud=zippit-api`) in JSON body (held in JS memory only) + sets `HttpOnly; SameSite=Lax` refresh token cookie + double-submit `zippit_csrf` cookie.
2. **Gateway -> Downstream**:
   - Strips untrusted client headers (`x-user-id`, `x-user-role`, `x-service-token`, etc.).
   - Validates Bearer access JWT against `auth-service` public key(s) / JWKS.
   - Attaches fresh short-lived `X-Service-Token` (`iss=zippit-internal`, `sub=api-gateway`, `aud=<target-service>`, `jti`, `exp=60s`).
3. **Downstream Verification**:
   - Verifies `X-Service-Token` against configured caller public keys AND verifies user Bearer JWT (on user-facing routes) + checks tenant ownership in local DB.
