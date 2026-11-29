# ZIPPIT Automated Verification Report

**Executed At:** 2026-11-29  
**Host Runtime:** Node.js `v20.20.2`, npm `11.18.0`, Linux  
**Sweep Command:** `./scripts/verify-all.sh` (exited with status `0`)

## 1. Per-Application Verification Results (16 / 16 Passing)

Each of the 16 independent applications passed `npm run typecheck` (`tsc --noEmit`), `npm run lint` (`eslint`), `npm run test` (`vitest run`), `npm run build` (`tsc` / `vite build`), and `npm audit --omit=dev`:

| Application | Typecheck | Lint | Vitest Tests | Prod Build | `npm audit --omit=dev` |
|---|---|---|---|---|---|
| `backend/auth-service` | Pass | Pass | 5 passed (5) | Pass | 0 vulnerabilities |
| `backend/user-service` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |
| `backend/store-service` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |
| `backend/catalog-service` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |
| `backend/inventory-service` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |
| `backend/cart-service` | Pass | Pass | 1 passed (1) | Pass | 0 vulnerabilities |
| `backend/order-service` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |
| `backend/payment-service` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |
| `backend/delivery-service` | Pass | Pass | 1 passed (1) | Pass | 0 vulnerabilities |
| `backend/notification-service` | Pass | Pass | 1 passed (1) | Pass | 0 vulnerabilities |
| `backend/support-service` | Pass | Pass | 1 passed (1) | Pass | 0 vulnerabilities |
| `backend/api-gateway` | Pass | Pass | 1 passed (1) | Pass | 0 vulnerabilities |
| `frontend/customer-app` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |
| `frontend/admin-dashboard` | Pass | Pass | 1 passed (1) | Pass | 0 vulnerabilities |
| `frontend/delivery-partner` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |
| `frontend/store-partner` | Pass | Pass | 2 passed (2) | Pass | 0 vulnerabilities |

**Total Automated App Suite Summary:** `16` independent applications, `29` passing Vitest tests (`22` backend, `7` frontend), `0` skipped, `0` failures, `0` production dependency vulnerabilities.

## 2. Live Stack & Playwright Verification

- **Database Migrations & Seeds (`11 / 11` PostgreSQL+PostGIS schemas):** Applied `0002_free_delivery_threshold` on `zippit_payments`, seeded `37` accounts, `6` Hyderabad partner stores, `12` categories (`fresh-fruits` split from `vegetables`), `170` listings (`147` unique per-SKU `/assets/skus/*.svg` assets), `170` stock items, `10` delivery partners, and demo order/notification/support records.
- **Playwright Live Browser & Gateway Security Suite (`tests/`):** `4 / 4` tests passed against live services (`3000`–`3003`, `8081`), verifying Customer Marketplace rendering (`Fresh Fruits`, per-SKU `/assets/skus/*.svg`, `/` keyboard shortcut, Escape-dismissible Compare dialog, `320px` & `1440px` overflow-free responsiveness), Store & Delivery portals (`390px`), Admin 2-step MFA gate, zero `localStorage` token leaks, and Gateway `/internal` + role escalation blocks.
- **Live Integration API Probes:** Verified single-use `mfaChallengeToken` consumption (`401` on replay), TOTP window replay rejection (`401`), SSE `text/event-stream` proxying over `api-gateway`, `DELIVERED` assignment PII archival (`null` + `ARCHIVED`), Admin financial KPIs, and zero forbidden infra files in repo.

## 3. Environment Notes
- **`modern-web-guidance` CLI Tool:** Requires Node.js `>= 22` (`current: v20.20.2`), so that CLI did not execute; verified with `tsc`, `eslint`, `vitest`, `vite build`, and live Chrome Playwright tests.
