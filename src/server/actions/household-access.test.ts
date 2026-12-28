import { AuthError } from "next-auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { signIn } from "@/lib/auth";
import { AccessError } from "@/server/services/access";
import { registerUser } from "@/server/services/households";
import { importHouseholdDataForUser } from "@/server/services/import-export";

import { loginAction, registerAction } from "./auth-actions";
import { importHouseholdAction } from "./household-actions";
import { redirectWithMessage, revalidateBudgetPaths } from "./shared";

vi.mock("next-auth", () => ({ AuthError: class extends Error {} }));
vi.mock("bcryptjs", () => ({ default: { hash: async () => "test-hash" } }));
vi.mock("@/lib/auth", () => ({ signIn: vi.fn() }));
vi.mock("@/lib/session", () => ({ requireUser: async () => ({ id: "alex" }) }));
vi.mock("@/server/services/households", () => ({ registerUser: vi.fn() }));
vi.mock("@/server/services/import-export", () => ({ importHouseholdDataForUser: vi.fn() }));
vi.mock("./shared", () => ({
  redirectWithMessage: vi.fn(() => {
    throw new Error("redirect");
  }),
  revalidateBudgetPaths: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("inloggning och registrering", () => {
  const account = { name: "Alex", email: "alex@example.test", password: "example-password" };

  it("återgår till appen om inloggningsformulärets returadress är extern", async () => {
    await loginAction({}, form({ ...account, returnTo: "https://example.org" }));
    expect(signIn).toHaveBeenCalledWith("credentials", expect.objectContaining({ redirectTo: "/app" }));
  });

  it("behåller bara den normaliserade inbjudan vid valideringsfel", async () => {
    const data = form({ ...account, name: "", inviteCode: " abcd1234 " });
    await expect(registerAction({}, data)).resolves.toStrictEqual({
      inviteCode: "ABCD1234", error: expect.any(String),
    });
    expect(redirectWithMessage).not.toHaveBeenCalled();
    expect(registerUser).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("loggar inte in om anslutningen till hushållet misslyckas", async () => {
    vi.mocked(registerUser).mockRejectedValueOnce(new AccessError("Inbjudningskoden har gått ut."));
    const data = form({ ...account, inviteCode: "ABCD1234" });
    await expect(registerAction({}, data)).resolves.toStrictEqual({
      inviteCode: "ABCD1234", error: "Inbjudningskoden har gått ut.",
    });
    expect(registerUser).toHaveBeenCalledWith({
      name: account.name,
      email: account.email,
      inviteCode: "ABCD1234",
      passwordHash: "test-hash",
    });
    expect(redirectWithMessage).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("går till inloggningen om den automatiska inloggningen misslyckas efter registrering", async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new AuthError());
    await expect(registerAction({}, form(account))).rejects.toThrow("redirect");
    expect(redirectWithMessage).toHaveBeenCalledWith("/login", "error", expect.stringContaining("skapats"));
  });
});

describe("import av hushållsdata", () => {
  it("avvisar en import utan uttrycklig bekräftelse på servern", async () => {
    await expect(importHouseholdAction(form({ expectedHouseholdId: "home", jsonText: "{}" }))).rejects.toThrow("redirect");
    expect(importHouseholdDataForUser).not.toHaveBeenCalled();
    expect(revalidateBudgetPaths).not.toHaveBeenCalled();
    expect(redirectWithMessage).toHaveBeenCalledWith("/app/household", "error", expect.stringContaining("Bekräfta"));
  });

  it("kräver att bekräftelsen avser ett hushåll", async () => {
    await expect(importHouseholdAction(form({ confirmImport: "yes", jsonText: "{}" }))).rejects.toThrow("redirect");
    expect(importHouseholdDataForUser).not.toHaveBeenCalled();
    expect(revalidateBudgetPaths).not.toHaveBeenCalled();
    expect(redirectWithMessage).toHaveBeenCalledWith("/app/household", "error", expect.stringContaining("hushållet"));
  });

  it("läser en bekräftad fil och uppdaterar vyerna efter lyckad import", async () => {
    const data = form({ confirmImport: "yes", expectedHouseholdId: "home" });
    data.set("jsonFile", new File(["{}"], "backup.json"));
    await expect(importHouseholdAction(data)).rejects.toThrow("redirect");
    expect(importHouseholdDataForUser).toHaveBeenCalledWith("alex", "home", "{}");
    expect(revalidateBudgetPaths).toHaveBeenCalledWith("/app/household");
    expect(redirectWithMessage).toHaveBeenCalledWith("/app/household", "notice", "Importen är klar.");
  });

  it("skickar aldrig fel med privat innehåll tillbaka i returadressen", async () => {
    vi.mocked(importHouseholdDataForUser).mockRejectedValueOnce(new SyntaxError("privat innehåll"));
    const data = form({ confirmImport: "yes", expectedHouseholdId: "home", jsonText: "privat innehåll" });
    await expect(importHouseholdAction(data)).rejects.toThrow("redirect");
    expect(redirectWithMessage).toHaveBeenCalledWith(
      "/app/household", "error", expect.not.stringContaining("privat innehåll"),
    );
    expect(revalidateBudgetPaths).not.toHaveBeenCalled();
  });
});

describe("importens indata", () => {
  it("stoppar motstridiga säkerhetskopior innan något ersätts", async () => {
    const data = form({ jsonText: "{}", confirmImport: "yes", expectedHouseholdId: "home" });
    data.set("jsonFile", new File(["[]"], "test.json"));
    await expect(importHouseholdAction(data)).rejects.toThrow("redirect");
    expect(importHouseholdDataForUser).not.toHaveBeenCalled();
    expect(redirectWithMessage).toHaveBeenCalledWith(
      "/app/household", "error", expect.stringContaining("antingen"),
    );
  });
});

it("behåller en inbjudan vid fel lösenord utan att använda externa adresser", async () => {
  vi.mocked(signIn).mockRejectedValueOnce(new AuthError());
  await expect(loginAction({}, form({
    email: "alex@example.test", password: "example-password",
    returnTo: "/app/household?invite=ABC98765",
  }))).resolves.toStrictEqual({ inviteCode: "ABC98765", error: "Fel e-postadress eller lösenord." });
  expect(redirectWithMessage).not.toHaveBeenCalled();
});
