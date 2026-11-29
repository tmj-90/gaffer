import type { ZodType } from "zod";

import { VERSION } from "../../version.js";
import * as S from "../schemas.js";
import * as R from "./responses.js";
import { type JsonSchema, zodToJsonSchema, zodToJsonSchemaWithRefs } from "./zodJsonSchema.js";

/**
 * The REST surface as data: one {@link EndpointSpec} per method + path the
 * hand-rolled router in `server.ts` / `routes/*.ts` serves. {@link buildOpenApiDocument}
 * turns it into an OpenAPI 3.1 document (served at `GET /api/openapi.json`, committed
 * as `docs/openapi.json`, checked in CI).
 *
 * Request bodies and query schemas are the SAME zod objects the routes parse with, so
 * the contract cannot drift from validation. Paths are pinned to the router by
 * `test/api-openapi.test.ts`: every literal path segment here must appear in the
 * route source, and every route sub-path constant must appear here.
 *
 * Response bodies: the main ticket, gate, decision and principal operations name a
 * response schema from `./responses.ts` (`schema`), pinned to the row types at compile
 * time and to the live routes by `test/api-openapi-responses.test.ts`. The read models
 * are composed views whose shapes live in TypeScript types; those operations name the
 * type they return in their description.
 */

/** Who may call an operation (see api/auth.ts). */
export type Capability = "public" | "read" | "full";

export interface ResponseSpec {
  status: number;
  description: string;
  /** Media type of the body; omitted = no body. */
  content?: "json" | "text" | "markdown" | "sse" | "html";
  /** A JSON body's schema: an export of `./responses.ts` (else a bare object). */
  schema?: keyof typeof R;
}

export interface EndpointSpec {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Router path with `:param` placeholders. */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  capability: Capability;
  /** Request body: the exported schema name in `api/schemas.ts` (kept as a component). */
  body?: keyof typeof S;
  /** Query parameters: an exported schema name (object) or ad-hoc parameters. */
  query?:
    | keyof typeof S
    | Record<string, { description: string; schema?: JsonSchema; required?: boolean }>;
  responses: ResponseSpec[];
  /** Operation id override (default derived from method + path). */
  operationId?: string;
}

const ok = (description: string, schema?: keyof typeof R): ResponseSpec => ({
  status: 200,
  description,
  content: "json",
  ...(schema ? { schema } : {}),
});
const created = (description: string, schema?: keyof typeof R): ResponseSpec => ({
  status: 201,
  description: `${description} The Location header names the created resource.`,
  content: "json",
  ...(schema ? { schema } : {}),
});
const accepted = (description: string): ResponseSpec => ({
  status: 202,
  description,
  content: "json",
});
const notFound: ResponseSpec = {
  status: 404,
  description: "No such resource (`NOT_FOUND`).",
  content: "json",
};
const principalAdminRequired: ResponseSpec = {
  status: 403,
  description:
    "The caller authenticated with a principal token; only the shared operator token may manage principals (`PRINCIPAL_ADMIN_REQUIRED`).",
  content: "json",
};
const forbidden: ResponseSpec = {
  status: 403,
  description: "The calling principal may not do this (`ACTOR_NOT_PERMITTED`).",
  content: "json",
};
const conflict: ResponseSpec = {
  status: 409,
  description:
    "The state machine or a claim refused the change (`ILLEGAL_TRANSITION`, `STATE_CONFLICT`, `CLAIM_REQUIRED`, …).",
  content: "json",
};
const frozen: ResponseSpec = {
  status: 409,
  description:
    "The ticket's contract is frozen (`CONTRACT_FROZEN`: it is claimed or further on), or the edit would make a ready ticket fail its ready gate (`POLICY_DENIED`).",
  content: "json",
};
const testContractFrozen: ResponseSpec = {
  status: 409,
  description:
    "The ticket is in testing or further on (`CONTRACT_FROZEN`): the tester is bound to the test contract from in_testing.",
  content: "json",
};
const invalid: ResponseSpec = {
  status: 422,
  description: "The body or query failed validation (`VALIDATION_ERROR`).",
  content: "json",
};

const tooLarge: ResponseSpec = {
  status: 413,
  description: "The request body is over the 1 MB limit (`PAYLOAD_TOO_LARGE`).",
  content: "json",
};
/** For a route that takes no body: empty or `{}`, anything else refused. */
const noBodyNote =
  " Takes no body: send none or `{}`; broken JSON or any field is a 422, and an over-limit body a 413.";

const T = {
  tickets: "Tickets",
  review: "Review & delivery",
  scopes: "Ticket scopes & repos",
  decisions: "Decisions",
  claims: "Claims",
  scope: "Factory Map (scope graph)",
  plan: "Plan sessions",
  epics: "Epics & specs",
  repos: "Repositories & agents",
  work: "Runner actions",
  config: "Configuration",
  read: "Read models",
  memory: "Memory",
  events: "Events",
  meta: "Meta",
} as const;

/** Every endpoint the router serves, in router order. */
export const ENDPOINTS: readonly EndpointSpec[] = [
  // --- Meta / public bootstrap --------------------------------------------
  {
    method: "GET",
    path: "/healthz",
    tag: T.meta,
    summary: "Liveness probe",
    description:
      "Token-free and exempt from the Host/Origin check; carries no control-plane state. `auth` says whether the server wants a bearer token, so the dashboard's login gate draws itself without first sending a data call that can only answer 401.",
    capability: "public",
    responses: [ok('`{ status: "ok", auth: boolean }`.')],
  },
  {
    method: "GET",
    path: "/api/openapi.json",
    tag: T.meta,
    summary: "This document",
    description:
      "The OpenAPI 3.1 description of the REST surface, generated from the same schemas the routes validate with.",
    capability: "read",
    responses: [ok("The OpenAPI document.")],
  },

  // --- /api identity & credentials ----------------------------------------------
  {
    method: "GET",
    path: "/api/whoami",
    tag: T.meta,
    summary: "How this request authenticated",
    description:
      "The capability tier, the actor this credential's writes are attributed to, and the principal (`null` for the shared token).",
    capability: "read",
    responses: [
      ok(
        "`{ capability, actor: { type, id }, principal: { id, name } | null, scope: { repos, tickets } | null }`.",
        "Whoami",
      ),
    ],
  },
  {
    method: "GET",
    path: "/api/principals",
    tag: T.config,
    summary: "List API principals",
    description:
      "Every named credential, newest first, revoked ones included. Never carries token material.",
    capability: "read",
    responses: [ok("`{ principals: PrincipalView[] }`.")],
  },
  {
    method: "POST",
    path: "/api/principals",
    tag: T.config,
    summary: "Mint a named API credential",
    description:
      "Creates a principal bound to an actor identity (`actor_type`, `actor_id`) and a capability (`full` or `read`), optionally scoped: `repos` (names or ids) limits it to tickets whose write repos all sit inside them, `tickets` (numbers or ids) to those tickets; an unknown repo or ticket is a 404 and nothing is created. The response carries the bearer token **once**; only its SHA-256 is stored. Shared operator token only: a principal token is refused.",
    capability: "full",
    body: "createPrincipalBody",
    responses: [
      created("`{ principal, token }` — the only time the token is shown.", "PrincipalCreated"),
      invalid,
      principalAdminRequired,
      {
        status: 409,
        description:
          "A principal with that name exists, or its `actor_id` is a registered agent's id (`DUPLICATE`, `details.reason: actor_id_is_agent`).",
        content: "json",
      },
    ],
  },
  {
    method: "GET",
    path: "/api/principals/:id",
    tag: T.config,
    summary: "Get an API principal",
    description:
      "One principal by id or name, revoked ones included — the `Location` that POST /api/principals returns. Never carries token material.",
    capability: "read",
    responses: [ok("`{ principal }`.", "PrincipalEnvelope"), notFound],
  },
  {
    method: "DELETE",
    path: "/api/principals/:id",
    tag: T.config,
    summary: "Revoke an API credential",
    description:
      "Stamps `revoked_at`; the row stays for the audit trail. `:id` accepts the id or the name. Shared operator token only: a principal token is refused.",
    capability: "full",
    responses: [
      ok("`{ principal }`.", "PrincipalEnvelope"),
      notFound,
      principalAdminRequired,
      { status: 409, description: "Already revoked (`NO_OP`).", content: "json" },
    ],
  },

  {
    method: "GET",
    path: "/api/principal-signatures",
    tag: T.config,
    summary: "Principals this factory does not honour",
    description:
      "Every active principal without a valid signature under the factory key (created before signing, restored from a backup, or written outside the factory), with why (`failure`, `detail`), what a person reviews (capability, actor, `scope` resolved to repo names and ticket numbers, `created_by`, `created_at`) and whether a matching `principal.created` event is on record (`creation_event`; a database writer can forge one, so it is a hint, not proof). `fingerprint` identifies exactly this list and each row's `review_code` that row: re-signing needs one of them. Such a principal is refused like an unknown token until a person re-signs it. Never carries token material.",
    capability: "read",
    responses: [ok("`{ unsigned: UnsignedPrincipal[], fingerprint }`.")],
  },
  {
    method: "POST",
    path: "/api/principal-signatures/resign",
    tag: T.config,
    summary: "Re-sign principals (a person's act)",
    description:
      "Signs the named principals (`names`, ids or names, with `confirm` the one row's `review_code` or the list's `fingerprint`), or (`all` with `confirm`, the `fingerprint` of the list the person reviewed from GET /api/principal-signatures) every principal of that list whose `principal.created` event is on record and matches it (one without is skipped and must be named), with a `principal.resigned` event each. Without `confirm` it is refused (422); a row or list changed since the review is refused (409) and nothing is signed. A revoked principal is refused (409). Shared operator token only: a principal token is refused. Nothing is ever signed on upgrade or on a read.",
    capability: "full",
    body: "resignPrincipalsBody",
    responses: [
      ok("`{ resigned: [{ id, name, event_id }], skipped: [{ id, name, reason }] }`."),
      invalid,
      notFound,
      principalAdminRequired,
      {
        status: 409,
        description:
          "A named principal is revoked, or the unsigned list changed since the review `confirm` names (`STATE_CONFLICT`).",
        content: "json",
      },
    ],
  },

  // --- /api configuration ----------------------------------------------------
  {
    method: "GET",
    path: "/api/settings",
    tag: T.config,
    summary: "List the fourteen settings and what they derive",
    description:
      "The fourteen settings (runner/config/settings-schema.json) as `settings: SettingView[]`: `key`, `label`, `group`, `kind`, `values`, `default`, `description`, `writable` (false for GAFFER_DATA), `value` (stored in settings.json), `effective` (what a run uses), `origin` (default | dashboard | environment), `envLocked` (the operator's real environment sets it: read-only) and `derives` (the setting's table from the schema). GAFFER_NOTIFY is secret: `value` and `effective` are masked (channel kinds and hosts only), `channels` and `configured` say what is in force. Read-only blocks from the runner's own config (the printer behind `gaffer config show`): `derived` (every derived value: `name`, `value`, `decidedBy`, `setting`, `source` setting | environment | old-key), `migration` (old settings.json keys: `key`, `setting`, `old`, `derived`, `differs`, `decision`, `inForce`), `overrides` (derived values a real environment variable sets), `cleanup` (what the removal act would drop and rewrite: each dropped key with its masked value, `loosens` with `setting` and `after` when the old value is stricter and in force now, so removing it makes the factory looser, and a `digest` of the file the plan was made from; the value of a key the runner never read is not shown) and `configError` when the runner refuses the file. Every secret in every block is masked. `isolation` is the agent isolation posture (`runner/gaffer sandbox-status`).",
    capability: "read",
    responses: [
      ok("`{ settings, derived, migration, overrides, cleanup, configError?, isolation }`."),
    ],
  },
  {
    method: "GET",
    path: "/api/settings/secret/:key",
    tag: T.config,
    summary: "Read a secret setting back (admin)",
    description:
      "The in-force value of the secret setting (GAFFER_NOTIFY), for an ADMIN principal only (the operator token, or an admin principal with full capability); 403 for a read token or a human principal.",
    capability: "full",
    responses: [ok("`{ key, value, source }`."), notFound],
  },
  {
    method: "POST",
    path: "/api/settings",
    tag: T.config,
    summary: "Write settings (the fourteen only)",
    description:
      "Merges the given settings into settings.json atomically (PUT is the same). Values are trimmed and validated exactly as the runner validates them; an empty value removes the setting (its default applies). Env-locked settings are rejected (the environment always wins). Any other key refuses the whole write with a 422: an old key names the setting that decides it now (`details.invalid[].decidedBy`), so does a derived name; GAFFER_DATA and environment-only names are refused. `notify: { desktop?, webhook?, slack? }` changes GAFFER_NOTIFY while keeping the saved URLs on the server (undefined keeps a channel, null removes it). Old keys already in settings.json are kept; only the removal act drops them.",
    capability: "full",
    body: "settingsBody",
    responses: [ok("The GET body plus `{ written, rejected, ignored, invalid }`."), invalid],
  },
  {
    method: "PUT",
    path: "/api/settings",
    tag: T.config,
    summary: "Write settings (the fourteen only)",
    description: "The same as POST /api/settings.",
    capability: "full",
    body: "settingsBody",
    responses: [ok("The GET body plus `{ written, rejected, ignored, invalid }`."), invalid],
  },
  {
    method: "POST",
    path: "/api/settings/remove-old-keys",
    tag: T.config,
    summary: "Remove the old keys from settings.json",
    description:
      "The person's removal act: rewrites settings.json atomically keeping only the fourteen settings (a stored value the runner would refuse is trimmed, clamped or cleared). `drop` and `rewrite` repeat the keys GET /api/settings `cleanup` showed and `digest` its digest; when the file changed in any way since (a value included), nothing is written and the answer is 409 (`STATE_CONFLICT`). Same authority as writing settings.",
    capability: "full",
    body: "removeOldKeysBody",
    responses: [
      ok("The GET body plus `removed` (the plan that was applied)."),
      invalid,
      {
        status: 409,
        description: "settings.json changed since the plan was shown (`STATE_CONFLICT`).",
        content: "json",
      },
    ],
  },
  {
    method: "GET",
    path: "/api/club",
    tag: T.config,
    summary: "Read the factory identity",
    description:
      'The factory\'s identity on the dashboard (`ClubView`; the route and its field keep the name `club`): `name`, `short_name`, `kit_primary`, `kit_secondary` (null when unset) plus `name_effective` ("Gaffer" when unset) and `short_name_effective`.',
    capability: "read",
    responses: [ok("`{ club: ClubView }`.")],
  },
  {
    method: "PATCH",
    path: "/api/club",
    tag: T.config,
    summary: "Update the factory identity",
    description:
      'Partial: an omitted field is unchanged, `null` or "" clears it. Name ≤ 60 chars; badge short name 1–4 letters/digits; colours `#rgb`/`#rrggbb` (stored lowercase `#rrggbb`). A change is recorded as a `club.updated` event.',
    capability: "full",
    body: "updateClubBody",
    responses: [ok("`{ club: ClubView, changed: string[] }`."), invalid],
  },
  {
    method: "GET",
    path: "/api/squad",
    tag: T.config,
    summary: "The crew: the factory and its agents with display names",
    description:
      'The factory (`club`) plus every registered agent (the crew; the route keeps the name `squad`) in registration order (`SquadAgentView`): `agent_id`, `display_name` (operator-set or null), `display_name_effective`, `default_display_name` (derived from role + index, e.g. "Delivery 1", "Reviewer"), `shirt_number`, `role`, `registered_name` and registration facts. Presentation only.',
    capability: "read",
    responses: [ok("`{ club: ClubView, agents: SquadAgentView[] }`.")],
  },
  {
    method: "PATCH",
    path: "/api/squad/agents/:id",
    tag: T.config,
    summary: "Set an agent's display name / clock number",
    description:
      'Partial: omitted ⇒ unchanged, `null` (or "" for the name) clears. Display name ≤ 40 chars (trimmed); clock number (`shirt_number`) 1–99, unique among agents. `:id` is the agent id (or its unique registered name). The agent id itself never changes. Recorded as an `agent.display_updated` event.',
    capability: "full",
    body: "updateSquadAgentBody",
    responses: [
      ok("`{ agent: SquadAgentView, changed: string[] }`."),
      notFound,
      {
        status: 409,
        description: "The clock number belongs to another agent (`DUPLICATE`).",
        content: "json",
      },
      invalid,
    ],
  },
  {
    method: "GET",
    path: "/api/idle-loops",
    tag: T.config,
    summary: "Read the crew idle-loop configuration",
    capability: "read",
    responses: [
      ok(
        "The `loops.idle_*` rows (each flagged `maintenanceLane`), the `maintenance` switch and the `selfImprove` gate from crew.yaml; a missing file is a clean not-configured shape.",
      ),
    ],
  },
  {
    method: "PUT",
    path: "/api/idle-loops",
    tag: T.config,
    summary: "Write the crew idle-loop configuration",
    description:
      "Loop rows plus the optional `maintenance` switch and `self_improve` gate (opt-in repos, risk ceiling, per-tick cap). Repo names are cross-checked against the registered repositories. The crew runner re-reads crew.yaml on its next tick.",
    capability: "full",
    body: "idleLoopsBody",
    responses: [ok("The written slice."), invalid],
  },
  {
    method: "GET",
    path: "/api/autonomy/policies",
    tag: T.config,
    summary: "List active graduated-autonomy policies",
    capability: "read",
    responses: [ok("`{ policies: AutonomyPolicy[] }`.")],
  },
  {
    method: "POST",
    path: "/api/autonomy/policy",
    tag: T.config,
    summary: "Enable or disable an autonomy policy",
    description:
      "Security-critical. Enabling (`mode` other than `off`) requires `confirm: true`, the operator's explicit acknowledgement; disabling is always permitted. Enabling any mode at `risk_level: critical` for the approve or merge gate is refused (422, reason `autonomy_ceiling`): a person always decides critical changes.",
    capability: "full",
    body: "autonomyPolicyBody",
    responses: [ok("The resulting policy."), invalid],
  },
  {
    method: "POST",
    path: "/api/autonomy/lift",
    tag: T.config,
    summary: "Give autonomy back after a step-down",
    description:
      "A person's act only: the shared operator token, or an admin principal with full capability (a read-only or non-admin principal is refused with 403; an actor that is not a person with 403 `ACTOR_NOT_PERMITTED`; MCP has no such tool). `how: reenable` needs the evidence since the step-down to clear the bar again (409 `STATE_CONFLICT` with the distance otherwise); `how: override` needs a `reason`. A merge row cannot be lifted while a lower risk's merge row in the same repository is still stepped down. Recorded as `autonomy.step_down_lifted` on the event chain.",
    capability: "full",
    body: "autonomyLiftBody",
    responses: [ok("`{ lifted: { event_id, how } }`."), invalid, forbidden, conflict, notFound],
  },
  {
    method: "GET",
    path: "/api/autonomy/signatures",
    tag: T.config,
    summary: "Autonomy policy rows this factory does not honour",
    description:
      "Every policy row that grants something (mode other than `off`) without a valid signature under the factory key (written before signing, restored from a backup, or written outside the factory), with what a person reviews (repo, risk, gate, mode, `enabled_by`, `enabled_at`) and why (`failure`, `detail`). Such a row grants nothing: every decision reads it as absent (a person decides) until a person re-signs it. `fingerprint` identifies exactly this list and each row's `review_code` that row.",
    capability: "read",
    responses: [ok("`{ unsigned: UnsignedPolicy[], fingerprint }`.")],
  },
  {
    method: "POST",
    path: "/api/autonomy/signatures/resign",
    tag: T.config,
    summary: "Re-sign autonomy policy rows (a person's act)",
    description:
      "Signs the reviewed rows: `ids` with `confirm` their own `review_code` (or the list's `fingerprint`), or `all` with `confirm` the `fingerprint` of the list from GET /api/autonomy/signatures, with an `autonomy_policy.resigned` event each. A row or list changed since the review is refused (409) and nothing is signed. A person's act only: the shared operator token, or an active, unscoped admin principal with full capability (a read-only or non-admin principal is refused with 403; an actor that is not a person with 403 `ACTOR_NOT_PERMITTED`; MCP has no such tool). Nothing is ever signed on upgrade or on a read.",
    capability: "full",
    body: "resignAutonomyPoliciesBody",
    responses: [
      ok("`{ resigned: [{ id, repo, risk_level, gate, event_id }] }`."),
      invalid,
      forbidden,
      conflict,
    ],
  },
  {
    method: "GET",
    path: "/api/autonomy/risk-signatures",
    tag: T.config,
    summary: "Open tickets whose risk this factory does not honour",
    description:
      "Every open ticket (not done, cancelled or failed) whose risk level carries no valid signature under the factory key (in flight before signing, imported, or changed outside the factory), with `sealed_at_claim` (never claimed: the host seals it at its first claim), the counts per risk (`by_risk`) and `fingerprint`, the code of exactly this list. Such a ticket is decided as the highest risk (a person decides).",
    capability: "read",
    responses: [ok("`{ unsigned: UnsignedRisk[], by_risk, fingerprint }`.")],
  },
  {
    method: "POST",
    path: "/api/autonomy/risk-signatures/resign",
    tag: T.config,
    summary: "Re-sign ticket risks (a person's act)",
    description:
      "Signs the risk of the reviewed tickets: `tickets` (ids or numbers) with `confirm` their code (or the list's `fingerprint`), or `all` with the `fingerprint` from GET /api/autonomy/risk-signatures, with a `ticket.risk_set` event each (source `resigned`). A list changed since the review is refused (409). The same person-only rule as re-signing policy rows.",
    capability: "full",
    body: "resignTicketRisksBody",
    responses: [
      ok("`{ resigned: [{ id, number, risk_level, event_id }] }`."),
      invalid,
      forbidden,
      conflict,
      notFound,
    ],
  },
  {
    method: "GET",
    path: "/api/autonomy/ladder",
    tag: T.read,
    summary: "The autonomy ladder",
    description:
      "For every repository x risk (low to critical) x gate (approve, merge): the rung (`person`, `suggested`, `automatic`), the evidence behind it (k of n human decisions since the window opened, the rate with its 95% Wilson interval, the threshold and minimum sample), the distance to the next rung in plain words, and any step-down in force (when, why, what lifts it). Critical always reads `ceiling: true`. `?repo=<id|name>` narrows to one repository. A scoped principal sees only the repositories in its repo scope. `recent_step_downs` lists the step-downs of the last 7 days.",
    capability: "read",
    query: {
      repo: { description: "One repository (id or name)." },
      recent: {
        description:
          "`1`: only `{ generated_at, recent_step_downs }`, the step-downs of the last 7 days (the Overview line's narrow read).",
      },
    },
    responses: [ok("`AutonomyLadder`."), notFound],
  },
  {
    method: "GET",
    path: "/api/autonomy/recommendations",
    tag: T.read,
    summary: "Advisory autonomy recommendations",
    capability: "read",
    responses: [ok("`{ recommendations: AutonomyRecommendation[] }`.")],
  },

  // --- /api events -------------------------------------------------------------
  {
    method: "GET",
    path: "/api/events/stream",
    tag: T.events,
    summary: "Live event stream (Server-Sent Events)",
    description:
      "Tails the append-only `work_events` log as `event: work_event` messages (metadata only, the same safe shape as `/api/activity`), `id` = event seq, a `ping` every 15 s. Resume with `?since=<seq>`. At most 16 concurrent clients; a 17th gets 503 `STREAM_BUSY`. The credential is re-checked before every write: once it is revoked the stream sends `event: auth_revoked` and closes. A stream lives at most one hour; reconnect with `?since=<last id>`. A `since` past the latest seq (a cursor kept from before a restore or an import) starts from the latest instead and says so first with `event: reset` (`id` = the latest seq, data `{ requested, latest }`). The server ends every open stream when it shuts down.",
    capability: "read",
    query: {
      since: {
        description:
          "Replay events with seq greater than this before tailing. A whole number; anything else is a 422.",
        schema: { type: "integer", minimum: 0 },
      },
    },
    responses: [
      { status: 200, description: "`text/event-stream`.", content: "sse" },
      invalid,
      { status: 503, description: "Too many stream clients (`STREAM_BUSY`).", content: "json" },
    ],
  },

  // --- /api memory ------------------------------------------------------------
  {
    method: "GET",
    path: "/api/memory/digest/:repo",
    tag: T.memory,
    summary: "Repo digest from the memory store",
    description:
      "Read server-side through the configured memory CLI. Degrades to `{ available: false, reason }` with 200 when the memory product is unavailable.",
    capability: "read",
    responses: [ok("The digest, or `{ available: false }`."), invalid],
  },
  {
    method: "GET",
    path: "/api/memory/features/:repo",
    tag: T.memory,
    summary: "Shipped-features inventory from the memory store",
    capability: "read",
    query: {
      status: { description: "Filter by feature status." },
      node: { description: "Filter by scope node." },
    },
    responses: [ok("The features, or `{ available: false }`."), invalid],
  },
  {
    method: "GET",
    path: "/api/memory/lore",
    tag: T.memory,
    summary: "Lore list from the memory store (filter by repo / status / kind, paged)",
    description:
      "Read server-side through `memory list --json`. With no query the 50 freshest records across every lifecycle state; `status=draft` is the ratification queue. `status` and `kind` take comma-separated lists. Answers `{ available, lore, total, limit, offset }`, or `{ available: false, reason }` with 200 when the memory product is unavailable.",
    capability: "read",
    query: "memoryLoreQuery",
    responses: [ok("One page of lore records, or `{ available: false }`."), invalid],
  },
  {
    method: "GET",
    path: "/api/memory/lore/:id/history",
    tag: T.memory,
    summary: "A lore record's version history",
    description:
      "Read server-side through `memory history <id> --json`: the current head and every earlier version (each update snapshots the previous row), newest first. Answers `{ available, id, current, versions }`, or `{ available: false, reason }` with 200 when the record is unknown or the memory product is unavailable.",
    capability: "read",
    responses: [ok("The history, or `{ available: false }`."), invalid],
  },
  {
    method: "POST",
    path: "/api/memory/lore/:id/approve",
    tag: T.memory,
    summary: "Approve a draft lore record",
    description:
      "Ratifies a draft through `memory approve <id>` (the memory CLI is the write boundary; dispatch never opens the memory DB). The record becomes `active` and is served to delivery agents from the next tick.",
    capability: "full",
    responses: [
      ok('`{ id, status: "active" }`.'),
      invalid,
      { status: 409, description: "Unknown id or not a draft (`CONFLICT`).", content: "json" },
      { status: 503, description: "Memory unreachable (`MEMORY_UNAVAILABLE`).", content: "json" },
    ],
  },
  {
    method: "POST",
    path: "/api/memory/lore/:id/reject",
    tag: T.memory,
    summary: "Reject a draft lore record",
    description:
      "Drops a draft through `memory reject <id> [--reason]`; the optional reason is kept so the suggesting agent can see why.",
    capability: "full",
    body: "rejectLoreBody",
    responses: [
      ok('`{ id, status: "rejected" }`.'),
      invalid,
      { status: 409, description: "Unknown id or not a draft (`CONFLICT`).", content: "json" },
      { status: 503, description: "Memory unreachable (`MEMORY_UNAVAILABLE`).", content: "json" },
    ],
  },

  // --- /api read models ---------------------------------------------------------
  {
    method: "GET",
    path: "/api/board",
    tag: T.read,
    summary: "Kanban board",
    capability: "read",
    query: {
      repo: { description: "Limit to one repository (name or id)." },
      limit: {
        description:
          "A visible window: at most this many cards per area (1..1000). Without it the window is the first 500 cards of each area; `counts` says how many each area holds, and `area` with `offset` pages one area.",
      },
      offset: { description: "With `limit`: skip this many cards in each area (default 0)." },
      area: {
        description:
          "With `limit`: return only this area's window (a column, `closed` or `wontDo`); the other areas come back empty.",
      },
    },
    responses: [
      ok(
        "`BoardView`: the columns plus the closed area, `counts` (every area's total, whatever the window) and `window` (the window applied, or null). With a window, Done, closed and won't-do are newest first. A card's `claim` carries `agent_display`.",
      ),
      invalid,
    ],
  },
  {
    method: "GET",
    path: "/api/dashboard",
    tag: T.read,
    summary: "Dashboard summary tiles",
    capability: "read",
    responses: [ok("`DashboardView`.")],
  },
  {
    method: "GET",
    path: "/api/human-queue",
    tag: T.read,
    summary: "What a human owns right now",
    description:
      "Pending decisions, sign-offs, parked tickets, deliveries paused at a cap (kind `paused`, until Continue is pressed; `spend_usd` is what the delivery had spent, a number in US dollars or null when the runner relayed none), dependents of cancelled or failed tickets, and one `lore_drafts` row (with `loreDrafts`) while Memory holds lore drafts awaiting approval.",
    capability: "read",
    responses: [ok("`HumanQueueView`.")],
  },
  {
    method: "GET",
    path: "/api/activity",
    tag: T.read,
    summary: "Cross-ticket event feed",
    capability: "read",
    query: "activityQuery",
    responses: [
      ok(
        "Newest-first `ActivityItem[]` (metadata only); an event whose actor is a registered agent carries `agent_display`, else `null`.",
      ),
    ],
  },
  {
    method: "GET",
    path: "/api/rework/bouncing",
    tag: T.read,
    summary: "Tickets ranked by repeated rework",
    capability: "read",
    query: {
      min: {
        description: "Minimum rework count to include.",
        schema: { type: "integer", minimum: 1 },
      },
      limit: { description: "Maximum rows.", schema: { type: "integer", minimum: 1 } },
    },
    responses: [ok("`BouncingTicket[]`.")],
  },
  {
    method: "GET",
    path: "/api/audit",
    tag: T.read,
    summary: "Redacted tool-audit tail",
    capability: "read",
    query: { limit: { description: "Maximum rows.", schema: { type: "integer", minimum: 1 } } },
    responses: [ok("`{ entries: AuditEntry[] }`.")],
  },
  {
    method: "GET",
    path: "/api/runs",
    tag: T.read,
    summary: "Active and recent runs",
    capability: "read",
    query: "runsQuery",
    responses: [ok("`{ active: RunView[], recent: RunView[] }`.")],
  },
  {
    method: "GET",
    path: "/api/runs/:id",
    tag: T.read,
    summary: "Run detail",
    capability: "read",
    responses: [
      ok(
        "`RunDetail` (phase, model, the ticket's turns and cost, this run's own `run_num_turns` and `run_cost_usd`, log tail, outcome).",
      ),
      notFound,
    ],
  },
  {
    method: "GET",
    path: "/api/runs/:id/log",
    tag: T.read,
    summary: "Run log tail",
    capability: "read",
    responses: [
      {
        status: 200,
        description: "The last 64 KB of the run log (`text/plain`).",
        content: "text",
      },
      notFound,
    ],
  },
  {
    method: "GET",
    path: "/api/cost",
    tag: T.read,
    summary: "Spend summary from the usage ledger",
    capability: "read",
    responses: [ok("`CostView`: totals, today, by repo, top tickets.")],
  },
  {
    method: "GET",
    path: "/api/health",
    tag: T.read,
    summary: "Factory health and ROI",
    description:
      "Event-log hash-chain integrity, spend, event-derived cycle time and throughput, flow efficiency, governance, skills and recall. `review_time` is human review time per accepted ticket (median, p75, p90; split into queue wait and decision time where the Review view recorded an open, the full span in review otherwise, named in `basis`), `first_pass` is first-pass acceptance split by approver, `lane_verdicts` counts the judging lanes' verdicts (a tester hold coded tester_unprovable, \"cannot be proven on this host\", counts as `unprovable`, apart from `held`), `lane_value` says what each lane changed (verdicts against the person's decision per attempt, unique catches, ledger cost per attempt; counts only; the eval judge's `blinding` splits its comparisons into blind decisions and decisions made after the person opened the judge's view), `escaped_defects` is escaped accepted changes over accepted changes in the window from the regression links a person filed, `review_time.active` is the approximate last-open-to-decision time capped at two hours, `impact_callers` counts the review opens by what the Behavioural surface's callers row showed (listed, none_changed, not_analysed; `listed_pct` over the opens that recorded it), `code_index` is each repo's code-index coverage from Memory (`available: false` when Memory is not configured), and `scout` is the pre-work scout's coverage from the runner's `ticket.scout_recorded` records (attempts scouted, files the code index added vs named only, risk raised, model scout runs, files kept and dropped and their cost) with first-pass acceptance split by what the ticket's first record found (a report; the arms are observational). `usage_pause` reports the runner's pause after a usage-limit or rate-limit refusal (`{ active, paused_until, kind, basis, message, ticket, lane? }`; `{ active: false }` when not paused). `tester_lane` is `{ mode, repos_without_test_command, notices, runner, runner_differs }`: the GAFFER_TESTING setting (`on`, `off`, or the `auto` default) and, under `auto`, each repository where the independent tester is off because no test command is registered, with its one-line notice; `runner` is the lane the runner last routed under (`{ mode, at }`, from its `runner.tester_lane` record, or null) and `runner_differs` is true when that mode is not this dashboard's, with a *tester lane differs* notice first. `routing_scorecard` is the routing scorecard (a report): per provider x model x role x work class (effective risk, repo stack) from the usage ledger and the runner's replay manifests, the calls and spend (estimates labelled, unknown costs counted as `unknown_rows`), and for the implement role the attempts, submission and rework rates, first-pass acceptance, attempts and cost per accepted change, escaped defects and tester false greens of the tickets that started in the cell, each as `{ value, n }`; a cell under `min_n` (10) has `too_few: true` and no rate, cells are never ranked, and `definitions` lists each figure. `routing` is the one advisory line (`{ available, proposals, line }`) saying whether `wg routing recommend` has a proposed model-registry change to show; nothing is applied. The four quality measures (`first_pass`, `review_time`, `accepted_change`, `escaped_defects`) each name the window they cover in `window_days` (null is all time) and carry `previous`, the same figures over the equal window before with its `since` and `until` (null for an all-time figure), and a history with every bucket present (an empty one has a zero count and a null value, never a carried-forward or zero value): `by_week`, the last 12 ISO weeks (`{ week, start, partial }` plus, for first-pass acceptance by acceptance time, `done, first_pass, rate_pct`; for review time by each accepted ticket's last human decision, `n, median_ms`; for accepted-change cost by the time each ticket's outcome settled, `accepted, spend_usd, cost_per_accepted_change_usd`), and for escaped defects `by_month`, the last 6 months by acceptance time (`{ month, partial, accepted, escaped, rate_pct, maturing }`; `maturing` marks a cohort that ended less than `maturing_days`, 30, ago). Each escaped-defect rate has `upper_95_pct` beside it, its Wilson 95% upper bound (0 of 11 could be up to 25.9%). `cycle_time` is `{ median_days, p75_days, p90_days, series, series_n }` (median and percentiles over every shipped ticket, null when nothing has shipped): `series` is the mean cycle time of the tickets completed each day over the last 14 days, null on a day with no completion, and `series_n` the completions behind each day.",
    capability: "read",
    query: {
      window_days: {
        description:
          "Window, in days (clamped to 1-365), for the governance rates and the four quality measures. Not given: governance and the escaped-defect rate use 30 days, first-pass acceptance, review time and accepted-change cost all time.",
        schema: { type: "integer", minimum: 1 },
      },
      view: {
        description:
          '`summary` returns the lighter read the Overview uses: the event log, the ledger figures (spend, by kind, coverage, rework, daily spend), the accepted-change cost, cycle time, throughput, flow efficiency and governance, with `view: "summary"`. The review measures, lane value, scout, routing scorecard, code index, skills and recall are absent (not zero).',
        schema: { type: "string", enum: ["summary"] },
      },
    },
    responses: [ok("`HealthView`.")],
  },
  {
    method: "GET",
    path: "/api/review-rules",
    tag: T.read,
    summary: "Review rules proposed from repeated human feedback",
    description:
      "The same send-back reason or must-fix comment from a person (normalised: ids, paths " +
      "and numbers dropped) on `threshold` or more tickets in a repo is a candidate rule; " +
      "it is proposed as a lore convention draft tagged review-rule after the next person's " +
      "send-back or must-fix comment, or by `wg review-rules propose`. Only a person's " +
      "feedback counts. `proposed` carries each rule's lore status and its measure: " +
      "rejections citing it per review round a person decided in the repo, before vs after " +
      "approval over equal windows (`not_enough_data` below five rounds after). A read.",
    capability: "read",
    responses: [ok("`{ threshold, candidates, proposed, note }`.", "ReviewRules")],
  },
  {
    method: "GET",
    path: "/api/lessons",
    tag: T.read,
    summary: "Lessons from post-merge findings, and whether they work",
    description:
      "Every lesson a person proposed from a post-merge finding, newest first, with its lore " +
      "status from memory (`draft` until a person approves it) and its measure: changes that " +
      "landed on its paths in its repo, and how many of them later had something go wrong " +
      "(a standing finding or regression link), before vs after it went live over equal " +
      "windows; no rate below `min_changes` changes on a side. `live`, `drafts_waiting` and " +
      "`recurrences_after` (each change counted once over every live lesson) are the totals " +
      "Health shows. Memory unavailable: statuses null (`unknown`). A read.",
    capability: "read",
    responses: [ok("The report.", "LessonsReport")],
  },

  // --- /tickets ------------------------------------------------------------------
  {
    method: "GET",
    path: "/tickets",
    tag: T.tickets,
    summary: "List tickets",
    description:
      "Paged: with no `limit` the first 500 matching tickets come back. `limit` (clamped to 1–1000) and `offset` page the list; `next_offset` is the next page's offset (null on the last page) and `total` always counts the whole filtered set. `fields=summary` leaves out `description`, `test_contract` and `last_review_feedback`. Unknown query parameters are ignored.",
    capability: "read",
    query: "ticketListQuery",
    responses: [ok("`{ tickets, total, limit, offset, next_offset }`.", "TicketList"), invalid],
  },
  {
    method: "GET",
    path: "/tickets/details",
    tag: T.tickets,
    summary: "Many tickets' detail in one read",
    description:
      "The parts of several tickets' detail (what GET /tickets/{id} carries) in one request, for a view that needs them across the board: `ids` (comma-separated, at most 200) names the tickets, or without it a page of every ticket comes back (`limit`, default 500, at most 1000; `offset`; `next_offset`). `include` (comma-separated) picks the parts: `repositories`, `scopes`, `dependencies` (the default), `rework_trail`, `events`, `evidence`. Each `ticket` is the summary row, with `landing_state` on an approved or held ticket. Unknown ids are listed in `missing`. A scoped principal reads only its tickets: one outside its scope is listed in `missing` too, a page and its `total` hold only its tickets, and a dependency outside its scope comes with `title: null` and `outside_scope: true`.",
    capability: "read",
    query: "ticketDetailsQuery",
    responses: [
      ok("`{ details, missing, total, limit?, offset?, next_offset? }`.", "TicketDetailsBatch"),
      invalid,
    ],
  },
  {
    method: "POST",
    path: "/tickets",
    tag: T.tickets,
    summary: "Create a ticket",
    description:
      "Optionally links a repository, scope nodes and per-repo access. When `repoIds` is given at least one must be a write repo. The create and its links are one transaction: an unknown repo or scope node is a 404 and leaves no ticket behind. A scoped principal may name only repos in its scope (read access included) and no scope nodes.",
    capability: "full",
    body: "createTicketBody",
    responses: [
      created(
        "`{ ticket, warnings? }` — the new ticket, and a warning when its pack will refuse it at ready as created.",
        "TicketCreated",
      ),
      notFound,
      invalid,
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id",
    tag: T.tickets,
    summary: "Ticket detail",
    description:
      "The full `TicketView`: acceptance criteria, repos, scopes, decisions, dependencies, evidence, events and the rework trail, plus `agent_display` — the presentation of every registered agent the ticket names, keyed by agent id. An approved (`ready_for_merge`) or held ticket carries `ticket.landing_state` (`{ kind, label, detail, hold, paused_until? }` — `paused_until` while the runner's usage-window pause delays lands_next_tick: waiting_for_merge, lands_next_tick, landing, partly_landed — some approved revisions have a landing record, not all — or held), the same field the board cards, GET /tickets and the human queue carry. While the ticket is in review and nobody has opened the eval judge's view this round (POST /tickets/{id}/judge-revealed), each `ticket.eval_judged` event and the eval judge's `ticket.lane_verdict` carry `{ hidden: true }` in place of the grade; GET /tickets/{id}/events and GET /tickets/details hide it the same way. `:id` accepts the ticket id or number.",
    capability: "read",
    responses: [
      ok(
        "`TicketView` as `{ ticket, acceptance_criteria, repositories, scopes, blocking_decisions, dependencies, evidence, events, rework_trail }`.",
        "TicketDetail",
      ),
      notFound,
    ],
  },
  {
    method: "PATCH",
    path: "/tickets/:id",
    tag: T.tickets,
    summary: "Edit a ticket",
    description:
      "Change any of `title`, `description`, `policy_pack`, `priority` (at least one). The contract (title, description, policy) is editable in draft, refining, ready and blocked; from claimed on it is frozen (409 `CONTRACT_FROZEN`), because the review and the tester are bound to it. A ready ticket must still pass its ready gate (409 `POLICY_DENIED` otherwise, nothing changed). Writes a `ticket.edited` event.",
    capability: "full",
    body: "editTicketBody",
    responses: [ok("`{ ticket, changed, event_id }`.", "TicketEdited"), notFound, frozen, invalid],
  },
  {
    method: "POST",
    path: "/tickets/:id/acceptance-criteria",
    tag: T.tickets,
    summary: "Add an acceptance criterion",
    description:
      "An AC may carry a `check_command` the runner executes in the delivery worktree; the done gate refuses a checked AC the runner has not passed. Refused (409 `CONTRACT_FROZEN`) from claimed on, like every contract edit.",
    capability: "full",
    body: "addAcBody",
    responses: [
      created("`{ acceptance_criterion, event_id }`.", "AcCreated"),
      notFound,
      frozen,
      invalid,
    ],
  },
  {
    method: "PATCH",
    path: "/tickets/:id/acceptance-criteria/:acId",
    tag: T.tickets,
    summary: "Edit an acceptance criterion",
    description:
      "Change any of `text`, `verification_method`, `check_command` (`null` clears the check). The criterion goes back to pending. `:acId` is the criterion id (or its 1-based position). Same contract guard as PATCH /tickets/{id}. Writes `ac.edited`.",
    capability: "full",
    body: "editAcBody",
    responses: [ok("`{ acceptance_criterion, event_id }`.", "AcEdited"), notFound, frozen, invalid],
  },
  {
    method: "DELETE",
    path: "/tickets/:id/acceptance-criteria/:acId",
    tag: T.tickets,
    summary: "Remove an acceptance criterion",
    description:
      "Removes the criterion and its evidence. Same contract guard as PATCH /tickets/{id}; a ready ticket keeps at least the criteria its gate needs. Writes `ac.removed`.",
    capability: "full",
    responses: [ok("`{ ac_id, event_id }`.", "AcRemoved"), notFound, frozen],
  },
  {
    method: "POST",
    path: "/tickets/:id/ready",
    tag: T.tickets,
    summary: "Mark ready for delivery",
    capability: "full",
    responses: [ok("`{ ticket, event_id }`.", "TicketTransition"), notFound, conflict],
  },
  {
    method: "POST",
    path: "/tickets/:id/move",
    tag: T.tickets,
    summary: "Move on the board",
    description:
      "A human board move through the state machine; illegal edges are refused. Moving a reviewed ticket back to `ready`/`refining` is a rejection (ACs reset, attempt counted, feedback recorded, parked at the retry cap); agent-leased in-flight work cannot be moved into review.",
    capability: "full",
    body: "moveTicketBody",
    responses: [ok("`{ ticket, event_id }`.", "TicketTransition"), notFound, conflict, invalid],
  },
  {
    method: "POST",
    path: "/tickets/:id/human-claim",
    tag: T.tickets,
    summary: "Claim a ready ticket by hand",
    capability: "full",
    body: "humanClaimBody",
    responses: [ok("`{ ticket_id, number, human_owned: true }`."), notFound, conflict],
  },
  {
    method: "POST",
    path: "/tickets/:id/human-release",
    tag: T.tickets,
    summary: "Hand a by-hand ticket back to the queue",
    description:
      "A named principal hands back only a ticket it took by hand itself (403 `ACTOR_NOT_PERMITTED` for anyone else's); the shared operator token acts as admin and may hand back any.",
    capability: "full",
    body: "humanClaimBody",
    responses: [ok("`{ ticket_id, status, event_id }`."), notFound, forbidden, conflict],
  },
  {
    method: "POST",
    path: "/tickets/:id/ready-approval",
    tag: T.tickets,
    summary: "Grant the regulated-pack ready approval",
    description: noBodyNote.trim(),
    capability: "full",
    responses: [ok("`{ ticket_id, event_id }`."), notFound, conflict, invalid, tooLarge],
  },
  {
    method: "GET",
    path: "/tickets/:id/events",
    tag: T.events,
    summary: "Ticket event timeline",
    capability: "read",
    responses: [
      ok("`{ events: WorkEvent[] }` (with `correlation_id` per tick and the hash chain)."),
      notFound,
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id/rework-trail",
    tag: T.review,
    summary: "Ordered rework history",
    description: "Why the ticket bounced, oldest first.",
    capability: "read",
    responses: [ok("`{ rework_trail: ReworkTrailEntry[] }`."), notFound],
  },
  {
    method: "POST",
    path: "/tickets/:id/review/approve",
    tag: T.review,
    summary: "Approve the review",
    description:
      "Moves the ticket to ready_for_merge and pins, per write repository, the commit the reviewer saw. `commits` names them (the diff endpoint's `repoId` + `headSha`); 409 with `details.reason` `stale_revision` when any branch head moved since it was shown (nothing is approved), `revision_required` when no commit is named, `not_tested` when the independent tester gates the ticket (an epic's acceptance ticket, or a testable one whose tester lane is on) and has not passed the commit under review (tester first: the runner sends it to the tester, and it returns to review after a PASS; `details` names `why`, the `tested` commit and the `head`), `repo_unavailable` (naming each repo) when any write repository's delivery head cannot be read — an approval covers every write repository, so nothing is approved until each one resolves. Triggers the merge runner only when AUTO_MERGE is on and the approval reached ready_for_merge (an approval routed to in_testing starts no merge and carries no `merge`; one that reached ready_for_merge carries `ticket.landing_state`, as GET /tickets/:id does); otherwise `merge.skipped` is `auto_merge_off` and the ticket waits for POST /tickets/:id/merge. The reviewer may not be the delivering agent.",
    capability: "full",
    body: "approveReviewBody",
    responses: [
      ok("`{ ticket, event_id, merge?, approve_outcome? }`.", "ReviewApproved"),
      notFound,
      conflict,
      invalid,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/review/reject",
    tag: T.review,
    summary: "Reject the review",
    description:
      "Sends the ticket back to rework with the reason as feedback; `captureLore` files a lore draft in the memory store. A ticket whose change already landed in some repository is not re-queued: it is held for a person (`blocked`, park reason code `partly_landed`), and `to: cancelled` is refused (409 `PARTLY_LANDED`). A rejection recorded after a landing started (the merge runner's last check passed) cannot stop that landing: the response lists it in `landed_already`.",
    capability: "full",
    body: "rejectReviewBody",
    responses: [
      ok("`{ ticket, event_id, lore_capture?, landed_already? }`.", "TicketTransition"),
      notFound,
      conflict,
      invalid,
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id/review/comments",
    tag: T.review,
    summary: "List review comments",
    description:
      "The reviewer's comments on the ticket, oldest first, with `counts` (open, open must-fix, resolved, withdrawn) and, for an in_review ticket, the `reject_outcome` Fix these would have now. `?open=1` lists only the open ones; `?anchors=1` adds each comment's `anchor_state`, computed from `git diff <anchor_sha> <head> -- <path>` (never from what the agent says). Each comment carries the delivery agent's replies (`agent_replies`): a claim, never a resolution.",
    capability: "read",
    query: "reviewCommentsQuery",
    responses: [ok("`{ comments, counts, reject_outcome? }`.", "ReviewCommentList"), notFound],
  },
  {
    method: "POST",
    path: "/tickets/:id/review/comments",
    tag: T.review,
    summary: "Write a review comment",
    description:
      "A comment on a diff line (`path` + `line`, `side` new by default), a file (`path`) or the whole change. `repo` names the write repository (the only one by default); `commit` is the head the reviewer saw, and the anchor (the +-3 lines git holds there, hashed) is read from it. `severity` is `must_fix` or `consider` (the default). Allowed while the ticket is in review or in Refining. A human or admin act: an agent or system principal is refused (403 `ACTOR_NOT_PERMITTED`); a read token never reaches it. Records a `review.comment_created` event.",
    capability: "full",
    body: "createReviewCommentBody",
    responses: [
      created("`{ comment }`.", "ReviewCommentEnvelope"),
      notFound,
      forbidden,
      conflict,
      invalid,
    ],
  },
  ...(["resolve", "reopen", "withdraw"] as const).map((action): EndpointSpec => ({
    method: "POST",
    path: `/tickets/:id/review/comments/:cid/${action}`,
    tag: T.review,
    summary: `${action === "resolve" ? "Resolve" : action === "reopen" ? "Reopen" : "Withdraw"} a review comment`,
    description:
      (action === "withdraw"
        ? "Withdraw a comment you wrote (its author or an admin). "
        : action === "resolve"
          ? "Mark a comment resolved, against the repo head now (`resolved_at_sha`). "
          : "Open a resolved or withdrawn comment again. ") +
      "`:cid` is the comment id or a unique prefix of it (6+ characters). A human or admin act: an agent or system principal is refused (403 `ACTOR_NOT_PERMITTED`). Records a `review.comment_" +
      (action === "resolve" ? "resolved" : action === "reopen" ? "reopened" : "withdrawn") +
      "` event; `NO_OP` (409) when it is already in that state.",
    capability: "full",
    body: "reviewCommentStateBody",
    responses: [ok("`{ comment }`.", "ReviewCommentEnvelope"), notFound, forbidden, conflict],
  })),
  {
    method: "POST",
    path: "/tickets/:id/review/fix",
    tag: T.review,
    summary: "Fix these: send back with the open must-fix comments",
    description:
      "Sends the ticket back with its open must-fix comments (all, or `comment_ids`) as numbered requirements: the transition reason is the deterministic `Fix these: N requirements (ids)`, each comment records the round it was sent into, and the next delivery's prompt lists them (quarantined). Everything a review/reject does applies: the acceptance criteria reset to not met, the retry cap parks it, a partly landed change is held, and a reject pin (`gaffer-rejected-commit:<sha>`, never read as an approval) is recorded per write repository. The destination is Refining unless `to: ready` is asked for. `reject_outcome` says what the click did. A human or admin act (403 `ACTOR_NOT_PERMITTED` otherwise); 422 `VALIDATION_ERROR` (`details.reason` `no_requirements`) when there is no open must-fix comment.",
    capability: "full",
    body: "fixTheseBody",
    responses: [
      ok(
        "`{ ticket, event_id, requirements, reject_outcome, landed_already? }`.",
        "FixTheseResult",
      ),
      notFound,
      forbidden,
      conflict,
      invalid,
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id/heads",
    tag: T.review,
    summary: "Delivery heads",
    description:
      "Each write repository's delivery branch head now, from `rev-parse` alone (no diff), and the ones that cannot be read. The Review view polls it to tell the reader the change moved before they approve.",
    capability: "read",
    responses: [ok("`{ ticketId, heads, unavailable }`.", "TicketHeads"), notFound],
  },
  {
    method: "POST",
    path: "/tickets/:id/merge",
    tag: T.review,
    summary: "Merge an approved ticket that has not landed",
    description:
      "Fires the merge runner for a ticket in `ready_for_merge` (the runner's approve-only path, lite mode, or a merge that hit a conflict left it there). 409 unless the ticket is in ready_for_merge, and 409 `MERGE_IN_FLIGHT` while a merge this server started for the ticket is still running (nothing new is started).",
    capability: "full",
    responses: [
      ok("`{ ticket, merge }` — the merge run was started (202)."),
      notFound,
      {
        status: 409,
        description:
          "Not in ready_for_merge (`ILLEGAL_TRANSITION`), or a merge of this ticket is already running (`MERGE_IN_FLIGHT`).",
        content: "json",
      },
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/mark-merged",
    tag: T.review,
    summary: "Merge-complete callback",
    description:
      "ready_for_merge → done. An admin act, the same rule as the CLI's `--as admin`: the " +
      "shared operator token acts as admin (`dispatch-api`), a named principal needs actor " +
      "type admin and acts under its own id (the event names who marked it merged), and a " +
      "human principal is refused (403 `ACTOR_NOT_PERMITTED`, nothing written).",
    capability: "full",
    responses: [ok("`{ ticket, event_id }`.", "TicketTransition"), notFound, forbidden, conflict],
  },
  {
    method: "POST",
    path: "/tickets/:id/reopen-for-review",
    tag: T.review,
    summary: "Reopen a done ticket for re-review",
    description:
      "Back to review (done or ready_for_merge → in_review): the auto-merge resolver's " +
      "re-approval callback, or a held ticket whose branch moved since review or whose " +
      "approval missed a repository. `cause` says which, and the `ticket.reopened_for_review` " +
      "event records it (`merge_conflict_resolved` is true only for `merge_conflict`). " +
      "An admin act like mark-merged: the shared operator token or an admin principal " +
      "(under its own id); a human principal is refused (403 `ACTOR_NOT_PERMITTED`).",
    capability: "full",
    body: "reopenForReviewBody",
    responses: [
      ok("`{ ticket_id, status, event_id }`.", "ReopenedForReview"),
      notFound,
      forbidden,
      conflict,
      invalid,
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id/diff",
    tag: T.review,
    summary: "Delivery diff",
    description:
      "`git diff <default branch>...<head>` per write repository, where `headSha` is the delivery branch's commit at read time (`repoId` names the repo). Send them back on approve. An in_review ticket also carries `approve_outcome` (the ApproveOutcome schema): the first step a human Approve would certainly take now — `land_now`, `land_next_tick`, `waits_for_merge`, `held_ci`, `held_untested` (the independent tester has not passed this commit, so the server refuses the approval) or `held_repo_unavailable` (a write repository's delivery head cannot be read, so the server refuses the approval) — computed from the settings and ticket state the approve path acts on; when the tests that gate it changed, `agent_hold` names the `held_test_modified` hold an agent or auto approval would hit (a human approval is not held by it). It also carries `reject_outcome`: what Fix these would do now.",
    capability: "read",
    query: {
      since: {
        description:
          "`rejected`: the interdiff since the commit a person last sent back (the latest reject pin a human or admin recorded per write repository; an agent reviewer's send-back does not move it) when that commit is an ancestor of the head; otherwise the repo's `since` entry says `history_rewritten: true` and no diff is guessed. A reading aid: it carries no `approve_outcome`, and an approval still binds to the whole change's heads.",
        schema: { type: "string", enum: ["rejected"] },
      },
      include: {
        description: "`impact` adds each repo's change-impact facts.",
        schema: { type: "string", enum: ["impact"] },
      },
    },
    responses: [
      ok(
        "`{ ticketId, repos: RepoDiff[], approve_outcome?, reject_outcome?, since? }`.",
        "TicketDiff",
      ),
      notFound,
      invalid,
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id/dossier",
    tag: T.review,
    summary: "Delivery dossier",
    description:
      "The tamper-evident evidence artifact. JSON by default; markdown with `?format=markdown` or `Accept: text/markdown`. `?include=packet` adds `review_packet` (outside the hashed subject): the runner-verified gates, tester verdict, cost and turns, attempts and rework, risk reasons, the reviewed-commit pin, each criterion's check result or `no machine evidence`, any test count the agent claimed that disagrees with the runner's, `intent` (the ticket's description), `candidate` (per write repository: the commit the runner gated, the head now, the tester's commit and the pin, with `same`, and `gated_earlier` when the commit on record is an earlier attempt's because this attempt's record is not in yet), `ci` (the latest CI result for the candidate commit, or null), `tester_lane` (the GAFFER_TESTING setting, whether the tester lane is on for this ticket's repositories, the write repositories with no registered test command, and `runner` `{ mode, at, on, gates }` when the runner last routed under a different setting), `judge` (the eval judge's grade of this delivery; null while the ticket is in review and nobody opened the judge's view this round, when `judge_hidden` is true and POST /tickets/{id}/judge-revealed returns it after recording the reveal) and `judge_revealed_at`, `scout` (the runner's pre-work scout record for the latest attempt: declared and effective risk, the signals that raised it, coverage counts; null when none), `run_links` (dashboard run logs that were running at the delivery or the tester verdict, found by time window), `runtime_acceptance` (`{ profile, executable, spec_registered, latest }`: the ticket's acceptance profile and the runner's latest CLI transcript or API probe record, with whether it passed and the commit it ran on) and `backing` (`{fact, holds, source, cell}` rows: what backs the delivery and what does not; no score).",
    capability: "read",
    query: {
      format: {
        description: "`markdown` for the rendered document.",
        schema: { type: "string", enum: ["json", "markdown"] },
      },
      include: {
        description: "`packet` adds the Review view's `review_packet` to the JSON.",
        schema: { type: "string", enum: ["packet"] },
      },
    },
    responses: [
      ok("`Dossier` (plus `review_packet` with `?include=packet`)."),
      { status: 200, description: "The rendered dossier (`text/markdown`).", content: "markdown" },
      notFound,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/testable",
    tag: T.review,
    summary: "Set black-box testability",
    capability: "full",
    body: "setTestableBody",
    responses: [
      ok(
        "`{ ticket_id, can_be_tested, event_id }` (plus deprecated camelCase twins).",
        "TestableSet",
      ),
      notFound,
      invalid,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/allow-test-changes",
    tag: T.review,
    summary: "Allow test changes (gate integrity)",
    description:
      "A human allows (or withdraws) this ticket's allowance to change its tests: delete " +
      "or rename a test file, add a skip marker, rewrite a gate script. The runner's " +
      "integrity gate row then reads PASS with a note instead of FLAG, and the " +
      "`test-modified` risk annotation drops to medium so it no longer holds an " +
      "auto-approve. Human or admin principals only (agent and system are refused); " +
      "recorded as a `ticket.test_changes_allowed` event.",
    capability: "full",
    body: "allowTestChangesBody",
    responses: [
      ok("`{ ticket_id, allow_test_changes, event_id }`.", "TestChangesAllowed"),
      notFound,
      invalid,
      forbidden,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/review-opened",
    tag: T.review,
    summary: "Record that a person opened the ticket in Review",
    description:
      "The Review view posts this the first time a person renders the ticket in a review " +
      "round. Recorded as a `ticket.review_opened` event once per round (deduped " +
      "server-side on the ticket and the round), with the round's start and the recorded " +
      "delivery commit of each repo; never bumps the ticket's `updated_at`. Only while the " +
      "ticket is in review; `recorded: false` with a `reason` (not_in_review, " +
      "no_review_round, stale_round, already_recorded) otherwise. A measurement for Health's " +
      "review time; nothing gates on it. Human or admin principals only. When this server " +
      "computed the ticket's Behavioural surface, the event also records `impact_callers` " +
      "(listed, none_changed or not_analysed: what the callers row showed).",
    capability: "full",
    body: "reviewOpenedBody",
    responses: [
      ok("`{ ticket_id, recorded, reason, event_id, round_entered_at }`.", "ReviewOpened"),
      notFound,
      invalid,
      forbidden,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/regression-of",
    tag: T.review,
    summary: "Link this ticket to the accepted change it regresses",
    description:
      "Escaped defects: a person says this ticket (a defect report or its fix) is a " +
      "regression of the accepted change `of` (a ticket id or number), recorded as " +
      "`ticket.defect_escaped` with who filed it; `withdraw: true` takes a link back " +
      "(`ticket.defect_escaped_withdrawn`). The target must be another ticket that is done. " +
      "`recorded: false` when the link already stood (or there was nothing to withdraw). " +
      "Health's escaped-defect rate counts these links and only these. Human or admin " +
      "principals only; an agent is refused.",
    capability: "full",
    body: "regressionOfBody",
    responses: [
      ok("`{ ticket_id, regression_of, recorded, withdrawn, event_id }`.", "RegressionOf"),
      notFound,
      invalid,
      forbidden,
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id/findings",
    tag: T.review,
    summary: "The post-merge findings on a ticket",
    description:
      "What people said went wrong on this change after it was done, oldest first; a " +
      "withdrawn one stays, marked. A read (an agent may read findings).",
    capability: "read",
    responses: [ok("`{ ticket_id, findings }`.", "Findings"), notFound],
  },
  {
    method: "POST",
    path: "/tickets/:id/findings",
    tag: T.review,
    summary: "Say what went wrong on a done ticket",
    description:
      "A post-merge finding on a ticket that is done: `text`, an optional `category` " +
      "(missed_requirement, wrong_assumption, test_gap, convention, other), optional " +
      "`paths` (repo-relative paths or globs; default: the paths the change's recorded " +
      "delivery touched) and `criteria` (the ticket's acceptance-criterion ids). Recorded " +
      "as `ticket.finding_added` with who wrote it. It counts as review feedback for the " +
      "repeated-feedback rules and can become a lesson or a fix ticket. Human or admin " +
      "principals only; an agent is refused, and a scoped principal only on tickets in scope.",
    capability: "full",
    body: "addFindingBody",
    responses: [created("`{ finding, event_id }`.", "FindingWrite"), notFound, invalid, forbidden],
  },
  {
    method: "POST",
    path: "/tickets/:id/findings/:findingId/withdraw",
    tag: T.review,
    summary: "Withdraw a post-merge finding",
    description:
      "Take a finding back with a `reason` (`ticket.finding_withdrawn`). Soft: the finding " +
      "stays in the log and in the list, marked withdrawn; nothing is deleted. A withdrawn " +
      "finding no longer counts anywhere. Human or admin principals only.",
    capability: "full",
    body: "withdrawFindingBody",
    responses: [ok("`{ finding, event_id }`.", "FindingWrite"), notFound, invalid, forbidden],
  },
  {
    method: "POST",
    path: "/tickets/:id/findings/:findingId/lesson",
    tag: T.review,
    summary: "Propose a post-merge finding as a lesson",
    description:
      '"Propose as a lesson now": files ONE standing finding as a lore draft (kind ' +
      "`gotcha`, tagged `post-merge-finding` and `from-ticket-<n>`) scoped to the change's " +
      "repository and the finding's paths, recorded as `ticket.finding_lesson_proposed`. It " +
      "is a draft until a person approves it in the Memory view (never auto-approved); once " +
      "approved, later deliveries, reviews and tests whose paths overlap see it as untrusted " +
      "data. A finding becomes at most one lesson; one with no path or repository is refused. " +
      "Human or admin principals only.",
    capability: "full",
    responses: [
      ok("`{ finding, lore_id, event_id }`."),
      notFound,
      invalid,
      conflict,
      forbidden,
      {
        status: 503,
        description: "Memory did not file it (`NOT_CONFIGURED`): nothing recorded.",
        content: "json",
      },
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id/findings/:findingId/fix-ticket",
    tag: T.review,
    summary: "What opening a fix ticket from a finding would do",
    description:
      "The confirm's question before a person opens a fix ticket: `{ finding_id, " +
      "regression_of, steps_down, step_downs, message }`. The fix ticket is linked as a " +
      "regression of the change, which takes automatic approval back for its repository " +
      "and risk when an agent approved or landed the change (`steps_down`, each row in " +
      "`step_downs`, one sentence in `message`); a person's approval steps nothing down. " +
      "Writes nothing. Human or admin principals only (a person's read for a person's act).",
    capability: "read",
    responses: [ok("The preview.", "FixTicketPreview"), notFound, conflict, forbidden],
  },
  {
    method: "POST",
    path: "/tickets/:id/findings/:findingId/fix-ticket",
    tag: T.review,
    summary: "Open a fix ticket from a post-merge finding",
    description:
      "Creates a ticket through the normal ticket path (its risk sealed at creation like " +
      "any person's ticket) at the change's risk, delivering to its write repository, with " +
      "the finding quoted in its description, and links it as a regression of the change " +
      "(one link: the escaped-defect numbers count it once). The link steps autonomy down " +
      "when the change worked automatically, as the GET says. Records " +
      "`ticket.finding_fix_opened` on the change. One fix ticket per finding. Optional " +
      "body `{ expect_steps_down }`: the GET's `steps_down` the confirm showed; when the " +
      "link would now do otherwise (autonomy changed meanwhile), nothing is opened (409). " +
      "Human or admin principals only.",
    body: "openFixTicketBody",
    capability: "full",
    responses: [
      created("`{ finding, ticket, stepped_down, event_id }`.", "FixTicketOpened"),
      notFound,
      invalid,
      conflict,
      forbidden,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/review-raw-opened",
    tag: T.review,
    summary: "Record that a person opened a raw view of a ticket in review",
    description:
      "A person opened the run log, the evidence in full or the full diff of a ticket in " +
      "review. Recorded as `ticket.review_raw_opened {what, round_entered_at}` once per " +
      "round and kind; same rules as review-opened. Feeds Health's \"approved without " +
      'opening raw logs". Human or admin principals only.',
    capability: "full",
    body: "reviewRawOpenedBody",
    responses: [
      ok("`{ ticket_id, recorded, reason, event_id, round_entered_at }`.", "ReviewOpened"),
      notFound,
      invalid,
      forbidden,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/judge-revealed",
    tag: T.review,
    summary:
      "Open the eval judge's view of a ticket in review: record the reveal, then return the grade",
    description:
      "The Review view keeps the eval judge's grade collapsed behind \"Show the judge's " +
      'view"; while the ticket is in review and the view was not opened this round, the ' +
      "review packet carries no grade (`judge: null, judge_hidden: true`). This one request " +
      "records `ticket.review_judge_revealed {what, round_entered_at}` (once per round; same " +
      "rules as review-opened) and only then returns the grade in `judge`. A reveal that " +
      "cannot be recorded (a stale `round_entered_at`, or a ticket with no recorded entry " +
      "into review) writes nothing and answers 409 `STATE_CONFLICT` with no grade. " +
      "`wg judge-agreement` and Health count a decision made after a reveal apart from the " +
      "blind decisions their headline figures come from. Nothing gates on it. Human or " +
      "admin principals only.",
    capability: "full",
    body: "reviewOpenedBody",
    responses: [
      ok("`{ ticket_id, recorded, reason, event_id, round_entered_at, judge }`.", "JudgeRevealed"),
      notFound,
      conflict,
      invalid,
      forbidden,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/test-contract",
    tag: T.review,
    summary: "Record the testing handover contract",
    description:
      "Replaces the whole contract. Part of the tester's contract hash, so it is editable until the tester takes the ticket (draft through in_review, and blocked) and refused with 409 `CONTRACT_FROZEN` from in_testing on.",
    capability: "full",
    body: "setTestContractBody",
    responses: [
      ok("`{ test_contract }`.", "TestContractSet"),
      notFound,
      testContractFrozen,
      invalid,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/acceptance-profile",
    tag: T.review,
    summary: "Set the ticket's acceptance profile",
    description:
      "How the independent tester's PASS is proven: `unit` (the tester's tests replayed on a clean checkout, the default), `cli` or `api` (the runner also runs the commands registered in `spec` on the clean checkout and records a transcript or the probe responses; an automated PASS without that passed evidence is refused with 422 `ACCEPTANCE_EVIDENCE_REQUIRED`), or `web`, `migration`, `performance` (the fields are defined, the runner cannot run them yet, so only a person's verdict passes them). Human or admin principals only (403 `ACTOR_NOT_PERMITTED`): the runner executes these commands. Part of the tester's contract hash; refused with 409 `CONTRACT_FROZEN` from in_testing on.",
    capability: "full",
    body: "acceptanceProfileBody",
    responses: [
      ok("`{ ticket_id, profile, test_contract, event_id }`.", "AcceptanceProfileSet"),
      notFound,
      forbidden,
      testContractFrozen,
      invalid,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/tester",
    tag: T.review,
    summary: "Record the independent tester's verdict",
    description:
      "pass → ready_for_merge, fail → refining, recorded as the calling principal. A " +
      "PERSON'S verdict (a PASS that waives the tester, or a FAIL) needs a named human or " +
      "admin principal's token: the shared token, auth switched off and a revoked principal " +
      "are 403 `ACTOR_NOT_PERMITTED` (`principal_required`), nothing recorded. A person's " +
      "PASS is a waiver bound to every write repo's head, the contract and the `criteria` it " +
      "names (default: every criterion); it carries no runner measurement (`replay` is 422) " +
      "and no commit but the head. On a ticket the tester's FAIL left in refining it waives " +
      "that FAIL on the unchanged head (back to in_review; 409 `fail_not_waivable` " +
      "otherwise). An automated PASS must carry " +
      "`tested_commit`, `contract_hash` and `replay: passed` (422 `BINDING_REQUIRED`). On " +
      "any ticket an automated PASS whose `replay` is not `passed` (skipped, failed, or absent) " +
      "is refused the same way (the runner did not show the candidate passes the tester's " +
      "tests). A " +
      "`contract_hash` that no longer matches the contract on record is a 409 " +
      "`CONTRACT_MISMATCH`. A verdict that names its testing `round` is accepted only while " +
      "that round is the ticket's current one: one made before a rework (or after the round " +
      "already ended) is a 409 `STALE_VERDICT` naming both rounds, kept on the ticket as " +
      "stale evidence and never recorded as the current round's verdict.",
    capability: "full",
    body: "testerVerdictBody",
    responses: [
      ok("`{ ticket, event_id }`.", "TicketTransition"),
      notFound,
      forbidden,
      conflict,
      invalid,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/wont-do",
    tag: T.tickets,
    summary: "Mark won't-do",
    description:
      "Cancels the ticket. Refused (409 `PARTLY_LANDED`) once any of its repositories has a landing on record, whatever happened to the approval since (a send-back or a reopen withdraws the approval, not the merge): such a ticket can only be finished, so land the rest. A landing that started before the won't-do is listed in `landed_already`.",
    capability: "full",
    body: "wontDoBody",
    responses: [
      ok("`{ ticket, event_id, landed_already? }` (cancelled).", "TicketTransition"),
      notFound,
      {
        status: 409,
        description:
          "The state machine refused it (`ILLEGAL_TRANSITION`), or the change already landed in a repository (`PARTLY_LANDED`).",
        content: "json",
      },
      invalid,
    ],
  },
  {
    method: "POST",
    path: "/tickets/:id/reopen",
    tag: T.tickets,
    summary: "Reopen a won't-do ticket",
    capability: "full",
    body: "reopenWontDoBody",
    responses: [ok("`{ ticket, event_id }`.", "TicketTransition"), notFound, conflict, invalid],
  },
  {
    method: "POST",
    path: "/tickets/:id/continue",
    tag: T.review,
    summary: "Continue a paused delivery",
    description: "For a delivery paused on a spend cap.",
    capability: "full",
    body: "continuePausedBody",
    responses: [ok("`{ ticket_id, event_id, resume_requested: true }`."), notFound, conflict],
  },
  {
    method: "POST",
    path: "/tickets/:id/stop",
    tag: T.review,
    summary: "Stop a paused delivery",
    capability: "full",
    body: "stopPausedBody",
    responses: [ok("`{ ticket, event_id }` (cancelled)."), notFound, conflict, invalid],
  },
  {
    method: "POST",
    path: "/tickets/:id/delivery-artifact",
    tag: T.review,
    summary: "Record the delivery artifact",
    description: "Branch, PR URL, commit and diff summary.",
    capability: "full",
    body: "recordDeliveryArtifactBody",
    responses: [ok("`{ ticket_id, branch_name, pr_url, event_id }`."), notFound, invalid],
  },
  {
    method: "PUT",
    path: "/tickets/:id/reviewer",
    tag: T.review,
    summary: "Assign the reviewer",
    description:
      "The reviewer the strict policy packs gate on. A named principal names a registered " +
      "agent's id or a live principal's actor id (anything else is 422 `VALIDATION_ERROR`, " +
      "`details.reason` `unknown_reviewer`); a scoped principal names only itself or the " +
      "reviewer already on the ticket (403 `ACTOR_NOT_PERMITTED`). The shared operator token " +
      "may name anyone, like the tokenless CLI.",
    capability: "full",
    body: "assignReviewerBody",
    responses: [ok("`{ ticket_id, reviewer, event_id }`."), notFound, forbidden, invalid],
  },
  {
    method: "GET",
    path: "/tickets/:id/required-capabilities",
    tag: T.tickets,
    summary: "List required capabilities",
    capability: "read",
    responses: [ok("`{ capabilities: string[] }`."), notFound],
  },
  {
    method: "PUT",
    path: "/tickets/:id/required-capabilities",
    tag: T.tickets,
    summary: "Replace required capabilities",
    capability: "full",
    body: "setRequiredCapabilitiesBody",
    responses: [ok("`{ capabilities: string[] }`."), notFound, invalid],
  },
  {
    method: "GET",
    path: "/tickets/:id/scopes",
    tag: T.scopes,
    summary: "List scope links",
    capability: "read",
    responses: [ok("`TicketScopeLink[]`."), notFound],
  },
  {
    method: "POST",
    path: "/tickets/:id/scopes",
    tag: T.scopes,
    summary: "Link a scope node",
    description:
      "A scoped principal is refused (403 `SCOPE_DENIED`, `factory_wide`): joining or leaving an epic rewires its acceptance ticket.",
    capability: "full",
    body: "linkTicketScopeBody",
    responses: [created("The new link."), notFound, invalid],
  },
  {
    method: "DELETE",
    path: "/tickets/:id/scopes/:nodeId",
    tag: T.scopes,
    summary: "Unlink a scope node",
    description:
      "A scoped principal is refused (403 `SCOPE_DENIED`, `factory_wide`): joining or leaving an epic rewires its acceptance ticket.",
    capability: "full",
    responses: [ok("`{ ok: true }`."), notFound],
  },
  {
    method: "PUT",
    path: "/tickets/:id/primary-scope",
    tag: T.scopes,
    summary: "Set the primary scope node",
    description:
      "A scoped principal is refused (403 `SCOPE_DENIED`, `factory_wide`): joining or leaving an epic rewires its acceptance ticket.",
    capability: "full",
    body: "setPrimaryScopeBody",
    responses: [ok("The updated links."), notFound, invalid],
  },
  {
    method: "PUT",
    path: "/tickets/:id/repo-access",
    tag: T.scopes,
    summary: "Set a repository access boundary",
    description: "write, read or test access for one repository on this ticket.",
    capability: "full",
    body: "setTicketRepoAccessBody",
    responses: [ok("The updated access rows."), notFound, invalid],
  },
  {
    method: "GET",
    path: "/tickets/:id/work-repos",
    tag: T.scopes,
    summary: "Execution-boundary repositories",
    description: "The repos partitioned by access, as the runner sees them.",
    capability: "read",
    responses: [ok("`{ write: [], read: [], test: [] }`."), notFound],
  },
  {
    method: "POST",
    path: "/tickets/:id/mono-fallback",
    tag: T.scopes,
    summary: "Promote a single unmapped repository to write access",
    description: noBodyNote.trim(),
    capability: "full",
    responses: [
      ok(
        "`{ applied, ticket_id, repo_id?, reason?, event_id? }` (plus deprecated camelCase twins).",
        "MonoFallback",
      ),
      notFound,
      conflict,
      invalid,
      tooLarge,
    ],
  },
  {
    method: "GET",
    path: "/tickets/:id/repo-suggestions",
    tag: T.scopes,
    summary: "Advisory scope-to-repository suggestions",
    capability: "read",
    responses: [ok("`RepoSuggestion[]`."), notFound],
  },
  {
    method: "GET",
    path: "/tickets/:id/claimability",
    tag: T.tickets,
    summary: "Readiness preview",
    capability: "read",
    responses: [ok("`{ ready, blockers, warnings }`."), notFound],
  },
  {
    method: "GET",
    path: "/tickets/:id/dependencies",
    tag: T.tickets,
    summary: "List dependencies",
    description:
      "The tickets this one waits on. For a scoped principal, a dependency on a ticket outside its scope carries its number and status with `title: null` and `outside_scope: true`.",
    capability: "read",
    responses: [ok("`TicketDependency[]`."), notFound],
  },
  {
    method: "POST",
    path: "/tickets/:id/dependencies",
    tag: T.tickets,
    summary: "Add a dependency edge",
    description:
      "A scoped principal needs the depended-on ticket in its scope too (403 `SCOPE_DENIED` otherwise).",
    capability: "full",
    body: "addTicketDependencyBody",
    responses: [created("The new edge."), notFound, conflict, invalid],
  },
  {
    method: "DELETE",
    path: "/tickets/:id/dependencies/:dependsOn",
    tag: T.tickets,
    summary: "Remove a dependency edge",
    description:
      "A scoped principal needs the depended-on ticket in its scope too (403 `SCOPE_DENIED` otherwise).",
    capability: "full",
    responses: [ok("`{ ok: true }`."), notFound],
  },
  {
    method: "GET",
    path: "/tickets/:id/repo-deliveries",
    tag: T.review,
    summary: "List per-repository deliveries",
    capability: "read",
    responses: [ok("`RepoDelivery[]`."), notFound],
  },
  {
    method: "POST",
    path: "/tickets/:id/repo-deliveries",
    tag: T.review,
    summary: "Record a per-repository delivery",
    capability: "full",
    body: "recordRepoDeliveryBody",
    responses: [created("The new `RepoDelivery`."), notFound, invalid],
  },

  // --- /decisions ------------------------------------------------------------------
  {
    method: "GET",
    path: "/decisions",
    tag: T.decisions,
    summary: "List pending decisions",
    capability: "read",
    responses: [ok("`{ decisions: Decision[] }`.")],
  },
  {
    method: "POST",
    path: "/decisions",
    tag: T.decisions,
    summary: "Create a decision",
    capability: "full",
    body: "createDecisionBody",
    responses: [created("`{ decision }`.", "DecisionEnvelope"), invalid],
  },
  {
    method: "GET",
    path: "/decisions/:id",
    tag: T.decisions,
    summary: "Get a decision",
    description: "One decision in any status — the `Location` that POST /decisions returns.",
    capability: "read",
    responses: [ok("`{ decision }`.", "DecisionEnvelope"), notFound],
  },
  {
    method: "POST",
    path: "/decisions/:id/resolve",
    tag: T.decisions,
    summary: "Resolve a decision",
    capability: "full",
    body: "resolveDecisionBody",
    responses: [ok("`{ decision }` — resolved.", "DecisionEnvelope"), notFound, conflict, invalid],
  },

  // --- /claims ------------------------------------------------------------------------
  {
    method: "GET",
    path: "/claims",
    tag: T.claims,
    summary: "List active claims",
    capability: "read",
    responses: [
      ok(
        "`{ claims: ActiveClaimView[] }` — each row carries `agent_display` (the claiming agent's display name, clock number and role).",
      ),
    ],
  },
  {
    method: "POST",
    path: "/claims/:id/revoke",
    tag: T.claims,
    summary: "Revoke a claim",
    capability: "full",
    responses: [ok("The revoked `Claim`."), notFound, conflict],
  },

  // --- /scope (Factory Map) ------------------------------------------------------------
  {
    method: "POST",
    path: "/scope/repo-suggestions",
    tag: T.scope,
    summary: "Suggest repositories for a ticket that does not exist yet",
    description:
      "Read-only despite the verb: takes the title, description and scopes and returns suggestions.",
    capability: "full",
    body: "suggestReposBody",
    responses: [ok("`RepoSuggestion[]`."), invalid],
  },
  {
    method: "GET",
    path: "/scope/unmapped-repos",
    tag: T.scope,
    summary: "Repositories mapped to no scope node",
    capability: "read",
    responses: [ok("`Repository[]`.")],
  },
  {
    method: "GET",
    path: "/scope/nodes",
    tag: T.scope,
    summary: "List scope nodes",
    capability: "read",
    responses: [ok("`ScopeNode[]`.")],
  },
  {
    method: "POST",
    path: "/scope/nodes",
    tag: T.scope,
    summary: "Create a scope node",
    capability: "full",
    body: "createScopeNodeBody",
    responses: [created("The new `ScopeNode`."), invalid],
  },
  {
    method: "GET",
    path: "/scope/nodes/:id",
    tag: T.scope,
    summary: "Scope node detail",
    capability: "read",
    responses: [ok("`ScopeNode` plus linked repositories."), notFound],
  },
  {
    method: "PATCH",
    path: "/scope/nodes/:id",
    tag: T.scope,
    summary: "Update a scope node",
    capability: "full",
    body: "updateScopeNodeBody",
    responses: [ok("The updated `ScopeNode`."), notFound, invalid],
  },
  {
    method: "DELETE",
    path: "/scope/nodes/:id",
    tag: T.scope,
    summary: "Delete a scope node",
    capability: "full",
    responses: [
      ok("`{ ok: true }`."),
      notFound,
      {
        status: 409,
        description: "The node is still in use (`SCOPE_NODE_IN_USE`).",
        content: "json",
      },
    ],
  },
  {
    method: "GET",
    path: "/scope/edges",
    tag: T.scope,
    summary: "List scope edges",
    capability: "read",
    query: { node: { description: "Only edges touching this node." } },
    responses: [ok("`{ edges: ScopeEdge[] }`.")],
  },
  {
    method: "POST",
    path: "/scope/edges",
    tag: T.scope,
    summary: "Create a scope edge",
    capability: "full",
    body: "createScopeEdgeBody",
    responses: [created("`{ edge }`."), invalid],
  },
  {
    method: "GET",
    path: "/scope/edges/:id",
    tag: T.scope,
    summary: "Get a scope edge",
    description: "The `Location` that POST /scope/edges returns.",
    capability: "read",
    responses: [ok("`{ edge }`."), notFound],
  },
  {
    method: "DELETE",
    path: "/scope/edges/:id",
    tag: T.scope,
    summary: "Delete a scope edge",
    capability: "full",
    responses: [ok("`{ edge_id, event_id }`."), notFound],
  },
  {
    method: "GET",
    path: "/scope/repos",
    tag: T.scope,
    summary: "Repositories of a node, or scopes of a repository",
    description:
      "Exactly one of `node`, `repo` or `all=1` is required. `all=1` answers `{ by_repo }`: every repository's scope nodes, keyed by repository id, in one read. A scoped principal may read `all=1` only, and gets the repositories it reaches (its repo scope, and the repos linked to its tickets).",
    capability: "read",
    query: {
      node: { description: "Scope node id: list its repositories." },
      repo: { description: "Repository id: list its scope nodes." },
      all: { description: "`1`: every repository's scope nodes, keyed by repository id." },
    },
    responses: [ok("`ScopeRepo[]`, or `{ by_repo }` with `all=1`."), invalid],
  },
  {
    method: "POST",
    path: "/scope/repos",
    tag: T.scope,
    summary: "Link a repository to a scope node",
    capability: "full",
    body: "createScopeRepoBody",
    responses: [created("`{ association }`."), invalid],
  },
  {
    method: "GET",
    path: "/scope/repos/:id",
    tag: T.scope,
    summary: "Get a scope↔repo association",
    description: "The `Location` that POST /scope/repos returns.",
    capability: "read",
    responses: [ok("`{ association }`."), notFound],
  },
  {
    method: "PATCH",
    path: "/scope/repos/:id",
    tag: T.scope,
    summary: "Update a scope-repository link",
    capability: "full",
    body: "updateScopeRepoBody",
    responses: [ok("`{ association }`."), notFound, invalid],
  },
  {
    method: "DELETE",
    path: "/scope/repos/:id",
    tag: T.scope,
    summary: "Unlink a repository from a scope node",
    capability: "full",
    responses: [ok("`{ association_id, event_id }`."), notFound],
  },

  // --- /plan-sessions ----------------------------------------------------------------------
  {
    method: "POST",
    path: "/plan-sessions",
    tag: T.plan,
    summary: "Start a plan session",
    description: `Archives the currently active session.${noBodyNote}`,
    capability: "full",
    responses: [created("The new `PlanSession`."), invalid, tooLarge],
  },
  {
    method: "GET",
    path: "/plan-sessions",
    tag: T.plan,
    summary: "List plan sessions",
    capability: "read",
    query: "planSessionListQuery",
    responses: [ok("`PlanSession[]`."), invalid],
  },
  {
    method: "GET",
    path: "/plan-sessions/active",
    tag: T.plan,
    summary: "The active plan session",
    capability: "read",
    responses: [ok("`PlanSession | null`.")],
  },
  {
    method: "GET",
    path: "/plan-sessions/:id",
    tag: T.plan,
    summary: "Plan session detail",
    capability: "read",
    responses: [ok("`PlanSession`."), notFound],
  },
  {
    method: "POST",
    path: "/plan-sessions/:id/turns",
    tag: T.plan,
    summary: "Append a turn",
    description: "Optionally updates the brief and the plan.",
    capability: "full",
    body: "planSessionTurnBody",
    responses: [ok("The updated `PlanSession`."), notFound, invalid],
  },
  {
    method: "POST",
    path: "/plan-sessions/:id/archive",
    tag: T.plan,
    summary: "Archive a plan session",
    capability: "full",
    body: "planSessionArchiveBody",
    responses: [ok("The archived `PlanSession`."), notFound, invalid],
  },

  // --- /epics, /specs -----------------------------------------------------------------------------
  {
    method: "POST",
    path: "/epics",
    tag: T.epics,
    summary: "Create an epic",
    description: "Atomically creates the epic scope node and its dependency-ordered draft tickets.",
    capability: "full",
    body: "createEpicBody",
    responses: [
      created(
        "`{ epic_node_id, ticket_numbers, deferred_repo_links, acceptance_ticket_number, agreed_requirements, testable_tickets }` (`testable_tickets`: implementation tickets created testable, because the tester lane is on or the plan said so); Location is the scope node.",
      ),
      invalid,
    ],
  },
  {
    method: "POST",
    path: "/specs",
    tag: T.epics,
    summary: "Create a draft spec",
    capability: "full",
    body: "createSpecBody",
    responses: [created("The new `Spec`."), invalid],
  },
  {
    method: "GET",
    path: "/specs",
    tag: T.epics,
    summary: "List specs",
    capability: "read",
    query: "specListQuery",
    responses: [ok("`Spec[]`, newest first."), invalid],
  },
  {
    method: "GET",
    path: "/specs/:id",
    tag: T.epics,
    summary: "Spec detail",
    capability: "read",
    responses: [ok("`Spec`."), notFound],
  },
  {
    method: "PATCH",
    path: "/specs/:id",
    tag: T.epics,
    summary: "Replace a draft spec's clauses",
    capability: "full",
    body: "updateSpecClausesBody",
    responses: [ok("The updated `Spec`."), notFound, conflict, invalid],
  },
  {
    method: "POST",
    path: "/specs/:id/freeze",
    tag: T.epics,
    summary: "Freeze a spec",
    description: "draft → frozen; frozen clauses seed the memory store.",
    capability: "full",
    responses: [ok("The frozen `Spec`."), notFound, conflict],
  },
  {
    method: "GET",
    path: "/specs/:id/coverage",
    tag: T.epics,
    summary: "Clause-to-AC traceability",
    capability: "read",
    responses: [ok("`SpecCoverage`."), notFound],
  },

  {
    method: "GET",
    path: "/research",
    tag: T.epics,
    summary: "List research runs",
    description:
      "Research runs in front of the spec step (backlog 69), newest first; `?plan_session=<id>` gives that Plan a build session's run. A scoped principal is refused (a factory-wide read).",
    capability: "read",
    responses: [
      ok(
        "`{ research: ResearchRun[] }`; every fetched / opinion / unsupported mark is computed from the run's log.",
      ),
    ],
  },
  {
    method: "GET",
    path: "/research/availability",
    tag: T.epics,
    summary: "Can a research run start here now",
    description:
      "`{ available, reason }`: a research run is a paid launch (needs a dollar cap) that runs only inside an OS sandbox. The dashboard's checkbox reads it.",
    capability: "read",
    responses: [ok("`{ available: boolean, reason: string | null }`.")],
  },
  {
    method: "POST",
    path: "/research",
    tag: T.epics,
    summary: "Start a research run (a person's act)",
    description:
      "Stores the run `running` and starts the web-only research agent in the background; poll `GET /research/:id`. With a `plan_session_id` that already has a run, that run is returned (`200`, `started: false`): never a second paid run. Refused (409) without a dollar cap or a usable sandbox, to agents and the system, to read tokens and to scoped principals.",
    capability: "full",
    body: "startResearchBody",
    responses: [
      accepted("`{ research: ResearchRun, started: true }`."),
      ok("`{ research, started: false }` (the session's run)."),
      conflict,
      invalid,
      forbidden,
    ],
  },
  {
    method: "GET",
    path: "/research/:id",
    tag: T.epics,
    summary: "Research run detail",
    capability: "read",
    responses: [ok("`{ research: ResearchRun }`."), notFound],
  },
  {
    method: "PATCH",
    path: "/research/:id",
    tag: T.epics,
    summary: "Edit a research run's features and open questions (a person's act)",
    description:
      "The whole feature list (keep or drop, reword, re-rank, a feature with no known id is the person's own) and/or which open questions are kept. Only a finished run with no spec drafted from it.",
    capability: "full",
    body: "editResearchBody",
    responses: [ok("`{ research: ResearchRun }`."), notFound, conflict, invalid, forbidden],
  },
  {
    method: "POST",
    path: "/research/:id/draft-spec",
    tag: T.epics,
    summary: "Draft a spec from what was kept (a person's act; no model call)",
    description:
      "Kept must and should features become requirement clauses, a kept wont a non-goal, a kept open question a decision; each clause id names its research item. Findings and sources are never carried. The spec is a draft: edit and freeze it as any other.",
    capability: "full",
    responses: [
      created("`{ spec: Spec, research: ResearchRun }`; Location is the spec."),
      notFound,
      conflict,
      forbidden,
    ],
  },
  {
    method: "POST",
    path: "/research/:id/discard",
    tag: T.epics,
    summary: "Discard a research run (a person's act)",
    capability: "full",
    responses: [ok("`{ research: ResearchRun }`."), notFound, forbidden],
  },

  // --- agents / repositories / repos ----------------------------------------------------------------
  {
    method: "GET",
    path: "/agents",
    tag: T.repos,
    summary: "List agents",
    capability: "read",
    responses: [
      ok(
        "`{ agents: Agent[] }`, each with `agent_display`. `display_name` here is the label the agent registered with; the operator-chosen name is `agent_display.display_name`.",
      ),
    ],
  },
  {
    method: "GET",
    path: "/repositories",
    tag: T.repos,
    summary: "List repositories",
    capability: "read",
    query: {
      hidden: {
        description: "`1`/`true` includes hidden repositories; `only` lists just them.",
        schema: { type: "string", enum: ["1", "true", "only"] },
      },
    },
    responses: [ok("`Repository[]` (hidden excluded by default).")],
  },
  {
    method: "POST",
    path: "/repos/onboard",
    tag: T.repos,
    summary: "Onboard a repository",
    description:
      "Spawns the configured onboarding command for the path or registered repo. A directory that is a filesystem root, the home directory, a bare repository, or outside any git checkout (a symlink is followed) is refused with a 422 that says why, and no run starts.",
    capability: "full",
    body: "onboardRepoBody",
    responses: [
      accepted("`{ run }`: the tracked onboarding run."),
      invalid,
      {
        status: 503,
        description: "No onboarding command configured (`NOT_CONFIGURED`).",
        content: "json",
      },
    ],
  },
  {
    method: "GET",
    path: "/repos/:id/scopes",
    tag: T.repos,
    summary: "Scope nodes a repository belongs to",
    capability: "read",
    responses: [ok("`ScopeNode[]`."), notFound],
  },
  {
    method: "POST",
    path: "/repos/:id/hidden",
    tag: T.repos,
    summary: "Hide or unhide a repository",
    capability: "full",
    body: "setRepoHiddenBody",
    responses: [ok("The updated `Repository`."), notFound, invalid],
  },
  {
    method: "POST",
    path: "/repos/:id/default-branch",
    tag: T.repos,
    summary: "Set the default branch",
    capability: "full",
    body: "setRepoDefaultBranchBody",
    responses: [ok("The updated `Repository`."), notFound, invalid],
  },
  {
    method: "POST",
    path: "/repos/:id/commands",
    tag: T.repos,
    summary: "Set the Definition-of-Done gate commands",
    description:
      "The test and lint commands the runner executes as Definition-of-Done gates in the delivery worktree, and the coverage command the idle coverage scan runs (coverage is not a Definition-of-Done gate).",
    capability: "full",
    body: "setRepoCommandsBody",
    responses: [ok("The updated `Repository`."), notFound, invalid],
  },

  // --- runner actions ------------------------------------------------------------------------------------
  {
    method: "POST",
    path: "/product-owner/runs",
    tag: T.work,
    summary: "Run the product owner",
    description:
      "Spawns a headless product-owner run for a repository or a scope node (fans out to at most 10 repositories).",
    capability: "full",
    body: "runProductOwnerBody",
    responses: [
      accepted("`{ runs }`."),
      invalid,
      {
        status: 503,
        description: "No product-owner command configured (`NOT_CONFIGURED`).",
        content: "json",
      },
    ],
  },
  {
    method: "POST",
    path: "/plan-build",
    tag: T.work,
    summary: "One decompose turn",
    description: "Returns `{ phase: clarify | plan | error }`. Proposes only; creates nothing.",
    capability: "full",
    body: "planBuildBody",
    responses: [ok("`PlanBuildResult`."), invalid],
  },
  {
    method: "POST",
    path: "/spec-build",
    tag: T.work,
    summary: "One spec-author turn",
    description: "Returns `{ phase: clarify | spec | error }`.",
    capability: "full",
    body: "specBuildBody",
    responses: [ok("`SpecBuildResult`."), invalid],
  },
  {
    method: "POST",
    path: "/poll-work",
    tag: T.work,
    summary: "Fire one factory tick",
    description:
      "Runs the configured tick command only when a tick has work (`pending` counts it by lane) and the runner would not refuse it. A live poll with no dollar cap (neither `GAFFER_DAILY_BUDGET_USD` nor `GAFFER_BUDGET_USD` positive, no `GAFFER_ALLOW_UNCAPPED=1`) is refused before anything is spawned. A run the runner refuses after it started (a cap reached) ends `failed` with `detail` `refused: <reason>`.",
    capability: "full",
    responses: [
      accepted("`{ polled: true, readyCount, pending, run }`."),
      {
        status: 200,
        description:
          "`{ polled: false, reason, readyCount, pending }` — `reason` is `no_ready_work` (nothing for a tick to do) or `no_budget_cap` (with `message`, the runner's fix).",
        content: "json",
      },
      {
        status: 503,
        description: "No tick command configured (`NOT_CONFIGURED`).",
        content: "json",
      },
    ],
  },
];

const MEDIA: Record<NonNullable<ResponseSpec["content"]>, string> = {
  json: "application/json",
  text: "text/plain",
  markdown: "text/markdown",
  sse: "text/event-stream",
  html: "text/html",
};

const ERROR_SCHEMA_NAME = "ErrorBody";

function isZod(v: unknown): v is ZodType {
  return typeof v === "object" && v !== null && "_zod" in (v as object);
}

/** `/tickets/:id/scopes/:nodeId` → `/tickets/{id}/scopes/{nodeId}` + the param names. */
export function toOpenApiPath(path: string): { path: string; params: string[] } {
  const params: string[] = [];
  const converted = path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_m, name: string) => {
    params.push(name);
    return `{${name}}`;
  });
  return { path: converted, params };
}

export function operationIdFor(e: EndpointSpec): string {
  if (e.operationId) return e.operationId;
  const words = e.path
    .replace(/^\//, "")
    .split("/")
    .map((seg) => (seg.startsWith(":") ? `by${seg.charAt(1).toUpperCase()}${seg.slice(2)}` : seg))
    .join("-")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  return [e.method.toLowerCase(), ...words.map((w) => w.charAt(0).toUpperCase() + w.slice(1))].join(
    "",
  );
}

const PARAM_DESCRIPTIONS: Record<string, string> = {
  id: "Resource id. Ticket routes also accept the ticket number; principal routes also accept the name.",
  nodeId: "Scope node id.",
  dependsOn: "Id or number of the ticket depended on.",
  repo: "Repository name or id.",
};

/** Build the OpenAPI 3.1 document. Deterministic: same code → byte-identical JSON. */
export function buildOpenApiDocument(): Record<string, unknown> {
  const schemas: Record<string, JsonSchema> = {};
  const useSchema = (name: keyof typeof S): string => {
    const z = (S as Record<string, unknown>)[name as string];
    if (!isZod(z))
      throw new Error(`openapi: ${String(name)} is not a zod schema export of api/schemas.ts`);
    if (!schemas[name as string]) schemas[name as string] = zodToJsonSchema(z, String(name));
    return name as string;
  };
  // Response schemas nested inside others that are components in their own right
  // (rendered as `$ref`s wherever they appear).
  const sharedRefs = new Map<ZodType, string>(
    R.SHARED_RESPONSE_COMPONENTS.map((n) => [R[n] as ZodType, n]),
  );
  const useResponseSchema = (name: keyof typeof R): string => {
    const z = R[name];
    if (!isZod(z))
      throw new Error(`openapi: ${String(name)} is not a zod schema export of responses.ts`);
    if (!schemas[name]) {
      const { schema, used } = zodToJsonSchemaWithRefs(z, String(name), sharedRefs);
      schemas[name] = schema;
      for (const u of used) useResponseSchema(u as keyof typeof R);
    }
    return name;
  };
  schemas[ERROR_SCHEMA_NAME] = {
    type: "object",
    required: ["error"],
    properties: {
      error: {
        type: "object",
        required: ["code", "message"],
        properties: {
          code: {
            type: "string",
            description:
              "Stable machine code, e.g. `NOT_FOUND`, `VALIDATION_ERROR`, `ILLEGAL_TRANSITION`, `READ_ONLY_TOKEN`.",
          },
          message: { type: "string" },
          details: { type: "object", additionalProperties: true },
        },
      },
    },
  };

  const paths: Record<string, Record<string, unknown>> = {};
  const tagSet = new Set<string>();
  for (const e of ENDPOINTS) {
    const { path, params } = toOpenApiPath(e.path);
    tagSet.add(e.tag);
    const parameters: unknown[] = params.map((name) => ({
      name,
      in: "path",
      required: true,
      schema: { type: "string" },
      description: PARAM_DESCRIPTIONS[name] ?? `${name}.`,
    }));
    if (typeof e.query === "string") {
      const qs = zodToJsonSchema((S as Record<string, unknown>)[e.query] as ZodType, e.query);
      const props = (qs.properties ?? {}) as Record<string, JsonSchema>;
      const required = new Set((qs.required as string[] | undefined) ?? []);
      for (const [name, schema] of Object.entries(props)) {
        const { description, ...rest } = schema;
        parameters.push({
          name,
          in: "query",
          required: required.has(name),
          schema: rest,
          ...(description ? { description } : {}),
        });
      }
    } else if (e.query) {
      for (const [name, q] of Object.entries(e.query)) {
        parameters.push({
          name,
          in: "query",
          required: q.required ?? false,
          schema: q.schema ?? { type: "string" },
          description: q.description,
        });
      }
    }
    const responses: Record<string, unknown> = {};
    for (const r of e.responses) {
      const key = String(r.status);
      const entry: Record<string, unknown> = { description: r.description };
      if (r.content) {
        const media = MEDIA[r.content];
        const schema: JsonSchema =
          r.status >= 400
            ? { $ref: `#/components/schemas/${ERROR_SCHEMA_NAME}` }
            : r.schema
              ? { $ref: `#/components/schemas/${useResponseSchema(r.schema)}` }
              : r.content === "json"
                ? { type: "object" }
                : { type: "string" };
        entry.content = { [media]: { schema } };
      }
      if (responses[key]) {
        // Two media types on one status (e.g. the dossier's JSON + markdown): merge content.
        const prev = responses[key] as { description: string; content?: Record<string, unknown> };
        prev.description = `${prev.description} ${r.description}`.trim();
        prev.content = {
          ...(prev.content ?? {}),
          ...((entry.content as Record<string, unknown>) ?? {}),
        };
        continue;
      }
      responses[key] = entry;
    }
    if (e.body && !responses["413"]) {
      responses["413"] = {
        description: tooLarge.description,
        content: {
          "application/json": { schema: { $ref: `#/components/schemas/${ERROR_SCHEMA_NAME}` } },
        },
      };
    }
    if (e.capability !== "public") {
      responses["401"] = {
        description: "Missing or unknown bearer token (`UNAUTHORIZED`).",
        content: {
          "application/json": { schema: { $ref: `#/components/schemas/${ERROR_SCHEMA_NAME}` } },
        },
      };
      // An operation's own 403 (e.g. PRINCIPAL_ADMIN_REQUIRED) is kept and the
      // auth-gate reasons appended, never overwritten.
      const own403 = (responses["403"] as { description?: string } | undefined)?.description;
      // PRINCIPAL SCOPES: any data route may refuse a scoped (or non-admin) principal.
      const scope403 =
        " A named principal acted outside its scope (`SCOPE_DENIED`: `details.scope` names its repos and tickets, `details.reason` is `outside_repo_scope`, `outside_ticket_scope`, `no_repos`, `factory_wide` or `admin_required`, with `details.ticket`, `details.outside_repos` or `details.required` saying what put it outside).";
      const gate403 =
        (e.capability === "full"
          ? "The read-scoped token was used on a mutating route (`READ_ONLY_TOKEN`), or the Host/Origin is not permitted (`FORBIDDEN_HOST`)."
          : "The Host/Origin is not permitted for a token-less request (`FORBIDDEN_HOST`).") +
        scope403;
      responses["403"] = {
        description: own403 ? `${own403} ${gate403}` : gate403,
        content: {
          "application/json": { schema: { $ref: `#/components/schemas/${ERROR_SCHEMA_NAME}` } },
        },
      };
    }
    const op: Record<string, unknown> = {
      operationId: operationIdFor(e),
      tags: [e.tag],
      summary: e.summary,
      ...(e.description ? { description: e.description } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(e.body
        ? {
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: { $ref: `#/components/schemas/${useSchema(e.body)}` },
                },
              },
            },
          }
        : {}),
      responses: Object.fromEntries(
        Object.entries(responses).sort(([a], [b]) => Number(a) - Number(b)),
      ),
      security: e.capability === "public" ? [] : [{ bearerAuth: [] }],
      "x-capability": e.capability,
    };
    paths[path] ??= {};
    paths[path][e.method.toLowerCase()] = op;
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "Gaffer dispatch API",
      version: VERSION,
      description:
        "The control plane's REST surface: tickets and their gates, the Factory Map scope graph, plan sessions, epics and specs, repositories, runner actions, configuration, read models and the live event stream.\n\n" +
        "**Authentication.** Every data route requires `Authorization: Bearer <token>`. Two credentials exist: the **full** token (`DISPATCH_API_TOKEN`, or `$GAFFER_DATA/dashboard-token`) and a **read-scoped** token derived from it one-way (`dispatch-api print-read-token`) that may call GET routes only; a mutating call with the read token is refused with 403 `READ_ONLY_TOKEN`. Each operation's `x-capability` says which it needs (`public`, `read`, `full`). Token-less requests are also subject to a Host/Origin check (403 `FORBIDDEN_HOST`).\n\n" +
        "**Errors** are `{ error: { code, message, details? } }` with a stable `code`; 422 is validation, 409 a state-machine or claim conflict, 404 an unknown resource, and 503 `DB_BUSY` (with `Retry-After`) means another process held the database's write lock past the busy timeout: retry.\n\n" +
        "**Actors.** A request acts as the principal its token names (`GET /api/whoami`), or as the single `dispatch-api` operator for the shared token. A principal may be scoped to repositories and tickets (`repos`, `tickets` on POST /api/principals): it then sees only those tickets and every other read or write is refused with 403 `SCOPE_DENIED`; repository-level writes (repo settings, onboarding, a ticket's repo access, settings) need an `admin` principal. The main ticket, gate, decision and principal operations carry response schemas; the read models are described by the TypeScript view type they serialise (named in each description).",
    },
    servers: [{ url: "http://127.0.0.1:8787", description: "Default local dashboard bind." }],
    tags: [...tagSet].sort().map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "The full token, or the derived read-scoped token for GET routes.",
        },
      },
      schemas: Object.fromEntries(Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b))),
    },
  };
}
