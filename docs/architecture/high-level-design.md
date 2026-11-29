# ZIPPIT — High-Level System Design

## 1. System Context Diagram

```mermaid
flowchart LR
    Customer["Customer\n(Browser / Mobile Web :3000)"] -->|"HTTPS + JWT / HttpOnly Cookie"| GW["API Gateway (:8080)"]
    Admin["Platform Admin\n(Admin Dashboard :3001)"] -->|"HTTPS + JWT (MFA Verified)"| GW
    Partner["Delivery Partner\n(Partner Portal :3002)"] -->|"HTTPS + JWT"| GW
    Merchant["Store Partner\n(Store Portal :3003)"] -->|"HTTPS + JWT"| GW

    GW -->|"Signed X-Service-Token + Verified User JWT"| Microservices["11 Backend Microservices\n(:5001 - :5011)"]
    Microservices -->|"Domain Events (AMQP 0-9-1)"| RMQ["RabbitMQ\n(zippit.events / zippit.dlx)"]
    Microservices -->|"Cache / Rate Limit / Locks"| Redis["Redis 7.x"]
    Microservices -->|"Least-Privilege SQL / PostGIS"| PG["PostgreSQL 16 + PostGIS 3.4\n(11 Logical Databases)"]
    Microservices -.->|"Optional OTLP Traces"| OTEL["OTel Collector (Optional)"]
```

---

## 2. Microservice & Application Component Diagram

```mermaid
flowchart TB
    subgraph Public_Edge["Public Presentation & Edge Boundary"]
        F1["customer-app (:3000)"]
        F2["admin-dashboard (:3001)"]
        F3["delivery-partner (:3002)"]
        F4["store-partner (:3003)"]
        GW["api-gateway (:8080)\nJWT Verify · Header Sanitization · Distributed Rate Limit"]
    end

    subgraph Identity_Boundary["Identity & Partner Onboarding Boundary"]
        AUTH["auth-service (:5001)\nArgon2id · RS256 JWT · Refresh Rotation · Admin TOTP MFA"]
        USER["user-service (:5002)\nProfiles · Saved Addresses · Preferences"]
        STORE["store-service (:5011)\nStore Onboarding · Approvals · Hours · PostGIS Radius"]
    end

    subgraph Commerce_Boundary["Catalog, Inventory & Checkout Boundary"]
        CAT["catalog-service (:5003)\n11 Categories · Canonical & Store Listings · Prices"]
        INV["inventory-service (:5004)\nAtomic Reservations · Offline Sales · Reconciliation"]
        CART["cart-service (:5005)\nPersistent Single-Store Carts"]
    end

    subgraph Fulfillment_Boundary["Order Saga, Financial & Logistics Boundary"]
        ORD["order-service (:5006)\nOrder State Machine · Saga Orchestrator · Outbox"]
        PAY["payment-service (:5007)\nSimulated Payments · Refunds · 10% Commission · Settlements"]
        DEL["delivery-service (:5008)\nPostGIS Partner Discovery · Replica-Safe Assignment"]
    end

    subgraph Engagement_Boundary["Async Notification & Support Boundary"]
        NOTIF["notification-service (:5009)\nIn-App Notifications (Non-Blocking)"]
        SUP["support-service (:5010)\nTickets · Order Disputes · Customer Feedback"]
    end

    F1 & F2 & F3 & F4 --> GW
    GW --> AUTH & USER & STORE & CAT & INV & CART & ORD & PAY & DEL & NOTIF & SUP
```

---

## 3. Trust Boundaries & Public vs. Private Exposure

```mermaid
flowchart LR
    Internet["Untrusted Internet / Clients"]
    subgraph DMZ["Public Ingress (TLS Terminated at Load Balancer / Proxy)"]
        FE["4 Static SPA Frontends\n(:3000 - :3003)"]
        APIGW["API Gateway (:8080)\nStrips x-user-* & x-service-* headers\nEnforces CORS, Helmet, Size Limits, Rate Limits"]
    end

    subgraph AppNet["Private Application Network"]
        SVC["11 Microservices (:5001 - :5011)\nVerifies User Bearer JWT + Caller X-Service-Token\nEnforces Role, MFA & Tenant Ownership"]
    end

    subgraph DataNet["Private Stateful Network (No Public Exposure)"]
        DB["PostgreSQL + PostGIS (5432)\n11 Separate Databases & Least-Privilege Roles"]
        CACHE["Redis (6379)"]
        MQ["RabbitMQ (5672)"]
    end

    Internet -->|"Public HTTPS"| FE
    Internet -->|"Public HTTPS /api/*"| APIGW
    APIGW -->|"Private HTTP / Signed X-Service-Token"| SVC
    SVC -->|"Private TLS TCP"| DB & CACHE & MQ
```

---

## 4. Service Dependency & Communication Matrix

```mermaid
flowchart LR
    ORD["order-service"] -->|"Sync: Check store open & PostGIS radius"| STORE["store-service"]
    ORD -->|"Sync: Verify canonical/store prices"| CAT["catalog-service"]
    ORD -->|"Sync: Reserve / Commit / Release stock"| INV["inventory-service"]
    ORD -->|"Sync: Read & clear cart"| CART["cart-service"]
    ORD -->|"Sync/Async: Simulated payment & refund"| PAY["payment-service"]
    ORD -->|"Async Event: order.ready_for_pickup"| DEL["delivery-service"]

    CART -->|"Sync: Validate listing & price"| CAT
    CART -->|"Sync: Preview availability"| INV
    DEL -->|"Sync: Pickup store coordinates"| STORE
    PAY -->|"Async Event: delivery.completed"| DEL

    AUTH & STORE & CAT & INV & ORD & PAY & DEL & SUP -.->|"Async Events via RabbitMQ"| NOTIF["notification-service"]
```

---

## 5. Database Ownership Diagram (Database-Per-Service)

| Service | Logical Database | PostGIS Required | Redis Usage | Authoritative State |
|---|---|---|---|---|
| `api-gateway` | None | No | Required (with bounded memory fallback) | Stateless router & rate-limit enforcement |
| `auth-service` | `zippit_auth` | No | Required (brute-force/lockout w/ fallback, revocations) | Users, credentials, refresh token families, MFA secrets, auth audit logs |
| `user-service` | `zippit_users` | No | Optional | Profiles, saved addresses + coords, notification prefs |
| `catalog-service` | `zippit_catalog` | No | Optional (catalog & category cache) | 11 categories, canonical products, store-specific listings & prices |
| `inventory-service` | `zippit_inventory` | No | Optional | `on_hand_qty`, `reserved_qty`, atomic reservations, offline sales, adjustment history |
| `cart-service` | `zippit_cart` | No | Optional (cart read cache) | Single-store carts and line items |
| `order-service` | `zippit_orders` | No | Optional | Orders, immutable price snapshots, saga state, idempotency keys, outbox |
| `payment-service` | `zippit_payments` | No | No | Fee policies, payment intents, refunds, store settlements, partner earnings |
| `delivery-service` | `zippit_delivery` | **Yes** | Optional | Delivery partners, simulated locations (`geography(Point,4326)`), offers, assignments |
| `notification-service` | `zippit_notifications` | No | No | Asynchronous in-app notifications & delivery states |
| `support-service` | `zippit_support` | No | No | Feedback ratings, support tickets, order disputes, admin resolutions |
| `store-service` | `zippit_stores` | **Yes** | Optional (nearby discovery cache) | Stores, owner mappings, approvals, hours, `geography(Point,4326)`, radius |
