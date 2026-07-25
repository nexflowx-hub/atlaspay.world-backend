import { createServer } from "node:http";
import { createApp } from "./app.js";
import { env } from "./core/env.js";
import { logger } from "./core/logger.js";
import { prisma } from "./core/prisma.js";

const server = createServer(createApp());

server.listen(env.PORT, () => {
  logger.info({ port: env.PORT, version: env.APP_VERSION }, "AtlasPAY API listening");
});

async function shutdown(signal: string) {
  logger.info({ signal }, "Graceful shutdown started");
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
