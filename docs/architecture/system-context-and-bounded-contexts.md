# System Context & Bounded Contexts

ZIPPIT decomposes the hyperlocal multi-vendor marketplace into 11 domain-driven bounded contexts fronted by a stateless API Gateway (`8080`):

```mermaid
flowchart LR
  C["Customer App (:3000)"] --> GW["API Gateway (:8080)"]
  A["Admin Dashboard (:3001)"] --> GW
  D["Delivery Portal (:3002)"] --> GW
  S["Store Portal (:3003)"] --> GW

  GW --> Auth["auth-service (:5001)"]
  GW --> User["user-service (:5002)"]
  GW --> Store["store-service (:5011, PostGIS)"]
  GW --> Cat["catalog-service (:5003)"]
  GW --> Inv["inventory-service (:5004)"]
  GW --> Cart["cart-service (:5005)"]
  GW --> Ord["order-service (:5006)"]
  GW --> Pay["payment-service (:5007)"]
  GW --> Del["delivery-service (:5008, PostGIS)"]
  GW --> Notif["notification-service (:5009)"]
  GW --> Sup["support-service (:5010)"]

  Ord -. "zippit.events (RabbitMQ)" .- Pay
  Ord -. "zippit.events (RabbitMQ)" .- Del
  Ord -. "zippit.events (RabbitMQ)" .- Notif
```

- **Zero Phantom Warehouses:** `catalog-service` and `inventory-service` serve only approved local merchant store SKUs and physical on-hand shelf quantities (`on_hand_qty - reserved_qty`).
- **Asynchronous Consistency:** Cross-boundary side effects rely on transactional PostgreSQL `outbox_events` + RabbitMQ topic exchange `zippit.events` + idempotent `processed_events`.
