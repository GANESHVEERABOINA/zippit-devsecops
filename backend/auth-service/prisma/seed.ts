import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';

const DETERMINISTIC_DEMO_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';

function normalizeAesKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) return Buffer.from(rawKey, 'hex');
  const b64 = Buffer.from(rawKey, 'base64');
  if (b64.length === 32) return b64;
  return crypto.createHash('sha256').update(rawKey).digest();
}

function encryptSeedSecret(plaintext: string, rawKey: string): string {
  const key = normalizeAesKey(rawKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export async function seedAuthDatabase(prisma: PrismaClient) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo seed script is strictly forbidden in production');
  }
  if (process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Set ALLOW_DEMO_SEED=true to execute repeatable non-production seed');
  }
  const demoPassword = process.env.SEED_DEMO_PASSWORD;
  if (!demoPassword || demoPassword.length < 10) {
    throw new Error('SEED_DEMO_PASSWORD (>= 10 chars) must be explicitly provided via environment');
  }
  const mfaKey = process.env.MFA_ENCRYPTION_KEY;
  if (!mfaKey) {
    throw new Error('MFA_ENCRYPTION_KEY must be set to seed admin MFA secret');
  }

  const passwordHash = await argon2.hash(demoPassword, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });

  // 1 Platform Administrator
  await prisma.user.upsert({
    where: { email: 'admin@zippit.local' },
    update: {
      fullName: 'Zippit Platform Administrator',
      role: 'ADMIN',
      status: 'ACTIVE',
      mfaEnabled: true,
      mfaSecretEncrypted: encryptSeedSecret(DETERMINISTIC_DEMO_TOTP_SECRET, mfaKey),
    },
    create: {
      id: '10000000-0000-4000-8000-000000000001',
      email: 'admin@zippit.local',
      phone: '+919000000001',
      fullName: 'Zippit Platform Administrator',
      passwordHash,
      role: 'ADMIN',
      status: 'ACTIVE',
      mfaEnabled: true,
      mfaSecretEncrypted: encryptSeedSecret(DETERMINISTIC_DEMO_TOTP_SECRET, mfaKey),
    },
  });

  // 6 Store Owners (matching the 6 Hyderabad stores)
  const storeOwners = [
    { id: '20000000-0000-4000-8000-000000000001', email: 'owner.freshmart@zippit.local', phone: '+919000010001', fullName: 'Ramesh Rao (FreshMart)' },
    { id: '20000000-0000-4000-8000-000000000002', email: 'owner.dailybasket@zippit.local', phone: '+919000010002', fullName: 'Suresh Reddy (Daily Basket)' },
    { id: '20000000-0000-4000-8000-000000000003', email: 'owner.greenharvest@zippit.local', phone: '+919000010003', fullName: 'Lakshmi Devi (Green Harvest)' },
    { id: '20000000-0000-4000-8000-000000000004', email: 'owner.royalkitchen@zippit.local', phone: '+919000010004', fullName: 'Farhan Siddiqui (Royal Kitchen)' },
    { id: '20000000-0000-4000-8000-000000000005', email: 'owner.freshcuts@zippit.local', phone: '+919000010005', fullName: 'Prakash Goud (Fresh Cuts)' },
    { id: '20000000-0000-4000-8000-000000000006', email: 'owner.sweetcravings@zippit.local', phone: '+919000010006', fullName: 'Ananya Sharma (Sweet Cravings)' },
  ];

  for (const owner of storeOwners) {
    await prisma.user.upsert({
      where: { email: owner.email },
      update: { fullName: owner.fullName, role: 'STORE_OWNER', status: 'ACTIVE' },
      create: {
        id: owner.id,
        email: owner.email,
        phone: owner.phone,
        fullName: owner.fullName,
        passwordHash,
        role: 'STORE_OWNER',
        status: 'ACTIVE',
      },
    });
  }

  // 10 Delivery Partners (9 ACTIVE/approved + 1 PENDING_APPROVAL for admin workflow testing)
  const partnerNames = [
    'Karthik Naidu', 'Vinay Kumar', 'Mahesh Babu K', 'Imran Khan', 'Rajesh Varma',
    'Santosh Yadav', 'Naveen Chary', 'Arjun Singh', 'Deepak Verma', 'Harish Patel',
  ];
  for (let i = 0; i < 10; i += 1) {
    const num = String(i + 1).padStart(2, '0');
    const status = i === 9 ? 'PENDING_APPROVAL' : 'ACTIVE';
    await prisma.user.upsert({
      where: { email: `partner${num}@zippit.local` },
      update: { fullName: partnerNames[i] ?? `Partner ${num}`, role: 'DELIVERY_PARTNER', status },
      create: {
        id: `30000000-0000-4000-8000-0000000000${num}`,
        email: `partner${num}@zippit.local`,
        phone: `+9190000200${num}`,
        fullName: partnerNames[i] ?? `Partner ${num}`,
        passwordHash,
        role: 'DELIVERY_PARTNER',
        status,
      },
    });
  }

  // 20 Fictional Hyderabad Customers
  const customerNames = [
    'Aarav Mehta', 'Priya Nair', 'Rohan Kulkarni', 'Sneha Reddy', 'Vikram Joshi',
    'Kavya Iyer', 'Aditya Rao', 'Divya Sharma', 'Nikhil Varma', 'Pooja Patel',
    'Siddharth Gupta', 'Meera Krishnan', 'Rahul Deshmukh', 'Anjali Menon', 'Kiran Choudhary',
    'Swathi Agarwal', 'Varun Bansal', 'Neha Kapoor', 'Tarun Chatterjee', 'Ritu Sengupta',
  ];
  for (let i = 0; i < 20; i += 1) {
    const num = String(i + 1).padStart(2, '0');
    await prisma.user.upsert({
      where: { email: `customer${num}@zippit.local` },
      update: { fullName: customerNames[i] ?? `Customer ${num}`, role: 'CUSTOMER', status: 'ACTIVE' },
      create: {
        id: `40000000-0000-4000-8000-0000000000${num}`,
        email: `customer${num}@zippit.local`,
        phone: `+9190000300${num}`,
        fullName: customerNames[i] ?? `Customer ${num}`,
        passwordHash,
        role: 'CUSTOMER',
        status: 'ACTIVE',
      },
    });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const prisma = new PrismaClient();
  seedAuthDatabase(prisma)
    .then(() => {
      process.stdout.write('Auth seed completed idempotently (37 accounts).\n');
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
