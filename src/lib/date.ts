import { getStockholmCalendarDate } from "@/lib/pay-cycle";

const monthLabels = {
  long: new Intl.DateTimeFormat("sv-SE", { month: "long", year: "numeric", timeZone: "UTC" }),
  short: new Intl.DateTimeFormat("sv-SE", { month: "short", year: "numeric", timeZone: "UTC" }),
};

export function isMonthKey(value: string) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

export function compareMonthKeys(a: string, b: string) {
  return a.localeCompare(b);
}

export function getCurrentMonthKey(now = new Date()) {
  const { year, month } = getStockholmCalendarDate(now);
  return `${year}-${String(month).padStart(2, "0")}`;
}

export function getNextMonthKey(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  const next = new Date(year, month, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
}

export function getPreviousMonthKey(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);
  const previous = new Date(year, month - 2, 1);
  return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}`;
}

export function formatMonthLabel(monthKey: string, style: "short" | "long" = "long") {
  const [year, month] = monthKey.split("-").map(Number);
  return monthLabels[style].format(Date.UTC(year, month - 1, 1));
}

export function toDateInputValue(date: Date | null | undefined) {
  if (!date) {
    return "";
  }

  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(
    date.getUTCDate(),
  ).padStart(2, "0")}`;
}

export function parseDateInput(value: string | undefined) {
  if (!value) {
    return null;
  }

  const [year, month, day] = value.split("-").map(Number);

  if (!year || !month || !day) {
    return null;
  }

  return new Date(Date.UTC(year, month - 1, day, 12));
}
