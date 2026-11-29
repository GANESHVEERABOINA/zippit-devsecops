import { PrismaClient } from '@prisma/client';

export async function seedSupportDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed support data');
  }

  await prisma.orderFeedback.upsert({
    where: { orderId: 'a0000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: 'c0000000-0000-4000-8000-000000000001',
      orderId: 'a0000000-0000-4000-8000-000000000001',
      customerId: '40000000-0000-4000-8000-000000000001',
      storeId: '50000000-0000-4000-8000-000000000001',
      storeRating: 5,
      deliveryRating: 5,
      comment: 'Fresh groceries packed neatly and arrived in 15 minutes at Ameerpet.',
    },
  });

  await prisma.supportTicket.upsert({
    where: { id: 'c1000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: 'c1000000-0000-4000-8000-000000000001',
      ticketNumber: 'TKT-DEMO-1001',
      requesterId: '40000000-0000-4000-8000-000000000002',
      requesterRole: 'CUSTOMER',
      orderId: 'a0000000-0000-4000-8000-000000000002',
      category: 'PAYMENT_HELP',
      subject: 'Card simulation declined — verifying no charge deducted',
      description: 'My simulated card payment returned PAYMENT_FAILED; checking confirmation.',
      priority: 'MEDIUM',
      status: 'RESOLVED',
      resolutionNote: 'Confirmed simulated payment failed before capture and inventory hold was released.',
      assignedAdminId: '10000000-0000-4000-8000-000000000001',
      resolvedAt: new Date('2026-01-02T12:00:00Z'),
    },
  });

  await prisma.orderDispute.upsert({
    where: { id: 'c2000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: 'c2000000-0000-4000-8000-000000000001',
      disputeNumber: 'DSP-DEMO-1001',
      orderId: 'a0000000-0000-4000-8000-000000000001',
      raisedById: '40000000-0000-4000-8000-000000000001',
      raisedByRole: 'CUSTOMER',
      storeId: '50000000-0000-4000-8000-000000000001',
      category: 'DAMAGED_GOODS',
      description: 'Outer paper bag got slightly damp during drizzle.',
      requestedRefundPaise: 5000,
      status: 'OPEN',
    },
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedSupportDatabase(prisma)
    .then(() => process.stdout.write('Demo support feedback, tickets, and disputes seeded.\n'))
    .finally(() => prisma.$disconnect());
}
