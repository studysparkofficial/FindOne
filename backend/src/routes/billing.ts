import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import {
  activateUserPlusPlan,
  findUserByRazorpayOrderId,
  getUserById,
  recordPendingRazorpayOrder,
} from '../db/repository.js';
import { optionalAuth, requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  evaluatePromoCode,
  PLUS_PLANS,
  SEASONAL_WINTER_CAMPAIGN,
  computeUserEntitlement,
} from '../services/entitlements.js';
import type { BillingPlanId } from '../types/domain.js';

export const billingRouter = Router();

function isRazorpayConfigured(): boolean {
  return Boolean(env.RAZORPAY_KEY_ID.trim() && env.RAZORPAY_KEY_SECRET.trim());
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  const cleanExpected = expectedHex.trim().toLowerCase();
  const cleanActual = actualHex.trim().toLowerCase();
  if (!cleanExpected || cleanExpected.length !== cleanActual.length) return false;
  const a = Buffer.from(cleanExpected, 'utf8');
  const b = Buffer.from(cleanActual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

billingRouter.get('/status', optionalAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.authUser ? await getUserById(req.authUser.id).catch(() => req.authUser) : null;
  const entitlement = computeUserEntitlement(user);
  res.json({
    plans: Object.values(PLUS_PLANS),
    seasonalOffer: SEASONAL_WINTER_CAMPAIGN,
    razorpayConfigured: isRazorpayConfigured(),
    razorpayKeyId: isRazorpayConfigured() ? env.RAZORPAY_KEY_ID.trim() : null,
    entitlement,
  });
});

const planIdSchema = z.enum(['plus_monthly', 'plus_quarterly', 'plus_annual']);
const promoCodeSchema = z
  .string()
  .trim()
  .max(32)
  .regex(/^[a-zA-Z0-9_-]*$/, 'Promo code can only contain letters and numbers')
  .optional();

const previewPromoSchema = z.object({
  planId: planIdSchema,
  promoCode: promoCodeSchema.default(''),
});

billingRouter.post('/preview-promo', optionalAuth, (req, res) => {
  const parsed = previewPromoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid promo preview request.' });
    return;
  }
  const evaluation = evaluatePromoCode(parsed.data.planId, parsed.data.promoCode);
  res.json(evaluation);
});

const createOrderSchema = z.object({
  planId: planIdSchema,
  promoCode: promoCodeSchema,
});

billingRouter.post('/create-order', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid subscription plan or promo code.' });
    return;
  }

  if (!isRazorpayConfigured()) {
    res.status(503).json({
      configured: false,
      error:
        'Payment gateway keys are not configured yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server to enable checkout.',
    });
    return;
  }

  const user = req.authUser!;
  const plan = PLUS_PLANS[parsed.data.planId];
  const promoResult = evaluatePromoCode(plan.id, parsed.data.promoCode);
  if (parsed.data.promoCode?.trim() && !promoResult.valid) {
    res.status(400).json({ error: promoResult.message });
    return;
  }

  const finalAmountPaise = promoResult.finalAmountPaise;
  const authToken = Buffer.from(
    `${env.RAZORPAY_KEY_ID.trim()}:${env.RAZORPAY_KEY_SECRET.trim()}`,
  ).toString('base64');

  const receipt = `fo_${user.id.slice(0, 8)}_${Date.now()}`.slice(0, 40);

  try {
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      signal: AbortSignal.timeout(12_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${authToken}`,
      },
      body: JSON.stringify({
        amount: finalAmountPaise,
        currency: 'INR',
        receipt,
        notes: {
          userId: user.id,
          planId: plan.id,
          promoCode: promoResult.valid ? promoResult.code : '',
          finalAmountPaise: String(finalAmountPaise),
        },
      }),
    });

    const bodyText = await rzpRes.text();
    if (!rzpRes.ok) {
      console.error('[Razorpay Order Error]', rzpRes.status, bodyText.slice(0, 200));
      res.status(502).json({
        error: 'Unable to initialize payment order right now. Please try again shortly.',
      });
      return;
    }

    const order = JSON.parse(bodyText) as {
      id: string;
      amount: number;
      currency: string;
    };

    await recordPendingRazorpayOrder(user.id, order.id);

    res.json({
      configured: true,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      keyId: env.RAZORPAY_KEY_ID.trim(),
      plan,
      appliedPromo: promoResult.valid ? promoResult : null,
      prefill: {
        email: user.email ?? '',
      },
    });
  } catch (err) {
    console.error('[Razorpay Create Order Exception]', err instanceof Error ? err.message : err);
    res.status(502).json({
      error: 'Unable to reach payment gateway right now. Please try again shortly.',
    });
  }
});

const verifyPaymentSchema = z.object({
  planId: planIdSchema,
  razorpay_order_id: z.string().min(4).max(128),
  razorpay_payment_id: z.string().min(4).max(128),
  razorpay_signature: z.string().min(16).max(256),
});

billingRouter.post('/verify', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = verifyPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payment verification payload.' });
    return;
  }

  if (!isRazorpayConfigured()) {
    res.status(503).json({
      configured: false,
      error: 'Payment gateway keys are not configured yet.',
    });
    return;
  }

  const { planId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
  const user = req.authUser!;
  if (user.razorpayOrderId && user.razorpayOrderId !== razorpay_order_id) {
    res.status(409).json({ error: 'Order does not match your account.' });
    return;
  }

  const expectedSignature = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET.trim())
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  if (!timingSafeHexEqual(expectedSignature, razorpay_signature)) {
    res.status(400).json({ error: 'Payment signature verification failed.' });
    return;
  }

  const plan = PLUS_PLANS[planId];
  const baseMs =
    user.plusExpiresAt && new Date(user.plusExpiresAt).getTime() > Date.now()
      ? new Date(user.plusExpiresAt).getTime()
      : Date.now();
  const plusExpiresAt = new Date(baseMs + plan.durationDays * 24 * 60 * 60 * 1000).toISOString();

  const updated = await activateUserPlusPlan({
    userId: user.id,
    razorpayOrderId: razorpay_order_id,
    razorpayPaymentId: razorpay_payment_id,
    plusExpiresAt,
  });

  res.json({
    verified: true,
    entitlement: computeUserEntitlement(updated),
  });
});

billingRouter.post('/webhook', async (req, res) => {
  const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET.trim();
  if (!webhookSecret) {
    res.status(503).json({ error: 'Webhook secret not configured.' });
    return;
  }

  const signature = String(req.header('x-razorpay-signature') || '').trim();
  const rawBody = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));

  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  if (!timingSafeHexEqual(expected, signature)) {
    res.status(400).json({ error: 'Invalid webhook signature.' });
    return;
  }

  try {
    const payload = JSON.parse(rawBody.toString('utf8')) as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            notes?: { userId?: string; planId?: BillingPlanId };
          };
        };
      };
    };

    if (payload.event === 'payment.captured' || payload.event === 'order.paid') {
      const entity = payload.payload?.payment?.entity;
      const orderId = entity?.order_id;
      const paymentId = entity?.id;
      if (orderId && paymentId) {
        const userIdFromNotes = entity?.notes?.userId;
        const targetUser = userIdFromNotes
          ? await getUserById(userIdFromNotes)
          : await findUserByRazorpayOrderId(orderId);
        if (targetUser) {
          const rawPlanId = entity?.notes?.planId;
          const planId: BillingPlanId =
            rawPlanId === 'plus_annual'
              ? 'plus_annual'
              : rawPlanId === 'plus_quarterly'
                ? 'plus_quarterly'
                : 'plus_monthly';
          const plan = PLUS_PLANS[planId];
          const baseMs =
            targetUser.plusExpiresAt && new Date(targetUser.plusExpiresAt).getTime() > Date.now()
              ? new Date(targetUser.plusExpiresAt).getTime()
              : Date.now();
          const plusExpiresAt = new Date(
            baseMs + plan.durationDays * 24 * 60 * 60 * 1000,
          ).toISOString();
          await activateUserPlusPlan({
            userId: targetUser.id,
            razorpayOrderId: orderId,
            razorpayPaymentId: paymentId,
            plusExpiresAt,
          });
        }
      }
    }
    res.json({ received: true });
  } catch (err) {
    console.error('[Razorpay Webhook Parse Error]', err instanceof Error ? err.message : err);
    res.status(400).json({ error: 'Malformed webhook payload' });
  }
});
