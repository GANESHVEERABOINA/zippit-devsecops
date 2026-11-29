import { PrismaClient } from '@prisma/client';
import { computeAvailability } from '../src/services/inventory.service.js';

function buildSeedInventoryDefs() {
  const batches = [
    { start: 1, count: 40, storeId: '50000000-0000-4000-8000-000000000001', ownerUserId: '20000000-0000-4000-8000-000000000001' },
    { start: 41, count: 40, storeId: '50000000-0000-4000-8000-000000000002', ownerUserId: '20000000-0000-4000-8000-000000000002' },
    { start: 81, count: 25, storeId: '50000000-0000-4000-8000-000000000003', ownerUserId: '20000000-0000-4000-8000-000000000003' },
    { start: 106, count: 30, storeId: '50000000-0000-4000-8000-000000000004', ownerUserId: '20000000-0000-4000-8000-000000000004' },
    { start: 136, count: 15, storeId: '50000000-0000-4000-8000-000000000005', ownerUserId: '20000000-0000-4000-8000-000000000005' },
    { start: 151, count: 20, storeId: '50000000-0000-4000-8000-000000000006', ownerUserId: '20000000-0000-4000-8000-000000000006' },
  ];

  const items: Array<{ id: string; storeId: string; ownerUserId: string; listingId: string; productId: string; onHandQty: number; lowStockThreshold: number }> = [];
  for (const b of batches) {
    for (let offset = 0; offset < b.count; offset += 1) {
      const idx = b.start + offset;
      const isOutOfStock = idx === 40 || idx === 80 || idx === 105 || idx === 150;
      const isLowStock = idx === 38 || idx === 39 || idx === 79 || idx === 104 || idx === 135 || idx === 170;
      const onHandQty = isOutOfStock ? 0 : isLowStock ? 3 : 24 + (idx % 25);
      items.push({
        id: `81000000-0000-4000-8000-${String(idx).padStart(12, '0')}`,
        storeId: b.storeId,
        ownerUserId: b.ownerUserId,
        listingId: `80000000-0000-4000-8000-${String(idx).padStart(12, '0')}`,
        productId: `70000000-0000-4000-8000-${String(((idx - 1) % 140) + 1).padStart(12, '0')}`,
        onHandQty,
        lowStockThreshold: 5,
      });
    }
  }
  return items;
}

export async function seedInventoryDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed inventory');
  }
  for (const it of buildSeedInventoryDefs()) {
    const availabilityStatus = computeAvailability(it.onHandQty, 0, it.lowStockThreshold);
    await prisma.inventoryItem.upsert({
      where: { listingId: it.listingId },
      update: { onHandQty: it.onHandQty, reservedQty: 0, availabilityStatus },
      create: { ...it, reservedQty: 0, availabilityStatus },
    });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedInventoryDatabase(prisma)
    .then(() => process.stdout.write('170 store inventory items seeded idempotently.\n'))
    .finally(() => prisma.$disconnect());
}
