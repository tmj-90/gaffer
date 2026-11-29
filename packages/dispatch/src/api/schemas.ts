import { z } from "zod";
import { ACCEPTANCE_PROFILES } from "../domain/acceptanceProfile.js";
import { HOST_CAPABILITIES } from "../domain/hostCapabilities.js";

// Validation errors keep their zod 3 codes, fields and messages (see the module).
import "../util/zod3Compat.js";

import {
  acText,
  agreedRequirementInput,
  checkCommandText,
  editAcInput,
  editTicketInput,
  GIT_REF_SAFE,
  GIT_REF_SAFE_MESSAGE,
  PR_URL_SAFE,
  PR_URL_SAFE_MESSAGE,
  ticketTitleText,
} from "../domain/schemas.js";
import {
  RISK_LEVELS,
  SCOPE_EDGE_RELATIONS,
  SCOPE_NODE_TYPES,
  SCOPE_REPO_ACCESS,
  SCOPE_REPO_RELATIONS,
  SPEC_CLAUSE_KINDS,
  SPEC_STATUSES,
  TICKET_REPO_ACCESS,
  TICKET_REPO_RELATIONS,
  TICKET_REPO_DELIVERY_STATUSES,
  TICKET_REPO_SOURCES,
  TICKET_SCOPE_RELATIONS,
  TICKET_STATUSES,
  REOPEN_FOR_REVIEW_CAUSES,
} from "../domain/types.js";
import { REPLAY_STATES } from "../util/contractHash.js";

/**
 * Zod schemas for the HTTP request bodies + query parameters. These validate the
 * untrusted JSON at the API boundary before any value reaches the facade — the
 * facade re-validates its own inputs, so this layer focuses on shaping the
 * request and producing 422s for malformed payloads.
 */

/**
 * One repo attached to a ticket at create time, with the access level the agent
 * gets there. `access` defaults to `write` so a bare repo id is treated as a
 * write target (the common single-repo case). `none` is intentionally excluded —
 * a "don't touch" outcome is the absence of an attachment, not an attachment.
 */
export const createTicketRepo = z.object({
  repo_id: z.string().trim().min(1).max(200),
  access: z.enum(["write", "read", "test"]).default("write"),
});
export type CreateTicketRepo = z.infer<typeof createTicketRepo>;

export const createTicketBody = z.object({
  title: ticketTitleText,
  description: z.string().max(20_000).optional(),
  priority: z.number().int().min(0).max(1_000).optional(),
  risk_level: z.enum(RISK_LEVELS).optional(),
  policy_pack: z.enum(["solo_loose", "team_light", "factory_strict", "regulated"]).optional(),
  source: z.string().max(200).optional(),
  /** Legacy single primary repo (kept for back-compat with older callers). */
  repo: z.string().max(200).optional(),
  /**
   * Feature A: one or more repos to attach, each with an access level. Applied
   * via setTicketRepoAccess after the ticket exists, so the ticket comes out of
   * create with a real execution boundary (write/read/test) rather than no repo.
   */
  repoIds: z.array(createTicketRepo).max(100).optional(),
  /** Feature A: scope node(s) to link to the ticket (the first is primary). */
  scopeNodeIds: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
});
export type CreateTicketBody = z.infer<typeof createTicketBody>;

/**
 * Body for POST /product-owner/runs. The run targets EITHER a single repo
 * (repo-level) OR a scope node (node-level, expanded server-side to that node's
 * repos). Both are optional and mutually exclusive; an empty body runs with no
 * explicit target (the pre-existing behaviour).
 */
export const runProductOwnerBody = z
  .object({
    repo: z.string().trim().min(1).max(200).optional(),
    scopeNodeId: z.string().trim().min(1).max(200).optional(),
  })
  .refine((v) => !(v.repo !== undefined && v.scopeNodeId !== undefined), {
    error: "Provide either repo (repo-level) or scopeNodeId (node-level), not both.",
  });
export type RunProductOwnerBody = z.infer<typeof runProductOwnerBody>;

/** Body for POST /repos/:id/hidden — toggle a repo's hidden flag (WG-006). */
export const setRepoHiddenBody = z.object({
  hidden: z.boolean(),
});
export type SetRepoHiddenBody = z.infer<typeof setRepoHiddenBody>;

/** Body for POST /repos/:id/default-branch — set the base branch deliveries
 *  branch off. Same GIT_REF_SAFE validation the service enforces. */
export const setRepoDefaultBranchBody = z.object({
  default_branch: z.string().trim().min(1).max(200),
});
export type SetRepoDefaultBranchBody = z.infer<typeof setRepoDefaultBranchBody>;

const gateCommandBody = z.string().trim().max(500).nullable().optional();
export const setRepoCommandsBody = z.object({
  test_command: gateCommandBody,
  lint_command: gateCommandBody,
  coverage_command: gateCommandBody,
});
export type SetRepoCommandsBody = z.infer<typeof setRepoCommandsBody>;

/**
 * Body for POST /repos/onboard — kick off onboarding for a repo. `repo` is EITHER
 * a registered repo id/name OR a local filesystem path; the onboard command
 * resolves which it is. We only shape + sanitise the string here:
 *  - non-empty after trim (an empty target is meaningless);
 *  - length-capped;
 *  - rejects NUL and newline/control bytes (an argv/path-injection guard — the
 *    value rides in the child ENV, never a shell, but a control byte in a path is
 *    never legitimate and could confuse a downstream parser).
 * Path traversal itself is NOT a 422: a relative or `..`-containing path can be a
 * legitimate onboard target; the onboard command owns where it may read.
 */
export const onboardRepoBody = z.object({
  repo: z
    .string()
    .trim()
    .min(1, "A repo id/name or path is required to onboard.")
    .max(1_000)
    // eslint-disable-next-line no-control-regex -- explicit control-byte guard (NUL/newline/etc.).
    .refine((v) => !/[\x00-\x1f]/.test(v), {
      error: "Repo target must not contain control characters.",
    }),
});
export type OnboardRepoBody = z.infer<typeof onboardRepoBody>;

export const addAcBody = z.object({
  text: acText,
  verification_method: z.string().max(500).optional(),
  evidence_required: z.boolean().optional(),
  /** MACHINE-CHECKABLE AC: shell command the runner executes to verify this AC. */
  check_command: checkCommandText.optional(),
});
export type AddAcBody = z.infer<typeof addAcBody>;

/**
 * Body for PATCH /tickets/:id (cli-wg/F-02): any of title, description, policy_pack,
 * priority (at least one). The contract fields are refused (409 CONTRACT_FROZEN)
 * from claimed on.
 */
export const editTicketBody = editTicketInput;
export type EditTicketBody = z.infer<typeof editTicketBody>;

/**
 * Body for PATCH /tickets/:id/acceptance-criteria/:acId (cli-wg/F-02): any of text,
 * verification_method, check_command (null clears the check). The criterion goes
 * back to pending.
 */
export const editAcBody = editAcInput;
export type EditAcBody = z.infer<typeof editAcBody>;

/**
 * Body for POST /tickets/:id/review/reject. `to` is the rejection target:
 *  - `refining` (default in the UI) — send back for rework (a human triages first);
 *  - `ready` — legacy skip-triage rework;
 *  - `cancelled` — abandon to the won't-do bucket in one step.
 * In every case the ticket's acceptance criteria are reset to not-satisfied.
 */
/**
 * Body for POST /tickets/:id/review/approve — the commit(s) the reviewer SAW. The Review
 * view sends one entry per write repo from the diff endpoint's `repoId` + `headSha`; the
 * server refuses (409, details.reason `stale_revision`) when any branch head moved since,
 * so an approval can never cover a commit nobody looked at.
 */
export const approveReviewBody = z.object({
  commits: z
    .array(
      z.object({
        /** Repo id or name; omit for a single-repo ticket. */
        repo: z.string().trim().min(1).max(500).optional(),
        sha: z
          .string()
          .trim()
          .regex(/^[0-9a-fA-F]{40}$|^[0-9a-fA-F]{64}$/, "sha must be a full git commit id"),
      }),
    )
    .max(100)
    .optional(),
});
export type ApproveReviewBody = z.infer<typeof approveReviewBody>;

export const rejectReviewBody = z.object({
  to: z.enum(["ready", "refining", "cancelled"]),
  reason: z.string().trim().min(1).max(20_000),
  /**
   * Opt-in: also capture this rejection reason as a lore DRAFT (human-gated, lands in the
   * memory review queue — never auto-approved). Off unless the reviewer ticks the box.
   */
  captureLore: z.boolean().optional(),
});
export type RejectReviewBody = z.infer<typeof rejectReviewBody>;

/**
 * REVIEW COMMENTS (A1). Body for POST /tickets/:id/review/comments: a comment on a diff
 * line (`path` + `line`, `side` new by default), a file (`path` only) or the whole change
 * (neither). `repo` names the write repository (id or name; the only one by default).
 * `commit` is the head the reviewer saw (the diff's `headSha`): the anchor is read from it.
 */
export const createReviewCommentBody = z.object({
  body: z.string().trim().min(1).max(20_000),
  severity: z.enum(["must_fix", "consider"]).optional(),
  repo: z.string().trim().min(1).max(200).optional(),
  path: z.string().trim().min(1).max(4096).optional(),
  line: z.number().int().positive().optional(),
  side: z.enum(["new", "old"]).optional(),
  commit: z
    .string()
    .regex(/^[0-9a-fA-F]{40}$|^[0-9a-fA-F]{64}$/, "a full commit id")
    .optional(),
});
export type CreateReviewCommentBody = z.infer<typeof createReviewCommentBody>;

/** Body for POST /tickets/:id/review/comments/:cid/(resolve|reopen|withdraw): no fields. */
export const reviewCommentStateBody = z.object({});

/** Query for GET /tickets/:id/review/comments. */
export const reviewCommentsQuery = z.object({
  open: z.enum(["0", "1", "true", "false"]).optional().describe("`1`: only the open comments."),
  anchors: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .describe(
      "`1`: add each comment's git-derived `anchor_state` against the head now (runs git).",
    ),
});

/**
 * FIX THESE (A2). Body for POST /tickets/:id/review/fix: send the ticket back with its open
 * must-fix comments (all of them, or `comment_ids`) as numbered requirements. `to` is
 * Refining unless Ready is asked for explicitly.
 */
export const fixTheseBody = z.object({
  comment_ids: z.array(z.string().trim().min(6).max(64)).max(200).optional(),
  to: z.enum(["refining", "ready"]).optional(),
});
export type FixTheseBody = z.infer<typeof fixTheseBody>;

/**
 * Body for POST /tickets/:id/wont-do — mark a ticket terminal "won't do"
 * (`cancelled` bucket). A reason is required so the abandonment is auditable.
 */
export const wontDoBody = z.object({
  reason: z.string().trim().min(1).max(20_000),
});
export type WontDoBody = z.infer<typeof wontDoBody>;

/**
 * PAUSE-ON-CAP bodies. POST /tickets/:id/continue takes no fields (the dashboard
 * Continue button just signals "resume this"); POST /tickets/:id/stop carries an
 * optional reason for the audit trail.
 */
export const continuePausedBody = z.object({});
export type ContinuePausedBody = z.infer<typeof continuePausedBody>;

/**
 * TRACK-2b bodies. POST /tickets/:id/human-claim ("I'll do this by hand") and
 * /tickets/:id/human-release (hand back) both take no fields — the ticket id in the
 * path plus the API's human actor are all that's needed. Shared empty (stripping)
 * schema so unexpected fields are dropped rather than 422'ing the action.
 */
export const humanClaimBody = z.object({});
export type HumanClaimBody = z.infer<typeof humanClaimBody>;

export const stopPausedBody = z.object({
  reason: z.string().trim().min(1).max(20_000).optional(),
});
export type StopPausedBody = z.infer<typeof stopPausedBody>;

/**
 * BBT-001 bodies. POST /tickets/:id/testable sets the testing-lane eligibility
 * flag; POST /tickets/:id/test-contract records the testing handover; POST
 * /tickets/:id/tester records a tester verdict (pass/fail) from the dashboard.
 */
export const setTestableBody = z.object({
  can_be_tested: z.boolean(),
});
export type SetTestableBody = z.infer<typeof setTestableBody>;

/**
 * GATE INTEGRITY: POST /tickets/:id/allow-test-changes — a human allows (true) or
 * withdraws (false) this ticket's allowance to change its tests, with an optional reason
 * recorded on the event.
 */
export const allowTestChangesBody = z.object({
  allow_test_changes: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});
export type AllowTestChangesBody = z.infer<typeof allowTestChangesBody>;

// REVIEW TELEMETRY: a person opened the ticket in Review (once per round) or opened a
// raw log / the evidence in full / the full diff. `round_entered_at` is the round the
// viewer saw (the server records nothing for another round); optional.
export const reviewOpenedBody = z.object({
  round_entered_at: z.string().trim().min(1).max(40).optional(),
});
export type ReviewOpenedBody = z.infer<typeof reviewOpenedBody>;

export const reviewRawOpenedBody = z.object({
  what: z.enum(["run_log", "evidence", "full_diff"]),
  round_entered_at: z.string().trim().min(1).max(40).optional(),
});
export type ReviewRawOpenedBody = z.infer<typeof reviewRawOpenedBody>;

/** ESCAPED DEFECTS (MF5): link this ticket to the accepted change it regresses (or withdraw). */
export const regressionOfBody = z.object({
  of: z.string().trim().min(1).max(80),
  note: z.string().max(2_000).optional(),
  withdraw: z.boolean().optional(),
});
export type RegressionOfBody = z.infer<typeof regressionOfBody>;

/** POST-MERGE FINDINGS: what went wrong on a done ticket (the service validates the rest). */
export const addFindingBody = z.object({
  text: z.string().max(4_000),
  category: z
    .enum(["missed_requirement", "wrong_assumption", "test_gap", "convention", "other"])
    .nullable()
    .optional(),
  paths: z.array(z.string().max(500)).max(50).optional(),
  criteria: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
});
export type AddFindingBody = z.infer<typeof addFindingBody>;

export const withdrawFindingBody = z.object({
  reason: z.string().max(1_000),
});
export type WithdrawFindingBody = z.infer<typeof withdrawFindingBody>;

/**
 * Open a fix ticket: optionally what the confirm said the regression link would do
 * (`steps_down` from the GET). When given and the act would now do otherwise (a step-down
 * lifted, the policy changed), nothing is opened (409) and the confirm asks again.
 */
export const openFixTicketBody = z
  .object({
    expect_steps_down: z.boolean().optional(),
  })
  .strict();
export type OpenFixTicketBody = z.infer<typeof openFixTicketBody>;

export const setTestContractBody = z.object({
  changed_surfaces: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  runtime_deps: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  env_vars: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  run_command: z.string().trim().max(2_000).default(""),
  harness_ready: z.boolean().default(false),
  /** The acceptance profile name (kept when absent); its spec is set on /acceptance-profile. */
  profile: z.enum(ACCEPTANCE_PROFILES).optional(),
  /** The host capabilities the proof needs (closed list: browser); absent keeps the current list. */
  needs: z
    .array(z.enum(HOST_CAPABILITIES))
    .max(HOST_CAPABILITIES.length * 2)
    .optional(),
});
export type SetTestContractBody = z.infer<typeof setTestContractBody>;

/**
 * ACCEPTANCE PROFILE: how the tester's PASS is proven, and the commands the runner runs
 * for it (cli: `{cases:[{argv, expect}]}`, api: `{boot_argv, health_path, probes:[...]}`).
 * The spec is checked against the profile's schema server side.
 */
export const acceptanceProfileBody = z.object({
  profile: z.enum(ACCEPTANCE_PROFILES),
  spec: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type AcceptanceProfileBody = z.infer<typeof acceptanceProfileBody>;

export const testerVerdictBody = z.object({
  verdict: z.enum(["pass", "fail"]),
  summary: z.string().trim().min(1).max(20_000),
  uri: z.string().trim().min(1).max(2_000).optional(),
  /** fail only: where the FAIL lands below the retry cap (default refining = hold for a human). */
  to: z.enum(["refining", "ready"]).optional(),
  /**
   * The ACCEPTANCE binding an automated tester sends with its verdict: the commit it
   * tested, the sha256 of the contract it read, and its clean-replay outcome. Required
   * for a non-human PASS on an acceptance ticket (else 422 BINDING_REQUIRED); a hash
   * that no longer matches the contract on record is a 409 CONTRACT_MISMATCH.
   */
  tested_commit: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/i)
    .optional(),
  contract_hash: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
  replay: z.enum(REPLAY_STATES).optional(),
  /** The runner's acceptance evidence row, for a ticket with an acceptance profile. */
  acceptance_evidence: z.string().trim().min(1).max(200).optional(),
  /**
   * A person's waiver (pass, a human or admin principal): the criteria it waives, by
   * position (1 = the first) or id. Default: every criterion of the ticket.
   */
  criteria: z.array(z.string().trim().min(1).max(64)).max(200).optional(),
  /**
   * The testing round the verdict was made in (the id of the ticket's entry into
   * in_testing that the tester started in). A verdict for a round that is no longer the
   * current one is a 409 STALE_VERDICT and is kept as stale evidence.
   */
  round: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,64}$/)
    .optional(),
});
export type TesterVerdictBody = z.infer<typeof testerVerdictBody>;

/**
 * Body for POST /tickets/:id/reopen — pull a won't-do (cancelled) ticket back into
 * the pipeline. Defaults to `refining` (triage first); `draft` for a clean restart.
 */
export const reopenWontDoBody = z.object({
  to: z.enum(["refining", "draft"]).default("refining"),
});
export type ReopenWontDoBody = z.infer<typeof reopenWontDoBody>;

/**
 * Body for POST /tickets/:id/move — a human/admin board move (drag a card to a
 * status column, or pick from the card's status menu). `to` is the target
 * ticket status; the board's "in_progress" column maps to the `in_progress`
 * status. The schema only constrains `to` to a known status — whether the move
 * is *legal* (the state machine + policy gates) is decided in the facade, so an
 * illegal drop comes back as ILLEGAL_TRANSITION rather than a 422.
 */
export const moveTicketBody = z.object({
  to: z.enum(TICKET_STATUSES),
});
export type MoveTicketBody = z.infer<typeof moveTicketBody>;

/**
 * Body for POST /tickets/:id/delivery-artifact. At least one of
 * `branch_name`/`pr_url` is required; this is the human/admin (tokenless) path.
 */
export const recordDeliveryArtifactBody = z
  .object({
    branch_name: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .regex(GIT_REF_SAFE, GIT_REF_SAFE_MESSAGE)
      .optional(),
    pr_url: z.string().trim().min(1).max(2_000).refine(PR_URL_SAFE, PR_URL_SAFE_MESSAGE).optional(),
    commit: z.string().trim().min(1).max(200).optional(),
    diff_summary: z.string().trim().min(1).max(20_000).optional(),
  })
  .refine((v) => v.branch_name !== undefined || v.pr_url !== undefined, {
    error: "At least one of branch_name or pr_url is required.",
  });
export type RecordDeliveryArtifactBody = z.infer<typeof recordDeliveryArtifactBody>;

/**
 * Body for POST /tickets/:id/reopen-for-review — the auto-merge re-approval
 * callback (`done -> in_review`). `reason` is a short why; `resolution` is the
 * resolver agent's summary of what was reconciled on the delivery branch. Both
 * are recorded so the reviewer sees them alongside the resolved diff.
 */
export const reopenForReviewBody = z.object({
  reason: z.string().trim().min(1).max(2_000),
  resolution: z.string().trim().min(1).max(20_000),
  cause: z
    .enum(REOPEN_FOR_REVIEW_CAUSES)
    .optional()
    .describe(
      "Why it goes back: merge_conflict (the resolver fixed a conflict), moved_since_review, unpinned_repo or other. Without it, the ticket's hold when it is one of those two, else merge_conflict.",
    ),
});
export type ReopenForReviewBody = z.infer<typeof reopenForReviewBody>;

/** Body for PUT /tickets/:id/required-capabilities — replaces the full set. */
export const setRequiredCapabilitiesBody = z.object({
  capabilities: z.array(z.string().trim().min(1).max(100)).max(100),
});
export type SetRequiredCapabilitiesBody = z.infer<typeof setRequiredCapabilitiesBody>;

/** Body for PUT /tickets/:id/reviewer — assigns the ticket reviewer. */
export const assignReviewerBody = z.object({
  reviewer: z.string().trim().min(1).max(200),
});
export type AssignReviewerBody = z.infer<typeof assignReviewerBody>;

export const createDecisionBody = z.object({
  title: z.string().trim().min(1).max(300),
  question: z.string().trim().min(1).max(20_000),
  severity: z
    .enum([
      "log_only",
      "agent_can_choose",
      "human_preferred",
      "human_required",
      "security_required",
    ])
    .optional(),
  ticket_id: z.string().min(1).optional(),
});
export type CreateDecisionBody = z.infer<typeof createDecisionBody>;

export const resolveDecisionBody = z.object({
  status: z.enum(["accepted", "rejected"]),
  answer: z.string().max(20_000).optional(),
  rationale: z.string().max(20_000).optional(),
});
export type ResolveDecisionBody = z.infer<typeof resolveDecisionBody>;

/** Largest page GET /tickets returns when the caller pages (`limit` is clamped to it). */
export const TICKET_LIST_MAX_LIMIT = 1_000;
/**
 * The page GET /tickets (and GET /tickets/details without `ids`) returns when the caller
 * names no `limit` (exploratory finding api-robustness/F10: a 20k-ticket board answered
 * 54 MB to a bare GET /tickets). `next_offset` in the answer says where the next page
 * starts, null on the last one.
 */
export const TICKET_LIST_DEFAULT_LIMIT = 500;

/**
 * Query for GET /tickets. Paged: with no `limit` the first
 * TICKET_LIST_DEFAULT_LIMIT rows come back, with `next_offset` naming the next page.
 * `limit` is clamped to [1, TICKET_LIST_MAX_LIMIT]; `offset` skips rows;
 * `total` in the response counts the whole filtered set either way.
 * `fields=summary` drops the large free-text columns (description, test_contract,
 * last_review_feedback) a board card or picker never shows.
 */
export const ticketListQuery = z.object({
  status: z.enum(TICKET_STATUSES).optional(),
  repo: z.string().min(1).optional(),
  risk: z.enum(RISK_LEVELS).optional(),
  limit: z.coerce
    .number()
    .int()
    .transform((n) => Math.min(Math.max(n, 1), TICKET_LIST_MAX_LIMIT))
    .optional(),
  offset: z.coerce.number().int().min(0).optional(),
  fields: z.enum(["full", "summary"]).optional(),
});
export type TicketListQuery = z.infer<typeof ticketListQuery>;

/** Most tickets one GET /tickets/details?ids= names (the URL stays well under 16 KB). */
export const TICKET_DETAILS_MAX_IDS = 200;

/**
 * Query for GET /tickets/details: the parts of many tickets' detail in one read.
 * `ids` (comma-separated, at most TICKET_DETAILS_MAX_IDS) names the tickets; without
 * it a page of every ticket comes back (`limit`, default TICKET_LIST_DEFAULT_LIMIT,
 * clamped to TICKET_LIST_MAX_LIMIT; `offset`). `include` (comma-separated) picks the
 * parts: repositories, scopes, dependencies (the default), rework_trail, events, evidence.
 */
const TICKET_DETAIL_PART_NAMES = [
  "repositories",
  "scopes",
  "dependencies",
  "rework_trail",
  "events",
  "evidence",
] as const;
const commaList = (v: string): string[] =>
  v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
export const ticketDetailsQuery = z.object({
  ids: z
    .string()
    .max(TICKET_DETAILS_MAX_IDS * 65)
    .transform(commaList)
    .refine((a) => a.length >= 1 && a.length <= TICKET_DETAILS_MAX_IDS, {
      message: `ids names 1 to ${TICKET_DETAILS_MAX_IDS} tickets`,
    })
    .optional()
    .describe(
      `Comma-separated ticket ids, at most ${TICKET_DETAILS_MAX_IDS}. Without it, a page of every ticket.`,
    ),
  include: z
    .string()
    .max(200)
    .transform(commaList)
    .refine(
      (a) =>
        a.length > 0 && a.every((x) => (TICKET_DETAIL_PART_NAMES as readonly string[]).includes(x)),
      { message: `include lists parts from: ${TICKET_DETAIL_PART_NAMES.join(", ")}` },
    )
    .optional()
    .describe(
      `Comma-separated parts: ${TICKET_DETAIL_PART_NAMES.join(", ")}. Default: repositories, scopes, dependencies.`,
    ),
  limit: z.coerce
    .number()
    .int()
    .transform((n) => Math.min(Math.max(n, 1), TICKET_LIST_MAX_LIMIT))
    .optional()
    .describe("Without `ids`: the page size (default 500, at most 1000)."),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .optional()
    .describe("Without `ids`: where the page starts."),
});
export type TicketDetailsQuery = z.infer<typeof ticketDetailsQuery>;

/** Largest activity page a single request may return. */
export const ACTIVITY_MAX_LIMIT = 200;
/** Default activity page size when none is supplied. */
export const ACTIVITY_DEFAULT_LIMIT = 50;

/**
 * Query-string parameters for GET /api/activity. `limit` is clamped to
 * [1, ACTIVITY_MAX_LIMIT]; `offset` is a non-negative row skip. Coerced from
 * strings because they arrive as query params.
 */
// --- Factory Map scope graph (FG-001 + FG-002) -----------------------------

const scopeTags = z.array(z.string().trim().min(1).max(100)).max(100);
const scopeReasons = z.array(z.string().trim().min(1).max(2_000)).max(50);

// eslint-disable-next-line no-control-regex -- explicit control-byte guard (NUL/newline/etc.).
const NO_CONTROL_CHARS = (v: string): boolean => !/[\x00-\x1f]/.test(v);
const NO_CONTROL_CHARS_MESSAGE = "must not contain control characters (NUL, newline, etc.)";

/** Body for POST /scope/nodes. */
export const createScopeNodeBody = z.object({
  name: z.string().trim().min(1).max(200).refine(NO_CONTROL_CHARS, NO_CONTROL_CHARS_MESSAGE),
  type: z.enum(SCOPE_NODE_TYPES),
  description: z.string().max(20_000).refine(NO_CONTROL_CHARS, NO_CONTROL_CHARS_MESSAGE).optional(),
  risk_level: z.enum(RISK_LEVELS).optional(),
  owner: z.string().max(200).refine(NO_CONTROL_CHARS, NO_CONTROL_CHARS_MESSAGE).optional(),
  tags: scopeTags.optional(),
  lore_tags: scopeTags.optional(),
});
export type CreateScopeNodeBody = z.infer<typeof createScopeNodeBody>;

/** Body for PATCH /scope/nodes/:id. */
export const updateScopeNodeBody = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine(NO_CONTROL_CHARS, NO_CONTROL_CHARS_MESSAGE)
    .optional(),
  type: z.enum(SCOPE_NODE_TYPES).optional(),
  description: z.string().max(20_000).refine(NO_CONTROL_CHARS, NO_CONTROL_CHARS_MESSAGE).optional(),
  risk_level: z.enum(RISK_LEVELS).optional(),
  owner: z.string().max(200).refine(NO_CONTROL_CHARS, NO_CONTROL_CHARS_MESSAGE).optional(),
  tags: scopeTags.optional(),
  lore_tags: scopeTags.optional(),
});
export type UpdateScopeNodeBody = z.infer<typeof updateScopeNodeBody>;

/** Body for POST /scope/edges. `advanced` unlocks relations beyond the v1 set. */
export const createScopeEdgeBody = z.object({
  from_node_id: z.string().min(1),
  to_node_id: z.string().min(1),
  relation: z.enum(SCOPE_EDGE_RELATIONS),
  confidence: z.number().min(0).max(1).optional(),
  reasons: scopeReasons.optional(),
  advanced: z.boolean().optional(),
});
export type CreateScopeEdgeBody = z.infer<typeof createScopeEdgeBody>;

/** Body for POST /scope/repos — create a scope↔repo association. */
export const createScopeRepoBody = z.object({
  scope_node_id: z.string().min(1),
  repo_id: z.string().min(1),
  relation: z.enum(SCOPE_REPO_RELATIONS).optional(),
  default_access: z.enum(SCOPE_REPO_ACCESS).optional(),
  confidence: z.number().min(0).max(1).optional(),
  role_description: z.string().max(2_000).optional(),
  reasons: scopeReasons.optional(),
});
export type CreateScopeRepoBody = z.infer<typeof createScopeRepoBody>;

/** Body for PATCH /scope/repos/:id — patch a scope↔repo association. */
export const updateScopeRepoBody = z.object({
  default_access: z.enum(SCOPE_REPO_ACCESS).optional(),
  confidence: z.number().min(0).max(1).optional(),
  role_description: z.string().max(2_000).optional(),
  reasons: scopeReasons.optional(),
});
export type UpdateScopeRepoBody = z.infer<typeof updateScopeRepoBody>;

// --- Ticket scope links (WG-001) -------------------------------------------

/** Body for POST /tickets/:id/scopes — link a scope node to the ticket. */
export const linkTicketScopeBody = z.object({
  scope_node_id: z.string().min(1),
  relation: z.enum(TICKET_SCOPE_RELATIONS).optional(),
  confidence: z.number().min(0).max(1).optional(),
  reasons: scopeReasons.optional(),
});
export type LinkTicketScopeBody = z.infer<typeof linkTicketScopeBody>;

/** Body for PUT /tickets/:id/primary-scope — mark a scope node primary. */
export const setPrimaryScopeBody = z.object({
  scope_node_id: z.string().min(1),
});
export type SetPrimaryScopeBody = z.infer<typeof setPrimaryScopeBody>;

// --- Ticket↔repo access boundaries (WG-002) --------------------------------

/** Body for PUT /tickets/:id/repo-access — set a repo's access boundary. */
export const setTicketRepoAccessBody = z.object({
  repo_id: z.string().min(1),
  access: z.enum(TICKET_REPO_ACCESS).optional(),
  relation: z.enum(TICKET_REPO_RELATIONS).optional(),
  source: z.enum(TICKET_REPO_SOURCES).optional(),
  confidence: z.number().min(0).max(1).optional(),
  reasons: scopeReasons.optional(),
});
export type SetTicketRepoAccessBody = z.infer<typeof setTicketRepoAccessBody>;

// --- Per-repo delivery artifacts (WG-005) ----------------------------------

/** Body for POST /tickets/:id/repo-deliveries — record one repo's delivery. */
export const recordRepoDeliveryBody = z.object({
  repo_id: z.string().min(1),
  branch_name: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(GIT_REF_SAFE, GIT_REF_SAFE_MESSAGE)
    .optional(),
  commit_sha: z.string().trim().min(1).max(200).optional(),
  pr_url: z.string().trim().min(1).max(2_000).refine(PR_URL_SAFE, PR_URL_SAFE_MESSAGE).optional(),
  status: z.enum(TICKET_REPO_DELIVERY_STATUSES).optional(),
  evidence_ref: z.string().trim().min(1).max(2_000).optional(),
});
export type RecordRepoDeliveryBody = z.infer<typeof recordRepoDeliveryBody>;

// --- Scope→repo suggestions (FG-005) ---------------------------------------

/**
 * Body for POST /scope/repo-suggestions — pre-create suggestions for a draft that
 * does not exist as a ticket yet. Every field is optional; an empty body yields
 * an empty (advisory) suggestion list.
 */
export const suggestReposBody = z.object({
  title: z.string().max(300).optional(),
  description: z.string().max(20_000).optional(),
  scopeNodeIds: z.array(z.string().min(1)).max(100).optional(),
  repoIds: z.array(z.string().min(1)).max(100).optional(),
});
export type SuggestReposBody = z.infer<typeof suggestReposBody>;

// --- Ticket dependencies (EP-001) ------------------------------------------

/** Body for POST /tickets/:id/dependencies — declare a "must finish first" edge. */
export const addTicketDependencyBody = z.object({
  depends_on: z.string().min(1),
});
export type AddTicketDependencyBody = z.infer<typeof addTicketDependencyBody>;

// --- Epics (EP-001) --------------------------------------------------------

/**
 * One acceptance criterion in a POST /epics plan. Back-compat: a bare string (the
 * unchanged shape) OR an object carrying the AC text plus an OPTIONAL `clauseRef`
 * — the frozen-spec clause id this AC satisfies (Spec-Driven Development Phase 2a).
 */
const epicAcBody = z.union([
  z.string().trim().min(1).max(2_000),
  z.object({
    text: z.string().trim().min(1).max(2_000),
    clauseRef: z.string().trim().min(1).max(100).optional(),
  }),
]);

/** One ticket within a POST /epics plan. `dependsOn` indexes other plan tickets. */
const epicTicketBody = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(20_000).optional(),
  acceptanceCriteria: z.array(epicAcBody).max(50).optional(),
  priority: z.number().int().min(0).max(1_000).optional(),
  risk_level: z.enum(RISK_LEVELS).optional(),
  policy_pack: z.enum(["solo_loose", "team_light", "factory_strict", "regulated"]).optional(),
  repo: z.string().min(1).max(200).optional(),
  access: z.enum(TICKET_REPO_ACCESS).optional(),
  bootstrap: z.boolean().optional(),
  // Greenfield: intended new-repo name for a bootstrap ticket (see epicTicketInput).
  // Without this at the API layer, Zod strips the key before the domain schema sees
  // it, so a POST /epics bootstrap ticket falls back to a title slug for the repo name.
  source: z.string().max(200).optional(),
  // TRACK-3a: per-ticket delivery-budget ceiling (also dropped without this).
  delivery_budget_usd: z.number().positive().nullable().optional(),
  // Tester lane: route this ticket through the independent tester (see epicTicketInput;
  // omitted, the lane's own on/off decides).
  testable: z.boolean().optional(),
  dependsOn: z.array(z.number().int().nonnegative()).max(100).optional(),
});

/** Body for POST /epics — the create_epic plan (epic node + dependency-ordered tickets). */
export const createEpicBody = z.object({
  epic: z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(20_000).optional(),
    // TRACK-3a: epic-level default budget inherited by tickets without their own.
    delivery_budget_usd: z.number().positive().nullable().optional(),
    // ACCEPTANCE GATE: the brief the plan came from (the acceptance ticket's contract)
    // and the opt-out for epics that need no build-level acceptance.
    brief: z.string().max(20_000).optional(),
    acceptance: z.boolean().optional(),
    // The requirements agreed during planning clarification (each becomes an acceptance
    // criterion); when absent they are read from `plan_session_id`.
    agreed_requirements: z.array(agreedRequirementInput).max(50).optional(),
  }),
  plan_session_id: z.string().trim().min(1).max(200).optional(),
  tickets: z.array(epicTicketBody).min(1).max(100),
});
export type CreateEpicBody = z.infer<typeof createEpicBody>;

// --- Specs (Spec-Driven Development, Phase 1a) -----------------------------

/** One clause in a POST /specs or PATCH /specs/:id body. `clause_id` is optional. */
const specClauseBody = z.object({
  clause_id: z.string().trim().min(1).max(100).optional(),
  kind: z.enum(SPEC_CLAUSE_KINDS),
  text: z.string().trim().min(1).max(4_000),
  rationale: z.string().trim().min(1).max(4_000).optional(),
});

/** Body for POST /specs — create a draft spec. */
export const createSpecBody = z.object({
  title: z.string().trim().min(1).max(300),
  brief: z.string().max(20_000).optional(),
  clauses: z.array(specClauseBody).max(200).optional(),
  target_repo: z.string().trim().min(1).max(200).nullable().optional(),
  scope_node_id: z.string().trim().min(1).max(200).nullable().optional(),
});
export type CreateSpecBody = z.infer<typeof createSpecBody>;

/** Body for PATCH /specs/:id — replace a draft spec's clauses. */
export const updateSpecClausesBody = z.object({
  clauses: z.array(specClauseBody).max(200),
});
export type UpdateSpecClausesBody = z.infer<typeof updateSpecClausesBody>;

/** Query for GET /specs — optional status filter. */
export const specListQuery = z.object({
  status: z.enum(SPEC_STATUSES).optional(),
});
export type SpecListQuery = z.infer<typeof specListQuery>;

// --- Plan a build (decompose chat panel) -----------------------------------

/** One accumulated conversation turn the frontend replays each request. */
const planBuildTurn = z.object({
  role: z.enum(["assistant", "user"]),
  questions: z.array(z.string().max(2_000)).max(50).optional(),
  answer: z.string().max(20_000).optional(),
});

/**
 * Extend-existing context: the target scope node / epic the panel is extending.
 * Passed to the decomposer so it proposes tickets that EXTEND the named target
 * rather than rebuild from scratch. `mode` records which start toggle the user
 * picked ("new" vs "extend"); the target fields identify what to extend.
 */
const planBuildContext = z.object({
  mode: z.enum(["new", "extend"]),
  scopeNodeId: z.string().trim().min(1).max(200).optional(),
  scopeNodeName: z.string().trim().min(1).max(200).optional(),
  scopeNodeType: z.string().trim().min(1).max(100).optional(),
  // Brownfield target repo NAME. On "extend" the panel derives the target repo
  // from the chosen scope node (or extend target) and forwards it so the
  // decomposer takes the existing-repo (brownfield) path rather than scaffolding
  // a new repo. Absent for greenfield "new" builds and when no repo is resolved.
  repo: z.string().trim().min(1).max(200).optional(),
});
export type PlanBuildContext = z.infer<typeof planBuildContext>;

/**
 * Body for POST /plan-build — a one-line brief plus the conversation history the
 * frontend accumulates. `history` is bounded (each turn is a real `claude -p`
 * cost downstream); the brief is required and length-capped. `context` is the
 * optional extend-existing target (absent for a greenfield "New app" build).
 * `forcePlan` is the "Build the tickets now" escape: when true, the decomposer is
 * told to STOP clarifying and emit the best plan it can from the brief + history
 * so far (it returns a plan, never a clarify). The panel can send it at any point.
 */
/**
 * Spec-Driven Development (Phase 2a): one clause of a FROZEN spec forwarded to the
 * decomposer to drive the plan. Unlike {@link specClauseBody} (spec authoring, where
 * clause_id is minted server-side and thus optional), a frozen clause ALWAYS carries
 * its stable `clause_id` — that id is the provenance threaded down to acceptance
 * criteria — so it is required here. The text/rationale are untrusted and ride the
 * decomposer's `<untrusted-spec>` quarantine.
 */
const planBuildSpecClause = z.object({
  clause_id: z.string().trim().min(1).max(100),
  kind: z.enum(SPEC_CLAUSE_KINDS),
  text: z.string().trim().min(1).max(4_000),
  rationale: z.string().trim().min(1).max(4_000).optional(),
});
export type PlanBuildSpecClause = z.infer<typeof planBuildSpecClause>;

export const planBuildBody = z.object({
  brief: z.string().trim().min(1).max(4_000),
  history: z.array(planBuildTurn).max(40).optional().default([]),
  context: planBuildContext.optional(),
  forcePlan: z.boolean().optional(),
  /**
   * Spec-Driven Development (Phase 2a): the frozen spec's clauses. When present the
   * decomposer renders them in a quarantined `<untrusted-spec>` block and defaults
   * to force-plan (the spec already answers the clarifying questions). The planner
   * then threads each clause id onto the acceptance criteria it satisfies.
   */
  spec: z.array(planBuildSpecClause).max(200).optional(),
});
export type PlanBuildBody = z.infer<typeof planBuildBody>;

// --- Author a spec (spec-author chat step) ---------------------------------

/**
 * Body for POST /spec-build — a one-line brief plus the conversation history the
 * frontend accumulates, mirroring {@link planBuildBody}. Unlike plan-build,
 * `context` here is optional free-text grounding (e.g. "existing repo uses Vite +
 * React"), not a structured extend target. `forcePlan` is the "Draft the spec now"
 * escape: when true the spec-author STOPS clarifying and emits the best spec it can
 * (it returns a spec, never a clarify). The panel can send it at any point.
 */
export const specBuildBody = z.object({
  brief: z.string().trim().min(1).max(4_000),
  history: z.array(planBuildTurn).max(40).optional().default([]),
  context: z.string().trim().min(1).max(20_000).optional(),
  forcePlan: z.boolean().optional(),
});
export type SpecBuildBody = z.infer<typeof specBuildBody>;

// --- Memory lore ratification (GET /api/memory/lore, approve / reject) -----

/** The memory store's lifecycle states and product-intent kinds (mirrors memory's enums). */
const LORE_STATUSES = ["draft", "active", "deprecated", "superseded"] as const;
const LORE_KINDS = [
  "decision",
  "requirement",
  "non-goal",
  "convention",
  "gotcha",
  "other",
] as const;

/**
 * Comma-separated enum list in a query string → validated array. Built from
 * refine + transform (both `ZodEffects`, which the OpenAPI walker renders as the
 * underlying string) rather than a pipeline the walker would refuse.
 */
const csvEnum = <T extends readonly [string, ...string[]]>(values: T) => {
  const split = (s: string): string[] =>
    s
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  return z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine(
      (s) => {
        const parts = split(s);
        return parts.length > 0 && parts.every((p) => (values as readonly string[]).includes(p));
      },
      { error: `expected a comma-separated list of: ${values.join(", ")}` },
    )
    .transform(split);
};

/**
 * Query for GET /api/memory/lore — the ratification surface's read. All optional:
 * with none the page is the 50 freshest records across every state. `status` and
 * `kind` accept comma-separated lists; `limit` is capped at the CLI's own ceiling.
 */
export const memoryLoreQuery = z.object({
  repo: z.string().trim().min(1).max(200).optional(),
  status: csvEnum(LORE_STATUSES).optional(),
  kind: csvEnum(LORE_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
});
export type MemoryLoreQuery = z.infer<typeof memoryLoreQuery>;

/** Body for POST /api/memory/lore/:id/reject — an optional reason for the agent's benefit. */
export const rejectLoreBody = z.object({
  reason: z.string().trim().max(2_000).optional(),
});
export type RejectLoreBody = z.infer<typeof rejectLoreBody>;

// --- Settings panel (UI-editable factory config) ---------------------------

/**
 * Body for POST /api/settings — a flat map of `SETTING_KEY -> string value`.
 * Values are always strings (env vars are strings); the settings module owns the
 * allow-list (drops unknown keys) and env-lock enforcement (refuses env-locked
 * keys), so here we only shape the JSON: a flat object of bounded string values.
 * Booleans/ints arrive pre-coerced from the UI as "0"/"1"/"50" etc.
 */
export const settingsBody = z.object({
  settings: z
    .record(z.string(), z.string().max(4_000))
    // Bound the key count so a single write can't hand the loop a huge-cardinality
    // object. Only the fourteen settings are accepted; any other key refuses the write.
    .refine((r) => Object.keys(r).length <= 100, { error: "Too many settings keys." })
    .default({}),
  // A change to GAFFER_NOTIFY that keeps the saved URLs on the server (the page never
  // holds them): undefined keeps a channel, null or "" removes it, a string replaces it.
  notify: z
    .object({
      desktop: z.boolean().optional(),
      webhook: z.string().max(4_000).nullable().optional(),
      slack: z.string().max(4_000).nullable().optional(),
    })
    .optional(),
});
export type SettingsBody = z.infer<typeof settingsBody>;

/**
 * Body for POST /api/settings/remove-old-keys: the removal act. `drop` and `rewrite`
 * repeat the keys the page showed (GET /api/settings `cleanup`) and `digest` the file it
 * was made from, so a file that changed since is refused (409) and nothing the person did
 * not see is removed or rewritten.
 */
export const removeOldKeysBody = z.object({
  drop: z.array(z.string().max(200)).max(500),
  rewrite: z.array(z.string().max(200)).max(50),
  // The plan's digest (GET /api/settings `cleanup.digest`): a file that changed in any
  // way since the page showed the plan, a value included, is refused (409).
  digest: z.string().max(128),
});
export type RemoveOldKeysBody = z.infer<typeof removeOldKeysBody>;

// --- Plan sessions (H9 — durable async plan-build chat) --------------------

/**
 * Body for POST /plan-sessions/:id/turns — appends a user or assistant message
 * to the session's history and, for the first user turn, records the brief.
 *
 * `role` is required. `content` is the raw text (user turns) or the JSON-
 * serialised decompose-result envelope (assistant turns). `plan` is the raw
 * plan object when an assistant turn delivers a plan phase — stored server-side
 * so the panel can restore the proposal on reload. `brief` is forwarded by the
 * client on the first user turn only.
 */
export const planSessionTurnBody = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(100_000),
  brief: z.string().trim().min(1).max(4_000).optional(),
  plan: z.unknown().optional(),
});
export type PlanSessionTurnBody = z.infer<typeof planSessionTurnBody>;

/**
 * Body for POST /plan-sessions/:id/archive — transitions the session to
 * 'confirmed' (user approved the plan) or 'abandoned' (user started fresh).
 */
export const planSessionArchiveBody = z.object({
  status: z.enum(["confirmed", "abandoned"]),
});
export type PlanSessionArchiveBody = z.infer<typeof planSessionArchiveBody>;

/**
 * Query for GET /plan-sessions — optional status filter + limit cap.
 */
export const planSessionListQuery = z.object({
  status: z.enum(["active", "confirmed", "abandoned"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});
export type PlanSessionListQuery = z.infer<typeof planSessionListQuery>;

/**
 * Body for PUT /api/idle-loops — the editable slice of each idle scan loop. Each
 * entry names a known idle loop (`key`), its enabled flag, and the repo NAMES it
 * is scoped to (an empty list = all repos). The module owns the real validation
 * (key allow-list + repo-name existence); here we only shape the JSON: a bounded
 * list of `{ key, enabled, repos }`, with repo names bounded so a single PUT
 * can't hand the write path an unbounded array.
 */
export const idleLoopsBody = z.object({
  loops: z
    .array(
      z.object({
        key: z.string().min(1).max(64),
        enabled: z.boolean(),
        repos: z.array(z.string().min(1).max(256)).max(200).default([]),
        /** idle_dependencies only: the read-only audit/outdated command (null clears). */
        audit_command: z.string().max(500).nullable().optional(),
      }),
    )
    // At most the known idle-loop count plus a little slack; the module rejects
    // unknown/duplicate keys, this just bounds the array the loop iterates.
    .max(32)
    .default([]),
  /** `loops.maintenance.enabled` — the maintenance lane's master switch. */
  maintenance: z.object({ enabled: z.boolean() }).optional(),
  /** `loops.self_improve` — the gate that lets an idle tick promote its own drafts. */
  self_improve: z
    .object({
      enabled: z.boolean(),
      repos: z.array(z.string().min(1).max(256)).max(200).default([]),
      max_risk: z.enum(["low", "medium", "high", "critical"]),
      max_ready_per_run: z.number().int().min(1).max(20),
    })
    .optional(),
});
export type IdleLoopsBody = z.infer<typeof idleLoopsBody>;

export const activityQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ACTIVITY_MAX_LIMIT)
    .catch(ACTIVITY_DEFAULT_LIMIT)
    .default(ACTIVITY_DEFAULT_LIMIT),
  offset: z.coerce.number().int().min(0).catch(0).default(0),
});
export type ActivityQuery = z.infer<typeof activityQuery>;

/** Default + max for the most-recent-runs list on GET /api/runs. */
export const RUNS_DEFAULT_LIMIT = 20;
export const RUNS_MAX_LIMIT = 100;

/**
 * Query for GET /api/runs. `active=1` ⇒ only the in-flight runs (the "Running
 * now" panel's primary feed); `limit` bounds the recent list returned alongside.
 * Both are best-effort coerced (`.catch`) so a junk query never 422s a read.
 */
export const runsQuery = z.object({
  active: z.coerce.boolean().catch(false).default(false),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(RUNS_MAX_LIMIT)
    .catch(RUNS_DEFAULT_LIMIT)
    .default(RUNS_DEFAULT_LIMIT),
});
export type RunsQuery = z.infer<typeof runsQuery>;

// --- Graduated Autonomy policy (Spec 2, Phase 3) ---------------------------

/**
 * Body for POST /api/autonomy/policy — enable/disable a per-(repo × risk × gate)
 * autonomy policy (SECURITY-CRITICAL). `repo_id` names the target repo; `risk_level`
 * and `gate` scope the chokepoint; `mode` is off | recommend | auto. `confirm` is the
 * operator's EXPLICIT acknowledgement that they reviewed the evidence — REQUIRED to
 * enable (mode !== 'off'); the service re-checks it (the trust boundary). Disabling
 * (mode='off') is always permitted (fail-safe reversal).
 */
export const autonomyPolicyBody = z.object({
  repo_id: z.string().min(1).max(200),
  risk_level: z.enum(RISK_LEVELS),
  gate: z.enum(["approve", "merge", "memory"]),
  mode: z.enum(["off", "recommend", "auto"]),
  confirm: z.boolean().default(false),
});
export type AutonomyPolicyBody = z.infer<typeof autonomyPolicyBody>;

/**
 * Body for POST /api/autonomy/lift: give autonomy back for one (repo x risk x gate) after
 * a step-down. A person's act only (the shared operator token, or an active human or admin
 * principal with full capability). `how`: `reenable` once the evidence since the
 * step-down clears the bar again, or `override` with a `reason`.
 */
export const autonomyLiftBody = z.object({
  repo_id: z.string().min(1).max(200),
  risk_level: z.enum(RISK_LEVELS),
  gate: z.enum(["approve", "merge"]),
  how: z.enum(["reenable", "override"]),
  reason: z.string().max(300).optional(),
});
export type AutonomyLiftBody = z.infer<typeof autonomyLiftBody>;

/**
 * Body for POST /api/autonomy/signatures/resign: SEALED AUTONOMY, a person re-signs policy
 * rows the factory does not honour. `ids` (exactly those rows) or `all` (the reviewed list);
 * `confirm` is the code GET /api/autonomy/signatures printed for what the person reviewed.
 */
export const resignAutonomyPoliciesBody = z
  .object({
    ids: z.array(z.string().min(1).max(200)).max(500).optional(),
    all: z.boolean().optional(),
    confirm: z.string().max(64),
  })
  .strict();

/**
 * Body for POST /api/autonomy/risk-signatures/resign: a person re-signs the risk of open
 * tickets the factory does not honour. `tickets` (ids or numbers) or `all`; `confirm` is the
 * code GET /api/autonomy/risk-signatures printed.
 */
export const resignTicketRisksBody = z
  .object({
    tickets: z
      .array(z.union([z.string().min(1).max(200), z.number().int().positive()]))
      .max(5000)
      .optional(),
    all: z.boolean().optional(),
    confirm: z.string().max(64),
  })
  .strict();

// --- Per-principal API credentials -------------------------------------------

/**
 * Body for POST /api/principals — mint a named bearer credential bound to an actor
 * identity and a capability. The token is returned once and never stored.
 */
export const createPrincipalBody = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._@-]{0,63}$/, "letters, digits, '.', '_', '@' or '-'"),
  capability: z.enum(["full", "read"]).default("full"),
  actor_type: z.enum(["human", "admin"]).default("human"),
  /** Defaults to the name. */
  actor_id: z.string().trim().min(1).max(200).optional(),
  /**
   * PRINCIPAL SCOPES: repository names or ids. The principal then reaches only
   * tickets whose write repos all sit inside these (403 `SCOPE_DENIED` otherwise).
   */
  repos: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
  /** PRINCIPAL SCOPES: ticket numbers or ids the principal may reach. */
  tickets: z
    .array(z.union([z.number().int().positive(), z.string().trim().min(1).max(200)]))
    .max(500)
    .optional(),
});
export type CreatePrincipalBody = z.infer<typeof createPrincipalBody>;

/**
 * Body for POST /api/principal-signatures/resign: SEALED PRINCIPALS, a person re-signs
 * principals the factory does not honour. `names` (ids or names) or `all` (the unsigned
 * principals whose creation is on record, of the list the person reviewed), not both.
 * `confirm` is what the person reviewed, from GET /api/principal-signatures: the list's
 * `fingerprint`, or for one named row its `review_code`.
 */
export const resignPrincipalsBody = z
  .object({
    names: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
    all: z.boolean().optional(),
    confirm: z.string().trim().max(64).optional(),
  })
  .refine((b) => (b.all === true) !== (b.names?.length ?? 0) > 0, {
    message: "pass names or all, exactly one",
  });
export type ResignPrincipalsBody = z.infer<typeof resignPrincipalsBody>;

// --- The crew (the factory's identity + agent display names; presentation only).
// Contract names: the routes /api/club and /api/squad, the fields kit_primary,
// kit_secondary and shirt_number keep their old words.

/** A colour: `#rgb` or `#rrggbb` (stored as lowercase `#rrggbb`); "" clears. */
const kitColourField = z
  .string()
  .trim()
  .regex(/^(#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}))?$/, "a hex colour like #1d4ed8 or #fff")
  .nullable()
  .optional();

/**
 * Body for PATCH /api/club. Partial: an omitted field is unchanged; `null` or ""
 * clears it back to the default (the dashboard falls back to "Gaffer").
 */
export const updateClubBody = z.object({
  name: z.string().trim().max(60).nullable().optional(),
  /** The badge short name: 1–4 letters/digits ('&' and '.' allowed). */
  short_name: z.string().trim().max(4).nullable().optional(),
  kit_primary: kitColourField,
  kit_secondary: kitColourField,
});
export type UpdateClubBody = z.infer<typeof updateClubBody>;

/**
 * Body for PATCH /api/squad/agents/:id. Partial: omitted ⇒ unchanged; `null`
 * (or "" for the name) clears. A clock number another agent already has is
 * refused (409 DUPLICATE). Presentation only — the agent id never changes.
 */
export const updateSquadAgentBody = z.object({
  display_name: z.string().trim().max(40).nullable().optional(),
  shirt_number: z.number().int().min(1).max(99).nullable().optional(),
});
export type UpdateSquadAgentBody = z.infer<typeof updateSquadAgentBody>;

// Research runs (backlog 69): the bodies of POST /research and PATCH /research/:id, the
// service's own schemas (services/researchService.ts parses them again on every write).
export {
  startResearchInput as startResearchBody,
  editResearchInput as editResearchBody,
} from "../services/researchService.js";
