import { describe, expect, it } from "vitest";

import {
  AccessError,
  BudgetError,
  actionError,
  assertHouseholdHasCapacity,
  assertInviteUsable,
  assertMonthEditable,
} from "@/server/services/access";

describe("access rules", () => {
  it("only exposes intentional service messages to clients", () => {
    expect(actionError(new Error("database credentials"), "Försök igen")).toBe("Försök igen");
    expect(actionError(new BudgetError("Månaden finns redan"), "Fel")).toBe("Månaden finns redan");
    expect(actionError(new AccessError("Låst"), "Fel")).toBe("Låst");
  });
  it("stoppar hushåll med fler än två personer", () => {
    expect(() => assertHouseholdHasCapacity(2)).toThrow(AccessError);
  });

  it("stoppar förbrukade invites", () => {
    expect(() =>
      assertInviteUsable(
        {
          usedAt: new Date(),
          expiresAt: new Date(Date.now() + 1000),
        },
        1,
      ),
    ).toThrow(AccessError);
  });

  it("stoppar ändringar i låsta månader", () => {
    expect(() => assertMonthEditable(true)).toThrow(AccessError);
  });
});
