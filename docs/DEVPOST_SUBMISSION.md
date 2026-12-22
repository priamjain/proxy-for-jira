# Proxy — Codegeist 2026 Devpost Submission Kit & Final Checklist

## 1. Quick Copy-Paste Submission Fields

- **Project Title:** Proxy — Context-First Goal Teammate for Jira & Confluence
- **Tagline (Short Pitch):** Hand Proxy a goal. It sees it through to completion — and only asks people what your Jira, Confluence, and Teamwork Graph context can't already answer.
- **Primary Category:** Apps for Business Teams
- **Bonus Prizes Targeted:**
  1. **Best Rovo Apps / Agents (`rovo:agent` + `rovo:skill` + `action`)** — Includes the `Proxy` Rovo Agent and reusable `agentskills.io` skill (`skills/proxy-goal-playbook/SKILL.md`).
  2. **Best Atlassian MCP Integration (`rovo:mcp`)** — Exposes `create-goal`, `goal-status`, and `check-decided` via `https://mcp.atlassian.com/forge/073970b3-876e-45b7-aba6-9e50b6558fe3` paired with the open-source `SKILL.md` playbook.
  3. **Best Use of Teamwork Graph (`requestTeamworkGraph`)** — Traverses `atlassianTeamsBySpace`, `atlassianTeamMembers`, `atlassianUserInTeams`, `confluencePageContributors`, `confluencePageOwners`, `jiraWorkItemGoals`, and `atlassianGoalUpdates`.
  4. **Multi-App Compatibility (`Jira` + `Confluence`)** — Reads Confluence specs via CQL + v2 API and maintains a live **Proxy Decision Ledger** page in Confluence.
- **GitHub Repository:** `https://github.com/priamjain/proxy-for-jira`
- **Open-Source Agent Skill (`agentskills.io`):** `https://github.com/priamjain/proxy-for-jira/blob/main/skills/proxy-goal-playbook/SKILL.md`
- **Forge App ID:** `ari:cloud:ecosystem::app/073970b3-876e-45b7-aba6-9e50b6558fe3`
- **Atlassian Distribution / Judge Install Link Console:** `https://developer.atlassian.com/console/myapps/073970b3-876e-45b7-aba6-9e50b6558fe3/manage/distribution`
- **Remote Atlassian MCP URL:** `https://mcp.atlassian.com/forge/073970b3-876e-45b7-aba6-9e50b6558fe3`
- **Built With:** `atlassian-forge`, `jira`, `confluence`, `rovo`, `teamwork-graph`, `mcp`, `typescript`, `react`, `nodejs`, `google-gemini`

---

## 2. Full Devpost Story (Markdown — Ready to Paste into Devpost "Project Story")

### Inspiration
Every week, PMs, operations leads, marketing leads, and engineering managers spend hours chasing people across Jira: *"Who owns this?"*, *"What's the real target date?"*, *"Did we settle the Enterprise API rate-limit tier or EU GDPR export date?"*

When we looked closely at those interruptions, we noticed two things:
1. **Half the time, the answer already exists in organizational memory** — buried in a sibling issue's comment thread, a Confluence launch playbook, an Atlassian Goal update, or a decision settled last sprint.
2. **Existing tools stop short of the finish line.** Standard Jira Automation rules can't read unstructured prose across linked tickets and Confluence specs. Standard chatbots wait in a sidebar for you to ask one prompt at a time, leaving *you* to manually update fields, chase silent people, handle redirects (*"Ask Sarah instead"*), and write down what was decided.

We built **Proxy** to flip that model: **hand Proxy an outcome, and it drives every open question to completion — under the golden rule of never asking a human what your organizational context already answers.**

### What it does
Give Proxy a plain-English goal from **Jira**, **Rovo Chat**, or any **MCP client** (Claude Desktop, Claude Code, Cursor, OpenCode):

> *"Make sure every open Q1 billing item has an owner, a valid target due date, and a settled rollout decision by Friday."*

Proxy decomposes that goal into a validated JQL scope and per-item checklist, then runs a 4-stage asynchronous loop across every open question:

1. **Check Organizational Context First (0 Interruptions):**
   Reads issue fields, comment threads, linked & keyword-related Jira tickets, **Confluence pages**, **Teamwork Graph** linked Atlassian Goals & Goal updates, and Proxy's own **Decision Ledger**. When the answer is already settled (`confidence >= 0.75`), Proxy resolves it automatically, cites the exact quote and clickable source link on the Jira issue, and pings **no one**.
2. **Protect Existing Work (Approvals Inbox & 1-Click Undo):**
   Empty fields can be filled automatically with **1-Click Undo** (restoring the exact prior Jira value). Anything that would **overwrite** an existing assignee or due date (for example, replacing an expired `2026-11-30` due date with a revised `2027-01-22` commitment found in comments) pauses safely in your **Approvals Inbox** as a 1-tap `Before → After` card.
3. **Ask One Right Person, Precisely:**
   When context genuinely cannot answer, Proxy scores assignable candidates using **Teamwork Graph** (`atlassianTeamsBySpace`, `atlassianTeamMembers`, `confluencePageContributors`, `confluencePageOwners`) + Jira collaboration signals minus active open workload. It posts **one 10-second question** with numbered 1-tap options and a summary of what it already checked.
4. **Follow Through & Write Back Organizational Memory:**
   Proxy wakes automatically on `avi:jira:commented:issue` (handling answers, declines, and redirects to other teammates), nudges and escalates on a `fiveMinute` scheduled sweep, runs recurring **Routines** on autopilot, and records every settled decision into a living **`Proxy Decision Ledger`** page in Confluence so nobody ever asks twice.

### How we built it
- **Atlassian Forge (`nodejs24.x`):** Built end-to-end on Forge using `@forge/api`, `@forge/events` async queues (`proxy-jobs`), `@forge/kvs` + KVS Encrypted Secret Store, `@forge/resolver`, `avi:jira:commented:issue` product triggers, and `fiveMinute` scheduled sweeps.
- **Multi-App Compatibility (`Jira` + `Confluence`):** Reads Confluence specs via CQL + REST v2 storage format and atomically updates the **Proxy Decision Ledger** table in Confluence (degrading gracefully on Jira-only sites).
- **Teamwork Graph API (`requestTeamworkGraph`):** Queries project-linked Atlassian Teams, team members, Confluence page contributors/owners, and linked Atlassian Goals + Goal updates via `api.asUser()`, caching interactive snapshots in Forge KVS so background queue workers respect user team topology without requiring offline user-impersonation scopes.
- **Rovo Agent, `agentskills.io` Skill & Remote Atlassian MCP (`rovo:agent`, `rovo:skill`, `rovo:mcp`):** Powered by `skills/proxy-goal-playbook/SKILL.md` and three shared Forge actions (`create-goal`, `goal-status`, `check-decided`) accessible both inside Rovo Chat and remotely from external MCP clients.
- **Google Gemini Interactions API:** Uses `/v1beta/interactions` (`store: false`) across three grounded JSON contracts (Self-Healing JQL Planner, Bracket-Cited Context Resolver, and 4-Way Reply Interpreter) with strict post-validation (`accountId` membership, ISO dates, and exact bracketed citation tags `[F:]`, `[C:]`, `[I:]`, `[P:]`, `[G:]`, `[D:]`).
- **Custom UI & Solo Demo Studio:** React + Vite Global Page and Jira Issue Panel featuring **Demo Studio** — seeding a realistic 5-issue Q1 Enterprise Billing workspace + Confluence Launch Playbook and offering solo reply simulation (`Answer` / `Decline` / `Redirect`) + timer fast-forwarding so judges can test multi-person workflows solo in 60 seconds.

### Challenges we ran into
- **Teamwork Graph in Asynchronous Queue Jobs:** `requestTeamworkGraph` requires an active interactive user session (`api.asUser()` with zero arguments), whereas `@forge/events` queue consumers run asynchronously in the background. Calling `api.asUser(accountId)` triggers offline impersonation errors without invasive scopes. We solved this by warming a live Teamwork Graph snapshot during interactive goal creation (UI, Rovo, or MCP) into Forge KVS so background workers get full team/peer intelligence with zero offline impersonation.
- **Eliminating Hallucinated Citations & Bad Field Mutations:** Free-form LLM outputs can invent URLs or invalid Jira account IDs. We built a deterministic bracket-tag renderer (`[C:10042@BILL-10]`, `[P:98305]`, `[G:ari...]`) paired with post-validation gates and `enrichSource()` deep-link reconstruction, plus an overwrite gate that routes any non-empty field change to the Approvals Inbox.
- **Solo Judge Testability for Multi-Person Workflows:** Testing an agent that chases teammates, handles *"I'm swamped"* declines, redirects to peers, and escalates after nudges is normally impossible for a single judge on a dev site. Building **Demo Studio** with 1-click scenario seeding, simulated teammate replies, and timer fast-forwarding made every branch verifiable solo in under a minute.

### Accomplishments that we're proud of
- Leading every screen and Rovo report with the metric that matters to busy teams: **"% Interruption Saved — Questions answered from context with 0 pings."**
- Seamless multi-surface parity across the **Jira Global App**, **Jira Issue Panel**, **Confluence Decision Ledger**, **Rovo Chat Agent**, and **Atlassian Remote MCP Server**.
- True human-in-the-loop safety with **Approvals Inbox** `Before → After` cards and **1-Click Undo** restoring exact prior Jira states.

### What we learned
- Organizational context is dramatically richer when you connect Jira threads, Confluence specs, and Teamwork Graph relationships together rather than treating tickets in isolation.
- Portable `agentskills.io` playbooks (`SKILL.md`) make MCP tools dramatically smarter: teaching external coding agents to call `check-decided` *before* interrupting humans turned Proxy into an organizational memory layer for IDEs as well as Jira.

### What's next for Proxy
- `rovo:agentConnector` support so teams can `@mention` or assign tickets directly to Proxy as a native Jira user persona.
- Slack and Microsoft Teams mirror notifications for external stakeholders who live outside Jira comments.
- Cross-goal trend analytics highlighting documentation gaps where teams repeatedly ask questions that Confluence specs haven't covered yet.

---

## 3. 2.5-Minute Demo Video Script (Shot-by-Shot)

- **0:00 – 0:20 | The Hook & Problem:**
  Show Jira → **Apps → Proxy**. Highlight the headline counter (`Answered from context — 0 pings`). Explain in one sentence: *"Half the status and decision pings in Jira are already answered in sibling tickets, Confluence specs, or Atlassian Goals. Proxy takes a plain-English goal, resolves everything organizational context already knows with zero pings, and only asks the single best-placed person for what's genuinely undecided."*
- **0:20 – 0:55 | 1-Click Seed & Context Auto-Resolution:**
  In **Demo Studio**, pick a project and click **Seed scenario & run goal**. Show the 5 Q1 Enterprise Billing issues + Confluence Launch Playbook created, and watch the live progress bar fill:
  - Expand a `From context` question: show the exact quote, clickable Confluence Playbook / sibling comment source link, and the **Undo change** button.
- **0:55 – 1:20 | Approvals Inbox (Protecting Existing Work):**
  Switch to **Approvals Inbox**. Point out the batch cutover ticket that had an expired `2026-11-30` due date on the field while Finance Ops committed to `2027-01-22` in comments. Proxy refused to silently overwrite it—click **Approve & apply**.
- **1:20 – 1:55 | Precision Ask, Issue Panel & Solo Simulation:**
  Show the one genuinely undecided question (24h vs 72h rollback window), including `askedWhy` from **Teamwork Graph** + open workload. Open the Jira issue to show 1-tap option chips in the **Proxy Issue Panel**, or click **Simulate reply (`Decline` → `Answer`)** and **Fast-forward timers** on the dashboard to demonstrate redirects, nudges, and goal completion.
- **1:55 – 2:25 | Confluence Decision Ledger, Rovo Chat & MCP:**
  Open **Decision Ledger → Open in Confluence ↗** to show the auto-maintained Confluence table. Then open **Rovo Chat** (or Claude/Cursor connected to `Proxy MCP`) and ask: *"Has anyone decided the Enterprise API rate limit yet?"* — watching `check-decided` cite the settled 500 req/min decision with zero pings.

---

## 4. Final 3 Manual Actions Only You Can Click (Browser / Auth Portals)

Because Atlassian Developer Console sharing, production install consent, and Devpost form submission require your interactive browser login:

1. **Install Production App on Test Site & Set Production Gemini Key (2 mins):**
   - Either set the production key via CLI:
     ```bash
     forge variables set --encrypt -e production GEMINI_API_KEY <YOUR_GEMINI_API_KEY>
     ```
     (and optionally `forge variables set --encrypt GEMINI_API_KEY <YOUR_GEMINI_API_KEY>` for dev), **or** paste your key in **Proxy → Settings** once installed in production:
     ```bash
     forge install -e production --site one-atlas-boyq.atlassian.net --product jira
     forge install -e production --site one-atlas-boyq.atlassian.net --product confluence
     ```
2. **Enable Judge Sharing Link in Atlassian Developer Console (1 min):**
   - Open: `https://developer.atlassian.com/console/myapps/073970b3-876e-45b7-aba6-9e50b6558fe3/manage/distribution`
   - Set Distribution to **Sharing**, copy the **Installation Link**, and include it in your Devpost submission.
3. **Submit on Devpost (before Dec 22, 2026 12:00 PT):**
   - Paste the **GitHub Repository URL**, **Production Sharing Install Link**, **Demo Video URL**, and the **Project Story** from Section 2 above into the Codegeist 2026 Devpost portal.
