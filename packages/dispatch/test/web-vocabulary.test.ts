// One vocabulary: the dashboard and the docs speak factory, not football.
//
// Backlog 71 retired the football words (Squad, club, crest, kit, shirt, Cup runs,
// Injury list, League table, Wage bill, Full time, Fixtures, on the bench, the pitch,
// referee's cards, the physio, the formation, Match Day, the programme...). This test
// scans everything a person reads in the web folder (every JS string literal, the
// HTML's text and attributes, CSS `content:`) and the docs, and fails on a retired
// word. The allowlist is short and explicit: the contract names the API, the CLI and
// the event log keep (/api/club, /api/squad, club.updated, kit_primary, shirt_number,
// get_squad, the `club` command and its --kit-* flags, the old #/squad link that
// lands on Crew), the palette's hidden keywords (matched, never shown), and ordinary
// English ("fixture" as a test fixture, "bench-cli" the benchmark script). "gaffer"
// stays: it is the product's name, and a gaffer is a foreman. CHANGELOG.md is history
// and names the old words on purpose, so it is not scanned.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(process.cwd(), "..", "..");
const WEB = path.resolve(process.cwd(), "src/api/web");

/** The retired words, case-insensitive, whole words. */
const RETIRED = new RegExp(
  "\\b(" +
    [
      "squads?",
      "clubs?",
      "crests?",
      "kits?",
      "shirts?",
      "cup runs?",
      "injur(?:y|ies)",
      "league",
      "wages?",
      "top earners?",
      "seasons?",
      "full[- ]time",
      "bench",
      "kick(?:ed)?[- ]?off",
      "pitch(?:es)?",
      "referee(?:'s)?",
      "(?:yellow|red) cards?",
      "fourth official",
      "physio(?:'s)?",
      "formations?",
      "tactics?",
      "team instructions",
      "match ?days?",
      "match reports?",
      "match footage",
      "programmes?",
      "dugouts?",
      "stadium",
      "whistles?",
      "chalk",
      "claret",
      "team ?sheets?",
      "scorelines?",
      "campaigns?",
      "the playbook",
      "boot room",
      "scouting",
      "honours board",
      "floodlit",
      "free agents",
      "as a free agent",
      "form guide",
      "form chips?",
      "treatment table",
      "penalty shootout",
      "the draw",
    ].join("|") +
    ")\\b",
  "gi",
);

/** Contract names and ordinary English, removed before the scan. */
const ALLOWED: RegExp[] = [
  /\/api\/(club|squad)\b[\w/:${}.()-]*/g, // the REST routes (the path only, no words after it)
  /\bapi\/(club|squad)\b/g,
  /#\/squad\b/g, // the old link that lands on Crew
  /\bclub\.updated\b/g, // the event type
  /\bkit_(primary|secondary)\b/g, // JSON fields
  /\bshirt_number\b/g,
  /\bget_squad\b/g, // the MCP tool
  /--kit-(primary|secondary)\b/g, // CLI flags
  /\b(ClubView|SquadAgentView)\b/g, // OpenAPI schema names
  /`club( show| set)?`/g, // the CLI command
  /\bthe name `(club|squad)`/g,
  /\bbench-cli\b/g, // the CLI start-up benchmark
  /\b(gate-replay|replay|golden|eval|test) fixtures?\b/gi, // test fixtures
];

/** Exact strings in the web code that are contracts or hidden keywords. */
const ALLOWED_STRINGS = new Set([
  "squad", // a path segment of /api/squad (access.js, scopeGate) and the #/squad alias
  "club", // a path segment of /api/club
  "squad club kit shirt", // the palette's hidden keywords for Crew
  "kit floodlit", // the palette's hidden keywords for the theme switch
  "fx-fixtures", // the factory scene's machine fixtures (ordinary English)
]);

/**
 * Fixtures is retired as the name of the ready queue (the Order book), but "fixture"
 * stays ordinary English for a test fixture, so only the football uses are matched.
 */
const FIXTURES = /\bFixtures\b|\b(?:the|joins the) fixtures\b|\bnext fixture\b|\bfixture list\b/g;

function hits(text: string): string[] {
  let t = text;
  for (const re of ALLOWED) t = t.replace(re, " ");
  return [...t.matchAll(RETIRED), ...t.matchAll(FIXTURES)]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((m) => m[0]);
}

/** Every string literal in a JS source (quotes and template text), with its line. */
function jsStrings(src: string): Array<{ line: number; text: string }> {
  const out: Array<{ line: number; text: string }> = [];
  let i = 0;
  let line = 1;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "\n") {
      line++;
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      for (let k = i; k < e; k++) if (src[k] === "\n") line++;
      i = e + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const start = line;
      let j = i + 1;
      let s = "";
      while (j < n && src[j] !== c) {
        if (src[j] === "\\") {
          s += src[j + 1];
          j += 2;
          continue;
        }
        if (src[j] === "\n") line++;
        s += src[j];
        j++;
      }
      i = j + 1;
      out.push({ line: start, text: s });
      continue;
    }
    i++;
  }
  return out;
}

function walk(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, ext));
    else if (ext.test(e.name)) out.push(p);
  }
  return out;
}

/** Every user-visible football word in the web folder, as "file:line: word in «text»". */
function webFindings(): string[] {
  const found: string[] = [];
  for (const f of walk(WEB, /\.js$/)) {
    for (const { line, text } of jsStrings(readFileSync(f, "utf8"))) {
      if (ALLOWED_STRINGS.has(text)) continue;
      for (const w of hits(text))
        found.push(`${path.relative(WEB, f)}:${line}: ${w} in «${text.slice(0, 80)}»`);
    }
  }
  for (const f of walk(WEB, /\.html$/)) {
    // Text and attribute values; comments are not shown.
    const html = readFileSync(f, "utf8").replace(/<!--[\s\S]*?-->/g, "");
    const shown = html
      .replace(/<(script|style)[\s\S]*?<\/\1>/g, " ")
      .replace(/<[^>]*?\b(?:title|alt|aria-label|content|placeholder)="([^"]*)"[^>]*>/g, " $1 ")
      .replace(/<[^>]+>/g, " ");
    for (const w of hits(shown)) found.push(`${path.relative(WEB, f)}: ${w}`);
  }
  for (const f of walk(WEB, /\.css$/)) {
    const css = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/content:\s*"([^"]*)"/g))
      for (const w of hits(m[1]!)) found.push(`${path.relative(WEB, f)}: ${w} in content`);
  }
  return found;
}

/** The docs a person reads: the root pages, docs/*.md and the package READMEs. */
const DOCS = [
  "README.md",
  "quickstart.md",
  "ARCHITECTURE.md",
  "SECURITY.md",
  "runner/RUNBOOK.md",
  ...readdirSync(path.join(ROOT, "docs"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => `docs/${f}`),
  ...["dispatch", "crew", "memory"].map((p) => `packages/${p}/README.md`),
];

function docFindings(docs = DOCS, read = (f: string) => readFileSync(path.join(ROOT, f), "utf8")) {
  const found: string[] = [];
  for (const f of docs) {
    read(f)
      .split("\n")
      .forEach((l, i) => {
        for (const w of hits(l)) found.push(`${f}:${i + 1}: ${w}`);
      });
  }
  return found;
}

describe("web: one vocabulary, factory not football", () => {
  it("no string a person can read in the dashboard uses a retired football word", () => {
    expect(webFindings()).toEqual([]);
  });

  it("no doc uses a retired football word (CHANGELOG.md, the history, excepted)", () => {
    expect(docFindings()).toEqual([]);
  });

  it("the scan catches a new one: a heading that says Squad, a toast that says pitch", () => {
    // The negative control the brief asks for, kept as a test: the same scanners on
    // planted text go red, and the allowlist lets only the contract names through.
    expect(hits('viewHead("Squad", "Name your club")')).toEqual(["Squad", "club"]);
    expect(hits("Two tickets on the pitch.")).toEqual(["pitch"]);
    expect(hits("The Wage bill and the League table")).toEqual(["Wage", "League"]);
    expect(docFindings(["planted.md"], () => "## The Squad\n\nGET `/api/squad` reads it.")).toEqual(
      ["planted.md:1: Squad"],
    );
    expect(hits("GET /api/club, PATCH /api/squad/agents/:id, club.updated, kit_primary")).toEqual(
      [],
    );
    expect(hits("the gate-replay fixtures; format, information, platform, toolkit")).toEqual([]);
    expect(hits("It joins the fixtures. Fixtures: 3 ready.")).toEqual([
      "joins the fixtures",
      "Fixtures",
    ]);
    expect(hits("The next free agent claims it; it honours the setting.")).toEqual([]);
    // The route is allowed, the words after it are still read.
    expect(hits("GET /api/club returns the club name")).toEqual(["club"]);
    expect(jsStrings('el("h2", {}, "Squad")').map((s) => s.text)).toContain("Squad");
  });
});
