# ZIPPIT — Everything at your doorstep

**Repository:** `zippit-microservices`  
**Architecture:** Security-First Event-Driven Hyperlocal Multi-Vendor Microservices Platform  
**Demonstration City:** Hyderabad, India | **Currency:** INR (`₹`)

---

## Overview

Zippit is a hyperlocal multi-vendor delivery marketplace connecting customers, registered local store partners, and approved delivery partners across Hyderabad (Ameerpet, SR Nagar, Punjagutta, Begumpet, Somajiguda, and nearby neighborhoods). Zippit does not own physical stores or inventory; partner stores manage their own products, store-specific prices, physical stock, offline sales, and order confirmation.

This repository contains **application source code, automated tests, database schemas/migrations, security controls, and developer-to-DevOps technical handover documentation** for all 16 independently deployable applications (4 React/Vite frontends, 1 API Gateway, and 11 Node.js/Express/TypeScript microservices). Infrastructure provisioning, containerization, CI/CD pipelines, and orchestration are deliberately excluded per the Developer–DevOps responsibility boundary.

---

## Applications & Port Mapping

### Frontend Applications (`frontend/`)

| Application | Directory | Default Port | Purpose |
|---|---|---:|---|
| Customer Website | [`frontend/customer-app`](frontend/customer-app/README.md) | `3000` | Responsive Zippit storefront (adapted from the `NAA DELIVERY APP` Figma design) |
| Admin Dashboard | [`frontend/admin-dashboard`](frontend/admin-dashboard/README.md) | `3001` | MFA-protected platform administration, approvals, fees, disputes, analytics, audit logs |
| Delivery Partner Portal | [`frontend/delivery-partner`](frontend/delivery-partner/README.md) | `3002` | Mobile-first delivery assignment, pickup, status updates, and earnings |
| Store Partner Portal | [`frontend/store-partner`](frontend/store-partner/README.md) | `3003` | Store onboarding, inventory, offline sales, order confirmation, settlements |

### Backend Services (`backend/`)

| Application | Directory | Default Port | Logical Database |
|---|---|---:|---|
| API Gateway | [`backend/api-gateway`](backend/api-gateway/README.md) | `8080` | None (stateless + Redis rate limiting) |
| Auth Service | [`backend/auth-service`](backend/auth-service/README.md) | `5001` | `zippit_auth` |
| User Service | [`backend/user-service`](backend/user-service/README.md) | `5002` | `zippit_users` |
| Catalog Service | [`backend/catalog-service`](backend/catalog-service/README.md) | `5003` | `zippit_catalog` |
| Inventory Service | [`backend/inventory-service`](backend/inventory-service/README.md) | `5004` | `zippit_inventory` |
| Cart Service | [`backend/cart-service`](backend/cart-service/README.md) | `5005` | `zippit_cart` |
| Order Service | [`backend/order-service`](backend/order-service/README.md) | `5006` | `zippit_orders` |
| Payment Service | [`backend/payment-service`](backend/payment-service/README.md) | `5007` | `zippit_payments` |
| Delivery Service | [`backend/delivery-service`](backend/delivery-service/README.md) | `5008` | `zippit_delivery` (PostGIS) |
| Notification Service | [`backend/notification-service`](backend/notification-service/README.md) | `5009` | `zippit_notifications` |
| Support Service | [`backend/support-service`](backend/support-service/README.md) | `5010` | `zippit_support` |
| Store Service | [`backend/store-service`](backend/store-service/README.md) | `5011` | `zippit_stores` (PostGIS) |

---

## Documentation Index

- **Developer-to-DevOps Handover (24 guides):** [`docs/developer-handover/`](docs/developer-handover/01-system-inventory-and-ports.md)
- **System Design & ADRs:** [`docs/architecture/`](docs/architecture/high-level-design.md)
- **Security & Threat Model:** [`docs/security/`](docs/security/threat-model.md)
- **API Contracts:** [`docs/api-documentation/`](docs/api-documentation/README.md)
- **RabbitMQ Event Contracts:** [`docs/event-contracts/`](docs/event-contracts/README.md)
- **Testing & Acceptance Criteria:** [`docs/testing/`](docs/testing/verification-report.md)
- **Implementation & Verification Status:** [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md)

---

## Standard Application Commands

Each application is independently packaged with its own `package.json`, `package-lock.json`, `tsconfig.json`, `.env.example`, and `README.md`.

Inside any backend service directory:
```bash
npm ci
npm run lint
npm run typecheck
npm run test
npm run build
npm run migrate   # database-owning services only
npm run seed      # database-owning services only (non-production)
npm start
```

Inside any frontend directory:
```bash
npm ci
npm run lint
npm run typecheck
npm run test
npm run build
npm run dev
```

---

## Runtime Baseline

- **Node.js:** `20.20.2` LTS (`>=20.11.0 <23`)
- **npm:** `11.18.0` (`>=10.0.0`)
- **PostgreSQL:** `16.x` with **PostGIS `3.4.x`** (required for `zippit_stores` and `zippit_delivery`)
- **Redis:** `7.2.x`
- **RabbitMQ:** `3.13.x`
