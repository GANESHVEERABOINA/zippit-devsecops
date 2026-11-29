# Demonstration Acceptance Scenarios

All scenarios below map cleanly onto seeded Hyderabad demonstration accounts (`ALLOW_DEMO_SEED=true` non-production only):

1. **Multi-Store Comparison & Cart Conflict (`customer01@zippit.local`):**
   Browse Ameerpet stores -> add *Heritage Full Cream Milk 500ml* from **FreshMart Supermarket** (₹34) -> attempt adding from **Daily Basket** (₹36) -> UI displays `409 STORE_CONFLICT` confirmation dialog before replacing basket -> view Fresh Cuts showing **CLOSED** badge & disabled add button.
2. **Happy-Path Two-Phase Checkout (`FreshMart` -> `UPI_SIM` -> `partner01`):**
   Customer places order (`PENDING_STORE_CONFIRMATION`, stock held) -> Store Owner confirms in `store-partner` (`PAYMENT_PENDING`) -> Customer executes `UPI_SIM` success (`CONFIRMED`) -> Store Owner clicks Start Preparing (commits physical inventory `onHandQty -= qty`) & Ready for Pickup (`AWAITING_DELIVERY_PARTNER`) -> `delivery-service` dispatches nearest Ameerpet rider (`partner01`) with dropoff address hidden until Accept -> Delivered -> `payment-service` records `StoreSettlement` & `PartnerEarning` -> Customer leaves 5-star feedback.
3. **Payment Failure Compensation:**
   Customer selects `Simulate Payment Failure` on `CARD_SIM` -> `order-service` transitions to `PAYMENT_FAILED` and immediately releases held inventory (`reserved_qty` restored).
4. **Store Rejection & Customer-Confirmed Alternative:**
   Store Owner clicks Reject on `PENDING_STORE_CONFIRMATION` -> `order-service` releases reservation, queries nearby alternative store holding all items, and requires customer explicit confirmation on price delta before creating replacement order.
5. **Offline Counter Sale Reservation Conflict:**
   While items are reserved in `PENDING_STORE_CONFIRMATION`, Store Owner attempts offline counter sale exceeding remaining `availableQty` -> `inventory-service` blocks oversell cleanly (`409 INSUFFICIENT_AVAILABLE_STOCK`).
6. **Admin MFA Approval Workflow (`admin@zippit.local`):**
   Admin completes TOTP 6-digit login (`JBSWY3DPEHPK3PXP` dev secret) -> approves pending delivery partner #10 (`Deepak Sharma` / `partner10`) -> updates fee policy & resolves sample open dispute with full audit record.
