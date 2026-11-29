#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECTS=(
  backend/auth-service
  backend/user-service
  backend/store-service
  backend/catalog-service
  backend/inventory-service
  backend/cart-service
  backend/order-service
  backend/payment-service
  backend/delivery-service
  backend/notification-service
  backend/support-service
  backend/api-gateway
  frontend/customer-app
  frontend/admin-dashboard
  frontend/delivery-partner
  frontend/store-partner
)

for proj in "${PROJECTS[@]}"; do
  echo "=== Verifying $proj ==="
  (
    cd "$ROOT_DIR/$proj"
    npm run typecheck
    npm run lint
    npm run test
    npm run build
    npm audit --omit=dev
  )
done

echo "All 16 ZIPPIT applications passed typecheck, lint, unit/integration tests, production build, and prod dependency audit!"
