const SEK_FORMATTER = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const EXACT_SEK_FORMATTER = new Intl.NumberFormat("sv-SE", {
  style: "currency",
  currency: "SEK",
});

// Totals, individual shares and editable values must agree to the last öre.
export function formatCurrency(amountInCents: number) {
  return amountInCents % 100 === 0
    ? SEK_FORMATTER.format(amountInCents / 100)
    : EXACT_SEK_FORMATTER.format(amountInCents / 100);
}

function decimalValue(value: string) {
  const normalized = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!normalized) return 0;
  // Number() alone interprets identifiers such as 0x10 and 1e4 as money.
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return NaN;
  return Number(normalized);
}

export function parseCurrencyInput(value: unknown) {
  const amount = typeof value === "string" ? decimalValue(value) : value;
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    throw new Error("Ange beloppet i kronor, till exempel 1 234,50.");
  }
  if (amount < 0) throw new Error("Belopp kan inte vara negativt.");
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || cents > 2_147_483_647) {
    throw new Error("Beloppet är för stort. Ange högst 21 474 836,47 kr.");
  }
  return cents;
}

export function parseInterestRate(value: string | number) {
  const percentage = typeof value === "string" ? decimalValue(value) : value;
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    throw new Error("Ange en ränta mellan 0 och 100 procent.");
  }
  return Math.round(percentage * 100);
}

export function formatEditableAmount(amountInCents: number) {
  return (amountInCents / 100).toFixed(amountInCents % 100 === 0 ? 0 : 2).replace(".", ",");
}
