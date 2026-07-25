import pino from "pino";
import { env } from "./env.js";

export const logger = pino({
  name: "atlaspay-api",
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.password",
      "*.passwordHash",
      "*.token",
      "*.refreshToken",
      "*.providerToken",
      "*.credentialsCiphertext",
    ],
    censor: "[REDACTED]",
  },
});
