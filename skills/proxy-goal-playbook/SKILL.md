---
name: proxy-goal-playbook
description: Resolve open questions, missing owners, due dates, and rollout decisions across Jira work items using Proxy's context-first engine without bothering teammates unnecessarily.
allowed-tools: create-goal goal-status check-decided
---

# Proxy Goal & Decision Playbook

Use Proxy's tools whenever a user wants to:
1. Check whether an architectural, operational, or launch question has **already been decided** across Jira, Confluence specs, or Proxy's Decision Ledger.
2. Drive an outcome across multiple Jira work items (for example: *"every open P1 bug has an owner and an ETA by Friday"*, or *"confirm rollout decisions for Q1 billing tickets"*).
3. Check live progress on active Proxy goals, including how many open questions were answered from context without pinging anyone versus how many are still waiting on teammates.

## Workflow Rules

### 1. Context before interruption (`check-decided`)
Whenever a user asks *"Who owns X?"*, *"When is X shipping?"*, or *"Did anyone decide Y?"*:
- Call `check-decided` first with the key topic words.
- If `settledDecisions` or `relatedConfluenceSpecs` answers the question, cite the exact issue key or Confluence spec link and tell the user no teammate needed to be interrupted.
- Only suggest launching a goal if the answer is genuinely missing or outdated.

### 2. Handing off multi-item outcomes (`create-goal`)
When a user states an outcome that should become true across a set of Jira items:
- Call `create-goal` passing their natural-language instruction.
- Explain clearly what Proxy is now doing asynchronously:
  1. Checking Jira fields, comments, linked items, Confluence pages, Teamwork Graph goals, and prior decisions first.
  2. Auto-applying safe answers on empty fields (with 1-click Undo) and queuing any overwrites in the Approvals Inbox.
  3. Asking **one** best-placed teammate (ranked by Teamwork Graph authorship, activity, and open workload) a concise 10-second question only when context cannot answer.
  4. Recording every settled answer back to Jira and the Confluence Decision Ledger.

### 3. Reporting status (`goal-status`)
When summarizing `goal-status`:
- Lead with the headline context ratio: **`fromContext` answered from context (0 pings)** vs **`fromPeople` answered by teammates**.
- List any items currently `waitingOn` a person (including nudge counts) or `awaitingApproval` in the user's Inbox.
