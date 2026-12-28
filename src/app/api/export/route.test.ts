import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccessError } from "@/server/services/access";

import { GET } from "./route";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), backup: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/server/services/import-export", () => ({ exportHouseholdDataForUser: mocks.backup }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ user: { id: "fixture-user" } });
});

describe("privat JSON-export", () => {
  it("läser aldrig ett hushåll utan inloggning", async () => {
    mocks.auth.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.backup).not.toHaveBeenCalled();
  });

  it("levererar bara den inloggades data med säkert filnamn och utan mellanlagring", async () => {
    const data = { version: 1, householdName: 'Åsa & Örjan"\r\n', months: [] };
    mocks.backup.mockResolvedValue(data);
    const response = await GET();
    expect(mocks.backup).toHaveBeenCalledWith("fixture-user");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="asa-orjan-backup.json"');
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.json()).toEqual(data);
  });

  it.each([
    [new AccessError("Hushåll saknas"), 404],
    [new Error("private database message"), 500],
  ] as const)("lämnar inget känsligt fel i en nedladdningsbar fil (%s)", async (error, status) => {
    mocks.backup.mockRejectedValue(error);
    const response = await GET();
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(await response.text()).not.toContain("private database message");
  });
});
