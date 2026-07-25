import { z } from "zod";

export const createApiKeySchema = z.object({
  name: z.string().trim().min(2).max(80),
  scopes: z
    .array(
      z.enum([
        "*",
        "payments:read",
        "payments:write",
        "checkout:write",
        "refunds:write",
      ]),
    )
    .min(1)
    .default(["payments:read", "payments:write", "checkout:write"]),
});

export const dashboardQuerySchema = z.object({
  currency: z.string().length(3).default("EUR").transform((v) => v.toUpperCase()),
});
