import { PrismaClient } from '@prisma/client';

export async function seedNotificationsDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed notifications');
  }

  const rows = [
    {
      id: 'b0000000-0000-4000-8000-000000000001',
      userId: '40000000-0000-4000-8000-000000000001',
      recipientRole: 'CUSTOMER',
      channel: 'IN_APP' as const,
      eventType: 'delivery.completed',
      title: 'Order Delivered — FreshMart Supermarket',
      body: 'Order ZPT-DEMO-1001 was delivered to your Home address in Ameerpet.',
      status: 'SENT' as const,
    },
    {
      id: 'b0000000-0000-4000-8000-000000000002',
      userId: '20000000-0000-4000-8000-000000000001',
      recipientRole: 'STORE_OWNER',
      channel: 'IN_APP' as const,
      eventType: 'payment.settled',
      title: 'Store Settlement Completed',
      body: '₹450.00 net settlement credited for order ZPT-DEMO-1001.',
      status: 'SENT' as const,
    },
    {
      id: 'b0000000-0000-4000-8000-000000000003',
      userId: '30000000-0000-4000-8000-000000000001',
      recipientRole: 'DELIVERY_PARTNER',
      channel: 'PUSH_SIM' as const,
      eventType: 'delivery.completed',
      title: 'Delivery Payout Recorded',
      body: '₹30.00 delivery earning added for Ameerpet dropoff.',
      status: 'SENT' as const,
    },
  ];

  for (const r of rows) {
    await prisma.notification.upsert({
      where: { id: r.id },
      update: {},
      create: { ...r, isSimulated: true },
    });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedNotificationsDatabase(prisma)
    .then(() => process.stdout.write('Demo notifications seeded.\n'))
    .finally(() => prisma.$disconnect());
}
