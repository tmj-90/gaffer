// @vitest-environment jsdom
//
// The home's factory floor (#/overview, src/api/web/js/views/factory.js and
// factory-model.js): the scene is drawn from the real tickets and moves only on
// real data.
//   - a parcel per open ticket (and per ticket despatched today) at the station its
//     status maps to through THE one table; cancelled and old done tickets are not drawn;
//   - keyed: the same data applied twice changes nothing in the DOM; a status change
//     moves exactly that parcel (its element kept); slots never shift;
//   - no timer moves anything: an hour of fake time with no new data changes no
//     parcel, counter or lorry;
//   - machines follow real work: arms on live claims, the scanner on review, the press
//     on testing, the crane on an approved ticket; the lorry leaves only on a landing
//     seen between two refreshes, never on first load;
//   - a station draws a fixed number of parcels and counts the rest in a crate that
//     links to the filtered Work list (0, 1, 7, 40 and 400 tickets; 0, 3, 12 agents);
//   - hostile titles stay text; the station list says every station and ticket in
//     order; reduced motion turns the motion off; #/floor lands on the home;
//   - every needs-you kind renders on the rail with its action, which opens the same
//     sheet it always did; a scoped principal's home is the Work board.

import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { batchedReads } from "./helpers/batchedReads.js";

const WEB = path.resolve(process.cwd(), "src/api/web");
const APP_JS = path.join(WEB, "app.js");
const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
const soon = (min: number) => new Date(Date.now() + min * 60e3).toISOString();

const CLUB = {
  name: "Factory FC",
  short_name: "FFC",
  kit_primary: null,
  kit_secondary: null,
  name_effective: "Factory FC",
  short_name_effective: "FFC",
  updated_by: null,
  updated_at: null,
};
const SQUAD = [
  {
    agent_id: "ag-2",
    display_name: "Kev",
    display_name_effective: "Kev",
    default_display_name: "Delivery 2",
    shirt_number: 9,
    role: "delivery",
    registered_name: "crew-delivery-02",
    agent_type: "coding_agent",
    status: "active",
  },
];

type T = { id: string; number: number; title: string; status: string; updated_at: string };
const tk = (number: number, status: string, title = `Ticket ${number}`, min = 5): T => ({
  id: `tk-${number}`,
  number,
  title,
  status,
  updated_at: ago(min),
});

type Payload = {
  tickets: T[];
  claims?: unknown[];
  items?: unknown[];
  whoami?: unknown;
  today?: number | null;
  down?: boolean;
};
let P: Payload = { tickets: [] };

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      batchedReads(async (input: RequestInfo | URL) => {
        const url = String(input);
        const json = (obj: unknown, status = 200) =>
          new Response(JSON.stringify(obj), {
            status,
            headers: { "content-type": "application/json" },
          });
        const pathOnly = new URL(url, "http://x").pathname;
        if (P.down) throw new TypeError("Failed to fetch");
        if (url.includes("/api/whoami")) return json(P.whoami || { capability: "full" });
        if (url.includes("/api/squad")) return json({ club: CLUB, agents: SQUAD });
        if (url.includes("/api/club")) return json({ club: CLUB });
        if (url.includes("/api/board"))
          return json({
            columns: [{ key: "all", cards: P.tickets.map((t) => ({ ...t, repos: [] })) }],
            closed: [],
            wontDo: [],
          });
        const m = /^\/tickets\/(tk-\d+)$/.exec(pathOnly);
        if (m) {
          const t = P.tickets.find((x) => x.id === m[1]);
          return json({ ticket: t, events: [], repositories: [], scopes: [] });
        }
        if (url.includes("/claims")) return json({ claims: P.claims || [] });
        if (url.includes("/agents"))
          return json({ agents: [{ id: "ag-2", display_name: "crew-delivery-02" }] });
        if (url.includes("/api/dashboard"))
          return json({ summary: { ticketsByStatus: {}, deliveredToday: 1 } });
        if (url.includes("/api/human-queue")) {
          // An item with `waitedFrom` has waited since then: the server's waitedMs grows.
          const items = (P.items || []).map((i) => {
            const from = (i as { waitedFrom?: number }).waitedFrom;
            return from ? { ...(i as object), waitedMs: Date.now() - from } : i;
          });
          return json({ items, counts: { total: items.length } });
        }
        if (url.includes("/api/cost"))
          return json(P.today === null ? {} : { today_usd: P.today ?? 4.1, total_usd: 9 });
        if (url.includes("/api/settings"))
          return json({
            settings: [
              { key: "GAFFER_DAILY_BUDGET_USD", value: "20", effective: "20" },
              { key: "GAFFER_CONCURRENCY", value: "3", effective: "3" },
            ],
          });
        if (url.includes("/api/runs")) return json({ active: [], recent: [] });
        if (url.includes("/api/activity")) return json({ events: [], total: 0 });
        if (url.includes("/decisions")) return json({ decisions: [] });
        if (url.includes("/scope/nodes")) return json({ nodes: [] });
        if (url.includes("/tickets")) return json({ tickets: P.tickets });
        return json({});
      }),
    ),
  );
}

function mountShell(hash: string): void {
  document.body.innerHTML = `
    <div id="toast" class="toast" role="alert" hidden></div>
    <div id="sr-status"></div>
    <div class="shell">
      <header id="appbar" class="appbar" hidden></header>
      <main id="app" class="app"><p class="loading">Loading…</p></main>
      <nav id="bottomnav" class="bottomnav" hidden></nav>
    </div>`;
  location.hash = hash;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
async function until<R>(fn: () => R | null | undefined | false, n = 200): Promise<R> {
  for (let i = 0; i < n; i++) {
    const v = fn();
    if (v) return v;
    await tick();
  }
  throw new Error("condition not met");
}
let stamp = "";
const boot = () => {
  stamp = `${Date.now()}-${Math.random()}`;
  return import(`${pathToFileURL(APP_JS).href}?t=${stamp}`);
};
/** A module of the booted dashboard (the same instance the page uses). */
const mod = (rel: string) => import(`${pathToFileURL(path.join(WEB, rel)).href}?t=${stamp}`);
const sceneReady = () =>
  until(() => document.querySelector(".fx-scene svg") && document.querySelector(".fx-scene"));
const parcel = (n: number) => document.querySelector<SVGAElement>(`.fx-parcel[data-n="${n}"]`);

/** A floor with one ticket in every status, Kev (No. 9) on #3, #7 blocked and needing you. */
function full(): Payload {
  return {
    tickets: [
      tk(1, "draft"),
      tk(2, "ready"),
      tk(3, "in_progress", "Wire the invoice totals"),
      tk(4, "in_review", "Fix the login redirect"),
      tk(5, "in_testing"),
      tk(6, "ready_for_merge"),
      tk(7, "blocked", "Repeat orders"),
      tk(8, "done", "Shipped today", 1),
      tk(9, "done", "Shipped long ago", 60 * 24 * 3),
      tk(10, "cancelled"),
      tk(11, "refining"),
    ],
    claims: [
      {
        ticket_id: "tk-3",
        ticket_number: 3,
        agent_id: "ag-2",
        agent_display_name: "crew-delivery-02",
        expires_at: soon(10),
      },
    ],
    items: [
      {
        kind: "parked",
        ticket: { id: "tk-7", number: 7, title: "Repeat orders" },
        reason: "tests fail",
      },
    ],
  };
}

describe("web: the factory floor on the home", () => {
  beforeEach(() => {
    vi.resetModules();
    P = full();
    stubFetch();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = `<div id="toast" hidden></div>`;
  });

  // First in the file: no earlier boot's refresh interval is left running beside it.
  it("an hour with no new data moves nothing: no parcel, counter or lorry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // The claim stays live through the hour (a claim that goes stale is new data).
    (P.claims![0] as { expires_at: string }).expires_at = soon(600);
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const snap = () =>
      JSON.stringify({
        parcels: [...document.querySelectorAll<SVGAElement>(".fx-parcel")].map((a) => [
          a.dataset.n,
          a.style.transform,
        ]),
        counters: [...document.querySelectorAll(".fx-flip, .fx-st-n")].map((n) => n.textContent),
        lorry: [
          document.querySelector(".fx-lorry")?.getAttribute("class"),
          document.querySelector(".fx-lorry")?.getAttribute("data-load"),
        ],
      });
    const first = snap();
    const scene = document.querySelector(".fx-scene")!;
    const seen: MutationRecord[] = [];
    const mo = new MutationObserver((r) => seen.push(...r));
    mo.observe(scene, { subtree: true, attributes: true, childList: true, characterData: true });
    await vi.advanceTimersByTimeAsync(3600e3);
    mo.disconnect();
    seen.push(...mo.takeRecords());
    expect(document.querySelector(".fx-scene")).toBe(scene);
    expect(snap()).toBe(first);
    expect(seen).toHaveLength(0);
    // An hour is 400 refreshes of the whole page: about ten seconds alone and more beside
    // the rest of the suite, so this one test has its own limit.
  }, 120_000);

  it("places each ticket at its station through the one table; the list says it in words", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const { FLOOR_STATION_OF } = await mod("js/views/factory-model.js");
    for (const t of P.tickets) {
      const a = parcel(t.number);
      if (t.status === "cancelled" || t.number === 9) {
        expect(a, `#${t.number}`).toBeNull();
        continue;
      }
      expect(a?.dataset.station, `#${t.number}`).toBe(FLOOR_STATION_OF[t.status]);
      expect(a?.getAttribute("href")).toBe(`#/ticket/${t.id}`);
    }
    expect(parcel(4)?.getAttribute("aria-label")).toBe("#4 Fix the login redirect, in review");
    expect(parcel(7)?.getAttribute("aria-label")).toBe("#7 Repeat orders, blocked, needs you");
    // The station list: every station in lifecycle order, its count, its tickets.
    const rows = [...document.querySelectorAll<HTMLElement>(".fx-stations > li")];
    expect(rows.map((r) => r.dataset.station)).toEqual([
      "drawing",
      "stores",
      "assembly",
      "inspection",
      "testrig",
      "loading",
      "despatch",
      "jam",
    ]);
    const count = (k: string) =>
      document.querySelector(`.fx-stations li[data-station="${k}"] .fx-st-count`)?.textContent;
    expect(count("drawing")).toBe("2");
    expect(count("despatch")).toBe("1");
    const links = [...document.querySelectorAll(".fx-stations a")].map((a) => a.textContent);
    expect(links).toEqual(["#1", "#11", "#2", "#3", "#4", "#5", "#6", "#8", "#7"]);
    // The station sign counts match the list.
    expect(document.querySelectorAll(".fx-st-n")[0]?.textContent).toBe("2");
    // The nav: no separate Floor entry; the home is called Floor.
    const areas = [...document.querySelectorAll<HTMLElement>("#appbar .nav-link")].map(
      (a) => a.dataset.area,
    );
    expect(areas).not.toContain("floor");
    expect(document.querySelector('#appbar .nav-link[data-area="overview"]')?.textContent).toBe(
      "Floor",
    );
  });

  it("an old #/floor link lands on the home", async () => {
    mountShell("#/floor");
    await boot();
    await sceneReady();
    expect(document.getElementById("app")?.dataset.view).toBe("overview");
    expect(
      document
        .querySelector('#appbar .nav-link[data-area="overview"]')
        ?.getAttribute("aria-current"),
    ).toBe("page");
    expect(document.title).toBe("Floor · Gaffer");
  });

  it("flags: yellow is exactly the needs-you tickets, red is blocked or failed; the jam beacon", async () => {
    P.tickets.push(tk(12, "failed"), tk(13, "paused"));
    P.items = [
      ...(P.items || []),
      { kind: "review", ticket: { id: "tk-4", number: 4, title: "Fix the login redirect" } },
    ];
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(parcel(4)?.classList.contains("is-needs")).toBe(true);
    expect(parcel(2)?.classList.contains("is-needs")).toBe(false);
    expect(parcel(7)?.classList.contains("is-red")).toBe(true);
    expect(parcel(12)?.classList.contains("is-red")).toBe(true);
    expect(parcel(13)?.classList.contains("is-red")).toBe(false);
    expect(document.querySelector(".fx-beacon.is-on")).not.toBeNull();
    // The CSS paints the needs flag yellow and nothing else in the scene yellow.
    const css = readFileSync(path.join(WEB, "css/views/factory.css"), "utf8");
    const yellow = css.split("\n").filter((l) => l.includes("--yellow"));
    expect(yellow.length).toBeGreaterThan(0);
    const allowed = /is-needs|fx-key-needs|focus-visible|outline-color/;
    const blocks = css.split("}").filter((b) => b.includes("--yellow"));
    for (const b of blocks) expect(b, b).toMatch(allowed);
  });

  it("an empty jam bay keeps its beacon dark", async () => {
    P = { tickets: [tk(2, "ready")] };
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(document.querySelector(".fx-beacon")).not.toBeNull();
    expect(document.querySelector(".fx-beacon.is-on")).toBeNull();
  });

  it("a live claim works a robot arm in the agent's number; a stale claim does not", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const arm = document.querySelector(".fx-arm.is-working")!;
    expect(arm.querySelector(".fx-bot-no")?.textContent).toBe("9");
    expect(arm.getAttribute("data-agent")).toBe("ag-2");
    expect(parcel(3)?.getAttribute("aria-label")).toBe(
      "#3 Wire the invoice totals, in progress, Kev (No. 9) on it",
    );
    // The robots wear the factory's own colours, through the colours' contrast guards.
    const css = readFileSync(path.join(WEB, "css/views/factory.css"), "utf8");
    expect(/\.fx-bot-plate\s*\{([^}]*)\}/.exec(css)?.[1]).toMatch(/fill:\s*var\(--brand\)/);
    expect(/\.fx-arm-in\s*\{([^}]*)\}/.exec(css)?.[1]).toMatch(/stroke:\s*var\(--trim\)/);

    vi.resetModules();
    document.body.innerHTML = "";
    P = full();
    (P.claims![0] as { expires_at: string }).expires_at = ago(10);
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(document.querySelector(".fx-arm.is-working")).toBeNull();
    expect(parcel(3)?.getAttribute("aria-label")).toBe("#3 Wire the invoice totals, in progress");
  });

  it("the running cost: the tank and the gauge say today's spend against the daily budget", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(document.querySelector(".fx-tank-v")?.textContent).toBe("$4.10");
    expect(document.querySelector(".fx-tank-cap")?.textContent).toBe("of $20 today");
    expect(document.querySelector(".prod-gauge")?.getAttribute("aria-label")).toBe(
      "Running cost $4.10 of the $20 daily budget (21%).",
    );
  });

  it("the gauge's last stretch is neutral: red says blocked or failed, not a budget scale", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(document.querySelector(".prod-dial-end")).not.toBeNull();
    const css = readFileSync(path.join(WEB, "css/views/factory.css"), "utf8");
    const rule = /\.prod-dial-end\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(rule).toContain("stroke: var(--board-ink-3)");
    expect(css).not.toMatch(/\.prod-dial[\w-]*\s*\{[^}]*--board-red/);
  });

  it("an unread cost is said as not read, never as zero", async () => {
    P.today = null;
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(document.querySelector(".fx-tank-v")?.textContent).toBe("not read");
    expect(document.querySelector(".prod-money")?.textContent).toBe("not read");
  });

  it("a quiet floor says so, before and after the day's merges", async () => {
    P = { tickets: [tk(9, "done", "Old", 60 * 24 * 3)] };
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(document.querySelector(".fl-quiet .es-title")?.textContent).toBe(
      "The floor is quiet: no live tickets. Plan a build to start the shift.",
    );
    expect(document.querySelectorAll(".fx-parcel").length).toBe(0);

    vi.resetModules();
    document.body.innerHTML = "";
    P = { tickets: [tk(9, "done", "Merged earlier", 1), tk(10, "done", "Merged", 0)] };
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(document.querySelectorAll(".fx-parcel").length).toBe(2);
    expect(document.querySelector(".fl-quiet .es-title")?.textContent).toBe(
      "The floor is quiet: no live tickets, 2 despatched today. Plan a build to start the next one.",
    );
  });

  it("a hostile title stays text: in the parcel, its name, the list and the rail", async () => {
    const evil = `<img src=x onerror="window.__pwned=1"><svg onload="window.__pwned=1">`;
    P = {
      tickets: [tk(2, "blocked", evil)],
      items: [{ kind: "parked", ticket: { id: "tk-2", number: 2, title: evil }, reason: evil }],
    };
    mountShell("#/overview");
    await boot();
    await sceneReady();
    await until(() => document.querySelector("#what-i-own .own-row"));
    expect(document.querySelector("#app img")).toBeNull();
    expect(document.querySelector(".fx-scene svg svg")).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(parcel(2)?.getAttribute("aria-label")).toContain(evil);
    expect(parcel(2)?.querySelector("title")?.textContent).toContain(evil);
    expect(document.querySelector(".fx-stations a")?.getAttribute("title")).toBe(evil);
  });

  it("a refresh with new data moves exactly the parcel whose status changed, and keeps its element", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const before = new Map(
      [...document.querySelectorAll<SVGAElement>(".fx-parcel")].map((a) => [a, a.style.transform]),
    );
    const two = parcel(2)!;
    expect(two.dataset.station).toBe("stores");
    P.tickets.find((t) => t.number === 2)!.status = "in_review";
    P.tickets.find((t) => t.number === 2)!.updated_at = ago(0);
    const { refreshCurrentView } = await mod("js/live.js");
    refreshCurrentView();
    await until(() => parcel(2)?.dataset.station === "inspection");
    expect(parcel(2)).toBe(two);
    const moved = [...before].filter(([a, tf]) => a.isConnected && a.style.transform !== tf);
    expect(moved.map(([a]) => a.dataset.n)).toEqual(["2"]);
    // Every other parcel kept its element.
    for (const [a] of before) expect(a.isConnected).toBe(true);
    // The scanner was already on (#4 in review); the lorry did not move.
    expect(document.querySelector(".fx-lorry")?.classList.contains("is-leaving")).toBe(false);
  });

  it("the lorry leaves only when a ticket is seen to land, never on first load", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const lorry = document.querySelector(".fx-lorry")!;
    // #8 was already done at first load: it sits at Despatch, the lorry stays.
    expect(lorry.classList.contains("is-leaving")).toBe(false);
    expect(lorry.getAttribute("data-load")).toBe("");
    const six = P.tickets.find((t) => t.number === 6)!;
    six.status = "done";
    six.updated_at = ago(0);
    const { refreshCurrentView } = await mod("js/live.js");
    refreshCurrentView();
    await until(() => lorry.classList.contains("is-leaving"));
    expect(lorry.getAttribute("data-load")).toBe("#6");
    expect(parcel(6)?.dataset.station).toBe("despatch");
    expect(document.querySelector(".fx-load")?.textContent).toMatch(/^The lorry left with #6 at /);
    expect(document.querySelector(".fx-cargo text")?.textContent).toBe("6");
  });

  it("every needs-you kind hangs on the rail with its action, which opens the same sheet", async () => {
    const t = (n: number, status: string) => tk(n, status);
    P = {
      tickets: [
        t(1, "blocked"),
        t(2, "in_review"),
        t(3, "ready_for_merge"),
        t(4, "paused"),
        t(5, "draft"),
        t(6, "refining"),
        t(7, "ready"),
      ],
      items: [
        { kind: "parked", ticket: { id: "tk-1", number: 1, title: "A" }, reason: "stuck" },
        { kind: "review", ticket: { id: "tk-2", number: 2, title: "B" }, reason: "delivered" },
        { kind: "awaiting_merge", ticket: { id: "tk-3", number: 3, title: "C" }, reason: "held" },
        { kind: "paused", ticket: { id: "tk-4", number: 4, title: "D" }, reason: "turn cap" },
        { kind: "ready_approval", ticket: { id: "tk-5", number: 5, title: "E" }, reason: "risk" },
        { kind: "decision", decisionId: "d-1", title: "Which way?", reason: "Pick one" },
        { kind: "lore_drafts", loreDrafts: 2, reason: "2 drafts" },
        {
          kind: "dependency_cancelled",
          ticket: { id: "tk-6", number: 6, title: "F" },
          reason: "dep gone",
        },
        {
          kind: "reviewer_assignment",
          ticket: { id: "tk-7", number: 7, title: "G" },
          reason: "assign",
        },
      ],
    };
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const rows = await until(() => {
      const r = document.querySelectorAll<HTMLElement>("#what-i-own .own-well > li .own-row");
      return r.length === 9 ? r : null;
    });
    expect([...rows].map((r) => r.dataset.kind)).toEqual(
      P.items!.map((i) => (i as { kind: string }).kind),
    );
    const act = (kind: string) =>
      document.querySelector<HTMLElement>(`#what-i-own .own-row[data-kind="${kind}"] .own-act`);
    expect(act("review")?.getAttribute("href")).toBe("#/review/tk-2");
    expect(act("lore_drafts")?.getAttribute("href")).toBe("#/memory");
    expect(act("dependency_cancelled")?.getAttribute("href")).toBe("#/ticket/tk-6");
    for (const kind of ["parked", "awaiting_merge", "paused", "ready_approval", "decision"]) {
      const b = act(kind) as HTMLButtonElement;
      expect(b?.tagName, kind).toBe("BUTTON");
      document.getElementById("sheet-title")?.remove();
      b.click();
      const title = await until(() => document.getElementById("sheet-title"));
      expect(title.textContent, kind).not.toBe("");
      document.querySelector<HTMLButtonElement>('.sheet-head button[aria-label="Close"]')?.click();
    }
  });

  it("a read token's rail buttons are off; a scoped principal's home is the Work board", async () => {
    P.whoami = { capability: "read" };
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const b = await until(() =>
      document.querySelector<HTMLButtonElement>("#what-i-own button.own-act"),
    );
    expect(b.disabled).toBe(true);

    vi.resetModules();
    document.body.innerHTML = "";
    P = full();
    P.whoami = {
      capability: "full",
      actor: { type: "human", id: "a-only" },
      principal: { id: "p1", name: "a-only" },
      scope: { tickets: ["tk-2"] },
    };
    mountShell("#/overview");
    await boot();
    await until(() => document.getElementById("app")?.dataset.view === "work");
    for (let i = 0; i < 10; i++) await tick();
    expect(document.querySelector(".fx-scene")).toBeNull();
  });

  it("the rail clamps a long card body to four lines, and More opens it", async () => {
    const long = `Onboarding intake for 'taskflow-mini'. ${"What should agents know about this part? ".repeat(8)}`;
    P = {
      tickets: [tk(4, "in_review", "Fix the login redirect")],
      items: [
        {
          kind: "decision",
          decisionId: "d-1",
          title: "Onboarding intake (8 questions)",
          reason: long,
        },
        {
          kind: "review",
          ticket: { id: "tk-4", number: 4, title: "Fix the login redirect" },
          reason: "delivered",
        },
      ],
    };
    mountShell("#/overview");
    await boot();
    const rows = await until(() => {
      const r = document.querySelectorAll<HTMLElement>("#what-i-own .own-row");
      return r.length === 2 ? r : null;
    });
    const body = rows[0]!.querySelector<HTMLElement>(".own-reason")!;
    expect(body.textContent).toBe(long);
    expect(body.classList.contains("is-clamped")).toBe(true);
    const more = rows[0]!.querySelector<HTMLButtonElement>("button.own-more")!;
    more.click();
    expect(body.classList.contains("is-clamped")).toBe(false);
    expect(rows[1]!.querySelector("button.own-more")).toBeNull();
  });

  // The reviewer's cases: what a refresh can bring, and what the scene must do with it.
  const refreshNow = async () => {
    const { refreshCurrentView } = await mod("js/live.js");
    refreshCurrentView();
  };
  const transforms = () =>
    new Map(
      [...document.querySelectorAll<SVGAElement>(".fx-parcel")].map((a) => [
        a.dataset.n,
        a.style.transform,
      ]),
    );

  it("a re-render for unrelated data (a waiting clock ticking) moves nothing in the scene", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    (P.items![0] as { waitedFrom?: number }).waitedFrom = Date.now() - 5 * 60e3;
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const scene = document.querySelector(".fx-scene")!;
    const page = document.querySelector("#app > .view-overview")!;
    const first = transforms();
    const seen: MutationRecord[] = [];
    const mo = new MutationObserver((r) => seen.push(...r));
    mo.observe(scene, { subtree: true, attributes: true, childList: true, characterData: true });
    // Three minutes: the waited time changes the page's signature every minute.
    await vi.advanceTimersByTimeAsync(3 * 60e3);
    await until(() => document.querySelector("#app > .view-overview") !== page);
    mo.disconnect();
    seen.push(...mo.takeRecords());
    expect(document.querySelector(".fx-scene")).toBe(scene);
    expect(transforms()).toEqual(first);
    expect(seen).toHaveLength(0);
    expect(document.querySelector(".fx-lorry")?.classList.contains("is-leaving")).toBe(false);
  });

  it("a claim that goes stale with no other change stops its robot at the next refresh", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    (P.claims![0] as { expires_at: string }).expires_at = soon(2);
    mountShell("#/overview");
    await boot();
    await sceneReady();
    expect(document.querySelector(".fx-arm.is-working")).not.toBeNull();
    const working = () =>
      [...document.querySelectorAll(".prod-cell")]
        .find((c) => c.querySelector(".prod-lab")?.textContent === "Agents working")
        ?.querySelector(".fx-flip")?.textContent;
    expect(working()).toBe("1");
    vi.setSystemTime(Date.now() + 5 * 60e3);
    await refreshNow();
    await until(() => !document.querySelector(".fx-arm.is-working"));
    // The counter says what the arms show: nobody is working on a claim past its heartbeat.
    expect(working()).toBe("0");
    expect(parcel(3)?.dataset.station).toBe("assembly");
    expect(parcel(3)?.getAttribute("aria-label")).toBe("#3 Wire the invoice totals, in progress");
  });

  it("a failed refresh leaves the scene as it stood", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const scene = document.querySelector(".fx-scene")!;
    const first = transforms();
    P.tickets.find((t) => t.number === 2)!.status = "in_review";
    P.down = true;
    await refreshNow();
    for (let i = 0; i < 20; i++) await tick();
    expect(document.querySelector(".fx-scene")).toBe(scene);
    expect(transforms()).toEqual(first);
    expect(parcel(2)?.dataset.station).toBe("stores");
  });

  it("backwards, gone, two landings at once: each parcel does what its ticket did", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const first = transforms();
    const lorry = document.querySelector(".fx-lorry")!;
    const by = (n: number) => P.tickets.find((t) => t.number === n)!;
    // Out of order: the same tickets in another order move nothing.
    P.tickets.reverse();
    by(1).updated_at = ago(0); // a change the page notices, so it re-renders
    await refreshNow();
    await until(() => document.querySelector("#app > .view-overview"));
    for (let i = 0; i < 20; i++) await tick();
    expect(transforms()).toEqual(first);
    // In review back to in progress; one cancelled; two land at once.
    by(4).status = "in_progress";
    by(2).status = "cancelled";
    by(5).status = "done";
    by(6).status = "done";
    for (const n of [2, 4, 5, 6]) by(n).updated_at = ago(0);
    await refreshNow();
    await until(() => lorry.classList.contains("is-leaving"));
    expect(parcel(4)?.dataset.station).toBe("assembly");
    expect(parcel(2)).toBeNull();
    expect(lorry.getAttribute("data-load")).toBe("#5, #6");
    const now = transforms();
    const changed = [...first].filter(([n, tf]) => now.get(n) !== tf).map(([n]) => n);
    expect(changed.sort()).toEqual(["2", "4", "5", "6"]);
  });

  it("a page hidden during a change shows it, and the landing, once it is shown again", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const lorry = document.querySelector(".fx-lorry")!;
    const six = P.tickets.find((t) => t.number === 6)!;
    six.status = "done";
    six.updated_at = ago(0);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    await refreshNow();
    for (let i = 0; i < 20; i++) await tick();
    expect(parcel(6)?.dataset.station).toBe("loading");
    expect(lorry.classList.contains("is-leaving")).toBe(false);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    await refreshNow();
    await until(() => lorry.classList.contains("is-leaving"));
    expect(parcel(6)?.dataset.station).toBe("despatch");
  });

  it("a focused parcel keeps the focus when a refresh carries the scene and when it moves", async () => {
    mountShell("#/overview");
    await boot();
    await sceneReady();
    const two = parcel(2)!;
    two.focus();
    expect(document.activeElement).toBe(two);
    const t1 = P.tickets.find((t) => t.number === 1)!;
    t1.status = "ready";
    t1.updated_at = ago(0);
    await refreshNow();
    await until(() => parcel(1)?.dataset.station === "stores");
    expect(document.activeElement).toBe(two);
    const t2 = P.tickets.find((t) => t.number === 2)!;
    t2.status = "in_progress";
    t2.updated_at = ago(0);
    await refreshNow();
    await until(() => parcel(2)?.dataset.station === "assembly");
    expect(parcel(2)).toBe(two);
    expect(document.activeElement).toBe(two);
  });

  it("at phone width the drawing scrolls inside its own box, never the page", () => {
    const css = readFileSync(path.join(WEB, "css/views/factory.css"), "utf8");
    expect(/\.fx-box-in\s*\{([^}]*)\}/.exec(css)?.[1]).toMatch(/overflow-x:\s*auto/);
    const narrow = css.slice(css.indexOf("@media (max-width: 1180px)"));
    expect(narrow).toMatch(/\.fx-svg \{\s*min-width: \d+px;/);
  });
});

/* ---- the scene on its own: a model in, the DOM out --------------------------- */

type F = Record<string, unknown>;
function world(
  tickets: T[],
  opts: {
    claims?: unknown[];
    agents?: unknown[];
    items?: unknown[];
    health?: unknown;
    today?: number | null;
    budget?: number | null;
    lifetime?: number | null;
  } = {},
): F {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const claims = (opts.claims || []) as Array<{ ticket_id: string }>;
  return {
    now: Date.now(),
    items: opts.items || [],
    tickets,
    byId,
    claims,
    claimByTicket: new Map(claims.map((c) => [c.ticket_id, c])),
    details: new Map(),
    runByTicket: new Map(),
    agents: opts.agents || [],
    cost: opts.today === null ? null : { today_usd: opts.today ?? 1, total_usd: 30 },
    budget: opts.budget === undefined ? 10 : opts.budget,
    lifetimeBudget: opts.lifetime ?? null,
    health: opts.health || null,
    factoryName: "Northwind Works",
  };
}
const many = (n: number, status: string, from = 1) =>
  Array.from({ length: n }, (_, i) => tk(from + i, status));

describe("web: the factory scene, model in, DOM out", () => {
  let M: Record<string, (...a: never[]) => unknown>;
  let S: Record<string, (...a: never[]) => unknown>;
  beforeEach(async () => {
    vi.resetModules();
    // The toast region stays: a refresh an earlier boot scheduled may still report into it.
    document.body.innerHTML = `<div id="toast" hidden></div><main id="app"></main>`;
    stamp = `${Date.now()}-${Math.random()}`;
    M = await mod("js/views/factory-model.js");
    S = await mod("js/views/factory.js");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });
  type Scene = { root: HTMLElement; nodes: Map<string, SVGAElement> };
  const make = (f: F) => {
    const sc = (S.createScene as () => Scene)();
    document.getElementById("app")!.appendChild(sc.root);
    const did = (
      S.applyModel as (s: Scene, m: unknown) => { moved: string[]; added: string[]; load: number[] }
    )(sc, (M.factoryModel as (f: F) => unknown)(f));
    return { sc, did };
  };
  const apply = (sc: Scene, f: F) =>
    (
      S.applyModel as (
        s: Scene,
        m: unknown,
      ) => { moved: string[]; added: string[]; removed: string[]; load: number[] }
    )(sc, (M.factoryModel as (f: F) => unknown)(f));
  const observe = (root: Node) => {
    const mo = new MutationObserver(() => {});
    mo.observe(root, { subtree: true, attributes: true, childList: true, characterData: true });
    return () => {
      const r = mo.takeRecords();
      mo.disconnect();
      return r;
    };
  };

  it("draws at most a fixed number per station and counts the rest in a crate (0, 1, 7, 40, 400)", () => {
    for (const n of [0, 1, 7, 40, 400]) {
      document.getElementById("app")!.replaceChildren();
      const { sc } = make(world(many(n, "ready")));
      const drawn = sc.root.querySelectorAll('.fx-parcel[data-station="stores"]').length;
      expect(drawn, `${n}`).toBe(Math.min(n, 8));
      const crate = sc.root.querySelector<SVGAElement>('.fx-crate[data-station="stores"]')!;
      if (n > 8) {
        expect(crate.classList.contains("is-empty")).toBe(false);
        expect(crate.querySelector(".fx-crate-t")?.textContent).toBe(`+${n - 8}`);
        expect(crate.getAttribute("href")).toBe("#/work?status=ready");
        expect(crate.getAttribute("aria-label")).toBe(
          `${n - 8} more tickets at Stores: open the Work list filtered to ready`,
        );
      } else expect(crate.classList.contains("is-empty")).toBe(true);
      expect(sc.root.querySelectorAll(".fx-st-n")[1]?.textContent).toBe(String(n));
    }
  });

  it("the same model applied twice changes nothing in the DOM", () => {
    const f = world([...many(12, "ready"), tk(50, "in_review"), tk(51, "done", "x", 1)]);
    const { sc } = make(f);
    const done = observe(sc.root);
    const did = apply(sc, f);
    expect(done()).toHaveLength(0);
    expect(did.moved).toEqual([]);
    expect(did.added).toEqual([]);
  });

  it("a status change moves exactly that parcel; a freed slot stays free, nothing shifts", () => {
    const tickets = many(5, "ready");
    const { sc } = make(world(tickets));
    const before = new Map([...sc.nodes].map(([id, a]) => [id, [a, a.style.transform] as const]));
    tickets[1]!.status = "in_progress";
    const did = apply(sc, world(tickets));
    expect(did.moved).toEqual(["tk-2"]);
    for (const [id, [a, tf]] of before) {
      expect(sc.nodes.get(id)).toBe(a);
      if (id !== "tk-2") expect(a.style.transform).toBe(tf);
    }
    // A new ticket fills the freed slot, appearing in place (it never travels in).
    tickets.push(tk(9, "ready"));
    const did2 = apply(sc, world(tickets));
    expect(did2.added).toEqual(["tk-9"]);
    expect(did2.moved).toEqual([]);
    expect(sc.nodes.get("tk-9")!.style.transform).toBe(before.get("tk-2")![1]);
  });

  it("a focused parcel that moves into a full station's crate hands the focus to the crate", () => {
    const tickets = [...many(8, "ready"), tk(20, "in_progress")];
    const { sc } = make(world(tickets));
    const moving = sc.nodes.get("tk-20")!;
    moving.focus();
    expect(document.activeElement).toBe(moving);
    tickets[8]!.status = "ready";
    const did = apply(sc, world(tickets));
    expect(did.removed).toEqual(["tk-20"]);
    const crate = sc.root.querySelector<SVGAElement>('.fx-crate[data-station="stores"]')!;
    expect(crate.getAttribute("href")).toBe("#/work?status=ready");
    expect(document.activeElement).toBe(crate);
    // A parcel that leaves without focus moves no focus.
    const other = sc.nodes.get("tk-1")!;
    other.focus();
    tickets.push(tk(21, "ready"));
    apply(sc, world(tickets));
    expect(document.activeElement).toBe(other);
  });

  it("a parcel's name carries at most 80 characters of its title; the list keeps the whole title", () => {
    const long = `Make the ${"very ".repeat(40)}long title fit`;
    const { sc } = make(world([tk(7, "ready", long)]));
    const name = sc.nodes.get("tk-7")!.getAttribute("aria-label")!;
    expect(name.startsWith("#7 Make the very")).toBe(true);
    expect(name).toContain("…");
    expect(name.length).toBeLessThan(long.length);
    const title = name.slice("#7 ".length, name.indexOf("…") + 1);
    expect(title.length).toBeLessThanOrEqual(80);
    expect(name).toMatch(/…, /);
    // A short title is named whole.
    const { sc: sc2 } = make(world([tk(8, "ready", "Short and whole")]));
    expect(sc2.nodes.get("tk-8")!.getAttribute("aria-label")).toMatch(/^#8 Short and whole, /);
  });

  it("a refresh of 400 tickets rebuilds nothing: keyed nodes survive, one parcel moves", () => {
    const tickets = [...many(200, "ready"), ...many(200, "in_review", 201)];
    const { sc } = make(world(tickets));
    const nodes = new Map(sc.nodes);
    const svg = sc.root.querySelector("svg");
    tickets[0]!.status = "in_progress";
    const done = observe(sc.root);
    const did = apply(sc, world(tickets));
    const recs = done();
    expect(sc.root.querySelector("svg")).toBe(svg);
    expect(did.moved).toEqual(["tk-1"]);
    for (const [id, a] of nodes) expect(sc.nodes.get(id), id).toBe(a);
    // A handful of DOM operations, not a redraw: one parcel from the crate into the
    // freed slot, and the new text of the crate and the station counts.
    const added = recs.reduce((n, r) => n + r.addedNodes.length, 0);
    expect(added).toBeLessThanOrEqual(8);
    expect(recs.length).toBeLessThan(40);
  });

  it("no timer moves anything: an hour of fake time with no new data", () => {
    vi.useFakeTimers();
    const tickets = [...many(3, "ready"), tk(20, "in_review"), tk(21, "in_testing")];
    const { sc } = make(
      world(tickets, {
        claims: [{ ticket_id: "tk-1", ticket_number: 1, agent_id: "ag-1", expires_at: soon(600) }],
        agents: [{ id: "ag-1", display_name: "a" }],
      }),
    );
    const done = observe(sc.root);
    vi.advanceTimersByTime(3600e3);
    expect(done()).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("machines follow real work: arms on live claims, the scanner on review, the press on testing, the crane on approval", () => {
    const { sc } = make(world(many(2, "ready")));
    expect(
      sc.root.querySelector(".fx-scanner.is-on, .fx-press.is-on, .fx-crane.is-holding, .fx-arm"),
    ).toBeNull();
    expect(sc.root.classList.contains("is-idle")).toBe(true);
    const tickets = [
      tk(1, "in_progress"),
      tk(2, "in_review"),
      tk(3, "in_testing"),
      tk(4, "ready_for_merge"),
    ];
    apply(
      sc,
      world(tickets, {
        claims: [{ ticket_id: "tk-1", ticket_number: 1, agent_id: "ag-1", expires_at: soon(5) }],
        agents: [
          { id: "ag-1", display_name: "a" },
          { id: "ag-2", display_name: "b" },
        ],
      }),
    );
    expect(sc.root.querySelector(".fx-scanner.is-on")).not.toBeNull();
    expect(sc.root.querySelector(".fx-press.is-on")).not.toBeNull();
    expect(sc.root.querySelector(".fx-crane.is-holding")).not.toBeNull();
    expect(sc.root.querySelectorAll(".fx-arm").length).toBe(2);
    expect(sc.root.querySelectorAll(".fx-arm.is-working").length).toBe(1);
    expect(sc.root.classList.contains("is-running")).toBe(true);
  });

  it("0, 3 and 12 agents: as many arms as fit, the rest as a count", () => {
    for (const n of [0, 3, 12]) {
      document.getElementById("app")!.replaceChildren();
      const agents = Array.from({ length: n }, (_, i) => ({
        id: `ag-${i}`,
        display_name: `crew-${i}`,
      }));
      const { sc } = make(world([], { agents }));
      expect(sc.root.querySelectorAll(".fx-arm").length, `${n}`).toBe(Math.min(n, 4));
      expect(sc.root.querySelector(".fx-arm-more")?.textContent).toBe(n > 4 ? `+${n - 4}` : "");
    }
  });

  it("the lorry leaves only on a landing seen between two models", () => {
    const tickets = [tk(1, "ready_for_merge"), tk(2, "done", "y", 1)];
    const { sc, did } = make(world(tickets));
    expect(did.load).toEqual([]);
    expect(sc.root.querySelector(".fx-lorry.is-leaving")).toBeNull();
    // A done ticket that first appears already done was not seen to land.
    tickets.push(tk(3, "done", "z", 0));
    expect(apply(sc, world(tickets)).load).toEqual([]);
    tickets[0]!.status = "done";
    tickets[0]!.updated_at = ago(0);
    expect(apply(sc, world(tickets)).load).toEqual([1]);
    expect(sc.root.querySelector(".fx-lorry.is-leaving")?.getAttribute("data-load")).toBe("#1");
  });

  it("the line's state: paused, stopped by the budget, running, idle", () => {
    const state = (f: F) => (M.factoryModel as (f: F) => { line: { state: string } })(f).line.state;
    expect(
      state(world([], { health: { usage_pause: { active: true, paused_until: soon(30) } } })),
    ).toBe("paused");
    expect(state(world([], { today: 12, budget: 10 }))).toBe("budget");
    // Only a lifetime cap: the lifetime spend (30) against it.
    expect(state(world([], { today: 1, budget: null, lifetime: 20 }))).toBe("budget");
    expect(state(world([], { today: 1, budget: null, lifetime: 50 }))).toBe("idle");
    expect(
      state(
        world([tk(1, "in_progress")], {
          claims: [{ ticket_id: "tk-1", ticket_number: 1, agent_id: "a", expires_at: soon(5) }],
        }),
      ),
    ).toBe("running");
    const cost = (f: F) => (M.factoryModel as (f: F) => { cost: unknown })(f).cost;
    expect(cost(world([], { budget: null, lifetime: 20 }))).toEqual({
      basis: "lifetime",
      spent: 30,
      cap: 20,
    });
    expect(cost(world([], { budget: null }))).toEqual({ basis: "none", spent: 1, cap: null });
    expect(cost(world([], { today: null }))).toEqual({ basis: "daily", spent: null, cap: 10 });
  });

  it("reduced motion: the scene is marked still and the CSS drops every keyframe and transition", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduce"),
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }));
    const { sc } = make(world(many(2, "ready")));
    expect(sc.root.classList.contains("fx-reduce")).toBe(true);
    const css = readFileSync(path.join(WEB, "css/views/factory.css"), "utf8");
    const reduce = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduce).toMatch(/animation: none !important;\s*transition: none !important;/);
    expect(css).toMatch(
      /\.fx-reduce \*,\s*\.fx-reduce \{\s*animation: none !important;\s*transition: none !important;/,
    );
    // Every keyframe animation in the sheet sits under no-preference.
    const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(css.slice(0, css.indexOf("@media (prefers-reduced-motion: no-preference)"))).not.toMatch(
      /animation:\s*fx-/,
    );
    expect(motion).toMatch(/animation: fx-dash/);
  });

  it("reduced motion: a landing leaves no loaded lorry standing at the dock", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduce"),
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }));
    const tickets = [tk(1, "ready_for_merge")];
    const { sc } = make(world(tickets));
    tickets[0]!.status = "done";
    tickets[0]!.updated_at = ago(0);
    expect(apply(sc, world(tickets)).load).toEqual([1]);
    const lorry = sc.root.querySelector(".fx-lorry")!;
    expect(lorry.getAttribute("data-load")).toBe("#1");
    expect(lorry.classList.contains("is-leaving")).toBe(false);
    expect(sc.root.querySelector(".fx-cargo")?.childNodes.length).toBe(0);
    expect(sc.root.querySelector(".fx-load")?.textContent).toMatch(/^The lorry left with #1 at /);
  });

  it("animations stop while the page is hidden", () => {
    make(world(many(1, "ready")));
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(document.documentElement.classList.contains("page-hidden")).toBe(true);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(document.documentElement.classList.contains("page-hidden")).toBe(false);
    const css = readFileSync(path.join(WEB, "css/views/factory.css"), "utf8");
    expect(css).toMatch(
      /\.page-hidden \.fx-scene \* \{\s*animation-play-state: paused !important;/,
    );
  });

  it("Tab inside the drawing walks the stations in lifecycle order, not the DOM order", () => {
    const tickets = [tk(1, "ready")];
    const { sc } = make(world(tickets));
    tickets.push(tk(2, "draft"));
    apply(sc, world(tickets));
    const two = sc.nodes.get("tk-2")!;
    const one = sc.nodes.get("tk-1")!;
    // The draft was added after the ready ticket, so it is later in the DOM.
    expect(one.compareDocumentPosition(two) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    two.focus();
    expect(document.activeElement).toBe(two);
    two.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(document.activeElement).toBe(one);
  });

  it("a flagged parcel's flag is never covered: a stacked parcel is drawn under the row below it", () => {
    // Six drafts: slots 0-3 on the belt, 4-5 stacked on top. #1 needs you and sits in
    // slot 0 (flagged first), right under #5 in slot 4.
    const tickets = many(6, "draft");
    const items = [{ kind: "decision", ticket: { id: "tk-1", number: 1 } }];
    const { sc } = make(world(tickets, { items }));
    const one = sc.nodes.get("tk-1")!;
    expect(one.classList.contains("is-needs")).toBe(true);
    const xy = (a: SVGAElement): [number, number] => {
      const m = /translate\((\S+)px, (\S+)px\)/.exec(a.style.transform)!;
      return [Number(m[1]), Number(m[2])];
    };
    const [x1, y1] = xy(one);
    const above = [...sc.nodes.values()].find((a) => {
      const [x, y] = xy(a);
      return x === x1 && y < y1;
    })!;
    expect(above, "a parcel stacked over #1").toBeTruthy();
    // The flag reaches 42 up from the parcel's foot, past the 24 the box takes: the
    // parcel above covers it unless #1 is painted later.
    expect(y1 - xy(above)[1]).toBeLessThan(42);
    expect(above.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A parcel that becomes flagged later is still painted over the one above it, and a
    // neighbour leaving shifts nothing.
    const before = new Map([...sc.nodes].map(([id, a]) => [id, a.style.transform]));
    tickets[1]!.status = "ready";
    apply(
      sc,
      world(tickets, {
        items: [...items, { kind: "decision", ticket: { id: "tk-2", number: 2 } }],
      }),
    );
    for (const [id, tf] of before)
      if (id !== "tk-2") expect(sc.nodes.get(id)?.style.transform).toBe(tf);
    for (const a of sc.root.querySelectorAll<SVGAElement>(".fx-parcels-up .fx-parcel"))
      expect(a.compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the agents past the drawn arms are a count with a name", () => {
    const agents = Array.from({ length: 5 }, (_, i) => ({ id: `ag-${i}`, display_name: `c-${i}` }));
    const { sc } = make(world([], { agents }));
    const more = sc.root.querySelector(".fx-arm-more")!;
    expect(more.textContent).toBe("+1");
    expect(more.getAttribute("aria-label")).toBe("1 more agent");
    expect(more.getAttribute("aria-hidden")).toBeNull();
    apply(sc, world([], { agents: agents.slice(0, 2) }));
    expect(more.textContent).toBe("");
    expect(more.getAttribute("aria-hidden")).toBe("true");
  });

  it("Tab off either end of the drawing goes to the next stop outside it, not round again", () => {
    const tickets = [tk(1, "ready"), tk(2, "draft"), tk(3, "in_review")];
    const { sc } = make(world(tickets));
    const app = document.getElementById("app")!;
    const before = document.createElement("a");
    before.href = "#before";
    const after = document.createElement("a");
    after.href = "#after";
    app.prepend(before);
    app.append(after);
    // jsdom lays nothing out: every element counts as on screen here.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    const tab = (shiftKey: boolean) => {
      const at = document.activeElement!;
      at.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }),
      );
      at.dispatchEvent(new KeyboardEvent("keyup", { key: "Tab", shiftKey, bubbles: true }));
    };
    sc.nodes.get("tk-3")!.focus(); // the last stop: Inspection comes after Drawing and Stores
    tab(false);
    expect(document.activeElement).toBe(after);
    sc.nodes.get("tk-2")!.focus(); // the first stop: the Drawing office
    tab(true);
    expect(document.activeElement).toBe(before);
    vi.restoreAllMocks();
  });

  it("the roof sign shows the factory's own name as text", () => {
    const f = world([]);
    f.factoryName = `<b>Evil</b> Works`;
    const { sc } = make(f);
    expect(sc.root.querySelector(".fx-sign-t")?.textContent).toBe("<B>EVIL</B> WORKS");
    expect(sc.root.querySelector(".fx-sign-t b")).toBeNull();
  });
});
