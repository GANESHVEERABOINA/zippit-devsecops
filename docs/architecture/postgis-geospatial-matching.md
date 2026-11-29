# PostGIS Geospatial Matching & Concurrency Dispatch

Both `store-service` (`zippit_stores`) and `delivery-service` (`zippit_delivery`) install `CREATE EXTENSION IF NOT EXISTS postgis;` and create `GIST` spatial indexes over WGS 84 `geography(Point, 4326)` columns:

## 1. Store Discovery (`store-service`)
- Uses `ST_DWithin(location, ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography, delivery_radius_km * 1000)` paired with `ST_Distance` to return eligible approved Hyderabad stores sorted by distance.
- Results are cached briefly in Redis with graceful fallback to PostGIS when Redis is offline.

## 2. Nearest Delivery Partner Dispatch (`delivery-service`)
1. Queries approved `ONLINE_AVAILABLE` partners with `active_assignment_count < 2` excluding previously declined/expired candidates for that `orderId`.
2. Evaluates a **2 km radius (`2000m`)** first; if none found, expands automatically to **5 km (`5000m`)**.
3. Orders by `active_assignment_count ASC, distanceKm ASC, rating_avg DESC` with PostgreSQL **`FOR UPDATE SKIP LOCKED`** so multiple service pods never offer the same driver concurrently.
4. Enforces a **30-second** offer window (`offer_expires_at`); expired or declined offers automatically re-dispatch to the next candidate.
