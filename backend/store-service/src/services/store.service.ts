import crypto from 'node:crypto';
import { Prisma, type PrismaClient, type Store, type StoreApprovalStatus } from '@prisma/client';
import { ConflictError, ForbiddenError, NotFoundError, type CacheClient, type ServiceMetrics } from '../lib/infra.js';

export interface NearbyStoreResult {
  id: string;
  name: string;
  slug: string;
  description: string;
  storeType: string;
  area: string;
  city: string;
  pincode: string;
  latitude: number;
  longitude: number;
  serviceRadiusMeters: number;
  isOpen: boolean;
  openingTime: string;
  closingTime: string;
  avgPrepMinutes: number;
  fulfillmentScore: number;
  straightLineDistanceKm: number;
  distanceDisclaimer: string;
}

export interface StoreRepository {
  findNearbyRaw: (lat: number, lng: number, includeClosed: boolean) => Promise<NearbyStoreResult[]>;
}

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371e3;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export class StoreService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly cache: CacheClient,
    private readonly metrics: ServiceMetrics,
    private readonly defaultRadiusMeters: number,
    private readonly customNearbyFinder?: StoreRepository['findNearbyRaw'],
  ) {}

  async registerStore(
    ownerUserId: string,
    input: {
      name: string;
      description: string;
      storeType: string;
      addressLine: string;
      area: string;
      city?: string;
      pincode: string;
      latitude: number;
      longitude: number;
      openingTime?: string;
      closingTime?: string;
      serviceRadiusMeters?: number;
    },
    correlationId: string,
  ) {
    const slug = `${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${crypto.randomUUID().slice(0, 6)}`;
    const id = crypto.randomUUID();
    const eventId = crypto.randomUUID();

    const store = await this.prisma.$transaction(async (tx) => {
      const created = await tx.store.create({
        data: {
          id,
          ownerUserId,
          name: input.name.trim(),
          slug,
          description: input.description.trim(),
          storeType: input.storeType.trim(),
          approvalStatus: 'PENDING_APPROVAL',
          isOpen: false,
          openingTime: input.openingTime ?? '07:00',
          closingTime: input.closingTime ?? '22:30',
          addressLine: input.addressLine.trim(),
          area: input.area.trim(),
          city: input.city ?? 'Hyderabad',
          pincode: input.pincode,
          latitude: input.latitude,
          longitude: input.longitude,
          serviceRadiusMeters: input.serviceRadiusMeters ?? this.defaultRadiusMeters,
        },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId,
          eventType: 'store.registered',
          eventVersion: '1.0',
          correlationId,
          payload: { storeId: created.id, ownerUserId, storeName: created.name, area: created.area, city: created.city },
        },
      });
      return created;
    });

    return store;
  }

  async findNearbyStores(lat: number, lng: number, includeClosed = false): Promise<NearbyStoreResult[]> {
    const cacheKey = `nearby:${lat.toFixed(3)}:${lng.toFixed(3)}:${includeClosed ? 'all' : 'open'}`;
    const cached = await this.cache.getJson<NearbyStoreResult[]>(cacheKey);
    if (cached) {
      this.metrics.cacheHitsTotal.inc({ cache_name: 'nearby_stores' });
      return cached;
    }
    this.metrics.cacheMissesTotal.inc({ cache_name: 'nearby_stores' });

    let results: NearbyStoreResult[];
    if (this.customNearbyFinder) {
      results = await this.customNearbyFinder(lat, lng, includeClosed);
    } else {
      // Authoritative PostGIS parameterized query utilizing GIST spatial index on stores.location
      const rows = await this.prisma.$queryRaw<Array<Store & { distance_meters: number }>>(Prisma.sql`
        SELECT
          id,
          owner_user_id AS "ownerUserId",
          name,
          slug,
          description,
          store_type AS "storeType",
          approval_status AS "approvalStatus",
          is_open AS "isOpen",
          opening_time AS "openingTime",
          closing_time AS "closingTime",
          address_line AS "addressLine",
          area,
          city,
          pincode,
          latitude,
          longitude,
          service_radius_meters AS "serviceRadiusMeters",
          avg_prep_minutes AS "avgPrepMinutes",
          fulfillment_score AS "fulfillmentScore",
          ST_Distance(location, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography) AS distance_meters
        FROM stores
        WHERE approval_status = 'APPROVED'
          AND (${includeClosed}::boolean OR is_open = true)
          AND ST_DWithin(
            location,
            ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
            service_radius_meters
          )
        ORDER BY distance_meters ASC
      `);
      results = rows.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        description: r.description,
        storeType: r.storeType,
        area: r.area,
        city: r.city,
        pincode: r.pincode,
        latitude: r.latitude,
        longitude: r.longitude,
        serviceRadiusMeters: r.serviceRadiusMeters,
        isOpen: r.isOpen,
        openingTime: r.openingTime,
        closingTime: r.closingTime,
        avgPrepMinutes: r.avgPrepMinutes,
        fulfillmentScore: r.fulfillmentScore,
        straightLineDistanceKm: Math.round((Number(r.distance_meters) / 1000) * 100) / 100,
        distanceDisclaimer: 'Straight-line distance; road route distance may vary',
      }));
    }

    await this.cache.setJson(cacheKey, results, 60);
    return results;
  }

  async checkServiceability(storeId: string, lat: number, lng: number) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store) throw new NotFoundError();
    const distanceMeters = haversineMeters(lat, lng, store.latitude, store.longitude);
    const straightLineDistanceKm = Math.round((distanceMeters / 1000) * 100) / 100;

    if (store.approvalStatus !== 'APPROVED') {
      return { serviceable: false, reason: `STORE_${store.approvalStatus}`, store, straightLineDistanceKm };
    }
    if (!store.isOpen) {
      return { serviceable: false, reason: 'STORE_CLOSED', store, straightLineDistanceKm };
    }
    if (distanceMeters > store.serviceRadiusMeters) {
      return { serviceable: false, reason: 'OUTSIDE_SERVICE_RADIUS', store, straightLineDistanceKm };
    }
    return {
      serviceable: true,
      reason: 'SERVICEABLE',
      store,
      straightLineDistanceKm,
      distanceDisclaimer: 'Straight-line distance; road route distance may vary',
    };
  }

  async getOwnerStore(ownerUserId: string, storeId: string) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store) throw new NotFoundError();
    if (store.ownerUserId !== ownerUserId) {
      throw new ForbiddenError('Store owners can access only their authorized stores');
    }
    return store;
  }

  async listOwnerStores(ownerUserId: string) {
    return this.prisma.store.findMany({ where: { ownerUserId }, orderBy: { createdAt: 'desc' } });
  }

  async updateOwnerStore(
    ownerUserId: string,
    storeId: string,
    patch: {
      isOpen?: boolean;
      openingTime?: string;
      closingTime?: string;
      addressLine?: string;
      area?: string;
      pincode?: string;
      latitude?: number;
      longitude?: number;
      serviceRadiusMeters?: number;
      description?: string;
    },
  ) {
    const store = await this.getOwnerStore(ownerUserId, storeId);
    if (store.approvalStatus !== 'APPROVED' && patch.isOpen === true) {
      throw new ConflictError('Store must be approved by an administrator before opening');
    }
    const updated = await this.prisma.store.update({ where: { id: storeId }, data: patch });
    await this.cache.invalidatePrefix('nearby:');
    return updated;
  }

  async adminUpdateApproval(
    storeId: string,
    decision: Exclude<StoreApprovalStatus, 'PENDING_APPROVAL'>,
    adminUserId: string,
    correlationId: string,
    reason?: string,
  ) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store) throw new NotFoundError();

    const eventType = decision === 'APPROVED' ? 'store.approved' : decision === 'SUSPENDED' ? 'store.suspended' : 'store.rejected';
    const updated = await this.prisma.$transaction(async (tx) => {
      const s = await tx.store.update({
        where: { id: storeId },
        data: {
          approvalStatus: decision,
          isOpen: decision === 'APPROVED' ? store.isOpen : false,
          suspensionReason: decision === 'SUSPENDED' || decision === 'REJECTED' ? reason ?? 'Policy review' : null,
          approvedBy: decision === 'APPROVED' ? adminUserId : store.approvedBy,
          approvedAt: decision === 'APPROVED' ? new Date() : store.approvedAt,
        },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType,
          eventVersion: '1.0',
          correlationId,
          payload: { storeId: s.id, ownerUserId: s.ownerUserId, approvedBy: adminUserId, reason: reason ?? null },
        },
      });
      return s;
    });

    await this.cache.invalidatePrefix('nearby:');
    return updated;
  }

  async listStores(status?: StoreApprovalStatus) {
    return this.prisma.store.findMany({
      where: status ? { approvalStatus: status } : {},
      orderBy: { createdAt: 'desc' },
    });
  }

  async getPublicStore(storeId: string) {
    const store = await this.prisma.store.findUnique({ where: { id: storeId } });
    if (!store || store.approvalStatus !== 'APPROVED') throw new NotFoundError();
    return store;
  }
}
