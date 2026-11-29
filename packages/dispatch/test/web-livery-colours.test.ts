// @vitest-environment jsdom
//
// The factory colours never reads as a status flag (src/api/web/js/livery.js).
// Referee yellow means "needs you", red means blocked or failed, the green means a
// passed check. A factory colour closer than OKLab 15 (x100, the dataviz palette
// validator's measure) to any of them, in either colours, would turn identity into
// status wherever it paints a block, a stripe, a glyph or a chart. liveryTokens leaves
// both the role tokens (brand colour and trim: header, blocks, stripe, washes) and the
// identity tokens (--livery-1, --livery-2: clock cards and the badge) on the house
// values for such a colour; the factory editor says so in one line.

import path from "node:path";
import { pathToFileURL } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

const LIVERY_JS = path.join(path.resolve(process.cwd(), "src/api/web"), "js", "livery.js");

type Tokens = Record<string, string | null>;
type Clash = { card: string; words: string; distance: number } | null;
type Kit = {
  applyFactory: (club: Record<string, unknown>) => void;
  LIVERY_CLASH: number;
  okDistance: (a: number[], b: number[]) => number;
  flagClash: (hex: string | null) => Clash;
  liveryClashes: (p: string | null, s: string | null) => Array<{ which: string; card: string }>;
  liveryClashNote: (p: string | null, s: string | null) => string;
  liveryTokens: (p: string | null, s: string | null) => Tokens;
  badgeInk: (bg: number[]) => string;
};
let kit: Kit;

const HOUSE_CLARET = "#7a1631";
const HOUSE_SKY = "#95cdeb";
const DOCS_GOLD = "#f2c14e"; // a gold: 4.6 from the yellow flag
const RED_KIT = "#d00027";
const GREEN_KIT = "#00843d";
const SAFE_BLUE = "#1d4ed8";

const ROLE_CLARET = ["--brand", "--brand-ink", "--on-brand", "--on-brand-2"];
const ROLE_SKY = [
  "--trim",
  "--on-trim",
  "--on-trim-2",
  "--trim-wash",
  "--trim-on-board",
  "--trim-block",
  "--on-trim-block",
  "--on-trim-block-2",
];

beforeAll(async () => {
  kit = (await import(`${pathToFileURL(LIVERY_JS).href}?t=${Date.now()}`)) as Kit;
});

describe("web: factory colours and the status flags", () => {
  it("measures OKLab distance as the palette validator does", () => {
    expect(kit.LIVERY_CLASH).toBe(15);
    // #f2c14e vs --yellow #ffcc1f: 4.6 (Audit A, A-01).
    expect(kit.okDistance([242, 193, 78], [255, 204, 31])).toBeCloseTo(4.6, 1);
    expect(kit.okDistance([0, 0, 0], [0, 0, 0])).toBe(0);
  });

  it("a gold second colour is the yellow flag: blocks, stripes, clock cards and the badge keep the house trim", () => {
    const c = kit.flagClash(DOCS_GOLD);
    expect(c?.card).toBe("yellow");
    expect(c?.distance).toBeLessThan(15);
    const t = kit.liveryTokens(HOUSE_CLARET, DOCS_GOLD);
    for (const k of ROLE_SKY) expect(t[k], k).toBeNull();
    // The clock card band and the badge field are not gold either: no yellow that does
    // not mean "needs you" (the identity token falls back to the house trim).
    expect(t["--livery-2"]).toBeNull();
    // The stencil number is cut in the second colour, now the house trim.
    expect(t["--card-no"]).toBe("var(--livery-2)");
    // The first colour is fine and still dresses the header, the clock cards and the badge.
    expect(t["--brand"]).toBe(HOUSE_CLARET);
    expect(t["--livery-1"]).toBe(HOUSE_CLARET);
    expect(kit.liveryClashNote(HOUSE_CLARET, DOCS_GOLD)).toBe(
      "Your second colour is close to the yellow flag (needs you), so blocks, stripes, clock cards and the badge use the house second colour.",
    );
  });

  it("a red livery is the red flag: the header, blocks, clock cards and the badge keep the house brand colour", () => {
    expect(kit.flagClash(RED_KIT)?.card).toBe("red");
    const t = kit.liveryTokens(RED_KIT, "#ffffff");
    for (const k of ROLE_CLARET) expect(t[k], k).toBeNull();
    // No red badge or red clock card: the identity tokens fall back too.
    expect(t["--livery-1"]).toBeNull();
    expect(t["--on-livery-1"]).toBeNull();
    expect(t["--card-edge"]).toBeNull();
    // White is not a card colour: it still dresses the sky role.
    expect(t["--trim"]).toBe("#ffffff");
    expect(kit.liveryClashNote(RED_KIT, "#ffffff")).toMatch(
      /^Your first colour is close to the red flag \(blocked or failed\), so the header, blocks, clock cards and the badge use the house first colour\.$/,
    );
  });

  it("a green livery is the passed-check green, as either colour", () => {
    expect(kit.flagClash(GREEN_KIT)?.card).toBe("ok");
    const asFirst = kit.liveryTokens(GREEN_KIT, null);
    expect(asFirst["--brand"]).toBeNull();
    expect(asFirst["--livery-1"]).toBeNull();
    const asSecond = kit.liveryTokens(null, GREEN_KIT);
    expect(asSecond["--trim"]).toBeNull();
    expect(asSecond["--trim-block"]).toBeNull();
    expect(asSecond["--livery-2"]).toBeNull();
    expect(kit.liveryClashes(GREEN_KIT, GREEN_KIT).map((c) => c.which)).toEqual([
      "primary",
      "secondary",
    ]);
    expect(kit.liveryClashNote(GREEN_KIT, DOCS_GOLD)).toMatch(
      /^Both colours are close to the green of a passed check and the yellow flag/,
    );
  });

  it("a safe blue is worn everywhere, and its trim block is chosen for each theme", () => {
    expect(kit.flagClash(SAFE_BLUE)).toBeNull();
    expect(kit.liveryClashNote(SAFE_BLUE, HOUSE_SKY)).toBe("");
    const t = kit.liveryTokens(SAFE_BLUE, "#ffffff");
    expect(t["--brand"]).toBe(SAFE_BLUE);
    expect(t["--livery-1"]).toBe(SAFE_BLUE);
    expect(t["--livery-2"]).toBe("#ffffff");
    // The night block is a deep step of the factory colour, not the light one flipped.
    expect(t["--trim-block"]).toMatch(/^light-dark\(#ffffff, rgb\(\d+ \d+ \d+\)\)$/);
    expect(t["--on-trim-block"]).toMatch(/^light-dark\(rgb\(14 23 38\), rgb\(255 255 255\)\)$/);
  });

  it("the house colours themselves are not flagged, and no colours mean house values", () => {
    expect(kit.flagClash(HOUSE_CLARET)).toBeNull();
    expect(kit.flagClash(HOUSE_SKY)).toBeNull();
    const t = kit.liveryTokens(null, null);
    expect(Object.values(t).every((v) => v === null)).toBe(true);
    expect(Object.keys(t)).toEqual(
      expect.arrayContaining(["--livery-1", "--livery-2", "--trim-block"]),
    );
  });

  it("a trim block's text reads at 4.5:1 in both themes, whatever the factory's second colour", () => {
    // The night block mixes the factory colour down toward the dark page; a white
    // second colour (a common colours) landed on a mid grey where white text read 4.48:1.
    const rgb = (v: string) =>
      v.startsWith("#")
        ? [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16))
        : (/rgb\((\d+) (\d+) (\d+)\)/.exec(v) ?? []).slice(1).map(Number);
    const sides = (v: string | null | undefined) => {
      const m = /^light-dark\((.+), (rgb\(.+\)|#[0-9a-f]{6})\)$/i.exec(v ?? "");
      if (!m) throw new Error(`not a light-dark pair: ${v}`);
      return [rgb(m[1]!), rgb(m[2]!)];
    };
    const lum = (c: number[]) => {
      const f = (x: number) => {
        const v = x / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
    };
    const ratio = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const worst: Array<[string, number]> = [];
    const hexes = ["#ffffff", "#f8f8f8", "#7a7a7a", "#808080", "#8a5cf5", "#2a9d8f", "#e0e0e0"];
    for (let r = 0; r < 256; r += 51)
      for (let g = 0; g < 256; g += 51)
        for (let b = 0; b < 256; b += 51)
          hexes.push(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
    for (const hex of hexes) {
      if (kit.flagClash(hex)) continue;
      const t = kit.liveryTokens(SAFE_BLUE, hex);
      const ground = sides(t["--trim-block"]);
      const ink = sides(t["--on-trim-block"]);
      const ink2 = sides(t["--on-trim-block-2"]);
      for (const i of [0, 1]) {
        const a = ratio(ink[i]!, ground[i]!);
        const b = ratio(ink2[i]!, ground[i]!);
        if (a < 4.5 || b < 4.5) worst.push([`${hex} ${i ? "dark" : "light"}`, Math.min(a, b)]);
      }
    }
    expect(worst).toEqual([]);
    // A safe colour that already reads keeps its own hex on the day theme.
    expect(kit.liveryTokens(SAFE_BLUE, "#ffffff")["--trim-block"]).toMatch(
      /^light-dark\(#ffffff, /,
    );
  });

  it("the browser's bar follows the header: a first colour that gives way there gives way here", () => {
    document.head.innerHTML = '<meta name="theme-color" content="#7a1631" />';
    const meta = document.querySelector('meta[name="theme-color"]')!;
    kit.applyFactory({ kit_primary: SAFE_BLUE, kit_secondary: null });
    expect(meta.getAttribute("content")).toBe(SAFE_BLUE);
    kit.applyFactory({ kit_primary: RED_KIT, kit_secondary: "#ffffff" });
    expect(meta.getAttribute("content")).toBe(HOUSE_CLARET);
    kit.applyFactory({ kit_primary: null, kit_secondary: null });
    expect(meta.getAttribute("content")).toBe(HOUSE_CLARET);
  });

  it("the brand colour as text reads at 4.5:1 on paper, paper-2 and the trim wash, in both themes, for any first colour", () => {
    // Ticket numbers and ranks wear --brand-ink on zebra rows (--paper-2) and on the
    // selected row's --trim-wash, not only on --paper: a navy colours' night step read
    // 4.97 on paper but 4.48 on paper-2 (axe serious at 14px).
    const rgb = (v: string) => (/rgb\((\d+) (\d+) (\d+)\)/.exec(v) ?? []).slice(1).map(Number);
    const sides = (v: string | null | undefined) => {
      const m = /^light-dark\((rgb\([^)]+\)), (rgb\([^)]+\))\)$/.exec(v ?? "");
      if (!m) throw new Error(`not a light-dark pair: ${v}`);
      return [rgb(m[1]!), rgb(m[2]!)];
    };
    const lum = (c: number[]) => {
      const f = (x: number) => {
        const v = x / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
    };
    const ratio = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const mix = (a: number[], b: number[], t: number) =>
      a.map((v, i) => Math.round(v + (b[i]! - v) * t));
    const hx = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const PAPER = [hx("#ffffff"), hx("#1f2430")];
    const PAPER_2 = [hx("#f6f8f3"), hx("#262c39")];
    const firsts = ["#1f4e79", "#1d4ed8", "#7a1631", "#000000", "#2a9d8f", "#8a5cf5", "#be185d"];
    for (let r = 0; r < 256; r += 51)
      for (let g = 0; g < 256; g += 51)
        for (let b = 0; b < 256; b += 51)
          firsts.push(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
    const short: string[] = [];
    for (const second of [null, "#ffffff", "#95cdeb", "#0ea5e9", "#1d4ed8"]) {
      const S = second ? hx(second) : null;
      const wash = [
        S ? mix(hx("#ffffff"), S, 0.2) : hx("#ddeff9"),
        S ? mix(hx("#1f2430"), S, 0.1) : hx("#1e3442"),
      ];
      for (const first of firsts) {
        if (kit.flagClash(first)) continue;
        const ink = sides(kit.liveryTokens(first, second)["--brand-ink"]);
        for (const i of [0, 1])
          for (const [name, ground] of [
            ["paper", PAPER[i]!],
            ["paper-2", PAPER_2[i]!],
            ["trim wash", wash[i]!],
          ] as const) {
            const c = ratio(ink[i]!, ground);
            if (c < 4.5)
              short.push(`${first}/${second} ${i ? "dark" : "light"} ${name} ${c.toFixed(2)}`);
          }
      }
    }
    expect(short).toEqual([]);
  });

  it("a second colour is text on the scoreboard only where it reads on every board ground", () => {
    // #3b82f6 reads 4.6:1 on --board but 4.4:1 on --board-2: the board's quiet ink instead.
    expect(kit.liveryTokens(SAFE_BLUE, "#3b82f6")["--trim-on-board"]).toBe("var(--board-ink-2)");
    expect(kit.liveryTokens(SAFE_BLUE, "#95cdeb")["--trim-on-board"]).toBe("var(--trim)");
  });
});

describe("web: livery text colours (P1 review follow-ups)", () => {
  const hx = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c: number[]) => {
    const f = (x: number) => {
      const v = x / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
  };
  const ratio = (a: number[], b: number[]) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x! + 0.05) / (y! + 0.05);
  };
  const parse = (v: string) => {
    if (v === "#ffffff") return [255, 255, 255];
    if (v === "var(--counter-ink)") return [14, 23, 38];
    const m = /^rgb\((\d+) (\d+) (\d+)\)$/.exec(v);
    if (!m) throw new Error(`not a colour: ${v}`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  };

  it("badge letters read at 4.5:1 on mid-tone first colours (white gave 4.26 to 4.30)", () => {
    for (const first of [
      "#7a7a7a",
      "#8a5cf5",
      "#6666ff",
      "#d9480f",
      "#2f7fbf",
      "#1d4ed8",
      "#f4f4f4",
    ]) {
      const on = kit.badgeInk(hx(first));
      expect(ratio(parse(on), hx(first)), `${first}: ${on}`).toBeGreaterThanOrEqual(4.5);
      // The badge wears it wherever the colour is worn (a colour near a flag is not).
      if (!kit.flagClash(first)) expect(kit.liveryTokens(first, null)["--on-livery-1"]).toBe(on);
    }
  });

  it("a stepped brand ink near a status colour falls back to the house ink (#009900)", () => {
    const t = kit.liveryTokens("#009900", null);
    expect(kit.flagClash("#009900")).toBeNull();
    const m = /^light-dark\((rgb\([^)]+\)), (rgb\([^)]+\))\)$/.exec(t["--brand-ink"] ?? "")!;
    expect(m).not.toBeNull();
    const day = parse(m[1]!);
    const night = parse(m[2]!);
    // Each side is the house ink (the house's own pair, never flagged) or clear of every card.
    const house = [
      [122, 22, 49],
      [232, 180, 196],
    ];
    for (const c of [day, night].filter((x) => !house.some((h) => h.join() === x.join())))
      for (const card of [
        [31, 107, 58],
        [127, 212, 154],
        [200, 16, 46],
        [255, 123, 123],
        [255, 204, 31],
      ])
        expect(kit.okDistance(c, card)).toBeGreaterThanOrEqual(15);
    expect(day).toEqual([122, 22, 49]);
  });
});
