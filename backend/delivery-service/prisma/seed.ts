import { PrismaClient } from '@prisma/client';

const SEED_PARTNERS = [
  { n: '01', name: 'Kiran Kumar', phone: '+919849001001', vehicle: 'TWO_WHEELER', plate: 'TS09EF1101', area: 'Ameerpet', lat: 17.4371, lng: 78.4481, approval: 'APPROVED' as const, avail: 'ONLINE_AVAILABLE' as const, active: 0, completed: 142 },
  { n: '02', name: 'Raju Yadav', phone: '+919849001002', vehicle: 'EV_SCOOTER', plate: 'TS09EV2202', area: 'SR Nagar', lat: 17.4442, lng: 78.4451, approval: 'APPROVED' as const, avail: 'ONLINE_AVAILABLE' as const, active: 0, completed: 98 },
  { n: '03', name: 'Syed Imtiaz', phone: '+919849001003', vehicle: 'TWO_WHEELER', plate: 'TS09EF3303', area: 'Punjagutta', lat: 17.4261, lng: 78.4519, approval: 'APPROVED' as const, avail: 'ONLINE_AVAILABLE' as const, active: 0, completed: 215 },
  { n: '04', name: 'Venkatesh Rao', phone: '+919849001004', vehicle: 'EV_SCOOTER', plate: 'TS09EV4404', area: 'Begumpet', lat: 17.4447, lng: 78.4664, approval: 'APPROVED' as const, avail: 'ONLINE_AVAILABLE' as const, active: 0, completed: 64 },
  { n: '05', name: 'Prakash Goud', phone: '+919849001005', vehicle: 'TWO_WHEELER', plate: 'TS09EF5505', area: 'Somajiguda', lat: 17.4209, lng: 78.4593, approval: 'APPROVED' as const, avail: 'ONLINE_AVAILABLE' as const, active: 0, completed: 118 },
  { n: '06', name: 'Naveen Reddy', phone: '+919849001006', vehicle: 'BICYCLE', plate: 'HYD-EV-06', area: 'Balkampet', lat: 17.4485, lng: 78.4540, approval: 'APPROVED' as const, avail: 'ONLINE_AVAILABLE' as const, active: 0, completed: 51 },
  { n: '07', name: 'Salman Khan', phone: '+919849001007', vehicle: 'TWO_WHEELER', plate: 'TS09EF7707', area: 'Erragadda', lat: 17.4541, lng: 78.4310, approval: 'APPROVED' as const, avail: 'OFFLINE' as const, active: 0, completed: 79 },
  { n: '08', name: 'Harish Varma', phone: '+919849001008', vehicle: 'EV_SCOOTER', plate: 'TS09EV8808', area: 'Sanath Nagar', lat: 17.4573, lng: 78.4426, approval: 'APPROVED' as const, avail: 'OFFLINE' as const, active: 0, completed: 33 },
  { n: '09', name: 'Arjun Naik', phone: '+919849001009', vehicle: 'TWO_WHEELER', plate: 'TS09EF9909', area: 'Yousufguda', lat: 17.4342, lng: 78.4368, approval: 'APPROVED' as const, avail: 'ON_DELIVERY' as const, active: 1, completed: 184 },
  { n: '10', name: 'Deepak Sharma', phone: '+919849001010', vehicle: 'TWO_WHEELER', plate: 'TS09EF1010', area: 'Ameerpet', lat: 17.4388, lng: 78.4472, approval: 'PENDING_APPROVAL' as const, avail: 'OFFLINE' as const, active: 0, completed: 0 },
];

export async function seedDeliveryDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed delivery partners');
  }

  for (const p of SEED_PARTNERS) {
    const id = `31000000-0000-4000-8000-0000000000${p.n}`;
    const userId = `30000000-0000-4000-8000-0000000000${p.n}`;
    await prisma.deliveryPartner.upsert({
      where: { userId },
      update: {},
      create: {
        id,
        userId,
        fullName: p.name,
        phone: p.phone,
        vehicleType: p.vehicle,
        vehicleNumber: p.plate,
        approvalStatus: p.approval,
        availabilityStatus: p.avail,
        currentArea: p.area,
        currentLat: p.lat,
        currentLng: p.lng,
        activeAssignmentCount: p.active,
        ratingAvg: p.approval === 'PENDING_APPROVAL' ? 5.0 : 4.8,
        completedDeliveries: p.completed,
      },
    });
    await prisma.$executeRaw`
      UPDATE delivery_partners
      SET current_location = ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography
      WHERE id = ${id}::uuid
    `;
  }

  // Historical delivered assignment matching order-service & payment-service
  await prisma.deliveryAssignment.upsert({
    where: { orderId: 'a0000000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: '32000000-0000-4000-8000-000000000001',
      orderId: 'a0000000-0000-4000-8000-000000000001',
      orderNumber: 'ZPT-DEMO-1001',
      storeId: '50000000-0000-4000-8000-000000000001',
      storeName: 'FreshMart Supermarket',
      pickupLat: 17.4368,
      pickupLng: 78.4479,
      customerId: '40000000-0000-4000-8000-000000000001',
      deliveryLabel: 'Home',
      deliveryArea: 'Ameerpet, Hyderabad',
      deliveryAddressLine: 'Flat 302, Sai Srinivasa Nilayam, Maitrivanam Road, Ameerpet',
      deliveryLat: 17.4375,
      deliveryLng: 78.4483,
      partnerId: '31000000-0000-4000-8000-000000000001',
      partnerUserId: '30000000-0000-4000-8000-000000000001',
      status: 'DELIVERED',
      compensationPaise: 3000,
      acceptedAt: new Date('2026-01-01T10:04:00Z'),
      pickedUpAt: new Date('2026-01-01T10:11:00Z'),
      deliveredAt: new Date('2026-01-01T10:19:00Z'),
    },
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedDeliveryDatabase(prisma)
    .then(() => process.stdout.write('10 Hyderabad delivery partners & sample delivered assignment seeded.\n'))
    .finally(() => prisma.$disconnect());
}
