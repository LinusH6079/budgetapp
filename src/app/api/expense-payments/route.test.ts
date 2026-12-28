import { beforeEach, describe, expect, it, vi } from "vitest";

const { user, save } = vi.hoisted(() => ({ user: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/session", () => ({ getCurrentUser: user }));
vi.mock("@/server/services/expenses", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/services/expenses")>(),
  updateUnlinkedPayment: save,
}));

import { POST } from "./route";

const url = "https://budget.example.test/api/expense-payments";
const snapshot = {
  updatedAt: "2026-02-01T10:00:00.000Z",
  amount: 10235,
  firstPersonSharePercent: 70,
  isPaid: false,
  paidAt: null,
  firstPersonPaidAt: null,
  secondPersonPaidAt: "2026-02-02T10:00:00.000Z",
};
const input = {
  expenseId: "cm12345678901234567890123", monthId: "cm12345678901234567890124",
  expected: { name: "El", payerType: "SHARED", amount: 7164 },
  nextPaidState: "paid", targetPayerType: "FIRST_PERSON", expectedPaidAt: null, snapshot,
};

function post(body: unknown = input, headers: Record<string, string> = {}) {
  return POST(new Request(url, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      "x-budgetkompis": "payment",
      "host": new URL(url).host,
      "origin": new URL(url).origin,
      "sec-fetch-site": "same-origin",
      ...headers,
    },
  }));
}

beforeEach(() => {
  user.mockReset().mockResolvedValue({ id: "session-member" });
  save.mockReset();
});

describe("independent expense payment requests", () => {
  it.each([
    ["origin", "https://external.example.test", 403],
    ["origin", "null", 403],
    ["host", "another.example.test", 403],
    ["sec-fetch-site", "cross-site", 403],
    ["x-budgetkompis", "", 403],
    ["content-type", "text/plain", 415],
    ["content-length", "16385", 413],
  ] as const)("rejects an invalid %s before accessing a session or budget", async (header, value, status) => {
    const response = await post(input, { [header]: value });
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(user).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("requires an active session and a complete reviewed snapshot", async () => {
    user.mockResolvedValueOnce(null);
    expect((await post()).status).toBe(401);
    expect((await post({ ...input, snapshot: undefined })).status).toBe(400);
    expect((await post({ ...input, snapshot: { ...snapshot, updatedAt: "today" } })).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it("counts actual bytes without trusting a missing or inaccurate content length", async () => {
    const oversized = { ...input, extra: "ö".repeat(8192) };
    expect((await post(oversized)).status).toBe(413);
    expect((await post(oversized, { "content-length": "500" })).status).toBe(413);
    expect(save).not.toHaveBeenCalled();
  });

  it("binds the actor to the session, parses both versions and returns only a private receipt", async () => {
    const now = new Date();
    save.mockResolvedValueOnce({
      ...snapshot, isPaid: true, paidAt: now, updatedAt: now, firstPersonPaidAt: now,
      secondPersonPaidAt: new Date(snapshot.secondPersonPaidAt), swishId: null, note: "hidden",
    });
    const response = await post({ ...input, actorUserId: "untrusted" });
    expect(save).toHaveBeenCalledWith({
      ...input, actorUserId: "session-member",
      snapshot: {
        ...snapshot, updatedAt: new Date(snapshot.updatedAt), secondPersonPaidAt: new Date(snapshot.secondPersonPaidAt),
      },
    });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({
      ok: true, changed: true, isPaid: true, paidAt: now.toISOString(), updatedAt: now.toISOString(),
      firstPersonPaidAt: now.toISOString(), secondPersonPaidAt: snapshot.secondPersonPaidAt, swishId: null,
    });
  });

  it("distinguishes no match from a write error without exposing server details", async () => {
    save.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("hidden internal details"));
    const miss = await post();
    expect(miss.status).toBe(204);
    expect(await miss.text()).toBe("");
    const failure = await post();
    expect(failure.ok).toBe(false);
    expect(await failure.text()).not.toContain("hidden");
    expect(save).toHaveBeenCalledTimes(2);
  });
});
