import type { Environment, MembershipRole } from "@prisma/client";

declare global {
  namespace Express {
    interface Request {
      auth?: {
        userId: string;
        organizationId: string;
        accountId?: string;
        role: MembershipRole;
      };
      apiKey?: {
        id: string;
        accountId: string;
        organizationId: string;
        environment: Environment;
        scopes: string[];
      };
      rawBody?: Buffer;
    }
  }
}

export {};
