import {
  LedgerAccountType,
  LedgerBucket,
  NormalBalance,
  Prisma,
} from "@prisma/client";
import { AppError } from "../../core/errors.js";
import { createId } from "../../core/ids.js";
import { prisma } from "../../core/prisma.js";

export interface LedgerLineInput {
  ledgerAccountId: string;
  debit: bigint;
  credit: bigint;
  description?: string;
}

const accountDefinitions = [
  {
    code: "provider_clearing",
    name: "Provider clearing",
    type: LedgerAccountType.ASSET,
    bucket: LedgerBucket.PROVIDER_CLEARING,
    normalBalance: NormalBalance.DEBIT,
  },
  {
    code: "merchant_pending",
    name: "Merchant pending",
    type: LedgerAccountType.LIABILITY,
    bucket: LedgerBucket.PENDING,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: "merchant_available",
    name: "Merchant available",
    type: LedgerAccountType.LIABILITY,
    bucket: LedgerBucket.AVAILABLE,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: "merchant_reserved",
    name: "Merchant reserved",
    type: LedgerAccountType.LIABILITY,
    bucket: LedgerBucket.RESERVED,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: "merchant_blocked",
    name: "Merchant blocked",
    type: LedgerAccountType.LIABILITY,
    bucket: LedgerBucket.BLOCKED,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: "payout_clearing",
    name: "Payout clearing",
    type: LedgerAccountType.LIABILITY,
    bucket: LedgerBucket.PAYOUT_CLEARING,
    normalBalance: NormalBalance.CREDIT,
  },
  {
    code: "platform_fee_revenue",
    name: "Recorded fee revenue",
    type: LedgerAccountType.REVENUE,
    bucket: LedgerBucket.FEE_REVENUE,
    normalBalance: NormalBalance.CREDIT,
  },
] as const;

export function assertBalanced(lines: LedgerLineInput[]): void {
  if (lines.length < 2) {
    throw new AppError(
      422,
      "invalid_ledger_entry",
      "A ledger entry requires at least two lines",
    );
  }

  const debit = lines.reduce((sum, line) => sum + line.debit, 0n);
  const credit = lines.reduce((sum, line) => sum + line.credit, 0n);

  if (debit <= 0n || debit !== credit) {
    throw new AppError(
      422,
      "unbalanced_ledger_entry",
      "Ledger debits and credits must be positive and equal",
      { debit: debit.toString(), credit: credit.toString() },
    );
  }

  if (
    lines.some(
      (line) =>
        line.debit < 0n ||
        line.credit < 0n ||
        (line.debit > 0n && line.credit > 0n),
    )
  ) {
    throw new AppError(
      422,
      "invalid_ledger_line",
      "Each ledger line must contain either a debit or a credit",
    );
  }
}

export async function ensureLedgerAccounts(
  transaction: Prisma.TransactionClient,
  input: {
    organizationId: string;
    accountId: string;
    assetCode: string;
  },
) {
  await Promise.all(
    accountDefinitions.map((definition) =>
      transaction.ledgerAccount.upsert({
        where: {
          accountId_code_assetCode: {
            accountId: input.accountId,
            code: definition.code,
            assetCode: input.assetCode,
          },
        },
        create: {
          organizationId: input.organizationId,
          accountId: input.accountId,
          assetCode: input.assetCode,
          ...definition,
        },
        update: {},
      }),
    ),
  );

  return transaction.ledgerAccount.findMany({
    where: {
      accountId: input.accountId,
      assetCode: input.assetCode,
    },
  });
}

async function createEntry(
  transaction: Prisma.TransactionClient,
  input: {
    organizationId: string;
    accountId: string;
    sourceType: string;
    sourceId: string;
    description: string;
    assetCode: string;
    metadata?: Prisma.InputJsonValue;
    lines: LedgerLineInput[];
  },
) {
  assertBalanced(input.lines);

  return transaction.ledgerEntry.create({
    data: {
      id: createId("ledgerEntry"),
      organizationId: input.organizationId,
      accountId: input.accountId,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      description: input.description,
      assetCode: input.assetCode,
      metadata: input.metadata ?? {},
      lines: {
        create: input.lines.map((line) => ({
          ledgerAccountId: line.ledgerAccountId,
          debit: line.debit,
          credit: line.credit,
          description: line.description,
        })),
      },
    },
    include: { lines: true },
  });
}

export async function postPaymentCaptured(
  transaction: Prisma.TransactionClient,
  input: {
    organizationId: string;
    accountId: string;
    paymentIntentId: string;
    amount: bigint;
    feeAmount: bigint;
    assetCode: string;
  },
) {
  if (input.amount <= 0n || input.feeAmount < 0n || input.feeAmount >= input.amount) {
    throw new AppError(422, "invalid_amount", "Invalid payment or fee amount");
  }

  const accounts = await ensureLedgerAccounts(transaction, input);
  const byCode = new Map(accounts.map((account) => [account.code, account]));
  const provider = byCode.get("provider_clearing");
  const pending = byCode.get("merchant_pending");
  const fees = byCode.get("platform_fee_revenue");
  if (!provider || !pending || !fees) {
    throw new AppError(500, "ledger_configuration_error", "Ledger accounts are incomplete");
  }

  const netAmount = input.amount - input.feeAmount;
  const lines: LedgerLineInput[] = [
    {
      ledgerAccountId: provider.id,
      debit: input.amount,
      credit: 0n,
      description: "Provider receivable",
    },
    {
      ledgerAccountId: pending.id,
      debit: 0n,
      credit: netAmount,
      description: "Merchant pending funds",
    },
  ];

  if (input.feeAmount > 0n) {
    lines.push({
      ledgerAccountId: fees.id,
      debit: 0n,
      credit: input.feeAmount,
      description: "Recorded AtlasPAY fee",
    });
  }

  return createEntry(transaction, {
    organizationId: input.organizationId,
    accountId: input.accountId,
    sourceType: "payment_capture",
    sourceId: input.paymentIntentId,
    description: `Payment ${input.paymentIntentId} captured`,
    assetCode: input.assetCode,
    metadata: { paymentIntentId: input.paymentIntentId },
    lines,
  });
}

export async function settlePendingFunds(
  transaction: Prisma.TransactionClient,
  input: {
    organizationId: string;
    accountId: string;
    settlementId: string;
    amount: bigint;
    assetCode: string;
  },
) {
  const accounts = await ensureLedgerAccounts(transaction, input);
  const byCode = new Map(accounts.map((account) => [account.code, account]));
  const pending = byCode.get("merchant_pending");
  const available = byCode.get("merchant_available");
  if (!pending || !available) {
    throw new AppError(500, "ledger_configuration_error", "Ledger accounts are incomplete");
  }

  return createEntry(transaction, {
    organizationId: input.organizationId,
    accountId: input.accountId,
    sourceType: "settlement",
    sourceId: input.settlementId,
    description: `Settlement ${input.settlementId} made funds available`,
    assetCode: input.assetCode,
    lines: [
      {
        ledgerAccountId: pending.id,
        debit: input.amount,
        credit: 0n,
      },
      {
        ledgerAccountId: available.id,
        debit: 0n,
        credit: input.amount,
      },
    ],
  });
}

export async function postRefund(
  transaction: Prisma.TransactionClient,
  input: {
    organizationId: string;
    accountId: string;
    refundId: string;
    amount: bigint;
    feeReversalAmount: bigint;
    assetCode: string;
  },
) {
  const accounts = await ensureLedgerAccounts(transaction, input);
  const byCode = new Map(accounts.map((account) => [account.code, account]));
  const provider = byCode.get("provider_clearing");
  const pending = byCode.get("merchant_pending");
  const fees = byCode.get("platform_fee_revenue");
  if (!provider || !pending || !fees) {
    throw new AppError(500, "ledger_configuration_error", "Ledger accounts are incomplete");
  }
  const merchantReversal = input.amount - input.feeReversalAmount;
  const lines: LedgerLineInput[] = [
    {
      ledgerAccountId: pending.id,
      debit: merchantReversal,
      credit: 0n,
      description: "Merchant funds refunded",
    },
    {
      ledgerAccountId: provider.id,
      debit: 0n,
      credit: input.amount,
      description: "Provider refund payable",
    },
  ];
  if (input.feeReversalAmount > 0n) {
    lines.push({
      ledgerAccountId: fees.id,
      debit: input.feeReversalAmount,
      credit: 0n,
      description: "AtlasPAY fee reversed",
    });
  }
  return createEntry(transaction, {
    organizationId: input.organizationId,
    accountId: input.accountId,
    sourceType: "refund",
    sourceId: input.refundId,
    description: `Refund ${input.refundId} posted`,
    assetCode: input.assetCode,
    lines,
  });
}

export async function getBalanceSummary(accountId: string, assetCode: string) {
  const accounts = await prisma.ledgerAccount.findMany({
    where: { accountId, assetCode },
    select: {
      id: true,
      bucket: true,
      normalBalance: true,
    },
  });

  const sums = await prisma.ledgerLine.groupBy({
    by: ["ledgerAccountId"],
    where: { ledgerAccountId: { in: accounts.map((account) => account.id) } },
    _sum: { debit: true, credit: true },
  });
  const byAccount = new Map(sums.map((sum) => [sum.ledgerAccountId, sum._sum]));

  const result: Record<string, bigint> = {};
  for (const account of accounts) {
    const sum = byAccount.get(account.id);
    const debit = sum?.debit ?? 0n;
    const credit = sum?.credit ?? 0n;
    const balance =
      account.normalBalance === "DEBIT" ? debit - credit : credit - debit;
    result[account.bucket.toLowerCase()] =
      (result[account.bucket.toLowerCase()] ?? 0n) + balance;
  }

  return {
    assetCode,
    pending: result.pending ?? 0n,
    available: result.available ?? 0n,
    reserved: result.reserved ?? 0n,
    blocked: result.blocked ?? 0n,
    payoutInTransit: result.payout_clearing ?? 0n,
    recordedFees: result.fee_revenue ?? 0n,
  };
}
