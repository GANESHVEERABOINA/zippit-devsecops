import { PrismaClient } from '@prisma/client';

export const SEED_STORES = [
  {
    id: '50000000-0000-4000-8000-000000000001',
    ownerUserId: '20000000-0000-4000-8000-000000000001',
    name: 'FreshMart Supermarket',
    slug: 'freshmart-supermarket',
    description: 'Neighborhood supermarket in Ameerpet offering groceries, dairy, baby care, and pooja essentials.',
    storeType: 'Supermarket',
    isOpen: true,
    openingTime: '06:00',
    closingTime: '23:00',
    addressLine: 'Plot 14, Mythri Vanam Road, Ameerpet',
    area: 'Ameerpet',
    pincode: '500016',
    latitude: 17.4375,
    longitude: 78.4482,
    serviceRadiusMeters: 3000,
    avgPrepMinutes: 10,
    fulfillmentScore: 0.97,
  },
  {
    id: '50000000-0000-4000-8000-000000000002',
    ownerUserId: '20000000-0000-4000-8000-000000000002',
    name: 'Daily Basket',
    slug: 'daily-basket',
    description: 'SR Nagar quick-mart for groceries, dairy, cold beverages, and mother & baby care.',
    storeType: 'Supermarket',
    isOpen: true,
    openingTime: '06:00',
    closingTime: '23:00',
    addressLine: '8-3-168, SR Nagar Main Road',
    area: 'SR Nagar',
    pincode: '500038',
    latitude: 17.4436,
    longitude: 78.4410,
    serviceRadiusMeters: 3000,
    avgPrepMinutes: 12,
    fulfillmentScore: 0.95,
  },
  {
    id: '50000000-0000-4000-8000-000000000003',
    ownerUserId: '20000000-0000-4000-8000-000000000003',
    name: 'Green Harvest',
    slug: 'green-harvest',
    description: 'Farm-fresh seasonal vegetables and fruits sourced daily in Punjagutta.',
    storeType: 'Produce Market',
    isOpen: true,
    openingTime: '06:00',
    closingTime: '22:00',
    addressLine: '6-3-661, Punjagutta Cross Road',
    area: 'Punjagutta',
    pincode: '500082',
    latitude: 17.4241,
    longitude: 78.4512,
    serviceRadiusMeters: 3500,
    avgPrepMinutes: 8,
    fulfillmentScore: 0.96,
  },
  {
    id: '50000000-0000-4000-8000-000000000004',
    ownerUserId: '20000000-0000-4000-8000-000000000004',
    name: 'Royal Kitchen',
    slug: 'royal-kitchen',
    description: 'Authentic Hyderabadi biryani, morning tiffins, and freshly cooked snacks in Begumpet.',
    storeType: 'Restaurant',
    isOpen: true,
    openingTime: '07:00',
    closingTime: '23:30',
    addressLine: '1-10-44, Sardar Patel Road, Begumpet',
    area: 'Begumpet',
    pincode: '500016',
    latitude: 17.4399,
    longitude: 78.4608,
    serviceRadiusMeters: 3500,
    avgPrepMinutes: 18,
    fulfillmentScore: 0.93,
  },
  {
    id: '50000000-0000-4000-8000-000000000005',
    ownerUserId: '20000000-0000-4000-8000-000000000005',
    name: 'Fresh Cuts',
    slug: 'fresh-cuts',
    description: 'Hygienic fresh fish, mutton, and antibiotic-free poultry in Somajiguda.',
    storeType: 'Meat & Seafood',
    isOpen: false, // Seeded as CLOSED initially to demonstrate closed-store handling
    openingTime: '07:00',
    closingTime: '20:30',
    addressLine: '6-3-1112, Raj Bhavan Road, Somajiguda',
    area: 'Somajiguda',
    pincode: '500082',
    latitude: 17.4209,
    longitude: 78.4583,
    serviceRadiusMeters: 3000,
    avgPrepMinutes: 15,
    fulfillmentScore: 0.92,
  },
  {
    id: '50000000-0000-4000-8000-000000000006',
    ownerUserId: '20000000-0000-4000-8000-000000000006',
    name: 'Sweet Cravings',
    slug: 'sweet-cravings',
    description: 'Artisanal cakes, traditional Telugu sweets, and evening savory snacks.',
    storeType: 'Bakery & Mithai',
    isOpen: true,
    openingTime: '08:30',
    closingTime: '23:00',
    addressLine: '7-1-415, Sanjeeva Reddy Nagar Circle',
    area: 'SR Nagar',
    pincode: '500038',
    latitude: 17.4480,
    longitude: 78.4385,
    serviceRadiusMeters: 3000,
    avgPrepMinutes: 12,
    fulfillmentScore: 0.96,
  },
];

export async function seedStoresDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed stores');
  }
  for (const s of SEED_STORES) {
    await prisma.store.upsert({
      where: { id: s.id },
      update: { ...s, approvalStatus: 'APPROVED' },
      create: {
        ...s,
        approvalStatus: 'APPROVED',
        approvedBy: '10000000-0000-4000-8000-000000000001',
        approvedAt: new Date(),
      },
    });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedStoresDatabase(prisma)
    .then(() => process.stdout.write('6 Hyderabad stores seeded idempotently.\n'))
    .finally(() => prisma.$disconnect());
}
