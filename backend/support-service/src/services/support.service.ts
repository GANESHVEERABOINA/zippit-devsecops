import crypto from 'node:crypto';
import type { DisputeCategory, DisputeStatus, PrismaClient, TicketPriority, TicketStatus } from '@prisma/client';
import { ConflictError, NotFoundError, ValidationError, type ServiceMetrics } from '../lib/infra.js';

export class SupportService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly metrics: ServiceMetrics,
  ) {}

  async submitFeedback(
    customerId: string,
    input: { orderId: string; storeId: string; storeRating: number; deliveryRating: number; comment?: string },
  ) {
    const existing = await this.prisma.orderFeedback.findUnique({ where: { orderId: input.orderId } });
    if (existing) throw new ConflictError('Feedback already submitted for this order', 'FEEDBACK_EXISTS');
    return this.prisma.orderFeedback.create({
      data: {
        id: crypto.randomUUID(),
        orderId: input.orderId,
        customerId,
        storeId: input.storeId,
        storeRating: input.storeRating,
        deliveryRating: input.deliveryRating,
        comment: input.comment ?? null,
      },
    });
  }

  async listCustomerFeedback(customerId: string) {
    return this.prisma.orderFeedback.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async getStoreRatings(storeId: string) {
    const reviews = await this.prisma.orderFeedback.findMany({
      where: { storeId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { id: true, storeRating: true, deliveryRating: true, comment: true, createdAt: true },
    });
    const avgStoreRating =
      reviews.length > 0 ? Math.round((reviews.reduce((s, r) => s + r.storeRating, 0) / reviews.length) * 100) / 100 : 0;
    return { storeId, reviewCount: reviews.length, avgStoreRating, reviews };
  }

  async createTicket(
    requesterId: string,
    requesterRole: string,
    input: { orderId?: string; category: string; subject: string; description: string; priority?: TicketPriority },
  ) {
    const id = crypto.randomUUID();
    const ticketNumber = `TKT-${Date.now().toString(36).toUpperCase()}-${id.slice(0, 4).toUpperCase()}`;
    return this.prisma.supportTicket.create({
      data: {
        id,
        ticketNumber,
        requesterId,
        requesterRole,
        orderId: input.orderId ?? null,
        category: input.category,
        subject: input.subject,
        description: input.description,
        priority: input.priority ?? 'MEDIUM',
        status: 'OPEN',
      },
    });
  }

  async listMyTickets(requesterId: string) {
    return this.prisma.supportTicket.findMany({ where: { requesterId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async adminListTickets(status?: TicketStatus) {
    return this.prisma.supportTicket.findMany({
      where: status ? { status } : {},
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
  }

  async adminUpdateTicket(
    adminId: string,
    ticketId: string,
    input: { status: TicketStatus; resolutionNote?: string },
  ) {
    const t = await this.prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!t) throw new NotFoundError('Support ticket not found');
    const resolvedAt = input.status === 'RESOLVED' || input.status === 'CLOSED' ? new Date() : t.resolvedAt;
    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.supportTicket.update({
        where: { id: ticketId },
        data: {
          status: input.status,
          assignedAdminId: adminId,
          resolutionNote: input.resolutionNote ?? t.resolutionNote,
          resolvedAt,
        },
      });
      await tx.supportAuditLog.create({
        data: {
          id: crypto.randomUUID(),
          actorId: adminId,
          actorRole: 'ADMIN',
          action: `TICKET_${input.status}`,
          targetType: 'SupportTicket',
          targetId: ticketId,
          details: { resolutionNote: input.resolutionNote ?? null },
        },
      });
      return next;
    });
    return updated;
  }

  async createDispute(
    raisedById: string,
    raisedByRole: string,
    input: {
      orderId: string;
      storeId: string;
      category: DisputeCategory;
      description: string;
      requestedRefundPaise: number;
    },
  ) {
    const id = crypto.randomUUID();
    const disputeNumber = `DSP-${Date.now().toString(36).toUpperCase()}-${id.slice(0, 4).toUpperCase()}`;
    return this.prisma.orderDispute.create({
      data: {
        id,
        disputeNumber,
        orderId: input.orderId,
        raisedById,
        raisedByRole,
        storeId: input.storeId,
        category: input.category,
        description: input.description,
        requestedRefundPaise: input.requestedRefundPaise,
        status: 'OPEN',
      },
    });
  }

  async listMyDisputes(raisedById: string) {
    return this.prisma.orderDispute.findMany({ where: { raisedById }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async adminListDisputes(status?: DisputeStatus) {
    return this.prisma.orderDispute.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async adminResolveDispute(
    adminId: string,
    disputeId: string,
    input: { status: 'UNDER_REVIEW' | 'RESOLVED_REFUND_APPROVED' | 'REJECTED'; approvedRefundPaise?: number; resolutionNote: string },
    correlationId: string,
  ) {
    const d = await this.prisma.orderDispute.findUnique({ where: { id: disputeId } });
    if (!d) throw new NotFoundError('Dispute not found');
    if (d.status === 'RESOLVED_REFUND_APPROVED' || d.status === 'REJECTED') {
      throw new ConflictError('Dispute is already finalized', 'DISPUTE_ALREADY_RESOLVED');
    }
    const approved = input.approvedRefundPaise ?? 0;
    if (input.status === 'RESOLVED_REFUND_APPROVED' && approved <= 0) {
      throw new ValidationError('approvedRefundPaise must be positive when approving a refund dispute');
    }
    if (approved > d.requestedRefundPaise && d.requestedRefundPaise > 0) {
      throw new ValidationError('approvedRefundPaise cannot exceed requestedRefundPaise');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.orderDispute.update({
        where: { id: disputeId },
        data: {
          status: input.status,
          approvedRefundPaise: input.status === 'RESOLVED_REFUND_APPROVED' ? approved : 0,
          resolutionNote: input.resolutionNote,
          reviewedByAdminId: adminId,
          resolvedAt: input.status === 'UNDER_REVIEW' ? null : new Date(),
        },
      });
      await tx.supportAuditLog.create({
        data: {
          id: crypto.randomUUID(),
          actorId: adminId,
          actorRole: 'ADMIN',
          action: `DISPUTE_${input.status}`,
          targetType: 'OrderDispute',
          targetId: disputeId,
          details: { approvedRefundPaise: next.approvedRefundPaise, resolutionNote: input.resolutionNote },
        },
      });
      if (input.status !== 'UNDER_REVIEW') {
        await tx.outboxEvent.create({
          data: {
            id: crypto.randomUUID(),
            eventId: crypto.randomUUID(),
            eventType: 'support.dispute_resolved',
            eventVersion: '1.0',
            correlationId,
            payload: {
              disputeId,
              orderId: d.orderId,
              raisedById: d.raisedById,
              status: input.status,
              approvedRefundPaise: next.approvedRefundPaise,
            },
          },
        });
      }
      return next;
    });

    this.metrics.disputesResolvedTotal.inc({ status: input.status });
    return updated;
  }

  async adminListAuditLogs() {
    return this.prisma.supportAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }
}
