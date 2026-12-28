import {
  ExpenseOrigin,
  ExpenseType,
  LoanStatus,
  PlanningType,
  Prisma,
} from "@prisma/client";

export async function syncLoanExpenses(input: {
  tx: Prisma.TransactionClient;
  householdId: string;
  actorUserId: string;
}) {
  const [loans, months] = await Promise.all([
    input.tx.loan.findMany({
      where: {
        householdId: input.householdId,
        status: LoanStatus.ACTIVE,
      },
      select: {
        name: true,
        payerType: true,
        installments: {
          select: {
            id: true,
            monthKey: true,
            totalAmount: true,
            expense: {
              select: {
                id: true,
                isPaid: true,
                firstPersonPaidAt: true,
                secondPersonPaidAt: true,
                budgetMonthId: true,
                name: true,
                amount: true,
                category: true,
                expenseType: true,
                origin: true,
                planningType: true,
                payerType: true,
                dueDate: true,
                note: true,
              },
            },
          },
        },
      },
    }),
    input.tx.budgetMonth.findMany({
      where: {
        householdId: input.householdId,
      },
      select: {
        id: true,
        monthKey: true,
        isLocked: true,
      },
    }),
  ]);
  const monthByKey = new Map(months.map((month) => [month.monthKey, month]));

  for (const loan of loans) {
    for (const installment of loan.installments) {
      const month = monthByKey.get(installment.monthKey);
      if (!month || month.isLocked) continue;

      const expectedInstallment = {
        id: installment.id,
        monthKey: installment.monthKey,
        totalAmount: installment.totalAmount,
      };
      const data = {
        budgetMonthId: month.id,
        name: `Lån: ${loan.name}`,
        amount: installment.totalAmount,
        category: "Lån",
        expenseType: ExpenseType.ONE_TIME,
        origin: ExpenseOrigin.LOAN_PAYMENT,
        planningType: PlanningType.PLANNED,
        payerType: loan.payerType,
        dueDate: null,
        note: null,
        updatedByUserId: input.actorUserId,
      } as const;

      const current = installment.expense;
      if (current) {
        if (current.isPaid || current.firstPersonPaidAt || current.secondPersonPaidAt) continue;

        // Opening the loan list must not change who last edited the expense.
        if (
          current.budgetMonthId === data.budgetMonthId &&
          current.name === data.name &&
          current.amount === data.amount &&
          current.category === data.category &&
          current.expenseType === data.expenseType &&
          current.origin === data.origin &&
          current.planningType === data.planningType &&
          current.payerType === data.payerType &&
          current.dueDate === data.dueDate &&
          current.note === data.note
        ) continue;

        await input.tx.expense.updateMany({
          where: {
            id: current.id,
            isPaid: false,
            firstPersonPaidAt: null,
            secondPersonPaidAt: null,
            budgetMonth: { householdId: input.householdId, isLocked: false },
            loanInstallment: expectedInstallment,
          },
          data,
        });
        continue;
      }

      const expense = await input.tx.expense.create({ data, select: { id: true } });
      // Another reader may have repaired the link, or a household member
      // may have moved the payment. Do not leave a stale or duplicate row.
      const linked = await input.tx.loanInstallment.updateMany({
        where: { ...expectedInstallment, expenseId: null },
        data: { expenseId: expense.id },
      });
      if (linked.count === 0) {
        await input.tx.expense.delete({ where: { id: expense.id } });
      }
    }
  }
}
