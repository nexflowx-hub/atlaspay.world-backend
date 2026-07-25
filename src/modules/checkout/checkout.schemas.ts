import { PaymentMethodType } from "@prisma/client";
import { z } from "zod";

export const createCheckoutSessionSchema = z.object({
  storeId: z.string().uuid(),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().trim().length(3).transform((value) => value.toUpperCase()),
  reference: z.string().trim().min(3).max(120),
  customerEmail: z.string().email().optional(),
  customerName: z.string().trim().min(2).max(160).optional(),
  allowedPaymentMethods: z
    .array(z.nativeEnum(PaymentMethodType))
    .min(1)
    .max(8)
    .optional(),
  successUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
  expiresInMinutes: z.number().int().min(5).max(1440).default(30),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

export const checkoutSessionParamsSchema = z.object({
  sessionId: z.string().startsWith("xcs_"),
});

export const initiateCheckoutSchema = z.object({
  sessionId: z.string().startsWith("xcs_"),
  paymentMethodType: z.nativeEnum(PaymentMethodType),
  paymentMethodToken: z.string().trim().min(8).max(500).optional(),
  customer: z
    .object({
      email: z.string().email().optional(),
      name: z.string().trim().min(2).max(160).optional(),
    })
    .optional(),
});
