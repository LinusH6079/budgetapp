import { describe, expect, it } from "vitest";

import { backupInputError } from "@/lib/backup-input";
import { getCurrentMonthKey } from "@/lib/date";
import { formatEditableAmount, parseCurrencyInput, parseInterestRate } from "@/lib/money";
import {
  annualBudgetItemSchema, expenseSchema, loginSchema, registerSchema, spendingPaceEntrySchema,
} from "@/lib/validations";

describe("Swedish monetary input", () => {
  it.each(["1 000,50", "1\u00a0000,50", "1000.50", 1000.5])("parses %s as exact öre", (input) => {
    expect(parseCurrencyInput(input)).toBe(100_050);
  });

  it.each([0, 1, 25, 100, 145_099, 2_147_483_647])("preserves %s öre when editing", (amount) => {
    expect(parseCurrencyInput(formatEditableAmount(amount))).toBe(amount);
  });

  it("does not let amounts exceed the PostgreSQL integer range", () => {
    const result = spendingPaceEntrySchema.parse({ amount: "21 474 836,47" });
    expect(result.amount).toBe(2_147_483_647);
    for (const amount of ["21 474 836,48", "-1", "Infinity", "", "1,2,3", "0x10", "1e4"]) {
      expect(spendingPaceEntrySchema.safeParse({ amount }).success).toBe(false);
    }
  });

  it("uses the same interest boundaries for browser fields and form actions", () => {
    expect(parseInterestRate("4,50")).toBe(450);
    expect(parseInterestRate("100.00")).toBe(10_000);
    for (const invalid of ["-1", "100,01", "0x0F", "1e1", "abc"]) {
      expect(() => parseInterestRate(invalid)).toThrow("ränta");
    }
  });

  it("requires the reviewed version on edits only", () => {
    const row = {
      monthId: "c123456789012345678901234", name: "El", category: "Boende",
      amount: "73,90", expenseType: "ONE_TIME", payerType: "FIRST_PERSON",
    };
    expect(expenseSchema.safeParse(row).success).toBe(true);
    const edit = { ...row, expenseId: "c123456789012345678901234" };
    expect(expenseSchema.safeParse(edit).success).toBe(false);
    expect(expenseSchema.safeParse({ ...edit, updatedAt: new Date().toISOString() }).success).toBe(true);
  });

  it("defaults to a multi-month 50/50 goal unless specified", () => {
    const goal = {
      name: "Försäkring", category: "Bil", targetAmount: "3999,99",
      savingStartMonth: "2026-01", dueMonth: "2026-12", recurrence: "ONE_TIME", savingMode: "TARGET_BY_DATE",
    };
    expect(annualBudgetItemSchema.parse(goal)).toMatchObject({
      singleMonthOnly: false, firstPersonSharePercent: 50, targetAmount: 399_999,
    });
    expect(annualBudgetItemSchema.parse({ ...goal, singleMonthOnly: "true" }).singleMonthOnly).toBe(true);
    expect(annualBudgetItemSchema.safeParse({ ...goal, dueMonth: "2025-12" }).success).toBe(false);
  });
});

describe("calendar and account boundaries", () => {
  it("changes months at Stockholm midnight even when the host uses UTC", () => {
    expect(getCurrentMonthKey(new Date("2026-12-31T22:59:59Z"))).toBe("2026-12");
    expect(getCurrentMonthKey(new Date("2026-12-31T23:00:00Z"))).toBe("2027-01");
    expect(getCurrentMonthKey(new Date("2026-06-30T22:00:00Z"))).toBe("2026-07");
  });
  it("checks UTF-8 bytes for new accounts while allowing existing users to sign in", () => {
    const account = { name: "Kim", email: "kim@example.com", password: "ö".repeat(36) };
    expect(registerSchema.safeParse(account).success).toBe(true);
    const old = { ...account, password: account.password + "x" };
    expect(registerSchema.safeParse(old).success).toBe(false);
    expect(loginSchema.safeParse(old).success).toBe(true);
  });
});

describe("import size and choice", () => {
  it("requires one input and counts encoded bytes including multipart line breaks", () => {
    expect(backupInputError("  ")).toMatch(/JSON/);
    expect(backupInputError("{}", 8)).toMatch(/antingen/);
    expect(backupInputError("", 4_000_000)).toBeNull();
    expect(backupInputError("", 4_000_001)).toMatch(/4 MB/);
    const text = "ö".repeat(1_999_999);
    expect(backupInputError(text + "\n")).toBeNull();
    expect(backupInputError(text + "\nx")).toMatch(/4 MB/);
  });
});
