// The factory and the crew: Name your factory (the badge) and #/crew.
// Moved verbatim from app.js (the entry); the module map is in app.js.

import { agentWho } from "../access.js";
import { api } from "../api.js";
import { paintBrand } from "../chrome.js";
import { ROLE_LABELS, applyCrew, canEditCrew, ensureCrew, learnDisplay, crew } from "../roster.js";
import { emptyState, viewHead } from "../components.js";
import { app, el, field } from "../dom.js";
import { fmtRelative, fmtTime, plural } from "../format.js";
import { clockCard, badge, badgeMark } from "../icons.js";
import {
  RGB_HOUSE_BRAND,
  RGB_HOUSE_TRIM,
  applyFactory,
  badgeLetters,
  factoryName,
  liveryClashNote,
  liveryTokens,
  readHouseLivery,
  rgbHex,
  setLiveryTokens,
} from "../livery.js";
import { refreshCurrentView } from "../live.js";
import { routeSignal } from "../router.js";
import { closeSheet, openSheet } from "../sheet.js";
import { appState } from "../state.js";
import { toast } from "../toast.js";
import { refPage } from "./reference.js";
import { hashText } from "./work.js";

// ===========================================================================
//  The factory and the crew: "Name your factory" (the badge) and #/crew
// ===========================================================================

/** The badge letters the server would derive: initials of up to 4 words, or 3 letters. */
function deriveShortName(name) {
  const words = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "GAF";
  if (words.length === 1) return [...words[0]].slice(0, 3).join("").toUpperCase();
  return words
    .slice(0, 4)
    .map((w) => [...w][0])
    .join("")
    .toUpperCase();
}
/** The house colours' two colours as #rrggbb (the colour pickers' starting point). */
function houseColours() {
  const read = (token, fallback) => {
    const v = readHouseLivery()[token];
    if (!v || typeof window.getComputedStyle !== "function") return rgbHex(fallback);
    const probe = el("span", { hidden: "" });
    probe.style.color = v;
    document.body.appendChild(probe);
    const m = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(window.getComputedStyle(probe).color || "");
    probe.remove();
    return m ? rgbHex([+m[1], +m[2], +m[3]]) : rgbHex(fallback);
  };
  return { primary: read("--brand", RGB_HOUSE_BRAND), secondary: read("--trim", RGB_HOUSE_TRIM) };
}
/** Redraw the view on screen after a name or the factory changed (its signature may not have). */
function redrawForCrew() {
  const cur = app.firstElementChild;
  if (cur && cur.dataset) delete cur.dataset.sig;
  refreshCurrentView();
}

/**
 * "Name your factory": the factory's name, the badge's short name (1–4 characters) and
 * the two colours, with a live preview of the header badge and a clock card. Save
 * PATCHes /api/club; a refusal (422) is shown under the form, never toasted. Only
 * a full token opens it (the badge is a plain badge for a read token).
 */
function openFactorySheet() {
  if (!canEditCrew()) return;
  const view = crew.club || {};
  const house = houseColours();
  const dirty = { primary: false, secondary: false, cleared: false };
  const hintId = `factory-hint-${++appState.fieldSeq}`;
  const nameIn = el("input", {
    type: "text",
    name: "factory_name",
    class: "factory-name-in",
    maxlength: "60",
    value: view.name || "",
    placeholder: "Gaffer",
    autocomplete: "off",
  });
  const shortIn = el("input", {
    type: "text",
    name: "short_name",
    class: "factory-short-in",
    maxlength: "4",
    value: view.short_name || "",
    placeholder: deriveShortName(view.name || "Gaffer"),
    autocomplete: "off",
    "aria-describedby": hintId,
  });
  const primIn = el("input", {
    type: "color",
    name: "kit_primary",
    class: "factory-colour-in",
    value: view.kit_primary || house.primary,
  });
  const secIn = el("input", {
    type: "color",
    name: "kit_secondary",
    class: "factory-colour-in",
    value: view.kit_secondary || house.secondary,
  });
  const err = el("p", { class: "form-error factory-err", role: "alert", hidden: "" });
  const note = el("p", { class: "factory-note", "aria-live": "polite" });
  // A colour too close to a status flag keeps to clock cards and the badge: say so.
  const clash = el("p", { class: "factory-note factory-clash", "aria-live": "polite" });
  const prevName = el("span", { class: "cp-name" });
  const prevBadge = el("span", { class: "cp-badge" });
  const prevCard = el("span", { class: "cp-card" });
  const preview = el("div", { class: "factory-preview", "aria-hidden": "true" }, [
    el("div", { class: "cp-bar" }, [prevBadge, prevName]),
    el("div", { class: "cp-deck" }, [prevCard, el("span", { class: "cp-cap" }, "Delivery 1")]),
  ]);
  const picked = () => ({
    primary: dirty.cleared ? null : dirty.primary || view.kit_primary ? primIn.value : null,
    secondary: dirty.cleared ? null : dirty.secondary || view.kit_secondary ? secIn.value : null,
  });
  const paint = () => {
    const name = nameIn.value.trim() || "Gaffer";
    const letters = shortIn.value.trim() || deriveShortName(name);
    shortIn.placeholder = deriveShortName(name);
    prevName.textContent = name;
    prevBadge.replaceChildren(badgeMark("badge-mark", 34, 40, letters));
    prevCard.replaceChildren(clockCard("Delivery 1", 56, "9"));
    const k = picked();
    const tokens = liveryTokens(k.primary, k.secondary);
    setLiveryTokens(preview, tokens);
    note.textContent = tokens["--on-brand"]
      ? "Light colours: the words on them turn dark so they stay readable."
      : "";
    clash.textContent = liveryClashNote(k.primary, k.secondary);
  };
  nameIn.addEventListener("input", paint);
  shortIn.addEventListener("input", paint);
  primIn.addEventListener("input", () => {
    dirty.primary = true;
    dirty.cleared = false;
    paint();
  });
  secIn.addEventListener("input", () => {
    dirty.secondary = true;
    dirty.cleared = false;
    paint();
  });
  const houseBtn = el(
    "button",
    {
      class: "btn factory-house",
      type: "button",
      onclick: () => {
        dirty.cleared = true;
        dirty.primary = dirty.secondary = false;
        primIn.value = house.primary;
        secIn.value = house.secondary;
        paint();
      },
    },
    "House colours",
  );
  const save = el("button", { class: "btn primary factory-save", type: "submit" }, "Save");
  const form = el(
    "form",
    {
      class: "act-sheet factory-form",
      novalidate: "",
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        const short = shortIn.value.trim();
        if (short && !/^[\p{L}\p{N}&.]{1,4}$/u.test(short)) {
          err.textContent =
            "The short name is 1 to 4 letters or digits ('&' and '.' allowed), no spaces.";
          err.hidden = false;
          shortIn.setAttribute("aria-invalid", "true");
          shortIn.focus();
          return;
        }
        shortIn.removeAttribute("aria-invalid");
        const body = { name: nameIn.value.trim() || null, short_name: short || null };
        if (dirty.cleared) {
          body.kit_primary = null;
          body.kit_secondary = null;
        } else {
          if (dirty.primary) body.kit_primary = primIn.value;
          if (dirty.secondary) body.kit_secondary = secIn.value;
        }
        save.disabled = true;
        try {
          const res = await api("PATCH", "/api/club", body);
          if (res && res.club) applyFactory(res.club);
          closeSheet();
          toast(`Saved: ${factoryName()}`, { ok: true });
          redrawForCrew();
        } catch (x) {
          if (x && x.code === "UNAUTHORIZED") return;
          if (x && (x.status === 403 || x.code === "READ_ONLY_TOKEN")) {
            crew.capability = "read";
            err.textContent = "This token can only read: naming the factory needs the full token.";
            paintBrand();
          } else err.textContent = (x && x.message) || "The factory could not be saved.";
          err.hidden = false;
        } finally {
          save.disabled = false;
        }
      },
    },
    [
      el(
        "p",
        { class: "act-intro" },
        "The factory's name and badge head every page; its colours dress the header, the badge and every agent's clock card.",
      ),
      preview,
      note,
      clash,
      el(
        "p",
        { class: "act-hint factory-hint", id: hintId },
        "The short name is 1–4 characters, shown on the badge; leave it blank to use the factory's initials.",
      ),
      el("div", { class: "form-grid cols-2" }, [
        field("Factory name", nameIn),
        field("Short name", shortIn),
        field("First colour", primIn),
        field("Second colour", secIn),
      ]),
      err,
      el("div", { class: "btn-row act-actions" }, [
        save,
        houseBtn,
        el("button", { class: "btn", type: "button", onclick: closeSheet }, "Cancel"),
      ]),
    ],
  );
  paint();
  openSheet("Name your factory", form, { focus: nameIn });
}

/** One row of the crew table; with a full token its Rename edits it in place. */
function crewRow(a, edit) {
  const tr = el("tr", { class: "cw-row", dataset: { id: a.agent_id } });
  const reg = a.registered_name || String(a.agent_id).slice(0, 8);
  let renameBtn = null;
  const view = () => {
    const w = agentWho(a.agent_id, a.registered_name);
    renameBtn = edit
      ? el(
          "button",
          {
            class: "btn small cw-rename",
            type: "button",
            "aria-label": `Rename ${w.name} (${reg})`,
            onclick: editRow,
          },
          "Rename",
        )
      : null;
    tr.classList.remove("is-editing");
    tr.replaceChildren(
      el(
        "td",
        { class: "c-card", "data-label": "No." },
        el("span", { class: "cw-card" }, [
          clockCard(w.name, 36, w.no),
          el(
            "span",
            { class: "cw-num tabnum" },
            a.shirt_number != null ? String(a.shirt_number) : "—",
          ),
        ]),
      ),
      el("th", { scope: "row", class: "c-name", "data-label": "Name" }, [
        a.display_name
          ? el("span", { class: "cw-dn" }, a.display_name)
          : el(
              "span",
              { class: "cw-dn is-default", title: "The default name, until you rename it" },
              [a.default_display_name, el("span", { class: "sr-only" }, " (default name)")],
            ),
      ]),
      el("td", { class: "c-role", "data-label": "Role" }, ROLE_LABELS[a.role] || a.role || "—"),
      el(
        "td",
        { class: "c-reg", "data-label": "Registered as" },
        el("code", { class: "mono" }, reg),
      ),
      el("td", { class: "c-status", "data-label": "Status" }, badge(a.status || "—")),
      el(
        "td",
        { class: "c-seen tabnum", "data-label": "Last seen" },
        a.last_seen_at
          ? el(
              "time",
              { datetime: a.last_seen_at, title: fmtTime(a.last_seen_at) },
              fmtRelative(a.last_seen_at),
            )
          : "never",
      ),
      edit ? el("td", { class: "c-act" }, renameBtn) : null,
    );
  };
  function editRow() {
    const w = agentWho(a.agent_id, a.registered_name);
    const errId = `cw-err-${++appState.fieldSeq}`;
    const nameIn = el("input", {
      type: "text",
      class: "cw-name-in",
      maxlength: "40",
      value: a.display_name || "",
      placeholder: a.default_display_name || "",
      "aria-label": `Name for ${reg}`,
      "aria-describedby": errId,
      autocomplete: "off",
    });
    const noIn = el("input", {
      type: "number",
      class: "cw-no-in",
      min: "1",
      max: "99",
      step: "1",
      inputmode: "numeric",
      value: a.shirt_number != null ? String(a.shirt_number) : "",
      placeholder: "—",
      "aria-label": `Clock number for ${reg} (1–99, or blank)`,
      "aria-describedby": errId,
    });
    const err = el("p", { class: "form-error cw-err", id: errId, role: "alert", hidden: "" });
    const fail = (msg, input) => {
      err.textContent = msg;
      err.hidden = false;
      for (const i of [nameIn, noIn]) i.removeAttribute("aria-invalid");
      if (input) {
        input.setAttribute("aria-invalid", "true");
        input.focus();
      }
    };
    const save = el("button", { class: "btn small primary cw-save", type: "button" }, "Save");
    const cancel = () => {
      view();
      if (renameBtn) renameBtn.focus();
    };
    const doSave = async () => {
      const name = nameIn.value.trim();
      const raw = String(noIn.value || "").trim();
      if (name.length > 40) return fail("A name is at most 40 characters.", nameIn);
      let no = null;
      if (raw !== "") {
        no = Number(raw);
        if (!Number.isInteger(no) || no < 1 || no > 99)
          return fail("A clock number is a whole number from 1 to 99, or blank.", noIn);
      }
      const body = {};
      if (name !== (a.display_name || "")) body.display_name = name || null;
      if (no !== (a.shirt_number ?? null)) body.shirt_number = no;
      if (!Object.keys(body).length) return cancel();
      save.disabled = true;
      try {
        const res = await api("PATCH", `/api/squad/agents/${encodeURIComponent(a.agent_id)}`, body);
        if (res && res.agent) {
          Object.assign(a, res.agent);
          learnDisplay(res.agent);
        }
        const now = agentWho(a.agent_id, a.registered_name);
        view();
        if (renameBtn) renameBtn.focus();
        toast(
          a.shirt_number != null
            ? `${now.name} clocks in as No. ${a.shirt_number}`
            : `Saved: ${now.name}`,
          { ok: true },
        );
      } catch (x) {
        if (x && x.code === "UNAUTHORIZED") return;
        if (x && (x.status === 409 || x.code === "DUPLICATE")) {
          const holder = x.details && x.details.agent_id;
          const hn = holder ? agentWho(holder).name : null;
          fail(hn ? `That number is taken by ${hn}.` : x.message || "That number is taken.", noIn);
        } else if (x && (x.status === 403 || x.code === "READ_ONLY_TOKEN")) {
          crew.capability = "read";
          paintBrand();
          fail("This token can only read: renaming needs the full token.");
        } else fail((x && x.message) || "The name could not be saved.", nameIn);
      } finally {
        save.disabled = false;
      }
    };
    save.addEventListener("click", doSave);
    const keys = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        doSave();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    nameIn.addEventListener("keydown", keys);
    noIn.addEventListener("keydown", keys);
    tr.classList.add("is-editing");
    tr.replaceChildren(
      el(
        "td",
        { class: "c-card", "data-label": "No." },
        el("span", { class: "cw-card" }, [clockCard(w.name, 36, w.no), noIn]),
      ),
      el("th", { scope: "row", class: "c-name", "data-label": "Name" }, [nameIn, err]),
      el("td", { class: "c-role", "data-label": "Role" }, ROLE_LABELS[a.role] || a.role || "—"),
      el(
        "td",
        { class: "c-reg", "data-label": "Registered as" },
        el("code", { class: "mono" }, reg),
      ),
      el("td", { class: "c-status", "data-label": "Status" }, badge(a.status || "—")),
      el(
        "td",
        { class: "c-seen tabnum", "data-label": "Last seen" },
        a.last_seen_at ? fmtRelative(a.last_seen_at) : "never",
      ),
      el("td", { class: "c-act" }, [
        save,
        el("button", { class: "btn small cw-cancel", type: "button", onclick: cancel }, "Cancel"),
      ]),
    );
    nameIn.focus();
  }
  view();
  return tr;
}

/**
 * #/crew: the factory's crew as a needs-you rail. Clock card number, name (the default
 * "Delivery 1" until renamed), role, the label it registered with, status and when
 * it was last seen. A full token renames in place; a read token only reads.
 */
async function renderCrew() {
  const signal = routeSignal();
  const [res] = await Promise.all([api("GET", "/api/squad", undefined, { signal }), ensureCrew()]);
  applyCrew(res);
  const agents = (res && res.agents) || [];
  const edit = canEditCrew();
  const wrap = el("div", { class: "view view-crew" });
  wrap.dataset.sig = hashText(
    JSON.stringify([
      edit,
      res && res.club,
      agents.map((a) => [a.agent_id, a.display_name, a.shirt_number, a.status, a.last_seen_at]),
    ]),
  );
  const named = agents.filter((a) => a.display_name).length;
  const numbered = agents.filter((a) => a.shirt_number != null).length;
  wrap.appendChild(
    viewHead(
      "Crew",
      agents.length
        ? `${plural(agents.length, "agent")} · ${named} named · ${numbered} with a clock number`
        : "No agents registered yet",
      edit
        ? el(
            "button",
            { class: "btn cw-factory-btn", type: "button", onclick: () => openFactorySheet() },
            [
              badgeMark("badge-mark cw-factory-badge", 20, 24, badgeLetters()),
              el("span", {}, "Name your factory"),
            ],
          )
        : null,
    ),
  );
  if (!edit)
    wrap.appendChild(
      el(
        "p",
        { class: "section-note cw-readonly" },
        "You are signed in with a read token: you can see the crew, and renaming needs the full token.",
      ),
    );
  const th = (label, cls) => el("th", { scope: "col", class: cls }, label);
  const body = agents.length
    ? el("div", { class: "cw-table-wrap" }, [
        el("table", { class: "cw-table", "aria-label": "The crew" }, [
          el("thead", {}, [
            el("tr", {}, [
              th("No.", "c-card"),
              th("Name", "c-name"),
              th("Role", "c-role"),
              th("Registered as", "c-reg"),
              th("Status", "c-status"),
              th("Last seen", "c-seen"),
              edit ? th(el("span", { class: "sr-only" }, "Rename"), "c-act") : null,
            ]),
          ]),
          el(
            "tbody",
            {},
            agents.map((a) => crewRow(a, edit)),
          ),
        ]),
      ])
    : emptyState(
        "No agents in the crew yet.",
        "An agent joins the crew when it registers with the control plane; it gets a default name like “Delivery 1”.",
      );
  wrap.appendChild(refPage("crew-sheet", null, "The crew", factoryName(), body));
  wrap.appendChild(
    el(
      "p",
      { class: "section-note cw-foot" },
      "Names and clock numbers are labels: every claim, event and gate still records the agent by its id. A clock number belongs to one agent at a time.",
    ),
  );
  return wrap;
}

export { openFactorySheet, renderCrew };
