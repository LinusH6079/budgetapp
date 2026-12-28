import { describe, expect, it } from "vitest";

import { messagePath, safeAppPath } from "@/lib/app-path";
import { formatCurrency } from "@/lib/money";

describe("action navigation", () => {
  it("keeps local paths, including tab and filter state", () => {
    const path = "/app/months/2027-01?tab=expenses&category=Mat";
    expect(safeAppPath(path)).toBe(path);
    expect(safeAppPath("/app")).toBe("/app");
  });

  it.each(["", "//example.com", "/\\example.com", "https://example.com/app", "/app/../login", "/application", "/api/export"])(
    "rejects a return path outside the signed-in application (%s)",
    (value) => expect(safeAppPath(value, "/app/months")).toBe("/app/months"),
  );

  it("replaces old errors without losing valid query parameters", () => {
    expect(messagePath("/app/months?page=2&error=old&notice=old", "notice", "Låst")).toBe(
      "/app/months?page=2&notice=L%C3%A5st",
    );
    expect(messagePath("/register?invite=ABC123", "error", "Fel")).toBe(
      "/register?invite=ABC123&error=Fel",
    );
  });
});

describe("exact amounts", () => {
  it("shows significant öre in settlements without adding zeros to whole kronor", () => {
    expect(formatCurrency(12345)).toMatch(/^123,45\skr$/);
    expect(formatCurrency(12300)).toMatch(/^123\skr$/);
    expect(formatCurrency(1)).toMatch(/^0,01\skr$/);
  });
});
