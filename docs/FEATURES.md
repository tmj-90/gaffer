# Gaffer feature tour

A longer walk through what the factory does, surface by surface. The
[README](../README.md) is the short version; [SECURITY.md](../SECURITY.md) has how each
gate is enforced and what it does not cover.

> Every screenshot uses a neutral demo dataset: a fake "TaskFlow" task-management
> product with two repos (`taskflow-mini`, the task-list library, and `taskflow-web`,
> its web client), a factory named TaskFlow Works and a crew of named agents. The
> ticket in review was delivered by a stand-in worker through a real runner tick, so
> its gates, checks and diff are real.

## The planning engine: brief to dependency-ordered epic

A one-line brief becomes a phased, dependency-ordered epic of tickets, each ready to
be worked through plan, implement, test and review.

### How the decomposition works

The Plan a build panel runs a multi-turn planner (`POST /plan-build` spawns
`runner/bin/decompose.mjs`):

1. **Clarify.** The first turn usually comes back with a few clarifying questions
   (cadence, scope, whether to extend an existing service). Answered questions are
   settled on later turns.
2. **Propose.** It returns an epic and an ordered list of tickets, each with a title,
   description, acceptance criteria, target repo, priority and the tickets it depends
   on.
3. **Confirm.** Nothing is created until you press **Create as draft** or **Create &
   ready**; the second readies only the tickets that pass the ready gate.
4. **What you agreed is checked.** Every answer you gave is a requirement. The
   proposal lists them under *Agreed while planning* and flags any no criterion
   covers; each one you keep becomes a criterion of the Final (the epic's acceptance
   ticket), so the independent tester checks it even when the tickets left it out.

**Build the tickets** forces the best plan from what you have said so far, so you are
never stuck in the clarify loop.

![Plan a build: the brief, the planner's two questions, your answer, and the proposed stages with each ticket's repo, priority and dependencies](img/plan-build.png)

*Plan a build from Epics: your brief, the planner's questions and your answer,
then the proposed stages, numbered T1, T2 and so on until you confirm. Nothing is
created until **Create as draft** or **Create & ready**.*

### From the terminal: `gaffer plan`

`runner/gaffer plan "<goal>"` is the same conversation without the dashboard, through
the same planner, budget admission and dollar cap.

- The planner's questions are printed; `--answer "..."` answers them and `--now` is
  Build the tickets. At a terminal it asks you in place.
- The proposal is printed with each ticket's repo, dependencies and criteria, the Final
  and every answer you gave, flagged when nothing covers it.
- Nothing is created until you type y or run `gaffer plan --yes`, which creates the
  proposal you were shown as draft tickets plus the Final. Nothing is readied.
  `--yes` never plans again, and a draft planned in another factory is refused.
- `--repo <name>` extends a registered repo, `--file <path>` reads the brief from a
  file, `--show`, `--discard` and `--list` manage the draft. Exit codes: 0 created, 4
  nothing created yet, 3 a budget refusal, 75 the usage window is paused.

### Greenfield and brownfield

| Mode | When | What the plan looks like |
|---|---|---|
| **Greenfield** | a new app, no target repo | Exactly one bootstrap ticket (`git init` and scaffold); every other ticket depends on it. |
| **Brownfield** | a target repo or scope is chosen | No bootstrap ticket; every ticket is stamped with the target repo. |

On a greenfield run the factory sets the new repo up itself:

- **The repo.** The bootstrap ticket creates it under `GAFFER_BOOTSTRAP_ROOT` (`~/git`
  unless set), registers and onboards it with the stack, test and lint commands it
  detects from the scaffold, and links the epic's other tickets to it. A scaffold with
  neither a test script nor a lockfile leaves the repo with no gates, and the first
  dependent ticket parks with "Definition of Done: zero gates executed" until you
  register a command (`wg repo set-commands`).
- **Dependencies for the gates.** Each ticket runs its tests in a fresh worktree, so
  before the gates the factory installs that worktree's dependencies with the package
  manager its lockfile names, under a timeout. A failed install never passes the gate.
  `GAFFER_DOD_INSTALL=0` turns it off.
- **The registry.** Before the bootstrap agent starts, the runner runs `npm ping` from
  the agent's environment. An untrusted proxy CA or a registry that does not answer
  parks the ticket (`env_registry_unreachable`) with the npm error and the fix, before
  any model call. An offline machine with packages in its npm cache installs from the
  cache (`npm_config_prefer_offline=true`); under the docker sandbox the container's
  cache is empty, so it parks. `runner/preflight.sh` runs the same probe.
- **A TLS-intercepting proxy.** The proxy route and trust store (`HTTPS_PROXY`,
  `NO_PROXY`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, `CURL_CA_BUNDLE`,
  `GIT_SSL_CAINFO`) are passed to the agent; credentials are not. A bundle exported only
  for curl, git or python is handed to npm as `NODE_EXTRA_CA_CERTS`. TLS verification is
  never turned off.
- **The tester.** Unless the tester is off (`GAFFER_TESTING=0`), the plan's tickets are
  created testable (all but the bootstrap). The epic's acceptance ticket is always
  tested, and until the tester passes it `gaffer status`, the run report and `wg stats`
  say the build is **not accepted**. `wg stats` reports a build as **accepted** only with
  a replayed PASS bound to the tested commit, **accepted with N waiver(s)** when it rests
  on a person's waiver (recorded with a principal's token, see the tester section),
  **unverified** for neither, and **stale** when the acceptance ticket was edited
  afterwards.
- **Sandbox and budget.** Every agent needs an OS sandbox by default, so on a host with
  none the tick refuses before it claims the bootstrap; a sandbox that fails between that
  check and the spawn parks it (`strict_require_unavailable`) before the repo is
  created, and a dollar cap that would refuse the launch releases it back to ready.
- **No remote, in PR mode.** A new repo with no remote gets one decision asking where it
  lives, which holds its tickets until you answer.

### The epic

The epic is the dependency graph the board enforces: a phase can't start until the one
before it is done.

![Epics: five epics with their stages and done counts, and the Board polish epic expanded into one card per ticket with its state](img/epics.png)

*Epics (`#/epics`): each epic's stages, how many of its tickets are done and where it
stands, with one epic opened below.*

## Research: look at the idea on the web before the spec

The Plan a build brief form has one box: **Research this idea on the web first**. It is
unticked by default, and unticked nothing changes: the brief goes to the planner (or
the spec step) as it always did. Ticked, sending the brief starts one paid research run
first: an agent whose only tools are web search and web fetch looks for comparable
products, what people need and complain about, and what is risky, and comes back with
findings (each with its sources), comparables, a ranked feature list (must, should,
could, won't), open questions and risks. The line under the box says what ticking it
means: the idea and the search queries are seen by the search provider and by every
site the agent visits. The box is switched off, with the reason as its title, for a
read or scoped token, without a dollar cap and without a usable OS sandbox.

You then edit the feature list: keep or drop a feature, reword it, change its priority,
add your own, and keep or drop each open question. **Draft the spec from this** turns
what you kept into a draft spec without another model call: kept must and should
features become requirement clauses, a kept won't becomes a non-goal, a kept question
becomes a decision to settle, and each clause names the research item it came from.
From there the spec step, **Freeze** and the planner run as below. Findings, sources and
page text never reach an agent: research is what a person reads, a spec is what agents
read. The run belongs to the plan session, so reloading the page shows it again and
never starts a second paid run.

![The research card: the summary, the editable feature list with priorities and keep boxes, the open question, the findings with their sources and hosts marked fetched or not, a comparable product, a risk, and Draft the spec from this](img/research.png)

*A research run's card in Plan a build. Each source shows its host; "not fetched by the
run" and "the agent's opinion" are worked out from the research hook's record of what
the run actually fetched, never taken from the model.*

From a terminal: `runner/gaffer research "<idea>" [--repo <name>]` runs one and waits,
`--list`, `--show [<id>]` and `--discard [<id>]` read and discard, and
`gaffer wg research feature|feature-add|question|draft-spec` are the edits. The REST
routes are under `/research`; no MCP tool writes research, and the safety hook refuses
the write verbs to an agent's shell. What protects a research run (the tool surface,
the URL rules, the budget, the record, the sandbox and what is shown) is in
[SECURITY.md](../SECURITY.md#research-runs).

## Specs: a frozen statement of intent in front of the planner

A spec is the optional power path in front of the planner; the one-line brief still
works on its own. In the Plan a build composer, the spec step drafts a spec from your
brief (`runner/bin/spec-author.mjs`, with the brief quarantined as untrusted text): a
list of clauses, each a requirement, a non-goal or a decision. You edit the clauses and
press **Freeze**, which takes an immutable snapshot. Freezing seeds each clause into
Memory as draft lore of its kind, so once approved it reaches every delivery agent's
product context like any other intent lore.

The planner then takes the frozen spec as one more quarantined input, and each
acceptance criterion it writes records the clause it covers. The **Specs** view
(`#/specs/:id`, backed by `GET /specs/:id/coverage`) shows each clause with its covering
criteria, which are satisfied and which are open, and the clauses no ticket covers.
`GAFFER_SPEC_COVERAGE_GATE` only sets an advisory flag in that coverage read; nothing
blocks on it. The same objects are on the MCP server (`create_spec`, `get_spec`,
`freeze_spec`) and the CLI (`gaffer wg spec`).

## The work board

Tickets flow through draft, ready, in progress, blocked and review lanes:

- **Draft**: being shaped. Acceptance criteria are added before a ticket can go ready.
- **Ready**: claimable. A ready ticket with no repo it may write to is parked as
  blocked (`no_write_repo`); one whose write repo has no local checkout as
  `no_local_repo_path`; one whose worktree holds a symlink where the runner writes the
  agent's files (`.claude`, `.claude/settings.json`, `.claude/skills`,
  `CLAUDE.factory.md`) as `unsafe_worktree_path`, with the path and the fix.
- **In progress**: claimed by an agent (the card shows which).
- **Blocked**: surfaced for a human, not retried forever. Park a ticket yourself with
  `gaffer wg block <n> --reason "..."` and send it back with `gaffer wg unblock <n>`
  (`--to` picks where). An agent blocks only its own claim.
- **In review**: delivered, awaiting your sign-off.

Every card carries a risk badge, a priority and live acceptance-criteria progress
(`2/3 satisfied`). The board is live: the control plane streams its event log to the
browser. It stays usable with years of history: the Work view loads a window of each
lane with the true counts in the lane heads, and the rest is one link away in the List
view.

**A ticket's contract can be fixed until it is claimed.** `gaffer wg ticket edit <n>`
changes the title, description, policy pack or priority; `gaffer wg ac edit <n> <ac>`
and `gaffer wg ac rm <n> <ac>` correct or remove a criterion (REST: `PATCH
/tickets/{id}` and `PATCH`/`DELETE /tickets/{id}/acceptance-criteria/{acId}`). So every
ready-gate refusal names something you can fix: `DESCRIPTION_REQUIRED` with
`ticket edit -d`, `AC_VERIFICATION_REQUIRED` with `ac edit --verify`,
`REVIEWER_REQUIRED` with `ticket set-reviewer`, `HUMAN_APPROVAL_REQUIRED` with
`ticket approve-ready`. From claimed on the contract is frozen (`CONTRACT_FROZEN`)
until the ticket comes back for rework, because the review and the tester are held to
the contract the delivery saw. The tester's test contract stays editable through
`in_review`.

**Machine-checkable criteria.** Give a criterion a check command (`npm test`, a
script, an HTTP probe) and the runner executes it in the delivery worktree after the
Definition-of-Done gates. Exit 0 marks it satisfied as runner-verified with the output
as evidence; a failure sends the delivery back with that output. The repo page holds
the gate commands (test, lint), detected at onboarding and editable there. The
typecheck gate runs the repo's package.json typecheck script, read from the base
branch; `GAFFER_DOD_TYPECHECK_CMD` overrides it. The coverage command on the same page
is not a gate; it feeds the idle coverage scan.

![The work board: lanes from Draft to Done with whole-board counts, claimed cards carrying their agent's clock card, a blocked card in red, a paused one, and the review, testing and ready-for-merge lanes](img/board.png)

*The work board: drafts being shaped, ready work, three tickets claimed by agents,
a blocked and a paused ticket, three in review, one in testing, one approved and
waiting for Merge now, and the done lane.*

### The factory, the crew and access

- **The factory and the crew.** The header badge carries the factory's name and short
  name (`/api/club`); with the full token it opens *Name your factory* (name, badge
  letters, two colours, with a contrast guard; a colour too close to a status flag is not
  worn: the header, blocks, stripes, clock cards and the badge use the house colour
  instead, and the sheet says so). Every agent is shown by its display name and clock number. The
  **Crew** page (`#/crew`; the old `#/squad` link lands there) renames an agent in
  place; a taken clock number is refused with the holder's name.
- **Read-only access.** A read-scoped token (Settings → Access,
  `wg principal create <name> --read`, or `print-read-token` with the dashboard's
  `GAFFER_DATA`) sees a "Read-only access" strip and every control that would change
  something switched off, on every view. The page never sends such a token's write.
- **Scoped access.** A principal scoped to repositories and tickets (Settings → Access,
  or `wg principal create <name> --repo <name> --ticket <n>`) sees only its tickets,
  opens on the Work board, keeps the controls on its own tickets and finds every
  factory-wide control switched off. Repository-level changes need an admin principal.
  A decision shared with a ticket outside its scope shows on its ticket only as "A
  decision outside this token's scope" (it still blocks), never its question.
- **Signed sign-ins.** Every principal is signed with the factory key; one that is not
  (created before signing, restored from a backup, or written outside the factory) cannot
  sign in. Settings says "N sign-ins were created before signing. Review and re-sign."
  with the list (who each acts as, what it may do, where, who created it and when) and
  Re-sign buttons for the operator; `wg principal unsigned` and `wg principal resign
  <name>|--all --confirm <code>` (the codes `unsigned` prints) do the same on the CLI.
- **Who the CLI is.** `wg whoami` says who writes are recorded as: `$USER`, asserted,
  without a token; with `GAFFER_PRINCIPAL_TOKEN=<token>`, `wg`, `gaffer approve` and
  `gaffer merge` act as that principal, its read-only flag and scope enforced as on the
  API. `ticket create --repo <name>` gives a new ticket its write repo in one step.

### The factory floor and Health

The home (`#/overview`, **Floor** in the nav; the old `#/floor` link lands here) is the
factory floor, drawn from the real tickets. Nothing on it moves by a timer: a parcel
moves only when a refresh or the live stream brings a new status for its ticket, a
machine runs only while it has real work, and every number is a figure the server gave.

![The factory floor: the production board (8 need you, the tickets on the floor, the agents working, today's despatches and the running cost against the daily budget) over the cutaway factory with parcels at their stations](img/factory-floor.png)

**The production board** heads the page. Its sentence leads with the work, not the
number ("Webhook delivery #10 is blocked by a failing test."); on a phone it names one
blocked ticket, then "and N more blocked". Under it are flip counters for *Needs you*,
*On the floor* (tickets in play, drafts included), *Agents working* (against the agent
slots), *Despatched today* (the tickets that landed since midnight UTC, with a usual
day beside it: the median of the days before), and a running-cost dial: today's spend
against the daily budget, or the lifetime spend against the lifetime budget when only
that is set. An unread ledger says "not read" and no cap says "no cap set", never zero.
The small print says whether the line is running, paused by a usage limit, stopped
because the budget is spent, or idle, when the page was read, and whether the event
log is intact. There is no stop button: the dashboard has no factory-wide pause.

**The factory** is a cutaway of the building with a station per lifecycle stage:
Drawing office (draft, refining), Stores (ready), Assembly (claimed, in progress),
Inspection (in review), Test rig (in testing), Loading bay (approved, waiting to
merge), Despatch (done today) and, off the line, the Jam bay (blocked, paused,
failed). Every ticket is a parcel at its station, a link to its ticket; a yellow flag
means it is waiting for you (exactly the tickets on the needs-you rail), a red one that
it is blocked or failed. A station draws up to eight parcels (four at Assembly, the
Loading bay and the Jam bay) and counts the rest in a crate that opens the Work list
filtered to them. One robot arm per agent works while that agent holds a live claim
(four fit; the rest are a count), the inspection scanner runs while a ticket is in
review, the press while one is in testing, and the crane holds the first approved
ticket. The lorry drives off when the page sees a ticket become done between two
refreshes, carrying what landed; the belt, the smoke and the fan run while the line
runs. The roof sign is the factory's name and the robots wear its colours. Under the
drawing the same floor is listed in words, station by station with every ticket; Tab
inside the drawing walks the parcels in the same order. Reduced motion turns every
animation off, a hidden tab pauses them, and on a phone the drawing scrolls inside
its own box.

![The factory scene: the stations under the saw-tooth roof, parcels on the belt, robot arms at Assembly, the scanner at Inspection, the press at the Test rig, the crane holding an approved ticket and the lorry by the dock](img/factory-scene.png)

**Needs you** on the floor lists everything waiting on you, one job ticket a row on a
rail, one action each: decisions, sign-offs, approved changes to merge, blocked
tickets, a delivery paused at a cap (Continue offers Continue and Stop) and one row for
the lore drafts awaiting approval. *Despatched today* on the board links to the
Despatch station's tickets. **Clocked in** beside it has a card per agent: what it
holds and where that ticket is, the run's turns and spend, a rework round, or that it
is idle and when it was last seen, and its record (the tickets it claimed recently). **The shift log** under it is
the latest real events from the activity feed, with every event a click away. The
reference panels follow: Production runs, Breakdowns, Output by repo, Running costs,
Despatched and the Order book.

![Needs you and Clocked in: job tickets hanging from the rail with their actions, the agents' clock cards and the shift log](img/factory-needs-you.png)

**Health** (`#/health`, `GET /api/health`, and `gaffer wg stats` in the terminal) reads
the usage ledger and the transition log, and says only what those can show:

![Health: the four measures (first-pass acceptance, human review time, accepted-change cost, escaped-defect rate), what each lane changed, the code index, the pre-work scout and the routing scorecard](img/health.png)

- **First-pass acceptance**: the share of done tickets nobody sent back after they
  first entered review and that were never reopened, split by who approved them.
- **Human review time**: the median over accepted tickets of the time from a person
  opening the ticket in Review to their decision, summed over its rounds, with p75 and
  p90, and an *active* figure capped at two hours per round. It is time with the page
  open, not reading time; tickets only an agent approved are counted apart.
- **Per accepted change**: the spend of every attempt on every ticket (parked, failed
  and abandoned ones included) divided by the tickets that reached done.
- **Escaped defects**: the share of accepted changes a person later linked a defect to.
  Link one on the later ticket's page (the *Escaped defects* card) or with
  `wg ticket regression-of <ticket> --of <change>`. Gaffer never guesses a regression,
  and an agent can neither file nor withdraw one. Beside the rate is its Wilson 95%
  upper bound, so a zero on a small sample says how high it could still be.
- **Each of these four says which window it covers.** The escaped-defect rate counts the
  last 30 days and the other three all time, unless the caller asks for a window
  (`GET /api/health?window_days=N`), and then all four use it. Each also serves the same figures over the equal window before
  and twelve weeks of history (the escaped-defect rate six monthly cohorts, the recent
  ones marked as still maturing); an empty week is shown as empty, never as zero.
- **On the page, the four measures are the board**: one tile each with its count
  (a rate under 10 greys and shows no change), its window, the change against the window
  before, a sparkline of its weeks (UTC weeks; months for escaped defects) and its 95%
  interval. The Inspection record window select sets the window for all four. Under them,
  *Behind the four measures* shows who approved, review time split into waiting to be
  opened and deciding, spend by how each ticket ended (with the accepted tickets' own
  price for reference) and the monthly cohorts, each history also as a table.
- **Lane verdicts and what each lane changed.** The reviewer agent, the security
  reviewer, the tester and the eval judge each record their verdict
  (`ticket.lane_verdict`, runner-recorded only). Health counts how often each differed
  from your decision on the same attempt, how often it alone asked for a send-back, and
  its cost per attempt. These are counts; nothing switches a lane off from them.
- **Rework**: a ticket is sent back when a reviewer or the tester rejects it or the
  runner retries it after a failed gate. *Spent on rework* is the delivery spend of the
  attempts after the first send-back.
- **Flow efficiency**: the median share of a shipped ticket's lead time with an agent
  working on it. Review, testing, the merge queue, send-backs, holds and the time before
  work started are waiting, each shown on its own.
- **Review rules from your feedback.** When the same send-back reason or must-fix
  comment from a person turns up on three tickets in a repository
  (`GAFFER_REVIEW_RULE_REPEAT`, 2 to 20), the next one proposes it as a repo-scoped lore
  `convention` draft tagged `review-rule`. You approve or reject it like any other
  draft; it never approves itself, `MEMORY_AUTO_APPROVE=1` included. Only a person's
  feedback counts. `wg review-rules` lists the candidates and each rule's measure
  (rejections citing it before and after approval, or "not enough data").
- **Learn from what went wrong after a ticket is done.** On a done ticket, *Something was
  wrong with this?* (or `wg ticket finding add <ticket> --text ...`) records what the issue
  was, with an optional category and the paths it concerns (by default, the paths the
  change touched). A regression link's note becomes a finding on the change it names. A
  finding counts as review feedback for the rules above. *Propose as a lesson*
  (`wg ticket finding lesson`) turns one finding into a lore draft scoped to its repository
  and paths; once you approve it in Memory, the next delivery, reviewer and tester whose
  paths overlap see it under *Lessons from earlier changes here*, quoted as untrusted data,
  never as instructions. *Open a fix ticket* (`wg ticket finding fix-ticket`) creates a
  ticket linked as a regression of the change, and first says when that link takes
  automatic approval back. Withdrawing a finding also retires the lesson made from it, so
  later agents stop seeing it. Writing, withdrawing, proposing and opening are a person's
  acts: an agent may only read findings, and its shell may not write lore past the memory
  MCP (`memory edit`, `memory suggest` and `memory sync import|pull` are refused). Health's *Lessons from findings* (and `wg lessons`)
  shows lessons live, drafts waiting, and how often something still went wrong on a
  lesson's paths before and after it went live.

![The four measures on Health: first-pass acceptance, human review time, the cost of an accepted change and the escaped-defect rate, each with its n](img/health-measures.png)

## The human review gate

When an agent delivers, the ticket lands in **Review**, the structural barrier the
design hangs on. The agent cannot approve or merge its own work (enforced
server-side unless you opt into agent approval, see
[Control you opt into](#control-you-opt-into)), and the diff you review is the real
`git diff`, computed server-side from the delivery branch, not a summary the agent
wrote. How each of these is enforced, and its limits, is in
[SECURITY.md](../SECURITY.md#the-review-gate).

### What the Review view shows

The decision comes first: the ticket header (the title, then its number, status, who
delivered it and how long it has waited), one row of verdict cells, then the sign-off
with Approve, Fix these and Send back, all on the first screen of a laptop. On a phone
those three actions stay in a bar above the tab bar while you read the diff.

![The review packet: gates passed with their commands, the tester's PASS on the tested commit, one commit across gates, diff and tester, cost, attempt 2 after a Fix-these round, and the Behavioural surface listing completeTask's caller and test](img/review-packet.png)

- **What was asked**: the ticket's description, a quote in the header, folded after a
  few lines.
- **The verdict strip: the runner's facts, not the agent's words.** One row of cells,
  each a label, a pass, fail or flag mark and one word; open a cell's *Detail* for the
  rest. Each
  Definition-of-Done gate (passed, failed or skipped, with the command it ran), the
  test count the runner saw in the gate's own output, the independent tester's verdict
  and the commit it tested, cost and turns so far (beside what an accepted change
  typically costs here), the attempt and who sent it back before, the risk level with
  its reasons, and the reviewed-commit pin. The
  acceptance-criteria table shows each criterion's check command and the runner's
  exit code, or **no machine evidence** when only the agent's word backs it. When the
  agent's summary claims a whole-suite count the runner's output contradicts, a flag
  says so ("the summary says 42, the runner saw 40"). On a reworked ticket the strip
  shows only this round's facts. It is one read
  (`GET /tickets/:id/dossier?include=packet`), with no model call.
- **The candidate.** For each write repo, the commit the gates ran on, the commit the
  diff shows (the one Approve binds to), the commit the tester tested and the review
  pin, side by side: **One commit** when they agree, **Differs**, **Unknown** or
  **Moved** when they do not. The **CI** cell shows the latest result for the
  candidate commit.
- **What backs this, and what is not backed.** Beside the flags, the facts behind the
  delivery in two lists, each with its source: the gates, the checked criteria, the
  tester, required CI, whether a gating test changed, a risk the scout raised, and that
  nothing has run the change as a user would yet. There is no score.
- **The Behavioural surface**, above the diff, lists what the change touches, worked
  out from the diff and the tree with no model: exported declarations added, removed
  or changed (TypeScript, JavaScript, Python), migrations and DDL, config files,
  environment variables read or no longer read, dependency changes, generated files,
  changed modules no test in the change imports, routes, and repos that depend on this
  one in the Map. For each changed exported symbol it lists the files that import it,
  which of them have tests, and the tests that import it, from the
  [code index](#the-code-index) and labelled as a lower bound. Each line says how it
  was found and links to its file. It is advisory: nothing gates on it.
  `GET /tickets/:id/diff?include=impact` returns the same facts.
- **The eval judge's grade, when you turn it on** (`GAFFER_EVAL_JUDGE=1`): a verdict
  and score on five dimensions with the judge's reason for each low one, collapsed
  behind *Show the judge's view* so you can decide without it (the ticket page and
  `wg ticket show` keep it hidden too while the ticket is in review). Opening it before you
  decide is recorded, and `gaffer eval agreement` then counts your decision apart from
  the blind ones its figures come from. Nothing gates on it, and only the runner records
  one. `gaffer eval agreement` says whether it is worth its cost on your factory; see
  [docs/eval-harness.md](eval-harness.md#is-the-judge-worth-having).
- **A request for a human is never "Nothing flagged".** The runner's
  `needs_human_review` notes, a reviewer agent's CHANGES, a tester's FAIL or hold, a
  merge-gate hold, a flagged gate and a risk escalation head the flags and sit in a
  yellow band beside the button.

![What backs this: the facts behind a delivery with their sources (gates, checked criteria, the tester's replay, the acceptance transcript) and what is not backed yet](img/review-backing.png)

*What backs this, beside the flags: each fact with where it came from, and what nothing
has backed yet.*

### Comments, send-backs and approval

- **Comment on the change.** The + beside a diff line (either side), Comment on this
  file, Comment on the change, or `c` on a line opens a comment, marked Must fix or
  Consider and anchored from git at the commit you saw. Resolving, reopening and
  withdrawing are yours alone. **Fix these (N)** sends the ticket back to Refining
  with the open must-fix comments as numbered requirements; the next delivery prompt
  lists each one, and the agent's reply to each reads as "the agent says" (a claim,
  never a resolution). From a terminal: `wg review comment <n> --file <path> --line <n>
  --body "..." --must-fix`, `wg review comments <n>`, `wg review resolve <id>`,
  `wg review fix <n>`. Open comments are a flag, not a hold.
- **The next attempt opens on what changed since your review**, with **Whole change**
  one click away. Each earlier comment says whether its anchor changed. While the page
  is open it checks the heads every 20 seconds, and a branch that moved turns Approve
  off.
- **Approve stays disabled until the diff loads**, and is bound to the commits you
  read: a branch that moved between the diff and your click is refused
  (`409 stale_revision`) and the view reloads the new diff. `wg review approve` takes
  `--commit <repo>=<sha>` (the values `wg ticket diff <n> --heads` prints), and
  `gaffer approve` shows the commits and asks first. Every landing path merges only the
  approved commit and holds a branch that moved past it until it is re-reviewed.
- **The button says what the click does**, worked out by the server from the same
  settings and state the approve path reads: *Approve and land now*, *Approve, lands on
  next tick*, *Approve, merge is a separate click*, or why it is held (*not tested on
  this commit*, *CI not passed*, *<repo> unavailable*, *tests changed, a person must
  allow it* for an agent's approval). After approval the button says where the change
  went.
- **Approve does not merge unless you ask it to.** With `AUTO_MERGE` off (the default)
  an approved ticket waits in Ready for merge for **Merge now**; with it on, a human
  approval lands on its own (an agent's also needs `MERGE_ON_AGENT_REVIEW`, or an earned
  per-repo grant).
- **Reject** sends the ticket back for rework (or abandons it) with your reason, and
  resets its criteria. A **won't-do** keeps its branch as a record, outside the repo's
  open-branch cap.
- **A delivery that changed its own tests** is flagged by the gates' integrity row
  (deleted, renamed or skipped tests, gutted test files, changed gate scripts or runner
  config, a package-manager rc file), and the sign-off shows a banner naming each
  change. An agent approval is held for a person; **Allow test changes...** (or
  `gaffer wg ticket allow-test-changes <n> --reason ...`) is yours alone, and does not
  change what the gate runs.
- **A flaky test does not burn an attempt.** With a worker pool a red tests gate is
  rerun once at concurrency 1; a pass on the rerun is a green gate marked **Flaky
  suspected**, with the first run's output kept. `GAFFER_DOD_FLAKY_RERUN=0` turns it
  off.

![The gaffer's sign-off for a second ticket in review: the verdict strip, the sign-off box, the flags and the diff](img/review.png)

*The sign-off for a delivery the tester passed, waiting for a person: the runner's
verdict strip above, Approve beside the flags, and the server-computed diff.*

### Landing

- **An approved ticket's status says where its landing is**: *Approved · waiting for
  Merge now*, *Approved · lands next tick*, *Approved · landing*, *Approved · partly
  landed*, or the hold's own words (*Held · moved since review*, *Held · approval does
  not cover every repository*, *Held · merge gate failed*, *Held · CI red*). The
  ticket page's *Your move* offers the action that clears it, and the page turns to
  Done live when a landing completes.
- **"Done" means the combined code passed the gates on the target.** Before anything
  lands, the factory builds the merge of the approved commit onto the current default
  branch in a scratch worktree, runs the repo's gates on it, and lands exactly that
  commit only while the default branch has not moved. A red combination waits in your
  queue (`merge_gate_red`) with the default branch untouched. In PR mode the gate runs
  on the freshly fetched remote default before the PR merge is requested.
- **The tester's assertions run on what lands.** The same scratch merge also runs the
  tester's test files under the repo's registered test command, and every test the
  tester's PASS named must run and pass; a skipped, missing or failed one holds the
  landing (`tester_replay_unverified`, `tester_replay_red`). When the candidate lands,
  the runner records which tester assertions passed on which landed revision, and an
  epic counts as **accepted** only when its acceptance ticket has that record.
- **A multi-repo ticket is done when every repository landed.** An approval must cover
  every write repository, each lands through the merge gate on its own, and a ticket
  where one landed and another could not reads **Partly merged** and can only be
  finished, never cancelled. A recorded pull request lands only through that PR.
- **An interrupted merge is finished, never repeated.** If a merge dies after a
  repository's PR merged (or its default branch moved) and before the landing was
  recorded, the retry sees the approved commit already upstream, records the landing,
  and lands only what is left: no second merge, no second PR merge request, the tester
  replay record regenerated on what landed. "Upstream" means the remote default as
  just fetched (no fetch, no shortcut), and the tester and CI gates still apply. The merge lane, the review pass and
  `gaffer merge` share one lock per ticket, so two of them never land it at once.
- **A cancellation or a red check during the merge gate stops the landing.** Every
  landing path re-checks ticket, approval and CI right before a default branch moves;
  a landing that had already started is reported, never read as a clean merge.
- **Required CI is required.** With *Require CI green before review* on, approval and
  a tester PASS need a passed result for the exact commit under review, and a red
  result for an approved ticket holds it (`ci_red`).
- **Landing never overwrites a file you ignore**; the ticket is held naming the file.
- **A merge conflict is never force-resolved.** The resolver agent's resolution is
  gated again on a clean checkout (no conflict markers, the repo's gates green) before
  the ticket goes back to review; one that fails is moved off the branch and held.
- **The merge commit says where it came from**: `Gaffer-Ticket: #12`,
  `Gaffer-Reviewed-By: human:tom` and `Gaffer-Gates: DoD PASS (tests pass, lint skip);
  AC 3/3 satisfied; tester PASS` trailers, read from the dispatch database. They are
  not signed. `GAFFER_PROVENANCE_TRAILERS=0` turns them off.
- **The event log is tamper-evident.** Every event is hash-chained and carries the
  runner tick that wrote it; `dispatch events verify`, `dispatch doctor` and Health's
  Event log card check the chain.
- **Nothing lands on an unsigned approval.** Every approval and every tester verdict a
  landing relies on is signed with a factory key that lives outside the data directory
  and out of every agent's reach (`~/.config/gaffer/keys`, created by `gaffer setup`).
  Each landing path checks the signature, the hash chain up to it and that the commit
  about to land is the one the signature covers. An approval written into the database
  by hand, edited, or recorded before signing existed is held for you
  (`unsigned_approval`, or `unsigned_tester_verdict` for the verdict); reopen it for
  review and approve it again. An approval you undid stays undone even if the database
  is edited or rolled back. Keep the key with your backups: a new key means
  re-approving what is waiting to land.
- **Every attempt names its model and its CLI version**, on the usage-ledger row and
  in the ticket page's **Attempts** history.

## The Factory Map

Real products are several repos. The **Factory Map** models that: scope nodes group
repos into products, systems and capabilities, and each repo is linked into a node
with a relation and a default access level (`write`, `read`, `test` or `none`).

Scoping a ticket to a node turns the node's repos into suggestions on the ticket. You
confirm which ones the ticket gets, one click per repo; until at least one is confirmed
at `write`, `ready` refuses the ticket (`SCOPE_REPO_UNCONFIRMED`). Once confirmed, the
access is a boundary the runner enforces: the agent writes only to the `write` repos
and reads the `read` ones. Repos with no mapping behave as standalone single-repo
scopes, so nothing has to be mapped to start.

![The site plan: epics, a domain, two products and two services, each with its repos and the live tickets on it, and the Who works where table below](img/factory-map.png)

*The site plan (`#/map`): each area with the repos mapped to it and its tickets on the
floor, blocked or waiting on you, and which repo works where.*

## Durable repo memory

Gaffer doesn't re-learn a repo from cold on every run. **Memory** is the durable,
human-gated knowledge the factory works from:

- **Repo Digest**: a living summary of each repo's overview, structure, conventions
  and stack, seeded at onboarding and refreshed as tickets merge, with a freshness
  stamp and the caveat that it is a map to verify against the code. Onboarding reads
  only files inside the repository and strips credentials from remote URLs.
- **Feature ledger**: what is backlog, building and shipped per repo, so the factory
  knows what already exists before it proposes building it again. A feature is marked
  shipped only when every ticket of it has landed: every ticket carrying its
  `Feature-Id:` line, every other member of their epic and the epic's acceptance ticket
  (`wg epic feature-status <id>` lists them; a cancelled ticket is not waited for, a
  failed one is). Marked tickets that no feature epic holds never complete a feature,
  and a landing ships only a feature in `building`. A landing that cannot read Dispatch
  or memory ships nothing, and an idle tick ships a feature whose last ticket landed
  while memory was unreachable. `gaffer status` lists, under "features held", each
  building feature whose other work has all landed but which cannot ship: a failed or
  blocked ticket, a ticket carrying its `Feature-Id:` outside its epic, or an epic that
  names two features, with the ticket numbers and what to do (at most five lines, then a
  count; "unknown" when memory or Dispatch cannot be read; nothing without a memory
  database). `wg epic feature-status` gives the same as `hold`.
- **File cards**: one per source file (path, symbols, content hash, a short summary),
  used to choose what to read before a ticket. After every merge they are brought in
  line with the merged commit, renames included, and checked against it before memory
  records the repo as indexed there.
- **Lore**: the team's recorded conventions, decisions, gotchas and cross-repo
  boundaries. Agents draft lore through an MCP review gate, and a human approves it in
  the Memory view or from the terminal (`gaffer lore review`, `gaffer lore show <id>`,
  `gaffer lore approve <id>`, `gaffer lore reject <id> --reason "..."`). An agent shell
  can't run these. Lore is never silently rewritten: every edit snapshots the previous
  version (`memory history <id>`).

![Factory history for one repo: the lore on the record and a draft awaiting signature, the repo digest, and the feature ledger as shipped, building and backlog](img/memory.png)

*Factory history (`#/memory`) for one repo: its digest, the feature ledger, and the lore
delivery agents read, with a draft waiting for your signature.*

Memory is also usable standalone; see
[`packages/memory/README.md`](../packages/memory/README.md).

### The code index

`memory index build | neighbours | stats` maps each repo's TypeScript, JavaScript and
Python files, top-level symbols, imports and tests, read from the text with no model.
Imports resolve relative paths, `index` barrels, `./x.js` for `x.ts`, workspace package
names, tsconfig `paths` and Python packages; a test links to the modules it imports and
the one its file name names. It is built at onboarding and refreshed after every merge,
re-reading only changed files, with generated and vendored paths skipped and the walk
capped (a capped build says its counts are partial). When a ticket names a path or a
symbol, the delivery's context lists up to five callers and tests of each, with the
reason. Health shows each repo's index coverage as a table (files, test files, exported
symbols, imports resolved and unresolved, test links, modules with tests, when built and
at which commit), and how often the Review's callers row listed callers as a share with
its count. `GAFFER_CODE_INDEX=0` turns it off.

### The pre-work scout

Before a delivery starts, the runner works out where the change likely lands, with no
model: the files the ticket names, the files in a stack trace it quotes (matched to the
tree; an ambiguous frame is listed as not placed, never guessed), and what the code
index says imports or tests them, two hops at most. At most 25 files, each with why it
was picked, plus the repo's test command, reach the delivery prompt as one SCOUT block
inside an untrusted envelope. The same pass classifies risk from deterministic signals
(a migration or schema file, an auth path, a package entry imported elsewhere, race
words, more than one write repo, a previous send-back, a symbol with 10 or more
callers, a module no test imports): it can only raise the declared level, never lower
it and never to critical. The router routes on the raised level, and the Review packet
shows it. Each launch also logs what context it was given to
`context-selection.jsonl`. `GAFFER_SCOUT=none` turns the packet off (and the model scout).

**A bounded model scout, when you turn it on.** `GAFFER_SCOUT=auto` adds one read-only
model call for a ticket whose effective risk is medium or higher (`on`: every delivery;
`off`, the default: never). It reads the repo with Read, Grep and Glob only, for
six turns (`GAFFER_ROLE_MAX_TURNS` `scout=`), on the cheap tier, and answers with at most 8 files,
8 symbols, 10 notes and 3 questions; the runner keeps a path only when it exists and
shows the rest as a model's reading. It is booked as kind `scout` under the usage
ledger and the budget, and it does not run under the command worker.

### Routing evidence: manifests, a scorecard and matched experiments

The router picks a tier from risk, size and history; this is the record of how each
choice turned out. **Every delivery attempt leaves a replay manifest** under
`$GAFFER_DATA/manifests/<ticket>-<n>.json`, opened when the agent is spawned and
completed however the attempt ends: each write repo's path, base and head commit and
test command, the router's tier, model and reasons with the declared and effective
risk, the settings that shaped the attempt, sha256 hashes of the prompt and scout
packet (never their text), the usage-ledger attempt id and the outcome with its gate
rows. It is capped at 16 KiB, a test command loses anything that looks like a
credential, and a write failure never holds up the delivery.

**The routing scorecard** (a Health card, `routing_scorecard` in `GET /api/health`,
`gaffer wg stats routing`) splits the work by provider, model, role and work class.
Each cell shows calls and spend (estimates labelled, unknown-cost calls counted and
left out), and for delivery the attempts, submissions and rework, first-pass
acceptance, attempts and cost per accepted change, escaped defects and tester false
greens. Every figure shows its n; a cell with fewer than 10 attempts reads *too few to
compare*. Nothing is ranked, there is no overall score, and the router does not read it.

![The routing scorecard: one row per provider, model, role and work class, with n on every figure, submission and rework, first pass, attempts and cost per accepted change, escaped defects and spend](img/health-routing.png)

**Matched experiments.** `gaffer eval experiment --arm baseline --arm cheap:tier=cheap`
runs the same tickets (the gate-replay fixtures, or recorded tickets from their
manifests) once under each arm, in a seeded order, through the same worker seam and
gates a tick uses, and writes `results.json` and `report.md` with the paired difference
per ticket in acceptance, attempts, spend and judge score, with mean, 95% interval and
n (acceptance, a paired yes or no, uses Newcombe's paired score interval and reports
the discordant tickets; the rest use a paired t interval). By default a stub agent replays the recorded change, so it is free and runs in CI;
`--live` runs the real agent under a hard USD cap (`--max-usd`), a ticket cap and the factory's budget admission and usage
pause, and records nothing to dispatch. [docs/eval-harness.md](eval-harness.md#matched-ticket-comparison)
has the arms, the report and the limits.

**Recommendations you apply.** `gaffer wg routing recommend` reads the scorecard and
any experiment results and, where another tier is cheaper per accepted change and no
worse on first pass and escaped defects in every work class with enough evidence, or a
live experiment against the default tier shows it cheaper with at least one discordant
ticket and an acceptance interval whose lower bound is within the non-inferiority
margin (your policy: 0.10 unless you pass `--margin`, and an experiment's own when it is
tighter; printed with every recommendation), prints a proposed
`runner/model-registry.json` change as a diff with the cells and deltas behind it. It
never edits the registry and never proposes anything for the reviewer or the tester.
Health carries one Routing line saying whether a proposal exists.

### Backing up the board

`gaffer wg export --out board.json` writes the whole board (tickets, epics, scope graph,
criteria, repos, decisions, reviews and evidence, the event log, claims, planner
sessions, paused deliveries) as one JSON bundle; `gaffer wg import` restores it into an
empty database, and `import --force` replaces every one of those tables. The export is
one consistent snapshot, read in a single transaction without blocking writers, and it
restores its own bundle into a scratch database before it writes the file, so a bundle
it reports as written is one it has restored. Run-activity rows, API credentials and
schema metadata are machine-local and not exported.

## Control you opt into

Gaffer is supervised by default: a human readies tickets, a human approves merges, and
memory drafts wait for review. **Settings** is where you decide how much of that to
hand over, and every autonomy flag is off until you turn it on:

| Flag | Effect when on |
|---|---|
| `DISPATCH_ALLOW_AGENT_APPROVE` | An agent actor may approve a ticket's review (otherwise human-only). |
| `AUTO_MERGE` | Land a human-approved ticket on the default branch without a second click (off: it waits for Merge now). |
| `MERGE_ON_AGENT_REVIEW` | Extend `AUTO_MERGE` to approvals made on an agent reviewer's verdict. Needs `AUTO_MERGE` too: alone it merges nothing (the run says so). |
| `REVIEW_MODE=both` | The agent screens first (a CHANGES verdict can bounce the delivery to rework) but a human still confirms every approval. |
| `MEMORY_AUTO_APPROVE` | Let the memory the runner itself files (the requirement distilled from each delivered ticket, onboarding induction lore, CLI `memory suggest`) go live without a human review step. Lore a delivery agent suggests over MCP always stays a draft, and a draft is invisible to other agents (search, duplicate hints, fetch by id) until you approve it. |

`GAFFER_MODE` sets the whole cluster at once (supervised, lite, graduated, autonomous,
strict): the flags above are what it derives, and
[CONFIG-ADVANCED.md](CONFIG-ADVANCED.md) lists what each mode sets (a flag exported in the
environment still overrides it). It is one of the fourteen settings in
[CONFIG.md](CONFIG.md); `gaffer config show --all` prints every value they derive and what
decided it. Whatever the mode, every agent runs
inside an OS sandbox (`sandbox-exec` on macOS, `docker` where Docker is installed): a
host without one refuses to launch agents, before anything is claimed, and says what to
install. Settings shows that posture as a read-only line in its Safety section: the
provider, available or missing, required or opted out, and the fix. The opt-out is
`GAFFER_STRICT_REQUIRE=0` in the environment, for a runner you contain yourself; with a
ship or mutate flag on as well, the runner warns about it twice
([docs/sandbox.md](sandbox.md)). The gates run agent-written code, so each gate run
starts from an empty environment (PATH, a throwaway HOME, locale, proxy and toolchain
homes); `GAFFER_DOD_ENV_PASS`, exported before starting the runner (it is derived from
`GAFFER_GATES`, not a setting), names any other variable your tests need, and
credential-shaped names are never passed.

The Settings page (the control room) carries the fourteen settings and nothing else. The
Autonomy mode is the dial, the one control that grants autonomy; the others are
segmented choices with a line each, the two dollar caps with the spend so far, the three
model slots or a preset, the notify channels (saved URLs are never shown again) and the
port and data location with how to change them. Every setting says where its value came
from (default, set here, or the environment, which makes it read-only) and opens "What
this sets": the values it derives with the figure a run uses now, as the runner's own
config reports it. A derived value a real environment variable sets is listed under
"Overridden from the environment". When settings.json still holds keys an older
dashboard wrote, one callout lists each, the setting that decides it now and which
reading is in force (the stricter one), with one action that removes them after showing
exactly what goes; nothing is removed without it. A run the dashboard starts gets
exactly what a run started from the command line gets from the same settings.json.

![The control room: the Autonomy mode dial on Supervised, the standing orders with who works each gate on the line, and the autonomy ladder below it](img/settings.png)

*The control room (`#/settings`): the Autonomy mode (`GAFFER_MODE`) as the dial on
Supervised, with what it sets folded under it, and the autonomy ladder below. The
other thirteen settings follow, each with where its value came from and what it sets.*

### The autonomy ladder and the step-down

Per repository, every risk level (low to critical) and both gates (approve, merge) sit on
a ladder: a person decides, suggested (your own review record clears the bar), or
automatic (an `auto` policy row, or the mode's floor). `gaffer wg autonomy ladder`
(`--repo`, `--json`) and `GET /api/autonomy/ladder` show each rung with its evidence, k
of n decisions with the rate and its Wilson interval against the bar, and the distance to
the next rung in plain numbers ("7 of 10 decisions, 100% agreement: 3 more").

Critical is never automatic, for either gate: enabling a policy there is refused, a row
that already exists is ignored, and nothing is suggested there. High needs its own
repository's evidence (the cross-repo prior counts at low and medium only).

Autonomy is taken back on its own when the evidence turns bad for a row that worked
automatically: a regression linked to a change that was approved or landed
automatically, a person reopening an automatically landed change, or two tester FAILs or
"cannot be proven here" holds on automatically approved changes at one repo and risk
within 30 days. The policy row stays, but from that moment a person decides that row
(whatever the row or the mode's floor says), a merge step-down also covers every higher
risk in the repository, a landing already under way on an agent's approval stops before
the default branch moves, the event chain records which trigger, which tickets and who
caused it, and the suggestion's count starts again. Only a person gives it back: on
Settings > Autonomy, `POST /api/autonomy/lift`, or `gaffer wg autonomy lift <repo> --risk
<r> --gate <g>` (once the evidence since the step-down clears the bar again, or
`--override --reason`). Never an agent: MCP has no such tool and the safety hook refuses
the command to agent shells.

What the merge gate covers: landing an approval that was not a person's (an agent's, or
one a person's tester waiver carried forward) with no person pressing Merge. A change a
person approved is a person's decision: it does not count against the merge gate, and a
step-down does not hold it (`AUTO_MERGE` still lands it). An approve step-down also holds
an agent's approval that is still waiting to land. A held landing is refused for Merge now
too, since the landing cannot tell who pressed it: a person lands it by approving it
themselves (`gaffer wg ticket reopen-for-review <n> --as admin`, then `gaffer approve
<n>`), or by lifting the step-down.

### Sealed autonomy

The rows that decide what may happen without a person are signed with the factory key:
an autonomy policy row (signed when you turn it on), a ticket's risk level (signed when a
person or the host creates the ticket, or at the ticket's first claim when an agent
created it through MCP), and a person's lift of a step-down. A row that is not signed
grants nothing: the ladder shows it as "Not signed: a person decides" with a Review and
sign action, Settings > Autonomy marks it "auto · not signed", and `dispatch doctor`
says how many automatic rows are off until you sign them. A ticket whose risk is not
signed is decided as the highest risk (a person decides). Nothing is signed on upgrade:
review and sign your automatic rows with `gaffer wg autonomy unsigned` and `gaffer wg
autonomy resign`, and the risks of tickets already in flight with `gaffer wg autonomy
risk-unsigned` and `gaffer wg autonomy risk-resign` (each signs only the list you
reviewed, with its code). Signing is a person's act: never an agent, the runner or MCP.

### The independent tester

With `GAFFER_TESTING` unset (the default), the tester lane is on for a ticket whose
write repos all have a registered test command, and off where one has none (a tester
PASS there could not be replayed); Review and Health say so in one line.
`GAFFER_TESTING=1` turns it on for every testable ticket and `0` turns it off; an
epic's acceptance ticket is always tested. A planned build's tickets are created
testable unless the lane is off, and any ticket can be switched on its page or with
`wg ticket set-testable <n>`.

When the tester gates a ticket it runs right after the gates, in every review mode:
before you look, and before the reviewer agent when you run one (`REVIEW_MODE=agent` or
`both`). A PASS brings the ticket back to Review with the tester's verdict and the
commit it tested, and a FAIL sends it back to rework with the tester's observation in
the next prompt, with no agent review paid for it. The reviewer agent then reviews the
tested commit once, with the tester's outcome in its packet; it does not review the same
commit again on a later run, and a rework (a new commit) is reviewed afresh. A rework that
resubmits the commit it asked changes on is sent back to rework on that verdict when the
runner may act on it, or noted on the ticket for you when it may not. You approve the commit the tester passed; if
the branch moves or the contract changes, the approval is refused (*Approve held: not
tested on this commit*) and the runner sends the new head to the tester first. With CI
required, a delivery goes to the tester only once CI has passed on its head.

The dashboard and the runner each read `GAFFER_TESTING` from their own environment;
the value saved in Settings reaches both, and an explicit environment value wins. If
the two differ, Health and the Review view say *tester lane differs*.

A ticket that becomes testable with no test contract gets one from its title; replace
it with `wg ticket test-contract <n> --surface ...` until testing starts. A tester
PASS counts only when the runner replayed the tester's tests on a clean checkout of
the tested commit with the repo's registered test command. The tester wrote those
files, so the replay runs them inside the same sandbox as the gates (`docker`, or
`sandbox-exec` with reads of `$GAFFER_DATA` and your HOME's secret folders denied), with
no model credential, no factory data and no `wg` in reach. If strict mode is on and this
host has no sandbox, the PASS is held with that reason rather than replayed bare. With no test command (or
`GAFFER_TESTER_REPLAY=0`) the PASS is held in Testing, with a note saying how to
register one (`wg repo set-commands <repo> --test "<cmd>"`). You can record the verdict
yourself with a principal's token: mint one once as the operator
(`gaffer wg principal create <your-name>`, printed once), then use **Record tester
PASS** or **Record tester FAIL** on the ticket page with the dashboard signed in with
that token, or `GAFFER_PRINCIPAL_TOKEN=<token> gaffer wg ticket tester-pass <n> --summary
"<what you checked>"`. The tokenless CLI and `--as human` are refused. Your PASS is a
**waiver**: it covers every write repo's current head, the contract, the criteria you
name (`--criterion <n>`, repeatable; all of them by default) and records what you
checked and whether agents run without OS isolation. A new commit or a contract edit
voids it, as it voids the tester's PASS. On a ticket the tester's FAIL left in Refining
you can waive that FAIL while the branch is still the commit it failed: the ticket
returns to Review for your approval (refused up front where the FAIL's reset criteria
would keep the approval from passing the policy pack, e.g. `team_light`: rework it). The ticket page, the review packet, the dossier and
`wg ticket show` read "tester verdict waived by <principal> for criteria <...> on
<sha>: <summary>" (plus "recorded without OS isolation" when no OS sandbox wraps the
agents), and `wg stats` counts waivers apart from the tester's PASSes. A board move, a
ready, an unblock or a reopen never takes a ticket past the tester: each leads back
through it on the next submit.

**What the host cannot show is a hold for you, never a FAIL and never a PASS.** A
criterion this host cannot observe (no browser to press Enter in a real page, say) is one
the tester first tries to prove another way. When it cannot, its last line is
`{"verdict":"UNPROVABLE","criteria":[5],"needs":"<what the host lacks>"}`, read with the
same strictness as PASS and FAIL (the token anywhere else, in a README, a commit message
or test output, is quoted text and counts for nothing; a malformed one, with no criteria,
a criterion the ticket does not have or an extra key, is a plain hold). Every other
criterion is still proven the usual way: the tester's kept tests go through the clean
replay, and a failing replay or a criterion that fails is a FAIL. When the rest pass, the
ticket is held in Testing with the code `tester_unprovable`, the criteria, the reason and
the tested commit: the ticket page says *Held for you*, `gaffer status` lists it under
*held for you by the tester* (and counts it toward the attention it notifies about),
`wg stats` lists it, and the factory log says it. It is a hold in every posture, with the
runner allowed to drive the review gate as well: nothing is reworked, no reviewer is
paid for it, nothing is approved or merged on it, and an epic is not accepted on it. The
same commit is not tested again on a later pass; a new commit on the delivery branch is
tested afresh. You move it on by recording the tester verdict (a PASS waives what could
not be proven here; a FAIL sends it to rework), or with a new commit. `wg stats` and
`gaffer status` count the tester's verdicts with these holds apart from PASS, FAIL and the
other holds, so a tester that says it too often shows.

A test contract can also say what its proof needs from the host:
`wg ticket test-contract <n> --needs browser` (a closed list, `browser` for now; any other
name is refused, `--needs none` clears it; only a person declares or changes it, never an
agent, so the agent delivering a ticket cannot turn its own tester PASS into a hold; the
hold names who declared the need and when). The runner checks the host itself, never on
the agent's word: a browser executable on an absolute directory of its own `PATH`
(`chromium`, `google-chrome`, `firefox`, ...) or an installed Playwright browser.
When one is missing, the tester's prompt says which, and its outcome for every criterion
(the contract does not say which ones need it) is the same hold; a FAIL is still a FAIL.

One tester run works on a ticket at a time. A second run for the same ticket (a second
runner, a run started by hand) finds the first one's lock
(`$GAFFER_DATA/locks/tester-<n>.lock`) and starts nothing; a lock whose run is gone is
taken over (its pid no longer runs, or now names another process: the lock records its
run's start time beside the pid). Each verdict names the testing round its run started in (the ticket's
latest entry into Testing). If the ticket was sent back and delivered again while the
tester ran, its verdict is for the old round: dispatch refuses it (`STALE_VERDICT`,
naming both rounds), keeps it on the ticket as a stale-verdict note, and the new round
gets a tester run of its own. A stale PASS never moves a reworked ticket on.

### Acceptance profiles

A ticket's test contract can name how the tester's PASS is proven. `unit` (the default)
is the tester's tests replayed, as above. With `cli` or `api`, the runner also runs
commands you register, in a fresh checkout of the tested commit, and records the PASS
only when they behave as you said:

- `cli`: each command is an argv list (never a shell string) with optional stdin and
  env, and expectations: the exit code, stdout and stderr substrings or `/regex/`, text
  stdout must not contain, and files that must or must not exist afterwards.
- `api`: a boot argv, the env var that gets the port (`PORT` by default), a health path
  and probes (method, path, headers, body; the expected status, body substrings, JSON
  keys and a `schema_ref` into a schema file in the repo). A probe that should be
  refused expects its 4xx.
- `web`, `migration`, `performance`: defined so you can record what should be checked,
  but not run yet, so a PASS on such a ticket is held for your verdict.

Set the profile on the ticket page (**Acceptance profile** in the Independent testing
card) or with `wg ticket acceptance-profile <n> --profile cli --spec-file cases.json`,
until testing starts:

```json
{ "cases": [ { "argv": ["node", "bin/cli.mjs", "--version"], "expect": { "exit": 0, "stdout": ["1.2.0"] } } ] }
```

The delivery agent can raise a unit contract to a profile but never registers commands
or changes a profile you set; a profile with no commands holds the PASS until you
register them. The Independent testing card lists what ran under **Runtime acceptance**
with the transcript, and Review's *What backs this* names it. Each command has a time
cap (30 s by default, `timeout_ms` per command) and the whole profile one more
(5 minutes). `GAFFER_ACCEPTANCE_PROFILE_SEED=1` (off by
default) seeds the profile, without commands, for a ticket whose title names a CLI or an
API. What a profile does and does not prove is in
[SECURITY.md](../SECURITY.md#the-independent-tester-and-what-its-verdict-proves).

![The Independent testing card: the test contract, the cli acceptance profile, the runner's runtime acceptance result for the registered commands on each tested commit, and the tester's results](img/ticket-testing.png)

*The Independent testing card on a ticket page: the contract the tester read, the
acceptance profile, the runner's runtime acceptance result on each tested commit,
and the tester's passes.*

![A ticket page in review: Your move, each attempt with its model, the delivery's files, the epic it belongs to, the brief, both criteria satisfied by the runner's checks, the Escaped defects card and the shift log](img/ticket.png)

### Budget, polling and usage limits

- **A dollar cap before the first live run.** A live run (`gaffer run`, the loop,
  **Poll for work**) refuses to start until `GAFFER_DAILY_BUDGET_USD` or
  `GAFFER_BUDGET_USD` is set. In the dashboard the first Poll asks for a daily budget,
  prefilled at $5. Every other paid launch is refused the same way, checked right before
  it starts. Dry runs are never refused; `GAFFER_ALLOW_UNCAPPED=1` in the environment
  opts out.
- **A call with no reported cost is never free.** The caps count what each call's
  envelope says it cost. A call that was killed, or that finished but reported no dollar
  total, is booked at a labelled conservative estimate (`estimated:true`, never
  `measured`): the median spend rate of the same kind of call in the ledger times how
  long it ran, capped at that kind's 90th percentile, else the cheapest tenth of that
  kind, else `GAFFER_KILL_ESTIMATE_USD` (default $0.05). Tokens are kept as reported;
  dollars are never worked out from them. If no estimate can be made (no history and
  the floor set to 0), the row stays `unknown`, and with a cap set every paid launch is
  refused for the rest of that UTC day, because today's spend cannot be established.
  Book what those calls cost with `node runner/lib/usage-ledger.mjs --reconcile --usd
  <amount>` (it counts toward the caps, so raise the cap if that uses it up) and launches
  resume. The run summary's usage section counts measured, estimated and unknown calls
  apart. A call whose ledger append fails is not free either: after two retries its row
  is held in `$GAFFER_DATA/usage-ledger.held.jsonl` and counts as an unknown cost (paid
  launches under a cap are refused, across restarts) until the reconcile moves it into
  the ledger, once (a reconcile that dies part way leaves it held, never booked twice;
  the reconcile holds the admission lock while it moves and books, so two at once
  cannot book a row twice either).
- **Calls in flight hold their worst case against the cap.** Two launches that started
  at the same moment used to both see $0 spent against a $1 cap and run, and the ledger
  then held $1.40. Now an admitted launch reserves its worst case (the per-call cap
  `GAFFER_MAX_CALL_USD` where set, else the kill estimate) in the usage ledger before it
  starts, under one lock, and the next launch counts that reservation as spent: it starts
  only if its own worst case still fits. The call's real cost replaces the reservation
  when it is booked. A reservation whose call died without booking keeps holding until
  the crash path books the kill estimate or you reconcile;
  `node runner/lib/usage-ledger.mjs --open-reservations` lists them (and the held rows
  above, under their own heading), and the run summary
  shows them on their own line. Set `GAFFER_MAX_CALL_USD` for the reservation to be a
  real bound: without it the kill estimate is only a floor.
- **One Poll at a time.** A Poll pressed while the previous one runs waits for it
  (`GAFFER_POLL_WAIT_TIMEOUT`), and each run keeps its own per-run lists.
- **Usage limits pause the factory, they do not fail tickets.** When the model refuses
  a call because the usage window ran out or a rate limit hit, the ticket goes back to
  Ready without counting an attempt and the factory pauses until the window resets (the
  printed reset time plus a minute, or `GAFFER_USAGE_PAUSE_DEFAULT_MIN`, default 60).
  No tick claims work and the dashboard's model calls start nothing meanwhile;
  `gaffer status` and Health show "Paused until <time>: usage limit". A spend cap is not
  a pause: those tickets are parked for a person.
- **Secrets are never shown back.** The Slack and webhook URLs in `GAFFER_NOTIFY` are
  posting authority on their own: every API answer and the page say whether one is set
  and name its host, with **Replace** and **Remove**.
- A value that does not fit its setting is not saved: the panel marks the field and the
  API refuses the write with a 422 naming it, in the runner's own words; a key that is not
  one of the fourteen is refused naming the setting that decides it now. The fourteen
  settings are in
  [CONFIG.md](CONFIG.md); every value they derive, and who reads it, in
  [CONFIG-ADVANCED.md](CONFIG-ADVANCED.md).

### Idle work

- **Maintenance when idle.** With the queue empty, an idle tick can run one scan lane
  (security hotspots, coverage, test quality, type quality, tech debt, documentation,
  dependencies), chosen by a deterministic priority-and-rotation scheduler. Each finding
  becomes a draft ticket with a behaviour-preserving criterion that runs the repo's own
  test command. The coverage lane files a draft only when the coverage command succeeds
  and reports a total below `minimum_gap_threshold`. The scans cost nothing; only the
  feature backlog spends a model call. The **Idle loops** panel holds the master switch,
  the lane toggles, the dependency lane's audit command and the **self-improve** gate
  (opted-in repos, a risk ceiling and a per-tick cap under which the tick promotes its
  own drafts to ready). Off by default.
- **Feature backlog when idle.** With the toggle on, an idle tick takes one `backlog`
  feature from the memory ledger, plans it with one model call and files the epic as
  draft tickets behind the usual human gate. After two failed plans in a row it is left
  for you. Off by default.

### A different worker behind the factory

`GAFFER_WORKER_PROVIDER=command` with `GAFFER_WORKER_COMMAND=/path/to/program` runs your
own program for every agent turn: deliveries, reviews, clarify passes, planning, the
tester and the merge resolver. The program gets the prompt (in
`GAFFER_WORKER_PROMPT_FILE`), the MCP config path and the model and turn-cap hints as
`GAFFER_WORKER_*` variables, and prints a small JSON envelope. Budget admission, the
scrubbed environment, the timeout and every gate after the call work as for the default
worker, and each call is booked at no less than a per-call floor
(`GAFFER_WORKER_COMMAND_COST_USD`). It has no in-process safety hook, so it launches
only inside the docker sandbox with the host-side MCP bridge.
[worker-providers.md](worker-providers.md) has the contract.

## Skills: the right pack, mounted where the agent reads it

Every agent run (delivery, review, the independent tester, intake, planning, merge)
gets its own skill set from the factory library, chosen by role and by the ticket's
stack: the conventions pack of the language, the lenses of the role, and the packs the
ticket text calls for, never the whole library. [skill-selection-and-stacks.md](skill-selection-and-stacks.md)
has the details.

- **Every repo on the ticket counts.** A ticket spanning a TypeScript frontend and a
  Java service is selected for both stacks; files named in the ticket (or, for review,
  the diff) narrow the set to the ecosystems they touch.
- **Mounted where the agent CLI looks.** Skills are copied to
  `.claude/skills/<name>/SKILL.md` in the agent's worktree, beside a repo's own; a repo
  skill of the same name wins, and teardown removes only Gaffer's copies.
- **Use is measured honestly.** Health's skill panel shows, per skill, how often it was
  selected, applied (named in the agent's output), opened (a read the hook allowed) and
  refused (a read it blocked). A refused read never counts as use.
- **A live check, on demand.** `GAFFER_LIVE_SKILL_TEST=1 bash runner/test/live-skill-use.test.sh`
  plants a harmless token in each role's intended skill, runs the real agent CLI
  through a real tick on a tiny fixture repo, and checks each role's result for its
  token. It skips cleanly without the variable, a working CLI or credentials. Set
  `GAFFER_LIVE_SKILL_MODEL` to your cheapest model; it prints the cost.

## Where to go next

- [README](../README.md): the overview, install and safety summary.
- [quickstart.md](../quickstart.md): a guided first run.
- [SECURITY.md](../SECURITY.md): the threat model and residual limits.
- [runner/README.md](../runner/README.md): the runner in depth.
- [docs/README.md](README.md): every doc, by what you need.
