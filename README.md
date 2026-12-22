# Proxy — Context-First Goal Teammate for Jira & Confluence

> **Hand Proxy a goal. It sees it through to completion — and only asks people what your Jira, Confluence, and Teamwork Graph context can't already answer.**

Built on **Atlassian Forge** (`nodejs24.x`) for **Codegeist 2026: Build with context. Ship with confidence** (*Category: Apps for Business Teams*).

---

## The Problem

PMs, operations leads, marketing leads, and managers spend hours every week chasing people across Jira: *"Who owns this?"*, *"What's the real ETA?"*, *"Did we settle the rate-limit tier or EU launch date?"*

Half the time, **the answer already exists** somewhere in organizational memory — buried in a sibling issue's comments, a Confluence launch playbook, an Atlassian Goal update, or a decision made last sprint. Standard automation rules can't read that context, and standard chatbots make *you* ask one question at a time and apply updates by hand.

## How Proxy Works

Give Proxy a plain-English outcome (from the **Proxy** app in Jira, **Rovo Chat**, or any **MCP client** like Claude Desktop / OpenCode / Cursor):

> *"Make sure every open Q1 billing item has an owner, a valid due date, and a settled rollout decision by Friday."*

For every open question across the matching work items, Proxy runs a 4-step loop:

1. **Check Organizational Context First (Zero Interruptions):**
   Reads issue fields, comments, linked & keyword-related Jira items, **Confluence pages**, **Teamwork Graph** linked Atlassian Goals & Goal updates, and Proxy's own **Decision Ledger**. If the answer is already settled (`confidence >= 0.75`), Proxy resolves it automatically, cites the exact quote & clickable source URL on the issue, and pings **no one**.
2. **Protect Existing Work (Approvals Inbox & 1-Click Undo):**
   Empty fields can be filled automatically (with **1-Click Undo** restoring the exact prior state). Anything that would **overwrite** an existing assignee or due date pauses in your **Approvals Inbox** as a 1-tap `Before → After` card.
3. **Ask One Right Person, Precisely:**
   When context genuinely cannot answer, Proxy ranks candidates using **Teamwork Graph** (`atlassianTeamsBySpace`, `atlassianTeamMembers`, `confluencePageContributors`, `confluencePageOwners`) + Jira discussion history minus active open workload, and posts **one 10-second question** with 1-tap options and a summary of what it already checked.
4. **Follow Through & Write Back Organizational Memory:**
   Wakes automatically on `avi:jira:commented:issue` (handling answers, declines, and redirects to other teammates), nudges and escalates on a `fiveMinute` scheduled sweep, runs recurring **Routines** on autopilot, and writes every settled answer to a living **`Proxy Decision Ledger`** page in Confluence so nobody ever has to ask twice.

---

## Forge Platform & Bonus Prize Integrations

- **Rovo Agent + Reusable Skill & Actions (`rovo:agent`, `rovo:skill`, `action`):**
  Includes the **Proxy** Rovo Agent powered by `skills/proxy-goal-playbook/SKILL.md` (`agentskills.io` spec) and reusable actions (`create-goal`, `goal-status`, `check-decided`).
- **Atlassian Rovo MCP Server (`rovo:mcp`):**
  Exposes `create-goal`, `goal-status`, and `check-decided` at `https://mcp.atlassian.com/forge/073970b3-876e-45b7-aba6-9e50b6558fe3` for Claude Desktop, Claude Code, OpenCode, and Cursor — paired with the open-source `skills/proxy-goal-playbook/SKILL.md` skill file.
- **Teamwork Graph API (`requestTeamworkGraph`):**
  Traverses `atlassianTeamsBySpace`, `atlassianTeamMembers`, `confluencePageContributors`, `confluencePageOwners`, `jiraWorkItemGoals`, and `atlassianGoalUpdates` (all running `asUser` so user permissions are strictly respected).
- **Multi-App Compatibility (`Jira` + `Confluence`):**
  Reads Confluence specs during Step 1 and maintains a live **Proxy Decision Ledger** page in Confluence via REST API v2 (gracefully degrading on Jira-only sites).

---

## Setup & Deployment

### Prerequisites
- Node.js `>= 24.22.1` and `@forge/cli` `>= 16.1.0`
- A Google Gemini API key (`gemini-4-neon` by default; `gemini-4-carbon`, `gemini-4-hydrogen`, and `gemini-3.8-flash` selectable in Settings)

### 1. Build & Verify Locally
```bash
npm install
npm --prefix static/app install
npm run check
```

### 2. Log In, Provision Codegeist Site & Register App
```bash
forge login
forge site provision
forge register "Proxy"
```
*(Note: `forge register` writes your real `app.id` UUID into `manifest.yml`.)*

### 3. Configure Google Gemini API Key & Deploy
```bash
# Development environment
forge variables set --encrypt GEMINI_API_KEY AIza...
npm run build:ui
forge deploy
forge install --demo-site

# Production environment (for judge sharing link & Marketplace)
forge variables set --encrypt -e production GEMINI_API_KEY AIza...
forge deploy -e production
```
*(You can also paste or rotate a Google Gemini API key and choose the Gemini model directly inside **Proxy → Settings**, where the key is stored encrypted in Forge KVS Secret Store without redeploying.)*

---

## Testing Guide for Judges (60-Second End-to-End Walkthrough)

1. Open Jira → **Apps** → **Proxy**.
2. In **Demo Studio** at the top, select any Jira project and click **Seed scenario & run goal**.
   - Proxy creates 5 linked Q1 Enterprise Billing work items + a **Confluence Launch Playbook** page and starts a live goal immediately.
3. Watch the live counters update within ~20 seconds:
   - **Answered from context (0 pings):** Proxy resolves webhook ownership, retry limits, rate-limit tiers, and target dates from sibling issue comments and the Confluence Playbook — citing exact quotes and source links.
   - **Approvals Inbox:** On the batch cutover issue (which had an expired `2026-11-30` due date), Proxy finds the revised `2027-01-22` date in context and pauses in **Approvals Inbox** before overwriting. Click **Approve & apply**.
   - **1-Tap Human Question & Solo Simulation:** On the genuinely undecided rollback-window issue, Proxy asks one concise question with 1-tap options. Open the issue to answer from the **Proxy Issue Panel**, or use **Simulate reply (`Answer` / `Decline` / `Redirect`)** and **Fast-forward timers** right on the dashboard to test multi-person replies, nudges, and escalations solo!
4. Open **Decision Ledger** → click **Open in Confluence ↗** to view the auto-maintained Confluence ledger table.
5. Open **Rovo Chat** and select **Proxy** (or connect an MCP client to `https://mcp.atlassian.com/forge/073970b3-876e-45b7-aba6-9e50b6558fe3`) and ask: *"Has anyone decided the Enterprise API rate limit yet?"*
