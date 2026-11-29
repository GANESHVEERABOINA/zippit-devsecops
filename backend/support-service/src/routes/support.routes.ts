import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ValidationError, requireRoles, requireUserAuth, type AuthVerifier } from '../lib/infra.js';
import type { SupportService } from '../services/support.service.js';

const feedbackSchema = z.object({
  orderId: z.string().uuid(),
  storeId: z.string().uuid(),
  storeRating: z.number().int().min(1).max(5),
  deliveryRating: z.number().int().min(1).max(5),
  comment: z.string().max(500).optional(),
});

const createTicketSchema = z.object({
  orderId: z.string().uuid().optional(),
  category: z.string().min(2).max(60),
  subject: z.string().min(3).max(120),
  description: z.string().min(5).max(1500),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
});

const updateTicketSchema = z.object({
  status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
  resolutionNote: z.string().min(3).max(500).optional(),
});

const createDisputeSchema = z.object({
  orderId: z.string().uuid(),
  storeId: z.string().uuid(),
  category: z.enum(['MISSING_ITEM', 'DAMAGED_GOODS', 'WRONG_ITEM', 'DELAYED_DELIVERY', 'PAYMENT_ISSUE']),
  description: z.string().min(5).max(1500),
  requestedRefundPaise: z.number().int().min(0).max(5_000_000),
});

const resolveDisputeSchema = z.object({
  status: z.enum(['UNDER_REVIEW', 'RESOLVED_REFUND_APPROVED', 'REJECTED']),
  approvedRefundPaise: z.number().int().min(0).max(5_000_000).optional(),
  resolutionNote: z.string().min(3).max(500),
});

function asyncHandler(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };
}

export function createSupportRouter(service: SupportService, verifier: AuthVerifier) {
  const router = Router();
  const userAuth = requireUserAuth(verifier);

  router.post(
    '/feedback',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const parsed = feedbackSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid feedback payload', parsed.error.issues);
      const feedback = await service.submitFeedback(req.auth!.sub, parsed.data);
      res.status(201).json({ feedback });
    }),
  );

  router.get(
    '/feedback/my',
    userAuth,
    requireRoles('CUSTOMER'),
    asyncHandler(async (req, res) => {
      const feedback = await service.listCustomerFeedback(req.auth!.sub);
      res.json({ feedback });
    }),
  );

  router.get(
    '/feedback/store/:storeId',
    asyncHandler(async (req, res) => {
      const storeId = z.string().uuid().parse(req.params.storeId);
      const ratings = await service.getStoreRatings(storeId);
      res.json(ratings);
    }),
  );

  router.post(
    '/tickets',
    userAuth,
    requireRoles('CUSTOMER', 'STORE_OWNER', 'DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const parsed = createTicketSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid ticket payload', parsed.error.issues);
      const ticket = await service.createTicket(req.auth!.sub, req.auth!.role, parsed.data);
      res.status(201).json({ ticket });
    }),
  );

  router.get(
    '/tickets',
    userAuth,
    requireRoles('CUSTOMER', 'STORE_OWNER', 'DELIVERY_PARTNER'),
    asyncHandler(async (req, res) => {
      const tickets = await service.listMyTickets(req.auth!.sub);
      res.json({ tickets });
    }),
  );

  router.post(
    '/disputes',
    userAuth,
    requireRoles('CUSTOMER', 'STORE_OWNER'),
    asyncHandler(async (req, res) => {
      const parsed = createDisputeSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid dispute payload', parsed.error.issues);
      const dispute = await service.createDispute(req.auth!.sub, req.auth!.role, parsed.data);
      res.status(201).json({ dispute });
    }),
  );

  router.get(
    '/disputes',
    userAuth,
    requireRoles('CUSTOMER', 'STORE_OWNER'),
    asyncHandler(async (req, res) => {
      const disputes = await service.listMyDisputes(req.auth!.sub);
      res.json({ disputes });
    }),
  );

  // Admin endpoints
  router.get(
    '/admin/tickets',
    userAuth,
    requireRoles('ADMIN'),
    asyncHandler(async (req, res) => {
      const status = req.query.status ? z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']).parse(String(req.query.status)) : undefined;
      const tickets = await service.adminListTickets(status);
      res.json({ tickets });
    }),
  );

  router.patch(
    '/admin/tickets/:ticketId',
    userAuth,
    requireRoles('ADMIN'),
    asyncHandler(async (req, res) => {
      const ticketId = z.string().uuid().parse(req.params.ticketId);
      const parsed = updateTicketSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid ticket update payload', parsed.error.issues);
      const ticket = await service.adminUpdateTicket(req.auth!.sub, ticketId, parsed.data);
      res.json({ ticket });
    }),
  );

  router.get(
    '/admin/disputes',
    userAuth,
    requireRoles('ADMIN'),
    asyncHandler(async (req, res) => {
      const status = req.query.status ? z.enum(['OPEN', 'UNDER_REVIEW', 'RESOLVED_REFUND_APPROVED', 'REJECTED']).parse(String(req.query.status)) : undefined;
      const disputes = await service.adminListDisputes(status);
      res.json({ disputes });
    }),
  );

  router.patch(
    '/admin/disputes/:disputeId',
    userAuth,
    requireRoles('ADMIN'),
    asyncHandler(async (req, res) => {
      const disputeId = z.string().uuid().parse(req.params.disputeId);
      const parsed = resolveDisputeSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid dispute resolution payload', parsed.error.issues);
      const dispute = await service.adminResolveDispute(req.auth!.sub, disputeId, parsed.data, req.correlationId);
      res.json({ dispute });
    }),
  );

  router.get(
    '/admin/audit-logs',
    userAuth,
    requireRoles('ADMIN'),
    asyncHandler(async (_req, res) => {
      const auditLogs = await service.adminListAuditLogs();
      res.json({ auditLogs });
    }),
  );

  return router;
}
