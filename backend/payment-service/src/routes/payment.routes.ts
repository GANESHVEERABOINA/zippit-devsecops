import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { requireInternalCaller, requireRoles, requireUserAuth, ValidationError, type AuthVerifier } from '../lib/infra.js';
import type { PaymentService } from '../services/payment.service.js';

export function createPaymentRouter(paymentService: PaymentService, verifier: AuthVerifier, serviceName: string): Router {
  const router = Router();

  router.get('/policy', async (_req: Request, res: Response, next: NextFunction) => {
    try { res.json({ policy: await paymentService.getFeePolicy() }); } catch (err) { next(err); }
  });

  router.patch('/admin/policy', requireUserAuth(verifier), requireRoles('ADMIN'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = z.object({
        deliveryChargePaise: z.number().int().min(0).max(50000).optional(),
        freeDeliveryThresholdPaise: z.number().int().min(0).max(500000).optional(),
        platformFeePaise: z.number().int().min(0).max(20000).optional(),
        storeCommissionBps: z.number().int().min(0).max(5000).optional(),
      }).safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid fee policy', parsed.error.flatten());
      res.json({ policy: await paymentService.updateFeePolicy(req.auth!.sub, parsed.data) });
    } catch (err) { next(err); }
  });

  router.get('/store/settlements', requireUserAuth(verifier), requireRoles('STORE_OWNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const settlements = await paymentService.listStoreSettlements(req.auth!.sub);
      const totalNetPaise = settlements.reduce((s, x) => s + x.netSettlementPaise, 0);
      res.json({ settlements, totalNetPaise });
    } catch (err) { next(err); }
  });

  router.get('/partner/earnings', requireUserAuth(verifier), requireRoles('DELIVERY_PARTNER'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const earnings = await paymentService.listPartnerEarnings(req.auth!.sub);
      const totalEarnedPaise = earnings.reduce((s, x) => s + x.compensationPaise, 0);
      res.json({ earnings, totalEarnedPaise });
    } catch (err) { next(err); }
  });

  router.get('/admin/analytics', requireUserAuth(verifier), requireRoles('ADMIN'), async (_req: Request, res: Response, next: NextFunction) => {
    try { res.json(await paymentService.adminAnalyticsAndLedgers()); } catch (err) { next(err); }
  });

  router.post('/internal/quote', requireInternalCaller(verifier, serviceName, ['order-service', 'cart-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { subtotalPaise } = z.object({ subtotalPaise: z.number().int().min(0) }).parse(req.body);
      res.json(await paymentService.quoteBreakdown(subtotalPaise));
    } catch (err) { next(err); }
  });

  router.post('/internal/simulate', requireInternalCaller(verifier, serviceName, ['order-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({
        orderId: z.string().uuid(),
        customerId: z.string().uuid(),
        storeId: z.string().uuid(),
        storeOwnerUserId: z.string().uuid(),
        subtotalPaise: z.number().int().min(100),
        method: z.enum(['UPI_SIM', 'CARD_SIM', 'COD_SIM']),
        idempotencyKey: z.string().min(4).max(128),
        simulateOutcome: z.enum(['SUCCESS', 'FAIL']).optional(),
      }).parse(req.body);
      res.status(200).json(await paymentService.simulateOrderPayment(body, req.correlationId));
    } catch (err) { next(err); }
  });

  router.post('/internal/refund', requireInternalCaller(verifier, serviceName, ['order-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({ orderId: z.string().uuid(), reason: z.string().min(2).max(250) }).parse(req.body);
      res.json(await paymentService.processRefund(body.orderId, body.reason, req.correlationId));
    } catch (err) { next(err); }
  });

  router.post('/internal/settle', requireInternalCaller(verifier, serviceName, ['order-service', 'delivery-service']), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({ orderId: z.string().uuid(), partnerId: z.string().uuid(), partnerUserId: z.string().uuid() }).parse(req.body);
      res.json(await paymentService.settleDeliveredOrder(body, req.correlationId));
    } catch (err) { next(err); }
  });

  return router;
}
