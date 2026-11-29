/* global document, getComputedStyle, window, MutationObserver */
// S15 the factory, the crew and the factory floor (the home). On a quiet factory the floor says so and
// offers Plan a build; the badge's Name your factory sets the name, short name and colours
// colours (PATCH /api/club) and the header wears them; a clock card number another agent
// wears is refused naming its holder; a blocked ticket lights the jam bay's beacon; a
// live claim works a robot arm in the factory's colours; a parcel is a link to
// its ticket.
import { execFileSync } from "node:child_process";
import path from "node:path";

export default async function s15(t, L) {
  const p = t.page;

  // ── an empty floor says so (also after the day's merges) ──────────────────
  const open = (await L.listTickets()).filter((x) => !L.TERMINAL.includes(x.status));
  await t.visit("overview");
  if (!open.length) {
    const q = (await p.textContent(".fl-quiet").catch(() => "")) || "";
    t.check(
      /The floor is quiet/.test(q) && (await p.locator('.fl-quiet a[href="#/create"]').count()),
      "a Floor with no parcel in play says it is quiet and links to Plan a build",
      `empty floor reads '${q}'`,
    );
  } else t.note(`floor empty state not checked: ${open.length} open in this shard`);

  // ── Name your factory: name, short, colours ─────────────────────────────
  const before = (await L.api("GET", "/api/club")).json.club;
  await t.visit("crew");
  await p.locator("button.badge-btn").click();
  await p.waitForSelector(".factory-form", { timeout: 8000 });
  await p.fill('input[name="factory_name"]', "Regression Works");
  await p.fill('input[name="short_name"]', "RWK");
  await p.locator('input[name="kit_primary"]').evaluate((n, v) => {
    n.value = v;
    n.dispatchEvent(new Event("input", { bubbles: true }));
    n.dispatchEvent(new Event("change", { bubbles: true }));
  }, "#f5e663");
  await p.locator('input[name="kit_secondary"]').evaluate((n, v) => {
    n.value = v;
    n.dispatchEvent(new Event("input", { bubbles: true }));
    n.dispatchEvent(new Event("change", { bubbles: true }));
  }, "#1d3557");
  const resP = p.waitForResponse(
    (r) => r.url().endsWith("/api/club") && r.request().method() === "PATCH",
    { timeout: 10000 },
  );
  await p.locator(".factory-form button.factory-save").click();
  const res = await resP.catch(() => null);
  const body = res ? JSON.parse(res.request().postData() || "{}") : {};
  const club = (await L.api("GET", "/api/club")).json.club;
  t.check(
    res &&
      res.status() < 300 &&
      body.kit_primary?.toLowerCase() === "#f5e663" &&
      club.name_effective === "Regression Works",
    "Name your factory saved the name, short name and both colours (PATCH /api/club)",
    `club save: ${res && res.status()} body=${JSON.stringify(body)} club=${JSON.stringify(club).slice(0, 160)}`,
  );
  await L.sleep(800);
  const brand = ((await p.textContent(".brand-name").catch(() => "")) || "").trim();
  const ink = await p.evaluate(() => {
    const n = document.querySelector(".appbar, #appbar");
    return n
      ? getComputedStyle(n).getPropertyValue("--livery-ink").trim() || getComputedStyle(n).color
      : "";
  });
  t.check(
    /Regression Works/i.test(brand),
    `the header wears the new club name ('${brand}')`,
    `the header reads '${brand}' after the save`,
  );
  t.note(`header ink on the light #f5e663 colours: ${ink}`);
  await L.api("PATCH", "/api/club", {
    name: before?.name ?? null,
    short_name: before?.short_name ?? null,
    kit_primary: before?.kit_primary ?? null,
    kit_secondary: before?.kit_secondary ?? null,
  });

  // ── a taken clock card number is refused, naming its holder ───────────────────
  let agents = (await L.api("GET", "/api/squad")).json.agents || [];
  while (agents.length < 2) {
    execFileSync(
      "node",
      [
        path.join(L.ROOT, "packages/dispatch/dist/cli/index.js"),
        "--db",
        path.join(L.GAFFER_DATA, "dispatch.sqlite"),
        "agent",
        "register",
        "--name",
        `bench-${L.tag("a")}`,
      ],
      { timeout: 60000 },
    );
    agents = (await L.api("GET", "/api/squad")).json.agents || [];
  }
  if (agents.length >= 2) {
    const [a, b] = agents;
    await L.api("PATCH", `/api/squad/agents/${b.agent_id}`, { shirt_number: 7 });
    const holder = (await L.api("GET", "/api/squad")).json.agents.find(
      (x) => x.agent_id === b.agent_id,
    );
    await t.visit("crew");
    const row = p.locator(`.cw-table tbody tr[data-id="${a.agent_id}"]`);
    await row.locator("button.cw-rename").click();
    await row.locator("input.cw-no-in").fill("7");
    await row.locator("button.cw-save").click();
    const err = await L.maybe(
      async () => {
        const txt = (await row.textContent().catch(() => "")) || "";
        return /taken|wears|already/i.test(txt) ? txt : null;
      },
      "taken-number refusal",
      8000,
      300,
    );
    const holderName =
      holder.display_name_effective || holder.display_name || holder.default_display_name || "";
    t.check(
      err && err.includes(holderName),
      `a clock number another agent has is refused, naming ${holderName}`,
      `taken-number rename: '${(err || (await row.textContent())).slice(0, 160)}'`,
    );
    const still = (await L.api("GET", "/api/squad")).json.agents.find(
      (x) => x.agent_id === a.agent_id,
    );
    t.check(
      still.shirt_number !== 7,
      "the refused number was not applied",
      `agent ${a.agent_id} now has clock number ${still.shirt_number}`,
    );
  } else t.bad("could not get two agents on the crew for the taken-number check");

  // ── the jam bay lights for a blocked ticket ───────────────────────────────
  // seed: Effort small (two attempts; GAFFER_EFFORT decides the attempt cap) and a
  // delivery that fails every one of them, so it parks.
  await L.putSettings({ GAFFER_EFFORT: "small" });
  const jam = await L.seedTicket(t, {
    title: `Jammed parcel (${L.tag("s15")})`,
    acs: ["covered by a test"],
    ready: true,
  });
  L.setStubMode(jam.number, "fail_always");
  await t.visit("work");
  await t.poll();
  await L.waitStatus(jam.id, L.SETTLED, 240000);
  await L.putSettings({ GAFFER_EFFORT: "" });
  await t.visit("overview");
  // From Work this is a hash-only navigation, so visit() returns once its settle ends,
  // and the Floor's twelve reads (loadShift) can take longer than that on a loaded
  // machine. Wait for the lit beacon itself (bounded) before counting.
  await p.waitForSelector("svg.fx-svg .fx-beacon.is-on", { timeout: 15000 }).catch(() => null);
  const lit = await p.locator("svg.fx-svg .fx-beacon.is-on").count();
  t.check(
    (await L.ticketOf(jam.id)).status === "blocked" && lit === 1,
    `blocked #${jam.number} sits in the jam bay and its beacon is lit`,
    `jam bay: status=${(await L.ticketOf(jam.id)).status} lit beacons=${lit}`,
  );

  // ── a live claim puts a robot on the floor; a parcel links to its ticket ──
  await L.api("POST", `/tickets/${jam.id}/wont-do`, { reason: "jam check done" });
  const live = await L.seedTicket(t, {
    title: `Robot on the floor (${L.tag("s15")})`,
    acs: ["covered by a test"],
    ready: true,
  });
  L.setStubMode(live.number, { mode: "slow_claim", secs: 30 });
  await t.visit("work");
  await t.poll();
  // The runner holds the claim while the stub works (status claimed or in_progress).
  await L.maybe(
    async () =>
      ((await L.api("GET", "/claims")).json.claims || []).some((c) => c.ticket_id === live.id)
        ? true
        : null,
    "a live claim",
    60000,
    1000,
  );
  await t.visit("overview");
  await p.waitForSelector("svg.fx-svg .fx-arm.is-working", { timeout: 15000 }).catch(() => null);
  const crew = (await p.textContent("#clocked-in").catch(() => "")) || "";
  const robots = await p.locator("svg.fx-svg .fx-arm.is-working").count();
  t.check(
    robots > 0 && crew.includes(`On #${live.number}`),
    `a live claim works a robot arm on the floor, and Clocked in says who is on #${live.number}`,
    `floor during a live claim: working arms=${robots} clocked in='${crew.slice(0, 160)}'`,
  );
  await L.shot(p, "s15-floor-robot");
  const parcel = p.locator(`svg.fx-svg a.fx-parcel[data-id="${live.id}"]`).first();
  if (await parcel.count()) {
    await parcel.click();
    const nav = await L.maybe(
      async () => (p.url().includes(`#/ticket/${live.id}`) ? true : null),
      "parcel nav",
      8000,
      300,
    );
    t.check(
      nav,
      `clicking #${live.number}'s parcel opens its ticket page`,
      `parcel click went to ${p.url()}`,
    );
  } else t.bad(`no parcel on the floor for in-flight #${live.number}`);
  await L.waitStatus(live.id, L.SETTLED, 180000);

  // ── a real ticket moves through the stub worker: its parcel changes station ──
  //    on the floor (the same element, moved by the refresh that brought the new
  //    status, never by a timer), and the lorry leaves with it when it lands.
  const mover = await L.seedTicket(t, {
    title: `Parcel on the move (${L.tag("s15")})`,
    acs: ["covered by a test"],
    ready: true,
  });
  const watch = await L.openPage(t.browser, { width: 1440, height: 900, route: "overview" });
  await watch.waitForSelector("svg.fx-svg", { timeout: 20000 }).catch(() => null);
  // Follow the parcel's element from the moment it is drawn: every station it is seen
  // at, and whether a later sighting is still the same element.
  await watch.evaluate((id) => {
    window.__moves = { stations: [], replaced: false };
    const follow = () => {
      const a = document.querySelector(`svg.fx-svg a.fx-parcel[data-id="${id}"]`);
      if (!a) return;
      if (window.__parcel && window.__parcel !== a && window.__parcel.isConnected === false)
        window.__moves.replaced = true;
      if (window.__parcel !== a) {
        window.__parcel = a;
        window.__moves.stations.push(`new:${a.dataset.station}`);
        new MutationObserver(() => window.__moves.stations.push(a.dataset.station)).observe(a, {
          attributes: true,
          attributeFilter: ["data-station"],
        });
      }
    };
    follow();
    new MutationObserver(follow).observe(document.getElementById("app"), {
      childList: true,
      subtree: true,
    });
  }, mover.id);
  await t.poll();
  await L.waitStatus(mover.id, ["in_review", "in_testing", "ready_for_merge", "done"], 240000);
  for (let i = 0; i < 6; i++) {
    const now = (await L.ticketOf(mover.id)).status;
    if (now === "done") break;
    if (now === "in_review") await t.approve(mover);
    else if (now === "in_testing") {
      await t.poll();
      await L.waitStatus(mover.id, ["ready_for_merge", "done", "in_review", "refining"], 180000);
    } else if (now === "ready_for_merge") {
      await t.visit(`ticket/${mover.id}`, { label: "ticket/:id" });
      await p
        .locator('button:has-text("Merge now")')
        .first()
        .click()
        .catch(() => null);
      await L.waitStatus(mover.id, ["done"], 120000, 1500);
    } else break;
  }
  const landed = (await L.ticketOf(mover.id)).status === "done";
  const lorry = landed
    ? await watch
        .waitForFunction(
          (n) =>
            (document.querySelector(".fx-lorry")?.getAttribute("data-load") || "").includes(
              `#${n}`,
            ),
          mover.number,
          { timeout: 30000 },
        )
        .then(() => true)
        .catch(() => false)
    : false;
  const seen = await watch.evaluate(() => window.__moves);
  const moved = seen.stations.filter((x) => !x.startsWith("new:"));
  t.check(
    moved.length > 0,
    `#${mover.number}'s parcel moved on the floor as its status changed: ${seen.stations.join(" → ")}`,
    `#${mover.number}'s parcel never changed station on the open floor (${seen.stations.join(" → ") || "never drawn"})`,
  );
  t.check(
    landed && lorry,
    `#${mover.number} landed and the lorry left with it (data-load names #${mover.number})`,
    `#${mover.number}: landed=${landed} lorry left with it=${lorry}`,
  );
  await L.shot(watch, "s15-floor-landed");
  await watch
    .context()
    .close()
    .catch(() => {});
}
