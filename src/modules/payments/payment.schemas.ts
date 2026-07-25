import { PaymentMethodType } from "@prisma/client";
import { z } from "zod";

export const createPaymentIntentSchema = z.object({
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().trim().length(3).transform((value) => value.toUpperCase()),
  reference: z.string().trim().min(3).max(120).optional(),
  storeId: z.string().uuid().optional(),
  customerEmail: z.string().email().optional(),
  description: z.string().trim().max(500).optional(),
  applicationFeeAmount: z.number().int().nonnegative().optional().default(0),
  paymentMethodType: z.nativeEnum(PaymentMethodType).optional(),
  paymentMethodToken: z.string().trim().min(8).max(500).optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
  confirm: z.boolean().optional().default(false),
});

export const paymentIntentParamsSchema = z.object({
  paymentIntentId: z.string().startsWith("xpi_"),
});

export const confirmPaymentIntentSchema = z.object({
  paymentMethodType: z.nativeEnum(PaymentMethodType),
  paymentMethodToken: z.string().trim().min(8).max(500).optional(),
});

export const listPaymentsQuerySchema = z.object({
  status: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
});
