import { Router } from "express";
import { asyncHandler } from "../../core/async-handler.js";
import { sendData } from "../../core/http.js";
import { requireApiKey, requireScope } from "../../middleware/api-key.js";
import { requireIdempotencyKey } from "../../middleware/idempotency.js";
import { validate } from "../../middleware/validate.js";
import {
  checkoutSessionParamsSchema,
  createCheckoutSessionSchema,
  initiateCheckoutSchema,
} from "./checkout.schemas.js";
import {
  createCheckoutSession,
  getPublicCheckoutSession,
  initiateCheckout,
} from "./checkout.service.js";

export const checkoutRouter = Router();

checkoutRouter.post(
  "/session",
  requireApiKey,
  requireScope("checkout:write"),
  requireIdempotencyKey,
  validate("body", createCheckoutSessionSchema),
  asyncHandler(async (request, response) => {
    const apiKey = request.apiKey!;
    return sendData(
      response,
      await createCheckoutSession(
        {
          organizationId: apiKey.organizationId,
          accountId: apiKey.accountId,
          environment: apiKey.environment,
        },
        request.body,
      ),
      201,
    );
  }),
);

checkoutRouter.get(
  "/session/:sessionId",
  validate("params", checkoutSessionParamsSchema),
  asyncHandler(async (request, response) =>
    sendData(
      response,
      await getPublicCheckoutSession(request.params.sessionId as string),
    ),
  ),
);

checkoutRouter.post(
  "/initiate",
  validate("body", initiateCheckoutSchema),
  asyncHandler(async (request, response) =>
    sendData(response, await initiateCheckout(request.body)),
  ),
);
