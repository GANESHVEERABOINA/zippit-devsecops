# Zippit Inventory Service (`inventory-service`)

**Default Port:** `5004` | **Database:** `zippit_inventory`

Manages store-wise `on_hand_qty` and `reserved_qty` (`available = on_hand - reserved`), atomic reservations with `120s` TTL expiration sweeper, idempotent stock commit/release, offline sales, and physical reconciliation logs.
