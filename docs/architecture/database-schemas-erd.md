# Database Schemas & Cross-Service Reference Model

ZIPPIT avoids distributed cross-DB foreign keys; services correlate entities via deterministic/UUID identifiers (`userId`, `storeId`, `listingId`, `orderId`, `partnerId`):

- **`zippit_auth`:** `users`, `refresh_tokens` (family revocation), `auth_audit_logs`, `outbox_events`.
- **`zippit_users`:** `user_profiles`, `customer_addresses` (lat/lng), `processed_events`.
- **`zippit_stores`:** `stores` (with `geography(Point,4326)`), `outbox_events`.
- **`zippit_catalog`:** `categories` (11 seeded), `products` (canonical SKUs), `store_listings` (170 store-specific INR prices), `processed_events`.
- **`zippit_inventory`:** `inventory_items` (`on_hand_qty`, `reserved_qty`), `inventory_reservations` (`order_id`, TTL), `inventory_adjustments` (restock / offline sale / reconciliation audit), `outbox_events`.
- **`zippit_cart`:** `carts` (`store_id` lock), `cart_items`.
- **`zippit_orders`:** `orders` (immutable fee/price snapshot), `order_items`, `order_state_history`, `outbox_events`, `processed_events`.
- **`zippit_payments`:** `fee_policies`, `payment_transactions`, `store_settlements`, `partner_earnings`, `outbox_events`, `processed_events`.
- **`zippit_delivery`:** `delivery_partners` (`geography(Point,4326)`), `delivery_assignments`, `delivery_offer_attempts`, `delivery_tracking_pings`, `outbox_events`, `processed_events`.
- **`zippit_notifications`:** `notifications`, `processed_events`.
- **`zippit_support`:** `order_feedback`, `support_tickets`, `order_disputes`, `support_audit_logs`, `outbox_events`.
