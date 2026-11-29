import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const HYD_AREAS = [
  { area: 'Ameerpet', pincode: '500016', lat: 17.4375, lng: 78.4482 },
  { area: 'SR Nagar', pincode: '500038', lat: 17.4436, lng: 78.4410 },
  { area: 'Punjagutta', pincode: '500082', lat: 17.4241, lng: 78.4512 },
  { area: 'Begumpet', pincode: '500016', lat: 17.4399, lng: 78.4608 },
  { area: 'Somajiguda', pincode: '500082', lat: 17.4209, lng: 78.4583 },
];

export async function seedUsersDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true in non-production to seed user profiles');
  }

  const customerNames = [
    'Aarav Mehta', 'Priya Nair', 'Rohan Kulkarni', 'Sneha Reddy', 'Vikram Joshi',
    'Kavya Iyer', 'Aditya Rao', 'Divya Sharma', 'Nikhil Varma', 'Pooja Patel',
    'Siddharth Gupta', 'Meera Krishnan', 'Rahul Deshmukh', 'Anjali Menon', 'Kiran Choudhary',
    'Swathi Agarwal', 'Varun Bansal', 'Neha Kapoor', 'Tarun Chatterjee', 'Ritu Sengupta',
  ];

  for (let i = 0; i < 20; i += 1) {
    const num = String(i + 1).padStart(2, '0');
    const userId = `40000000-0000-4000-8000-0000000000${num}`;
    const fullName = customerNames[i] ?? `Customer ${num}`;
    const phone = `+9190000300${num}`;
    await prisma.userProfile.upsert({
      where: { userId },
      update: { fullName, phone, role: 'CUSTOMER' },
      create: {
        userId,
        email: `customer${num}@zippit.local`,
        fullName,
        phone,
        role: 'CUSTOMER',
        preferredPaymentMode: 'UPI_SIM',
      },
    });

    const loc = HYD_AREAS[i % HYD_AREAS.length]!;
    const addrId = `41000000-0000-4000-8000-0000000000${num}`;
    await prisma.address.upsert({
      where: { id: addrId },
      update: {
        area: loc.area,
        pincode: loc.pincode,
        latitude: loc.lat + (i % 3) * 0.001,
        longitude: loc.lng + (i % 3) * 0.001,
      },
      create: {
        id: addrId,
        userId,
        label: 'Home',
        recipient: fullName,
        phone,
        line1: `Flat ${101 + i}, Sai Residency, ${loc.area}`,
        landmark: `Near ${loc.area} Metro Station`,
        area: loc.area,
        city: 'Hyderabad',
        pincode: loc.pincode,
        latitude: loc.lat + (i % 3) * 0.001,
        longitude: loc.lng + (i % 3) * 0.001,
        isDefault: true,
      },
    });
  }
  void crypto;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedUsersDatabase(prisma)
    .then(() => process.stdout.write('User profiles & Hyderabad addresses seed complete.\n'))
    .finally(() => prisma.$disconnect());
}
