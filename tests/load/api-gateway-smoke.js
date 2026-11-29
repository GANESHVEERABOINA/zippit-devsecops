import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 20 },
    { duration: '1m', target: 50 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<300'],
  },
};

const BASE = __ENV.ZIPPIT_GATEWAY_URL || 'http://localhost:8080';

export default function () {
  const storesRes = http.get(`${BASE}/api/v1/stores/nearby?lat=17.4375&lng=78.4483`);
  check(storesRes, { 'nearby stores 200': (r) => r.status === 200 });

  const catRes = http.get(`${BASE}/api/v1/catalog/categories`);
  check(catRes, { 'categories 200': (r) => r.status === 200 });

  const listRes = http.get(`${BASE}/api/v1/catalog/listings?category=dairy-products`);
  check(listRes, { 'listings 200': (r) => r.status === 200 });

  sleep(0.5);
}
