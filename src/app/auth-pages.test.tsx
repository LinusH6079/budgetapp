import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import LoginPage, { generateMetadata } from "@/app/login/page";
import RegisterPage from "@/app/register/page";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/server/actions/auth-actions", () => ({ loginAction: vi.fn(), registerAction: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue(null);
  mocks.redirect.mockImplementation(() => { throw new Error("redirect"); });
});

const invitation = { invite: " abc123de " };

describe.each([
  { route: "/register", page: RegisterPage },
  { route: "/login", page: LoginPage },
])("inbjudan på $route", ({ page, route }) => {
  it("låter en inloggad användare bekräfta koden i Hushåll", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "alex" } });
    await expect(page({ searchParams: Promise.resolve(invitation) })).rejects.toThrow("redirect");
    expect(mocks.redirect).toHaveBeenCalledWith("/app/household?invite=ABC123DE");
  });

  it("behåller koden i formuläret för en utloggad användare", async () => {
    const html = renderToStaticMarkup(await page({ searchParams: Promise.resolve(invitation) }));
    expect(html).toContain(route === "/login" ? 'value="/app/household?invite=ABC123DE"' : 'value="ABC123DE"');
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("ignorerar dubbla eller för långa koder", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "alex" } });
    for (const invite of [["ABC123DE", "12345678"], "A".repeat(33)]) {
      await page({ searchParams: Promise.resolve({ invite }) });
    }
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

it("tillåter bara indexering av inloggningssidan utan sökparametrar", async () => {
  const clean = await generateMetadata({ searchParams: Promise.resolve({}) });
  expect(clean.robots).toEqual({ index: true, follow: true });
  for (const params of [invitation, { error: "Fel" }, { callbackUrl: "/app" }, { invite: "" }]) {
    const metadata = await generateMetadata({ searchParams: Promise.resolve(params) });
    expect(metadata.robots).toEqual({ index: false, follow: false });
  }
});
