import {
  AnnualBudgetRecurrence,
  AnnualSavingMode,
  ExpenseOrigin,
  ExpenseType,
  FinancingDecision,
  LoanAmortizationType,
  LoanStatus,
  PayerType,
  PlanningType,
} from "@prisma/client";
import { z } from "zod";

import { isMonthKey } from "@/lib/date";
import { parseCurrencyInput, parseInterestRate } from "@/lib/money";

function decimalField(parse: (input: string | number) => number) {
  return z.union([z.string(), z.number()]).transform((value, ctx) => {
    try {
      return parse(value);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: error instanceof Error ? error.message : "Ogiltigt belopp.",
      });
      return z.NEVER;
    }
  });
}

const moneyField = decimalField(parseCurrencyInput);
const interestRateField = decimalField(parseInterestRate);

const loanOwnerSchema = z.enum([
  PayerType.FIRST_PERSON,
  PayerType.SECOND_PERSON,
  PayerType.SHARED,
]);

const loanFields = {
  name: z.string().trim().min(1, "Namn krävs.").max(120, "Namnet är för långt."),
  annualInterestBps: interestRateField,
  termMonths: z.coerce.number().int().min(1, "Löptiden måste vara minst en månad.").max(600, "Löptiden får vara högst 600 månader."),
  setupFee: moneyField,
  monthlyFee: moneyField,
  amortizationType: z.nativeEnum(LoanAmortizationType),
  startMonth: z.string().refine(isMonthKey, "Välj en giltig startmånad."),
  payerType: loanOwnerSchema,
};

export const financingCaseSchema = z
  .object({
    ...loanFields,
    purchasePrice: moneyField.refine((value) => value > 0, "Kontantpriset måste vara större än 0."),
    downPayment: moneyField,
  })
  .superRefine((value, ctx) => {
    if (value.downPayment >= value.purchasePrice) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["downPayment"],
        message: "Kontantinsatsen måste vara lägre än kontantpriset.",
      });
    }
  });

export const existingLoanSchema = z.object({
  ...loanFields,
  principal: moneyField.refine((value) => value > 0, "Restskulden måste vara större än 0."),
});

export const financingDecisionSchema = z.object({
  caseId: z.string().cuid(),
  decision: z.enum(["LOAN", "CASH"]),
  monthId: z.string().cuid().optional().or(z.literal("")),
}).superRefine((value, ctx) => {
  if (value.decision === "CASH" && !value.monthId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["monthId"],
      message: "Välj budgetmånad för direktbetalningen.",
    });
  }
});

export const deleteFinancingCaseSchema = z.object({
  caseId: z.string().cuid(),
});

export const loanRateChangeSchema = z.object({
  loanId: z.string().cuid(),
  startMonth: z.string().refine(isMonthKey, "Välj en giltig startmånad."),
  annualInterestBps: interestRateField,
});

export const loanExtraPaymentSchema = z.object({
  loanId: z.string().cuid(),
  monthId: z.string().cuid(),
  amount: moneyField.refine((value) => value > 0, "Beloppet måste vara större än 0."),
});

export const loanInstallmentAdjustmentSchema = z.object({
  loanId: z.string().cuid(),
  installmentId: z.string().cuid(),
  monthId: z.string().cuid(),
  totalAmount: moneyField.refine((value) => value > 0, "Beloppet måste vara större än 0."),
});

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Namn måste vara minst 2 tecken."),
  email: z.string().trim().toLowerCase().email("Ange en giltig e-postadress."),
  password: z
    .string()
    .min(8, "Lösenordet måste vara minst 8 tecken.")
    .max(72, "Lösenordet är för långt.")
    .refine((value) => new TextEncoder().encode(value).length <= 72,
      "Lösenordet är för långt. Bokstäver som å, ä och ö samt emoji tar mer plats."),
  inviteCode: z
    .string()
    .trim()
    .toUpperCase()
    .max(32, "Inbjudningskoden är för lång.")
    .optional()
    .or(z.literal("")),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Ange en giltig e-postadress."),
  password: z.string().min(1, "Ange lösenord."),
});

export const createHouseholdSchema = z.object({
  name: z.string().trim().min(2, "Hushållets namn måste vara minst 2 tecken."),
});

export const joinHouseholdSchema = z.object({
  code: z.string().trim().toUpperCase().min(4, "Ange en giltig inbjudningskod."),
});

export const createMonthSchema = z.object({
  monthKey: z
    .string()
    .refine(isMonthKey, "Månad måste anges som ÅÅÅÅ-MM, till exempel 2026-04."),
  copyRecurringFromMonthId: z.string().cuid().optional().or(z.literal("")),
});

export const createBudgetScenarioSchema = z.object({
  name: z.string().trim().min(1, "Namn krävs.").max(120, "Namnet är för långt."),
  referenceMonthKey: z.string().refine(isMonthKey, "Välj en giltig referensmånad."),
  sourceMonthId: z.string().cuid().optional().or(z.literal("")),
});

export const budgetScenarioIdSchema = z.object({
  scenarioId: z.string().cuid(),
});

const scenarioVersion = z.string().datetime("Öppna testbudgeten igen för att hämta de senaste uppgifterna.");

export const reviewedBudgetScenarioSchema = budgetScenarioIdSchema.extend({
  expectedUpdatedAt: scenarioVersion,
});

export const updateBudgetScenarioSchema = reviewedBudgetScenarioSchema.extend({
  name: z.string().trim().min(1, "Namn krävs.").max(120, "Namnet är för långt."),
});

export const updateBudgetScenarioNoteSchema = reviewedBudgetScenarioSchema.extend({
  note: z.string().trim().max(2000, "Anteckningen är för lång."),
});

export const scenarioSnapshotSchema = z.object({
  scenarioId: z.string().cuid(),
  expectedUpdatedAt: scenarioVersion.or(z.literal("")),
  userId: z.string().cuid(),
  incomeAmount: moneyField,
  carryOverAmount: moneyField,
});

export const scenarioExpenseSchema = z.object({
  scenarioId: z.string().cuid(),
  expenseId: z.string().cuid().optional().or(z.literal("")),
  expectedUpdatedAt: scenarioVersion.optional(),
  name: z.string().trim().min(1, "Namn krävs.").max(120, "Namnet är för långt."),
  amount: moneyField,
  category: z.string().trim().min(1, "Kategori krävs.").max(50, "Kategorin är för lång."),
  expenseType: z.nativeEnum(ExpenseType),
  payerType: z.nativeEnum(PayerType),
  firstPersonSharePercent: z.number().int().min(0).max(100).nullable().optional(),
}).refine((value) => !value.expenseId || value.expectedUpdatedAt, "Öppna testutgiften igen innan du sparar.");

export const deleteScenarioExpenseSchema = z.object({
  scenarioId: z.string().cuid(),
  expenseId: z.string().cuid(),
  expectedUpdatedAt: scenarioVersion,
});

export const promoteBudgetScenarioSchema = reviewedBudgetScenarioSchema.extend({
  targetMonthKey: z.string().refine(isMonthKey, "Välj en giltig månad."),
});

export const updateMonthNoteSchema = z.object({
  updatedAt: z.string().datetime("Öppna månaden igen för att redigera anteckningen."),
  monthId: z.string().cuid(),
  note: z.string().trim().max(2000, "Anteckningen är för lång."),
});

export const toggleMonthLockSchema = z.object({
  monthId: z.string().cuid(),
  nextLockedState: z.enum(["lock", "unlock"]),
});

export const deleteMonthSchema = z.object({
  monthId: z.string().cuid(),
  monthKey: z.string().refine(isMonthKey, "Ogiltig månad."),
});

export const snapshotValueSchema = z.object({
  updatedAt: z.string().datetime("Öppna månaden igen för att ändra beloppen.").or(z.literal("")),
  monthId: z.string().cuid(),
  userId: z.string().cuid(),
  incomeAmount: moneyField,
  carryOverAmount: moneyField,
});

export const spendingPaceSettingsSchema = z.object({
  monthlyLimit: moneyField.refine(
    (value) => value > 0,
    "Månadsbeloppet måste vara större än 0.",
  ),
  weeklyLimit: moneyField.refine(
    (value) => value > 0,
    "Veckobeloppet måste vara större än 0.",
  ),
});

export const spendingPaceEntrySchema = z.object({
  amount: moneyField.refine(
    (value) => value > 0,
    "Beloppet måste vara större än 0.",
  ),
});

export const spendingPaceEntryDeleteSchema = z.object({
  entryId: z.string().cuid(),
});

export const annualBudgetItemSchema = z.object({
  itemId: z.string().cuid().optional().or(z.literal("")),
  expectedUpdatedAt: z.string().datetime("Öppna årskostnaden igen.").optional(),
  name: z
    .string()
    .trim()
    .min(1, "Namn krävs.")
    .max(120, "Namnet är för långt."),
  targetAmount: moneyField.refine(
    (value) => value > 0,
    "Målbeloppet måste vara större än 0.",
  ),
  savingStartMonth: z
    .string()
    .refine(isMonthKey, "Välj en giltig första sparmånad."),
  dueMonth: z
    .string()
    .refine(isMonthKey, "Välj en giltig sista sparmånad."),
  category: z.string().trim().max(50, "Kategorin är för lång."),
  recurrence: z.nativeEnum(AnnualBudgetRecurrence),
  savingMode: z.nativeEnum(AnnualSavingMode),
  firstPersonSharePercent: z.coerce
    .number()
    .int()
    .min(0)
    .max(100)
    .refine((value) => value % 5 === 0, "Fördelningen måste anges i steg om 5 %.")
    .default(50),
  singleMonthOnly: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .default(false),
  initialSavingMonth: z
    .string()
    .optional()
    .or(z.literal("")),
  initialSavingEndMonth: z
    .string()
    .optional()
    .or(z.literal("")),
  initialMonthlyAmount: moneyField.optional(),
}).superRefine((value, ctx) => {
  if (value.itemId && !value.expectedUpdatedAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["expectedUpdatedAt"],
      message: "Öppna årskostnaden igen innan du sparar ändringarna.",
    });
  }

  if (value.dueMonth < value.savingStartMonth) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["dueMonth"],
      message: "Sista sparmånaden kan inte vara före den första.",
    });
  }

  if (
    value.savingMode !== AnnualSavingMode.CUSTOM_SCHEDULE ||
    Boolean(value.itemId)
  ) {
    return;
  }

  if (!value.initialSavingMonth || !isMonthKey(value.initialSavingMonth)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["initialSavingMonth"],
      message: "Välj när den första spartakten ska börja.",
    });
  }

  if (!value.initialMonthlyAmount || value.initialMonthlyAmount <= 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["initialMonthlyAmount"],
      message: "Ange ett månadsbelopp för spartrappan.",
    });
  }

  if (
    value.initialSavingEndMonth &&
    !isMonthKey(value.initialSavingEndMonth)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["initialSavingEndMonth"],
      message: "Välj en giltig slutmånad.",
    });
  }

  if (
    value.initialSavingMonth &&
    value.initialSavingMonth < value.dueMonth &&
    !value.initialSavingEndMonth
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["initialSavingEndMonth"],
      message: "Ange när det tillfälliga beloppet ska sluta.",
    });
  }

  if (
    value.initialSavingMonth &&
    value.initialSavingEndMonth &&
    value.initialSavingEndMonth < value.initialSavingMonth
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["initialSavingEndMonth"],
      message: "Slutmånaden kan inte vara före startmånaden.",
    });
  }
});

const annualItemIdSchema = z.object({
  itemId: z.string().cuid(),
});

export const reviewedAnnualItemSchema = annualItemIdSchema.extend({
  expectedUpdatedAt: z.string().datetime("Öppna årskostnaden igen."),
});

export const annualSavingRateSchema = reviewedAnnualItemSchema
  .extend({
    startMonth: z.string().refine(isMonthKey, "Välj en giltig startmånad."),
    endMonth: z.string().optional().or(z.literal("")),
    monthlyAmount: moneyField.refine(
      (value) => value > 0,
      "Månadsbeloppet måste vara större än 0.",
    ),
  })
  .superRefine((value, ctx) => {
    if (value.endMonth && !isMonthKey(value.endMonth)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endMonth"],
        message: "Välj en giltig slutmånad.",
      });
    }

    if (value.endMonth && value.endMonth < value.startMonth) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endMonth"],
        message: "Slutmånaden kan inte vara före startmånaden.",
      });
    }
  });

export const deleteAnnualSavingRateSchema = reviewedAnnualItemSchema.extend({
  rateId: z.string().cuid(),
});

export const annualContributionSchema = annualItemIdSchema.extend({
  amount: moneyField.refine(
    (value) => value > 0,
    "Beloppet måste vara större än 0.",
  ),
});

export const undoAnnualContributionSchema = annualItemIdSchema.extend({
  entryId: z.string().cuid(),
});

export const settleAnnualBudgetItemSchema = reviewedAnnualItemSchema.extend({
  dueMonth: z.string().refine(isMonthKey, "Kontrollera årskostnadens månad."),
  monthId: z.string().cuid(),
  amount: moneyField.refine(
    (value) => value > 0,
    "Kostnaden måste vara större än 0.",
  ),
  payerType: z.nativeEnum(PayerType),
});

export const expenseSchema = z.object({
  monthId: z.string().cuid(),
  expenseId: z.string().cuid().optional().or(z.literal("")),
  updatedAt: z.string().datetime().optional(),
  name: z.string().trim().min(1, "Namn krävs.").max(120, "Namnet är för långt."),
  amount: moneyField,
  category: z.string().trim().min(1, "Kategori krävs.").max(50, "Kategorin är för lång."),
  expenseType: z.nativeEnum(ExpenseType),
  origin: z.nativeEnum(ExpenseOrigin).optional(),
  payerType: z.nativeEnum(PayerType),
  annualBudgetItemId: z.string().cuid().optional().or(z.literal("")),
}).refine((value) => !value.expenseId || value.updatedAt, "Öppna utgiften på nytt innan du sparar.");

export const annualSavingExpenseOverrideSchema = z.object({
  updatedAt: z.string().datetime(),
  monthId: z.string().cuid(),
  expenseId: z.string().cuid(),
  amount: moneyField.refine(
    (value) => value > 0,
    "Sparbeloppet måste vara större än 0.",
  ),
});

export const deleteExpenseSchema = z.object({
  updatedAt: z.string().datetime(),
  expenseId: z.string().cuid(),
  monthId: z.string().cuid(),
});

const reviewedExpenseSchema = z.object({
  name: z.string(),
  amount: z.number().int().nonnegative(),
  payerType: z.nativeEnum(PayerType),
});

// React actions send Date objects. The same snapshot over JSON uses ISO strings.
const paymentDate = z.union([z.date(), z.string().datetime().pipe(z.coerce.date())]);

export const toggleExpensePaidSchema = z.object({
  snapshot: z.object({
    amount: z.number().int().nonnegative().max(2_147_483_647),
    firstPersonSharePercent: z.number().int().min(0).max(100).nullable(),
    updatedAt: paymentDate,
    isPaid: z.boolean(),
    paidAt: paymentDate.nullable(),
    firstPersonPaidAt: paymentDate.nullable(),
    secondPersonPaidAt: paymentDate.nullable(),
  }).optional(),
  expectedPaidAt: z.string().datetime().nullable(),
  expenseId: z.string().cuid(),
  monthId: z.string().cuid(),
  nextPaidState: z.enum(["paid", "unpaid"]),
  expected: reviewedExpenseSchema,
  targetPayerType: z
    .enum([PayerType.FIRST_PERSON, PayerType.SECOND_PERSON])
    .optional(),
});

export type ToggleExpensePaidInput = z.infer<typeof toggleExpensePaidSchema>;

export const settleExpensesWithSwishSchema = z.object({
  monthId: z.string().cuid(),
  selections: z
    .array(
      z.object({
        expenseId: z.string().cuid(),
        expected: reviewedExpenseSchema,
        targetPayerType: z
          .enum([PayerType.FIRST_PERSON, PayerType.SECOND_PERSON])
          .optional(),
      }),
    )
    .min(1, "Välj minst en utgift eller persondel.")
    .superRefine((selections, ctx) => {
      const keys = selections.map(
        (selection) =>
          `${selection.expenseId}:${selection.targetPayerType ?? "FULL"}`,
      );

      if (new Set(keys).size !== keys.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Samma utgiftsdel kan bara väljas en gång.",
        });
      }
    }),
  swishId: z
    .string()
    .trim()
    .min(1, "Ange ett Swish ID.")
    .max(64, "Swish ID är för långt.")
    .transform((value) => value.toUpperCase()),
});

export const swishSearchSchema = z.object({
  swishId: z
    .string()
    .trim()
    .min(1, "Ange ett Swish ID.")
    .max(64, "Swish ID är för långt.")
    .transform((value) => value.toUpperCase()),
});

const importDate = z.string().refine((value) => Number.isFinite(Date.parse(value)));

// Optional extensions keep previously exported version 1 files readable.
const importExpenseDetails = z.object({
  backupKey: z.string().min(1).optional(),
  swishId: z.string().nullable().optional(),
  firstPersonSwishId: z.string().nullable().optional(),
  secondPersonSwishId: z.string().nullable().optional(),
  name: z.string(),
  category: z.string(),
  payerType: z.nativeEnum(PayerType),
  firstPersonSharePercent: z.number().int().min(0).max(100).nullable().optional(),
  dueDate: importDate.nullable(),
  note: z.string().nullable(),
  createdAt: importDate,
  updatedAt: importDate,
});

const importExpenseSchema = importExpenseDetails.extend({
  recurringSourceExpenseId: z.string().cuid().nullable().optional(),
  annualBudgetItemBackupKey: z.string().nullable().optional(),
  amount: z.number().int().nonnegative(),
  expenseType: z.nativeEnum(ExpenseType),
  origin: z.nativeEnum(ExpenseOrigin).optional(),
  planningType: z.nativeEnum(PlanningType),
  isPaid: z.boolean(),
  paidAt: importDate.nullable(),
  firstPersonPaidAt: importDate.nullable().optional(),
  secondPersonPaidAt: importDate.nullable().optional(),
});

const importLoanPaymentFields = {
  isPaid: z.boolean(),
  paidAt: importDate.nullable(),
  firstPersonPaidAt: importDate.nullable(),
  secondPersonPaidAt: importDate.nullable(),
  expense: importExpenseDetails.nullable().optional(),
};

const importSavingEntry = z.object({
  amount: z.number().int().positive(),
  entryType: z.enum(["CONTRIBUTION", "WITHDRAWAL"]),
  createdAt: importDate,
});

const importSnapshotSchema = z.object({
  slot: z.enum(["FIRST_PERSON", "SECOND_PERSON"]),
  incomeAmount: z.number().int().nonnegative(),
  carryOverAmount: z.number().int().nonnegative(),
  createdAt: importDate,
  updatedAt: importDate,
});

export const householdImportSchema = z.object({
  version: z.literal(1),
  householdName: z.string(),
  exportedAt: z.string(),
  members: z
    .array(
      z.object({
        slot: z.enum(["FIRST_PERSON", "SECOND_PERSON"]),
        name: z.string(),
        email: z.string().email(),
        role: z.string(),
        joinedAt: z.string(),
      }),
    )
    .max(2),
  spendingPace: z
    .object({
      settings: z
        .object({
          monthlyLimit: z.number().int().positive(),
          weeklyLimit: z.number().int().positive(),
        })
        .nullable(),
      entries: z.array(
        z.object({
          cycleStartKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          weekStartKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          amount: z.number().int().nonnegative(),
          createdAt: importDate.optional(),
        }),
      ),
    })
    .optional(),
  annualBudget: z
    .array(
      z.object({
        backupKey: z.string().optional(),
        name: z.string(),
        targetAmount: z.number().int().positive(),
        savingStartMonth: z.string().refine(isMonthKey).nullable().optional(),
        dueMonth: z.string().refine(isMonthKey),
        category: z.string().nullable(),
        recurrence: z.nativeEnum(AnnualBudgetRecurrence).optional(),
        savingMode: z.nativeEnum(AnnualSavingMode).optional(),
        firstPersonSharePercent: z.number().int().min(0).max(100).optional(),
        singleMonthOnly: z.boolean().optional(),
        isArchived: z.boolean(),
        savingRates: z
          .array(
            z.object({
              startMonth: z.string().refine(isMonthKey),
              endMonth: z.string().refine(isMonthKey).nullable().optional(),
              monthlyAmount: z.number().int().positive(),
            }),
          )
          .optional(),
        entries: z.array(importSavingEntry),
        linkedEntries: z.array(importSavingEntry.extend({
          sourceExpenseBackupKey: z.string().min(1),
        })).optional(),
      }),
    )
    .optional(),
  financingCases: z.array(z.object({
    backupKey: z.string(),
    cashExpenseBackupKey: z.string().nullable().optional(),
    name: z.string(),
    purchasePrice: z.number().int().positive(),
    downPayment: z.number().int().nonnegative(),
    annualInterestBps: z.number().int().min(0).max(10_000),
    termMonths: z.number().int().min(1).max(600),
    setupFee: z.number().int().nonnegative(),
    monthlyFee: z.number().int().nonnegative(),
    amortizationType: z.nativeEnum(LoanAmortizationType),
    startMonth: z.string().refine(isMonthKey),
    payerType: z.nativeEnum(PayerType),
    decision: z.nativeEnum(FinancingDecision),
    isArchived: z.boolean(),
  })).optional(),
  loans: z.array(z.object({
    backupKey: z.string(),
    financingCaseBackupKey: z.string().nullable(),
    name: z.string(),
    initialPrincipal: z.number().int().positive(),
    termMonths: z.number().int().min(1).max(600),
    setupFee: z.number().int().nonnegative(),
    monthlyFee: z.number().int().nonnegative(),
    amortizationType: z.nativeEnum(LoanAmortizationType),
    startMonth: z.string().refine(isMonthKey),
    payerType: z.nativeEnum(PayerType),
    status: z.nativeEnum(LoanStatus),
    ratePeriods: z.array(z.object({
      startMonth: z.string().refine(isMonthKey),
      annualInterestBps: z.number().int().min(0).max(10_000),
    })),
    installments: z.array(z.object({
      sequence: z.number().int().positive(),
      monthKey: z.string().refine(isMonthKey),
      openingPrincipal: z.number().int().nonnegative(),
      principalAmount: z.number().int().nonnegative(),
      interestAmount: z.number().int().nonnegative(),
      feeAmount: z.number().int().nonnegative(),
      totalAmount: z.number().int().nonnegative(),
      ...importLoanPaymentFields,
    })),
    extraPayments: z.array(z.object({
      monthKey: z.string().refine(isMonthKey),
      amount: z.number().int().positive(),
      ...importLoanPaymentFields,
    })),
  })).optional(),
  playground: z.array(z.object({
    // Older versions appended this suffix after validating the original name.
    name: z.string().min(1).refine((value) => value.replace(/(?: – kopia)+$/u, "").length <= 120),
    referenceMonthKey: z.string().refine(isMonthKey),
    sourceMonthKey: z.string().refine(isMonthKey).nullable(),
    note: z.string().nullable(),
    snapshots: z.array(z.object({
      slot: z.enum(["FIRST_PERSON", "SECOND_PERSON"]),
      incomeAmount: z.number().int().nonnegative(),
      carryOverAmount: z.number().int().nonnegative(),
    })).max(2),
    expenses: z.array(z.object({
      sourceExpenseBackupKey: z.string().nullable().optional(),
      name: z.string().min(1),
      amount: z.number().int().nonnegative(),
      category: z.string(),
      expenseType: z.nativeEnum(ExpenseType),
      sourceOrigin: z.nativeEnum(ExpenseOrigin),
      planningType: z.nativeEnum(PlanningType),
      payerType: z.nativeEnum(PayerType),
      firstPersonSharePercent: z.number().int().min(0).max(100).nullable().optional(),
      dueDate: importDate.nullable(),
      isSystemGenerated: z.boolean(),
    })),
  })).optional(),
  months: z.array(
    z.object({
      monthKey: z.string().refine(isMonthKey),
      note: z.string().nullable(),
      isLocked: z.boolean(),
      createdAt: importDate,
      updatedAt: importDate,
      annualSavingOverrideBackupKeys: z.array(z.string()).optional(),
      annualSavingOverrides: z.array(z.object({
        annualBudgetItemBackupKey: z.string().min(1),
        amount: z.number().int().nonnegative(),
      })).optional(),
      snapshots: z.array(importSnapshotSchema).max(2),
      expenses: z.array(importExpenseSchema),
    }),
  ),
});
