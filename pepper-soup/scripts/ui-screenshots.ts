/**
 * Adds screenshots of the Mifos Web App to the published user guide.
 *
 * Every "how to" block in docs/pepper-soup (a numbered list with **bold** UI
 * labels, usually followed by a field table) is replayed on the demo server:
 * the script clicks the bold labels in order, checks that the fields in the
 * table are on the final screen, outlines them and takes a screenshot. The
 * step that opens the screen also gets a picture of where to click.
 *
 * Server, login and client come from MIFOS_URL, MIFOS_USER, MIFOS_PASSWORD,
 * MIFOS_TENANT and MIFOS_CLIENT (defaults: the public demo, mifos/password).
 *
 * Images are inserted into the GitBook Markdown, the Confluence Markdown and
 * the Confluence storage XML. Re-running replaces earlier screenshots.
 *
 *   bun run scripts/ui-screenshots.ts [--only recovery/charge-off] [--headed] [--fresh]
 */
import { chromium, type Locator, type Page } from "playwright";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const BASE = (process.env.MIFOS_URL ?? "https://demo.mifos.community").replace(/\/$/, "");
const API = `${BASE}/fineract-provider/api/v1`;
const USER = process.env.MIFOS_USER ?? "mifos";
const PASSWORD = process.env.MIFOS_PASSWORD ?? "password";
const TENANT = process.env.MIFOS_TENANT ?? "default";
const DOCS = "docs/pepper-soup";
const WORK = ".cache/ui-screenshots";
const FIXTURES = `${WORK}/fixtures.json`;
const VIEWPORT = { width: 1440, height: 900 };
const HIGHLIGHT = "#e53935";
const MAX_BADGES = 8;
/** Pages where the screen shows nothing the text is about, so they get no images. */
const NO_IMAGES = new Set<string>([]);

const args = process.argv.slice(2);
const flag = (name: string) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const only = flag("--only");
const headed = args.includes("--headed");
/** --fresh creates new demo loans instead of reusing the saved ones. */
const fresh = args.includes("--fresh");

interface LoanFixture {
  id: number;
  accountNo: string;
  productName: string;
  clientId: number;
  workingCapital: boolean;
  /** Submitted but not approved, so it offers actions like Withdrawn by Client. */
  pending?: boolean;
  /** Working Capital states some screens need: a breach configuration (Breach Actions tab), or written off (Recovery Payment). */
  state?: "breach" | "writtenOff";
}
interface ProductFixture {
  id: number;
  name: string;
  workingCapital: boolean;
}
interface Fixtures {
  clientId: number;
  loans: LoanFixture[];
  products: ProductFixture[];
}

// settings that add tabs and screens; products are picked to cover as many as possible
const FEATURES = [
  "enableBuyDownFee",
  "enableIncomeCapitalization",
  "multiDisburseLoan",
  "isInterestRecalculationEnabled",
  "enableAccrualActivityPosting",
  "enableDownPayment",
] as const;
const MAX_PRODUCTS = 4;

interface Named {
  id: number;
  name: string;
  status?: string | { active?: boolean };
}
interface LoanProduct extends Named {
  loanScheduleType?: { code?: string };
  [feature: string]: unknown;
}
interface LoanTemplate {
  principal?: number;
  termFrequency?: number;
  termPeriodFrequencyType?: { id: number };
  numberOfRepayments?: number;
  repaymentEvery?: number;
  repaymentFrequencyType?: { id: number };
  interestRatePerPeriod?: number;
  amortizationType?: { id: number };
  interestType?: { id: number };
  interestCalculationPeriodType?: { id: number };
  transactionProcessingStrategyCode?: string;
  multiDisburseLoan?: boolean;
}
interface LoanDetails {
  accountNo: string;
  loanProductName: string;
  clientId: number;
  status?: { active?: boolean; pendingApproval?: boolean; closedWrittenOff?: boolean };
  breach?: unknown;
}
interface WcLoan extends LoanDetails {
  id: number;
}

async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}/${url}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${USER}:${PASSWORD}`)}`,
      "Fineract-Platform-TenantId": TENANT,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${method} ${url}: ${response.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const DATED = { dateFormat: "yyyy-MM-dd", locale: "en" };
const isActive = (item: Named) =>
  typeof item.status === "string"
    ? /active/i.test(item.status) && !/inactive/i.test(item.status)
    : item.status?.active !== false;

/** First day new transactions may use: after the last books closing, and at most 30 days back. */
async function firstOpenDay(): Promise<Date> {
  const closures = await api<{ closingDate: string; deleted?: boolean }[]>(
    "GET",
    "glclosures"
  ).catch(() => []);
  const last = closures
    .filter((c) => !c.deleted)
    .map((c) => new Date(c.closingDate).getTime());
  const afterClosing = last.length ? Math.max(...last) + 86_400_000 : 0;
  return new Date(Math.max(afterClosing, daysAgo(30).getTime()));
}

async function pickProducts(): Promise<LoanProduct[]> {
  const list = await api<LoanProduct[]>("GET", "loanproducts");
  const candidates = list.filter(
    (p) => isActive(p) && p.loanScheduleType?.code === "PROGRESSIVE"
  );
  const details = await Promise.all(
    candidates.map((p) =>
      api<LoanProduct>("GET", `loanproducts/${p.id}`).catch(() => null)
    )
  );
  const pool = details.filter((p): p is LoanProduct => !!p);
  const has = (p: LoanProduct) => FEATURES.filter((f) => p[f] === true);
  const picked: LoanProduct[] = [];
  const covered = new Set<string>();
  while (picked.length < MAX_PRODUCTS) {
    const next = pool
      .filter((p) => !picked.includes(p))
      .map((p) => ({ p, gain: has(p).filter((f) => !covered.has(f)).length }))
      .sort((a, b) => b.gain - a.gain || has(b.p).length - has(a.p).length)[0];
    if (!next || (next.gain === 0 && picked.length)) break;
    picked.push(next.p);
    has(next.p).forEach((f) => covered.add(f));
  }
  // a plain product too, for screens that only show on loans without extra features
  const plain = pool.find((p) => has(p).length === 0);
  if (plain) picked.push(plain);
  console.log(
    `  products: ${picked.map((p) => `${p.name} [${has(p).join(", ") || "plain"}]`).join("; ")}`
  );
  return picked;
}

async function pickClient(): Promise<number> {
  if (process.env.MIFOS_CLIENT) return Number(process.env.MIFOS_CLIENT);
  // new clients may need custom data tables filled in, so loans go on an existing active client
  const page = await api<{ pageItems: { id: number; active?: boolean }[] }>(
    "GET",
    "clients?limit=50"
  );
  const client = page.pageItems.find((c) => c.active);
  if (!client) throw new Error("no active client on the server; set MIFOS_CLIENT");
  return client.id;
}

async function createLoan(
  clientId: number,
  productId: number,
  start: Date,
  pending = false
): Promise<LoanFixture> {
  const t = await api<LoanTemplate>(
    "GET",
    `loans/template?templateType=individual&clientId=${clientId}&productId=${productId}`
  );
  const principal = t.principal ?? 10000;
  const disbursed = iso(start);
  const { loanId } = await api<{ loanId: number }>("POST", "loans", {
    ...DATED,
    loanType: "individual",
    clientId,
    productId,
    principal,
    loanTermFrequency: t.termFrequency,
    loanTermFrequencyType: t.termPeriodFrequencyType?.id,
    numberOfRepayments: t.numberOfRepayments,
    repaymentEvery: t.repaymentEvery,
    repaymentFrequencyType: t.repaymentFrequencyType?.id,
    interestRatePerPeriod: t.interestRatePerPeriod,
    amortizationType: t.amortizationType?.id,
    interestType: t.interestType?.id,
    interestCalculationPeriodType: t.interestCalculationPeriodType?.id,
    transactionProcessingStrategyCode: t.transactionProcessingStrategyCode,
    ...(t.multiDisburseLoan ? { maxOutstandingLoanBalance: principal * 2 } : {}),
    expectedDisbursementDate: disbursed,
    submittedOnDate: disbursed,
  });
  if (pending) {
    const details = await api<LoanDetails>("GET", `loans/${loanId}`);
    return {
      id: loanId,
      accountNo: details.accountNo,
      productName: details.loanProductName,
      clientId,
      workingCapital: false,
      pending: true,
    };
  }
  try {
    await api("POST", `loans/${loanId}?command=approve`, {
      ...DATED,
      approvedOnDate: disbursed,
    });
    await api("POST", `loans/${loanId}?command=disburse`, {
      ...DATED,
      actualDisbursementDate: disbursed,
      transactionAmount: principal,
    });
  } catch (error) {
    await api("DELETE", `loans/${loanId}`).catch(() => {}); // do not leave half-made loans on a shared server
    throw error;
  }
  const repaid = new Date(Math.min(Date.now(), start.getTime() + 10 * 86_400_000));
  await api("POST", `loans/${loanId}/transactions?command=repayment`, {
    ...DATED,
    transactionDate: iso(repaid),
    transactionAmount: 100,
  }).catch((error) =>
    console.warn(`  repayment on loan ${loanId} failed: ${firstLine(error)}`)
  );
  const details = await api<LoanDetails>("GET", `loans/${loanId}`);
  return {
    id: loanId,
    accountNo: details.accountNo,
    productName: details.loanProductName,
    clientId,
    workingCapital: false,
  };
}

async function stillValid(saved: Fixtures): Promise<boolean> {
  const checks = await Promise.all(
    saved.loans.map((l) =>
      api<LoanDetails>(
        "GET",
        `${l.workingCapital ? "working-capital-loans" : "loans"}/${l.id}`
      ).catch(() => null)
    )
  );
  return checks.every((loan, i) => inState(saved.loans[i]!, loan));
}

const inState = (fixture: LoanFixture, loan: LoanDetails | null) =>
  fixture.pending
    ? !!loan?.status?.pendingApproval
    : fixture.state === "writtenOff"
      ? !!loan?.status?.closedWrittenOff
      : fixture.state === "breach"
        ? !!loan?.status?.active && loan.breach != null
        : !!loan?.status?.active;

/** Creates, approves and disburses a Working Capital loan (the payload the demo's API accepts). */
async function createWcLoan(
  clientId: number,
  productId: number,
  start: Date,
  breachId?: number
): Promise<number> {
  const day = iso(start);
  const { loanId } = await api<{ loanId: number }>("POST", "working-capital-loans", {
    ...DATED,
    clientId,
    productId,
    principalAmount: 10000,
    periodPaymentRate: 10,
    totalPaymentVolume: 100000,
    submittedOnDate: day,
    expectedDisbursementDate: day,
    ...(breachId ? { breachId } : {}),
  });
  try {
    await api("POST", `working-capital-loans/${loanId}?command=approve`, {
      ...DATED,
      approvedOnDate: day,
      expectedDisbursementDate: day,
      approvedLoanAmount: 10000,
    });
    await api("POST", `working-capital-loans/${loanId}?command=disburse`, {
      ...DATED,
      actualDisbursementDate: day,
      transactionAmount: 10000,
    });
  } catch (error) {
    await api("DELETE", `working-capital-loans/${loanId}`).catch(() => {}); // no half-made loans on a shared server
    throw error;
  }
  return loanId;
}

/**
 * Makes sure the fixtures hold a Working Capital loan in each state some
 * screens need, reusing one the client already has before creating one.
 */
async function ensureWcStates(data: Fixtures, start: Date): Promise<boolean> {
  let changed = false;
  const list = await api<{ content?: WcLoan[] }>(
    "GET",
    "working-capital-loans?limit=200"
  ).catch(() => ({ content: [] }));
  const own = await Promise.all(
    (list.content ?? [])
      .filter((l) => l.clientId === data.clientId)
      .map(async (l) => ({
        id: l.id,
        d: await api<LoanDetails>("GET", `working-capital-loans/${l.id}`).catch(
          () => null
        ),
      }))
  );
  for (const state of ["breach", "writtenOff"] as const) {
    const held = data.loans.find((l) => l.state === state);
    if (held) continue;
    const probe: LoanFixture = {
      id: 0,
      accountNo: "",
      productName: "",
      clientId: data.clientId,
      workingCapital: true,
      state,
    };
    let found = own.find((o) => inState(probe, o.d));
    if (!found) {
      try {
        const products = await api<
          (Named & { allowAttributeOverrides?: { breach?: boolean } })[]
        >("GET", "working-capital-loan-products");
        const active = await Promise.all(
          products
            .filter(isActive)
            .map((p) => api<typeof p>("GET", `working-capital-loan-products/${p.id}`))
        );
        let id: number;
        if (state === "breach") {
          const breaches = await api<{ id: number }[]>(
            "GET",
            "working-capital/breach/breaches"
          );
          const product = active.find((p) => p.allowAttributeOverrides?.breach);
          if (!product || !breaches.length)
            throw new Error("no product that takes a breach configuration");
          id = await createWcLoan(data.clientId, product.id, start, breaches[0]!.id);
        } else {
          id = await createWcLoan(data.clientId, active[0]!.id, start);
          await api("POST", `working-capital-loans/${id}/transactions?command=writeOff`, {
            ...DATED,
            transactionDate: iso(
              new Date(
                Math.min(Date.now() - 86_400_000, start.getTime() + 5 * 86_400_000)
              )
            ),
          });
        }
        found = { id, d: await api<LoanDetails>("GET", `working-capital-loans/${id}`) };
      } catch (error) {
        console.warn(`  Working Capital ${state} loan not created: ${firstLine(error)}`);
        continue;
      }
    }
    data.loans.push({
      id: found.id,
      accountNo: found.d!.accountNo,
      productName: found.d!.loanProductName,
      clientId: data.clientId,
      workingCapital: true,
      state,
    });
    changed = true;
  }
  return changed;
}

async function fixtures(): Promise<Fixtures> {
  if (!fresh && existsSync(FIXTURES)) {
    const saved: Fixtures = JSON.parse(readFileSync(FIXTURES, "utf8"));
    if (await stillValid(saved)) {
      if (await ensureWcStates(saved, await firstOpenDay()))
        writeFileSync(FIXTURES, JSON.stringify(saved, null, 2));
      return saved;
    }
  }
  console.log("Preparing demo data");
  const clientId = await pickClient();
  const start = await firstOpenDay();
  const products = await pickProducts();
  const loans: LoanFixture[] = [];
  for (const product of products) {
    try {
      loans.push(await createLoan(clientId, product.id, start));
    } catch (error) {
      console.warn(`  loan on ${product.name} not created: ${firstLine(error)}`);
    }
  }
  try {
    loans.push(
      await createLoan(clientId, products[products.length - 1]!.id, start, true)
    );
  } catch (error) {
    console.warn(`  pending loan not created: ${firstLine(error)}`);
  }
  const wcLoans = await api<{ content?: WcLoan[] }>(
    "GET",
    "working-capital-loans?limit=50"
  ).catch(() => ({ content: [] }));
  for (const loan of (wcLoans.content ?? []).filter((l) => l.status?.active).slice(0, 2))
    loans.push({
      id: loan.id,
      accountNo: loan.accountNo,
      productName: loan.loanProductName,
      clientId: loan.clientId,
      workingCapital: true,
    });
  const wcProducts = await api<Named[]>("GET", "working-capital-loan-products").catch(
    () => []
  );
  const result: Fixtures = {
    clientId,
    loans,
    products: [
      ...products.map((p) => ({ id: p.id, name: p.name, workingCapital: false })),
      ...[...wcProducts]
        .sort((a, b) => Number(isActive(b)) - Number(isActive(a)))
        .slice(0, 2)
        .map((p) => ({ id: p.id, name: p.name, workingCapital: true })),
    ],
  };
  await ensureWcStates(result, start);
  mkdirSync(WORK, { recursive: true });
  writeFileSync(FIXTURES, JSON.stringify(result, null, 2));
  return result;
}

interface Block {
  page: string;
  index: number;
  heading: string;
  steps: string[];
  /** Line index of each step in the Markdown file. */
  stepLines: number[];
  fields: string[];
  /** Line after which the screen image goes (end of the step list). */
  endLine: number;
}

const SHOT_TITLE = "ui-shot";
const bold = (text: string) => [...text.matchAll(/\*\*(.+?)\*\*/g)].map((m) => m[1]!);

function readBlocks(page: string, lines: string[]): Block[] {
  const blocks: Block[] = [];
  let heading = "";
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.startsWith("## ")) heading = lines[i]!.slice(3).trim();
    if (!/^1\. .*\*\*/.test(lines[i]!)) continue;
    const steps: string[] = [];
    const stepLines: number[] = [];
    let j = i;
    for (; j < lines.length; j++) {
      const line = lines[j]!;
      if (/^\d+\. /.test(line)) {
        steps.push(line.replace(/^\d+\. /, ""));
        stepLines.push(j);
      } else if (line.trim() === "") {
        // images under steps add blank lines, so a blank line only ends the list if no step follows
        const next = lines.slice(j + 1).find((l) => l.trim() !== "") ?? "";
        if (!/^\d+\. |^ {3}/.test(next)) break;
      } else if (!line.startsWith("   ")) break;
    }
    while (j - 1 > i && lines[j - 1]!.trim() === "") j--;
    let k = j;
    while (k < lines.length && lines[k]!.trim() === "") k++;
    const fields: string[] = [];
    // a field table, or a button table for a screen whose task is its buttons
    if (/^\| (Field|Button) \|/.test(lines[k] ?? ""))
      for (let r = k + 2; r < lines.length && lines[r]!.startsWith("|"); r++)
        fields.push(lines[r]!.split("|")[1]!.trim());
    blocks.push({
      page,
      index: blocks.length + 1,
      heading,
      steps,
      stepLines,
      fields,
      endLine: j - 1,
    });
    i = j;
  }
  return blocks;
}

function userPages(): string[] {
  const root = `${DOCS}/gitbook/user`;
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .flatMap((d) =>
      readdirSync(`${root}/${d.name}`)
        .filter((f) => f.endsWith(".md"))
        .map((f) => `${d.name}/${f.slice(0, -3)}`)
    );
}

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0]!;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function login(page: Page) {
  await page.goto(`${BASE}/#/login`);
  await page.waitForSelector("#mat-input-0");
  await page.fill("#mat-input-0", USER);
  await page.fill("#mat-input-1", PASSWORD);
  await page.getByRole("button", { name: "Login" }).click();
  await page.waitForURL(/#\/home/);
  await dismissWarning(page, 15_000);
}

async function dismissWarning(page: Page, timeout = 1_000) {
  await page
    .getByRole("button", { name: "Close", exact: true })
    .click({ timeout })
    .catch(() => {});
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  await page
    .locator("mat-progress-bar, mat-spinner")
    .first()
    .waitFor({ state: "hidden", timeout: 10_000 })
    .catch(() => {});
  await page.waitForTimeout(600);
}

async function go(page: Page, hash: string) {
  await page.evaluate((h) => (location.hash = h), hash);
  await settle(page);
  await dismissWarning(page);
}

async function firstVisible(locators: Locator[]): Promise<Locator | null> {
  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);
    for (let i = 0; i < Math.min(count, 10); i++) {
      const item = locator.nth(i);
      if ((await item.isVisible().catch(() => false)) && !(await inTopBar(item)))
        return item;
    }
  }
  // tabs scrolled out of a tab bar are attached but clipped
  for (const locator of locators.slice(1, 3))
    if ((await locator.count().catch(() => 0)) > 0 && !(await inTopBar(locator.first())))
      return locator.first();
  return null;
}

/**
 * The app's top bar has "Accounting", "Reports" and other words that are also
 * form step names; a step must never land there (the start of a replay already
 * did the top-bar navigation).
 */
async function inTopBar(item: Locator): Promise<boolean> {
  return item
    .evaluate((el) => !!el.closest("mat-toolbar, .mat-toolbar"))
    .catch(() => false);
}

async function findLabel(
  page: Page,
  label: string,
  attempts = 5
): Promise<Locator | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const found = await findLabelOnce(page, label);
    if (found) return found;
    await page.waitForTimeout(1200); // tabs and menus render after the data arrives
  }
  return null;
}

async function findLabelOnce(page: Page, label: string): Promise<Locator | null> {
  const exact = new RegExp(`^\\s*${escape(label)}\\s*$`, "i");
  const ending = new RegExp(`(^|\\s)${escape(label)}\\s*$`, "i");
  const menu = page
    .locator(".mat-mdc-menu-panel .mat-mdc-menu-item")
    .filter({ hasText: ending });
  const tab = page
    .locator("a.mat-mdc-tab-link, .mat-mdc-tab, [role=tab]")
    .filter({ hasText: exact });
  const step = page.locator("mat-step-header").filter({ hasText: ending });
  const button = page
    .locator("button, a, [role=button], mat-chip, mat-list-item")
    .filter({ hasText: exact });
  const text = page.getByText(exact);
  const found = await firstVisible([menu, tab, step, button, text]);
  if (found) return found;

  // the item may sit in a submenu of an open menu (Payments, More, ...)
  const triggers = page.locator(".mat-mdc-menu-panel .mat-mdc-menu-item-submenu-trigger");
  for (let i = 0; i < (await triggers.count()); i++) {
    await triggers.nth(i).hover();
    await page.waitForTimeout(400);
    const inSub = await firstVisible([menu]);
    if (inSub) return inSub;
  }

  // list pages hide their entries behind a Create button with a menu
  const create = page
    .locator("button[aria-haspopup=menu]")
    .filter({ hasText: /^\s*Create\s*$/ })
    .first();
  if (label !== "Create" && (await create.isVisible().catch(() => false))) {
    await create.click();
    await page.waitForTimeout(500);
    const inMenu = await firstVisible([menu]);
    if (inMenu) return inMenu;
    await page.keyboard.press("Escape");
  }

  // a step may skip opening the account actions menu
  const actions = page.locator('button[aria-label="Loan Account Actions"]');
  if (
    label !== "Loan Account Actions" &&
    (await actions.isVisible().catch(() => false))
  ) {
    await actions.click();
    await page.waitForTimeout(500);
    const inMenu = await firstVisible([menu]);
    if (inMenu) return inMenu;
    await page.keyboard.press("Escape");
  }
  return null;
}

async function screenLabels(page: Page): Promise<string[]> {
  const texts = await page
    .locator(
      "mat-label, label, [role=tab], .mat-mdc-menu-item, button, mat-step-header, th, h3"
    )
    .evaluateAll((els: HTMLElement[]) =>
      els
        .filter((el) => el.offsetParent)
        .map((el) => el.innerText.replace(/\s+/g, " ").replace(/\*$/, "").trim())
    )
    .catch(() => [] as string[]);
  return [...new Set(texts.filter((t) => t.length > 1 && t.length < 80))];
}

const words = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2)
  );

function closest(name: string, labels: string[]): string | null {
  const target = words(name);
  let best: { label: string; score: number } | null = null;
  for (const label of labels) {
    const other = words(label);
    const shared = [...target].filter((w) => other.has(w)).length;
    const score = shared / Math.max(target.size, other.size, 1);
    if (shared && (!best || score > best.score)) best = { label, score };
  }
  return best && best.score >= 0.4 ? best.label : null;
}

async function describeMissing(page: Page, name: string): Promise<string> {
  const labels = await screenLabels(page);
  const near = closest(name, labels);
  return near
    ? `"${name}" not found, the app says "${near}"`
    : `"${name}" not found; on screen: ${labels.slice(0, 8).join(", ")}`;
}

/** Marks the elements with numbered badges (1, 2, ... in table order); one element gets an outline instead. */
/** `rows` are the table row numbers of the elements, so a badge always matches its row even when a field is missing from the screen. */
async function mark(locators: Locator[], rows: number[] = locators.map((_, i) => i + 1)) {
  const numbered = locators.length > 1;
  for (const [i, locator] of locators.entries())
    await locator
      .evaluate(
        (el: HTMLElement, { color, n }: { color: string; n: number }) => {
          const target =
            el.closest<HTMLElement>(
              "mat-form-field, mat-checkbox, mat-slide-toggle, mat-radio-group, th, td, .mat-mdc-menu-item, mat-step-header, a, button"
            ) ?? el;
          target.setAttribute("data-ui-shot", "1");
          if (!n) {
            target.style.outline = `2px solid ${color}`;
            target.style.outlineOffset = "2px";
            return;
          }
          if (getComputedStyle(target).position === "static")
            target.style.position = "relative";
          const badge = document.createElement("span");
          badge.setAttribute("data-ui-badge", "1");
          badge.textContent = String(n);
          // a dialog clips anything above its content, so there the badge sits at the field's left middle
          const where = target.closest("mat-dialog-container, .mat-mdc-dialog-container")
            ? "top:50%;left:-14px;transform:translateY(-50%)"
            : "top:-10px;left:-10px";
          badge.style.cssText = `position:absolute;${where};z-index:9999;width:22px;height:22px;border-radius:50%;background:${color};color:#fff;font:600 12px/22px Roboto,Arial,sans-serif;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.3)`;
          target.appendChild(badge);
        },
        { color: HIGHLIGHT, n: numbered ? rows[i]! : 0 }
      )
      .catch(() => {});
}

async function clearMarks(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll("[data-ui-badge]").forEach((el) => el.remove());
    document.querySelectorAll<HTMLElement>("[data-ui-shot]").forEach((el) => {
      el.style.outline = "";
      el.removeAttribute("data-ui-shot");
    });
  });
}

/** Screenshot cropped to the card, form step or menu holding the marked elements. */
async function shoot(page: Page, file: string) {
  // dialogs grow in with an animation; measuring before it ends crops the top off
  await page.waitForTimeout(500);
  const height = await page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>("[data-ui-shot]")];
    const wrap = els.map(
      (e) =>
        [
          ".mat-mdc-menu-panel",
          "mat-dialog-container, .mat-mdc-dialog-container",
          "mat-card",
          ".mat-step",
          "form",
        ]
          .map((s) => e.closest<HTMLElement>(s))
          .find(Boolean) ?? e
    );
    // a very long form is cropped to the marked fields, not the whole card
    const tall = Math.max(...wrap.map((b) => b.getBoundingClientRect().height)) > 1100;
    // a stray match far down the form must not stretch the crop over the whole page
    const top = Math.min(...els.map((e) => e.getBoundingClientRect().top));
    const boxes = tall
      ? els.filter((e) => e.getBoundingClientRect().top < top + 1200)
      : wrap;
    const rects = boxes.map((b) => b.getBoundingClientRect());
    return rects.length
      ? Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top))
      : 0;
  });
  if (height > VIEWPORT.height - 120)
    await page.setViewportSize({
      width: VIEWPORT.width,
      height: Math.min(3000, Math.ceil(height) + 200),
    });
  const clip = await page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>("[data-ui-shot]")];
    if (!els.length) return null;
    const wrap = els.map(
      (e) =>
        [
          ".mat-mdc-menu-panel",
          "mat-dialog-container, .mat-mdc-dialog-container",
          "mat-card",
          ".mat-step",
          "form",
        ]
          .map((s) => e.closest<HTMLElement>(s))
          .find(Boolean) ?? e
    );
    // a very long form is cropped to the marked fields, not the whole card
    const tall = Math.max(...wrap.map((b) => b.getBoundingClientRect().height)) > 1100;
    // a stray match far down the form must not stretch the crop over the whole page
    const top = Math.min(...els.map((e) => e.getBoundingClientRect().top));
    const boxes = tall
      ? els.filter((e) => e.getBoundingClientRect().top < top + 1200)
      : wrap;
    // a menu item also shows the button that opened it
    const trigger = document.querySelector<HTMLElement>(
      ".mat-mdc-menu-trigger[aria-expanded=true]"
    );
    if (trigger && boxes.some((b) => b.matches(".mat-mdc-menu-panel")))
      boxes.push(trigger);
    // a dialog sits fixed over the page; scrolling would only move its content under its own title
    if (!boxes[0]!.matches("mat-dialog-container, .mat-mdc-dialog-container"))
      boxes[0]!.scrollIntoView({ block: "start" });
    // badges sit 10px above their field; leave room so the top ones are not cut
    (
      document.querySelector("mat-sidenav-content") ?? document.scrollingElement
    )?.scrollBy(0, -40);
    const boxRects = boxes.map((b) => b.getBoundingClientRect());
    const low = Math.min(...boxRects.map((r) => r.top)) - 30;
    const high = Math.max(...boxRects.map((r) => r.bottom));
    const badges = [...document.querySelectorAll<HTMLElement>("[data-ui-badge]")]
      .map((b) => b.getBoundingClientRect())
      .filter((r) => r.top >= low && r.top <= high);
    const rects = [...boxRects, ...badges];
    const pad = 12; // room for the badges, not for the page title above the card
    const x = Math.max(0, Math.min(...rects.map((r) => r.left)) - pad);
    const y = Math.max(0, Math.min(...rects.map((r) => r.top)) - pad);
    return {
      x,
      y,
      width: Math.min(innerWidth, Math.max(...rects.map((r) => r.right)) + pad) - x,
      height: Math.min(innerHeight, Math.max(...rects.map((r) => r.bottom)) + pad) - y,
    };
  });
  await page.waitForTimeout(300);
  await page.screenshot({
    path: file,
    ...(clip && clip.width > 50 && clip.height > 50 ? { clip } : {}),
  });
  await page.setViewportSize(VIEWPORT);
  await finish(file);
}

/** Same width and a thin border on every image. */
async function finish(file: string) {
  const shot = await sharp(file)
    .resize({ width: 1600, withoutEnlargement: true })
    .png()
    .toBuffer();
  const { width = 0, height = 0 } = await sharp(shot).metadata();
  // soft frame, rounded corners and a hairline border, like a product doc site
  const r = 16;
  const pad = 32;
  const round = Buffer.from(
    `<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${r}" fill="#fff"/></svg>`
  );
  const rounded = await sharp(shot)
    .composite([{ input: round, blend: "dest-in" }])
    .png()
    .toBuffer();
  const W = width + pad * 2;
  const H = height + pad * 2;
  const border = Buffer.from(
    `<svg width="${W}" height="${H}"><rect x="${pad - 0.5}" y="${pad - 0.5}" width="${width + 1}" height="${height + 1}" rx="${r}" fill="none" stroke="#d0d7de" stroke-width="2"/></svg>`
  );
  const out = await sharp({
    create: { width: W, height: H, channels: 4, background: "#f6f8fa" },
  })
    .composite([{ input: rounded, left: pad, top: pad }, { input: border }])
    .png()
    .toBuffer();
  writeFileSync(file, out);
}

/**
 * True when an earlier block already showed this: the same app screen (route
 * without ids) with the same marked fields, or the same menu entry. Pixels are
 * not compared: different forms with the same layout look alike.
 */
const seen = new Set<string>();
async function shownBefore(page: Page, what: string): Promise<boolean> {
  const route = await page.evaluate(() =>
    location.hash.replace(/\?.*$/, "").replace(/\d+/g, "N")
  );
  const key = `${route}|${what}`;
  if (seen.has(key)) return true;
  seen.add(key);
  return false;
}

/** Ticks the unchecked options the table lists, since they reveal the fields below them. */
async function revealFields(page: Page, fields: string[]) {
  // the new loan form shows most fields only after a product is chosen
  const product = page.locator("mat-select[formcontrolname=productId]").first();
  if (
    (await product.isVisible().catch(() => false)) &&
    !(await product.innerText()).trim()
  ) {
    await product.click();
    const known = data.products.filter((p) => !p.workingCapital).map((p) => p.name);
    const options = page.locator("mat-option");
    const names = (await options.allInnerTexts()).map((t) => t.split("\n")[0]!.trim());
    const wanted = names.findIndex((name) => known.includes(name));
    await options.nth(wanted >= 0 ? wanted : 1).click();
    await settle(page);
  }

  // accrual settings only show for accrual-based accounting
  const accrual = page.getByRole("radio", { name: /accrual.*periodic/i }).first();
  if (
    fields.some((field) => /accrual/i.test(field)) &&
    (await accrual.isVisible().catch(() => false))
  ) {
    await accrual.check({ force: true }).catch(() => {});
    await page.waitForTimeout(400);
  }
  for (const field of fields) {
    const label = new RegExp(`^\\s*${escape(field)}\\s*$`, "i");
    const option = page
      .locator("mat-checkbox, mat-slide-toggle")
      .filter({ hasText: label })
      .first();
    if (!(await option.isVisible().catch(() => false))) continue;
    if (
      (await option
        .locator("input")
        .first()
        .isChecked()
        .catch(() => true)) === false
    ) {
      await option
        .locator("input")
        .first()
        .check({ force: true })
        .catch(() => {});
      await page.waitForTimeout(400);
    }
  }
}

async function findField(page: Page, field: string): Promise<Locator | null> {
  const label = new RegExp(`^\\s*${escape(field)}\\s*\\*?\\s*$`, "i");
  return firstVisible([
    page
      .locator(
        "mat-label, label, .mdc-label, mat-checkbox, mat-slide-toggle, h3, h4, .mat-mdc-tab"
      )
      .filter({ hasText: label }),
    // a column header of a list is not a form field
    page.getByText(label).filter({ hasNot: page.locator("xpath=ancestor-or-self::th") }),
  ]);
}

interface Candidate {
  name: string;
  start: (page: Page) => Promise<void>;
}

type Plan = { candidates: Candidate[]; skip: number };

function plan(block: Block, data: Fixtures): Plan {
  const [first = "", second = ""] = block.steps;
  const wantsWc =
    /working capital/i.test(block.steps.join(" ")) ||
    block.page.startsWith("working-capital");

  if (/\*\*Clients\*\*/.test(first) && /Loan Accounts/.test(second)) {
    const needsPending = /Withdrawn by Client|Attach Loan Originator|Reject/.test(
      block.steps.join(" ")
    );
    const text = block.steps.join(" ");
    // a written-off loan offers almost nothing else, so it is only used where it is needed
    const needs = /Recovery Payment/.test(text)
      ? "writtenOff"
      : /Breach Actions|Breach Schedule/.test(text)
        ? "breach"
        : undefined;
    const rank = (l: LoanFixture) =>
      Number(l.workingCapital === wantsWc) +
      (needsPending && l.pending ? 2 : 0) -
      (!needsPending && l.pending ? 2 : 0) +
      (needs && l.state === needs ? 3 : 0) -
      (l.state === "writtenOff" && needs !== "writtenOff" ? 3 : 0);
    const loans = [...data.loans].sort((a, b) => rank(b) - rank(a));
    return {
      skip: 2,
      candidates: loans.map((loan) => ({
        name: `loan ${loan.accountNo} (${loan.productName})`,
        start: async (page) => {
          await go(page, `#/clients/${loan.clientId}/general`);
          // closed loans (written off) are listed only with Show Closed Accounts on
          if (loan.state === "writtenOff") {
            await page.getByText("Show Closed Accounts", { exact: true }).first().click();
            await settle(page);
          }
          const row = page
            .locator("mat-card, tr, .account-row, div")
            .filter({ hasText: loan.accountNo })
            .filter({ hasText: loan.productName })
            .last();
          await row.getByText(loan.accountNo, { exact: true }).first().click();
          await settle(page);
        },
      })),
    };
  }
  if (/\*\*Clients\*\*/.test(first))
    return {
      skip: 1,
      candidates: [
        {
          name: "client",
          start: (page) => go(page, `#/clients/${data.clientId}/general`),
        },
      ],
    };
  if (
    /\*\*Loan Products\*\*/.test(first) &&
    /existing product and select \*\*Edit\*\*/.test(second)
  ) {
    const wc = /Working Capital/.test(second);
    return {
      skip: 2,
      candidates: data.products
        .filter((p) => p.workingCapital === wc)
        .map((product) => ({
          name: `product ${product.name}`,
          start: async (page) => {
            await go(
              page,
              `#/products/loan-products/${product.id}/general?productType=${wc ? "working-capital" : "loan"}`
            );
            const edit = await findLabel(page, "Edit");
            if (!edit) throw new Error("no Edit button");
            await edit.click();
            await settle(page);
          },
        })),
    };
  }
  if (/\*\*Loan Products\*\*/.test(first))
    return {
      skip: 1,
      candidates: [
        { name: "loan products", start: (page) => go(page, "#/products/loan-products") },
      ],
    };
  if (/\*\*Admin\*\* > \*\*Products\*\*/.test(first))
    return {
      skip: 1,
      candidates: [{ name: "products", start: (page) => go(page, "#/products") }],
    };
  return { skip: 0, candidates: [{ name: "home", start: (page) => go(page, "#/home") }] };
}

const isFinal = (step: string) => /described below/.test(step);
const opensMenuOnly = (step: string) =>
  /☰/.test(step) && !/select/i.test(step.split("☰")[1] ?? "");

interface Shot {
  /** Index of the step the image belongs under; -1 for the screen image after the list. */
  step: number;
  file: string;
  alt: string;
}

interface Result {
  block: Block;
  shots: Shot[];
  problem?: string;
  via?: string;
  fieldsFound?: number;
  /** Table rows (1-based) that carry a badge in the screen image. */
  rows?: number[];
  /** Why a block that replayed fine has no screen image. */
  note?: string;
  /** Documented fields missing from the screen, with the closest label the app has. */
  differs?: string[];
}

async function openFirstTransaction(page: Page) {
  const tab = await findLabel(page, "Transactions");
  if (!tab) throw new Error(await describeMissing(page, "Transactions"));
  await tab.click();
  await settle(page);
  const rows = page.locator("tr.mat-mdc-row");
  const repayment = rows.filter({ hasText: /repayment/i }).first();
  await (
    (await repayment.isVisible().catch(() => false)) ? repayment : rows.first()
  ).click();
  await settle(page);
}

/** Clicks the step's labels in order; returns the label clicked last (for "A or B", the one that was there). */
async function clickStep(page: Page, step: string): Promise<string | undefined> {
  // "Open the **Transactions** tab and select the repayment ..." opens one transaction
  if (/\*\*View Transaction\*\*|\*\*Transactions\*\* tab and select/.test(step)) {
    await openFirstTransaction(page);
    return "View Transaction";
  }
  if (/☰/.test(step)) {
    const menu = /client/i.test(step)
      ? page.locator('button[aria-label="Client actions"]')
      : page.locator('button[aria-label="Loan Account Actions"]');
    await menu.first().click();
    await page.waitForTimeout(500);
  }
  const labels = bold(step);
  const alternatives = /\*\* or \*\*/.test(step); // "Select **A** or **B**"
  let clicked: string | undefined;
  for (const label of labels) {
    if (/☰/.test(step) && /Actions/.test(label)) continue;
    const target = await findLabel(page, label);
    if (!target) {
      if (alternatives) continue;
      throw new Error(await describeMissing(page, label));
    }
    await target.click();
    await settle(page);
    clicked = label;
    if (alternatives) return clicked;
  }
  return clicked;
}

async function targetOf(page: Page, step: string): Promise<Locator | null> {
  if (/☰/.test(step) && !bold(step).some((l) => !/Actions/.test(l))) return null;
  const labels = bold(step).filter((l) => !/Actions/.test(l));
  if (!labels.length) return null;
  // "**More** > **Write Off**" shows Write Off (found by opening the submenu); "**A** or **B**" shows A
  return findLabel(
    page,
    /\*\* or \*\*/.test(step) ? labels[0]! : labels[labels.length - 1]!
  );
}

async function replay(
  page: Page,
  block: Block,
  candidate: Candidate,
  skip: number,
  out?: string,
  diagnose = false
) {
  const name = `${block.page.replace("/", "-")}-${block.index}`;
  const shots: Shot[] = [];
  await page.setViewportSize(VIEWPORT);
  await candidate.start(page);
  const lastNav = block.steps.findLastIndex(
    (s, i) => i >= skip && !isFinal(s) && !opensMenuOnly(s)
  );
  let screenName: string | undefined;
  for (let i = skip; i < block.steps.length; i++) {
    const step = block.steps[i]!;
    if (isFinal(step)) break;
    if (out && i === lastNav) {
      const target = await targetOf(page, step);
      // a visible button needs no picture; a menu entry is hidden until the menu opens
      const inMenu = await target
        ?.evaluate((el) => !!el.closest(".mat-mdc-menu-panel"))
        .catch(() => false);
      // the entry actually outlined, not "A > B" for a step that offers "A or B"
      const entry =
        ((await target?.innerText().catch(() => "")) ?? "").trim() ||
        bold(step)
          .filter((l) => !/Actions/.test(l))
          .join(" > ");
      if (target && inMenu && !(await shownBefore(page, `menu:${entry}`))) {
        await mark([target]);
        const file = `${name}-step${i + 1}.png`;
        await shoot(page, path.join(out, file));
        await clearMarks(page);
        // "Select **Create** > **X**" opens the Create menu; a step after the ☰ button uses the actions menu
        const opener = bold(step).filter((l) => !/Actions/.test(l));
        const menuName =
          opener.length > 1 && opener[0] !== "More"
            ? `${opener[0]} menu`
            : "actions menu";
        shots.push({ step: i, file, alt: `${entry} in the ${menuName}` });
      }
      // finding the entry may have opened its menu; its overlay would block the step's own clicks
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
    const clicked = await clickStep(page, step);
    if (i === lastNav) screenName = clicked;
  }
  await revealFields(page, block.fields);
  const found: Locator[] = [];
  const foundRows: number[] = [];
  const missing: string[] = [];
  // a lazily loaded form can render after the page settles; look again before giving up
  for (let attempt = 0; attempt < 3 && (attempt === 0 || !found.length); attempt++) {
    if (attempt) await page.waitForTimeout(1500);
    found.length = foundRows.length = missing.length = 0;
    for (const [row, field] of block.fields.entries()) {
      const f = await findField(page, field);
      // a match with no visible text would get an invisible badge
      if (f && (await f.innerText().catch(() => "")).trim()) {
        found.push(f);
        foundRows.push(row + 1);
      } else missing.push(field);
    }
  }
  const differs =
    out || diagnose
      ? await Promise.all(missing.map((field) => describeMissing(page, field)))
      : [];
  const marked = foundRows
    .slice(0, MAX_BADGES)
    .map((row) => block.fields[row - 1]!.toLowerCase());
  // a screen picture must point at something the text describes; a bare page proves nothing
  if (
    out &&
    found.length &&
    !(await shownBefore(page, `screen:${marked.sort().join(",")}`))
  ) {
    // badges run 1, 2, 3 ... in table order; the table's # column repeats the same numbers
    await mark(found.slice(0, MAX_BADGES));
    const file = `${name}-screen.png`;
    await shoot(page, path.join(out, file));
    await clearMarks(page);
    const screen =
      screenName ??
      bold(block.steps[lastNav] ?? "")
        .filter((l) => !/Actions/.test(l))
        .pop();
    shots.push({ step: -1, file, alt: screen ? `The ${screen} screen` : block.heading });
  }
  const note = !found.length
    ? "no documented field on the screen"
    : shots.some((s) => s.step < 0)
      ? undefined
      : "same screen as an earlier block";
  return {
    found: found.length,
    shots,
    differs,
    note,
    rows: found.length > 1 ? foundRows.slice(0, MAX_BADGES) : [],
  };
}

/**
 * Tries each candidate (loan or product) and keeps the one whose screen shows
 * the most documented fields; the block is skipped when under half (at most 5) show.
 */
async function runBlock(
  page: Page,
  block: Block,
  data: Fixtures,
  out: string
): Promise<Result> {
  const { candidates, skip } = plan(block, data);
  let best: { candidate: Candidate; found: number; differs: string[] } | null = null;
  let problem = "";
  for (const candidate of candidates) {
    try {
      const { found, differs } = await replay(
        page,
        block,
        candidate,
        skip,
        undefined,
        true
      );
      if (!best || found > best.found) best = { candidate, found, differs };
      if (found === block.fields.length) break;
    } catch (error) {
      problem ||= `${candidate.name}: ${firstLine(error)}`;
    }
  }
  if (!best) return { block, shots: [], problem };
  const via = best.candidate.name;
  if (block.fields.length && best.found < Math.min(Math.ceil(block.fields.length / 2), 5))
    return {
      block,
      shots: [],
      via,
      problem: `only ${best.found}/${block.fields.length} fields on the screen: ${best.differs.join("; ")}`,
    };
  try {
    const { found, shots, differs, rows, note } = await replay(
      page,
      block,
      best.candidate,
      skip,
      out
    );
    return { block, shots, via, fieldsFound: found, differs, rows, note };
  } catch (error) {
    return { block, shots: [], via, problem: firstLine(error) };
  }
}

const removeMdShots = (text: string) =>
  text
    .split("\n")
    .filter((line) => !line.includes(`"${SHOT_TITLE}"`))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
const attr = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Removes a # column added by an earlier run. */
function dropNumberColumn(lines: string[]): string[] {
  let inside = false;
  return lines.map((line) => {
    if (/^\| # \| (Field|Button) \|/.test(line)) inside = true;
    else if (!line.startsWith("|")) inside = false;
    return inside ? line.replace(/^\|[^|]*(?=\|)/, "") : line;
  });
}

function insertMarkdown(file: string, results: Result[], prefix: string) {
  if (!existsSync(file)) return;
  const lines = dropNumberColumn(removeMdShots(readFileSync(file, "utf8")).split("\n"));
  const blocks = readBlocks("", lines);
  // a # column ties each badge in the image to its row in the field table
  for (const result of results) {
    const block = blocks[result.block.index - 1];
    if (!block || !result.rows?.length || !result.shots.some((s) => s.step < 0)) continue;
    let k = block.endLine + 1;
    while (k < lines.length && lines[k]!.trim() === "") k++;
    if (!/^\| (Field|Button) \|/.test(lines[k] ?? "")) continue;
    lines[k] = `| # ${lines[k]}`;
    lines[k + 1] = `| --- ${lines[k + 1]}`;
    for (
      let r = k + 2, row = 1;
      r < lines.length && lines[r]!.startsWith("|");
      r++, row++
    )
      lines[r] = `| ${result.rows.indexOf(row) + 1 || ""} ${lines[r]}`;
  }
  // insert from the bottom so earlier line numbers stay valid
  const inserts: { after: number; text: string[] }[] = [];
  for (const result of results) {
    const block = blocks[result.block.index - 1];
    if (!block) continue;
    for (const shot of result.shots) {
      const image = `<figure><img src="${prefix}${shot.file}" alt="${attr(shot.alt)}" title="${SHOT_TITLE}"><figcaption>${attr(shot.alt)}</figcaption></figure>`;
      if (shot.step >= 0)
        inserts.push({
          after: block.stepLines[shot.step]!,
          text: ["", `   ${image}`, ""],
        });
      else inserts.push({ after: block.endLine, text: ["", image] });
    }
  }
  inserts.sort((a, b) => b.after - a.after);
  for (const insert of inserts) lines.splice(insert.after + 1, 0, ...insert.text);
  writeFileSync(file, lines.join("\n").replace(/\n{3,}/g, "\n\n"));
}

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .trim();

function insertXml(file: string, results: Result[]) {
  if (!existsSync(file)) return;
  let xml = readFileSync(file, "utf8")
    .replace(/<table>[\s\S]*?<\/table>/g, (table) =>
      table.includes("<th>#</th>")
        ? table
            .replace(/<th>#<\/th>\s*/, "")
            .replace(/(<tr>\s*)<td>[^<]*<\/td>\s*/g, "$1")
        : table
    )
    .replace(
      new RegExp(
        `<p><ac:image ac:title="${SHOT_TITLE}"[^>]*>.*?</ac:image>(<br/><em>.*?</em>)?</p>`,
        "g"
      ),
      ""
    )
    .replace(
      new RegExp(
        `<br/><ac:image ac:title="${SHOT_TITLE}"[^>]*>.*?</ac:image>(<br/><em>.*?</em>)?`,
        "g"
      ),
      ""
    );
  const image = (shot: Shot) =>
    `<ac:image ac:title="${SHOT_TITLE}" ac:alt="${attr(shot.alt)}" ac:width="800"><ri:attachment ri:filename="${shot.file}"/></ac:image><br/><em>${attr(shot.alt)}</em>`;
  const lists = [...xml.matchAll(/<ol>([\s\S]*?)<\/ol>/g)];
  const edits: { at: number; remove: number; text: string }[] = [];
  for (const result of results) {
    const wanted = result.block.steps.map((s) => s.replace(/\*\*/g, ""));
    const list = lists.find((m) => {
      const items = [...m[1]!.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((li) =>
        plain(li[1]!)
      );
      return items.length === wanted.length && items.every((t, i) => t === wanted[i]);
    });
    if (!list) continue;
    const listEnd = list.index! + list[0].length;
    const after = xml.slice(listEnd).split("<h2>")[0]!;
    const table =
      result.rows?.length && result.shots.some((s) => s.step < 0)
        ? /<table>[\s\S]*?<\/table>/.exec(after)
        : null;
    if (table && /<th>(Field|Button)</.test(table[0])) {
      let row = 0;
      const numbered = table[0]
        .replace(/<th>(Field|Button)</, "<th>#</th>\n<th>$1<")
        .replace(/<tbody>[\s\S]*<\/tbody>/, (body) =>
          body.replace(
            /<tr>(\s*)<td>/g,
            (_m, space: string) =>
              `<tr>${space}<td>${result.rows!.indexOf(++row) + 1 || ""}</td>\n<td>`
          )
        );
      edits.push({ at: listEnd + table.index, remove: table[0].length, text: numbered });
    }
    const items = [...list[0].matchAll(/<\/li>/g)];
    for (const shot of result.shots) {
      if (shot.step >= 0) {
        const close = items[shot.step]!;
        edits.push({
          at: list.index! + close.index!,
          remove: 0,
          text: `<br/>${image(shot)}`,
        });
      } else
        edits.push({
          at: list.index! + list[0].length,
          remove: 0,
          text: `<p>${image(shot)}</p>`,
        });
    }
  }
  edits.sort((a, b) => b.at - a.at);
  for (const edit of edits)
    xml = xml.slice(0, edit.at) + edit.text + xml.slice(edit.at + edit.remove);
  writeFileSync(file, xml.replace(/<br\/>(?=<\/li>)/g, ""));
}

function copy(from: string, to: string) {
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, readFileSync(from));
}

const data = await fixtures();
const shotsDir = `${WORK}/images`;
mkdirSync(shotsDir, { recursive: true });

const pages = userPages().filter((p) => !only || p === only);
const browser = await chromium.launch({ headless: !headed });
const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2 });
await login(page);

const report: string[] = [];
for (const pageName of pages) {
  const gitbookFile = `${DOCS}/gitbook/user/${pageName}.md`;
  if (NO_IMAGES.has(pageName)) {
    // earlier images are removed and none are added
    insertMarkdown(gitbookFile, [], "../.gitbook/assets/");
    insertMarkdown(`${DOCS}/confluence/user/${pageName}.md`, [], "images/");
    insertXml(`${DOCS}/confluence/user/${pageName}.xml`, []);
    continue;
  }
  const blocks = readBlocks(
    pageName,
    dropNumberColumn(removeMdShots(readFileSync(gitbookFile, "utf8")).split("\n"))
  );
  if (!blocks.length) continue;
  const results: Result[] = [];
  for (const block of blocks) {
    const result = await runBlock(page, block, data, shotsDir);
    results.push(result);
    const status = result.shots.length
      ? `ok (${result.shots.length} images, ${result.via})`
      : result.problem
        ? `SKIPPED: ${result.problem}`
        : `no screen image (${result.note ?? "same screen as an earlier block"})`;
    console.log(`${pageName} #${block.index} ${block.heading}: ${status}`);
    report.push(
      `| ${pageName} | ${block.index} | ${block.heading} | ${result.shots.length ? "ok" : "skipped"} | ${result.via ?? ""} | ${result.problem ?? ""} | ${(result.differs ?? []).join("; ")} |`
    );
  }

  const dir = path.dirname(pageName);
  for (const result of results)
    for (const shot of result.shots) {
      const source = path.join(shotsDir, shot.file);
      copy(source, `${DOCS}/gitbook/user/.gitbook/assets/${shot.file}`);
      copy(source, `${DOCS}/confluence/user/${dir}/images/${shot.file}`);
    }
  insertMarkdown(gitbookFile, results, "../.gitbook/assets/");
  insertMarkdown(`${DOCS}/confluence/user/${pageName}.md`, results, "images/");
  insertXml(`${DOCS}/confluence/user/${pageName}.xml`, results);
}
await browser.close();

writeFileSync(
  `${WORK}/report.md`,
  [
    "| Page | Block | Heading | Result | Shown with | Problem | Doc differs from the app |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...report,
  ].join("\n") + "\n"
);
console.log(`\nReport: ${WORK}/report.md`);
