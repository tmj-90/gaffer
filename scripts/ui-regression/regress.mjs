/* global document, window, getComputedStyle */
/* eslint-disable @typescript-eslint/no-unused-expressions -- `cond ? ok(…) : bad(…)` is the assertion idiom of this harness */
// UI regression against a LIVE Gaffer dashboard with the stub worker wired in.
// Driven by scripts/ui-regression/run.sh — see its header for setup. Env:
//   BASE   dashboard origin (default http://127.0.0.1:8797)
//   TOKEN  the dashboard bearer token ($GAFFER_DATA/dashboard-token)
//   REPO_PATH  the sample repo to onboard      OUT  screenshot/results dir
// Flows: login → overview → onboard repo → create ticket → mark ready → poll for
// work (stub delivery) → review + approve → merge → done → suggest work (product
// owner) → every view renders → SSE live refresh. Captures console errors + failed
// requests + screenshots. Exits 1 on any hard failure.
import { execFileSync } from "node:child_process";
import {
  writeFileSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  existsSync,
  statSync,
  realpathSync,
} from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";

// playwright-core is resolved with CommonJS rules (NOT a bare ESM import) so the
// copy run.sh installs under $UI_REGRESS_OUT/node_modules is found: ESM ignores
// NODE_PATH, so a bare `import "playwright-core"` only works when the package is
// already in the repo's node_modules.
const requireFrom = createRequire(
  path.join(process.env.PW_CORE_ROOT || process.cwd(), "package.json"),
);
const { chromium } = requireFrom("playwright-core");
// axe-core (WCAG 2.1 A/AA audit) is injected as an init script — CSP is
// `script-src 'self'`, so an inline <script> would be refused; init scripts run
// through the driver before the page's own and are not subject to the page CSP.
const AXE_SOURCE = (() => {
  try {
    return readFileSync(requireFrom.resolve("axe-core/axe.min.js"), "utf8");
  } catch {
    return null;
  }
})();

const BASE = process.env.BASE ?? "http://127.0.0.1:8797";
const TOKEN = process.env.TOKEN;
const REPO_PATH = process.env.REPO_PATH;
const OUT = process.env.OUT ?? "./shots";
mkdirSync(OUT, { recursive: true });

const RUN_TAG = `run-${Date.now().toString(36)}`;
const results = [];
const RUN_STARTED_MS = Date.now();
const consoleErrors = [];
const failedRequests = [];
const ok = (m) => {
  results.push(["ok", m]);
  console.log("  ok   " + m);
};
const bad = (m) => {
  results.push(["FAIL", m]);
  console.log("  FAIL " + m);
};
const note = (m) => {
  results.push(["note", m]);
  console.log("  note " + m);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      authorization: "Bearer " + TOKEN,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const parse = () => {
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return { raw: text };
    }
  };
  return { status: res.status, json: parse() };
}

/** Every ticket row: GET /tickets answers a page (500 rows unless `limit`); follow next_offset. */
async function allTicketRows() {
  const out = [];
  let offset = 0;
  for (let guard = 0; guard < 1000; guard++) {
    const r = (await api("GET", `/tickets?limit=1000&offset=${offset}`)).json;
    const rows = Array.isArray(r) ? r : (r && r.tickets) || [];
    for (const t of rows) if (!out.some((x) => x.id === t.id)) out.push(t);
    if (Array.isArray(r) || !r || r.next_offset == null || !rows.length) break;
    offset = r.next_offset;
  }
  return out;
}
async function waitFor(fn, label, ms = 60000, every = 1000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${label}`);
    await sleep(every);
  }
}
let shotN = 0;
async function shot(page, name) {
  shotN += 1;
  await page.screenshot({
    path: `${OUT}/${String(shotN).padStart(2, "0")}-${name}.png`,
    fullPage: true,
  });
}

// WCAG 2.1 A + AA audit of the rendered view. critical/serious violations fail the
// run; moderate/minor are notes. axe reports colour contrast it cannot compute
// (text over a pseudo-element or an image) as "incomplete" rather than failing,
// which let 1.8:1 chips through at desktop width (axe-gate-blind-contrast). So:
// decorative ::before/::after are neutralised for the audit, and more than a
// small budget of incomplete colour-contrast nodes fails too, naming them.
const CONTRAST_INCOMPLETE_BUDGET = 3;
async function auditA11y(pg, v, width) {
  // Inject axe into THIS document. Hash routing keeps one document alive, so an
  // init script (new documents only) never lands; a string evaluate runs as an
  // indirect eval in the page's global scope, is not subject to the page CSP, and
  // defines `axe` once.
  if (!(await pg.evaluate(() => typeof globalThis.axe !== "undefined"))) {
    await pg.evaluate(AXE_SOURCE);
  }
  const res = await pg
    .evaluate(async () => {
      const neutral = document.createElement("style");
      neutral.textContent = "*::before,*::after{content:none!important}";
      document.head.appendChild(neutral);
      try {
        // eslint-disable-next-line no-undef
        const r = await axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        });
        const violations = r.violations.map((x) => {
          const n0 = x.nodes[0];
          const data = n0?.any?.[0]?.data ?? n0?.all?.[0]?.data ?? null;
          const detail =
            data && typeof data === "object" && "contrastRatio" in data
              ? ` fg=${data.fgColor} bg=${data.bgColor} ratio=${data.contrastRatio} need=${data.expectedContrastRatio}`
              : "";
          return {
            id: x.id,
            impact: x.impact,
            nodes: x.nodes.length,
            sample: `${n0?.target?.[0] ?? ""}${detail}`,
          };
        });
        // Count what axe could not measure because of what is BEHIND the text
        // (pseudo-elements, images, gradients, overlap). Content it declines to
        // judge as text (a lone "·", "✓" or badge letter) and SVG chart text (its
        // <svg> is an image to axe; chart text uses the ink tokens) are not budgeted.
        const inc = r.incomplete.find((x) => x.id === "color-contrast");
        const incomplete = inc
          ? inc.nodes
              .filter((n) => {
                const key = n.any?.[0]?.data?.messageKey;
                if (key === "shortTextContent" || key === "nonBmp") return false;
                const el = document.querySelector(String(n.target?.[0] ?? ""));
                return !(el && el.closest && el.closest("svg"));
              })
              .map((n) => String(n.target?.[0] ?? ""))
          : [];
        return { violations, incomplete };
      } finally {
        neutral.remove();
      }
    })
    .catch((e) => ({
      violations: [{ id: "axe-run-failed", impact: "serious", nodes: 0, sample: String(e) }],
      incomplete: [],
    }));
  const serious = res.violations.filter((x) => x.impact === "critical" || x.impact === "serious");
  const minor = res.violations.filter((x) => !(x.impact === "critical" || x.impact === "serious"));
  const fmt = (xs) => xs.map((x) => `${x.id}[${x.impact}]×${x.nodes} @${x.sample}`).join("; ");
  const tag = `${v}@${width}`;
  serious.length
    ? bad(`a11y '${tag}': ${fmt(serious)}`)
    : ok(
        `a11y '${tag}': no critical/serious WCAG 2.1 A/AA violations${minor.length ? ` (${minor.length} moderate/minor)` : ""}`,
      );
  if (minor.length) note(`a11y '${tag}' moderate/minor: ${fmt(minor)}`);
  if (res.incomplete.length > CONTRAST_INCOMPLETE_BUDGET)
    bad(
      `a11y '${tag}': ${res.incomplete.length} text nodes' contrast could not be measured (budget ${CONTRAST_INCOMPLETE_BUDGET}): ${res.incomplete.slice(0, 6).join(", ")}`,
    );
  else if (res.incomplete.length)
    note(`a11y '${tag}': contrast unmeasured for ${res.incomplete.join(", ")}`);
}

// Browser: PLAYWRIGHT_CHROMIUM=<path to a chrome/chromium binary> (e.g. from `npx playwright install chromium`
// or a system Chromium); with no path playwright-core's default channel resolution is used.
const launchOpts = { args: ["--no-sandbox"] };
if (process.env.PLAYWRIGHT_CHROMIUM) launchOpts.executablePath = process.env.PLAYWRIGHT_CHROMIUM;
const browser = await chromium.launch(launchOpts);
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
const page = await ctx.newPage();
// The dashboard pulls Google Fonts (external, blocked by this sandbox's proxy CA) — abort it so
// the run isn't skewed; noted separately as an observation for a local-first product.
await page.route("https://fonts.googleapis.com/**", (r) => r.abort());
await page.route("https://fonts.gstatic.com/**", (r) => r.abort());
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => consoleErrors.push("pageerror: " + err.message));
page.on("requestfailed", (req) => {
  if (!/fonts\.g/.test(req.url()))
    failedRequests.push(`${req.method()} ${req.url()} :: ${req.failure()?.errorText}`);
});
page.on("response", (res) => {
  if (res.status() >= 400 && !res.url().includes("/api/memory/"))
    failedRequests.push(`${res.request().method()} ${res.url()} → ${res.status()}`);
});

try {
  // ── 1. login via ?token= (the documented first-run path) ──────────────────
  await page.goto(`${BASE}/?token=${TOKEN}`, { waitUntil: "load" });
  await page.waitForSelector("#app", { timeout: 15000 });
  const url1 = page.url();
  url1.includes("token=")
    ? bad(`token still in URL after adoption: ${url1}`)
    : ok("token adopted from ?token= and scrubbed from the URL");
  await page.waitForFunction(
    () => document.querySelector("#app")?.textContent?.length > 200,
    null,
    { timeout: 15000 },
  );
  const overviewText = await page.textContent("#app");
  /production board/i.test(
    (await page.getAttribute(".prod-board", "aria-label").catch(() => "")) || "",
  ) &&
  (await page.locator(".fx-scene svg.fx-svg").count()) === 1 &&
  /needs you/i.test(overviewText)
    ? ok("the home renders the production board, the factory and the needs-you rail")
    : bad("Overview did not render metrics: " + overviewText.slice(0, 200));
  await shot(page, "overview-empty");

  // ── 2. onboard the sample repo from the Memory view ───────────────────────
  await page.goto(`${BASE}/#/memory`, { waitUntil: "load" });
  await sleep(700);
  await page.click('button:has-text("Onboard a repo")');
  await page.waitForSelector('input[name="onboard-path"]', { timeout: 15000 });
  ok("Memory view: 'Onboard a repo' opens the onboard sheet");
  await page.fill('input[name="onboard-path"]', REPO_PATH);
  await page.click('.sheet.open button[type="submit"]:has-text("Onboard")');
  ok("Memory view: onboard form submitted for " + REPO_PATH);
  const repo = await waitFor(
    async () => {
      const r = await api("GET", "/repositories");
      return (r.json.repositories || []).find(
        (x) => x.local_path === REPO_PATH || x.name === "taskflow-mini",
      );
    },
    "repo registered by onboard",
    120000,
    2000,
  );
  ok(`repo registered via onboard: ${repo.name} (default_branch=${repo.default_branch})`);
  // Digest lands via the memory CLI; the model analysis is a stub here, so accept either a digest or the honest empty state.
  await page.goto(`${BASE}/#/memory`, { waitUntil: "load" });
  await sleep(1500);
  await shot(page, "memory-after-onboard");
  const memText = await page.textContent("#app");
  /taskflow-mini/i.test(memText)
    ? ok("Memory view lists the onboarded repo")
    : bad("Memory view does not list taskflow-mini");

  // ── 2b. ratify a lore DRAFT from the Memory view (run.sh seeded one for taskflow-mini) ──
  // Drafts used to be approvable only with `memory review` in a terminal. The card's
  // status filter narrows to drafts, Approve POSTs /api/memory/lore/:id/approve
  // (the server runs the memory CLI), and the record comes back active.
  try {
    await page.goto(`${BASE}/#/memory/taskflow-mini`, { waitUntil: "load" });
    await page.waitForSelector("select.lore-filter-status", { timeout: 15000 });
    await page.selectOption("select.lore-filter-status", "draft");
    await page.waitForSelector(".lore-row[data-status='draft'] button.lore-approve", {
      timeout: 15000,
    });
    const draftRow = page.locator(".lore-row[data-status='draft']").first();
    const draftTitle = (await draftRow.locator(".lore-title").textContent()) || "";
    /UI regression draft/i.test(draftTitle)
      ? ok("Memory view: the seeded lore draft is listed under status=draft")
      : bad(`Memory view: unexpected draft row "${draftTitle}"`);
    await shot(page, "memory-lore-draft");
    await draftRow.locator("button.lore-approve").click();
    // The drafts-only page re-fetches and the row leaves it…
    await page.waitForFunction(
      () => !document.querySelector(".lore-row[data-status='draft'] button.lore-approve"),
      null,
      { timeout: 15000 },
    );
    ok("Memory view: Approve removed the draft from the drafts-only page");
    // …and the API now reports it active for that repo.
    const active = await waitFor(
      async () => {
        const r = await api("GET", "/api/memory/lore?repo=taskflow-mini&status=active");
        return (r.json.lore || []).find((l) => /UI regression draft/i.test(l.title || ""));
      },
      "approved lore is active",
      15000,
      500,
    );
    active && active.status === "active"
      ? ok(`lore draft approved from the dashboard → active (${active.id})`)
      : bad("approved lore did not come back active");
    await shot(page, "memory-lore-approved");
  } catch (e) {
    bad("Memory view lore ratification: " + (e && e.message ? e.message : String(e)));
  }

  // Set the repo's test/lint commands so the DoD gate has something to run (via UI if present).
  await page.goto(`${BASE}/#/repo/${encodeURIComponent(repo.id)}`, { waitUntil: "load" });
  await sleep(800);
  await shot(page, "repo-detail");
  const repoView = await page.textContent("#app");
  /taskflow-mini/.test(repoView) ? ok("Repo detail view renders") : bad("Repo detail view empty");
  const testCmdInput = await page.$('input[name="test_command"], input[placeholder*="test" i]');
  if (testCmdInput) {
    await testCmdInput.fill("npm test");
    const lintInput = await page.$('input[name="lint_command"], input[placeholder*="lint" i]');
    if (lintInput) await lintInput.fill("npm run lint");
    const save = await page.$('button:has-text("Save")');
    if (save) {
      await save.click();
      await sleep(800);
      ok("Repo detail: test/lint commands saved through the UI");
    } else note("Repo detail: found command inputs but no Save button — set via API");
  } else {
    note(
      "Repo detail view exposes no test/lint command inputs — setting gate commands via API (UI gap)",
    );
  }
  const after = (await api("GET", "/repositories")).json.repositories.find((x) => x.id === repo.id);
  if (!after.test_command) {
    const r = await api("PATCH", `/repos/${repo.id}`, {
      test_command: "npm test",
      lint_command: "npm run lint",
    });
    if (r.status >= 300) {
      const r2 = await api("POST", `/repos/${repo.id}/commands`, {
        test_command: "npm test",
        lint_command: "npm run lint",
      });
      r2.status < 300
        ? note("gate commands set via POST /repos/:id/commands")
        : note(
            `could not set gate commands via API (${r.status}/${r2.status}); DoD will run with no gates`,
          );
    } else note("gate commands set via PATCH /repos/:id");
  }

  // ── 3. create a ticket through the Create view ────────────────────────────
  await page.goto(`${BASE}/#/create`, { waitUntil: "load" });
  await page.waitForSelector('input[placeholder="Short, action-oriented title"]', {
    timeout: 15000,
  });
  await page.fill(
    'input[placeholder="Short, action-oriented title"]',
    `Add clearDone helper to the task list (${RUN_TAG})`,
  );
  // #/create now leads with Plan a build (its composer is the page's first textarea);
  // the single-ticket form is the "One ticket" section beside it.
  await page.fill(
    "#one-ticket textarea",
    "Users need to drop completed tasks. Add clearDone(list) with a unit test, and completeTask() must skip done tasks. Only the list owner has permission to clear it.",
  );
  // Create waits for a write repo: held (aria-disabled) and saying so before one is on.
  const createSel = '#one-ticket button:has-text("Create ticket")';
  (await page.getAttribute(createSel, "aria-disabled")) === "true" &&
  /Attach a write repo first/.test((await page.textContent("#one-ticket")) || "")
    ? ok("Create view: Create is held, and says so, until a write repo is attached")
    : bad("Create view: Create looks pressable with no write repo attached");
  // "Repos & scope": pick the repo in the "Add a repo…" select (access stays `write`) and press Add.
  const attached = await page.evaluate(() => {
    const sel = [...document.querySelectorAll("select")].find((s) =>
      [...s.options].some((o) => /taskflow-mini/.test(o.textContent || "")),
    );
    if (!sel) return false;
    const opt = [...sel.options].find((o) => /taskflow-mini/.test(o.textContent || ""));
    sel.value = opt.value;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  });
  if (attached) {
    await page.click('#one-ticket button:has-text("Add")');
    await sleep(400);
    const txt = await page.textContent("#app");
    /taskflow-mini/.test(txt) && !/No repos attached yet/.test(txt)
      ? ok("Create view: attached taskflow-mini (write) via the repo select + Add")
      : bad("Create view: Add did not attach the repo");
  } else note("Create view: 'Add a repo…' select does not list taskflow-mini");
  (await page.getAttribute(createSel, "aria-disabled")) === "false"
    ? ok("Create view: attaching the write repo released Create")
    : bad("Create view: Create is still held after attaching a write repo");
  await page.click(createSel);
  const ticket = await waitFor(
    async () => {
      const list = await allTicketRows();
      return list.find((t) => t.title.includes(RUN_TAG));
    },
    "ticket created",
    20000,
    500,
  );
  ok(`ticket #${ticket.number} created through the Create view (status=${ticket.status})`);
  await sleep(800);
  await shot(page, "ticket-created");

  // Guard A: a ticket needs ≥1 AC to be readied. Add an AC (with a machine check) via the ticket view if the UI offers it.
  await page.goto(`${BASE}/#/ticket/${ticket.id}`, { waitUntil: "load" });
  await sleep(800);
  const acInput = await page.$(
    'input[placeholder*="criterion" i], input[placeholder*="acceptance" i], textarea[placeholder*="criterion" i]',
  );
  if (acInput) {
    await acInput.fill("clearDone removes completed tasks and is covered by a test");
    const checkInput = await page.$('input[name="check_command"]');
    if (checkInput) {
      await checkInput.fill("npm test");
      ok("Ticket view: check command entered in the AC form (machine-checkable AC via UI)");
    } else note("Ticket view: no check-command input in the AC form");
    // The submit button of the AC form itself — the ticket view has other "Add …"
    // forms (attach repo) earlier in the DOM, so a text-only fallback hits the wrong one.
    const addAc = await page.$(
      'form:has(input[placeholder*="criterion" i]) button[type="submit"], button:has-text("Add AC")',
    );
    if (addAc) {
      await addAc.click();
      // The view re-renders asynchronously after the POST — wait for the AC to land
      // server-side before deciding whether the API fallback is needed.
      const landed = await waitFor(
        async () => {
          const v = (await api("GET", `/tickets/${ticket.id}`)).json;
          const list = v.acceptanceCriteria || v.acceptance_criteria || [];
          return list.length > 0 ? list : null;
        },
        "AC added via the ticket view",
        10000,
        300,
      ).catch(() => null);
      if (landed) {
        const withCheck = landed.find((a) => a.check_command);
        withCheck
          ? ok(
              `Ticket view: acceptance criterion added through the UI with check_command='${withCheck.check_command}'`,
            )
          : ok("Ticket view: acceptance criterion added through the UI (no check command carried)");
      } else bad("Ticket view: 'Add AC' did not create a criterion within 10s");
    } else note("Ticket view: AC input found but no Add button — added via API");
  } else note("Ticket view exposes no AC input — adding the acceptance criterion via API (UI gap)");
  const acs = (await api("GET", `/tickets/${ticket.id}`)).json;
  const acCount = (acs.acceptanceCriteria || acs.acceptance_criteria || []).length;
  if (acCount === 0) {
    const r = await api("POST", `/tickets/${ticket.id}/acceptance-criteria`, {
      text: "clearDone removes completed tasks and is covered by a test",
      check_command: "npm test",
    });
    r.status < 300
      ? note("machine-checkable AC (check_command: npm test) added via API")
      : bad(`could not add AC via API: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  }
  // Mark ready from the ticket view.
  await page.goto(`${BASE}/#/ticket/${ticket.id}`, { waitUntil: "load" });
  await sleep(600);
  const readyBtn = await page.$('button:has-text("Mark ready")');
  if (readyBtn) {
    await readyBtn.click();
    await sleep(1000);
    ok("Ticket view: 'Mark ready' clicked");
  } else {
    note("'Mark ready' button not visible on the ticket view — readying via API");
    await api("POST", `/tickets/${ticket.id}/ready`);
  }
  const readied = await waitFor(
    async () =>
      (await api("GET", `/tickets/${ticket.id}`)).json.ticket?.status === "ready" ? true : null,
    "ticket ready",
    15000,
    500,
  );
  readied && ok(`ticket #${ticket.number} is ready`);
  await shot(page, "ticket-ready");

  // ── 4. Poll for work: the Work view's button runs one tick with the stub agent ─
  await page.goto(`${BASE}/#/work`, { waitUntil: "load" });
  await page.waitForSelector('button:has-text("Poll for work")', { timeout: 15000 });
  await shot(page, "work-board-ready");
  await page.click('button:has-text("Poll for work")');
  // First live run: no dollar cap is set yet, so the poll asks for a daily budget
  // (prefilled $5) and saves it before firing — the runner refuses an uncapped live
  // tick (runner/lib/budget.sh gaffer_spend_cap_ok).
  const capSheet = await page
    .waitForSelector('.sheet.open:has-text("Set a daily budget")', { timeout: 8000 })
    .catch(() => null);
  if (capSheet) {
    const capVal = await page.inputValue("#spend-cap-usd");
    capVal === "5"
      ? ok("first poll: the daily-budget sheet opens, prefilled at $5")
      : bad(`daily-budget sheet prefilled '${capVal}', not 5`);
    await shot(page, "first-run-daily-budget");
    if (AXE_SOURCE) await auditA11y(page, "first-run-daily-budget", "1400");
    await page.click('button:has-text("Save and poll")');
    const capSaved = await waitFor(
      async () => {
        const rows = (await api("GET", "/api/settings")).json.settings || [];
        const r = rows.find((x) => x.key === "GAFFER_DAILY_BUDGET_USD");
        return r && Number(r.value) === 5 ? r : null;
      },
      "daily budget saved",
      10000,
      500,
    );
    capSaved && ok("first poll: GAFFER_DAILY_BUDGET_USD=5 saved to settings.json, then polled");
  } else bad("first poll with no dollar cap did not ask for a daily budget");
  ok("Work view: 'Poll for work' clicked (spawns one live tick)");
  const delivered = await waitFor(
    async () => {
      const t = (await api("GET", `/tickets/${ticket.id}`)).json.ticket;
      return ["in_review", "blocked", "refining", "ready_for_merge", "done", "paused"].includes(
        t?.status,
      )
        ? t
        : null;
    },
    "tick to finish",
    240000,
    3000,
  );
  if (delivered.status === "in_review")
    ok(`stub delivery landed in review (#${ticket.number} → in_review)`);
  else bad(`delivery ended in '${delivered.status}' instead of in_review`);
  const view = (await api("GET", `/tickets/${ticket.id}`)).json;
  const acRows = view.acceptanceCriteria || view.acceptance_criteria || [];
  const checked = acRows.find((a) => a.check_command);
  if (checked) {
    checked.status === "satisfied" && checked.verified_by === "runner:check"
      ? ok(
          `machine-checkable AC ran in the worktree and passed (verified_by=${checked.verified_by})`,
        )
      : bad(
          `checked AC not runner-verified: status=${checked.status} verified_by=${checked.verified_by}`,
        );
  }
  // Provenance: the runner recorded which model and which CLI ran the attempt, and the
  // ticket page's attempt history shows it.
  const runEv = (view.evidence || []).find((e) => {
    try {
      return e.evidence_type === "log" && JSON.parse(e.payload_json || "{}").kind === "agent_run";
    } catch {
      return false;
    }
  });
  runEv
    ? ok(`agent-run evidence recorded: ${runEv.summary}`)
    : bad("no agent-run evidence (model + CLI version) recorded for the delivery");
  // Only a runner-recorded row is provenance (the page ignores an agent's own claim).
  if (runEv)
    runEv.recorded_by_actor_type === "system"
      ? ok("agent-run evidence is recorded by the runner (system actor)")
      : bad(`agent-run evidence recorded by '${runEv.recorded_by_actor_type}', not the runner`);
  await page.goto(`${BASE}/#/ticket/${ticket.id}`, { waitUntil: "load" });
  const runLine = await page
    .waitForSelector(".attempt-run", { timeout: 15000 })
    .then((h) => h.textContent())
    .catch(() => null);
  runLine && /^Model .+ · CLI .+/.test(runLine)
    ? ok(`ticket page: attempt history shows "${runLine}"`)
    : bad("ticket page: no model/CLI line in the attempt history");
  await shot(page, "ticket-attempt-provenance");
  await page.goto(`${BASE}/#/work`, { waitUntil: "load" });
  // SSE: the Work board should have refreshed itself (no manual reload) — the card moved to Review.
  await sleep(2500);
  const boardText = await page.textContent("#app");
  /clearDone/.test(boardText)
    ? ok("Work board still shows the ticket after the live refresh")
    : bad("ticket vanished from the board");
  await shot(page, "work-board-after-tick");

  // ── 5. Review: server-computed diff, arm + confirm approve ────────────────
  await page.goto(`${BASE}/#/review`, { waitUntil: "load" });
  await page.waitForSelector("#app", { timeout: 15000 });
  await waitFor(
    async () => (await page.textContent("#app")).includes("clearDone"),
    "review view lists the ticket",
    15000,
    500,
  );
  ok("Review view lists the delivered ticket");
  const diffOk = await waitFor(
    async () => {
      const txt = await page.textContent("#app");
      return /helper[0-9]+\(list\)/.test(txt) ? true : null;
    },
    "server diff rendered in the review view",
    30000,
    1000,
  ).catch(() => null);
  diffOk
    ? ok("Review view renders the server-computed diff (shows the stub's added function)")
    : bad("Review view never rendered the diff");
  await shot(page, "review-diff");

  // ── 4b. (decision first) on a 1440x900 screen Approve is on the first screen; on a
  //        phone the sign-off actions ride in a bar that stays in view while it scrolls.
  {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(300);
    const top = await page
      .$eval("button.signoff-btn", (b) => b.getBoundingClientRect().top + window.scrollY)
      .catch(() => null);
    top != null && top + 40 <= 900
      ? ok(`Review: Approve is on the first screen at 1440x900 (top ${Math.round(top)}px)`)
      : bad(`Review: Approve top ${top}px is below the first 900px at 1440x900`);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
    await sleep(300);
    const bar = await page
      .$eval(".rv-actions", (n) => {
        const r = n.getBoundingClientRect();
        return {
          pos: getComputedStyle(n).position,
          inView: r.top >= 0 && r.bottom <= window.innerHeight,
          approve: Boolean(n.querySelector("button.signoff-btn")),
        };
      })
      .catch(() => null);
    bar && bar.pos === "fixed" && bar.inView && bar.approve
      ? ok("Review @390: the sign-off bar (Approve, Fix these, Send back) stays in view mid-page")
      : bad(`Review @390: sign-off bar ${JSON.stringify(bar)}`);
    await shot(page, "review-phone-signbar");
    await page.setViewportSize({ width: 1400, height: 1000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(200);
  }

  // ── 5. (review packet) the runner's verdict strip under the title ─────────
  //   One dossier read (?include=packet) draws the gates with their commands, the
  //   tester, cost and turns, the attempt, risk, and the criteria table: the
  //   machine-checked AC shows the runner's exit code, not the agent's word.
  {
    const strip = await waitFor(
      async () => ((await page.$(".rv-verdict .vd-cell.vd-gates")) ? true : null),
      "the verdict strip",
      15000,
      500,
    ).catch(() => null);
    if (!strip) bad("Review: no verdict strip under the title");
    else {
      const gl = (await page.getAttribute(".vd-cell.vd-gates", "aria-label")) || "";
      /^Gates: passed, \d+ of \d+ ran$/.test(gl)
        ? ok(`Review packet: the gates cell reads the runner's DoD ("${gl}")`)
        : bad(`Review packet: gates cell label '${gl}'`);
      const gt = (await page.textContent(".vd-cell.vd-gates")) || "";
      /npm test/.test(gt) && /The runner saw \d+ tests? pass \(node:test\)/.test(gt)
        ? ok("Review packet: the tests gate names its command and the runner's own test count")
        : bad(`Review packet: gates cell text '${gt.slice(0, 200)}'`);
      const cells = await page.$$eval(".rv-verdict .vd-cell", (els) =>
        els.map((e) => e.className.match(/vd-(gates|tester|cost|attempts|risk|pin)\b/)?.[1]),
      );
      ["gates", "tester", "cost", "attempts", "risk"].every((k) => cells.includes(k))
        ? ok(`Review packet: the strip draws ${cells.filter(Boolean).join(", ")}`)
        : bad(`Review packet: strip cells ${JSON.stringify(cells)}`);
      const acRow = (await page.textContent(".rv-ac-table tr.ac-ev-runner").catch(() => "")) || "";
      /Runner · exit 0/.test(acRow) && /npm test/.test(acRow)
        ? ok(
            "Review packet: the machine-checked criterion shows the runner's exit 0 and its command",
          )
        : bad(`Review packet: AC table runner row '${acRow.slice(0, 200)}'`);
      // Both themes: the strip and the table under the dark colours, audited like the views.
      await page.emulateMedia({ colorScheme: "dark" });
      await sleep(300);
      const bg = await page.$eval(".vd-cells", (e) => getComputedStyle(e).backgroundColor);
      const light = /rgb\((2[3-5]\d), (2[3-5]\d), (2[3-5]\d)\)/.test(bg);
      !light
        ? ok(`Review packet: the strip follows the dark theme (${bg})`)
        : bad(`Review packet: the strip stayed light under the dark theme (${bg})`);
      await shot(page, "review-packet-dark");
      if (AXE_SOURCE) await auditA11y(page, "review-packet-dark", "1400");
      await page.emulateMedia({ colorScheme: "light" });
      await sleep(200);
    }
  }

  // ── 5-rf. REVIEW FACTS: what was asked (the ticket's description) inside the header,
  //          the Candidate cell (the runner recorded the commit its gates ran on, and it is
  //          the head the diff shows), and the Behavioural surface above the diff (the
  //          stub's new export, found from the diff's lines, with a link to its file).
  {
    const intent = (await page.textContent(".rv-head .rv-intent").catch(() => "")) || "";
    /What was asked/.test(intent) && /Users need to drop completed tasks/.test(intent)
      ? ok("Review facts: 'What was asked' shows the ticket's description above the strip")
      : bad(`Review facts: intent block '${intent.slice(0, 200)}'`);
    const cand = await waitFor(
      async () => (await page.textContent(".vd-cell.vd-candidate .vd-v").catch(() => null)) || null,
      "the Candidate cell",
      15000,
      500,
    ).catch(() => null);
    cand === "One commit"
      ? ok("Review facts: the Candidate cell reads 'One commit' (gated commit = the diff's head)")
      : bad(`Review facts: Candidate cell '${cand}'`);
    const surface = await waitFor(
      async () => {
        const txt = (await page.textContent(".rv-diff .rv-impact").catch(() => "")) || "";
        return /Behavioural surface/.test(txt) ? txt : null;
      },
      "the Behavioural surface panel",
      15000,
      500,
    ).catch(() => null);
    surface &&
    /export function helper\d+ added/.test(surface) &&
    /from the diff's lines/.test(surface)
      ? ok("Review facts: the Behavioural surface lists the stub's new export, with its method")
      : bad(`Review facts: Behavioural surface '${String(surface).slice(0, 300)}'`);
    surface &&
    /No migration or DDL, config, environment variable or dependency change found/.test(surface)
      ? ok("Review facts: the panel says no migration, config, env or dependency change was found")
      : bad("Review facts: the panel's negative line is missing");
    (await page.locator(".rv-impact .rv-impact-go").count()) > 0
      ? ok("Review facts: each impact line links to its file in the diff")
      : bad("Review facts: no file link on the impact lines");
    // CODE INDEX (built at onboard): the changed completeTask's importer, from the index.
    const callersRow =
      (await page.textContent(".rv-impact .rv-k-symbol_callers").catch(() => "")) || "";
    /completeTask changed: 1 file on main imports it, none changed here/.test(callersRow) &&
    /by import text \(index\)/.test(callersRow) &&
    /caller\s*src\/board\.js/.test(callersRow) &&
    /no test imports it/.test(callersRow)
      ? ok(
          "Review facts: the callers row lists completeTask's importer (src/board.js, untested), by import text (index)",
        )
      : bad(`Review facts: callers row '${callersRow.slice(0, 300)}'`);
    !/Callers of changed symbols and their test coverage: not analysed/.test(surface || "")
      ? ok("Review facts: callers are no longer 'not analysed' on the delivered ticket")
      : bad("Review facts: the panel still says callers are not analysed");
    // PRE-WORK SCOUT: the delivery prompt's SCOUT block listed completeTask's caller and
    // test from the code index, each with why it was selected, and the raised risk (the
    // ticket names completeTask() and talks about permission): read from the stub's call
    // record. The file cards no longer repeat the named code's neighbours.
    if (process.env.GAFFER_DATA) {
      let primed = "";
      try {
        primed =
          readFileSync(path.join(process.env.GAFFER_DATA, "stub-calls.jsonl"), "utf8")
            .split("\n")
            .filter(Boolean)
            .map((l) => JSON.parse(l))
            .find((c) => c.kind === "delivery" && String(c.ticket) === String(ticket.number))
            ?.prompt ?? "";
      } catch {
        primed = "";
      }
      const scoutBlock = (primed.match(/<untrusted-scout>[^]*?<\/untrusted-scout>/) || [""])[0];
      /SCOUT — before you started, the runner looked/.test(primed) &&
      /src\/board\.js — imports completeTask/.test(scoutBlock) &&
      /test\/tasks\.test\.js — tests/.test(scoutBlock) &&
      /code index: at [0-9a-f]{8}, by import text/.test(scoutBlock)
        ? ok(
            "Scout: the delivery prompt's SCOUT block listed completeTask's caller and test from the code index, with the reason",
          )
        : bad(`Scout: SCOUT block in the delivery prompt '${scoutBlock.slice(0, 400)}'`);
      /risk raised to high by the runner \(declared medium\): the ticket talks about permission/.test(
        scoutBlock,
      )
        ? ok("Scout: the prompt says the runner raised the risk, and why")
        : bad("Scout: no raised-risk line in the SCOUT block");
      !/Callers and tests of what the ticket names/.test(primed)
        ? ok("Scout: the file cards do not repeat the named code's callers")
        : bad("Scout: the file cards repeat the scout's callers");
      let sel = "";
      try {
        sel =
          readFileSync(path.join(process.env.GAFFER_DATA, "context-selection.jsonl"), "utf8")
            .split("\n")
            .filter(Boolean)
            .map((l) => JSON.parse(l))
            .filter((c) => String(c.ticket) === String(ticket.number))
            .map((c) => JSON.stringify(c))
            .pop() ?? "";
      } catch {
        sel = "";
      }
      /"path":"src\/board\.js","reasons":\["imports completeTask/.test(sel) &&
      /"raised":true/.test(sel)
        ? ok(
            "Scout: context-selection.jsonl records the files with their reasons and the raised risk",
          )
        : bad(`Scout: context-selection line '${sel.slice(0, 300)}'`);
    } else note("GAFFER_DATA not set: the scout prompt check is skipped");
    const backing = (await page.textContent(".rv-backing").catch(() => "")) || "";
    /What backs this/.test(backing) && /What is not backed/.test(backing) && !/%/.test(backing)
      ? ok("Review facts: 'What backs this / What is not backed' drawn, with no percentage")
      : bad(`Review facts: backing panel '${backing.slice(0, 200)}'`);
    /Risk raised to high by the scout before delivery \(declared medium\): the ticket talks about permission/.test(
      (await page.textContent(".rv-backing .rv-unbacked").catch(() => "")) || "",
    )
      ? ok("Review facts: What is not backed says the scout raised the risk to high, and why")
      : bad("Review facts: no raised-risk row under What is not backed");
    await shot(page, "review-facts");
  }

  // ── 5-gi. Gate integrity: the stub's clean delivery carries an integrity row that
  //          PASSED (base vs worktree: no test deleted, no skip marker added) and the
  //          Sign-off shows no "tests changed" banner. A delivery that weakened its
  //          tests is covered by runner/test/gate-integrity-e2e*.test.sh + the JSDOM test.
  const giRow = await waitFor(
    async () => {
      const rows = await page.$$eval(".dod-item", (els) =>
        els.map((e) => ({
          cls: e.className,
          gate: (e.querySelector(".dod-gate") || {}).textContent || "",
        })),
      );
      return rows.find((r) => r.gate === "integrity") || null;
    },
    "integrity row in the gates checklist",
    15000,
    500,
  ).catch(() => null);
  giRow && /dod-i-pass/.test(giRow.cls)
    ? ok("Review gates checklist carries the gate-integrity row, passed for a clean delivery")
    : bad(`no passing integrity row in the gates checklist (${giRow ? giRow.cls : "absent"})`);
  (await page.locator(".integrity-banner").count()) === 0
    ? ok("no tests-changed banner on a clean delivery's Sign-off")
    : bad("a tests-changed banner showed on a clean delivery");

  // ── 5a. review-scroll-jumps-to-top: a background refresh must not throw the
  //        reader back to the top of the diff they are reading. On a short
  //        viewport, scroll to the bottom of the queue, then make the factory emit
  //        an unrelated event (the live stream schedules a refresh) and check the
  //        scroll position held. Before the fix the refresh rebuilt every card with
  //        "Loading diff…" placeholders, the page shrank and scrollY clamped to 0.
  {
    await page.setViewportSize({ width: 1400, height: 420 });
    await sleep(500);
    const y0 = await page.evaluate(() => {
      const se = document.scrollingElement;
      se.scrollTop = se.scrollHeight;
      return se.scrollTop;
    });
    if (y0 < 150) note(`review scroll check: queue only ${y0}px taller than the viewport`);
    // Mark the view on screen: an unchanged queue must not be rebuilt at all
    // (review-n-plus-one-refresh), which is what keeps the reader's place.
    const diffReads = [];
    const onReq = (req) => {
      if (/\/tickets\/[^/]+\/diff/.test(req.url())) diffReads.push(req.url());
    };
    page.on("request", onReq);
    await page.evaluate(() => {
      document.querySelector("#app > .view").__scrollMark = true;
    });
    await api("POST", "/tickets", {
      title: "Unrelated ticket during review (scroll check)",
      description: "created via API while the reviewer is scrolled down",
    });
    await sleep(3500); // > the stream's 400ms debounce + a render
    const y1 = await page.evaluate(() => document.scrollingElement.scrollTop);
    const kept = await page.evaluate(
      () => document.querySelector("#app > .view")?.__scrollMark === true,
    );
    page.off("request", onReq);
    Math.abs(y1 - y0) <= 50
      ? ok(`Review keeps the reader's scroll across a live refresh (${y0} → ${y1})`)
      : bad(`Review scroll jumped on a live refresh: ${y0} → ${y1}`);
    kept && diffReads.length === 0
      ? ok("Review: an unchanged queue is not rebuilt or re-diffed by a live refresh")
      : bad(
          `Review: a live refresh rebuilt the unchanged queue (view replaced=${!kept}, diff reads=${diffReads.length})`,
        );
    await page.setViewportSize({ width: 1400, height: 1000 });
    await sleep(300);
  }

  // ── 5b. STALE REVISION (external review #2): the diff names the commit it shows; a
  //        commit pushed to the branch after the render makes Approve refuse (409
  //        stale_revision), the view say the change moved, and reload the new diff.
  {
    const d = (await api("GET", `/tickets/${ticket.id}/diff`)).json;
    const rd = (d?.repos || []).find((r) => r.headSha);
    rd
      ? ok(`diff endpoint names the commit it rendered (${rd.repo} @ ${rd.headSha.slice(0, 12)})`)
      : bad("diff endpoint returned no headSha");
    const repoPath = REPO_PATH;
    if (rd && repoPath && rd.branch) {
      const g = (...a) =>
        execFileSync("git", ["-C", repoPath, "-c", "user.name=ui", "-c", "user.email=ui@x", ...a], {
          encoding: "utf8",
        }).trim();
      // Advance the delivery branch WITHOUT touching the live checkout (a commit-tree on
      // the branch tip's tree, then update-ref), so the next approval is stale.
      const tip = g("rev-parse", `refs/heads/${rd.branch}`);
      const moved = g("commit-tree", `${tip}^{tree}`, "-p", tip, "-m", "late commit (ui-regress)");
      g("update-ref", `refs/heads/${rd.branch}`, moved, tip);
      // The sign-off button by its class: its label names the server's outcome, and the
      // armed label is the outcome's confirmation ("Confirm approval", "Confirm and land
      // now"…), so a text match would lose it between the two clicks.
      const btn = page.locator("button.signoff-btn").first();
      await waitFor(
        async () => (!(await btn.isDisabled()) ? true : null),
        "approve enabled",
        30000,
        500,
      );
      await btn.click();
      await btn.click();
      const banner = await page
        .waitForSelector(".diff-moved-banner", { timeout: 15000 })
        .catch(() => null);
      banner
        ? ok("Review: a stale approval is refused and the view says the change moved")
        : bad("Review: no 'the change moved' banner after a stale approval");
      const still = (await api("GET", `/tickets/${ticket.id}`)).json.ticket;
      still?.status === "in_review"
        ? ok("Review: the stale approval approved nothing (still in review)")
        : bad(`Review: stale approval moved the ticket to ${still?.status}`);
      await shot(page, "review-stale-revision");
    } else note("stale-revision step skipped: no REPO_PATH / head to advance");
  }

  // A LOCATOR, not an ElementHandle: the review list re-renders under the live
  // stream while the diff loads, and a handle taken before that detaches
  // ("Element is not attached to the DOM"). A locator re-resolves on every action.
  const approveBtn = page.locator("button.signoff-btn").first();
  if ((await approveBtn.count()) === 0) bad("no Approve button on the review view");
  else {
    const disabled = await approveBtn.isDisabled();
    disabled ? note("Approve button disabled at first paint (diff still loading) — waiting") : null;
    await waitFor(
      async () => (!(await approveBtn.isDisabled()) ? true : null),
      "approve enabled",
      30000,
      500,
    );
    // The button names what the click does (the server's approve_outcome), and the line
    // under it says what follows. AUTO_MERGE is off here, so nothing may promise a merge.
    const restLabel = ((await approveBtn.textContent()) || "").trim();
    const nextLine = (
      (await page
        .locator(".signoff-next")
        .textContent()
        .catch(() => "")) || ""
    ).trim();
    /^Approve\b/.test(restLabel) && !/land now/i.test(restLabel)
      ? ok(`Approve names its outcome: '${restLabel}'`)
      : bad(`Approve does not name its outcome (label='${restLabel}')`);
    nextLine
      ? ok(`a line under Approve says what follows: '${nextLine.slice(0, 80)}…'`)
      : bad("no line under Approve saying what follows");
    await approveBtn.click();
    const armedLabel = ((await approveBtn.textContent()) || "").trim();
    /confirm/i.test(armedLabel)
      ? ok(`Approve is a two-step control: first click ARMS ('${armedLabel}')`)
      : bad(`first click did not arm (label='${armedLabel}')`);
    !/confirm merge/i.test(armedLabel)
      ? ok("the armed button promises no merge the click will not start")
      : bad(`the armed button says '${armedLabel}' with Auto-merge on approval off`);
    await approveBtn.click();
    ok("Approve confirmed");
  }
  const merged = await waitFor(
    async () => {
      const t = (await api("GET", `/tickets/${ticket.id}`)).json.ticket;
      return ["ready_for_merge", "done"].includes(t?.status) ? t : null;
    },
    "approval to land",
    30000,
    1000,
  );
  ok(`ticket #${ticket.number} → ${merged.status} after approval`);
  if (merged.status === "ready_for_merge") {
    // AUTO_MERGE is off by default: a human approval waits in Ready for merge until
    // someone presses Merge now. The ticket page's action is the way in.
    ok("Auto-merge on approval is off: the approval waits in Ready for merge");
    // Let the review page finish its own approve handler first (it pins the address
    // to #/review/<id> after the API answers); navigating under it lost the ticket
    // page to that late replaceState on a slow runner.
    await page.waitForSelector(".rv-done-t", { timeout: 15000 }).catch(() => null);
    await page.goto(`${BASE}/#/ticket/${ticket.id}`, { waitUntil: "load" });
    const mergeNow = 'button:has-text("Merge now")';
    const seen = await page.waitForSelector(mergeNow, { timeout: 15000 }).catch(() => null);
    if (!seen) {
      // Diagnose before retrying: what did the page show instead?
      const head = (await page.textContent(".view").catch(() => "")) || "";
      note(
        `ticket page had no Merge now after 15s (url=${page.url()}); view head: ${head.slice(0, 160)}`,
      );
      await page.reload({ waitUntil: "load" });
      await page.waitForSelector(mergeNow, { timeout: 15000 });
    }
    // The status says what is true while it waits: nothing lands it but Merge now.
    const word = (
      (await page.textContent(".badge.st.status-ready_for_merge").catch(() => "")) || ""
    ).trim();
    word === "Approved · waiting for Merge now"
      ? ok(`Ticket page: the approved status reads '${word}' (Auto-merge off)`)
      : bad(
          `Ticket page: the approved status reads '${word}', not 'Approved · waiting for Merge now'`,
        );
    await page.click(mergeNow);
    ok("Ticket page: Merge now pressed (runs the merge runner)");
  }
  const done = await waitFor(
    async () => {
      const t = (await api("GET", `/tickets/${ticket.id}`)).json.ticket;
      return t?.status === "done" ? t : null;
    },
    "merge runner to mark done",
    120000,
    3000,
  ).catch(() => null);
  done
    ? ok(`merge runner landed the branch: #${ticket.number} is done`)
    : bad("ticket never reached done after approval (merge runner)");
  await shot(page, "review-after-approve");
  // REVIEW TELEMETRY: the Review view recorded that a person opened the ticket in this
  // round, so Health measures this accepted ticket's decision time, not the queue wait.
  if (done) {
    const h = (await api("GET", "/api/health")).json;
    const rt = h.review_time;
    // One accepted ticket, approved from the Review view that recorded its open: every
    // human round of it has an open event, so the basis is decision time.
    rt &&
    rt.rounds &&
    rt.rounds.with_open_event >= 1 &&
    rt.per_accepted_ticket.n >= 1 &&
    rt.basis === "decision_time"
      ? ok(
          `Health: the accepted ticket's review time is measured from the Review view's open (basis ${rt.basis}, median ${rt.per_accepted_ticket.median_ms} ms)`,
        )
      : bad(`Health: no review open recorded for the accepted ticket: ${JSON.stringify(rt)}`);

    // ESCAPED DEFECTS: a person links a later ticket to the accepted change from the
    // later ticket's page, and Health counts the accepted change as escaped.
    const later = (
      await api("POST", "/tickets", { title: `Regression of #${ticket.number} (golden path)` })
    ).json;
    const laterId = (later.ticket || later).id;
    // The page is already on a ticket route, so a hash-only goto returns before the
    // router swaps the view: reload, then wait for the later ticket's own view before
    // touching its card (ticket #1's page has an Escaped defects form too).
    await page.goto(`${BASE}/#/ticket/${laterId}`, { waitUntil: "load" });
    await page.reload({ waitUntil: "load" });
    await page
      .getByText(`Regression of #${ticket.number} (golden path)`)
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => {});
    const card = page.locator('[aria-label="Escaped defects"]');
    const hasForm = await card
      .locator("form.tk-regression-form")
      .waitFor({ timeout: 15000 })
      .then(
        () => true,
        () => false,
      );
    if (!hasForm) bad("Ticket page: no Escaped defects card with the link form");
    else {
      await card.locator("input").first().fill(String(ticket.number));
      await card.locator('button[type="submit"]').click();
      const linked = await waitFor(
        async () => {
          const v = (await api("GET", `/tickets/${laterId}`)).json;
          return v.regression && v.regression.regression_of.some((l) => l.ticket_id === ticket.id)
            ? v
            : null;
        },
        "regression link",
        15000,
        500,
      ).catch(() => null);
      const esc = (await api("GET", "/api/health")).json.escaped_defects || {};
      linked && esc.escaped >= 1 && esc.recorded === true
        ? ok(
            `Ticket page: linking a later ticket as a regression of #${ticket.number} counts it in Health (${esc.escaped} of ${esc.accepted_changes} accepted, ${esc.rate_pct}%)`,
          )
        : bad(
            `regression link from the ticket page: view=${JSON.stringify(linked && linked.regression)} health=${JSON.stringify(esc)}`,
          );
    }
  }

  // ── 6. Product owner: Suggest work ────────────────────────────────────────
  await page.goto(`${BASE}/#/work`, { waitUntil: "load" });
  await page.click('button:has-text("Suggest work")');
  await page.waitForSelector('button:has-text("Run product-owner")', { timeout: 10000 });
  const picked = await page.evaluate((name) => {
    const sheet = document.querySelector(".sheet.open");
    const sel =
      sheet &&
      [...sheet.querySelectorAll("select")].find((s) =>
        [...s.options].some((o) => o.value === name),
      );
    if (!sel) return false;
    sel.value = name;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }, repo.name);
  picked
    ? ok("Suggest work: target repo selected in the sheet's Repository select")
    : note("Suggest work: repo select not found in the sheet");
  await shot(page, "suggest-work-sheet");
  await page.click('button:has-text("Run product-owner")');
  ok("Suggest work: product-owner run requested");
  const run = await waitFor(
    async () => {
      const r = await api("GET", "/api/runs");
      const runs = [...(r.json.active || []), ...(r.json.recent || []), ...(r.json.runs || [])];
      return runs.find((x) => /product/i.test(x.kind || x.type || "")) || null;
    },
    "product-owner run to appear",
    30000,
    1000,
  ).catch(() => null);
  run
    ? ok(`product-owner run recorded (id=${run.id}, status=${run.status})`)
    : bad("no product-owner run appeared in /api/runs");
  await sleep(4000);
  await shot(page, "after-suggest-work");
  await page.keyboard.press("Escape"); // close the sheet — an open sheet suppresses auto-refresh by design
  await sleep(300);

  // ── 6b. Settings → Access: mint a named credential (token shown once), revoke it ──
  await page.goto(`${BASE}/#/settings`, { waitUntil: "load" });
  await sleep(900);
  const whoami = (await page.textContent('[data-testid="access-whoami"]').catch(() => "")) || "";
  /Signed in as .* via the shared token/.test(whoami)
    ? ok("Settings: Access panel names the signed-in actor and the shared token")
    : bad(`Settings: Access panel whoami missing/unexpected: ${whoami.slice(0, 120)}`);
  const pName = await page.$('input[name="principal-name"]');
  if (pName) {
    await pName.fill("ci-reviewer");
    await page.selectOption('select[name="principal-capability"]', "read");
    await page.click('form.access-form button[type="submit"]');
    await sleep(800);
    const minted = (await page.inputValue('[data-testid="access-token"]').catch(() => "")) || "";
    minted.startsWith("gfp_") && minted.length > 40
      ? ok("Settings: creating a principal shows its gfp_ token once")
      : bad(
          `Settings: no one-time token after creating a principal (got '${minted.slice(0, 12)}…')`,
        );
    await shot(page, "settings-principal-created");
    // The new principal authenticates as its own actor, read-scoped.
    const who = await fetch(`${BASE}/api/whoami`, {
      headers: { Authorization: `Bearer ${minted}` },
    });
    const whoJson = who.ok ? await who.json() : null;
    whoJson && whoJson.capability === "read" && whoJson.actor && whoJson.actor.id === "ci-reviewer"
      ? ok("API: the minted token authenticates as principal ci-reviewer (read)")
      : bad(`API: minted token whoami unexpected: ${who.status} ${JSON.stringify(whoJson)}`);
    // External review #5: a webhook URL is a secret — a read principal sees only whether
    // it is set and its host, and cannot read it back.
    {
      await api("POST", "/api/settings", {
        settings: { GAFFER_NOTIFY: "https://hooks.slack.com/services/UI/REGRESS/SECRET" },
      });
      const asRead = await fetch(`${BASE}/api/settings`, {
        headers: { Authorization: `Bearer ${minted}` },
      });
      const txt = asRead.ok ? await asRead.text() : "";
      // The path, not the bare word: a setting's help text may say SECRET.
      txt && !txt.includes("UI/REGRESS") && txt.includes('"host":"hooks.slack.com"')
        ? ok("API: a read principal sees the notify webhook as its channel and host only")
        : bad(`API: settings leaked a webhook to a read principal (${asRead.status})`);
      const back = await fetch(`${BASE}/api/settings/secret/GAFFER_NOTIFY`, {
        headers: { Authorization: `Bearer ${minted}` },
      });
      back.status === 403
        ? ok("API: a read principal is refused the secret read-back (403)")
        : bad(`API: secret read-back answered ${back.status} to a read principal`);
      // The page is already on #/settings, so a goto to the same hash would not re-render
      // it: reload to read the settings as saved by the POST above.
      await page.reload({ waitUntil: "load" });
      const slackSel = '#set-GAFFER_NOTIFY [data-channel="slack"] .setting-secret';
      await page.waitForSelector(slackSel, { timeout: 5000 }).catch(() => {});
      await sleep(400);
      const maskedTxt = (await page.textContent(slackSel).catch(() => "")) || "";
      maskedTxt.includes("hooks.slack.com") && !maskedTxt.includes("SECRET")
        ? ok("Settings: the Slack webhook shows masked (set · host) with Replace")
        : bad(`Settings: the webhook field is not masked: '${maskedTxt.slice(0, 80)}'`);
      await shot(page, "settings-secret-masked");
      await api("POST", "/api/settings", { settings: { GAFFER_NOTIFY: "" } });
    }
    const denied = await fetch(`${BASE}/tickets`, {
      method: "POST",
      headers: { Authorization: `Bearer ${minted}`, "content-type": "application/json" },
      body: JSON.stringify({ title: "should be refused" }),
    });
    denied.status === 403
      ? ok("API: the read principal is refused on a mutation (403)")
      : bad(`API: read principal mutation returned ${denied.status}`);
    // Two-step revoke from the list, then the token is dead.
    const revokeBtn = page.locator(
      '.access-item:has-text("ci-reviewer") button:has-text("Revoke")',
    );
    await revokeBtn.click();
    await page
      .locator('.access-item:has-text("ci-reviewer") button:has-text("Confirm revoke")')
      .click();
    await sleep(900);
    const rowTxt =
      (await page.textContent('.access-item:has-text("ci-reviewer")').catch(() => "")) || "";
    /revoked/.test(rowTxt)
      ? ok("Settings: revoking a principal marks it revoked in the list")
      : bad(`Settings: principal row after revoke: ${rowTxt.slice(0, 120)}`);
    const dead = await fetch(`${BASE}/api/whoami`, {
      headers: { Authorization: `Bearer ${minted}` },
    });
    dead.status === 401
      ? ok("API: the revoked token is refused (401)")
      : bad(`API: revoked token returned ${dead.status}`);
  } else bad("Settings: no principal-name input (Access panel missing)");

  // ── 6c. Settings → Idle loops: turn the maintenance lane on through the UI, then prove an
  //        idle tick finds the planted god-file, files + promotes the ticket, and the next
  //        tick delivers it with the runner verifying the oracle criterion. ──
  await page.goto(`${BASE}/#/settings`, { waitUntil: "load" });
  await sleep(900);
  if (!(await page.$('[data-testid="maintenance-toggle"]'))) {
    bad("Settings: Idle loops panel has no maintenance toggle");
  } else {
    // The control room folds its long sections; open the idle-loop scans as a user
    // would (its summary), then work its switches.
    if (!(await page.$("#idle-loops[open]"))) await page.click("#idle-loops > summary");
    // The switch inputs are visually hidden (the track is the control), so a user
    // toggles them by clicking the label — do the same rather than forcing the input.
    const setSwitch = async (selector, on) => {
      const input = page.locator(selector);
      if ((await input.isChecked()) === on) return;
      const label = input.locator("xpath=ancestor::label[1]");
      await label.scrollIntoViewIfNeeded();
      await label.click();
      if ((await input.isChecked()) !== on) bad(`could not toggle ${selector} to ${on}`);
    };
    // Only the tech-debt lane, so the scheduler's choice is deterministic.
    await setSwitch('[data-testid="maintenance-toggle"]', true);
    for (const key of [
      "idle_security_hotspot",
      "idle_coverage",
      "idle_test_quality",
      "idle_type_quality",
      "idle_documentation",
      "idle_dependencies",
      "idle_feature_backlog",
    ]) {
      await setSwitch(`[data-testid="idle-loop-${key}"]`, false);
    }
    await setSwitch('[data-testid="idle-loop-idle_tech_debt"]', true);
    await setSwitch('[data-testid="self-improve-toggle"]', true);
    await setSwitch(`.idle-self-improve .target-picker-check:has-text("${repo.name}") input`, true);
    // The onboarded repo is medium risk by default; the gate's ceiling must admit it.
    await page.selectOption('select[name="self-improve-max-risk"]', "medium");
    const statusTxt = (await page.textContent('[data-testid="idle-status"]').catch(() => "")) || "";
    /runs ONE of the 1 enabled lane/.test(statusTxt) && /promoted to ready/.test(statusTxt)
      ? ok("Settings: Idle loops status line reflects the live selection (1 lane, promotion on)")
      : bad(`Settings: Idle loops status line unexpected: ${statusTxt.slice(0, 160)}`);
    await shot(page, "settings-idle-loops");
    await page.click('button:has-text("Save idle loops")');
    await sleep(1200);
    const idle = (await api("GET", "/api/idle-loops")).json.idle_loops;
    idle &&
    idle.maintenance &&
    idle.maintenance.enabled === true &&
    idle.selfImprove &&
    idle.selfImprove.enabled === true &&
    idle.selfImprove.repos.includes(repo.name) &&
    idle.selfImprove.maxRisk === "medium" &&
    idle.loops.find((l) => l.key === "idle_tech_debt")?.enabled === true
      ? ok("Settings: Save wrote maintenance + tech-debt lane + self-improve gate to crew.yaml")
      : bad(`Settings: idle-loops after save unexpected: ${JSON.stringify(idle).slice(0, 300)}`);

    // Idle tick: nothing is ready (ticket #1 is done), so Poll runs the maintenance lane.
    await page.goto(`${BASE}/#/work`, { waitUntil: "load" });
    await page.waitForSelector('button:has-text("Poll for work")', { timeout: 15000 });
    await page.click('button:has-text("Poll for work")');
    ok("Work view: 'Poll for work' clicked on an empty queue (maintenance lane tick)");
    const debt = await waitFor(
      async () => {
        const list = await allTicketRows();
        return (
          list.find((t) => /^Tech-debt hotspots/.test(t.title) && t.status === "ready") || null
        );
      },
      "tech-debt ticket to be filed and promoted to ready",
      120000,
      2000,
    ).catch(() => null);
    if (!debt) bad("maintenance lane did not file + promote a tech-debt ticket within 120s");
    else {
      ok(
        `maintenance lane filed the god-file finding and self-improve promoted it (#${debt.number} ready)`,
      );
      const debtView = (await api("GET", `/tickets/${debt.id}`)).json;
      const acs = debtView.acceptanceCriteria || debtView.acceptance_criteria || [];
      acs.length === 1 && acs[0].check_command
        ? ok(
            `tech-debt ticket carries the behaviour-preserving oracle (check_command='${acs[0].check_command}')`,
          )
        : bad(`tech-debt ticket criteria unexpected: ${JSON.stringify(acs).slice(0, 200)}`);
      /src\/legacy\.js/.test(debtView.ticket?.description || "")
        ? ok("the finding names the planted god-file (src/legacy.js)")
        : bad("the finding does not name src/legacy.js");
      await shot(page, "work-board-tech-debt-ready");

      // Second poll: the runner claims the promoted ticket and the stub delivers it.
      await page.click('button:has-text("Poll for work")');
      const delivered2 = await waitFor(
        async () => {
          const t = (await api("GET", `/tickets/${debt.id}`)).json.ticket;
          return ["in_review", "blocked", "refining", "ready_for_merge", "done", "paused"].includes(
            t?.status,
          )
            ? t
            : null;
        },
        "tech-debt ticket delivery to finish",
        240000,
        3000,
      ).catch(() => null);
      if (!delivered2) bad("tech-debt delivery did not finish within 240s");
      else if (delivered2.status !== "in_review")
        bad(`tech-debt delivery ended in '${delivered2.status}' instead of in_review`);
      else {
        ok(`the factory fixed its own finding: #${debt.number} → in_review`);
        const after = (await api("GET", `/tickets/${debt.id}`)).json;
        const oracle = (after.acceptanceCriteria || after.acceptance_criteria || [])[0];
        oracle && oracle.status === "satisfied" && oracle.verified_by === "runner:check"
          ? ok("the runner verified the oracle in the worktree (verified_by=runner:check)")
          : bad(`oracle not runner-verified: ${JSON.stringify(oracle).slice(0, 200)}`);
      }
      await shot(page, "work-board-tech-debt-delivered");
    }
  }

  // ── 6d. the factory and the crew: the badge names the factory from /api/club, and the
  //        Crew page renames an agent in place (clock card number + display name).
  {
    const club = (await api("GET", "/api/club")).json.club;
    // The old Crew address still lands on the Crew page.
    await page.goto(`${BASE}/#/squad`, { waitUntil: "load" });
    await sleep(1200);
    const landed = await page.evaluate(() => document.getElementById("app")?.dataset.view);
    landed === "crew"
      ? ok("#/squad lands on the Crew page")
      : bad(`#/squad landed on '${landed}', not the Crew page`);
    const crestName = ((await page.textContent(".brand-name").catch(() => "")) || "").trim();
    club && crestName.toLowerCase() === String(club.name_effective).toLowerCase()
      ? ok(`badge names the club: '${crestName}' (GET /api/club)`)
      : bad(`badge reads '${crestName}', /api/club says '${club && club.name_effective}'`);
    const agents = (await api("GET", "/api/squad")).json.agents || [];
    const rows = await page.locator(".cw-table tbody tr").count();
    if (!agents.length) note("squad: no agents registered, rename step skipped");
    else if (rows !== agents.length) bad(`crew: ${rows} rows for ${agents.length} agents`);
    else {
      const a0 = agents[0];
      const row = page.locator(`.cw-table tbody tr[data-id="${a0.agent_id}"]`);
      await row.locator("button.cw-rename").click();
      await row.locator("input.cw-name-in").fill("Regression Kev");
      await row.locator("input.cw-no-in").fill("9");
      await row.locator("button.cw-save").click();
      await sleep(800);
      const after = (await api("GET", "/api/squad")).json.agents.find(
        (x) => x.agent_id === a0.agent_id,
      );
      const txt = (await row.textContent()) || "";
      after &&
      after.display_name === "Regression Kev" &&
      after.shirt_number === 9 &&
      /Regression Kev/.test(txt)
        ? ok("squad: an agent renamed inline wears No. 9 as 'Regression Kev'")
        : bad(`crew rename did not land: ${JSON.stringify(after)} row='${txt.slice(0, 120)}'`);
      await shot(page, "squad-renamed");
      // Put it back, so the steps after this read the factory as seeded.
      await api("PATCH", `/api/squad/agents/${a0.agent_id}`, {
        display_name: a0.display_name,
        shirt_number: a0.shirt_number,
      });
    }
  }

  // ── 6e. the factory floor (the home): one parcel per open ticket (a station past
  //        its drawn parcels counts the rest in a crate), each a link read as a
  //        sentence; the old #/floor link lands here.
  {
    const all = await allTicketRows();
    const open = all.filter((t) => !["done", "cancelled"].includes(t.status)).length;
    await page.goto(`${BASE}/#/floor`, { waitUntil: "load" });
    // Wait for the drawing itself (a bounded poll), not a fixed sleep: under load the
    // home's reads can take longer than any sleep chosen here (REVIEW-P3 follow-up 6).
    await page
      .waitForFunction(
        (n) =>
          Boolean(document.querySelector("svg.fx-svg")) &&
          (n === 0 || document.querySelectorAll("svg.fx-svg a.fx-parcel").length > 0),
        open,
        { timeout: 20000 },
      )
      .catch(() => null);
    const fl = await page.evaluate(() => {
      const ps = [...document.querySelectorAll("svg.fx-svg a.fx-parcel:not([data-status='done'])")];
      return {
        home: document.getElementById("app")?.dataset.view === "overview",
        svg: Boolean(document.querySelector("svg.fx-svg")),
        parcels: new Set(ps.map((a) => a.getAttribute("data-id"))).size,
        unlabelled: ps.filter((a) => !/^#\d+ .+, /.test(a.getAttribute("aria-label") || "")).length,
        // a station past its drawn parcels counts the rest in a crate ("+n")
        more: [...document.querySelectorAll("svg.fx-svg a.fx-crate:not(.is-empty)")]
          .filter((c) => c.getAttribute("data-station") !== "despatch")
          .map((c) => /^\+(\d+)$/.exec(c.querySelector(".fx-crate-t")?.textContent || ""))
          .filter(Boolean)
          .reduce((n, m) => n + Number(m[1]), 0),
      };
    });
    fl.home && fl.svg && fl.unlabelled === 0 && fl.parcels + fl.more === open
      ? ok(
          `floor: #/floor lands on the home; ${fl.parcels} parcels (+${fl.more} counted) for ${open} open tickets, each a link read as a sentence`,
        )
      : bad(
          `floor: home=${fl.home} svg=${fl.svg} parcels=${fl.parcels} more=${fl.more} open=${open} unlabelled=${fl.unlabelled}`,
        );
    const first = page.locator("svg.fx-svg a.fx-parcel").first();
    if (await first.count()) {
      await first.focus();
      const f = await page.evaluate(() => {
        const a = document.activeElement;
        return a && a.classList.contains("fx-parcel")
          ? { n: a.getAttribute("data-n"), title: a.querySelector("title")?.textContent || "" }
          : null;
      });
      f && f.title.startsWith(`#${f.n} `)
        ? ok(
            `floor: parcel #${f.n} takes focus and carries its sentence ("${f.title.slice(0, 60)}")`,
          )
        : bad(`floor: focusing a parcel gave ${JSON.stringify(f)}`);
    } else note("floor: no parcel to focus (an empty floor)");
    await shot(page, "floor");
  }

  // ── 6z. usage-window pause on Health: the runner writes $GAFFER_DATA/usage-pause.json
  //   when the model refuses a call on its usage window; Health says so first, in
  //   both themes, at 320 and 1440, and passes the a11y audit. Removed afterwards so
  //   the rest of the run is not paused (the dashboard only reads the file).
  if (process.env.GAFFER_DATA) {
    const pauseFile = path.join(process.env.GAFFER_DATA, "usage-pause.json");
    const until = Date.now() + 3_600_000;
    writeFileSync(
      pauseFile,
      JSON.stringify({
        paused_until: new Date(until).toISOString(),
        until_ms: until,
        kind: "usage_limit",
        basis: "reset",
        message: "You've hit your session limit · resets 3pm (UTC)",
        ticket: ticket.number ?? null,
      }),
    );
    try {
      for (const [w, h, theme] of [
        [1440, 900, "light"],
        [320, 640, "dark"],
      ]) {
        const c3 = await browser.newContext({ viewport: { width: w, height: h } });
        const p3 = await c3.newPage();
        await p3.goto(`${BASE}/?token=${TOKEN}#/health`, { waitUntil: "load" });
        await p3.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
        // Wait for the note (a bounded poll): Health can still say "Loading..." after a
        // fixed 900 ms when the machine is busy (REVIEW-P3 follow-up 6).
        await p3
          .waitForFunction(
            () => (document.querySelector(".usage-pause-note")?.textContent || "").trim().length,
            null,
            { timeout: 20000 },
          )
          .catch(() => null);
        const got = await p3.evaluate(() => {
          const n = document.querySelector(".usage-pause-note");
          return {
            text: n ? n.textContent.trim() : "",
            label: n ? n.getAttribute("aria-label") : "",
            overflow: document.documentElement.scrollWidth > window.innerWidth,
          };
        });
        /^Paused until .+: usage limit\./.test(got.text) &&
        /^The factory is paused until .+ because of a usage limit\.$/.test(got.label || "") &&
        !got.overflow
          ? ok(
              `health@${w} ${theme}: "${got.text.slice(0, 48)}…" (sentence label, no sideways scroll)`,
            )
          : bad(
              `health@${w} ${theme}: pause note '${got.text}' label '${got.label}' overflow=${got.overflow}`,
            );
        await shot(p3, `health-usage-pause-${w}-${theme}`);
        if (AXE_SOURCE) await auditA11y(p3, "health (usage pause)", String(w));
        await c3.close();
      }
    } finally {
      try {
        unlinkSync(pauseFile);
      } catch {
        /* already gone */
      }
    }
  } else note("GAFFER_DATA not set — the usage-pause Health step is skipped");

  // ── 6a. work: the board is a visible window with whole-board counts ─────────
  //   The Work view asks /api/board for a window per lane (?limit=), and each lane
  //   head reads the server's total for that lane, not just the cards it loaded.
  {
    const boardReqs = [];
    const onReq = (req) => {
      if (req.url().includes("/api/board")) boardReqs.push(req.url());
    };
    page.on("request", onReq);
    await page.goto(`${BASE}/#/work`, { waitUntil: "load" });
    await sleep(900);
    page.off("request", onReq);
    boardReqs.some((u) => /[?&]limit=\d+/.test(u))
      ? ok("work: the board is fetched as a visible window (?limit=)")
      : bad(`work: board requests carry no window: ${boardReqs.join(" ") || "none"}`);
    const windowed = (await api("GET", "/api/board?limit=1")).json;
    const heads = await page
      .$$eval(".board-col", (els) =>
        els.map((e) => [e.dataset.column, e.querySelector(".board-col-count")?.textContent]),
      )
      .catch(() => []);
    const wrong = heads.filter(
      ([col, n]) => String(windowed?.counts?.columns?.[col] ?? "?") !== String(n),
    );
    heads.length && !wrong.length
      ? ok(`work: every lane head equals the server's count (${heads.length} lanes)`)
      : bad(`work: lane heads disagree with /api/board counts: ${JSON.stringify(wrong)}`);
  }

  // ── 6b. health: flow efficiency claims only agent-working time ──────────────
  //   The merged ticket above has a transition history, so the flow panel shows the
  //   flow efficiency as working time and lists where shipped tickets waited (the
  //   merge queue on its own) instead of counting review and the queue as work.
  {
    await page.goto(`${BASE}/#/health`, { waitUntil: "load" });
    await sleep(900);
    const bandLabel =
      (await page.getAttribute(".form-guide .fg-eff .band", "aria-label").catch(() => "")) || "";
    /^Flow efficiency (<1|\d+)% of lead time with an agent working on the ticket$/.test(bandLabel)
      ? ok(`health: flow efficiency says what it measures ("${bandLabel}")`)
      : bad(`health: flow efficiency band reads '${bandLabel}'`);
    const waitRows = await page
      .$$eval(".form-guide .fg-wait dt", (els) => els.map((e) => e.textContent.trim()))
      .catch(() => []);
    waitRows.includes("Waiting to merge") &&
    waitRows.includes("In review or testing") &&
    waitRows.includes("Sent back, waiting for rework") &&
    waitRows.includes("Before work started")
      ? ok(`health: waiting is shown on its own (${waitRows.join(", ")})`)
      : bad(`health: no waiting breakdown (rows: ${waitRows.join(", ") || "none"})`);
    await shot(page, "health-flow");
  }

  // ── 7. every other view renders without console errors + passes the a11y audit ──
  if (!AXE_SOURCE) note("axe-core not installed — a11y audit skipped");
  for (const v of [
    "overview",
    "work",
    "review",
    "health",
    "epics",
    "factory",
    "specs",
    "settings",
    "hidden",
    "memory",
    "crew",
    "floor",
    `ticket/${ticket.id}`,
    `repo/${encodeURIComponent(repo.id)}`,
  ]) {
    const before = consoleErrors.length;
    await page.goto(`${BASE}/#/${v}`, { waitUntil: "load" });
    // Wait for the view to paint (up to 6 s on a loaded runner), not a fixed 900 ms.
    let txt = "";
    for (let i = 0; i < 12; i++) {
      await sleep(500);
      txt = (await page.textContent("#app")) || "";
      if (txt.trim().length > 50) break;
    }
    txt.trim().length > 50 && consoleErrors.length === before
      ? ok(`view '${v}' renders (${txt.trim().length} chars, no console errors)`)
      : bad(
          `view '${v}' problem: len=${txt.trim().length} newErrors=${consoleErrors.slice(before).join(" | ")}`,
        );
    await shot(page, `view-${v}`);
    if (AXE_SOURCE) await auditA11y(page, v, "1400");
  }

  // ── 7b. layout sweep: every view at phone, tablet and laptop widths ────────
  //   appbar-overflow-760-1565: the header never scrolls the page sideways and its
  //     controls (Search, New, Logout) stay inside the viewport;
  //   mobile-overview-overflow: no view is wider than the viewport, down to 320px;
  //   settings-access-giant-icon: no 24-grid icon renders wider than 48px;
  //   squashed-clock card: no sized svg (agent clock card, repo colours, card) is squeezed below
  //     its drawn aspect ratio by a flex row (the clock card was 0px wide at 320);
  //   hero-banners-below-fold: the first board card / the board's Needs you counter are on screen;
  //   axe-gate-blind-contrast: the WCAG audit also runs at 390px.
  {
    const views = [
      "overview",
      "work",
      "review",
      "health",
      "epics",
      "factory",
      "specs",
      "settings",
      "memory",
      "crew",
      "floor",
      `ticket/${ticket.id}`,
      `repo/${encodeURIComponent(repo.id)}`,
    ];
    // 375 and 1920 too: the exploratory sweep's phone and wide desk (ui-explore/F-02).
    const sweep = [
      { w: 375, h: 812, views },
      { w: 390, h: 844, views, axe: true },
      { w: 768, h: 1000, views },
      { w: 1024, h: 768, views },
      { w: 1280, h: 800, views },
      { w: 1440, h: 900, views },
      { w: 1920, h: 1080, views },
      { w: 360, h: 780, views: ["overview", "work", "review", "floor"] },
      { w: 320, h: 640, views: ["overview", "work", "review", "floor"] },
    ];
    for (const { w, h, views: vs, axe: runAxe } of sweep) {
      const c2 = await browser.newContext({ viewport: { width: w, height: h } });
      const p2 = await c2.newPage();
      p2.on("pageerror", (err) => consoleErrors.push(`pageerror@${w}: ${err.message}`));
      await p2.goto(`${BASE}/?token=${TOKEN}#/overview`, { waitUntil: "load" });
      await sleep(900);
      const problems = [];
      for (const v of vs) {
        await p2.goto(`${BASE}/#/${v}`, { waitUntil: "load" });
        await sleep(900);
        const m = await p2.evaluate(() => {
          const vw = window.innerWidth;
          const inView = (sel) => {
            const n = document.querySelector(sel);
            if (!n) return null;
            const r = n.getBoundingClientRect();
            if (!r.width) return null; // not shown at this width
            return r.left >= -1 && r.right <= vw + 1;
          };
          const wide = [...document.querySelectorAll('#app svg[viewBox="0 0 24 24"]')]
            .map((s) => s.getBoundingClientRect().width)
            .filter((x) => x > 48);
          // A shown svg with a width/height attribute keeps its shape.
          const squashed = [...document.querySelectorAll("#app svg[width][height]")]
            .filter((s) => {
              const r = s.getBoundingClientRect();
              const aw = +s.getAttribute("width");
              const ah = +s.getAttribute("height");
              if (!r.height || !aw || !ah) return false;
              return r.width / r.height < (aw / ah) * 0.75;
            })
            .map(
              (s) =>
                `${s.getAttribute("class") || "svg"} ${s.getBoundingClientRect().width.toFixed(1)}px`,
            );
          const pipe = document.querySelector(".pipeline-panel .pipeline");
          const card = document.querySelector(".board-card");
          const sheet = document.getElementById("what-i-own");
          const needs = document.querySelector('.prod-board a.prod-cell[href="#what-i-own"]');
          return {
            sw: document.documentElement.scrollWidth,
            vw,
            vh: window.innerHeight,
            search: inView(".cmdk-trigger"),
            newBtn: inView(".btn-new"),
            logout: inView(".logout-btn"),
            wide,
            squashed,
            pipeDisplay: pipe ? getComputedStyle(pipe).display : null,
            card: card ? card.getBoundingClientRect().toJSON() : null,
            // The board's Needs you counter (a link down to the rail) is what must be
            // above the fold; the rail itself sits under the factory.
            needsTop: needs ? needs.getBoundingClientRect().top : null,
            // "N things need you" is said once in words (A-50): with rows on the rail the
            // headline's count shows on every width; the Needs you counter is its figure.
            needYouShown:
              sheet && sheet.querySelector(".own-row")
                ? [...document.querySelectorAll(".prod-board .hl-count")]
                    .filter((n) => n.getBoundingClientRect().width > 0)
                    .map((n) => n.className)
                : null,
            // The headline leads with the work: no clause opens on a ticket number.
            hlLeadsWithNumber: [...document.querySelectorAll(".prod-board .hl-block")]
              .map((n) => n.textContent.trim())
              .filter((t) => /^#\d/.test(t)),
            // The Map: an area card never clips its own words, never runs off the
            // deck, and the server's implicit "repo:<name>" scope is not an area.
            grounds: [...document.querySelectorAll(".scope-graph .scope-gnode")]
              .filter((g) => g.getBoundingClientRect().width)
              .flatMap((g) => {
                const r = g.getBoundingClientRect();
                const pitch = g.closest(".graph-scroll, .map-list").getBoundingClientRect();
                const name = g.querySelector(".sg-name")?.textContent || "?";
                const out = [];
                if (g.scrollHeight > g.clientHeight + 1) out.push(`${name} clips its words`);
                if (r.right > pitch.right + 1 || r.left < pitch.left - 1)
                  out.push(`${name} runs off the pitch`);
                if (/^repo:/.test(name)) out.push(`${name} drawn as a ground`);
                return out;
              }),
            // Health: one rule between treatment rows (the li's), not a second on the link.
            doubleRules: [...document.querySelectorAll(".needs-item .ni-link")].filter(
              (a) => parseFloat(getComputedStyle(a).borderTopWidth) > 0,
            ).length,
          };
        });
        const tag = `${v}@${w}`;
        if (m.sw > m.vw) problems.push(`${tag} scrollWidth ${m.sw} > ${m.vw}`);
        for (const k of ["search", "newBtn", "logout"])
          if (m[k] === false) problems.push(`${tag} header ${k} outside the viewport`);
        if (m.wide.length) problems.push(`${tag} ${m.wide.length} icon(s) wider than 48px`);
        if (m.squashed.length)
          problems.push(
            `${tag} ${m.squashed.length} icon(s) squashed: ${m.squashed.slice(0, 3).join(", ")}`,
          );
        if (m.pipeDisplay && m.pipeDisplay !== "flex")
          problems.push(`${tag} dev-flow strip is display:${m.pipeDisplay}`);
        if (v === "work" && m.card) {
          const onScreen = w <= 400 ? m.card.top <= m.vh : m.card.bottom <= m.vh;
          if (!onScreen && (w === 390 || w === 1280 || w === 1440))
            problems.push(`${tag} first board card below the fold (${Math.round(m.card.top)})`);
        }
        if (m.grounds.length) problems.push(`${tag} ${m.grounds.join(", ")}`);
        if (m.doubleRules) problems.push(`${tag} ${m.doubleRules} treatment rows ruled twice`);
        if (
          v === "overview" &&
          m.needYouShown &&
          (m.needYouShown.length !== 1 || m.needYouShown[0] !== "hl-count")
        )
          problems.push(
            `${tag} the need-you count is not said exactly once in the headline (${m.needYouShown.join(", ") || "none shown"})`,
          );
        if (m.hlLeadsWithNumber.length)
          problems.push(`${tag} a headline clause leads with a number: ${m.hlLeadsWithNumber[0]}`);
        if (v === "overview" && m.needsTop != null && m.needsTop > m.vh && w >= 390)
          problems.push(
            `${tag} the Needs you counter is below the fold (${Math.round(m.needsTop)})`,
          );
        if (runAxe && AXE_SOURCE) await auditA11y(p2, v, String(w));
      }
      problems.length
        ? bad(`layout @${w}px: ${problems.join("; ")}`)
        : ok(
            `layout @${w}px: ${vs.length} views fit (no sideways scroll, header controls on screen, icons sized)`,
          );
      if (w === 1440) await shot(p2, "layout-1440-overview").catch(() => {});
      await c2.close();
    }
  }

  // ── 7c. the a11y gate measures contrast: a planted 1.8:1 chip whose box sits
  //        behind a decorative ::before (which axe alone reports only as
  //        "incomplete") must FAIL. Proves the neutraliser + incomplete budget work.
  if (AXE_SOURCE) {
    await page.goto(`${BASE}/#/overview`, { waitUntil: "load" });
    await sleep(900);
    const caught = await page.evaluate(async () => {
      const host = document.createElement("div");
      host.id = "axe-self-test";
      host.innerHTML =
        '<style>#axe-self-test .chip-x::before{content:"";position:absolute;inset:0;background:linear-gradient(90deg,#ffb224,#ffb224)}</style>' +
        '<span class="chip-x" style="position:relative;display:inline-block;padding:4px 8px;background:#ffb224;color:#fff;font-size:12px">review</span>';
      document.getElementById("app").appendChild(host);
      try {
        const neutral = document.createElement("style");
        neutral.textContent = "*::before,*::after{content:none!important}";
        document.head.appendChild(neutral);
        // eslint-disable-next-line no-undef
        const r = await axe.run("#axe-self-test", {
          runOnly: { type: "rule", values: ["color-contrast"] },
        });
        neutral.remove();
        // With the neutraliser the chip's own background is measurable: a violation.
        return r.violations.length > 0;
      } finally {
        host.remove();
      }
    });
    caught
      ? ok("a11y gate self-test: a planted 1.8:1 chip behind a ::before is caught")
      : bad("a11y gate self-test: the planted 1.8:1 chip was NOT caught (contrast is unmeasured)");
  }

  // ── 8. SSE live refresh: a ticket created out-of-band appears on the board without reload
  await page.goto(`${BASE}/#/work`, { waitUntil: "load" });
  await sleep(1500);
  await api("POST", "/tickets", {
    title: "Live-stream smoke ticket",
    description: "created via API while the board is open",
  });
  const live = await waitFor(
    async () =>
      (await page.textContent("#app")).includes("Live-stream smoke ticket") ? true : null,
    "board to pick up the new ticket via SSE",
    8000,
    500,
  ).catch(() => null);
  live
    ? ok("SSE: the board refreshed itself within ~2s of an out-of-band ticket creation")
    : bad("SSE: board did not refresh within 8s (interval fallback is 3s+)");
  await shot(page, "work-live-refresh");

  // ── 9. A board move through the Move menu (Ready → Draft → Ready): the lane counts
  // follow and the glide's View Transition, skipped by the refresh that follows the
  // move, leaves no uncaught rejection in the console.
  {
    // A ticket of its own, made Ready through the API (the seed has no idle Ready one).
    const made = await api("POST", "/tickets", {
      title: "Board move smoke ticket",
      description: "moved Ready → Draft → Ready through the Move menu",
    });
    const mover = made.json.ticket || made.json;
    if (mover && mover.id)
      await api("POST", `/tickets/${mover.id}/acceptance-criteria`, {
        text: "The card moves and comes back",
      });
    const readied =
      mover && mover.id ? await api("POST", `/tickets/${mover.id}/move`, { to: "ready" }) : null;
    if (!readied || readied.status !== 200) {
      note(`board move: could not make a Ready ticket (HTTP ${readied && readied.status})`);
    } else {
      const num = `#${mover.number}`;
      const errsBefore = consoleErrors.length;
      const laneCount = (col) =>
        page.textContent(`.board-col[data-column="${col}"] .board-col-count`);
      const moveTo = async (lane) => {
        const cardLoc = page.locator(`.board-card:has(.tref:text-is("${num}"))`).first();
        await cardLoc.locator("button.card-move-btn").click();
        await page.locator(".movemenu-item", { hasText: lane }).click();
        await sleep(2500);
      };
      await page.goto(`${BASE}/#/work`, { waitUntil: "load" });
      await sleep(1500);
      const draft0 = Number(await laneCount("draft"));
      await moveTo("Draft");
      const draft1 = Number(await laneCount("draft"));
      await moveTo("Ready");
      const draft2 = Number(await laneCount("draft"));
      const newErrs = consoleErrors.slice(errsBefore);
      draft1 === draft0 + 1 && draft2 === draft0 && newErrs.length === 0
        ? ok(`board move: ${num} went to Draft and back, lane counts followed, no console errors`)
        : bad(
            `board move: draft ${draft0}→${draft1}→${draft2}, console errors: ${newErrs.join(" | ")}`,
          );
    }
  }
  // ── 10. Plan a build: an answer given while the planner asks its questions reaches the
  // Final. The planner (POST /plan-build, answered here by the page's network layer — the
  // stub worker does not plan) asks how long a link lives, the answer is "30 minutes",
  // the proposal omits it: the proposal must flag it, and confirming must create the
  // acceptance ticket WITH that criterion (real server, real POST /epics).
  {
    let turns = 0;
    await page.route("**/plan-build", async (route) => {
      turns++;
      const body =
        turns === 1
          ? { phase: "clarify", questions: ["How long should a short link stay valid?"] }
          : {
              phase: "plan",
              plan: {
                epic: { name: `Shortener ${RUN_TAG}`, description: "A link shortener" },
                tickets: [
                  {
                    title: `Shorten a URL (${RUN_TAG})`,
                    description: "POST /links returns a short code",
                    acceptanceCriteria: ["POST /links returns a short code"],
                    dependsOn: [],
                  },
                ],
              },
            };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    });
    await page.goto(`${BASE}/#/create`, { waitUntil: "load" });
    const say = async (text) => {
      await page.fill(".pb-composer .pb-input", text);
      await page.click('.pb-composer button[aria-label="Send"]');
      await sleep(1200);
    };
    await say("a link shortener");
    await say("Links expire after 30 minutes");
    const flagged = await page
      .locator(
        'section[aria-label="Requirements agreed while planning"] .pb-agreed-item.is-uncovered',
      )
      .count();
    flagged === 1
      ? ok("Plan a build: the 30-minute answer is listed and flagged as in no ticket's criteria")
      : bad(
          `Plan a build: agreed-requirement section shows ${flagged} uncovered item(s), expected 1`,
        );
    await shot(page, "plan-agreed-requirements");
    await page.click('button:has-text("Create as draft")');
    const acc = await waitFor(
      async () => {
        const list = await allTicketRows();
        return list.find((t) => t.title === `Acceptance: Shortener ${RUN_TAG}`) || null;
      },
      "acceptance ticket created",
      15000,
      500,
    ).catch(() => null);
    const view = acc ? (await api("GET", `/tickets/${acc.id}`)).json : null;
    const acs = (view && (view.acceptanceCriteria || view.acceptance_criteria)) || [];
    acs.some((a) => /Agreed during planning: Links expire after 30 minutes/.test(a.text))
      ? ok("Plan a build: the acceptance ticket carries the agreed 30-minute requirement")
      : bad(
          `Plan a build: acceptance criteria lack the agreed requirement (${acs
            .map((a) => a.text)
            .join(" | ")
            .slice(0, 300)})`,
        );
    await page.unroute("**/plan-build");
  }
} catch (err) {
  bad("harness error: " + (err?.stack || err));
  await shot(page, "error").catch(() => {});
} finally {
  await browser.close();
}

// The world's factory key stays beside the world (setup.sh exports XDG_CONFIG_HOME under $OUT): the
// approvals above were sealed with it, and nothing this run did may write a key into the operator's
// HOME. A key left there by one run used to hold the next run's first merge as unsigned_approval.
if (process.env.GAFFER_DATA) {
  const id = createHash("sha256")
    .update(`gaffer-factory-key\u0000${realpathSync(process.env.GAFFER_DATA)}`)
    .digest("hex")
    .slice(0, 24);
  const operatorKeys = path.join(os.homedir(), ".config", "gaffer", "keys");
  const worldConfig = (process.env.XDG_CONFIG_HOME ?? "").trim();
  const worldKeys = worldConfig ? path.join(worldConfig, "gaffer", "keys") : operatorKeys;
  const homeKey = path.join(operatorKeys, `${id}.key`);
  worldKeys !== operatorKeys && existsSync(path.join(worldKeys, `${id}.key`))
    ? ok("gate key: the world's approvals are sealed with a key kept beside the world")
    : bad(`gate key: the world's key is not beside the world (keys dir ${worldKeys})`);
  existsSync(homeKey) && statSync(homeKey).mtimeMs >= RUN_STARTED_MS
    ? bad(`gate key: this run wrote a key into the operator's HOME (${homeKey})`)
    : ok("gate key: nothing written into the operator's ~/.config/gaffer/keys");
} else note("GAFFER_DATA not set: the gate key location check is skipped");

console.log("\n== console errors ==");
for (const e of consoleErrors) console.log("  " + e.slice(0, 300));
console.log("== failed requests ==");
for (const f of failedRequests) console.log("  " + f.slice(0, 300));
const fails = results.filter((r) => r[0] === "FAIL").length;
writeFileSync(
  `${OUT}/results.json`,
  JSON.stringify({ results, consoleErrors, failedRequests }, null, 2),
);
console.log(
  `\nUI regression: ${results.filter((r) => r[0] === "ok").length} ok, ${fails} FAIL, ${results.filter((r) => r[0] === "note").length} notes; console errors=${consoleErrors.length}; failed requests=${failedRequests.length}`,
);
process.exit(fails > 0 ? 1 : 0);
