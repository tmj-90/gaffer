// @vitest-environment jsdom
//
// DOM test for the Overview cycle-time/throughput data-source consolidation
// (src/api/web/app.js renderOverview):
//   - The "Cycle time" and "Throughput" KPI cards now read the ONE authoritative
//     server-side definition from GET /api/health, NOT a client-side recompute.
//   - Proof: the ticket list carries a cycle that would compute to a DIFFERENT
//     number client-side; the card must show the /api/health value regardless.

import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const APP_JS = path.join(path.resolve(process.cwd(), "src/api/web"), "app.js");
const DAY = 86_400_000;

const zeros14 = () => new Array(14).fill(0);

// A health payload whose cycle-time/throughput deliberately differ from what the
// stubbed ticket list would produce client-side.
let healthPayload: unknown = {
  total_usd: 0,
  cycle_time: { median_days: 3.5, series: zeros14() },
  throughput: { last7: 9, prev7: 3, series: zeros14() },
};

// A single done ticket with a 10-day created→done span — if the client still
// recomputed cycle time, the card would read "10.0", not the health value.
let ticketsPayload: unknown = {
  tickets: [
    {
      id: "tk-1",
      number: 1,
      status: "done",
      created_at: new Date(Date.now() - 10 * DAY).toISOString(),
      updated_at: new Date(Date.now()).toISOString(),
    },
  ],
};

function stubFetch(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const json = (obj: unknown) =>
        new Response(JSON.stringify(obj), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      if (url.includes("/api/health")) return json(healthPayload);
      if (url.includes("/api/human-queue")) return json({ items: [], counts: { total: 0 } });
      if (url.includes("/api/runs")) return json({ active: [], recent: [] });
      if (url.includes("/api/dashboard"))
        return json({ summary: { ticketsByStatus: { done: 1 } } });
      if (url.includes("/api/activity")) return json({ events: [], total: 0 });
      if (url.includes("/api/cost")) return json(null);
      if (url.includes("/api/rework/bouncing")) return json({ bouncing: [] });
      if (url.includes("/tickets")) return json(ticketsPayload);
      if (url.includes("/decisions")) return json({ decisions: [] });
      if (url.includes("/api/audit")) return json({ available: false, entries: [] });
      return json({});
    }),
  );
}

function mountShell(hash = "#/overview"): void {
  document.body.innerHTML = `
    <div id="toast" class="toast" role="alert" hidden></div>
    <div class="shell">
      <header id="appbar" class="appbar" hidden></header>
      <main id="app" class="app"><p class="loading">Loading…</p></main>
      <nav id="bottomnav" class="bottomnav" hidden></nav>
    </div>`;
  location.hash = hash;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function loadApp(): Promise<void> {
  await import(`${pathToFileURL(APP_JS).href}?t=${Date.now()}-${Math.random()}`);
  await tick();
  await tick();
  await tick();
}

/** Find the .kpi-val text for the KPI card whose label matches. */
function kpiValue(label: string): string | null {
  const cards = Array.from(document.querySelectorAll(".kpi"));
  for (const card of cards) {
    if (card.querySelector(".kpi-label")?.textContent === label) {
      return card.querySelector(".kpi-val")?.textContent ?? null;
    }
  }
  return null;
}

describe("web: Overview cycle-time/throughput from /api/health", () => {
  beforeEach(() => {
    stubFetch();
    mountShell();
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("renders cycle-time and throughput from /api/health, not a client recompute", async () => {
    // the shift: the flow panel (cycle time, throughput…) lives in the Health view
    // (the maintenance board); the Overview is the comp's reference panels (needs-you rail, board).
    location.hash = "#/health";
    await loadApp();

    // Cycle time reads the server value (3.5), NOT the 10-day client cycle.
    expect(kpiValue("Cycle time")).toBe("3.5");
    // Throughput reads the server last7 (9), NOT the single stubbed done ticket.
    expect(kpiValue("Throughput")).toBe("9");
  });

  it("hero status names the event-log integrity: intact with the count, ALTERED with the seq", async () => {
    healthPayload = {
      total_usd: 0,
      cycle_time: { median_days: 3.5, series: zeros14() },
      throughput: { last7: 9, prev7: 3, series: zeros14() },
      event_log: { chain_ok: true, events: 17, broken_at_seq: null, reason: null },
    };
    await loadApp();
    let status = document.querySelector(".view-hero-status");
    expect(status?.textContent).toContain("event log intact (17 events)");
    expect(status?.classList.contains("ok")).toBe(true);

    vi.resetModules();
    document.body.innerHTML = "";
    mountShell();
    healthPayload = {
      total_usd: 0,
      cycle_time: { median_days: 3.5, series: zeros14() },
      throughput: { last7: 9, prev7: 3, series: zeros14() },
      event_log: { chain_ok: false, events: 17, broken_at_seq: 9, reason: "content" },
    };
    await loadApp();
    status = document.querySelector(".view-hero-status");
    expect(status?.textContent).toContain("event log ALTERED at seq 9");
    expect(status?.classList.contains("ok")).toBe(false);

    // Restore for other tests.
    healthPayload = {
      total_usd: 0,
      cycle_time: { median_days: 3.5, series: zeros14() },
      throughput: { last7: 9, prev7: 3, series: zeros14() },
    };
  });

  it("the Overview asks for the lighter summary read; Health asks for its window", async () => {
    const urls = () =>
      (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
        .map((c) => String(c[0]))
        .filter((u) => u.includes("/api/health"));
    await loadApp();
    expect(urls().length).toBeGreaterThan(0);
    // The Overview reads the ledger figures and the event log only: never the full payload.
    expect(urls().every((u) => u.includes("view=summary"))).toBe(true);

    vi.resetModules();
    document.body.innerHTML = "";
    stubFetch();
    mountShell("#/health");
    await loadApp();
    // Health sends the window its four measures and the Inspection record cover.
    expect(urls().length).toBeGreaterThan(0);
    expect(urls().every((u) => /window_days=30\b/.test(u) && !u.includes("view="))).toBe(true);
  });

  it("falls back to a zeroed shape when /api/health is unavailable", async () => {
    healthPayload = null;
    ticketsPayload = { tickets: [] };
    location.hash = "#/health";
    await loadApp();

    // With no health payload the cells still render, as dashes, never a zero (F-E3).
    expect(kpiValue("Cycle time")).toBe("\u2014");
    expect(kpiValue("Throughput")).toBe("\u2014");

    // Restore for other tests.
    healthPayload = {
      total_usd: 0,
      cycle_time: { median_days: 3.5, series: zeros14() },
      throughput: { last7: 9, prev7: 3, series: zeros14() },
    };
    ticketsPayload = { tickets: [] };
  });

  it("reads the summary over Health's 30-day window and labels the accepted-change price", async () => {
    healthPayload = {
      total_usd: 12,
      cost_per_shipped_usd: 3,
      shipped_count: 4,
      accepted_change: {
        window_days: 30,
        accepted_changes: 4,
        cost_per_accepted_change_usd: 2.5,
        attempts_per_accepted_change: 1.5,
      },
      cycle_time: { median_days: 3.5, series: zeros14() },
      throughput: { last7: 9, prev7: 3, series: zeros14() },
    };
    await loadApp();
    for (let i = 0; i < 8; i++) await tick();
    const urls = (fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) =>
      String(c[0]),
    );
    const health = urls.filter((u) => u.includes("/api/health"));
    expect(health.length).toBeGreaterThan(0);
    for (const u of health) {
      expect(u).toContain("view=summary");
      expect(u).toContain("window_days=30");
    }
    const facts = [...document.querySelectorAll(".cost-facts > div")].find(
      (d) => d.querySelector("dt")?.textContent === "Per accepted change",
    )!;
    expect(facts.querySelector("dd")?.textContent).toContain("$2.50");
    expect(facts.querySelector("small")?.textContent).toBe(
      "last 30 days · 4 accepted · 1.5 attempts each, every attempt counted",
    );
  });
});
