import { describe, expect, it, vi } from "vitest";

import { getSwishHistoryForUser } from "@/server/services/expenses";

const { findMany, householdForUser } = vi.hoisted(() => ({
  findMany: vi.fn(),
  householdForUser: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { expense: { findMany } } }));
vi.mock("@/server/services/households", () => ({ getHouseholdForUser: householdForUser }));

describe("Swish history query", () => {
  it("uses the stored share for a household's partial Swish payment", async () => {
    householdForUser.mockResolvedValueOnce({ id: "home" });
    findMany.mockImplementationOnce(({ select }) => {
      const row = {
        id: "insurance",
        amount: 10_001,
        payerType: "SHARED",
        firstPersonSharePercent: 35,
        swishId: null,
        firstPersonSwishId: null,
        secondPersonSwishId: "REF-2",
        firstPersonPaidAt: null,
        secondPersonPaidAt: new Date("2026-03-10T23:15:00Z"),
        paidAt: null,
        updatedAt: new Date("2026-03-16T12:00:00Z"),
        budgetMonth: { monthKey: "2026-03" },
      };
      return [Object.fromEntries(Object.entries(row).filter(([field]) => select[field]))];
    });

    const history = await getSwishHistoryForUser("user");

    expect(householdForUser).toHaveBeenCalledWith("user");
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ budgetMonth: { householdId: "home" } }),
    }));
    expect(history).toMatchObject([{
      swishId: "REF-2", totalAmount: 6_501, partCount: 1, monthKeys: ["2026-03"],
      latestAt: new Date("2026-03-10T23:15:00Z"),
    }]);
  });

  it("does not read expenses if the user has no household", async () => {
    findMany.mockClear();
    householdForUser.mockResolvedValueOnce(null);
    await expect(getSwishHistoryForUser("other")).rejects.toThrow("hushåll");
    expect(findMany).not.toHaveBeenCalled();
  });
});
