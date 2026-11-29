# ZIPPIT — RabbitMQ Event Contracts & Topology

## 1. Broker Topology

- **Primary Exchange:** `zippit.events` (`type: topic`, `durable: true`)
- **Dead-Letter Exchange:** `zippit.dlx` (`type: topic`, `durable: true`)
- **Delivery Semantics:** At-least-once delivery with publisher confirms, manual consumer `ack` / `nack`, bounded retry queues (`5s`, `30s`, max 3 attempts), dead-letter queue (`<queue>.dlq`), and consumer-side `processed_events` deduplication table.
- **Privacy Rule:** Event payloads MUST NEVER include passwords, tokens, MFA secrets, raw payment instruments, or full street addresses unless scoped strictly to authorized fulfillment steps.

---

## 2. Canonical Event Envelope (`v1.0`)

```json
{
  "eventId": "f3a9d820-6f2a-4c31-9e9e-6c99a0fd3f11",
  "eventType": "order.confirmed",
  "eventVersion": "1.0",
  "occurredAt": "2026-11-29T08:00:00.000Z",
  "correlationId": "c1f80e44-29ea-40d4-94d4-6f0f029be522",
  "producer": "order-service",
  "payload": {}
}
```

---

## 3. Event Catalog (25+ Versioned Domain Events)

| Event Type | Version | Producer | Consumers | Queue(s) | Key Payload Fields |
|---|---|---|---|---|---|
| `user.created` | `1.0` | `auth-service` | `user-service`, `notification-service` | `user.events.q`, `notification.events.q` | `userId`, `role`, `fullName`, `email` |
| `store.registered` | `1.0` | `store-service` | `notification-service` | `notification.events.q` | `storeId`, `ownerUserId`, `storeName`, `city` |
| `store.approved` | `1.0` | `store-service` | `catalog-service`, `notification-service` | `catalog.events.q`, `notification.events.q` | `storeId`, `ownerUserId`, `approvedBy` |
| `store.suspended` | `1.0` | `store-service` | `catalog-service`, `cart-service`, `notification-service` | `catalog.events.q`, `cart.events.q`, `notification.events.q` | `storeId`, `ownerUserId`, `reason` |
| `catalog.product_updated` | `1.0` | `catalog-service` | `cart-service`, `inventory-service` | `cart.events.q`, `inventory.events.q` | `storeId`, `listingId`, `productId`, `pricePaise`, `isActive` |
| `inventory.updated` | `1.0` | `inventory-service` | `catalog-service`, `notification-service` | `catalog.events.q`, `notification.events.q` | `storeId`, `listingId`, `availableQty`, `lowStock` |
| `inventory.reserved` | `1.0` | `inventory-service` | `order-service` | `order.events.q` | `orderId`, `reservationId`, `storeId`, `expiresAt` |
| `inventory.reservation_failed` | `1.0` | `inventory-service` | `order-service` | `order.events.q` | `orderId`, `storeId`, `shortages` |
| `inventory.released` | `1.0` | `inventory-service` | `order-service` | `order.events.q` | `orderId`, `reservationId`, `reason` |
| `order.created` | `1.0` | `order-service` | `notification-service` | `notification.events.q` | `orderId`, `customerId`, `storeId`, `totalPaise` |
| `order.accepted` | `1.0` | `order-service` | `notification-service` | `notification.events.q` | `orderId`, `customerId`, `storeId` |
| `order.rejected` | `1.0` | `order-service` | `inventory-service`, `notification-service` | `inventory.events.q`, `notification.events.q` | `orderId`, `storeId`, `reason`, `hasAlternatives` |
| `order.confirmed` | `1.0` | `order-service` | `notification-service` | `notification.events.q` | `orderId`, `customerId`, `storeId`, `totalPaise` |
| `order.cancelled` | `1.0` | `order-service` | `inventory-service`, `payment-service`, `delivery-service`, `notification-service` | `inventory.events.q`, `payment.events.q`, `delivery.events.q`, `notification.events.q` | `orderId`, `cancelledBy`, `reason`, `refundRequired` |
| `order.ready_for_pickup` | `1.0` | `order-service` | `delivery-service`, `notification-service` | `delivery.events.q`, `notification.events.q` | `orderId`, `storeId`, `pickupLat`, `pickupLng` |
| `payment.succeeded` | `1.0` | `payment-service` | `order-service`, `notification-service` | `order.events.q`, `notification.events.q` | `orderId`, `paymentId`, `amountPaise`, `method` |
| `payment.failed` | `1.0` | `payment-service` | `order-service`, `notification-service` | `order.events.q`, `notification.events.q` | `orderId`, `paymentId`, `failureReason` |
| `payment.refunded` | `1.0` | `payment-service` | `order-service`, `notification-service` | `order.events.q`, `notification.events.q` | `orderId`, `refundId`, `amountPaise` |
| `delivery.assigned` | `1.0` | `delivery-service` | `order-service`, `notification-service` | `order.events.q`, `notification.events.q` | `orderId`, `assignmentId`, `partnerId`, `offerExpiresAt` |
| `delivery.accepted` | `1.0` | `delivery-service` | `order-service`, `notification-service` | `order.events.q`, `notification.events.q` | `orderId`, `assignmentId`, `partnerId` |
| `delivery.rejected` | `1.0` | `delivery-service` | `notification-service` | `notification.events.q` | `orderId`, `assignmentId`, `partnerId`, `reason` |
| `delivery.picked_up` | `1.0` | `delivery-service` | `order-service`, `notification-service` | `order.events.q`, `notification.events.q` | `orderId`, `assignmentId`, `partnerId` |
| `delivery.status_updated` | `1.0` | `delivery-service` | `order-service`, `notification-service` | `order.events.q`, `notification.events.q` | `orderId`, `status` |
| `delivery.completed` | `1.0` | `delivery-service` | `order-service`, `payment-service`, `notification-service` | `order.events.q`, `payment.events.q`, `notification.events.q` | `orderId`, `assignmentId`, `partnerId`, `deliveredAt` |
| `settlement.completed` | `1.0` | `payment-service` | `notification-service` | `notification.events.q` | `settlementId`, `orderId`, `storeId`, `storeNetPaise`, `partnerCompPaise` |
