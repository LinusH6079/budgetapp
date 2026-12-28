/**
 * Run after a production build with BUDGETKOMPIS_TEST_DATABASE_URL set.
 * Always start a separate local server. Never accept a deployed base URL.
 * Set BUDGETKOMPIS_TEST_CHROME if Chrome is outside its standard location.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright-core";

import { requireLocalTestDatabase } from "./test-database";
import { formatMonthLabel, getNextMonthKey, getPreviousMonthKey } from "../src/lib/date";
import { getBudgetMonthKeyForPayCycle } from "../src/lib/pay-cycle";

const host = "127.0.0.1";
const monthKey = getBudgetMonthKeyForPayCycle(new Date());
const monthPath = "/app/months/" + monthKey;
const paymentPath = "/api/expense-payments";
const key = randomUUID();
const password = "Test-" + key;

async function startTestServer() {
  const temp = createServer();
  temp.listen(0, host);
  await once(temp, "listening");
  const address = temp.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://" + host + ":" + address.port;
  await new Promise<void>((resolve) => temp.close(() => resolve()));
  const proc = spawn(process.execPath, [
    join(process.cwd(), "node_modules/next/dist/bin/next"), "start", "-H", host, "-p", String(address.port),
  ], {
    windowsHide: true,
    env: {
      ...process.env, NODE_ENV: "production", APP_URL: origin, AUTH_URL: origin,
      NEXTAUTH_URL: origin, AUTH_TRUST_HOST: "true", AUTH_SECRET: randomUUID(), NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = once(proc, "exit");
  const stop = async () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill();
    await closed;
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Local Next.js startup timed out.")), 30_000);
      const ready = () => { clearTimeout(timer); resolve(); };
      proc.stdout.on("data", (chunk: Buffer) => { if (chunk.toString().includes("Ready in")) ready(); });
      proc.once("error", reject);
      proc.once("exit", () => { clearTimeout(timer); reject(new Error("Run npm run build first.")); });
    });
    return { origin, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

function button(root: Page | Locator, name: string | RegExp) {
  return root.getByRole("button", { name, exact: typeof name === "string" });
}

function tab(page: Page, name: string) {
  return page.getByRole("tab", { name, exact: true });
}

async function submitted(page: Page, control: Locator, message: string) {
  const previous = new URL(page.url()).searchParams.get("flash");
  await control.click();
  await page.waitForURL((url) => url.searchParams.has("flash") && url.searchParams.get("flash") !== previous);
  await page.getByText(message, { exact: true }).waitFor();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
}

async function fillAccount(page: Page, name: string, email: string) {
  await page.getByLabel("Namn", { exact: true }).fill(name);
  await page.getByLabel("E-post", { exact: true }).fill(email);
  await page.getByLabel("Lösenord", { exact: true }).fill(password);
}

async function checkViewport(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, "Horizontal overflow on " + new URL(page.url()).pathname);
}

async function exerciseImmediatePayment(page: Page, mobile: boolean) {
  const endpoint = (url: URL) => url.origin === new URL(page.url()).origin && url.pathname === paymentPath;
  const row = page.getByRole("article").filter({ hasText: "Vatten" });
  const edit = button(row, "Redigera utgift · Vatten");
  const mark = button(row, /Markera som betald · Vatten · Sam/);
  const undo = button(row, /Markera som obetald · Vatten · Sam/);
  const index = page.getByRole("link", { name: "Alla månader", exact: true });
  const current = page.locator(`main a[href="${monthPath}"]`).first();
  // Open the prefetched active month, which may be cached again on return.
  await index.click();
  await current.click();
  await tab(page, "Utgifter").click();
  const dialog = page.getByRole("dialog");
  const version = async () => {
    await edit.click();
    const updatedAt = await dialog.locator("input[name=updatedAt]").inputValue();
    await button(dialog, "Stäng").click();
    return updatedAt;
  };
  const original = await version();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "POST" && route.request().postDataJSON().expected.name === "Vatten") await gate;
    await route.continue();
  });
  const response = page.waitForResponse((result) =>
    result.request().method() === "POST" && endpoint(new URL(result.url())) &&
      result.request().postDataJSON().expected.name === "Vatten",
  );
  try {
    if (mobile) await mark.tap();
    else await mark.click();
    await undo.waitFor();
    assert.equal(await undo.getAttribute("aria-pressed"), "true");
    assert.equal(await row.getAttribute("aria-busy"), "true");
    assert.equal(await row.locator(".spinner").count(), 0);
    assert.ok(await edit.isVisible() && await edit.isDisabled());
    await tab(page, "Översikt").click();
    // Both the household and Sam must show the exact 73.90 reduction
    // while no payment request has yet reached the server.
    const summary = page.getByRole("tabpanel");
    await summary.getByText("274,91 kr", { exact: true }).waitFor();
    assert.equal(await summary.getByText("26 747,83 kr", { exact: true }).count(), 2);
    await tab(page, "Utgifter").click();
    await page.getByRole("status").filter({ hasText: "Sparar…" }).waitFor();
    await checkViewport(page);
    // A held request must never serialize a separate ordinary row.
    const other = page.getByRole("article").filter({ hasText: "Elräkning" });
    for (const action of ["betald", "obetald"]) {
      const control = button(other, new RegExp("Markera som " + action + " · Elräkning · Sam"));
      if (mobile) await control.tap();
      else await control.click();
      await button(other, new RegExp("Markera som " + (action === "betald" ? "obetald" : "betald") + " · Elräkning · Sam")).waitFor();
      await other.and(page.locator('[aria-busy="false"]')).waitFor();
      assert.equal(await row.getAttribute("aria-busy"), "true");
    }
    // Reopen the same month while the original request is still in flight.
    // The newly mounted row must subscribe to the pending save, too.
    await index.click();
    await current.click();
    await tab(page, "Utgifter").click();
    await undo.waitFor();
    assert.equal(await row.getAttribute("aria-busy"), "true");
    assert.ok(await edit.isDisabled());
  } finally {
    release();
  }
  const receipt = await response;
  await page.unroute(endpoint);
  assert.ok(receipt.ok());
  assert.ok((await receipt.body()).length < 4096, "An ordinary save must not resend the whole month");
  await row.and(page.locator('[aria-busy="false"]')).waitFor();
  assert.notEqual(await version(), original, "Editing must use the version from the save");
  await index.click();
  await current.click();
  await tab(page, "Utgifter").click();
  await undo.waitFor();
  await undo.click();
  await mark.waitFor();
  await row.and(page.locator('[aria-busy="false"]')).waitFor();
  await tab(page, "Översikt").click();
  await page.getByRole("tabpanel").getByText("348,81 kr", { exact: true }).first().waitFor();
  await tab(page, "Utgifter").click();
  await index.click();
  await current.waitFor();
  await page.goBack();
  await mark.waitFor();
}

async function exerciseLateServerAction(page: Page) {
  const endpoint = (url: URL) => url.pathname === paymentPath;
  const month = (url: URL) => url.pathname === monthPath;
  const mark = button(page, /Markera som betald · Vatten · Sam/);
  const undo = button(page, /Markera som obetald · Vatten · Sam/);
  const notice = page.getByRole("alert").filter({ hasText: /Vatten.*Inget svar ännu/ });
  const saving = page.getByRole("status").filter({ hasText: "Sparar…" });
  let release!: () => void;
  let actions = 0;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  // Simulate a guarded miss. Hold the full server action until the warning
  // appears, then deliver the real receipt. A timeout must not replay it.
  await page.route(endpoint, (route) => route.fulfill({ status: 204 }));
  await page.route(month, async (route) => {
    if (route.request().method() === "POST") {
      actions++;
      await gate;
    }
    await route.continue();
  });
  try {
    await mark.tap();
    await undo.waitFor();
    await saving.waitFor();
    await notice.waitFor({ timeout: 24_000 });
    await saving.waitFor({ state: "hidden" });
    assert.ok(await undo.isDisabled());
    assert.ok(await button(page, /Markera som betald · Elräkning · Sam/).isEnabled());
    const check = notice.getByRole("link", { name: "Kontrollera i ny flik" });
    assert.equal(await check.getAttribute("href"), monthPath + "?tab=expenses");
    await checkViewport(page);
  } finally {
    release();
  }
  await notice.waitFor({ state: "hidden" });
  await undo.and(page.locator(":enabled")).waitFor();
  assert.equal(actions, 1);
  await page.unroute(endpoint);
  await page.unroute(month);
  await undo.tap();
  await mark.waitFor();
  await page.locator('article[aria-busy="true"]').waitFor({ state: "hidden" });
}

async function exerciseConnectionLoss(page: Page) {
  const endpoint = (url: URL) => url.origin === new URL(page.url()).origin && url.pathname === paymentPath;
  const mark = button(page, /Markera som betald · Vatten · Sam/);
  const undo = button(page, /Markera som obetald · Vatten · Sam/);
  const settled = () => page.locator('article[aria-busy="true"]').waitFor({ state: "hidden" });
  let attempts = 0;
  // Fail before delivery, including both retries. The failed change and its
  // error must remain visible after the optimistic UI has been rolled back.
  await page.route(endpoint, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    attempts++;
    await route.abort("connectionfailed");
  });
  await mark.click();
  const alert = page.getByRole("alert").filter({ hasText: /Vatten.*Anslutningen bröts/ });
  await tab(page, "Översikt").click();
  await alert.waitFor();
  await page.getByRole("tabpanel").getByText("348,81 kr", { exact: true }).first().waitFor();
  await tab(page, "Utgifter").click();
  await alert.waitFor();
  await settled();
  await mark.waitFor();
  assert.equal(attempts, 3);
  await page.unroute(endpoint);
  await button(alert, "Stäng felmeddelande").click();

  // An interrupted gateway can return JSON without a payment receipt.
  // Never leave the save in flight or accept the optimistic mark as final.
  await page.route(endpoint, (route) => route.fulfill({ json: null, status: 200 }));
  await mark.click();
  const unexpected = page.getByRole("alert").filter({ hasText: /Vatten.*kontrollera betalstatusen/ });
  await unexpected.waitFor();
  await settled();
  await mark.waitFor();
  await page.getByRole("status").filter({ hasText: "Sparar…" }).waitFor({ state: "hidden" });
  await page.unroute(endpoint);
  await button(unexpected, "Stäng felmeddelande").click();

  // Now let the server commit but interrupt its response. A replay must
  // converge on the first write without changing its payment timestamp.
  async function savedAt() {
    const response = await page.request.get("/api/export");
    assert.equal(response.status(), 200);
    const backup = await response.json();
    return backup.months[0].expenses.find((row: { name: string }) => row.name === "Vatten")?.firstPersonPaidAt;
  }
  assert.equal(await savedAt(), null);
  attempts = 0;
  let initialTimestamp: string | null = null;
  await page.route(endpoint, async (route) => {
    if (route.request().method() !== "POST" || ++attempts > 1) return route.fallback();
    const first = await route.fetch();
    assert.ok(first.ok());
    initialTimestamp = await savedAt();
    await route.abort("connectionreset");
  });
  await mark.click();
  await undo.waitFor();
  await settled();
  assert.equal(attempts, 2);
  await page.unroute(endpoint);
  assert.ok(initialTimestamp);
  assert.equal(await savedAt(), initialTimestamp);
  assert.equal(await alert.count(), 0);
  await undo.click();
  await settled();
  assert.equal(await savedAt(), null);
}

async function exerciseQueuedUndos(page: Page, partner: Page) {
  const endpoint = (url: URL) => url.origin === new URL(page.url()).origin && url.pathname === paymentPath;
  const settled = (owner: Page) => owner.locator('article[aria-busy="true"]').waitFor({ state: "hidden" });
  const paySam = button(page, /Markera som betald · Vatten · Sam/);
  const undoSam = button(page, /Markera som obetald · Vatten · Sam/);
  const undoKim = button(page, /Markera som obetald · Vatten · Kim/);
  const review = page.getByRole("alert").filter({ hasText: /Vatten.*Betalningen har ändrats/ });
  async function paidAt() {
    const response = await page.request.get("/api/export");
    assert.equal(response.status(), 200);
    const backup = await response.json();
    return backup.months[0].expenses.find((row: { name: string }) => row.name === "Vatten")?.secondPersonPaidAt;
  }
  async function markKim() {
    await button(partner, /Markera som betald · Vatten · Kim/).click();
    await settled(partner);
  }
  async function queueUndo(first: Locator) {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    await page.route(endpoint, async (route) => {
      if (route.request().method() === "POST") await hold;
      await route.continue();
    });
    try {
      await first.click();
      await page.locator('article[aria-busy="true"]').waitFor();
      await undoKim.click();
    } finally {
      release();
    }
    await settled(page);
    await page.unroute(endpoint);
  }

  // Sam reviewed Kim's old payment. Replacing it in a second session must
  // invalidate an undo even if an earlier click updates Sam's own share.
  await partner.reload();
  await markKim();
  await page.reload();
  await undoKim.waitFor();
  const old = await paidAt();
  assert.ok(old);
  await button(partner, /Markera som obetald · Vatten · Kim/).click();
  await settled(partner);
  await markKim();
  const replacement = await paidAt();
  assert.ok(replacement && replacement !== old);
  await queueUndo(paySam);
  assert.equal(await paidAt(), replacement, "Queued undo must preserve a replacement on the other share");
  await review.waitFor();
  await undoSam.click();
  await settled(page);
  await undoKim.click();
  await settled(page);
  assert.equal(await paidAt(), null);

  // A stale double tap must not adopt a partner's payment as its own.
  await partner.reload();
  await markKim();
  const concurrent = await paidAt();
  assert.ok(concurrent);
  await queueUndo(button(page, /Markera som betald · Vatten · Kim/));
  assert.equal(await paidAt(), concurrent, "A no-op payment must not authorize its queued inverse");
  await review.waitFor();
  await undoKim.click();
  await settled(page);
  assert.equal(await paidAt(), null);
}

async function exerciseSharedEdits(page: Page, partner: Page) {
  const otherDialog = partner.getByRole("dialog");
  const edit = button(partner, "Redigera utgift · Vatten");
  const pay = button(page, /Markera som betald · Vatten · Sam/);
  const undo = button(page, /Markera som obetald · Vatten · Sam/);
  const waitForSaves = () => page.locator('article[aria-busy="true"]').waitFor({ state: "hidden" });
  const changeWaterBill = async (value: string) => {
    await edit.click();
    await otherDialog.getByLabel("Belopp", { exact: true }).fill(value);
    await submitted(partner, button(otherDialog, "Spara"), "Utgiften sparades.");
  };
  await partner.goto(monthPath + "?tab=expenses");
  await button(page, "Filtrera utgifter").click();
  const filter = page.getByRole("dialog");
  await filter.getByLabel("Typ").selectOption("ONE_TIME");
  await filter.getByText("0 av 2 poster matchar.").waitFor();
  await button(filter, "Visa resultat").click();
  await page.getByText(/Inga utgifter matchar/).waitFor();
  await button(page, "Rensa alla filter").click();
  await button(page, "Välj flera").click();
  await button(page, /Lägg till i Swish-markering · Vatten · Sam/).click();
  await page.getByLabel("Swish-ID", { exact: true }).fill("TEST-OLD");
  await changeWaterBill("221,01");
  await button(page, "Markera valda som klara").click();
  await page.getByText("Utgiften har ändrats. Kontrollera beloppet och välj på nytt.").waitFor();
  await page.getByText("Ändrad eller inte längre tillgänglig").waitFor();
  assert.ok(await button(page, "Markera valda som klara").isDisabled());
  await button(page, "Avsluta").click();
  assert.ok(!(await (await partner.request.get("/api/export")).text()).includes("TEST-OLD"));

  await changeWaterBill("147,80");
  await pay.click();
  await page.getByRole("alert").filter({ hasText: /Vatten.*ändrats/ }).waitFor();
  await waitForSaves();
  await edit.click();
  await otherDialog.getByLabel("Belopp", { exact: true }).fill("401,99");
  await pay.click();
  await waitForSaves();
  await undo.waitFor();
  await submitted(partner, button(otherDialog, "Spara"), "Utgiften har ändrats. Öppna den igen och kontrollera uppgifterna.");
  await partner.reload();
  await edit.click();
  assert.equal(await otherDialog.getByLabel("Belopp", { exact: true }).inputValue(), "147,80");
  assert.ok(!(await otherDialog.getByLabel("Belopp", { exact: true }).isEditable()));
  await button(otherDialog, "Stäng").click();
  await undo.click();
  await waitForSaves();
  await pay.waitFor();

  // Two quick taps have a net effect of zero even if a save is in flight.
  await pay.click();
  await undo.click();
  await waitForSaves();
  await page.reload();
  await pay.waitFor();
  assert.equal(await page.getByText("Obetald", { exact: true }).count(), 2);
}

async function plans(page: Page, profile: string) {
  const dialog = page.getByRole("dialog");
  const field = (name: string) => dialog.locator(`[name="${name}"]`);
  async function tool(label: string) {
    if (profile === "mobile") {
      await page.getByRole("link", { name: "Mer", exact: true }).click();
      await page.getByRole("main").getByRole("link", { name: new RegExp(label) }).click();
    } else {
      await page.getByRole("link", { name: label, exact: true }).click();
    }
  }

  await page.getByRole("link", { name: "Översikt", exact: true }).click();
  await button(page, "Kom igång med lönebudget").click();
  await field("monthlyLimit").fill("7400");
  await submitted(page, button(dialog, "Spara lönebudget"), "Lönebudgeten sparades.");
  const slider = page.getByRole("slider", { name: "Visa riktbelopp för ett datum" });
  await slider.focus();
  await page.keyboard.press("Home");
  assert.equal(await slider.inputValue(), "0");
  await page.keyboard.press("ArrowRight");
  assert.equal(await slider.inputValue(), "1");
  await button(page, "Visa detaljer om lönepuls").click();
  await page.getByText(/Riktbeloppet visar/).waitFor();
  await page.locator("input[name=amount]").fill("114,85");
  await submitted(page, button(page, "Lägg till veckobelopp"), "Beloppet lades till på veckan.");
  const remove = button(page, /Ta bort 114,85/);
  page.once("dialog", (prompt) => prompt.accept());
  await remove.click();
  await remove.waitFor({ state: "hidden" });
  await page.waitForLoadState("networkidle");
  await page.reload();
  assert.equal(await remove.count(), 0);

  const next = getNextMonthKey(monthKey);
  await page.getByRole("link", { name: "Årsbudget", exact: true }).click();
  await button(page, "Ny årskostnad").click();
  await field("name").fill("Försäkring");
  await field("targetAmount").fill("3600");
  await field("savingStartMonth").fill(monthKey);
  await field("dueMonth").fill(next);
  await field("category").fill("Bil");
  await submitted(page, button(dialog, "Skapa årskostnad"), "Årskostnaden sparades.");
  await button(page, "Spara till Försäkring").click();
  await field("amount").fill("250");
  await submitted(page, button(dialog, "Lägg till"), "Beloppet lades till.");
  await button(page, "Spara till Försäkring").click();
  await submitted(page, button(dialog, /Ångra senaste/), "Senaste insättningen ångrades.");
  const manage = button(page, "Hantera årskostnad för Försäkring");
  await manage.click();
  await field("savingMode").selectOption("CUSTOM_SCHEDULE");
  await submitted(page, button(dialog, "Spara ändringar"), "Årskostnaden sparades.");
  await manage.click();
  await field("startMonth").fill(monthKey);
  await field("endMonth").fill(monthKey);
  await field("monthlyAmount").fill("925,50");
  await submitted(page, button(dialog, "Lägg till eller uppdatera steg"), "Spartrappan uppdaterades.");
  await manage.click();
  await dialog.getByText(/925,50\skr\/mån/).waitFor();
  await submitted(page, button(dialog, /Ta bort sparsteg från/), "Sparsteget togs bort.");
  await manage.click();
  assert.equal(await button(dialog, /Ta bort sparsteg från/).count(), 0);
  const finish = dialog.locator("summary").filter({ hasText: "Avsluta utan utgift" });
  const confirm = button(dialog, "Bekräfta avslut");
  assert.equal(await confirm.isVisible(), false);
  await finish.click();
  await confirm.waitFor();
  await page.keyboard.press("Escape");
  await manage.click();
  assert.equal(await confirm.isVisible(), false);
  await finish.click();
  await submitted(page, confirm, "Årskostnaden avslutades.");
  assert.equal(await manage.count(), 0);
  await button(page, "Ny årskostnad").click();
  await field("name").fill("Service");
  await field("targetAmount").fill("800");
  await field("savingStartMonth").fill(monthKey);
  await field("dueMonth").fill(next);
  await submitted(page, button(dialog, "Skapa årskostnad"), "Årskostnaden sparades.");
  const service = button(page, "Hantera årskostnad för Service");
  await service.click();
  await field("amount").fill("805,95");
  await field("monthId").selectOption({ label: formatMonthLabel(monthKey) });
  await field("payerType").selectOption("SHARED");
  await submitted(page, button(dialog, "Registrera betalning"), "Kostnaden registrerades som betald.");
  assert.equal(await service.count(), 0);
  await checkViewport(page);
  console.log("OK ", profile, "spending entry, keyboard slider, saving rate, goal closure and settlement");

  await tool("Lån & finansiering");
  for (const [name, price] of [["Cykel", "6000"], ["Cykelkärra", "3500"]]) {
    await button(page, "Ny jämförelse").click();
    await field("name").fill(name);
    await field("purchasePrice").fill(price);
    await field("annualInterestRate").fill("4,50");
    await field("termMonths").fill("12");
    await field("startMonth").fill(monthKey);
    if (name === "Cykel") {
      await field("downPayment").fill(price);
      await button(dialog, "Jämför alternativen").click();
      assert.match(await field("downPayment").evaluate((el: HTMLInputElement) => el.validationMessage), /lägre/);
      assert.equal(await field("name").inputValue(), name);
      await field("purchasePrice").fill("7000");
      assert.ok(await field("downPayment").evaluate((el: HTMLInputElement) => el.checkValidity()));
      await field("downPayment").fill("0");
      await field("purchasePrice").fill(price);
    }
    await submitted(page, button(dialog, "Jämför alternativen"), "Jämförelsen sparades.");
    await page.getByRole("heading", { name, exact: true }).waitFor();
  }
  const chooser = page.getByRole("combobox", { name: "Jämförelse", exact: true });
  const saved = chooser.getByRole("option");
  assert.equal(await saved.count(), 2);
  const bike = saved.filter({ hasText: /^Cykel\s.*6\s000\skr/ });
  const bikeId = await bike.getAttribute("value");
  assert.ok(bikeId);
  await chooser.selectOption(bikeId);
  await page.getByRole("heading", { name: "Cykel", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("caseId"), bikeId);
  await checkViewport(page);
  await submitted(page, button(page, "Välj lån"), "Lånets betalplan sparades i budgeten.");
  await page.getByText(/Visa betalplan/).click();
  await page.getByRole("list", { name: "Betalplan för Cykel" }).waitFor();
  await button(page, "Ändra ränta för Cykel").click();
  await field("startMonth").selectOption(next);
  await field("annualInterestRate").fill("3,25");
  await submitted(page, button(dialog, "Spara ny ränta"), "Framtida betalningar räknades om.");
  await page.getByText(/4,50 %/).waitFor();
  await page.getByText(/3,25 % från/).waitFor();
  await button(page, "Extra amortering för Cykel").click();
  await field("monthId").selectOption({ label: formatMonthLabel(monthKey) });
  await field("amount").fill("200");
  await submitted(page, button(dialog, "Lägg till i budgeten"), "Extra amorteringen lades till i månadsbudgeten.");
  await page.getByRole("link", { name: "Jämför", exact: true }).click();
  await page.getByRole("heading", { name: "Cykelkärra", exact: true }).waitFor();
  await page.locator("select[name=monthId]").selectOption({ label: formatMonthLabel(next) });
  await submitted(page, button(page, "Välj direktköp"), "Direktköpet lades till i budgeten.");
  await page.getByText("Direktköp i budgeten", { exact: true }).waitFor();
  await checkViewport(page);
  await page.getByRole("link", { name: /Visa utgifter för/ }).click();
  await page.getByRole("heading", { name: "Cykelkärra", exact: true }).waitFor();
  await checkViewport(page);
  console.log("OK ", profile, "two comparison variants, loan schedule, future rate, extra and cash ledger entry");

  await tool("Playground");
  await button(page, "Ny testbudget").click();
  await field("name").fill("Marsplan");
  await field("referenceMonthKey").fill(next);
  await submitted(page, button(dialog, "Skapa testbudget"), "Testbudgeten skapades.");
  await page.getByRole("link", { name: "Utgifter", exact: true }).click();
  await button(page, "Ny testutgift").click();
  await field("name").fill("Tåg");
  await field("amount").fill("501,39");
  await field("category").fill("Resor");
  await field("payerType").selectOption("SHARED");
  await submitted(page, button(dialog, "Lägg till utgift"), "Utgiften sparades.");
  await page.getByRole("heading", { name: "Tåg" }).waitFor();
  await button(page, "Ta bort Tåg").click();
  await button(dialog, "Avbryt").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("heading", { name: "Tåg" }).count(), 1);
  await button(page, "Skapa riktig månad").click();
  await field("targetMonthKey").fill(getNextMonthKey(next));
  await submitted(page, button(dialog, "Skapa månad"), "Månaden skapades från Playground.");
  await tab(page, "Utgifter").click();
  await page.getByRole("heading", { name: "Tåg" }).waitFor();
  await checkViewport(page);
  await button(page, /Ta bort utgift · Tåg/).click();
  await button(dialog, "Avbryt").click();
  await dialog.waitFor({ state: "hidden" });
  await button(page, /Ta bort utgift · Tåg/).click();
  await submitted(page, button(dialog, "Ta bort"), "Utgiften togs bort.");
  assert.equal(await page.getByRole("heading", { name: "Tåg" }).count(), 0);
  console.log("OK ", profile, "Playground, new month, deletion cancellation and confirmation");
}

async function exerciseMonthArchive(page: Page) {
  const dialog = page.getByRole("dialog");
  await page.getByRole("link", { name: "Månader", exact: true }).click();
  // The main journey has the active month, its copy and the Playground month.
  // Put the active month beyond the first eight without editing it.
  for (let i = 0; i < 6; i++) {
    await button(page, "Ny månad").click();
    await dialog.locator("select[name=copyRecurringFromMonthId]").selectOption("");
    await submitted(page, button(dialog, "Skapa månad"), "Månaden skapades.");
    await page.getByRole("link", { name: "Alla månader", exact: true }).click();
  }
  await page.getByText("Visar 1–8 av 9").waitFor();
  const active = page.getByRole("link", { name: /Till aktiv månad/ });
  assert.equal(await active.getAttribute("href"), monthPath);
  await page.getByRole("link", { name: "Äldre", exact: true }).click();
  await page.getByText("Visar 9–9 av 9").waitFor();
  const manage = button(page, "Hantera " + formatMonthLabel(monthKey));
  await manage.click();
  await submitted(page, button(dialog, "Lås månad"), "Månaden låstes.");
  assert.equal(new URL(page.url()).searchParams.get("page"), "2");
  await manage.click();
  await submitted(page, button(dialog, "Lås upp månad"), "Månaden låstes upp.");
  await page.getByRole("link", { name: "Nyare", exact: true }).click();
  await active.click();
  await page.waitForURL((url) => url.pathname === monthPath);
  await tab(page, "Utgifter").click();
  await page.getByRole("heading", { name: "Vatten", exact: true }).waitFor();
  await checkViewport(page);
}

async function journey(browser: Browser, origin: string, mobile: boolean, emails: string[]) {
  const profile = mobile ? "mobile" : "desktop";
  const person = (name: string) => key + "-" + profile + "-" + name + "@example.test";
  const ownerEmail = person("owner");
  const memberEmail = person("member");
  emails.push(ownerEmail, memberEmail);
  const errors: string[] = [];
  const newPage = async () => {
    const context = await browser.newContext({
      baseURL: origin, locale: "sv-SE", timezoneId: "Europe/Stockholm",
      viewport: mobile ? { width: 375, height: 812 } : { width: 1366, height: 900 },
      isMobile: mobile, hasTouch: mobile, serviceWorkers: "block",
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(9_000);
    page.setDefaultNavigationTimeout(12_000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (response) => {
      if (response.status() >= 500) errors.push(new URL(response.url()).pathname + " " + response.status());
    });
    return page;
  };

  const page = await newPage();
  const partner = await newPage();
  const dialog = page.getByRole("dialog");
  try {
    assert.equal((await page.request.get("/api/export")).status(), 401);
    const missingPage = await page.goto("/saknad-sida");
    assert.equal(missingPage?.status(), 404);
    await page.getByRole("heading", { name: "Sidan finns inte" }).waitFor();
    await page.goto("/app");
    await page.waitForURL("**/login");
    if (mobile) {
      const apple = page.locator('link[rel="apple-touch-icon"][sizes="180x180"]');
      await apple.waitFor({ state: "attached" });
      assert.equal(await apple.getAttribute("href"), "/apple-icon.png");
      const icon = await page.request.get("/apple-icon.png");
      assert.equal(icon.status(), 200);
      assert.equal(icon.headers()["content-type"], "image/png");
      const png = await icon.body();
      assert.equal(png.readUInt32BE(16), 180);
      assert.equal(png.readUInt32BE(20), 180);
    }
    await page.getByRole("link", { name: "Registrera dig" }).click();
    await fillAccount(page, "Sam", ownerEmail);
    await button(page, "Visa lösenord").click();
    assert.equal(await page.locator("#password").getAttribute("type"), "text");
    await button(page, "Dölj lösenord").click();
    await button(page, "Skapa konto").click();
    await page.getByLabel("Hushållets namn").fill("Testhem " + profile);
    await button(page, "Skapa hushåll").click();
    await button(page, "Skapa inbjudan").waitFor();
    const householdHeading = (active: Page) =>
      active.getByRole(mobile ? "banner" : "complementary").getByText("Testhem " + profile, { exact: true });
    await householdHeading(page).waitFor();
    await button(page, "Skapa inbjudan").click();
    const code = (await page.getByText(/^[0-9A-F]{8}$/).first().innerText()).trim();
    await partner.goto("/register?invite=" + code);
    const invite = partner.locator("input[name=inviteCode]");
    assert.equal(await invite.inputValue(), code);
    await invite.fill("ab1234cd");
    const login = partner.getByRole("link", { name: "Logga in" });
    assert.equal(await login.getAttribute("href"), "/login?invite=AB1234CD");
    await invite.fill("");
    assert.equal(await login.getAttribute("href"), "/login");
    await invite.fill(code);
    await partner.getByRole("link", { name: "Logga in" }).click();
    await partner.waitForURL((url) => url.pathname === "/login" && url.searchParams.get("invite") === code);
    await partner.getByRole("link", { name: "Registrera dig" }).click();
    assert.equal(await invite.inputValue(), code);
    if (mobile) await partner.setViewportSize({ width: 320, height: 550 });
    await fillAccount(partner, "Kim", memberEmail);
    await invite.fill("NO-MATCH-" + key.slice(0, 8));
    await button(partner, "Skapa konto").click();
    const invitationError = partner.locator("main [role=alert]:focus").filter({ hasText: /koden hittades inte/i });
    await invitationError.waitFor();
    assert.ok(await invitationError.evaluate((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      return top >= 0 && bottom <= window.innerHeight;
    }), "Registration errors must be visible above the fold after a failed attempt.");
    if (mobile) await partner.setViewportSize({ width: 375, height: 812 });
    assert.equal(await partner.getByLabel("Namn", { exact: true }).inputValue(), "Kim");
    assert.equal(await partner.getByLabel("E-post").inputValue(), memberEmail);
    assert.equal(await partner.getByLabel("Lösenord", { exact: true }).inputValue(), "");
    assert.ok(!decodeURIComponent(partner.url()).includes(memberEmail) && !partner.url().includes(password));
    assert.equal(await invite.inputValue(), ("NO-MATCH-" + key.slice(0, 8)).toUpperCase());
    await partner.getByLabel("Lösenord", { exact: true }).fill(password);
    if (mobile) {
      // Exercise both ways an existing member can open an invitation.
      await invite.fill("");
      await button(partner, "Skapa konto").click();
      await partner.getByLabel("Hushållets namn").waitFor();
      await partner.goto("/register?invite=" + code);
      await partner.waitForURL("**/app/household?invite=" + code);
      assert.equal(await partner.getByLabel("Inbjudningskod").inputValue(), code);
      await partner.getByRole("main").focus();
      await partner.keyboard.press("Tab");
      assert.equal(await partner.locator(":focus").getAttribute("name"), "code");
      await button(partner, "Logga ut").click();
      await partner.waitForURL("**/login");
      await partner.goto("/login?invite=" + code);
      await partner.getByLabel("E-post").fill(memberEmail);
      await partner.getByLabel("Lösenord", { exact: true }).fill(password + "-wrong");
      await button(partner, "Logga in").click();
      await partner.getByRole("alert").filter({ hasText: "Fel e-postadress eller lösenord." }).waitFor();
      assert.equal(await partner.getByLabel("E-post").inputValue(), memberEmail);
      assert.equal(await partner.getByLabel("Lösenord", { exact: true }).inputValue(), "");
      assert.equal(new URL(partner.url()).search, "?invite=" + code);
      await partner.getByLabel("Lösenord", { exact: true }).fill(password);
      await button(partner, "Logga in").click();
      await partner.waitForURL("**/app/household?invite=" + code);
      assert.equal(await partner.getByLabel("Inbjudningskod").inputValue(), code);
      await submitted(partner, button(partner, "Gå med i hushåll"), "Du gick med i hushållet.");
    } else {
      await invite.fill(code);
      assert.equal(await invite.inputValue(), code);
      await button(partner, "Skapa konto").click();
      await partner.waitForURL((url) => url.pathname === "/app");
    }
    await householdHeading(partner).waitFor();
    await page.reload();
    await page.getByText("Båda platserna är fyllda").waitFor();
    await checkViewport(page);
    console.log("OK ", profile, "registration, retry, invitation and membership");

    await page.getByRole("link", { name: "Översikt", exact: true }).click();
    await page.getByRole("link", { name: "Skapa månadsbudget" }).click();
    assert.equal(await dialog.locator("input[name=monthKey]").inputValue(), monthKey);
    await submitted(page, button(dialog, "Skapa månad"), "Månaden skapades.");
    await tab(page, "Översikt").focus();
    await page.keyboard.press("ArrowRight");
    await tab(page, "Inkomst").and(page.locator("[aria-selected=true]")).waitFor();
    const income = page.getByRole("tabpanel").locator("form").filter({ hasText: "Sam" });
    await income.getByLabel("Inkomst").fill("26345,50");
    await income.getByLabel("Saldo in").fill("476,23");
    await submitted(page, button(income, "Spara"), "Månadsvärdena sparades.");
    await income.getByText("Totalt 26 821,73 kr").waitFor();
    await tab(page, "Notering").click();
    await page.locator("textarea[name=note]").fill("Test: kontrollera fakturan");
    await submitted(page, button(page.getByRole("tabpanel"), "Spara"), "Anteckningen sparades.");
    await tab(page, "Utgifter").click();
    await page.goBack();
    assert.equal(await page.locator("textarea[name=note]").inputValue(), "Test: kontrollera fakturan");
    await page.goForward();
    const add = button(page, "Ny utgift");
    await add.focus();
    await page.keyboard.press("Enter");
    await dialog.waitFor();
    await page.keyboard.press("Shift+Tab");
    assert.ok(await dialog.locator(":focus").count(), "Keyboard focus must remain in the dialog");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await add.evaluate((el) => el === document.activeElement), "Escape returns focus to trigger");
    for (const [name, amount] of [["Elräkning", "201,01"], ["Vatten", "147,80"]]) {
      await add.click();
      await dialog.getByLabel("Namn", { exact: true }).fill(name);
      await dialog.getByLabel("Belopp", { exact: true }).fill(amount);
      await dialog.getByLabel("Kategori").fill("Boende");
      await dialog.locator("select[name=expenseType]").selectOption("RECURRING");
      await button(dialog, "Kim").click();
      const value = dialog.getByLabel("Belopp", { exact: true });
      await value.fill("12,3,4");
      await button(dialog, "Lägg till").click();
      assert.ok(await value.evaluate((el: HTMLInputElement) => el.validity.customError));
      assert.equal(await dialog.getByLabel("Namn", { exact: true }).inputValue(), name);
      assert.equal(await button(dialog, "Kim").getAttribute("aria-pressed"), "true");
      await value.fill(amount);
      assert.ok(await value.evaluate((el: HTMLInputElement) => el.checkValidity()));
      await checkViewport(page);
      await submitted(page, button(dialog, "Lägg till"), "Utgiften sparades.");
      await page.getByRole("heading", { name, exact: true }).waitFor();
      await button(page, "Stäng meddelande").click();
    }
    await page.getByRole("searchbox").fill("elrakn");
    assert.equal(await page.getByRole("article").count(), 1);
    await page.getByRole("searchbox").fill("");
    await exerciseImmediatePayment(page, mobile);
    await exerciseSharedEdits(page, partner);
    await exerciseQueuedUndos(page, partner);
    await exerciseConnectionLoss(page);
    if (mobile) await exerciseLateServerAction(page);
    const monthResponse = await page.request.get(monthPath + "?tab=expenses");
    assert.equal(monthResponse.status(), 200);
    const html = await monthResponse.text();
    assert.ok(!html.includes("passwordHash") && !html.includes(password));
    console.log("OK ", profile, "filters, simultaneous edits, stale Swish and payment rollback");
    await button(page, "Obetalda").click();
    await button(page, /Markera som betald · Elräkning · Sam/).click();
    await page.getByText("Delvis", { exact: true }).waitFor();
    await page.locator('article[aria-busy="true"]').waitFor({ state: "hidden" });
    await button(page, /Markera som betald · Elräkning · Kim/).click();
    await page.getByRole("heading", { name: "Elräkning" }).waitFor({ state: "hidden" });
    await button(page, "Välj flera").and(page.locator(":enabled")).waitFor();
    await button(page, "Alla").click();
    await button(page, "Välj flera").click();
    await button(page, /Lägg till i Swish-markering · Vatten · Sam/).click();
    await page.getByLabel("Swish-ID", { exact: true }).fill("TEST-123");
    await page.getByRole("searchbox").fill("elrakning");
    assert.ok(await button(page, "Markera valda som klara").isDisabled());
    await button(page, "Visa alla före registrering").click();
    await button(page, "Markera valda som klara").click();
    await page.getByText(/Swish TEST-123 sparades/).waitFor();
    await tab(page, "Översikt").click();
    await page.getByRole("tabpanel").getByText("73,90 kr", { exact: true }).waitFor();
    await tab(page, "Utgifter").click();
    await page.reload();
    await page.getByText("Delvis", { exact: true }).waitFor();
    await page.getByText("Betald", { exact: true }).waitFor();
    await checkViewport(page);
    console.log("OK ", profile, "months, income, notes, keyboard, repeat saves, search and Swish");

    await page.getByRole("link", { name: "Alla månader" }).click();
    await button(page, "Ny månad").click();
    const nextKey = getNextMonthKey(monthKey);
    const newMonth = dialog.locator("input[name=monthKey]");
    const copyFrom = dialog.locator("select[name=copyRecurringFromMonthId]");
    assert.equal(await newMonth.inputValue(), nextKey);
    const suggested = await copyFrom.inputValue();
    assert.ok(suggested);
    await newMonth.fill(getPreviousMonthKey(monthKey));
    assert.equal(await copyFrom.inputValue(), "");
    await newMonth.fill(monthKey);
    assert.ok(await button(dialog, "Skapa månad").isDisabled());
    await newMonth.fill(nextKey);
    assert.equal(await copyFrom.inputValue(), suggested);
    await submitted(page, button(dialog, "Skapa månad"), "Månaden skapades.");
    await tab(page, "Utgifter").click();
    await page.getByText("Obetald", { exact: true }).first().waitFor();
    assert.equal(await page.getByText("Obetald", { exact: true }).count(), 2);
    // Keep the following month's comparison consistent even when a cached
    // page is restored from history after a lightweight payment.
    const difference = page.getByRole("tabpanel").locator("section").filter({ hasText: /Skillnad från/ });
    await tab(page, "Översikt").click();
    await difference.getByText("26 546,82 kr", { exact: true }).waitFor();
    await tab(page, "Utgifter").click();
    await page.locator('a[href="' + monthPath + '?tab=expenses"]').click();
    await page.waitForURL((url) => url.pathname === monthPath && url.searchParams.get("tab") === "expenses");
    await page.getByText("Delvis", { exact: true }).waitFor();
    await button(page, /Markera som obetald · Elräkning · Sam/).click();
    await button(page, /Markera som betald · Elräkning · Sam/).waitFor();
    await page.locator('article[aria-busy="true"]').waitFor({ state: "hidden" });
    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/app/months/" + nextKey);
    await tab(page, "Översikt").click();
    await difference.getByText("26 647,32 kr", { exact: true }).waitFor();
    await tab(page, "Utgifter").click();
    await page.locator('a[href="' + monthPath + '?tab=expenses"]').click();
    await button(page, /Markera som betald · Elräkning · Sam/).click();
    await page.getByText("Betald", { exact: true }).waitFor();
    await page.locator('article[aria-busy="true"]').waitFor({ state: "hidden" });
    await page.getByRole("link", { name: "Alla månader" }).click();
    const menu = button(page, "Hantera " + formatMonthLabel(monthKey));
    await menu.click();
    await submitted(page, button(dialog, "Lås månad"), "Månaden låstes.");
    await page.locator('main a[href="' + monthPath + '"]').click();
    await tab(page, "Utgifter").click();
    await page.getByText(/Månaden är låst/).waitFor();
    assert.equal(await add.count(), 0);
    assert.ok(await button(page, /Markera som betald · Vatten · Kim/).isDisabled());
    await page.getByRole("link", { name: "Alla månader" }).click();
    await menu.click();
    assert.equal(await button(dialog, "Ta bort månad").count(), 0);
    await submitted(page, button(dialog, "Lås upp månad"), "Månaden låstes upp.");

    const response = await partner.request.get("/api/export");
    assert.equal(response.status(), 200);
    assert.match(response.headers()["cache-control"], /private.*no-store/);
    const raw = await response.text();
    assert.ok(!raw.includes("passwordHash") && !raw.includes(password));
    const backup = JSON.parse(raw);
    assert.equal(backup.months.length, 2);
    assert.match(raw, /TEST-123/);
    assert.match(raw, /kontrollera fakturan/);
    await page.goto("/app/household");
    const swishSearch = page.getByRole("searchbox", { name: "Sök bland sparade Swish-ID:n" });
    const swishRow = page.getByRole("link", { name: /TEST-123/ });
    await swishSearch.fill("not-a-reference");
    await page.getByText("Inget sparat ID matchar sökningen.").waitFor();
    assert.equal(await swishRow.count(), 0);
    await swishSearch.fill("st-12");
    await swishRow.click();
    const details = page.locator("#swish-resultat");
    await details.getByRole("heading", { name: "Swish TEST-123" }).waitFor();
    await details.getByText("Vatten", { exact: true }).waitFor();
    assert.equal(await details.getByText("Elräkning", { exact: true }).count(), 0);
    await checkViewport(page);
    await page.getByRole("link", { name: "Stäng Swish-detaljer" }).click();
    await details.waitFor({ state: "hidden" });
    await button(page, "Importera JSON").click();
    await dialog.locator("textarea").fill(raw);
    assert.equal(await dialog.locator("form").evaluate((form: HTMLFormElement) => form.checkValidity()), false);
    await dialog.getByRole("checkbox").check();
    await submitted(page, button(dialog, "Importera JSON"), "Importen är klar.");
    await partner.goto(monthPath + "?tab=expenses");
    await partner.getByText("Delvis", { exact: true }).waitFor();
    await partner.getByText("Betald", { exact: true }).waitFor();
    await button(partner, "Logga ut").click();
    await partner.waitForURL((url) => url.pathname === "/login");
    assert.equal((await partner.request.get("/api/export")).status(), 401);
    await partner.getByLabel("E-post").fill(memberEmail);
    await partner.getByLabel("Lösenord", { exact: true }).fill(password);
    await button(partner, "Logga in").click();
    await partner.waitForURL((url) => url.pathname === "/app");
    const missingMonth = await partner.goto("/app/months/bad-date");
    assert.equal(missingMonth?.status(), 404);
    await partner.getByRole("heading", { name: "Budgeten hittades inte" }).waitFor();
    await partner.getByRole("link", { name: "Alla månader", exact: true }).click();
    await partner.waitForURL("**/app/months");
    await partner.locator(`main a[href="${monthPath}"]`).first().waitFor();
    await plans(page, profile);
    await exerciseMonthArchive(page);
    assert.deepEqual(errors, []);
    console.log("OK ", profile, "recurring copy, archive pagination, lock, export, confirmed restore, logout and login");
  } catch (error) {
    // All content was created by this run on the disposable server.
    console.error(profile, new URL(page.url()).pathname, new URL(partner.url()).pathname, errors);
    for (const activePage of [page, partner]) {
      console.error(await activePage.getByRole("alert").allTextContents());
    }
    throw error;
  } finally {
    await Promise.all([page.context().close(), partner.context().close()]);
  }
}

async function main() {
  requireLocalTestDatabase();
  const { db } = await import("../src/lib/db");
  const server = await startTestServer();
  const emails: string[] = [];
  try {
    const executablePath = process.env.BUDGETKOMPIS_TEST_CHROME;
    const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
    try {
      await journey(browser, server.origin, false, emails);
      await journey(browser, server.origin, true, emails);
    } finally {
      await browser.close();
    }
  } finally {
    await server.stop();
    try {
      const owned = await db.householdMember.findMany({
        where: { user: { email: { in: emails } }, role: "OWNER" },
        select: { householdId: true },
      });
      await db.household.deleteMany({ where: { id: { in: owned.map((row) => row.householdId) } } });
      await db.user.deleteMany({ where: { email: { in: emails } } });
    } finally {
      await db.$disconnect();
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
