// Icons and glyphs: the line icons, status glyphs, colours clock cards, agent chips, the badge and badges.
// Moved verbatim from app.js (the entry); the module map is in app.js.

import { table } from "./lookup.js";
import { agentTitle, agentWho } from "./access.js";
import { SVGNS, el, svgEl } from "./dom.js";
import { appState } from "./state.js";

/** Inline SVG icon (24x24 stroke icons, currentColor). */
const ICONS = table({
  overview: '<path d="M3 13h8V3H3zM13 21h8V3h-8zM3 21h8v-6H3z"/>',
  work: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  review:
    '<path d="M9 11l3 3 8-8"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  map: '<circle cx="6" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><circle cx="6" cy="18" r="3"/><path d="M9 6h6a3 3 0 0 1 3 3v6M6 9v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  backarrow: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  alert:
    '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
  question:
    '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  ticket:
    '<path d="M4 9V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4Z"/><path d="M13 5v14"/>',
  epics:
    '<path d="M4 5h10M4 12h7M4 19h12"/><circle cx="18" cy="5" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="20" cy="19" r="2"/>',
  spark:
    '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><path d="M7.5 7.5l2.5 2.5M14 14l2.5 2.5M16.5 7.5L14 10M10 14l-2.5 2.5"/>',
  send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>',
  link: '<path d="M9 17H7a5 5 0 0 1 0-10h2M15 7h2a5 5 0 0 1 0 10h-2M8 12h8"/>',
  crew: '<rect x="6" y="2.5" width="12" height="19" rx="1.5"/><path d="M6 7.5h12M10.5 5h3M9 11.5h6M9 15h6M9 18.5h3"/>',
  floor: '<path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9Z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/>',
  memory:
    '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  specs:
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M9 13l1.5 1.5L13 12M9 17h5"/>',
  health:
    '<path d="M20.8 4.6a5.5 5.5 0 0 0-8 0L12 5.4l-.8-.8a5.5 5.5 0 1 0-7.8 7.8l.8.8L12 21l7.8-8 .8-.8a5.5 5.5 0 0 0 .2-7.6Z"/><path d="M3 12.5h4l1.5-4 3 8 1.5-4H17"/>',
  // --- pipeline stage icons (Plan → Ready → Build → Review → Deploy) --------
  gitbranch:
    '<circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><circle cx="18" cy="7" r="2.6"/><path d="M6 8.6v6.8M18 9.6c0 3.2-4.4 3.4-6.4 5.6"/>',
  inbox:
    '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1Z"/>',
  wrench:
    '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.9 2.9-2-.5-.5-2 2.9-2.8Z"/>',
  clipboardcheck:
    '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
  diamond: '<path d="M12 2 22 12 12 22 2 12Z"/>',
  // --- spec scanner-frame line icons (keyword-matched by title) ------------
  globe:
    '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5a15 15 0 0 1 0 19a15 15 0 0 1 0-19Z"/>',
  gauge:
    '<path d="m12 13 3.5-3.5"/><path d="M4 18.5a10 10 0 1 1 16 0"/><circle cx="12" cy="19" r="1"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  chevdown: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="M15 6 9 12l6 6"/>',
  external: '<path d="M10 4H4v16h16v-6M14 4h6v6M20 4l-9 9"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
});
/**
 * Inline SVG icon (24×24 stroke icons, currentColor). Always carries width and
 * height attributes (default 20px) so a class that sets only colour can never
 * leave an unsized SVG to stretch across its flex row (the 830px Access lock).
 * CSS width/height still override the attributes.
 */
function icon(name, cls, size = 20) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", cls ? `ico ${cls}` : "ico");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.innerHTML = ICONS[name] || "";
  return svg;
}

/**
 * §6 status glyphs, the same shape everywhere (20px grid, currentColor, 1.75
 * stroke). The status WORD is always adjacent (statusBadge) or in the accessible
 * name (pass `label`). Squares are blocked, triangles failed, bars paused.
 */
const GLYPHS = table({
  draft: '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.75"/>',
  refining:
    '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.75" stroke-dasharray="1.6 2.6" stroke-linecap="round"/>',
  ready:
    '<path d="M10 3 A7 7 0 1 1 4.5 5.7" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>',
  claimed:
    '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.75"/><path d="M10 10 L10 3 A7 7 0 0 1 17 10 Z" fill="currentColor"/>',
  in_progress:
    '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.75"/><path d="M10 3 A7 7 0 0 1 10 17 Z" fill="currentColor"/>',
  in_review:
    '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.75"/><circle cx="10" cy="10" r="2.6" fill="currentColor"/>',
  in_testing:
    '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.75"/><path d="M7 10.5 L9.2 12.6" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>',
  ready_for_merge:
    '<circle cx="10" cy="10" r="8" fill="currentColor"/><path d="M6.5 10 H13 M10.5 7 L13.5 10 L10.5 13" fill="none" stroke="var(--glyph-knock)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  done: '<circle cx="10" cy="10" r="8" fill="currentColor"/><path d="M6.4 10.3 L8.9 12.7 L13.8 7.6" fill="none" stroke="var(--glyph-knock)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  blocked: '<rect x="3.5" y="3.5" width="13" height="13" rx="1" fill="currentColor"/>',
  failed: '<path d="M10 2.8 L17.6 16.4 H2.4 Z" fill="currentColor" stroke-linejoin="round"/>',
  paused:
    '<rect x="5" y="4" width="3.4" height="12" rx=".6" fill="currentColor"/><rect x="11.6" y="4" width="3.4" height="12" rx=".6" fill="currentColor"/>',
  cancelled:
    '<circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="1.75"/><path d="M5 15 L15 5" stroke="currentColor" stroke-width="1.75"/>',
  decision:
    '<path d="M10 2.5 L17.5 10 L10 17.5 L2.5 10 Z" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/><circle cx="10" cy="10" r="2" fill="currentColor"/>',
});
function glyph(status, size = 16, label) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("class", `glyph g-${status}`);
  svg.setAttribute("focusable", "false");
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = GLYPHS[status] || GLYPHS.draft;
  return svg;
}

/** The pennant and pole of a status flag (viewBox 0 0 14 16), shared by the yellow and red flags. */
const FLAG_POLE = "M2.2 1 V15.2";
const FLAG_PEN = "M2.8 1.4 H12.6 L10.2 4.9 L12.6 8.4 H2.8 Z";
/** A small status flag: `fill` is the pennant's colour token; the pole is ink. */
function flagSvg(size, cls, fill) {
  return svgEl(
    "svg",
    {
      viewBox: "0 0 14 16",
      width: (size * 0.875).toFixed(1),
      height: size,
      class: cls,
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      svgEl("path", {
        d: FLAG_POLE,
        class: "flag-pole",
        fill: "none",
        // The pole is the text colour around it, so it shows on paper and on the board.
        stroke: "currentColor",
        "stroke-width": 1.6,
        "stroke-linecap": "round",
      }),
      svgEl("path", {
        d: FLAG_PEN,
        class: "flag-pen",
        fill,
        stroke: "var(--flag-edge)",
        "stroke-width": 1.2,
        "stroke-linejoin": "round",
      }),
    ],
  );
}
/** The yellow flag: needs you. Always paired with words on its row. */
function yflag(size = 14, cls = "") {
  return flagSvg(size, `yflag ${cls}`.trim(), "var(--yellow)");
}

// Crate and clock-card drawings. A repo is identified by the PATTERN stencilled on
// its crate (not a hue), which survives greyscale and forced colours; an agent is
// its clock card in the factory's colours with its stencil clock number.
const CRATE_PATH = "M5 11 H35 V37 H5 Z";
const CRATE_LID = "M3 5 H37 V11 H3 Z";
const CRATE_PATTERNS = ["stripes", "bands", "halves", "diagonal", "quarters"];
// Every repo name the server has shown us. Patterns are assigned over the whole
// roster so no two repos wear the same colours (while there are patterns to go round).
const crateRoster = new Set();
let crateAssigned = null;
function crateHash(name) {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}
/** Record repo names so their themes are assigned distinctly. */
function learnCrates(names) {
  for (const n of names || []) {
    if (n && !crateRoster.has(n)) {
      crateRoster.add(n);
      crateAssigned = null;
    }
  }
}
/**
 * The colours pattern a repo wears. Each repo (in name order) takes its hashed
 * pattern, or the next one no other repo has taken; adding a repo only moves a
 * later-named repo whose pattern it now takes. Past five repos, themes repeat.
 */
function cratePattern(name) {
  const key = String(name || "");
  if (!crateRoster.has(key)) learnCrates([key]);
  if (!crateAssigned) {
    crateAssigned = new Map();
    const used = new Set();
    for (const n of [...crateRoster].sort()) {
      let i = crateHash(n) % CRATE_PATTERNS.length;
      if (used.size < CRATE_PATTERNS.length)
        while (used.has(CRATE_PATTERNS[i])) i = (i + 1) % CRATE_PATTERNS.length;
      else used.clear();
      used.add(CRATE_PATTERNS[i]);
      crateAssigned.set(n, CRATE_PATTERNS[i]);
    }
  }
  return crateAssigned.get(key);
}
function repoCrate(repoName, size = 18) {
  const id = "crate" + ++appState.svgUid;
  const pat = cratePattern(repoName);
  const fill = svgEl("g", { "clip-path": `url(#${id})`, fill: "currentColor" });
  if (pat === "stripes")
    for (let x = 9; x < 34; x += 8)
      fill.appendChild(svgEl("rect", { x, y: 0, width: 4, height: 40 }));
  if (pat === "bands")
    for (let y = 15; y < 40; y += 8)
      fill.appendChild(svgEl("rect", { x: 0, y, width: 40, height: 4 }));
  if (pat === "halves") fill.appendChild(svgEl("rect", { x: 0, y: 0, width: 20, height: 40 }));
  if (pat === "diagonal") fill.appendChild(svgEl("path", { d: "M0 14 L6 8 L40 34 L34 40 Z" }));
  if (pat === "quarters") {
    fill.appendChild(svgEl("rect", { x: 0, y: 0, width: 20, height: 24 }));
    fill.appendChild(svgEl("rect", { x: 20, y: 24, width: 20, height: 16 }));
  }
  return svgEl(
    "svg",
    {
      viewBox: "0 0 40 40",
      width: size,
      height: size,
      class: `crate crate-${pat}`,
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      svgEl("defs", {}, svgEl("clipPath", { id }, svgEl("path", { d: CRATE_PATH }))),
      svgEl("path", { d: CRATE_PATH, fill: "var(--paper)", class: "crate-paper" }),
      fill,
      svgEl("path", {
        d: CRATE_PATH,
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 2.2,
        "stroke-linejoin": "round",
      }),
      svgEl("path", {
        d: CRATE_LID,
        fill: "currentColor",
        stroke: "currentColor",
        "stroke-width": 2.2,
        "stroke-linejoin": "round",
      }),
    ],
  );
}
/** A repo name with its colours, e.g. ▥ billing-api. */
function repoTag(name, size = 18) {
  return el("span", { class: "repo" }, [repoCrate(name, size), el("span", {}, name)]);
}
/** The crew number an agent wears: the trailing digits of its name (01, 02…). */
function clockNo(name) {
  const m = String(name || "").match(/(\d+)$/);
  return m ? m[1].slice(-2).padStart(2, "0") : "";
}
/**
 * An agent: its clock card (the first colour, a band in the second, the punch slot) with its stencil number.
 * `no` is the number it wears (its crew shirt_number, see agentWho); without one
 * it falls back to the trailing digits of `name` (crew-delivery-02 wears 02).
 */
function clockCard(name, size = 24, no) {
  return svgEl(
    "svg",
    {
      viewBox: "0 0 40 40",
      width: size,
      height: size,
      class: "clockcard",
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      // The card in the first colour, a header band in the second, the punch slot.
      svgEl("rect", { x: 8, y: 1.5, width: 24, height: 37, rx: 2, fill: "var(--livery-1)" }),
      svgEl("rect", { x: 8, y: 1.5, width: 24, height: 9, fill: "var(--livery-2)" }),
      svgEl("rect", { x: 15, y: 4.5, width: 10, height: 3, rx: 1.5, fill: "var(--card-edge)" }),
      svgEl("path", { d: "M11 14.5 H29", stroke: "var(--livery-2)", "stroke-width": 1.2 }),
      svgEl("rect", {
        x: 8,
        y: 1.5,
        width: 24,
        height: 37,
        rx: 2,
        fill: "none",
        stroke: "var(--card-edge)",
        "stroke-width": 1.4,
      }),
      svgEl(
        "text",
        { x: 20, y: 33, "text-anchor": "middle", class: "clockcard-no" },
        no != null ? String(no) : clockNo(name),
      ),
    ],
  );
}
/** An agent named on screen: its clock card and its name (`title` adds the number). */
function agentTag(name, size = 22, no, title) {
  return el("span", { class: "agent", title: title || null }, [
    clockCard(name, size, no),
    el("span", {}, name),
  ]);
}
/** The agent with this id as the crew knows it (its clock card and display name). */
function agentChip(id, fallback, size = 22) {
  const w = agentWho(id, fallback);
  return agentTag(w.name, size, w.no, agentTitle(w));
}
/**
 * The works badge: a riveted plate in the factory's two colours, as cast on a machine.
 * It carries the factory's short name (GET /api/club short_name_effective), one to
 * four characters across the plate.
 */
function badgeMark(cls = "badge-mark", w = 34, h = 40, letters = "G") {
  const t = String(letters || "G").slice(0, 4);
  const fs = [17, 20, 17, 14, 11.5][t.length];
  const rivets = [
    [8.5, 10.5],
    [35.5, 10.5],
    [8.5, 41.5],
    [35.5, 41.5],
  ];
  return svgEl(
    "svg",
    {
      viewBox: "0 0 44 52",
      width: w,
      height: h,
      class: cls,
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      svgEl("rect", {
        x: 2.5,
        y: 4.5,
        width: 39,
        height: 43,
        rx: 5,
        fill: "var(--livery-2)",
        stroke: "var(--badge-edge)",
        "stroke-width": 2.4,
      }),
      svgEl("rect", { x: 6, y: 15, width: 32, height: 22, rx: 1.5, fill: "var(--livery-1)" }),
      ...rivets.map(([cx, cy]) =>
        svgEl("circle", { cx, cy, r: 1.9, fill: "var(--livery-1)", class: "badge-rivet" }),
      ),
      svgEl(
        "text",
        {
          x: 22,
          y: 26 + fs * 0.36,
          "text-anchor": "middle",
          class: "badge-t",
          style: `font-size:${fs}px`,
        },
        t,
      ),
    ],
  );
}

/** One neutral tag. Status and risk have their own helpers (glyph + word). */
function badge(text, kind) {
  return el("span", { class: kind ? `badge ${kind}` : "badge" }, text);
}

export {
  icon,
  glyph,
  flagSvg,
  yflag,
  CRATE_PATH,
  learnCrates,
  repoCrate,
  repoTag,
  clockNo,
  clockCard,
  agentTag,
  agentChip,
  badgeMark,
  badge,
};
