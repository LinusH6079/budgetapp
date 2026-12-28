import { afterEach, describe, expect, it, vi } from "vitest";

import { localDatabaseName } from "./local-database";
import { requireLocalTestDatabase } from "./test-database";

afterEach(() => vi.unstubAllEnvs());

describe("local PostgreSQL fixtures", () => {
  it.each([
    undefined, "", "not a URL", "sqlite:file", "http://localhost/budget_test",
    "postgres://remote.invalid/budget_test",
    "postgres://localhost.example.test/budget_test",
    "postgres://localhost@elsewhere.invalid/budget_test",
    "postgres://localhost/budget_test?host=remote.invalid",
    "postgresql://localhost/budget_test?options=other",
    "postgresql://127.0.0.1/budget_test/other",
  ])("rejects an unspecified, remote or ambiguous target %s", (url) => {
    expect(localDatabaseName(url)).toBeNull();
  });

  it("does not fall back to the application connection or accept a local non-test database", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost/normal");
    vi.stubEnv("BUDGETKOMPIS_TEST_DATABASE_URL", undefined);
    expect(requireLocalTestDatabase).toThrow(/BUDGETKOMPIS_TEST_DATABASE_URL/);
    vi.stubEnv("BUDGETKOMPIS_TEST_DATABASE_URL", "postgresql://localhost/other");
    expect(requireLocalTestDatabase).toThrow(/_test/);
    expect(process.env.DATABASE_URL).toBe("postgresql://localhost/normal");
  });

  it.each(["localhost", "127.0.0.1", "[::1]"])("allows an explicit loopback test target on %s", (host) => {
    const url = `postgresql://${host}:5454/budget_test?schema=public`;
    vi.stubEnv("DATABASE_URL", "unused");
    vi.stubEnv("BUDGETKOMPIS_TEST_DATABASE_URL", url);
    requireLocalTestDatabase();
    expect(process.env.DATABASE_URL).toBe(url);
  });
});
