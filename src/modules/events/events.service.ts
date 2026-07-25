import { type Prisma } from "@prisma/client";
import { createId } from "../../core/ids.js";

export async function enqueueEvent(
  transaction: Prisma.TransactionClient,
  input: {
    organizationId?: string;
    accountId?: string;
    type: string;
    objectType: string;
    objectId: string;
    payload: Prisma.InputJsonValue;
  },
) {
  return transaction.event.create({
    data: {
      id: createId("event"),
      organizationId: input.organizationId,
      accountId: input.accountId,
      type: input.type,
      objectType: input.objectType,
      objectId: input.objectId,
      payload: input.payload,
    },
  });
}
