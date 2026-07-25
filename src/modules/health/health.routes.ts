import { Router } from "express";
import { asyncHandler } from "../../core/async-handler.js";
import { env } from "../../core/env.js";
import { sendData } from "../../core/http.js";
import { prisma } from "../../core/prisma.js";

export const healthRouter = Router();

healthRouter.get("/live", (_request, response) =>
  sendData(response, {
    status: "ok",
    service: env.APP_NAME,
    version: env.APP_VERSION,
    time: new Date(),
  }),
);

healthRouter.get(
  "/ready",
  asyncHandler(async (_request, response) => {
    await prisma.$queryRaw`SELECT 1`;
    return sendData(response, { status: "ready", database: "connected" });
  }),
);
