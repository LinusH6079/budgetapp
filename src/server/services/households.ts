import { cache } from "react";
import { randomBytes } from "node:crypto";

import { HouseholdRole, Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { HouseholdWithMembers, householdWithMembersArgs } from "@/lib/types";
import {
  AccessError,
  assertCanCreateHousehold,
  assertHouseholdHasCapacity,
  assertInviteUsable,
} from "@/server/services/access";

export type HouseholdMemberSlot = "FIRST_PERSON" | "SECOND_PERSON";

export function mapMembersToSlots(household: HouseholdWithMembers) {
  return household.members.map((member, index) => ({
    id: member.id,
    userId: member.userId,
    name: member.user.name,
    email: member.user.email,
    role: member.role,
    joinedAt: member.joinedAt,
    slot: (index === 0 ? "FIRST_PERSON" : "SECOND_PERSON") as HouseholdMemberSlot,
  }));
}

export const getHouseholdForUser = cache(async (userId: string) => {
  const membership = await db.householdMember.findUnique({
    where: {
      userId,
    },
    include: {
      household: householdWithMembersArgs,
    },
  });

  return membership?.household ?? null;
});

export async function createHouseholdForUser(userId: string, name: string) {
  const existing = await db.householdMember.findUnique({
    where: {
      userId,
    },
    select: { id: true },
  });

  assertCanCreateHousehold(Boolean(existing));

  return db.household.create({
    data: {
      name,
      members: {
        create: {
          userId,
          role: HouseholdRole.OWNER,
        },
      },
    },
    ...householdWithMembersArgs,
  });
}

export async function createInviteForUser(userId: string) {
  const household = await getHouseholdForUser(userId);

  if (!household) {
    throw new AccessError("Du måste skapa eller gå med i ett hushåll först.");
  }

  assertHouseholdHasCapacity(household.members.length);

  return db.householdInvite.create({
    data: {
      householdId: household.id,
      createdByUserId: userId,
      code: randomBytes(4).toString("hex").toUpperCase(),
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7),
    },
  });
}

// Different valid invites can compete for the same final household slot.
// Retry a serialization conflict from the start to recheck capacity and expiry.
async function withInviteTransaction<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== "P2034" ||
        attempt >= 3
      ) {
        throw error;
      }
    }
  }
}

async function acceptInvite(tx: Prisma.TransactionClient, userId: string, code: string) {
  const invite = await tx.householdInvite.findUnique({
    where: { code },
    select: {
      id: true,
      householdId: true,
      usedAt: true,
      expiresAt: true,
      household: {
        select: {
          _count: { select: { members: true } },
          budgetRows: { select: { id: true } },
          budgetScenarios: { select: { id: true } },
        },
      },
    },
  });

  if (!invite) {
    throw new AccessError("Inbjudningskoden hittades inte.");
  }

  assertInviteUsable(invite, invite.household._count.members);

  const usedAt = new Date();
  const claimed = await tx.householdInvite.updateMany({
    where: { id: invite.id, usedAt: null, expiresAt: { gt: usedAt } },
    data: { usedAt },
  });
  if (claimed.count !== 1) {
    throw new AccessError("Inbjudningskoden är inte längre giltig.");
  }

  const membership = await tx.householdMember.create({
    data: { householdId: invite.householdId, userId, role: HouseholdRole.MEMBER },
  });

  const snapshot = { userId, incomeAmount: 0, carryOverAmount: 0, updatedByUserId: userId };
  if (invite.household.budgetRows.length > 0) {
    await tx.monthlyPersonSnapshot.createMany({
      data: invite.household.budgetRows.map(({ id }) => ({ budgetMonthId: id, ...snapshot })),
    });
  }
  if (invite.household.budgetScenarios.length > 0) {
    await tx.scenarioPersonSnapshot.createMany({
      data: invite.household.budgetScenarios.map(({ id }) => ({ budgetScenarioId: id, ...snapshot })),
    });
  }
  return membership;
}

export async function joinHouseholdByCode(userId: string, code: string) {
  return withInviteTransaction(async (tx) => {
    const existing = await tx.householdMember.findUnique({
      where: { userId },
      select: { id: true },
    });
    assertCanCreateHousehold(Boolean(existing));
    return acceptInvite(tx, userId, code);
  });
}

export async function registerUser({
  inviteCode,
  ...account
}: {
  name: string;
  email: string;
  passwordHash: string;
  inviteCode?: string;
}) {
  async function createUser(tx: Prisma.TransactionClient) {
    try {
      return await tx.user.create({ data: account, select: { id: true } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AccessError("Det finns redan ett konto med den e-postadressen.");
      }
      throw error;
    }
  }

  if (!inviteCode) {
    return createUser(db);
  }

  return withInviteTransaction(async (tx) => {
    const user = await createUser(tx);
    await acceptInvite(tx, user.id, inviteCode);
    return user;
  });
}
