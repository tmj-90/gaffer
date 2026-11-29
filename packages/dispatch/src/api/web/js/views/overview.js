// View: the home (#/overview), the factory floor. Top to bottom: the production board
// (what needs you, what is on the floor, who is working, what landed today, the running
// cost), the factory scene drawn from the real tickets, the needs-you tickets on their
// rail, who is clocked in, the shift log, then the reference pages.

import { el, svgEl } from "../dom.js";
import { fmtDay, money, moneyW, pct, plural } from "../format.js";
import { clockTime, freshness } from "../freshness.js";
import { glyph } from "../icons.js";
import { loadShift, shiftHeadline, usualDelivered } from "../shift.js";
import { router } from "../router.js";
import { autonomyStepDownLine } from "./autonomy-ladder.js";
import { factoryModel, stationWhat } from "./factory-model.js";
import { lineWords, mountScene, sceneContinues, stationList } from "./factory.js";
import {
  clockedIn,
  productionRuns,
  orderBook,
  despatched,
  breakdowns,
  outputByRepo,
  shiftLog,
  runningCosts,
} from "./reference.js";
import { whatIOwnPanel } from "./needs-you.js";
import { hashText } from "./work.js";

/** One flip counter on the board: a label, the digits as tiles, a line under them. */
function counter({ label, value, flip, href, sub, tone, title }) {
  const digits =
    value == null
      ? el("span", { class: "fx-flip is-missing" }, [
          el("span", { class: "dg", "aria-hidden": "true" }, "–"),
          el("span", { class: "sr-only" }, "not read"),
        ])
      : el(
          "span",
          { class: `fx-flip${tone ? ` is-${tone}` : ""}`, dataset: flip ? { flip } : undefined },
          [...String(value)].map((ch) => el("span", { class: "dg" }, ch)),
        );
  return el(href ? "a" : "div", { class: "prod-cell", href, title }, [
    el("span", { class: "prod-lab" }, label),
    digits,
    sub ? el("span", { class: "prod-sub" }, sub) : null,
  ]);
}

/** The running-cost gauge: a dial from $0 to the cap, its needle at the spend. */
function costGauge(cost) {
  const R = 46;
  const share =
    cost.cap != null && cost.spent != null ? Math.max(0, Math.min(1, cost.spent / cost.cap)) : 0;
  const ang = Math.PI * (1 - share);
  const nx = (60 + Math.cos(ang) * (R - 8)).toFixed(1);
  const ny = (60 - Math.sin(ang) * (R - 8)).toFixed(1);
  const value = cost.spent == null ? "not read" : money(cost.spent);
  const capLine =
    cost.cap == null
      ? "no cap set"
      : cost.basis === "daily"
        ? `of the ${moneyW(cost.cap)} daily budget`
        : `of the ${moneyW(cost.cap)} lifetime budget`;
  const said =
    cost.spent == null
      ? `Running cost not read; ${capLine}.`
      : cost.cap == null
        ? `Running cost ${value} ${cost.basis === "lifetime" ? "in all" : "today"}; no cap set.`
        : `Running cost ${value} ${capLine} (${pct((cost.spent / cost.cap) * 100)}).`;
  const dial = svgEl("svg", { class: "prod-dial", viewBox: "0 0 120 72", "aria-hidden": "true" }, [
    svgEl("path", { class: "prod-dial-arc", d: `M${60 - R} 60A${R} ${R} 0 0 1 ${60 + R} 60` }),
    cost.cap != null
      ? svgEl("path", {
          class: "prod-dial-end",
          d: `M${(60 + Math.cos(Math.PI * 0.15) * R).toFixed(1)} ${(60 - Math.sin(Math.PI * 0.15) * R).toFixed(1)}A${R} ${R} 0 0 1 ${60 + R} 60`,
        })
      : null,
    cost.spent != null && cost.cap != null
      ? svgEl("line", { class: "prod-needle", x1: 60, y1: 60, x2: nx, y2: ny })
      : null,
    svgEl("circle", { class: "prod-hub", cx: 60, cy: 60, r: 5 }),
  ]);
  return el("div", { class: "prod-cell prod-gauge", role: "img", "aria-label": said }, [
    dial,
    el("div", { class: "prod-gauge-t" }, [
      el("span", { class: "prod-lab" }, "Running cost"),
      el(
        "span",
        {
          class: `prod-money${cost.spent == null ? " is-missing" : ""}`,
          dataset: { flip: "cost" },
        },
        value,
      ),
      el("span", { class: "prod-sub" }, capLine),
    ]),
  ]);
}

/**
 * The production board: the headline sentence (the same rules the Overview's
 * scoreboard had: the count, the lead item, the breakdown), the four flip counters,
 * the running-cost gauge and the small print (the line's state, when it was read,
 * the ledger's integrity).
 */
function productionBoard(f, m) {
  const { lead, sub } = shiftHeadline(f);
  const subP = sub.length ? el("p", { class: "hl-sub" }) : null;
  sub.forEach((c, i) => {
    if (i) subP.appendChild(el("span", { class: "sep", "aria-hidden": "true" }, " · "));
    subP.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  });
  // Agents working is the robots that are working: live claims only. A dead agent's
  // claim, past its heartbeat and not yet taken back, is nobody working.
  const onClaim = m.working;
  const delivered = f.summary.deliveredToday ?? 0;
  const usual = usualDelivered(f.health);
  const need = f.items.length;
  const chain = f.health?.event_log;
  const logStatus =
    chain?.chain_ok === false
      ? `Ledger: event log ALTERED at seq ${chain.broken_at_seq}: see Health`
      : chain?.chain_ok === true
        ? `Ledger: event log intact (${chain.events} events)`
        : null;
  const nowIso = new Date(f.now).toISOString();
  return el("section", { class: "prod-board", "aria-label": "Production board" }, [
    el("div", { class: "prod-head" }, [el("h1", { class: "hl" }, lead), subP]),
    el("div", { class: "prod-cells", role: "group", "aria-label": "Today" }, [
      counter({
        label: "Needs you",
        value: need,
        flip: "need",
        href: "#what-i-own",
        tone: need ? "needs" : null,
        sub: need ? "waiting on the rail below" : "nothing waits for you",
        title: `${plural(need, "thing")} waiting for you`,
      }),
      counter({
        label: "On the floor",
        value: m.open.length,
        flip: "floor",
        href: "#fx-stations",
        sub: "live tickets, drafts included",
        title: `${plural(m.open.length, "ticket")} on the floor, not done and not cancelled`,
      }),
      counter({
        label: "Agents working",
        value: onClaim,
        flip: "agents",
        href: "#clocked-in",
        sub: f.slots ? `of ${plural(f.slots, "slot")}` : "on a live claim",
        title: f.slots
          ? `${onClaim} of ${f.slots} agent slots working`
          : `${onClaim} agents working`,
      }),
      counter({
        label: "Despatched today",
        value: delivered,
        flip: "delivered",
        href: "#fx-st-despatch",
        sub: usual != null ? `landed on main · usual ${usual}` : "landed on main",
        tone: "ok",
        title: `${plural(delivered, "ticket")} landed (done) today: the Despatch station lists them`,
      }),
      costGauge(m.cost),
    ]),
    el("div", { class: "prod-small" }, [
      el("span", { class: `prod-line is-${m.line.state}` }, lineWords(m.line)),
      el(
        "time",
        { class: "sb-clock", datetime: nowIso },
        `${fmtDay(nowIso)} · ${clockTime(f.now)}`,
      ),
      logStatus
        ? el("p", { class: `view-hero-status${chain?.chain_ok !== false ? " ok" : ""}` }, [
            chain?.chain_ok !== false ? glyph("done", 14) : glyph("failed", 14),
            el("span", {}, logStatus),
          ])
        : null,
    ]),
  ]);
}

/** The stream's state in the floor's words (null while live or still connecting). */
function floorStreamLine() {
  const st = freshness.state();
  if (st === "offline") {
    const at = freshness.lastOkAt;
    return at
      ? `Can't reach the factory: this is the floor as it stood at ${clockTime(at)}. It moves again when the factory answers.`
      : "Can't reach the factory: the floor moves again when the factory answers.";
  }
  if (st === "polling")
    return "The live stream is down: the floor redraws every 9 seconds instead of the moment a ticket moves.";
  return null;
}
let bootAt = 0;

/**
 * The factory: the scene's slot (the live scene is carried into it once the page is
 * mounted), the stream line, the quiet line, and the station list (the scene in words).
 */
function factorySection(m, slot) {
  const streamP = el("p", { class: "fx-stream", hidden: true });
  const paint = () => {
    // A page that has only just loaded is still connecting: give the stream a moment.
    const line = floorStreamLine();
    const early = Date.now() - bootAt < 6000 && freshness.state() === "polling";
    streamP.hidden = !line || early;
    streamP.replaceChildren();
    if (line && !early) streamP.append(glyph("blocked", 16), el("span", {}, line));
  };
  if (!bootAt) bootAt = Date.now();
  paint();
  freshness.listeners.add(paint);
  // Only the words of the stream line wait for this; nothing in the scene does.
  const timer = setTimeout(paint, 6500);
  const quiet = m.open.length
    ? null
    : el("div", { class: "empty-state fl-quiet" }, [
        el(
          "p",
          { class: "es-title" },
          m.despatched.length
            ? [
                `The floor is quiet: no live tickets, ${m.despatched.length} despatched today. `,
                el("a", { href: "#/create" }, "Plan a build"),
                " to start the next one.",
              ]
            : [
                "The floor is quiet: no live tickets. ",
                el("a", { href: "#/create" }, "Plan a build"),
                " to start the shift.",
              ],
        ),
      ]);
  const list = stationList(m, stationWhat);
  list.id = "fx-stations";
  for (const li of list.children) li.id = `fx-st-${li.dataset.station}`;
  const sec = el("section", { class: "fx-floor", "aria-labelledby": "fx-h" }, [
    el("h2", { id: "fx-h", class: "sr-only" }, "The factory"),
    slot,
    streamP,
    quiet,
    el("details", { class: "fx-words", open: "" }, [
      el("summary", {}, [
        "The floor in words",
        el("span", { class: "panel-aux" }, `${m.open.length} live`),
      ]),
      list,
    ]),
  ]);
  sec._dispose = () => {
    freshness.listeners.delete(paint);
    clearTimeout(timer);
  };
  return sec;
}

/**
 * The home while it loads: the production board with its counters named but blank
 * ("–", never a number the server has not given) and an empty factory box. Same shape
 * as the view, so nothing jumps when the data lands; invisible for its first 300ms.
 */
function overviewSkeleton() {
  const cell = (label) =>
    el("div", { class: "prod-cell" }, [
      el("span", { class: "prod-lab" }, label),
      el("span", { class: "fx-flip is-missing sk-digits" }, el("span", { class: "dg" }, "–")),
    ]);
  const row = () =>
    el("li", { class: "sk-own" }, [
      el("span", { class: "skeleton sk-rank" }),
      el("span", { class: "sk-own-lines" }, [
        el("span", { class: "skeleton sk-l1" }),
        el("span", { class: "skeleton sk-l2" }),
        el("span", { class: "skeleton sk-l3" }),
      ]),
    ]);
  return el(
    "div",
    {
      class: "view view-overview skeleton-view sk-overview",
      "aria-busy": "true",
      "aria-label": "Loading the floor",
    },
    [
      el("section", { class: "prod-board", "aria-hidden": "true" }, [
        el("div", { class: "prod-head sk-hl" }, [
          el("span", { class: "skeleton sk-hl1" }),
          el("span", { class: "skeleton sk-hl2" }),
        ]),
        el("div", { class: "prod-cells" }, [
          cell("Needs you"),
          cell("On the floor"),
          cell("Agents working"),
          cell("Despatched today"),
          cell("Running cost"),
        ]),
      ]),
      el("div", { class: "fx-scene sk-scene", "aria-hidden": "true" }, [
        el("div", { class: "fx-box-in skeleton sk-board" }),
      ]),
      el("div", { class: "fx-cols", "aria-hidden": "true" }, [
        el("section", { class: "card what-i-own" }, [
          el("h2", { class: "fx-h2" }, "Needs you"),
          el("ol", { class: "own-well" }, [row(), row(), row()]),
        ]),
      ]),
    ],
  );
}

/**
 * The home when its read fails: the board stays dark and says what happened in one
 * sentence (no number it could not read), the server's own words under it, and one way
 * on: Try again. A background refresh retries every 9s and replaces this page as soon
 * as the factory answers.
 */
function overviewError(e) {
  const code = (e && e.code) || "";
  const head =
    code === "NETWORK"
      ? "Can’t reach the factory."
      : code === "BAD_GATEWAY"
        ? "Something else answered for the factory."
        : "The factory couldn’t make up the production board.";
  const detail =
    code === "NETWORK"
      ? "The dashboard server isn’t answering. Check it is still running; this page tries again by itself every 9 seconds."
      : code === "BAD_GATEWAY"
        ? `${e.message} A proxy or another server is in the way; this page tries again every 9 seconds.`
        : `It said: “${(e && e.message) || "the request failed"}”. This page tries again every 9 seconds.`;
  const retry = el(
    "button",
    { class: "btn primary", type: "button", onclick: () => router() },
    "Try again",
  );
  return el("div", { class: "view view-overview ov-error" }, [
    el("section", { class: "prod-board prod-dark", "aria-label": "Production board" }, [
      el("div", { class: "prod-head" }, [
        el("h1", { class: "hl" }, [el("span", { class: "hl-nb" }, [glyph("failed", 34), head])]),
        el("p", { class: "hl-sub" }, detail),
      ]),
      el(
        "div",
        { class: "prod-cells prod-off", role: "group", "aria-label": "Today (not read)" },
        ["Needs you", "On the floor", "Agents working", "Despatched today", "Running cost"].map(
          (label) =>
            el("div", { class: "prod-cell" }, [
              el("span", { class: "prod-lab" }, label),
              el("span", { class: "fx-flip is-missing sk-digits" }, [
                el("span", { class: "dg", "aria-hidden": "true" }, "–"),
                el("span", { class: "sr-only" }, "not read"),
              ]),
            ]),
        ),
      ),
    ]),
    el("div", { class: "empty-state is-error ov-error-act" }, [
      el("div", { class: "es-actions" }, [
        retry,
        el("a", { class: "btn", href: "#/work" }, "Open the Work board"),
        el("a", { class: "btn", href: "#/health" }, "Open Health"),
      ]),
      code ? el("p", { class: "es-sub" }, `Error code: ${code}`) : null,
    ]),
  ]);
}

async function renderOverview() {
  const [f] = await Promise.all([
    loadShift(),
    document.fonts?.load?.('700 16px "Sofia Sans Condensed"').catch(() => null),
  ]);
  const m = factoryModel(f);
  // A background refresh finds this scene on screen and carries it into the new page;
  // a navigation (the skeleton went up first) draws it afresh, every parcel in place.
  const carry = sceneContinues();
  const wrap = el("div", { class: "view view-overview" });
  wrap.appendChild(productionBoard(f, m));
  wrap.appendChild(autonomyStepDownLine()); // THE AUTONOMY LADDER: a step-down of the last 7 days
  const slot = el("div", { class: "fx-slot" });
  wrap.appendChild(factorySection(m, slot));
  const costs = runningCosts(f);
  wrap.appendChild(
    el("div", { class: "fx-cols" }, [
      whatIOwnPanel(f.queue, f),
      el("div", { class: "fx-side" }, [clockedIn(f, m), shiftLog(f)]),
    ]),
  );
  wrap.appendChild(
    el("div", { class: "ov-refp" }, [
      productionRuns(f),
      breakdowns(f),
      outputByRepo(f),
      costs,
      despatched(f),
      orderBook(f),
    ]),
  );
  // A signature of what was drawn: an unchanged factory keeps its DOM on refresh.
  wrap.dataset.sig = hashText(
    JSON.stringify([
      f.items.map((i) => [
        i.kind,
        i.ticket?.id,
        i.decisionId,
        Math.floor((i.waitedMs || 0) / 60000),
      ]),
      f.tickets.map((t) => [
        t.id,
        t.status,
        t.updated_at,
        t.title,
        t.claim ? [t.claim.agentId, Boolean(t.claim.stale)] : null,
      ]),
      // Whether each claim is past its heartbeat now: a dead agent's claim row never
      // changes, but its robot must stop when the claim goes stale.
      f.claims.map((c) => [
        c.ticket_id,
        c.agent_id,
        c.expires_at,
        Boolean(c.expires_at && Date.parse(c.expires_at) < f.now),
      ]),
      f.agents.map((a) => [a.id, a.display_name, a.agent_type]),
      [...f.runByTicket].map(([n, r]) => [n, r.num_turns, r.cost_usd, r.outcome]),
      f.cost?.today_usd,
      f.cost?.total_usd,
      f.budget,
      f.lifetimeBudget,
      f.health?.usage_pause?.active,
      f.factoryName,
      f.summary.deliveredToday,
      f.events[0]?.id,
      f.health?.event_log?.events,
    ]),
  );
  wrap._mounted = () => {
    mountScene(slot, m, carry);
    costs._arrive?.();
  };
  if (typeof window.ResizeObserver === "function") {
    const ro = new window.ResizeObserver(() => costs._arrive?.());
    const host = costs.querySelector(".cost-host");
    if (host) ro.observe(host);
    wrap._dispose = () => ro.disconnect();
  }
  return wrap;
}

export { overviewSkeleton, overviewError, renderOverview };
