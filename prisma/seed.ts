import bcrypt from "bcryptjs";
import { MembershipRole, PrismaClient } from "@prisma/client";
import { generateSecret, hashApiKey } from "../src/core/crypto.js";
import { ensureLedgerAccounts } from "../src/modules/ledger/ledger.service.js";

const prisma = new PrismaClient();

async function main() {
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password || password.length < 12) {
    throw new Error("SEED_ADMIN_PASSWORD must contain at least 12 characters");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const result = await prisma.$transaction(async (transaction) => {
    const organization = await transaction.organization.upsert({
      where: { code: "atlas-demo" },
      create: {
        code: "atlas-demo",
        legalName: "Atlas Demo Store",
        displayName: "Atlas Demo Store",
        contactEmail: "admin@atlaspay.local",
        country: "PT",
        status: "ACTIVE",
        verificationStatus: "VERIFIED",
      },
      update: {},
    });
    const user = await transaction.user.upsert({
      where: { email: "admin@atlaspay.local" },
      create: {
        email: "admin@atlaspay.local",
        name: "Atlas Merchant",
        passwordHash,
        emailVerified: true,
      },
      update: { passwordHash },
    });
    await transaction.membership.upsert({
      where: {
        userId_organizationId: {
          userId: user.id,
          organizationId: organization.id,
        },
      },
      create: {
        userId: user.id,
        organizationId: organization.id,
        role: MembershipRole.OWNER,
      },
      update: { role: MembershipRole.OWNER },
    });
    const account = await transaction.account.upsert({
      where: { code: "acct_atlas_demo" },
      create: {
        organizationId: organization.id,
        code: "acct_atlas_demo",
        name: "Conta principal",
        environment: "TEST",
      },
      update: {},
    });
    const store = await transaction.store.upsert({
      where: { storeCode: "store_atlas_demo" },
      create: {
        organizationId: organization.id,
        accountId: account.id,
        storeCode: "store_atlas_demo",
        name: "Atlas Demo Store",
        status: "ACTIVE",
        allowedPaymentMethods: ["CARD", "MB_WAY", "MULTIBANCO", "BIZUM", "PIX"],
      },
      update: {},
    });
    await ensureLedgerAccounts(transaction, {
      organizationId: organization.id,
      accountId: account.id,
      assetCode: "EUR",
    });
    return { user, organization, account, store };
  });

  const existingKey = await prisma.apiKey.findFirst({
    where: { accountId: result.account.id, name: "Development key", revokedAt: null },
  });
  if (existingKey) {
    console.log("Development merchant already exists; API key was not rotated.");
    return;
  }
  const rawKey = `ap_test_sk_${generateSecret(32)}`;
  await prisma.apiKey.create({
    data: {
      accountId: result.account.id,
      name: "Development key",
      prefix: `${rawKey.slice(0, 17)}…`,
      keyHash: hashApiKey(rawKey),
      environment: "TEST",
      scopes: ["payments:read", "payments:write", "checkout:write", "refunds:write"],
    },
  });

  console.log("Development merchant created.");
  console.log("Login: admin@atlaspay.local");
  console.log(`API key (shown once): ${rawKey}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
