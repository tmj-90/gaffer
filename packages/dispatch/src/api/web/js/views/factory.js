// The factory scene on the home (#/overview): a cutaway of the building, drawn as
// inline SVG from factoryModel(). Every parcel is a real ticket at the station its
// status maps to; it moves only when a refresh brings a new status for it.
//
// The scene is one persistent object. A background refresh renders a new home page,
// and the page's _mounted hook carries this same scene into it and applies the new
// model: parcels are keyed by ticket id (one element per ticket, kept across
// refreshes), so a parcel whose station changed slides there with a CSS transition,
// and the same data applied twice changes nothing in the DOM. No timer, interval or
// animation frame moves anything here: the only motion between refreshes is the
// belt, the smoke, the fans and the machines that have real work, all CSS keyframes
// switched on and off by the model.

import { el, prefersReducedMotion, SVGNS } from "../dom.js";
import { fmtTime, money, moneyW, plural } from "../format.js";
import { clockTime } from "../freshness.js";
import { factoryName } from "../livery.js";
import { FLOOR_ORDER, FLOOR_STATIONS, floorSentence } from "./factory-model.js";

/**
 * The scene's geometry, in one table (viewBox units). Each roof bay is one station
 * cell, 160 wide, its centre at `cx`; parcels sit on the belt at `belt.y`.
 */
const GEO = {
  w: 1440,
  h: 610,
  ground: 556,
  hall: { x: 110, y: 170, w: 1120, h: 330 },
  floor: 500,
  belt: { x: 132, y: 440, w: 1076 },
  bay: 160,
  cx: {
    drawing: 190,
    stores: 350,
    assembly: 510,
    inspection: 670,
    testrig: 830,
    loading: 990,
    despatch: 1150,
  },
  /** Parcels drawn per station; the rest are a counted crate under the belt. */
  slotMax: {
    drawing: 8,
    stores: 8,
    assembly: 4,
    inspection: 4,
    testrig: 4,
    loading: 4,
    despatch: 8,
    jam: 4,
  },
  pitch: 36,
  arms: [462, 494, 526, 558],
  armY: 258,
  /** The loading bay: slot 0 hangs from the crane, the rest wait on the belt. */
  loading: [
    [990, 398],
    [946, 440],
    [990, 440],
    [1034, 440],
  ],
  jam: { x: 520, y: 512, w: 420, h: 40, slot0: 650, step: 44, base: 545, beacon: 958 },
  crateY: 496,
  tank: { x: 16, y: 252, w: 78, h: 148 },
  sign: { x: 128, y: 44, w: 456, h: 66 },
  lorry: { x: 1244 },
};

/** Where slot i of station k puts a parcel (its bottom centre). */
function slotXY(k, i) {
  if (k === "assembly") return [GEO.arms[i], GEO.belt.y];
  if (k === "loading") return GEO.loading[i];
  if (k === "jam") return [GEO.jam.slot0 + i * GEO.jam.step, GEO.jam.base];
  const row = Math.floor(i / 4);
  const col = i % 4;
  return [GEO.cx[k] + (col - 1.5) * GEO.pitch, GEO.belt.y - 24 * row];
}
/** Where a station's counted crate stands. */
function crateXY(k) {
  if (k === "jam") return [GEO.jam.slot0 + 4 * GEO.jam.step + 8, GEO.jam.base];
  return [GEO.cx[k], GEO.crateY];
}

/** An SVG element. Text children become text nodes, never markup. */
function s(tag, attrs = {}, kids = []) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    n.setAttribute(k, String(v));
  }
  for (const c of [].concat(kids)) {
    if (c === null || c === undefined || c === false) continue;
    n.appendChild(
      typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c,
    );
  }
  return n;
}
const deco = (cls, kids) => s("g", { class: cls, "aria-hidden": "true" }, kids);

/* ---- the building, drawn once per scene --------------------------------- */

function drawBackdrop() {
  const { hall, ground } = GEO;
  return deco("fx-back", [
    s("rect", { class: "fx-sky", width: GEO.w, height: ground }),
    s("path", {
      class: "fx-far",
      d: "M0 400V340l40-22v22l40-22v22l40-22v82zM1250 420v-90l30-18v18l30-18v18l30-18v18h40v-70h14v70h46v90z",
    }),
    s("rect", { class: "fx-ground", y: ground, width: GEO.w, height: GEO.h - ground }),
    s("rect", { class: "fx-ink-fill", y: ground, width: GEO.w, height: 4 }),
    s("path", { class: "fx-road", d: `M1236 586h204` }),
    // chimneys, then the interior back wall and its bays
    s("rect", { class: "fx-brick", x: 880, y: 34, width: 36, height: 140 }),
    s("rect", { class: "fx-brick-cap", x: 876, y: 28, width: 44, height: 12 }),
    s("rect", { class: "fx-brick", x: 936, y: 62, width: 30, height: 112 }),
    s("rect", { class: "fx-brick-cap", x: 932, y: 56, width: 38, height: 12 }),
    s("rect", { class: "fx-wall", x: hall.x, y: hall.y, width: hall.w, height: hall.h }),
    s("path", { class: "fx-wall-line", d: `M${hall.x} 250H${hall.x + hall.w}` }),
    s("path", {
      class: "fx-wall-line",
      d: [1, 2, 3, 4, 5, 6].map((i) => `M${hall.x + GEO.bay * i} ${hall.y}V${GEO.floor}`).join(""),
    }),
    s("path", { class: "fx-pipe", d: `M${hall.x} 238H${hall.x + hall.w}` }),
    s("g", { class: "fx-valves" }, [
      ...[430, 750, 1070].map((x) =>
        s("g", { class: "fx-valve" }, [
          s("circle", { cx: x, cy: 238, r: 8 }),
          s("path", { d: `M${x} 230v16M${x - 8} 238h16` }),
        ]),
      ),
    ]),
    s("path", {
      class: "fx-cone",
      d: [270, 590, 910].map((x) => `M${x} 232l-70 268h140z`).join(""),
    }),
    s("path", {
      class: "fx-lamp",
      d: [270, 590, 910].map((x) => `M${x - 12} 232l6-12h12l6 12z`).join(""),
    }),
    s("path", { class: "fx-lamp-rod", d: [270, 590, 910].map((x) => `M${x} 170v50`).join("") }),
    s("rect", { class: "fx-gantry", x: hall.x, y: 250, width: hall.w, height: 8 }),
  ]);
}

/** The machines that never change: the drafting table, the racking, the arch posts, the dock. */
function drawFixtures() {
  return deco("fx-fixtures", [
    s("path", { class: "fx-leg", d: "M150 500V330M226 500V350" }),
    s("path", { class: "fx-table", d: "M132 334l112-34 8 22-112 36z" }),
    s("path", { class: "fx-table-sheet", d: "M146 334l84-26 4 12-84 26z" }),
    s("path", {
      class: "fx-rack",
      d: "M296 500V280M404 500V280M296 320H404M296 364H404M296 408H404",
    }),
    s("path", { class: "fx-post fx-post-inspect", d: "M614 500V296M726 500V296" }),
    s("path", { class: "fx-post fx-post-test", d: "M792 500V300M868 500V300" }),
    s("rect", { class: "fx-dock", x: 1196, y: 372, width: 34, height: 128 }),
    s("path", { class: "fx-ink-line", d: "M1196 372h34" }),
  ]);
}

function drawFloorAndBelt() {
  const { hall, floor, belt } = GEO;
  const legs = [150, 290, 430, 570, 710, 850, 990, 1130, 1190];
  return deco("fx-line", [
    s("rect", { class: "fx-slab", x: hall.x, y: floor, width: hall.w, height: GEO.ground - floor }),
    s("path", { class: "fx-ink-line fx-thick", d: `M${hall.x} ${floor}H${hall.x + hall.w}` }),
    s("rect", { class: "fx-stripes", x: hall.x, y: floor, width: hall.w, height: 8 }),
    s("path", { class: "fx-belt-leg", d: legs.map((x) => `M${x} 456V500`).join("") }),
    s("rect", { class: "fx-belt", x: belt.x, y: belt.y, width: belt.w, height: 18, rx: 9 }),
    s("path", { class: "fx-beltline", d: `M${belt.x + 10} 445H${belt.x + belt.w - 10}` }),
    s("g", { class: "fx-roller" }, [
      s("circle", { cx: 142, cy: 449, r: 8 }),
      s("path", { d: "M142 441v16" }),
    ]),
    s("g", { class: "fx-roller" }, [
      s("circle", { cx: 1198, cy: 449, r: 8 }),
      s("path", { d: "M1198 441v16" }),
    ]),
    s("path", { class: "fx-chute", d: "M1206 444l30 44h-12l-26-34z" }),
  ]);
}

/** The roof: saw teeth with glass, drawn last over the wall top, and the brick gables. */
function drawRoof() {
  const { hall } = GEO;
  const teeth = [];
  for (let i = 0; i < 7; i++) {
    const x = hall.x + GEO.bay * i;
    teeth.push(
      s("polygon", { class: "fx-roof", points: `${x},170 ${x},108 ${x + GEO.bay},170` }),
      s("polygon", {
        class: "fx-glass",
        points: `${x + 3},168 ${x + 3},114 ${x + 30},124 ${x + 30},168`,
      }),
      s("path", {
        class: "fx-glazing",
        d: `M${x + 3} 132H${x + 30}M${x + 3} 150H${x + 30}M${x + 16} 119V168`,
      }),
    );
  }
  return deco("fx-roofs", [
    ...teeth,
    s("rect", { class: "fx-outline", x: hall.x, y: hall.y, width: hall.w, height: hall.h }),
    s("rect", { class: "fx-brick", x: 98, y: 170, width: 14, height: 386 }),
    s("path", { class: "fx-brick", d: "M1228 170h14v202h-14zM1228 500h14v56h-14z" }),
  ]);
}

/* ---- the parts the model drives ----------------------------------------- */

/** The roof sign: the factory's own name, in ink and the factory's colours (never yellow). */
function drawSign(refs) {
  const { x, y, w, h } = GEO.sign;
  const text = s("text", {
    class: "fx-sign-t",
    x: x + w / 2,
    y: y + h - 16,
    "text-anchor": "middle",
  });
  refs.sign = text;
  return deco("fx-sign", [
    s("path", { class: "fx-sign-post", d: `M${x + 22} ${y + h}v40M${x + w - 24} ${y + h}v52` }),
    s("rect", { class: "fx-sign-plate", x, y, width: w, height: h }),
    s("rect", { class: "fx-sign-stripe", x, y: y + h - 6, width: w, height: 6 }),
    text,
  ]);
}
function paintSign(refs, name) {
  const n = String(name || factoryName() || "Gaffer").toUpperCase();
  if (refs.sign.textContent === n) return;
  refs.sign.textContent = n;
  // A long name is fitted to the plate, never cut.
  const room = GEO.sign.w - 32;
  if (n.length * 30 > room) {
    refs.sign.setAttribute("textLength", String(room));
    refs.sign.setAttribute("lengthAdjust", "spacingAndGlyphs");
  } else {
    refs.sign.removeAttribute("textLength");
    refs.sign.removeAttribute("lengthAdjust");
  }
}

/** The station signs hanging from the roof: name, stage hue, count. */
function drawSigns(refs) {
  refs.counts = {};
  const out = [];
  for (const k of FLOOR_ORDER) {
    if (k === "jam") continue;
    const cx = GEO.cx[k];
    const n = s("text", { class: "fx-st-n", x: cx + 70, y: 216, "text-anchor": "end" }, "0");
    refs.counts[k] = n;
    out.push(
      s("path", { class: "fx-ink-line", d: `M${cx - 52} 170V190M${cx + 52} 170V190` }),
      s("rect", { class: "fx-st-plate", x: cx - 76, y: 190, width: 152, height: 36 }),
      s("rect", {
        class: `fx-st-hue fx-hue-${FLOOR_STATIONS[k].hue}`,
        x: cx - 76,
        y: 190,
        width: 12,
        height: 36,
      }),
      s("text", { class: "fx-st-name", x: cx - 58, y: 214 }, FLOOR_STATIONS[k].name.toUpperCase()),
      n,
    );
  }
  return deco("fx-signs", out);
}

/** The cost tank by the gable: filled to the running cost against its cap. */
function drawTank(refs) {
  const { x, y, w, h } = GEO.tank;
  refs.tankFill = s("rect", {
    class: "fx-tank-fuel",
    x: x + 3,
    y: y + h - 3,
    width: w - 6,
    height: 0,
  });
  refs.tankSpent = s(
    "text",
    { class: "fx-tank-v", x: x + w / 2, y: 228, "text-anchor": "middle" },
    "",
  );
  refs.tankCap = s(
    "text",
    { class: "fx-tank-cap", x: x + w / 2, y: 244, "text-anchor": "middle" },
    "",
  );
  return deco("fx-tank", [
    s("path", { class: "fx-tank-legs", d: "M26 556V396M84 556V396M26 470L84 520M84 470L26 520" }),
    s("rect", { class: "fx-tank-body", x, y, width: w, height: h, rx: 8 }),
    refs.tankFill,
    s("path", { class: "fx-ink-line", d: "M94 290h-12M94 327h-12M94 364h-12" }),
    s(
      "text",
      { class: "fx-tank-l", x: x + w / 2, y: 208, "text-anchor": "middle" },
      "RUNNING COST",
    ),
    refs.tankSpent,
    refs.tankCap,
  ]);
}
function paintTank(refs, cost) {
  const { y, h } = GEO.tank;
  const share =
    cost.cap && cost.spent != null ? Math.max(0, Math.min(1, cost.spent / cost.cap)) : 0;
  const fill = Math.round((h - 6) * share);
  setAttr(refs.tankFill, "height", String(fill));
  setAttr(refs.tankFill, "y", String(y + h - 3 - fill));
  setText(refs.tankSpent, cost.spent == null ? "not read" : money(cost.spent));
  setText(
    refs.tankCap,
    cost.cap == null
      ? "no cap set"
      : cost.basis === "daily"
        ? `of ${moneyW(cost.cap)} today`
        : `of ${moneyW(cost.cap)} in all`,
  );
}

/** Smoke from the chimneys: it rises only while the line runs. */
function drawSmoke() {
  return deco("fx-smokes", [
    s("circle", { class: "fx-smoke", cx: 898, cy: 22, r: 10 }),
    s("circle", { class: "fx-smoke fx-d2", cx: 898, cy: 22, r: 10 }),
    s("circle", { class: "fx-smoke fx-d3", cx: 898, cy: 22, r: 10 }),
    s("circle", { class: "fx-smoke fx-d4", cx: 951, cy: 50, r: 8 }),
    s("circle", { class: "fx-smoke fx-d5", cx: 951, cy: 50, r: 8 }),
  ]);
}
function drawFan() {
  return deco("fx-fans", [
    s("circle", { class: "fx-fan-ring", cx: 1196, cy: 318, r: 20 }),
    s("path", {
      class: "fx-fan",
      d: "M1196 318l0-17a8 8 0 0 1 8 8zM1196 318l15 8a8 8 0 0 1-11 3zM1196 318l-15 8a8 8 0 0 1 3-11z",
    }),
    s("circle", { class: "fx-ink-fill", cx: 1196, cy: 318, r: 3 }),
  ]);
}

/** Inspection's scanner, the test rig's press and the loading bay's crane. */
function drawMachines(refs) {
  refs.scan = s("g", { class: "fx-scanner" }, [
    s("polygon", { class: "fx-scan", points: "670,300 628,440 712,440" }),
    s("rect", { class: "fx-beam", x: 604, y: 280, width: 132, height: 20 }),
  ]);
  refs.press = s("g", { class: "fx-press" }, [
    s("rect", { class: "fx-press-head", x: 782, y: 276, width: 96, height: 32 }),
    s("circle", { class: "fx-dial", cx: 858, cy: 292, r: 9 }),
    s("path", { class: "fx-dial-hand", d: "M858 292l5-6" }),
    s("g", { class: "fx-ram" }, [
      s("rect", { class: "fx-ram-rod", x: 825, y: 308, width: 10, height: 66 }),
      s("rect", { class: "fx-ram-foot", x: 806, y: 374, width: 48, height: 14 }),
    ]),
    s("g", { class: "fx-steam" }, [
      s("circle", { cx: 800, cy: 404, r: 6 }),
      s("circle", { cx: 862, cy: 404, r: 6 }),
    ]),
  ]);
  refs.crane = s("g", { class: "fx-crane" }, [
    s("rect", { class: "fx-crane-trolley", x: 966, y: 244, width: 48, height: 16 }),
    s("path", { class: "fx-cable fx-cable-up", d: "M990 260V300" }),
    s("path", { class: "fx-cable fx-cable-down", d: "M990 260V366" }),
    s("path", { class: "fx-hook fx-hook-up", d: "M984 300h12v8a6 6 0 0 1-12 0z" }),
    s("path", { class: "fx-hook fx-hook-down", d: "M984 366h12v8a6 6 0 0 1-12 0z" }),
  ]);
  return deco("fx-machines", [refs.scan, refs.press, refs.crane]);
}

/** The jam bay off the line: blocked, paused and failed tickets wait here. */
function drawJam(refs) {
  const j = GEO.jam;
  refs.beacon = s("circle", { class: "fx-beacon", cx: j.beacon, cy: j.y + 6, r: 8 });
  refs.jamN = s(
    "text",
    { class: "fx-jam-n", x: j.slot0 - 18, y: j.y + 27, "text-anchor": "end" },
    "0",
  );
  return deco("fx-jam", [
    s("rect", { class: "fx-stripes", x: j.x, y: j.y, width: j.w, height: j.h }),
    s("rect", { class: "fx-jam-floor", x: j.x + 5, y: j.y + 5, width: j.w - 10, height: j.h - 10 }),
    s("text", { class: "fx-jam-t", x: j.x + 16, y: j.y + 27 }, "JAM BAY"),
    refs.jamN,
    s("rect", { class: "fx-beacon-post", x: j.beacon - 6, y: j.y + 12, width: 12, height: 24 }),
    refs.beacon,
  ]);
}

/** The lorry by the dock. It drives off when a ticket is seen to land. */
function drawLorry(refs) {
  refs.cargo = s("g", { class: "fx-cargo" });
  refs.lorry = s("g", { class: "fx-lorry", "data-load": "" }, [
    s("g", { class: "fx-lorry-body" }, [
      s("rect", { class: "fx-ink-fill", x: 1244, y: 500, width: 170, height: 12 }),
      s("rect", { class: "fx-deck", x: 1244, y: 488, width: 108, height: 12 }),
      s("path", { class: "fx-cab", d: "M1352 500V440h38l22 26v34z" }),
      s("path", { class: "fx-cab-glass", d: "M1366 448h22l16 20h-38z" }),
      refs.cargo,
      s("circle", { class: "fx-puff", cx: 1420, cy: 506, r: 5 }),
    ]),
    s("circle", { class: "fx-wheel", cx: 1276, cy: 536, r: 18 }),
    s("circle", { class: "fx-wheel", cx: 1384, cy: 536, r: 18 }),
    s("circle", { class: "fx-hub", cx: 1276, cy: 536, r: 7 }),
    s("circle", { class: "fx-hub", cx: 1384, cy: 536, r: 7 }),
  ]);
  refs.lorry.addEventListener("animationend", (e) => {
    if (e.target !== refs.lorry) return;
    refs.lorry.classList.remove("is-leaving");
    while (refs.cargo.firstChild) refs.cargo.removeChild(refs.cargo.firstChild);
  });
  return deco("fx-yard", [refs.lorry]);
}

/** A parcel: one element per ticket, a link to it, named by its sentence. */
function parcelNode(p) {
  const no = s("text", { class: "fx-pk-no", x: 0, y: -6, "text-anchor": "middle" });
  const a = s("a", { class: "fx-parcel", href: `#/ticket/${p.id}`, "data-id": p.id }, [
    s("title", {}),
    s("g", { class: "fx-pk" }, [
      s("rect", { class: "fx-box", x: -16, y: -24, width: 32, height: 24 }),
      s("rect", { class: "fx-lid", x: -16, y: -24, width: 32, height: 6 }),
      no,
      s("g", { class: "fx-flag" }, [
        s("path", { class: "fx-pole", d: "M11 -24V-42" }),
        s("path", { class: "fx-pen", d: "M11 -42h13l-4 5 4 5h-13z" }),
      ]),
    ]),
  ]);
  return a;
}
function paintParcel(a, p) {
  const sig = [
    p.number,
    p.title,
    p.status,
    p.needs,
    p.red,
    p.who?.name,
    p.who?.no,
    p.by?.name,
    p.running,
  ].join("\u0001");
  if (a._sig === sig) return;
  a._sig = sig;
  const label = floorSentence(p);
  a.setAttribute("aria-label", label);
  a.firstChild.textContent = label;
  a.dataset.n = String(p.number ?? "");
  a.dataset.status = p.status;
  a.dataset.station = p.station;
  a.querySelector(".fx-pk-no").textContent = p.number != null ? String(p.number) : "";
  a.classList.toggle("is-needs", Boolean(p.needs && !p.red));
  a.classList.toggle("is-red", Boolean(p.red));
  a.classList.toggle("is-held", Boolean(p.who));
}

/** A counted crate: the parcels a station holds beyond what it draws, a link to the Work list. */
function crateNode(k) {
  const [x, y] = crateXY(k);
  const t = s("text", { class: "fx-crate-t", x, y: y - 6, "text-anchor": "middle" }, "");
  const a = s("a", { class: "fx-crate is-empty", "data-station": k }, [
    s("title", {}),
    s("rect", { class: "fx-crate-back", x: x - 26, y: y - 28, width: 52, height: 22 }),
    s("rect", { class: "fx-crate-box", x: x - 30, y: y - 22, width: 60, height: 22 }),
    t,
  ]);
  a._t = t;
  return a;
}
function paintCrate(a, k, hidden) {
  const n = hidden.length;
  const sig = n ? `${n}:${hidden[0].status}` : "0";
  if (a._sig === sig) return;
  a._sig = sig;
  a.classList.toggle("is-empty", !n);
  if (!n) {
    a.removeAttribute("href");
    a.removeAttribute("aria-label");
    return;
  }
  // The Work list takes one status: the one most of the uncounted parcels have.
  const tally = new Map();
  for (const p of hidden) tally.set(p.status, (tally.get(p.status) || 0) + 1);
  const status = [...tally].sort((x, y) => y[1] - x[1])[0][0];
  const label = `${plural(n, "more ticket")} at ${FLOOR_STATIONS[k].name}: open the Work list filtered to ${status.replace(/_/g, " ")}`;
  a.setAttribute("href", `#/work?status=${status}`);
  a.setAttribute("aria-label", label);
  a.firstChild.textContent = label;
  a._t.textContent = `+${n}`;
}

/** A robot arm in the factory's colours: it works while its agent holds a live claim. */
function armNode() {
  const no = s("text", { class: "fx-bot-no", x: 0, y: 12, "text-anchor": "middle" });
  const g = s("g", { class: "fx-arm" }, [
    s("title", {}),
    s("g", { class: "fx-swing" }, [
      s("path", { class: "fx-arm-out", d: "M0 16L15 80L0 142" }),
      s("path", { class: "fx-arm-in", d: "M0 16L15 80L0 142" }),
      s("circle", { class: "fx-joint", cx: 15, cy: 80, r: 5 }),
      s("path", { class: "fx-grip", d: "M-7 142h14v6l-4 6h-6l-4-6z" }),
      s("path", { class: "fx-spark", d: "M0 150l3 6 7-2-5 5 5 5-7-2-3 6-3-6-7 2 5-5-5-5 7 2z" }),
    ]),
    s("rect", { class: "fx-bot-plate", x: -13, y: -3, width: 26, height: 20 }),
    no,
  ]);
  g._no = no;
  return g;
}
function paintArm(g, r, i) {
  const work = Boolean(r.ticketId);
  const label = work
    ? `${r.who.name}${r.who.no ? ` (No. ${Number(r.who.no)})` : ""} on #${r.number}${r.title ? ` ${r.title}` : ""}`
    : `${r.who.name}${r.who.no ? ` (No. ${Number(r.who.no)})` : ""}, idle`;
  const sig = [i, work, label, r.who.no].join("\u0001");
  if (g._sig === sig) return;
  g._sig = sig;
  g.setAttribute("transform", `translate(${GEO.arms[i]},${GEO.armY})`);
  g.classList.toggle("is-working", work);
  g.dataset.agent = r.id;
  g.firstChild.textContent = label;
  g._no.textContent = r.who.no ? String(Number(r.who.no)) : String(r.who.name || "?").slice(0, 1);
}

/* ---- the scene object ----------------------------------------------------- */

function setText(n, v) {
  if (n.textContent !== v) n.textContent = v;
}
function setAttr(n, k, v) {
  if (n.getAttribute(k) !== v) n.setAttribute(k, v);
}

let pageWatch = false;
/** True between a Tab key going down and coming up: focus that arrives then came by Tab. */
let tabbing = false;
/** Animations stop while the page is hidden: one listener for the document. */
function watchPage() {
  if (pageWatch || typeof document === "undefined") return;
  pageWatch = true;
  const sync = () =>
    document.documentElement.classList.toggle("page-hidden", document.hidden === true);
  document.addEventListener("visibilitychange", sync);
  sync();
  document.addEventListener("keydown", (e) => (tabbing = e.key === "Tab"), true);
  document.addEventListener("keyup", () => (tabbing = false), true);
}

/**
 * Tab inside the drawing follows the stations in lifecycle order, each station's
 * parcels by ticket number and then its counted crate, whatever order the elements
 * were added in (a parcel keeps its element when it moves, so the DOM order is the
 * order tickets first appeared). Leaving the drawing at either end is the browser's
 * own Tab.
 */
/** The first Tab stop after the drawing (or the last before it, going back), or null. */
function outsideStop(svg, back) {
  const stops = [
    ...document.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((n) => !svg.contains(n) && n.getClientRects().length && !n.closest("[inert]"));
  if (back)
    return (
      stops.filter((n) => n.compareDocumentPosition(svg) & n.DOCUMENT_POSITION_FOLLOWING).pop() ||
      null
    );
  return stops.find((n) => svg.compareDocumentPosition(n) & n.DOCUMENT_POSITION_FOLLOWING) || null;
}
function stationTabOrder(svg) {
  const rank = (a) => {
    const i = FLOOR_ORDER.indexOf(a.dataset.station);
    return [
      i < 0 ? FLOOR_ORDER.length : i,
      a.classList.contains("fx-crate") ? 1 : 0,
      Number(a.dataset.n) || 0,
    ];
  };
  const ordered = () =>
    [...svg.querySelectorAll("a.fx-parcel, a.fx-crate[href]")]
      .map((a) => ({ a, r: rank(a) }))
      .sort((x, y) => x.r[0] - y.r[0] || x.r[1] - y.r[1] || x.r[2] - y.r[2])
      .map((x) => x.a);
  svg.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
    const list = ordered();
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    const next = list[i + (e.shiftKey ? -1 : 1)];
    if (next) {
      e.preventDefault();
      next.focus();
      return;
    }
    // Off the end: the next stop outside the drawing, in the page's order. (Handing the
    // browser the element at that end of the DOM and letting its own Tab carry on
    // stopped once on the drawing's root going back, and went round to #1 going on.)
    const out = outsideStop(svg, e.shiftKey);
    if (out) {
      e.preventDefault();
      out.focus();
    }
  });
  // Tabbing in lands on the first stop going forward, the last going back. Only Tab
  // entry is redirected: a click, a screen reader moving to a parcel, or a script
  // putting the focus back keeps the parcel it chose.
  svg.addEventListener("focusin", (e) => {
    const from = e.relatedTarget;
    if (!tabbing || !from || svg.contains(from)) return;
    const list = ordered();
    const forward = Boolean(from.compareDocumentPosition(svg) & from.DOCUMENT_POSITION_FOLLOWING);
    const want = forward ? list[0] : list[list.length - 1];
    if (want && want !== e.target) want.focus();
  });
}

function createScene() {
  watchPage();
  const refs = {};
  const svg = s("svg", {
    class: "fx-svg",
    viewBox: `0 0 ${GEO.w} ${GEO.h}`,
    role: "group",
    "aria-label":
      "The factory. Each parcel is a ticket; the station list below says the same in words.",
  });
  // Parcels in two layers: those stacked above the belt first, then those on it, so a
  // parcel's flag (which reaches up past its lid) is never covered by the one above it.
  refs.parcelsUp = s("g", { class: "fx-parcels fx-parcels-up" });
  refs.parcels = s("g", { class: "fx-parcels" });
  refs.crates = s("g", { class: "fx-crates" });
  refs.arms = s("g", { class: "fx-arms" });
  refs.armMore = s("text", {
    class: "fx-arm-more",
    x: 434,
    y: 272,
    "text-anchor": "end",
    "aria-hidden": "true",
  });
  svg.append(
    drawBackdrop(),
    drawSmoke(),
    drawSign(refs),
    drawTank(refs),
    drawFixtures(),
    drawFan(),
    drawFloorAndBelt(),
    drawJam(refs),
    // The machines sit behind the parcels, so a scanner's light never tints a flag.
    drawMachines(refs),
    refs.parcelsUp,
    refs.parcels,
    refs.crates,
    refs.arms,
    refs.armMore,
    drawSigns(refs),
    drawRoof(),
    drawLorry(refs),
  );
  stationTabOrder(svg);
  const crates = {};
  for (const k of FLOOR_ORDER) {
    crates[k] = crateNode(k);
    refs.crates.appendChild(crates[k]);
  }
  refs.load = el("span", { class: "fx-load" });
  const root = el("div", { class: "fx-scene", dataset: { line: "idle" } }, [
    el("div", { class: "fx-box-in" }, svg),
    el("p", { class: "fx-cap" }, [
      el("span", { class: "fx-key fx-key-needs" }, "Yellow flag: the ticket waits for you"),
      el("span", { class: "fx-key fx-key-red" }, "Red flag: blocked or failed"),
      el("span", { class: "fx-key-note" }, "Select a parcel to open its ticket."),
      refs.load,
    ]),
  ]);
  if (prefersReducedMotion()) root.classList.add("fx-reduce");
  const slots = {};
  for (const k of FLOOR_ORDER) slots[k] = new Array(GEO.slotMax[k]).fill(null);
  return { root, svg, refs, crates, slots, nodes: new Map(), arms: new Map(), prev: null };
}

/** Station order of a station's parcels for its free slots: flagged first, then by number. */
function slotOrder(list) {
  return list
    .slice()
    .sort(
      (a, b) =>
        Number(b.red || b.needs) - Number(a.red || a.needs) || (a.number ?? 0) - (b.number ?? 0),
    );
}

/**
 * Apply a model to the scene. Keyed: an existing parcel keeps its element and its slot
 * while it stays at its station; it moves only when its station changed. A slot freed
 * by a parcel that left stays free until a parcel arrives, so nothing else shifts.
 * Answers what it did (for the tests): which parcels moved, which were added and
 * removed, and what the lorry took.
 */
function applyModel(sc, m) {
  const did = { moved: [], added: [], removed: [], load: [] };
  const want = new Map(); // id -> [x, y]
  const shown = new Map(); // id -> parcel
  const crated = new Map(); // id -> the station whose counted crate holds it
  for (const k of FLOOR_ORDER) {
    const list = m.byStation[k] || [];
    const here = new Set(list.map((p) => p.id));
    const slots = sc.slots[k];
    for (let i = 0; i < slots.length; i++) if (slots[i] && !here.has(slots[i])) slots[i] = null;
    const placed = new Set(slots.filter(Boolean));
    for (const p of slotOrder(list)) {
      if (placed.has(p.id)) continue;
      const free = slots.indexOf(null);
      if (free < 0) break;
      slots[free] = p.id;
      placed.add(p.id);
    }
    const hidden = [];
    for (const p of list) {
      const i = slots.indexOf(p.id);
      if (i < 0) {
        hidden.push(p);
        crated.set(p.id, k);
        continue;
      }
      want.set(p.id, slotXY(k, i));
      shown.set(p.id, p);
    }
    paintCrate(sc.crates[k], k, hidden);
    if (k === "jam") setText(sc.refs.jamN, String(list.length));
    else setText(sc.refs.counts[k], String(list.length));
  }
  for (const [id, a] of sc.nodes)
    if (!shown.has(id)) {
      // A focused parcel that moves into a full station's counted crate hands the
      // focus to that crate, so the keyboard is not left on nothing.
      const focused = typeof document !== "undefined" && a.contains(document.activeElement);
      a.remove();
      sc.nodes.delete(id);
      did.removed.push(id);
      const crate = crated.has(id) ? sc.crates[crated.get(id)] : null;
      if (focused && crate && crate.hasAttribute("href")) crate.focus();
    }
  const layerOf = (y) => (y < GEO.belt.y ? sc.refs.parcelsUp : sc.refs.parcels);
  // A parcel that changes layer is moved there before its new place is set, and the
  // browser takes its old place as its style first, so the move still slides.
  let relayered = false;
  for (const [id] of shown) {
    const a = sc.nodes.get(id);
    const layer = layerOf(want.get(id)[1]);
    if (a && a.parentNode !== layer) {
      layer.appendChild(a);
      relayered = true;
    }
  }
  if (relayered) void sc.svg.getBoundingClientRect?.();
  for (const [id, p] of shown) {
    const [x, y] = want.get(id);
    const pos = `translate(${x}px, ${y}px)`;
    let a = sc.nodes.get(id);
    if (!a) {
      a = parcelNode(p);
      a.style.transform = pos;
      paintParcel(a, p);
      layerOf(y).appendChild(a);
      sc.nodes.set(id, a);
      did.added.push(id);
      continue;
    }
    paintParcel(a, p);
    if (a.style.transform !== pos) {
      a.style.transform = pos;
      did.moved.push(id);
    }
  }

  // Robot arms: as many as fit, working first; the rest as a count.
  const fit = m.robots.slice(0, GEO.arms.length);
  const keep = new Set(fit.map((r) => r.id));
  for (const [id, g] of sc.arms)
    if (!keep.has(id)) {
      g.remove();
      sc.arms.delete(id);
    }
  fit.forEach((r, i) => {
    let g = sc.arms.get(r.id);
    if (!g) {
      g = armNode();
      sc.refs.arms.appendChild(g);
      sc.arms.set(r.id, g);
    }
    paintArm(g, r, i);
  });
  const more = m.robots.length - fit.length;
  setText(sc.refs.armMore, more > 0 ? `+${more}` : "");
  if (more > 0) {
    setAttr(sc.refs.armMore, "role", "img");
    setAttr(sc.refs.armMore, "aria-label", plural(more, "more agent"));
    sc.refs.armMore.removeAttribute("aria-hidden");
  } else {
    sc.refs.armMore.removeAttribute("role");
    sc.refs.armMore.removeAttribute("aria-label");
    setAttr(sc.refs.armMore, "aria-hidden", "true");
  }

  // Machines with real work, the line's state, the crane's load, the jam beacon.
  sc.refs.scan.classList.toggle("is-on", m.scanning);
  sc.refs.press.classList.toggle("is-on", m.pressing);
  sc.refs.crane.classList.toggle("is-holding", Boolean(sc.slots.loading[0]));
  sc.refs.beacon.classList.toggle(
    "is-on",
    (m.byStation.jam || []).some((p) => p.red),
  );
  for (const st of ["running", "paused", "budget", "idle"])
    sc.root.classList.toggle(`is-${st}`, m.line.state === st);
  if (sc.root.dataset.line !== m.line.state) sc.root.dataset.line = m.line.state;
  paintSign(sc.refs, m.name);
  paintTank(sc.refs, m.cost);

  // The lorry leaves only for a ticket seen to land between two refreshes.
  const now = new Map([...m.open, ...m.despatched].map((p) => [p.id, p.status]));
  if (sc.prev) {
    const landed = m.despatched
      .filter((p) => sc.prev.has(p.id) && sc.prev.get(p.id) !== "done")
      .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
    if (landed.length) {
      did.load = landed.map((p) => p.number);
      depart(sc, landed);
    }
  }
  sc.prev = now;
  return did;
}

/** Load the lorry with what landed and send it off (a CSS animation, started by data). */
function depart(sc, landed) {
  const { lorry, cargo, load } = sc.refs;
  while (cargo.firstChild) cargo.removeChild(cargo.firstChild);
  const nums = landed.map((p) => `#${p.number}`).join(", ");
  lorry.setAttribute("data-load", nums);
  load.textContent = `The lorry left with ${nums} at ${clockTime(Date.now())}.`;
  // Reduced motion: no drive-off, and so no animationend to empty the deck. The lorry
  // has already gone and an empty one stands at the dock; the caption says what left.
  if (sc.root.classList.contains("fx-reduce") || prefersReducedMotion()) {
    lorry.classList.remove("is-leaving");
    return;
  }
  landed.slice(0, 3).forEach((p, i) => {
    const x = 1262 + i * 30;
    cargo.append(
      s("rect", { class: "fx-box", x: x - 13, y: 466, width: 26, height: 22 }),
      s("text", { class: "fx-pk-no", x, y: 482, "text-anchor": "middle" }, String(p.number ?? "")),
    );
  });
  lorry.classList.remove("is-leaving");
  // Restart the drive-off even when it is still running from the last landing.
  void lorry.getBoundingClientRect?.();
  lorry.classList.add("is-leaving");
}

/** The live scene, kept across refreshes of the home page. */
let live = null;

/**
 * A refresh carries the scene into a new page, and taking it out of the document
 * restarts every CSS animation in it (the belt, the smoke, a working arm, a lorry on
 * its way out would all snap back). holdMotion notes where each running animation is
 * while the scene is still on screen; resumeMotion puts each one back where it would
 * be now, once the scene is back in the document. Nothing starts or stops here: the
 * model still decides what runs.
 */
function holdMotion(sc) {
  if (!sc || typeof sc.root.getAnimations !== "function") return;
  sc.held = {
    at: performance.now(),
    list: sc.root
      .getAnimations({ subtree: true })
      .map((a) => ({ el: a.effect && a.effect.target, name: a.animationName, t: a.currentTime }))
      .filter((x) => x.el && x.name && typeof x.t === "number"),
  };
}
function resumeMotion(sc) {
  const held = sc.held;
  sc.held = null;
  if (!held || typeof sc.root.getAnimations !== "function") return;
  const gap = performance.now() - held.at;
  for (const a of sc.root.getAnimations({ subtree: true })) {
    const was = held.list.find(
      (x) => x.el === (a.effect && a.effect.target) && x.name === a.animationName,
    );
    if (was) a.currentTime = was.t + gap;
  }
}

/**
 * Is the scene on screen now? (A refresh carries it; a navigation draws it afresh.)
 * When it is, where its animations are is noted, for the carry to keep.
 */
function sceneContinues() {
  const on = Boolean(live && live.root.isConnected);
  if (on) holdMotion(live);
  return on;
}

/**
 * Put the scene into its slot on a freshly rendered home page and apply the model.
 * `carry` says the home was already on screen with this scene (a background refresh):
 * the same elements move into the new page, and only what changed moves. Otherwise a
 * new scene is drawn with every parcel in place (nothing travels in on first load).
 */
function mountScene(slot, m, carry) {
  if (!carry || !live) {
    live = createScene();
    applyModel(live, m);
    slot.replaceWith(live.root);
    return live;
  }
  slot.replaceWith(live.root);
  // Re-inserted: let the browser take the parcels' old places as their style first,
  // so the new places below are a change it can transition.
  void live.root.getBoundingClientRect?.();
  resumeMotion(live);
  applyModel(live, m);
  return live;
}

/** The scene's text twin: the station list, in lifecycle order, every ticket a link. */
function stationList(m, what) {
  return el(
    "ol",
    { class: "fx-stations", "aria-label": "Stations, in lifecycle order" },
    FLOOR_ORDER.map((k) => {
      const list = m.byStation[k] || [];
      return el("li", { dataset: { station: k } }, [
        el("i", { class: `fx-sw fx-hue-${FLOOR_STATIONS[k].hue}`, "aria-hidden": "true" }),
        el("span", { class: "fx-st-name-t" }, FLOOR_STATIONS[k].name),
        el("span", { class: "fx-st-what" }, what(k)),
        el("span", { class: "fx-st-count tabnum" }, String(list.length)),
        list.length
          ? el(
              "span",
              { class: "fx-st-tickets" },
              list.map((p) =>
                el(
                  "a",
                  {
                    href: `#/ticket/${p.id}`,
                    title: p.title,
                    class: p.red ? "is-red" : p.needs ? "is-needs" : null,
                    "aria-label": floorSentence(p),
                  },
                  `#${p.number}`,
                ),
              ),
            )
          : null,
      ]);
    }),
  );
}

/** The line's state in words, for the board and the scene's caption. */
function lineWords(line) {
  if (line.state === "paused")
    return line.until ? `Paused until ${fmtTime(line.until)}: usage limit` : "Paused: usage limit";
  if (line.state === "budget")
    return line.basis === "lifetime"
      ? "Stopped: the lifetime budget is spent"
      : "Stopped: today's budget is spent";
  if (line.state === "running") return "Shift running";
  return "Idle: no agent is on a claim";
}

/** For the tests: the live scene, or null. */
function liveScene() {
  return live;
}

export {
  GEO,
  slotXY,
  createScene,
  applyModel,
  mountScene,
  sceneContinues,
  stationList,
  lineWords,
  liveScene,
};
