import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { MembershipRole, UserStatus } from "@prisma/client";
import { generateSecret, sha256 } from "../../core/crypto.js";
import { env } from "../../core/env.js";
import { AppError, ConflictError } from "../../core/errors.js";
import { prisma } from "../../core/prisma.js";
import { signAccessToken } from "../../middleware/auth.js";
import { ensureLedgerAccounts } from "../ledger/ledger.service.js";

const refreshTokenLifetime = () =>
  new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);

function slug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 28);
}

async function issueSession(
  user: {
    id: string;
    email: string;
    name: string;
  },
  organization: {
    id: string;
    displayName: string;
    status: string;
    verificationStatus: string;
  },
  membership: { role: MembershipRole },
  account: { id: string; code: string; environment: "TEST" | "LIVE" },
  context: { userAgent?: string; ipAddress?: string },
) {
  const refreshToken = generateSecret(48);
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      family: randomUUID(),
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
      expiresAt: refreshTokenLifetime(),
    },
  });

  return {
    accessToken: signAccessToken({
      userId: user.id,
      organizationId: organization.id,
      accountId: account.id,
      role: membership.role,
    }),
    refreshToken,
    expiresIn: env.ACCESS_TOKEN_TTL,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
    },
    organization,
    account,
    role: membership.role,
  };
}

export async function register(
  input: {
    name: string;
    email: string;
    password: string;
    businessName: string;
    country: string;
  },
  context: { userAgent?: string; ipAddress?: string },
) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw new ConflictError("email_already_registered", "This email is already registered");
  }

  const passwordHash = await bcrypt.hash(input.password, 12);
  const suffix = generateSecret(5).toLowerCase();

  const created = await prisma.$transaction(async (transaction) => {
    const user = await transaction.user.create({
      data: {
        email: input.email,
        name: input.name,
        passwordHash,
        emailVerified: false,
      },
    });
    const organization = await transaction.organization.create({
      data: {
        code: `${slug(input.businessName) || "merchant"}-${suffix}`,
        legalName: input.businessName,
        displayName: input.businessName,
        contactEmail: input.email,
        country: input.country,
      },
    });
    const membership = await transaction.membership.create({
      data: {
        userId: user.id,
        organizationId: organization.id,
        role: MembershipRole.OWNER,
      },
    });
    const account = await transaction.account.create({
      data: {
        organizationId: organization.id,
        code: `acct_${suffix}`,
        name: "Conta principal",
        environment: "TEST",
      },
    });
    const store = await transaction.store.create({
      data: {
        organizationId: organization.id,
        accountId: account.id,
        storeCode: `store_${suffix}`,
        name: input.businessName,
        status: "ACTIVE",
        allowedPaymentMethods: ["CARD", "MB_WAY", "MULTIBANCO", "BIZUM", "PIX"],
      },
    });

    await ensureLedgerAccounts(transaction, {
      organizationId: organization.id,
      accountId: account.id,
      assetCode: account.defaultCurrency,
    });
    await transaction.auditLog.create({
      data: {
        organizationId: organization.id,
        accountId: account.id,
        actorUserId: user.id,
        action: "merchant.registered",
        objectType: "organization",
        objectId: organization.id,
      },
    });

    return { user, organization, membership, account, store };
  });

  return issueSession(
    created.user,
    created.organization,
    created.membership,
    created.account,
    context,
  );
}

export async function login(
  input: { email: string; password: string },
  context: { userAgent?: string; ipAddress?: string },
) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    include: {
      memberships: {
        include: {
          organization: {
            include: {
              accounts: {
                where: { status: "ACTIVE" },
                orderBy: { createdAt: "asc" },
                take: 1,
              },
            },
          },
        },
        orderBy: { createdAt: "asc" },
        take: 1,
      },
    },
  });

  const validPassword = user
    ? await bcrypt.compare(input.password, user.passwordHash)
    : false;
  const membership = user?.memberships[0];
  const account = membership?.organization.accounts[0];
  if (
    !user ||
    !validPassword ||
    user.status !== UserStatus.ACTIVE ||
    !membership ||
    !account
  ) {
    throw new AppError(401, "invalid_credentials", "Email or password is incorrect");
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  return issueSession(
    user,
    membership.organization,
    membership,
    account,
    context,
  );
}

export async function refresh(
  rawToken: string,
  context: { userAgent?: string; ipAddress?: string },
) {
  const tokenHash = sha256(rawToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          memberships: {
            include: {
              organization: {
                include: {
                  accounts: {
                    where: { status: "ACTIVE" },
                    orderBy: { createdAt: "asc" },
                    take: 1,
                  },
                },
              },
            },
            take: 1,
          },
        },
      },
    },
  });

  if (!stored || stored.revokedAt || stored.expiresAt <= new Date()) {
    throw new AppError(401, "invalid_refresh_token", "Refresh token is invalid or expired");
  }

  const membership = stored.user.memberships[0];
  const account = membership?.organization.accounts[0];
  if (!membership || !account || stored.user.status !== UserStatus.ACTIVE) {
    throw new AppError(401, "invalid_refresh_token", "Refresh token is invalid");
  }

  const nextToken = generateSecret(48);
  await prisma.$transaction([
    prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    }),
    prisma.refreshToken.create({
      data: {
        userId: stored.userId,
        tokenHash: sha256(nextToken),
        family: stored.family,
        userAgent: context.userAgent,
        ipAddress: context.ipAddress,
        expiresAt: refreshTokenLifetime(),
      },
    }),
  ]);

  return {
    accessToken: signAccessToken({
      userId: stored.user.id,
      organizationId: membership.organizationId,
      accountId: account.id,
      role: membership.role,
    }),
    refreshToken: nextToken,
    expiresIn: env.ACCESS_TOKEN_TTL,
  };
}

export async function logout(rawToken?: string) {
  if (!rawToken) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: sha256(rawToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function getCurrentUser(userId: string, organizationId: string) {
  const membership = await prisma.membership.findUnique({
    where: { userId_organizationId: { userId, organizationId } },
    include: {
      user: true,
      organization: true,
    },
  });
  if (!membership) throw new AppError(404, "membership_not_found", "Membership not found");
  return {
    user: {
      id: membership.user.id,
      email: membership.user.email,
      name: membership.user.name,
      emailVerified: membership.user.emailVerified,
    },
    organization: membership.organization,
    role: membership.role,
  };
}
