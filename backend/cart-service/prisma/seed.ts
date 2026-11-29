import { PrismaClient } from '@prisma/client';

export async function seedCartDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed cart');
  }
  const cartId = '42000000-0000-4000-8000-000000000001';
  await prisma.cart.upsert({
    where: { customerId: '40000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: cartId,
      customerId: '40000000-0000-4000-8000-000000000001',
      storeId: '50000000-0000-4000-8000-000000000001',
      storeName: 'FreshMart Supermarket',
      items: {
        create: [
          {
            id: '42100000-0000-4000-8000-000000000001',
            listingId: '80000000-0000-4000-8000-000000000016',
            productId: '70000000-0000-4000-8000-000000000021',
            productName: 'Dodla Toned Milk',
            unitLabel: '500 ml',
            imageUrl: '/assets/categories/dairy-products.png',
            unitPricePaise: 2800,
            quantity: 2,
          },
        ],
      },
    },
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedCartDatabase(prisma).then(() => process.stdout.write('Demo cart seeded.\n')).finally(() => prisma.$disconnect());
}
