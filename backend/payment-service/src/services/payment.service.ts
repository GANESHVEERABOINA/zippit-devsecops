import crypto from 'node:crypto';
import type { PrismaClient, SimulatedPaymentMethod } from '@prisma/client';
import { ConflictError, NotFoundError, type DomainEventEnvelope, type ServiceMetrics } from '../lib/infra.js';

export interface FinancialBreakdown {
  subtotalPaise: number;
  deliveryChargePaise: number;
  platformFeePaise: number;
  customerTotalPaise: number;
  storeCommissionBps: number;
  storeCommissionPaise: number;
  storeNetSettlementPaise: number;
  partnerCompensationPaise: number;
  platformGrossRevPaise: number;
}

export function calculateFinancialSplit(
  subtotalPaise: number,
  policy: {
    deliveryChargePaise: number;
    freeDeliveryThresholdPaise?: number | null;
    platformFeePaise: number;
    storeCommissionBps: number;
  },
): FinancialBreakdown {
  const freeThreshold = policy.freeDeliveryThresholdPaise ?? 0;
  const freeDeliveryApplied = freeThreshold > 0 && subtotalPaise >= freeThreshold && policy.deliveryChargePaise > 0;
  const effectiveDeliveryChargePaise = freeDeliveryApplied ? 0 : policy.deliveryChargePaise;
  const customerTotalPaise = subtotalPaise + effectiveDeliveryChargePaise + policy.platformFeePaise;
  const storeCommissionPaise = Math.round((subtotalPaise * policy.storeCommissionBps) / 10_000);
  const storeNetSettlementPaise = subtotalPaise - storeCommissionPaise;
  const partnerCompensationPaise = policy.deliveryChargePaise;
  const platformGrossRevPaise =
    storeCommissionPaise + policy.platformFeePaise - (freeDeliveryApplied ? policy.deliveryChargePaise : 0);
  return {
    subtotalPaise,
    deliveryChargePaise: effectiveDeliveryChargePaise,
    platformFeePaise: policy.platformFeePaise,
    customerTotalPaise,
    storeCommissionBps: policy.storeCommissionBps,
    storeCommissionPaise,
    storeNetSettlementPaise,
    partnerCompensationPaise,
    platformGrossRevPaise,
  };
}

export class PaymentService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly metrics: ServiceMetrics,
  ) {}

  async getFeePolicy() {
    let policy = await this.prisma.feePolicy.findUnique({ where: { code: 'DEFAULT' } });
    if (!policy) {
      policy = await this.prisma.feePolicy.create({
        data: {
          id: crypto.randomUUID(),
          code: 'DEFAULT',
          deliveryChargePaise: 3000,
          freeDeliveryThresholdPaise: 59900,
          platformFeePaise: 500,
          storeCommissionBps: 1000,
        },
      });
    }
    return policy;
  }

  async updateFeePolicy(
    adminUserId: string,
    patch: {
      deliveryChargePaise?: number;
      freeDeliveryThresholdPaise?: number;
      platformFeePaise?: number;
      storeCommissionBps?: number;
    },
  ) {
    const current = await this.getFeePolicy();
    return this.prisma.feePolicy.update({
      where: { id: current.id },
      data: { ...patch, updatedBy: adminUserId },
    });
  }

  async quoteBreakdown(subtotalPaise: number) {
    const policy = await this.getFeePolicy();
    return calculateFinancialSplit(subtotalPaise, policy);
  }

  async simulateOrderPayment(
    input: {
      orderId: string;
      customerId: string;
      storeId: string;
      storeOwnerUserId: string;
      subtotalPaise: number;
      method: SimulatedPaymentMethod;
      idempotencyKey: string;
      simulateOutcome?: 'SUCCESS' | 'FAIL';
    },
    correlationId: string,
  ) {
    const existingByOrder = await this.prisma.paymentTransaction.findUnique({ where: { orderId: input.orderId } });
    if (existingByOrder) {
      return { payment: existingByOrder, idempotentReplay: true };
    }
    const existingKey = await this.prisma.paymentTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existingKey) {
      return { payment: existingKey, idempotentReplay: true };
    }

    const policy = await this.getFeePolicy();
    const split = calculateFinancialSplit(input.subtotalPaise, policy);
    const succeeded = (input.simulateOutcome ?? 'SUCCESS') === 'SUCCESS';

    const payment = await this.prisma.$transaction(async (tx) => {
      const txRec = await tx.paymentTransaction.create({
        data: {
          id: crypto.randomUUID(),
          orderId: input.orderId,
          customerId: input.customerId,
          storeId: input.storeId,
          storeOwnerUserId: input.storeOwnerUserId,
          idempotencyKey: input.idempotencyKey,
          method: input.method,
          status: succeeded ? 'SUCCEEDED' : 'FAILED',
          isSimulated: true,
          ...split,
          failureReason: succeeded ? null : 'Simulated payment authorization declined',
        },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: succeeded ? 'payment.succeeded' : 'payment.failed',
          eventVersion: '1.0',
          correlationId,
          payload: {
            orderId: input.orderId,
            paymentId: txRec.id,
            amountPaise: txRec.customerTotalPaise,
            method: txRec.method,
            isSimulated: true,
            ...(succeeded ? {} : { failureReason: txRec.failureReason }),
          },
        },
      });
      return txRec;
    });

    this.metrics.paymentsTotal.inc({ method: input.method, outcome: succeeded ? 'succeeded' : 'failed' });
    return { payment, idempotentReplay: false };
  }

  async processRefund(orderId: string, reason: string, correlationId: string) {
    const payment = await this.prisma.paymentTransaction.findUnique({ where: { orderId }, include: { refund: true } });
    if (!payment) throw new NotFoundError('Payment transaction not found');
    if (payment.status === 'REFUNDED' && payment.refund) {
      return { payment, refund: payment.refund, idempotentReplay: true };
    }
    if (payment.status !== 'SUCCEEDED') {
      throw new ConflictError(`Cannot refund payment in status ${payment.status}`, 'INVALID_PAYMENT_STATE');
    }

    return this.prisma.$transaction(async (tx) => {
      const refund = await tx.refundRecord.create({
        data: { id: crypto.randomUUID(), paymentId: payment.id, orderId, amountPaise: payment.customerTotalPaise, reason, isSimulated: true },
      });
      const updated = await tx.paymentTransaction.update({ where: { id: payment.id }, data: { status: 'REFUNDED' } });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'payment.refunded',
          eventVersion: '1.0',
          correlationId,
          payload: { orderId, refundId: refund.id, amountPaise: refund.amountPaise, isSimulated: true },
        },
      });
      return { payment: updated, refund, idempotentReplay: false };
    });
  }

  async settleDeliveredOrder(input: { orderId: string; partnerId: string; partnerUserId: string }, correlationId: string) {
    const payment = await this.prisma.paymentTransaction.findUnique({ where: { orderId: input.orderId } });
    if (!payment || payment.status !== 'SUCCEEDED') return null;

    const existing = await this.prisma.storeSettlement.findUnique({ where: { orderId: input.orderId } });
    if (existing) return { settlement: existing, idempotentReplay: true };

    return this.prisma.$transaction(async (tx) => {
      const settlement = await tx.storeSettlement.create({
        data: {
          id: crypto.randomUUID(),
          orderId: payment.orderId,
          storeId: payment.storeId,
          storeOwnerUserId: payment.storeOwnerUserId,
          grossSubtotalPaise: payment.subtotalPaise,
          commissionPaise: payment.storeCommissionPaise,
          netSettlementPaise: payment.storeNetSettlementPaise,
          platformFeePaise: payment.platformFeePaise,
          platformGrossPaise: payment.platformGrossRevPaise,
          status: 'COMPLETED',
          isSimulated: true,
        },
      });
      const earning = await tx.partnerEarning.create({
        data: {
          id: crypto.randomUUID(),
          orderId: payment.orderId,
          partnerId: input.partnerId,
          partnerUserId: input.partnerUserId,
          compensationPaise: payment.partnerCompensationPaise,
          isSimulated: true,
        },
      });
      await tx.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          eventId: crypto.randomUUID(),
          eventType: 'settlement.completed',
          eventVersion: '1.0',
          correlationId,
          payload: {
            settlementId: settlement.id,
            orderId: payment.orderId,
            storeId: payment.storeId,
            storeNetPaise: settlement.netSettlementPaise,
            partnerCompPaise: earning.compensationPaise,
            isSimulated: true,
          },
        },
      });
      return { settlement, earning, idempotentReplay: false };
    });
  }

  async handleDomainEvent(envelope: DomainEventEnvelope) {
    const seen = await this.prisma.processedEvent.findUnique({ where: { eventId: envelope.eventId } });
    if (seen) return;

    if (envelope.eventType === 'delivery.completed') {
      const orderId = String(envelope.payload.orderId ?? '');
      const partnerId = String(envelope.payload.partnerId ?? '');
      const partnerUserId = String(envelope.payload.partnerUserId ?? partnerId);
      if (orderId && partnerId) {
        await this.settleDeliveredOrder({ orderId, partnerId, partnerUserId }, envelope.correlationId);
      }
    } else if (envelope.eventType === 'order.cancelled' && envelope.payload.refundRequired === true) {
      const orderId = String(envelope.payload.orderId ?? '');
      const reason = String(envelope.payload.reason ?? 'Order cancelled');
      if (orderId) {
        await this.processRefund(orderId, reason, envelope.correlationId).catch(() => {});
      }
    }

    await this.prisma.processedEvent.create({
      data: { eventId: envelope.eventId, eventType: envelope.eventType, consumerService: 'payment-service' },
    });
  }

  async listStoreSettlements(ownerUserId: string) {
    return this.prisma.storeSettlement.findMany({ where: { storeOwnerUserId: ownerUserId }, orderBy: { settledAt: 'desc' } });
  }

  async listPartnerEarnings(partnerUserId: string) {
    return this.prisma.partnerEarning.findMany({ where: { partnerUserId }, orderBy: { earnedAt: 'desc' } });
  }

  async adminAnalyticsAndLedgers() {
    const [payments, settlements, earnings, policy] = await Promise.all([
      this.prisma.paymentTransaction.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.storeSettlement.findMany({ orderBy: { settledAt: 'desc' }, take: 100 }),
      this.prisma.partnerEarning.findMany({ orderBy: { earnedAt: 'desc' }, take: 100 }),
      this.getFeePolicy(),
    ]);
    const succeededPayments = payments.filter((p) => p.status === 'SUCCEEDED');
    const totalGrossMerchandisePaise = succeededPayments.reduce((s, p) => s + p.subtotalPaise, 0);
    const totalPlatformGrossRevenuePaise = settlements.reduce((s, x) => s + x.platformGrossPaise, 0);
    const totalStoreNetSettlementPaise = settlements.reduce((s, x) => s + x.netSettlementPaise, 0);
    const totalPartnerCompensationPaise = earnings.reduce((s, x) => s + x.compensationPaise, 0);

    return {
      policy,
      summary: {
        isSimulated: true,
        totalTransactions: payments.length,
        succeededCount: succeededPayments.length,
        refundedCount: payments.filter((p) => p.status === 'REFUNDED').length,
        failedCount: payments.filter((p) => p.status === 'FAILED').length,
        totalGrossMerchandisePaise,
        totalGrossVolumePaise: totalGrossMerchandisePaise,
        totalPlatformGrossRevenuePaise,
        totalPlatformGrossRevPaise: totalPlatformGrossRevenuePaise,
        totalStoreNetSettlementPaise,
        totalStoreNetPaise: totalStoreNetSettlementPaise,
        totalPartnerCompensationPaise,
      },
      payments,
      transactions: payments,
      settlements,
    };
  }
}
