import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./core/env.js";
import { logger } from "./core/logger.js";
import { errorHandler } from "./middleware/error-handler.js";
import { notFound } from "./middleware/not-found.js";
import { requestContext } from "./middleware/request-context.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { checkoutRouter } from "./modules/checkout/checkout.routes.js";
import { healthRouter } from "./modules/health/health.routes.js";
import { merchantRouter } from "./modules/merchant/merchant.routes.js";
import { paymentsRouter } from "./modules/payments/payment.routes.js";
import { refundsRouter } from "./modules/refunds/refund.routes.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(requestContext);
  app.use(
    pinoHttp({
      logger,
      customProps: (_request, response) => ({
        requestId: response.getHeader("x-request-id"),
      }),
    }),
  );
  app.use(helmet());
  app.use(
    cors({
      credentials: true,
      origin(origin, callback) {
        if (!origin || env.corsOrigins.includes(origin)) return callback(null, true);
        return callback(null, false);
      },
      allowedHeaders: [
        "authorization",
        "content-type",
        "idempotency-key",
        "x-api-key",
        "x-request-id",
      ],
      exposedHeaders: ["x-request-id"],
    }),
  );
  app.use(
    express.json({
      limit: "1mb",
      verify(request, _response, buffer) {
        (request as express.Request).rawBody = buffer;
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));
  app.use(cookieParser());

  app.use("/health", healthRouter);
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/merchant", merchantRouter);
  app.use("/api/v1/payment-intents", paymentsRouter);
  app.use("/api/v1/refunds", refundsRouter);
  app.use("/api/v1/checkout", checkoutRouter);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
