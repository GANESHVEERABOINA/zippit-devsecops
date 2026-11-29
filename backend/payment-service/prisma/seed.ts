import { PrismaClient } from '@prisma/client';

export async function seedPaymentsDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed payments');
  }

  await prisma.feePolicy.upsert({
    where: { code: 'DEFAULT' },
    update: {},
    create: {
      id: '90000000-0000-4000-8000-000000000001',
      code: 'DEFAULT',
      deliveryChargePaise: 3000,
      freeDeliveryThresholdPaise: 59900,
      platformFeePaise: 500,
      storeCommissionBps: 1000,
    },
  });

  // Successful historical delivered order (₹500 subtotal -> ₹535 customer total, ₹450 store net, ₹30 partner, ₹55 gross platform)
  const ordSuccessId = 'a0000000-0000-4000-8000-000000000001';
  await prisma.paymentTransaction.upsert({
    where: { orderId: ordSuccessId },
    update: {},
    create: {
      id: '91000000-0000-4000-8000-000000000001',
      orderId: ordSuccessId,
      customerId: '40000000-0000-4000-8000-000000000001',
      storeId: '50000000-0000-4000-8000-000000000001',
      storeOwnerUserId: '20000000-0000-4000-8000-000000000001',
      idempotencyKey: 'seed-pay-0001',
      method: 'UPI_SIM',
      status: 'SUCCEEDED',
      isSimulated: true,
      subtotalPaise: 50000,
      deliveryChargePaise: 3000,
      platformFeePaise: 500,
      customerTotalPaise: 53500,
      storeCommissionBps: 1000,
      storeCommissionPaise: 5000,
      storeNetSettlementPaise: 45000,
      partnerCompensationPaise: 3000,
      platformGrossRevPaise: 5500,
    },
  });

  await prisma.storeSettlement.upsert({
    where: { orderId: ordSuccessId },
    update: {},
    create: {
      id: '92000000-0000-4000-8000-000000000001',
      orderId: ordSuccessId,
      storeId: '50000000-0000-4000-8000-000000000001',
      storeOwnerUserId: '20000000-0000-4000-8000-000000000001',
      grossSubtotalPaise: 50000,
      commissionPaise: 5000,
      netSettlementPaise: 45000,
      platformFeePaise: 500,
      platformGrossPaise: 5500,
      status: 'COMPLETED',
      isSimulated: true,
    },
  });

  await prisma.partnerEarning.upsert({
    where: { orderId: ordSuccessId },
    update: {},
    create: {
      id: '93000000-0000-4000-8000-000000000001',
      orderId: ordSuccessId,
      partnerId: '31000000-0000-4000-8000-000000000001',
      partnerUserId: '30000000-0000-4000-8000-000000000001',
      compensationPaise: 3000,
      isSimulated: true,
    },
  });

  // Historical failed payment order
  const ordFailId = 'a0000000-0000-4000-8000-000000000002';
  await prisma.paymentTransaction.upsert({
    where: { orderId: ordFailId },
    update: {},
    create: {
      id: '91000000-0000-4000-8000-000000000002',
      orderId: ordFailId,
      customerId: '40000000-0000-4000-8000-000000000002',
      storeId: '50000000-0000-4000-8000-000000000002',
      storeOwnerUserId: '20000000-0000-4000-8000-000000000002',
      idempotencyKey: 'seed-pay-0002',
      method: 'CARD_SIM',
      status: 'FAILED',
      isSimulated: true,
      subtotalPaise: 24000,
      deliveryChargePaise: 3000,
      platformFeePaise: 500,
      customerTotalPaise: 27500,
      storeCommissionBps: 1000,
      storeCommissionPaise: 2400,
      storeNetSettlementPaise: 21600,
      partnerCompensationPaise: 3000,
      platformGrossRevPaise: 2900,
      failureReason: 'Simulated authorization declined',
    },
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedPaymentsDatabase(prisma).then(() => process.stdout.write('Payment policy & demo settlements seeded.\n')).finally(() => prisma.$disconnect());
}
