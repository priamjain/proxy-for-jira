# Proxy — plan

Codegeist 2026 · Apps for Business Teams · deadline **Dec 22, 2026 12:00 PT**

## One line

Hand Proxy a goal ("every P1 bug has an owner and an ETA by Friday"). It works it through
to the end, and **only asks people what the context can't already answer**.

## The loop (per open question)

1. **Check what's known** — issue fields, comments, linked/related issues, Proxy's own
   decision log, (later) Confluence pages. If the answer exists, resolve it and cite the source.
2. **Ask one person, precisely** — pick the person with the most context on this item and
   room in their queue (Teamwork Graph + Jira). Post one specific question with one-tap options.
3. **Write the answer back** — update the issue, record the decision, so next time step 1 finds it.
4. **Follow through** — nudge if silent, escalate after N nudges, close the goal when done.

Headline metric: *"N questions closed this week, M of them without bothering anyone."*

## Architecture

- Forge app (Jira), Node 24 runtime, TypeScript.
- **Brain**: Google Gemini Interactions API (`gemini-4-neon` default) from Forge functions (`api.fetch`, egress to `generativelanguage.googleapis.com`).
  Key and model in Forge variables `GEMINI_API_KEY`, `PROXY_MODEL` (or encrypted KVS via Settings).
- **Work queue**: `@forge/events` queue `proxy-jobs` (plan goal → resolve question → interpret reply).
- **Wake-ups**: product trigger on `avi:jira:commented:issue`; scheduled trigger every 5 min for
  nudges, escalations and goal completion.
- **Reads** run as the goal owner (`asUser(accountId)`) so Proxy only sees what that person can see,
  and so Teamwork Graph is available. **Writes** run as the app.
- **State**: Forge KVS (goals, questions, approvals, decisions, settings). Each question is mirrored
  on its issue as the `proxy.questions` issue property, so the state lives in Jira too.
- **UI**: Custom UI (React) — Jira global page "Proxy" (goals, inbox, decisions, settings) and an
  issue panel with one-tap answers.
- **Agents**: `rovo:agent` + actions (create goal, goal status, "has this been decided?"),
  same actions exposed through `rovo:mcp`.

## Bonus prizes

| Prize | How |
|---|---|
| Agents | `rovo:agent` + reusable actions (stretch: `rovo:agentConnector` so Proxy is assignable) |
| MCP | `rovo:mcp` exposing the same actions |
| Teamwork Graph | who to ask (team members, page contributors, workload) |
| Marketplace | submit listing by Dec 19 for the review-ticket link |

## Day plan

| Day | Date | Work |
|---|---|---|
| 1 | Dec 12 | Scaffold, engine core, store, Jira + LLM clients, manifest |
| 2 | Dec 13 | Deploy; end-to-end loop: goal → questions → resolve → ask → reply → apply |
| 3 | Dec 14 | Follow-ups and escalation, approvals, decision log |
| 4 | Dec 15 | UI: global page + issue panel with one-tap answers |
| 5 | Dec 16 | Teamwork Graph people context; Rovo agent + actions; MCP |
| 6 | Dec 17 | Confluence context + decision log page |
| 7 | Dec 18 | One-click demo workspace + simulated teammates (judge testability) |
| 8 | Dec 19 | Polish, production deploy, install link, Marketplace submission |
| 9 | Dec 20 | Demo video |
| 10 | Dec 21–22 | Buffer, Devpost submission |

## Risks

- Judges can't test multi-person flows alone → demo workspace with simulated teammates; judge plays one.
- Looks like a reminder bot → lead every demo with "answered from context" and the metric.
- Spam → nudge cadence limits, quiet hours, approvals for anything risky.
- LLM + hosting cost through judging (Jan 5 – Feb 3) → cap tokens per goal; cache context.
