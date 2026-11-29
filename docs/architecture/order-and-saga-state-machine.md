# Order State Machine & Two-Phase Inventory Saga

`order-service` enforces an explicit transition table across 15 states (`PENDING_STORE_CONFIRMATION`, `STORE_ACCEPTED`, `PAYMENT_PENDING`, `PAYMENT_FAILED`, `CONFIRMED`, `PREPARING`, `READY_FOR_PICKUP`, `AWAITING_DELIVERY_PARTNER`, `PARTNER_ASSIGNED`, `PICKED_UP`, `OUT_FOR_DELIVERY`, `DELIVERED`, `CANCELLED`, `REFUND_PENDING`, `REFUNDED`).

```mermaid
stateDiagram-v2
  [*] --> PENDING_STORE_CONFIRMATION : Place Order + Reserve Inventory (120s TTL)
  PENDING_STORE_CONFIRMATION --> STORE_ACCEPTED : Store Confirms Physical Stock
  PENDING_STORE_CONFIRMATION --> CANCELLED : Store Rejects / 120s Timeout -> Release Hold
  STORE_ACCEPTED --> PAYMENT_PENDING
  PAYMENT_PENDING --> CONFIRMED : Payment Succeeded (UPI/CARD/COD Sim)
  PAYMENT_PENDING --> PAYMENT_FAILED : Simulated Failure -> Release Hold
  CONFIRMED --> PREPARING : Commit Inventory (on_hand_qty -= qty)
  PREPARING --> READY_FOR_PICKUP : Emit order.ready_for_pickup
  READY_FOR_PICKUP --> AWAITING_DELIVERY_PARTNER
  AWAITING_DELIVERY_PARTNER --> PARTNER_ASSIGNED : delivery.accepted
  PARTNER_ASSIGNED --> PICKED_UP : delivery.picked_up
  PICKED_UP --> OUT_FOR_DELIVERY : delivery.status_updated
  OUT_FOR_DELIVERY --> DELIVERED : delivery.completed -> Settlement & Payouts
```

- **Fallback Alternative Store Safeguard:** When a store rejects an order, `order-service` releases inventory, queries `catalog-service` & `inventory-service` for nearby stores holding all items, and records price deltas in `alternative_options`. A fallback order is created **only** after the customer calls `POST /orders/:id/confirm-alternative` confirming the exact `expectedTotalPaise`.
