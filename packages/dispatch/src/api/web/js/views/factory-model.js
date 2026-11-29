// The factory's data: which ticket is a parcel at which station, which agents are on a
// live claim, which machines have real work, and whether the line is running. Read
// from loadShift() (the home's own reads), so the scene, the production board and
// the lists below it can never disagree. Nothing here draws.

import { table } from "../lookup.js";
import { agentWho } from "../access.js";
import { statusLabel } from "../status.js";
import { deliveredBy, sinceStatus } from "./review-comments.js";

/**
 * THE status-to-station table: the one source of truth for where a ticket sits on the
 * floor. Station hues say lifecycle stage only, never status.
 */
const FLOOR_STATIONS = table({
  drawing: { name: "Drawing office", statuses: ["draft", "refining"], hue: "draft" },
  stores: { name: "Stores", statuses: ["ready"], hue: "ready" },
  assembly: { name: "Assembly", statuses: ["claimed", "in_progress"], hue: "build" },
  inspection: { name: "Inspection", statuses: ["in_review"], hue: "inspect" },
  testrig: { name: "Test rig", statuses: ["in_testing"], hue: "test" },
  loading: { name: "Loading bay", statuses: ["ready_for_merge"], hue: "inspect" },
  despatch: { name: "Despatch", statuses: ["done"], hue: "done" },
  jam: { name: "Jam bay", statuses: ["blocked", "paused", "failed"], hue: "jam" },
});
/** Lifecycle order: the stations along the line, then the bay off it. */
const FLOOR_ORDER = [
  "drawing",
  "stores",
  "assembly",
  "inspection",
  "testrig",
  "loading",
  "despatch",
  "jam",
];
const FLOOR_STATION_OF = table({});
for (const [k, st] of Object.entries(FLOOR_STATIONS))
  for (const s of st.statuses) FLOOR_STATION_OF[s] = k;

/** Each ticket status as the floor says it in a sentence. */
const FLOOR_WORDS = table({
  draft: "a draft",
  refining: "refining",
  ready: "ready",
  claimed: "claimed",
  in_progress: "in progress",
  in_review: "in review",
  in_testing: "in testing",
  ready_for_merge: "approved, waiting to merge",
  done: "despatched today",
  blocked: "blocked",
  paused: "paused",
  failed: "failed",
});
const RED_STATUSES = new Set(["blocked", "failed"]);

/** The sentence a parcel reads as: "#12 Fix the login redirect, in review, delivered by Kev (No. 9)". */
/** A parcel's name carries at most this many characters of its title; the ticket has it all. */
const NAME_TITLE_MAX = 80;
/** The title cut at a word, with an ellipsis, when it is longer than NAME_TITLE_MAX. */
function nameTitle(title) {
  const t = String(title || "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length <= NAME_TITLE_MAX) return t;
  const cut = t.slice(0, NAME_TITLE_MAX - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > NAME_TITLE_MAX / 2 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}
function floorSentence(p) {
  const named = (w) => `${w.name}${w.no ? ` (No. ${Number(w.no)})` : ""}`;
  let s = `#${p.number} ${nameTitle(p.title)}, ${FLOOR_WORDS[p.status] || statusLabel(p.status)}`;
  if (p.who) s += `, ${named(p.who)} on it${p.running ? ", its run in progress" : ""}`;
  else if (p.by) s += `, delivered by ${named(p.by)}`;
  if (p.needs) s += ", needs you";
  return s;
}

/** A number from a setting row: a positive figure, else null (unset is not zero). */
function positive(v) {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * The running cost: today's spend against the daily budget, or the lifetime spend
 * against the lifetime budget when that is the only cap set. `spent` is null when the
 * ledger was not read (never shown as zero); `cap` is null when no cap is set.
 */
function runningCost(f) {
  const cost = f.cost || null;
  const daily = positive(f.budget);
  const life = positive(f.lifetimeBudget);
  const today = cost && typeof cost.today_usd === "number" ? cost.today_usd : null;
  const total = cost && typeof cost.total_usd === "number" ? cost.total_usd : null;
  if (daily) return { basis: "daily", spent: today, cap: daily };
  if (life) return { basis: "lifetime", spent: total, cap: life };
  return { basis: "none", spent: today, cap: null };
}

/**
 * Whether the line runs, from what the dashboard already reads: the runner's usage
 * pause (Health's banner), the spend cap reached (the runner starts no new paid work),
 * a live claim or an active run (running), or nothing at all (idle).
 */
function lineState(f, liveClaims, cost) {
  const pause = f.health && f.health.usage_pause;
  if (pause && pause.active) return { state: "paused", until: pause.paused_until || null };
  if (cost.cap != null && cost.spent != null && cost.spent >= cost.cap)
    return { state: "budget", basis: cost.basis };
  if (liveClaims > 0 || (f.runByTicket && f.runByTicket.size > 0)) return { state: "running" };
  return { state: "idle" };
}

/**
 * Everything the factory shows: every open ticket (and every ticket despatched today)
 * as a parcel at its station, the agents and their live claims, which machines have
 * work, the running cost and the line's state.
 */
function factoryModel(f) {
  const now = f.now;
  // "Today" is the server's day (UTC midnight), the same day Despatched today counts.
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const needs = new Set(f.items.map((i) => i.ticket && i.ticket.id).filter(Boolean));
  // A live claim: held now (a stale claim, past its heartbeat, drives no robot).
  const live = new Map();
  for (const [tid, c] of f.claimByTicket) {
    if (c.expires_at && Date.parse(c.expires_at) < now) continue;
    const t = f.byId.get(tid);
    if (!t || t.status === "done" || t.status === "cancelled") continue;
    live.set(tid, { claim: c, who: agentWho(c.agent_id, c.agent_display_name) });
  }
  const parcel = (t) => {
    const ev = f.details.get(t.id)?.events;
    const hold = live.get(t.id);
    const run = t.number != null ? f.runByTicket.get(t.number) : null;
    return {
      id: t.id,
      number: t.number,
      title: t.title || "(untitled)",
      status: t.status,
      station: FLOOR_STATION_OF[t.status],
      needs: needs.has(t.id),
      red: RED_STATUSES.has(t.status),
      who: hold ? hold.who : null,
      agentId: hold ? hold.claim.agent_id : null,
      running: Boolean(hold && run && !run.outcome),
      by:
        !hold && ["in_review", "in_testing", "ready_for_merge", "done"].includes(t.status)
          ? deliveredBy(ev)
          : null,
    };
  };
  const open = f.tickets
    .filter((t) => t.status !== "done" && t.status !== "cancelled" && FLOOR_STATION_OF[t.status])
    .map(parcel);
  const despatched = f.tickets
    .filter((t) => t.status === "done")
    .filter((t) => {
      const at = Date.parse(sinceStatus(f.details.get(t.id)?.events, "done") || t.updated_at);
      return Number.isFinite(at) && at >= dayStart.getTime();
    })
    .map(parcel);
  const all = [...open, ...despatched].sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const byStation = {};
  for (const k of FLOOR_ORDER) byStation[k] = [];
  for (const p of all) byStation[p.station].push(p);

  // The robots: every agent (people are not robots), working while it holds a live claim.
  const holding = new Map();
  for (const [tid, h] of live) holding.set(h.claim.agent_id, { tid, who: h.who });
  const seen = new Set();
  const robots = [];
  for (const a of f.agents || []) {
    if (!a || a.agent_type === "human" || seen.has(a.id)) continue;
    seen.add(a.id);
    const h = holding.get(a.id);
    robots.push({ id: a.id, who: h ? h.who : agentWho(a.id, a.display_name), ticketId: h?.tid });
  }
  // A claim by an agent the agents list does not name still drives a robot.
  for (const [agentId, h] of holding)
    if (!seen.has(agentId)) robots.push({ id: agentId, who: h.who, ticketId: h.tid });
  for (const r of robots) {
    const t = r.ticketId ? f.byId.get(r.ticketId) : null;
    r.number = t ? t.number : null;
    r.title = t ? t.title || "" : "";
    r.status = t ? t.status : null;
  }
  // Working robots first, then by clock card number, then by name: the order arms are drawn in.
  robots.sort(
    (x, y) =>
      Boolean(y.ticketId) - Boolean(x.ticketId) ||
      (x.who.no ? Number(x.who.no) : 1e3) - (y.who.no ? Number(y.who.no) : 1e3) ||
      String(x.who.name).localeCompare(String(y.who.name)),
  );

  const cost = runningCost(f);
  const line = lineState(f, live.size, cost);
  return {
    open,
    despatched,
    byStation,
    robots,
    working: robots.filter((r) => r.ticketId).length,
    scanning: byStation.inspection.length > 0,
    pressing: byStation.testrig.length > 0,
    cost,
    line,
    name: f.factoryName || null,
  };
}

/** The station as the station list words its statuses: "draft, refining". */
function stationWhat(k) {
  return k === "despatch"
    ? "done today"
    : FLOOR_STATIONS[k].statuses.map((s) => statusLabel(s).toLowerCase()).join(", ");
}

export {
  FLOOR_STATIONS,
  FLOOR_ORDER,
  FLOOR_STATION_OF,
  FLOOR_WORDS,
  floorSentence,
  factoryModel,
  runningCost,
  lineState,
  stationWhat,
};
