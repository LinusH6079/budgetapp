import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccessError } from "@/server/services/access";
import { joinHouseholdByCode, registerUser } from "@/server/services/households";

const db = vi.hoisted(() => ({ $transaction: vi.fn(), user: { create: vi.fn() } }));
vi.mock("@/lib/db", () => ({ db }));

const tx = {
  user: { create: vi.fn() },
  householdInvite: { findUnique: vi.fn(), updateMany: vi.fn() },
  householdMember: { findUnique: vi.fn(), create: vi.fn() },
  monthlyPersonSnapshot: { createMany: vi.fn() },
  scenarioPersonSnapshot: { createMany: vi.fn() },
};

const account = { name: "Alex", email: "alex@example.test", passwordHash: "test-hash" };
const inviteCode = "ABCD1234";

function inviteWithMembers(members: number) {
  return {
    id: "invite",
    householdId: "home",
    usedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    household: {
      _count: { members },
      budgetRows: [{ id: "month" }],
      budgetScenarios: [{ id: "scenario" }],
    },
  };
}

function prismaError(code: string) {
  return new Prisma.PrismaClientKnownRequestError("internt fel", { code, clientVersion: "test" });
}

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((operation) => operation(tx));
  tx.user.create.mockResolvedValue({ id: "alex" });
  tx.householdInvite.findUnique.mockResolvedValue(inviteWithMembers(1));
  tx.householdInvite.updateMany.mockResolvedValue({ count: 1 });
});

describe("registrering och inbjudan", () => {
  it("skapar ett fristående konto utan att leta efter ett hushåll", async () => {
    db.user.create.mockResolvedValueOnce({ id: "alex" });
    await expect(registerUser(account)).resolves.toEqual({ id: "alex" });
    expect(db.user.create).toHaveBeenCalledWith({ data: account, select: { id: true } });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("avbryter transaktionen som skapar kontot när inbjudan saknas", async () => {
    tx.householdInvite.findUnique.mockResolvedValueOnce(null);
    await expect(registerUser({ ...account, inviteCode })).rejects.toThrow("hittades inte");
    expect(db.user.create).not.toHaveBeenCalled();
    expect(tx.user.create).toHaveBeenCalledOnce();
    expect(db.$transaction).toHaveBeenCalledOnce();
    expect(tx.householdMember.create).not.toHaveBeenCalled();
  });

  it("skapar medlemskap och nollvärden i både budget och Playground i samma transaktion", async () => {
    await expect(registerUser({ ...account, inviteCode })).resolves.toEqual({ id: "alex" });
    expect(tx.householdMember.create).toHaveBeenCalledWith({
      data: { userId: "alex", householdId: "home", role: "MEMBER" },
    });
    const snapshot = { userId: "alex", updatedByUserId: "alex", incomeAmount: 0, carryOverAmount: 0 };
    expect(tx.monthlyPersonSnapshot.createMany).toHaveBeenCalledWith({
      data: [{ ...snapshot, budgetMonthId: "month" }],
    });
    expect(tx.scenarioPersonSnapshot.createMany).toHaveBeenCalledWith({
      data: [{ ...snapshot, budgetScenarioId: "scenario" }],
    });
    expect(db.$transaction).toHaveBeenCalledOnce();
  });

  it("avvisar en redan ansluten användare utan att förbruka inbjudan", async () => {
    tx.householdMember.findUnique.mockResolvedValueOnce({ id: "membership" });
    await expect(joinHouseholdByCode("alex", inviteCode)).rejects.toThrow("redan ett hushåll");
    expect(tx.householdInvite.updateMany).not.toHaveBeenCalled();
  });

  it("avvisar koden redan vid utgångstidpunkten", async () => {
    vi.useFakeTimers();
    try {
      tx.householdInvite.findUnique.mockResolvedValueOnce({
        ...inviteWithMembers(1),
        expiresAt: new Date(),
      });
      await expect(joinHouseholdByCode("alex", inviteCode)).rejects.toThrow("gått ut");
      expect(tx.householdInvite.updateMany).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("förhindrar anslutning om koden inte längre kan lösas in", async () => {
    tx.householdInvite.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(joinHouseholdByCode("alex", inviteCode)).rejects.toThrow(AccessError);
    expect(tx.householdInvite.updateMany).toHaveBeenCalledWith({
      where: { id: "invite", usedAt: null, expiresAt: { gt: expect.any(Date) } },
      data: { usedAt: expect.any(Date) },
    });
    expect(tx.householdMember.create).not.toHaveBeenCalled();
  });

  it("kontrollerar kapaciteten igen om en annan inbjudan tog sista platsen", async () => {
    tx.householdInvite.findUnique
      .mockResolvedValueOnce(inviteWithMembers(1))
      .mockResolvedValueOnce(inviteWithMembers(2));
    tx.householdMember.create.mockRejectedValueOnce(prismaError("P2034"));
    await expect(joinHouseholdByCode("alex", inviteCode)).rejects.toThrow("redan två medlemmar");
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(tx.householdMember.create).toHaveBeenCalledOnce();
    expect(tx.monthlyPersonSnapshot.createMany).not.toHaveBeenCalled();
  });

  it("begränsar omförsök vid upprepade skrivkonflikter", async () => {
    const conflict = prismaError("P2034");
    db.$transaction.mockRejectedValue(conflict);
    await expect(joinHouseholdByCode("alex", inviteCode)).rejects.toBe(conflict);
    expect(db.$transaction).toHaveBeenCalledTimes(3);
  });

  it("låter skrivfel för testbudgeten avbryta hela registreringen", async () => {
    const failure = new Error("fel i testbudgeten");
    tx.scenarioPersonSnapshot.createMany.mockRejectedValueOnce(failure);
    await expect(registerUser({ ...account, inviteCode })).rejects.toBe(failure);
    expect(db.$transaction).toHaveBeenCalledOnce();
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it("ger ett tydligt fel vid dubbla registreringar och behåller inbjudan", async () => {
    tx.user.create.mockRejectedValueOnce(prismaError("P2002"));
    await expect(registerUser({ ...account, inviteCode })).rejects.toThrow("redan ett konto");
    expect(db.$transaction).toHaveBeenCalledOnce();
    expect(tx.householdInvite.updateMany).not.toHaveBeenCalled();
  });
});
