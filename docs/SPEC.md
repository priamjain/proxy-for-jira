# Proxy — Product & Technical Specification

- **App Name:** Proxy
- **App ID:** `ari:cloud:ecosystem::app/073970b3-876e-45b7-aba6-9e50b6558fe3`
- **Developer Space:** `priamjain` (`b15de1c0-02c5-44cd-9f53-9fc4695a0506`)
- **Platform & Runtime:** Atlassian Forge (`nodejs24.x`), Multi-App Compatibility (`Jira` required, `Confluence` optional)
- **AI Engine:** Google Gemini Interactions API (`gemini-4-neon` default; `gemini-4-carbon`, `gemini-4-hydrogen`, `gemini-3.8-flash` selectable)
- **Hackathon Track:** Codegeist 2026 — *Apps for Business Teams* (+ Agents, Atlassian MCP, Teamwork Graph, and Marketplace bonus tracks)

---

## 1. Product Thesis & Overview

### Problem
Every week, PMs, operations leads, program managers, marketing leads, and team leads spend hours chasing people across Jira: *"Who owns this?"*, *"What's the real target date?"*, *"Did anyone settle the Enterprise API rate limit or rollback window?"*

Two things fail in existing tools:
1. **Half of those open questions are already answered** somewhere in organizational memory — buried in a sibling ticket's comment thread, a Confluence launch playbook, an Atlassian Goal update, or a prior decision — yet humans still interrupt busy teammates.
2. **Existing Jira automations and chatbots don't carry a goal to the finish line.** Jira Automation rules can't read cross-project prose or Confluence specs, while chatbots answer one prompt in a sidebar and leave the human to manually update fields, chase silent people, and record what was decided.

### Solution
**Proxy** is an always-on, context-first goal teammate built natively inside Jira and Confluence. You hand Proxy a plain-English outcome:

> *"Make sure every open Q1 launch item has an owner, a valid target due date, and a settled rollout decision by Friday."*

Proxy turns that outcome into a concrete per-item checklist and drives every open question to completion under one core rule:

> **Never ask a human something existing organizational context already answers.**

### Headline Product Metric
Every view in Proxy leads with its interruption-savings tally:
- **Questions closed** = `Answered from context (0 pings)` + `Answered by teammates`
- **% Interruption saved** = `fromContext / totalClosed`

---

## 2. Core Execution Loop & State Machines

### 2.1 Four-Stage Question Loop
For every open question on every work item in a goal's scope:

1. **Check What Is Already Known (Step 1 — Context First):**
   Gathers the work item's fields, comments, linked & keyword-related Jira items (and their comments), matching **Confluence pages**, **Teamwork Graph** linked Atlassian Goals & latest Goal updates, and Proxy's **Decision Ledger**. If Gemini resolves the answer with `confidence >= 0.75` and a valid value, Proxy settles it immediately, quotes and links the exact source on the Jira issue, and pings **no one**.
2. **Protect Existing State (Approvals Inbox & 1-Click Undo):**
   - When a target field (`assignee` or `duedate`) is **empty** (and `autoApplyWhenEmpty` is enabled), Proxy snapshots the prior state, applies the update, and exposes a **1-Click Undo** button that restores the exact previous Jira value.
   - When applying an answer would **overwrite an existing non-empty field** (for example, replacing an expired `2026-11-30` due date with a revised `2027-01-22` commitment found in context), Proxy pauses in `awaiting_approval` and places a `Before → After` card in the goal owner's **Approvals Inbox**.
3. **Ask One Best-Placed Teammate, Precisely (Step 2):**
   If context cannot answer, Proxy ranks assignable users using **Teamwork Graph** + Jira collaboration signals minus active open workload, skips anyone already asked (`triedAccountIds`), and posts **one concise question** `@mention`ing that teammate with:
   - What Proxy already checked (`knownContext`),
   - 2–4 numbered **1-tap answer options**, and
   - Which goal and goal owner the question serves.
4. **Follow Through & Write Back Organizational Memory (Steps 3 & 4):**
   - **Event Wake-Up:** When anyone comments on the issue (`avi:jira:commented:issue`) or clicks an option in the **Proxy Jira Issue Panel**, Proxy interprets the reply:
     - `answered` → applies/queues the change and finalizes the decision.
     - `redirect` (*"Ask Devika instead"*) → immediately asks the named teammate without re-asking previous people.
     - `declined` (*"Swamped this sprint"*) → adds the user to `triedAccountIds` and moves to the next highest-ranked candidate.
     - `unclear` → posts one short clarifying follow-up.
   - **Scheduled Follow-Up (`fiveMinute` sweep):** Nudges silent assignees after the configured wait window (`nudgeAfterMinutes` in Demo mode; 24 hours in Production mode), escalates to the goal owner after `escalateAfterNudges`, runs due **Recurring Routines**, and marks goals `done` with an executive completion summary once all questions resolve.
   - **Writeback:** Every settled answer is written to the Jira issue (fields + `proxy.questions` issue property + cited comment), saved in Forge KVS (`decision:<id>`), and synced as a table row in a living **`Proxy Decision Ledger`** Confluence page so future goals and Rovo Search find it in Step 1.

### 2.2 State Transitions

```text
Goal:
  planning ──(JQL validated & questions created)──▶ active ──(all questions resolved)──▶ done
     │                                                └──(0 open questions needed)────▶ done
     └──(JQL / planner failure after retry)──▶ failed

Question:
  open ──(answered from context, empty field)─────────────────────────▶ resolved
   │   ──(answered from context, overwrites existing field)───────────▶ awaiting_approval
   │   ──(context insufficient, candidate found)──────────────────────▶ asked
   │   ──(no untried candidates left)─────────────────────────────────▶ escalated
   │
   asked ──(reply: answered, empty field)─────────────────────────────▶ resolved
     │   ──(reply: answered, overwrites field)────────────────────────▶ awaiting_approval
     │   ──(reply: redirect to teammate B)────────────────────────────▶ asked (teammate B)
     │   ──(reply: declined)──────────────────────────────────────────▶ open (re-runs excluding decliner)
     │   ──(sweep: nudges < escalateAfterNudges)──────────────────────▶ asked (nudges + 1)
     └───(sweep: nudges >= escalateAfterNudges)───────────────────────▶ escalated

  awaiting_approval ──(Approve)──▶ resolved (applies Jira field mutation)
                    ──(Reject)───▶ open (re-runs excluding rejected owner)
```

---

## 3. System Architecture & Codebase Map

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                         Entry Surfaces & Clients                             │
│  • Jira Global Page (proxy-home)      • Rovo Chat Agent (proxy-agent)        │
│  • Jira Issue Panel (proxy-panel)     • Bundled Rovo Skill (SKILL.md)        │
│  • Jira Comment Trigger               • Atlassian Rovo MCP (proxy-mcp)       │
│  • 5-Min Scheduled Sweep Trigger                                             │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │
                                ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                     Atlassian Forge Runtime (nodejs24.x)                     │
│                                                                              │
│  resolvers.ts / actions.ts / index.ts                                        │
│       │                                                                      │
│       ▼                                                                      │
│  engine.ts  ◀──▶  @forge/events Async Queue (`proxy-jobs`)                   │
│   ├── context.ts    (Jira fields, comments, links, similar items, decisions) │
│   ├── confluence.ts (CQL search, v2 page read, living Decision Ledger sync)  │
│   ├── graph.ts      (Teamwork Graph GraphQL curated queries via asUser)      │
│   ├── people.ts     (Context Affinity × Open Workload candidate ranking)     │
│   ├── prompts.ts    (Planner, Context Resolver, Reply Interpreter contracts) │
│   ├── llm.ts        (Google Gemini Interactions API, store=false)            │
│   ├── demo.ts       (1-click Demo Workspace seeder + solo reply simulator)   │
│   └── store.ts      (Forge KVS + KVS Encrypted Secret Store)                 │
└──────────┬────────────────────┬──────────────────────┬───────────────────────┘
           │                    │                      │
           ▼                    ▼                      ▼
   Jira REST API v3    Confluence API v2 + CQL   Teamwork Graph API + Gemini 4
```

### Repository Structure
| Path | Responsibility |
|---|---|
| `manifest.yml` | Declares all 10 Forge module groups, granular Jira/Confluence/Teamwork Graph scopes, `app.rovo` metadata, multi-app compatibility, and `generativelanguage.googleapis.com` egress. |
| `src/types.ts` | Canonical TypeScript models (`Goal`, `Question`, `Answer`, `Source`, `AppliedChange`, `Approval`, `Decision`, `Routine`, `Settings`, `Job`). |
| `src/store.ts` | Typed Forge KVS persistence layer, prefix pagination, question history helper, and KVS encrypted secret storage (`google-api-key`). |
| `src/jira.ts` | Jira REST v3 client (`api.asApp()` with interactive `api.asUser()` project fallback), JQL search & approximate counts, user lookup, field mutations, issue properties, issue creation/linking, and ADF ↔ plain-text codecs. |
| `src/confluence.ts` | Confluence CQL page search, REST v2 storage-format reader (`htmlToText`), and auto-created/updated **`Proxy Decision Ledger`** Confluence page writer. |
| `src/graph.ts` | Soft-failing Teamwork Graph API client (`requestTeamworkGraph`) querying space teams, team members, Confluence page contributors/owners, and linked Atlassian Goals + Goal updates. |
| `src/context.ts` | Assembles multi-product `ContextBundle` per work item and renders bracket-tagged evidence (`[F:]`, `[C:]`, `[I:]`, `[P:]`, `[G:]`, `[D:]`) for strict citation. |
| `src/people.ts` | Ranks candidate teammates by combining Jira signals, Teamwork Graph authorship/team membership, and live open-issue workload penalty. |
| `src/prompts.ts` | System instructions and dynamic user prompts for goal planning, context-first resolution, and reply interpretation. |
| `src/llm.ts` | Google Gemini **Interactions API** (`/v1beta/interactions`) client (`store: false`, `Api-Revision: 2026-05-20`), model resolution, and resilient JSON extraction. |
| `src/engine.ts` | Async job queue producer/consumer, goal planner (with JQL self-healing retry), context resolver, overwrite guard, 1-click Undo, reply interpreter, routine runner, and follow-up sweep. |
| `src/demo.ts` | Dynamic `createmeta`-aware 1-click **Demo Workspace Seeder** (5 linked Jira items + Confluence Playbook + auto-started goal) and solo teammate reply simulator. |
| `src/resolvers.ts` | 14 Custom UI Forge Bridge RPC definitions powering the Global Page and Issue Panel. |
| `src/actions.ts` | Reusable Rovo & MCP action handlers (`create-goal`, `goal-status`, `check-decided`). |
| `src/index.ts` | Forge function entry exports (`resolver`, `jobHandler`, `onComment`, `onSchedule`, and Rovo/MCP actions). |
| `skills/proxy-goal-playbook/SKILL.md` | Bundled `rovo:skill` (`agentskills.io` spec) + portable skill file for third-party MCP coding/desktop agents. |
| `static/app/src/Home.tsx` | Full-page Jira Custom UI (`Goals`, `Approvals Inbox`, `Routines`, `Decision Ledger`, `Settings`, `Demo Studio`, `Totals`). |
| `static/app/src/Panel.tsx` | Per-issue Jira Custom UI panel with 1-tap option chips, free-text answer input, source citations, and 1-click Undo. |
| `static/app/src/ui.tsx` & `styles.css` | Shared status chips, segmented progress bar, relative timestamps, and Atlassian Design Token light/dark theme styling. |
| `test/proxy.test.ts` | Automated Node unit test suite (`npm run check` runs TS typechecks, Vite build, `forge lint`, and unit tests). |

---

## 4. Context & People Intelligence Specification

### 4.1 Multi-Source Context Assembly (`src/context.ts`)
Before deciding whether a human needs to be interrupted on work item `KEY-N`, Proxy builds a `ContextBundle` combining Jira & Confluence REST APIs with interactive/cached `asUser()` Teamwork Graph context:

1. **Primary Work Item (`[F:KEY-N]`):** Summary, description (ADF flattened), status, priority, assignee, reporter, and due date.
2. **Direct Discussion (`[C:<commentId>]`):** Up to 30 newest comments on `KEY-N`, preserving `@accountId:<id>` mentions and author identities.
3. **Explicit & Discovered Related Jira Items (`[I:KEY-M]` + `[C:<id>@KEY-M]`):**
   - Explicit `issuelinks` (inward & outward) and `parent` epic/issue.
   - Up to 5 same-project issues matching extracted domain keywords (`keyTerms`) ordered by `updated DESC`, hydrated with descriptions and latest comments.
4. **Confluence Knowledge Base (`[P:<pageId>]`):**
   - CQL search (`type = page AND (text ~ "term1" OR ...)`) excluding `Proxy Decision Ledger` itself, hydrated with full v2 storage body converted to clean text.
5. **Teamwork Graph Strategic Context (`[G:<goalAri>]`):**
   - Curated query `jiraWorkItemGoals` for `ari:cloud:jira:<cloudId>:issue/<issueId>`, enriched with the latest `atlassianGoalUpdates` summary.
6. **Prior Proxy Decisions (`[D:<decisionId>]`):**
   - Settled entries from Proxy's Decision Ledger matching `KEY-N` or shared domain keywords.

### 4.2 Candidate Ranking Formula (`src/people.ts`)
When context does not answer a question (`confidence < 0.75` or genuinely undecided), Proxy scores every human assignable user on `KEY-N`:

| Signal | Source | Score Delta | Recorded Explanation (`askedWhy`) |
|---|---|---|---|
| Currently assigned to `KEY-N` | Jira Issue | `+3.5` | `assigned to KEY-N` |
| Commented on `KEY-N` ($n$ comments, capped at 3) | Jira Comments | `+3.0 × min(n, 3)` | `commented n× on KEY-N` |
| Authored or owns matched Confluence spec | **Teamwork Graph** (`confluencePageContributors`, `confluencePageOwners`) | `+2.5` per page | `authored "<Page Title>" (Teamwork Graph)` |
| Owns a linked/related Jira item | Jira Links / Search | `+2.0` | `owns related KEY-M` |
| Member of an Atlassian Team linked to this project | **Teamwork Graph** (`atlassianTeamsBySpace` → `atlassianTeamMembers`) | `+1.5` | `team member for this space (Teamwork Graph)` |
| Reported `KEY-N` | Jira Issue | `+1.0` | `reported KEY-N` |
| Discussed a linked/related Jira item | Jira Comments | `+1.0` | `discussed related KEY-M` |
| Active open workload ($w$ open non-Done items, capped at 15) | Jira `approximate-count` | `-0.25 × min(w, 15)` | `w open items` |

Users already in `question.triedAccountIds` are excluded so Proxy never Badgers someone who already declined or redirected.

---

## 5. AI Reasoning Contracts (`src/llm.ts`, `src/prompts.ts`)

All model invocations call `POST https://generativelanguage.googleapis.com/v1beta/interactions` with:
- `store: false` (stateless; opts out of external conversation log retention),
- `Api-Revision: 2026-05-20`,
- Active model resolved in order: `process.env.PROXY_MODEL` → `settings.model` → `'gemini-4-neon'`.

| Contract | Trigger | Input Grounding | Output JSON Schema |
|---|---|---|---|
| **1. Goal Planner** | `plan_goal` job | Goal text, live site project keys/names, live site priority names (+ previous JQL error on self-healing retry) | `{ title, jql, requirements: [{ kind: 'owner' \| 'due_date' \| 'decision' \| 'custom', description }], deadline }` |
| **2. Context-First Resolver** | `resolve_question` job | Goal, question, rendered `[F/C/I/P/G/D]` context bundle, ranked candidates, `triedAccountIds` | Either `{ resolved: true, value, display, confidence, source: { kind, ref, quote } }` or `{ resolved: false, askAccountId, question, options, known }` |
| **3. Reply Interpreter** | `interpret_reply` job | Question prompt, offered 1-tap options, replier name/accountId, comment or panel text | `{ outcome: 'answered', value, display }` \| `{ outcome: 'redirect', accountId }` \| `{ outcome: 'declined' }` \| `{ outcome: 'unclear', followUp }` |

**Deterministic Post-Checks on Model Output (`src/engine.ts`):**
- `owner` values must match a real assignable `accountId` on the issue.
- `due_date` values must match `YYYY-MM-DD`; existing due dates in the past (`< today`) are treated as expired ETAs requiring re-verification, and replacing them routes through `Approvals Inbox`.

---

## 6. Storage & Data Persistence

### 6.1 Forge KVS & Secret Store (`src/store.ts`)
| Store / Key Pattern | Type | Purpose |
|---|---|---|
| `goal:<goalId>` | `Goal` | Goal definition, validated JQL, requirement list, status, question IDs, and completion summary. |
| `question:<questionId>` | `Question` | Per-item question state, answer + source citation, asked teammate + reason, nudge counter, `appliedChange` undo snapshot, and timestamped audit `history`. |
| `issue-question:<issueKey>:<questionId>` | `string` | Secondary index mapping a Jira issue key to all Proxy questions touching it in $O(1)$ prefix scan. |
| `approval:<approvalId>` | `Approval` | Pending/decided overwrite approvals with `Before → After` field values and cited source. |
| `decision:<decisionId>` | `Decision` | Organizational memory record of every settled answer, how it was settled (`context` vs `human`), source URL, and Confluence Ledger URL. |
| `routine:<routineId>` | `Routine` | Scheduled recurring goals (`hourly`, `daily`, `weekly`) with `lastRunAt` and `lastGoalId`. |
| `settings` | `Settings` | Follow-up speed (`demo` vs `real`), nudge timing, escalation cap, `autoApplyWhenEmpty`, Confluence Ledger space/page IDs, and active Gemini model. |
| `site-url` | `string` | Cached Jira base URL from `/rest/api/3/serverInfo`. |
| `secret: google-api-key` | Encrypted `string` | Optional Gemini API key saved via `kvs.setSecret` from Settings UI (falls back from `GEMINI_API_KEY` / `GOOGLE_API_KEY` env vars). |

### 6.2 Native Jira & Confluence Artifacts
- **Jira Issue Property (`proxy.questions`):** Every question state change mirrors a compact JSON summary onto `/rest/api/3/issue/{key}/properties/proxy.questions`, making Proxy's state inspectable by JQL, Jira Automation, and REST clients.
- **Confluence Page (`Proxy Decision Ledger`):** Auto-created and updated in Confluence v2 storage format (`<table>` prepending newest settled decisions with clickable source links).

---

## 7. User Surfaces, Rovo & MCP Interfaces

### 7.1 Jira Global Page (`proxy-home` — `static/app/src/Home.tsx`)
- **Top Metrics Strip:** Total questions closed, **answered from context (with % interruption saved)**, answered by teammates, and in-progress count.
- **Goal Composer:** Plain-English input with 1-click example goal chips.
- **Demo Studio (Judge & Onboarding Launchpad):**
  - Dynamically inspects the selected project's `createmeta` issue types and seeds **5 linked Q1 Enterprise Billing work items** + a **`Q1 Enterprise Billing Launch Playbook` Confluence page**, then launches a live goal exercising all 4 resolution paths at once:
    1. *Sibling comment + commitment hit* (0 pings),
    2. *Confluence Playbook hit* (0 pings),
    3. *Expired due date (`2026-11-30 → 2027-01-22`)* routed to **Approvals Inbox**,
    4. *Genuinely open 24h vs 72h rollback question* asked with 1-tap options.
  - **Solo Simulation Controls (Demo mode):** `Simulate reply` (`Answer`, `Decline`, `Redirect`) per waiting question + `Fast-forward timers` header button to trigger nudges and escalations on demand.
- **5 Navigation Tabs:**
  1. **Goals:** Live segmented progress bar, JQL scope pill, completion summary banner, per-question status/citations, expandable timestamped **Audit Trail**, and **Undo change** link.
  2. **Approvals Inbox:** Pending field-overwrite cards with strikethrough `Before → After` values, quote/source link, and **Approve & apply** / **Reject**.
  3. **Routines:** 3 one-click starter routines + custom routine builder (`hourly` / `daily` / `weekly`), **Run now**, Pause/Enable, Delete.
  4. **Decision Ledger:** All settled answers (`from context` vs `by a person`) with direct **Open in Confluence ↗** link.
  5. **Settings:** Demo vs Production cadence, nudge/escalation thresholds, auto-apply toggle, Confluence Ledger space picker, Gemini model selector (`gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen`, `gemini-3.8-flash`), and encrypted Google API key input.

### 7.2 Jira Issue Panel (`proxy-panel` — `static/app/src/Panel.tsx`)
Renders directly inside any Jira work item view:
- Displays open and settled Proxy questions for that issue, what context Proxy already checked, 1-tap option buttons + free-text reply box for the asked teammate, source links, and **1-Click Undo**.

### 7.3 Rovo Agent, Bundled Skill & Atlassian MCP Server
All three agentic interfaces share the same 3 Forge actions (`src/actions.ts`):
- **`create-goal` (`CREATE`):** Starts a new asynchronous Proxy goal from natural language.
- **`goal-status` (`GET`):** Returns live per-goal stats (`fromContext`, `fromPeople`, `waitingOn` with nudge counts, `resolvedFromContext` citations).
- **`check-decided` (`GET`):** Searches Proxy's Decision Ledger, live Confluence pages, and recent Jira issues/comments to answer *"Has this already been decided?"* before anyone pings a human.

Exposed across:
1. **`rovo:agent` (`Proxy`):** Available in Rovo Chat across Jira and Confluence.
2. **`rovo:skill` (`proxy-goal-playbook`):** Bundled `skills/proxy-goal-playbook/SKILL.md` (`agentskills.io` format) teaching Rovo and external coding/desktop agents the *context-before-interruption* workflow.
3. **`rovo:mcp` (`Proxy MCP`):** OAuth 2.1 remote MCP endpoint at `https://mcp.atlassian.com/forge/073970b3-876e-45b7-aba6-9e50b6558fe3`.

---

## 8. Security, Privacy & Reliability

- **Zero Offline User Impersonation:** Jira and Confluence operations use `api.asApp()` so background `@forge/events` queue workers, comment triggers, and 5-minute scheduled sweeps work reliably without requiring offline impersonation scopes. Teamwork Graph queries execute via interactive `api.asUser()` (0-arg active session) during goal creation and cache team/peer snapshots in Forge KVS for background jobs.
- **Loop Prevention:** The `avi:jira:commented:issue` trigger sets `filter: { ignoreSelf: true }` and ignores `Proxy ·` / `[Simulated teammate reply]` prefixes so Proxy never triggers recursive self-replies.
- **Human-in-the-Loop Guardrails:** Existing non-empty Jira fields are never overwritten without explicit approval in the **Approvals Inbox**, and every auto-applied empty-field mutation captures a `previousValue` snapshot for **1-Click Undo**.
- **Stateless External AI Egress:** Outbound calls go exclusively to `https://generativelanguage.googleapis.com` with `store: false` and capped context snippets. API keys are stored only in Forge environment variables or Forge KVS encrypted secrets (`kvs.setSecret`).
- **Graceful Degradation:** Every Teamwork Graph and Confluence call fails soft — if a site has no teams, no Goals, or no Confluence license, Proxy continues operating cleanly on Jira data alone.

---

## 9. Deployment & Verification Status

- **Provisioned Codegeist Site:** `https://one-atlas-boyq.atlassian.net` (Jira + Confluence + Rovo Enterprise, active until `2027-03-12`)
- **Public GitHub Repository:** `https://github.com/priamjain/proxy-for-jira`
- **Deployed Environments:** `development` (v3.2.0, installed on Jira & Confluence) and `production` (v3.2.0)
- **Automated Verification (`npm run check`):**
  1. Backend TypeScript strict check (`tsc --noEmit -p .`)
  2. Frontend TypeScript strict check + Vite production bundle (`static/app/build`)
  3. Online Atlassian Forge linter (`forge lint` — `0 errors, 0 warnings`)
  4. Unit test suite (`8/8 passing` in `test/proxy.test.ts`)
