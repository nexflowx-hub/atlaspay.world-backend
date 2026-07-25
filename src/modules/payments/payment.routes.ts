import { Router } from "express";
import { asyncHandler } from "../../core/async-handler.js";
import { sha256 } from "../../core/crypto.js";
import { AppError } from "../../core/errors.js";
import { sendData } from "../../core/http.js";
import { prisma } from "../../core/prisma.js";
import {
  requireApiKey,
  requireScope,
} from "../../middleware/api-key.js";
import { requireIdempotencyKey } from "../../middleware/idempotency.js";
import { validate } from "../../middleware/validate.js";
import {
  confirmPaymentIntentSchema,
  createPaymentIntentSchema,
  listPaymentsQuerySchema,
  paymentIntentParamsSchema,
} from "./payment.schemas.js";
import {
  confirmPaymentIntent,
  createPaymentIntent,
  getPaymentIntent,
  listPaymentIntents,
} from "./payment.service.js";

export const paymentsRouter = Router();

function apiContext(request: Express.Request) {
  const apiKey = request.apiKey!;
  return {
    organizationId: apiKey.organizationId,
    accountId: apiKey.accountId,
    environment: apiKey.environment,
  };
}

paymentsRouter.use(requireApiKey);

paymentsRouter.post(
  "/",
  requireScope("payments:write"),
  requireIdempotencyKey,
  validate("body", createPaymentIntentSchema),
  asyncHandler(async (request, response) => {
    const apiKey = request.apiKey!;
    const idempotencyKey = response.locals.idempotencyKey as string;
    const requestHash = sha256(JSON.stringify(request.body));
    const existing = await prisma.idempotencyRecord.findUnique({
      where: {
        accountId_key_scope: {
          accountId: apiKey.accountId,
          key: idempotencyKey,
          scope: "payment_intents.create",
        },
      },
    });
    if (existing?.responseBody) {
      if (existing.requestHash !== requestHash) {
        throw new AppError(
          409,
          "idempotency_conflict",
          "This idempotency key was already used with a different request",
        );
      }
      return sendData(response, existing.responseBody);
    }

    const payment = await createPaymentIntent(apiContext(request), request.body);
    await prisma.idempotencyRecord.create({
      data: {
        accountId: apiKey.accountId,
        key: idempotencyKey,
        scope: "payment_intents.create",
        requestHash,
        responseCode: 201,
        responseBody: {
          id: payment.id,
          status: payment.status,
          amount: payment.amount.toString(),
          feeAmount: payment.feeAmount.toString(),
          netAmount: payment.netAmount.toString(),
          currency: payment.currency,
          reference: payment.reference,
          environment: payment.environment,
          createdAt: payment.createdAt.toISOString(),
        },
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    return sendData(response, payment, 201);
  }),
);

paymentsRouter.get(
  "/",
  requireScope("payments:read"),
  validate("query", listPaymentsQuerySchema),
  asyncHandler(async (request, response) =>
    sendData(
      response,
      await listPaymentIntents(apiContext(request), request.query as never),
    ),
  ),
);

paymentsRouter.get(
  "/:paymentIntentId",
  requireScope("payments:read"),
  validate("params", paymentIntentParamsSchema),
  asyncHandler(async (request, response) =>
    sendData(
      response,
      await getPaymentIntent(
        apiContext(request),
        request.params.paymentIntentId as string,
      ),
    ),
  ),
);

paymentsRouter.post(
  "/:paymentIntentId/confirm",
  requireScope("payments:write"),
  requireIdempotencyKey,
  validate("params", paymentIntentParamsSchema),
  validate("body", confirmPaymentIntentSchema),
  asyncHandler(async (request, response) =>
    sendData(
      response,
      await confirmPaymentIntent(
        apiContext(request),
        request.params.paymentIntentId as string,
        request.body,
      ),
    ),
  ),
);
