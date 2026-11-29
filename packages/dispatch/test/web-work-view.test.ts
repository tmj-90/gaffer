// @vitest-environment jsdom
//
// The the shift Work view:
//   - a board card is an <article>: its title is the one link and Move / the repo /
//     the by-hand action are buttons beside it, never inside a link (BRIEF §4);
//   - the yellow flag follows the server's human queue (the Overview's needs-you rail),
//     not a guess from the status;
//   - the number-or-title filter narrows the board in place, with true lane counts;
//   - the list is an output table, most urgent first, then by number.

import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const APP_JS = path.join(path.resolve(process.cwd(), "src/api/web"), "app.js");

type Card = Record<string, unknown>;
const card = (n: number, status: string, extra: Card = {}): Card => ({
  id: `t-${n}`,
  number: n,
  title: `Ticket ${n}`,
  status,
  priority: 1,
  risk_level: "low",
  updated_at: new Date(Date.UTC(2026, 9, 1) + n * 60_000).toISOString(),
  acTotal: 2,
  acSatisfied: 1,
  acEvidenced: 0,
  acEvidenceRequired: 0,
  repos: [{ id: "r1", name: "billing-api" }],
  claim: null,
  humanOwner: null,
  lastReviewFeedback: null,
  blockingCount: 0,
  ...extra,
});
const columns = (by: Record<string, Card[]>) =>
  [
    "draft",
    "ready",
    "in_progress",
    "blocked",
    "in_review",
    "in_testing",
    "ready_for_merge",
    "done",
  ].map((column) => ({ column, cards: by[column] || [] }));

let board: unknown;
let tickets: Card[] = [];
let queue: unknown = { items: [] };

function json(obj: unknown): Response {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
function stubFetch(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/board")) return json(board);
      if (url.includes("/api/human-queue")) return json(queue);
      if (url.includes("/tickets")) return json({ tickets });
      if (url.includes("/repositories")) return json({ repositories: [] });
      if (url.includes("/scope/nodes")) return json({ nodes: [] });
      if (url.includes("/claims")) return json({ claims: [] });
      if (url.includes("/api/dashboard")) return json({ summary: { ticketsByStatus: {} } });
      return json({});
    }),
  );
}
function mountShell(hash: string): void {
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
  for (let i = 0; i < 8; i++) await tick();
}

describe("web: the Match Day Work view", () => {
  beforeEach(() => {
    stubFetch();
    vi.resetModules();
    queue = { items: [] };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("builds cards as articles with the title as the only link", async () => {
    board = {
      columns: columns({ ready: [card(1, "ready")], blocked: [card(2, "blocked")] }),
      closed: [],
      wontDo: [],
    };
    mountShell("#/work");
    await loadApp();
    const cards = [...document.querySelectorAll("#app .board-card")];
    expect(cards.length).toBe(2);
    for (const c of cards) {
      expect(c.tagName).toBe("ARTICLE");
      expect(c.querySelectorAll("a").length).toBe(1);
      // no control nested in the link
      expect(c.querySelector("a button, a a")).toBeNull();
    }
    const ready = document.querySelector('[data-column="ready"] .board-card')!;
    expect(ready.querySelector(".card-move-btn")?.textContent).toContain("Move");
    expect(ready.querySelector(".card-human-btn.take-myself")).not.toBeNull();
    expect(ready.querySelector(".ac-progress")?.textContent).toBe("AC 1/2");
  });

  it("an in_review card says when the reviewer agent asked for changes (advisory)", async () => {
    board = {
      columns: columns({
        in_review: [
          card(5, "in_review", {
            advisoryReview: {
              verdict: "changes",
              reason: "add a docstring to addTask",
              at: "2026-10-01T00:00:00Z",
            },
          }),
          card(6, "in_review"),
        ],
      }),
      closed: [],
      wontDo: [],
    };
    mountShell("#/work");
    await loadApp();
    const five = document.querySelector('.board-card[data-id="t-5"] .card-advisory');
    expect(five?.textContent).toBe(
      "Reviewer agent: changes requested — add a docstring to addTask",
    );
    expect(five?.getAttribute("title")).toContain("advisory");
    expect(document.querySelector('.board-card[data-id="t-6"] .card-advisory')).toBeNull();
  });

  it("shows the yellow card for what the human queue lists, not for every status", async () => {
    board = {
      columns: columns({ in_review: [card(3, "in_review")], blocked: [card(4, "blocked")] }),
      closed: [],
      wontDo: [],
    };
    queue = { items: [{ kind: "review", label: "Review sign-off", ticket: { id: "t-3" } }] };
    mountShell("#/work");
    await loadApp();
    const review = document.querySelector('[data-column="in_review"] .board-card')!;
    expect(review.classList.contains("needs")).toBe(true);
    expect(review.querySelector(".card-needs")?.getAttribute("aria-label")).toBe(
      "Needs you: Review sign-off",
    );
    // An in-review card opens its review.
    expect(review.querySelector(".card-link")?.getAttribute("href")).toBe("#/review/t-3");
    const blocked = document.querySelector('[data-column="blocked"] .board-card')!;
    expect(blocked.querySelector(".card-needs")).toBeNull();
  });

  it("filters by number or title in place and keeps the lane counts true", async () => {
    board = {
      columns: columns({
        ready: [card(10, "ready", { title: "Partial refunds" }), card(11, "ready")],
        done: [card(12, "done", { title: "Refund export" })],
      }),
      closed: [],
      wontDo: [],
    };
    mountShell("#/work");
    await loadApp();
    const input = document.querySelector<HTMLInputElement>("#app .work-q")!;
    input.value = "refund";
    input.dispatchEvent(new Event("input"));
    await new Promise((r) => setTimeout(r, 40));
    expect(document.querySelectorAll("#app .board-card").length).toBe(2);
    expect(document.querySelector('[data-column="ready"] .board-col-count')?.textContent).toBe("1");
    expect(location.hash).toBe("#/work?q=refund");
    // The header line and the flow bar count what the lanes show (BRIEF §2).
    expect(document.querySelector("#app .view-sub")?.textContent).toBe(
      "2 of 3 tickets match \u201crefund\u201d: 1\u00a0ready · 1\u00a0done.",
    );
    const flow = document.querySelector("#app .work-flow")!.getAttribute("aria-label")!;
    expect(flow).toContain("Ready 1");
    expect(flow).toContain("Shipped 1");
    input.value = "#11";
    input.dispatchEvent(new Event("input"));
    await new Promise((r) => setTimeout(r, 40));
    const nums = [...document.querySelectorAll("#app .board-card .tref")].map((n) => n.textContent);
    expect(nums).toEqual(["#11"]);
    // The number is the shared ticketRef at card size (14px, quieter than the 16px title,
    // audit A-21) and not a second link: the title is the card's one link.
    const ref = document.querySelector("#app .board-card .tref")!;
    expect(ref.className).toBe("tref tref-s");
    expect(ref.tagName).toBe("SPAN");
    expect(document.querySelector("#app .board-card .num")).toBeNull();
    const pri = document.querySelector("#app .board-card .prio")!;
    expect(pri.textContent).toMatch(/^P\d$/);
    // "#1" is ticket 1 exactly, never #10, #11 or #12.
    input.value = "#1";
    input.dispatchEvent(new Event("input"));
    await new Promise((r) => setTimeout(r, 40));
    expect(document.querySelectorAll("#app .board-card").length).toBe(0);
    expect(document.querySelector("#app .view-sub")?.textContent).toBe(
      "None of the 3 tickets match \u201c#1\u201d.",
    );
    expect(document.querySelector<HTMLElement>("#app .work-flow")?.hidden).toBe(true);
  });

  it("lists every ticket as a league table, most urgent first", async () => {
    board = { columns: columns({}), closed: [], wontDo: [] };
    tickets = [
      card(5, "done"),
      card(2, "ready"),
      card(9, "blocked"),
      card(1, "in_review"),
      card(7, "blocked"),
    ];
    mountShell("#/work?mode=list");
    await loadApp();
    const nums = [...document.querySelectorAll("#app .wl-row .wl-num")].map((n) => n.textContent);
    expect(nums).toEqual(["#7", "#9", "#1", "#2", "#5"]);
    // The shared parts: the number is ticketRef at row size, the priority the one chip (A-20, A-24).
    expect(document.querySelector("#app .wl-row .wl-num .tref")?.className).toBe("tref tref-s");
    expect(document.querySelector("#app .wl-row .c-pri .prio")?.textContent).toMatch(/^P\d$/);
    expect(document.querySelector("#app .wl-row .pdots")).not.toBeNull();
    expect(document.querySelector(".work-mode [aria-pressed='true']")?.textContent).toBe("List");
  });
});
