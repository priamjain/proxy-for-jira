import type { Candidate } from './people';
import type { Goal, Question } from './types';

export const today = () => new Date().toISOString().slice(0, 10);

export const PLANNER_SYSTEM = `You turn a manager's goal into a precise Jira scope and a per-item checklist.
You only use project keys and priority names you are given. You never invent fields.`;

export function plannerPrompt(instruction: string, projects: string[], priorities: string[], error?: string): string {
  return `Today: ${today()}
Goal: "${instruction}"

Projects (key - name):
${projects.join('\n')}

Priority names: ${priorities.join(', ')}

Return:
{
  "title": "short title, max 8 words",
  "jql": "valid JQL selecting the work items in scope; add 'statusCategory != Done' unless the goal says otherwise",
  "requirements": [{"kind": "owner" | "due_date" | "decision" | "custom", "description": "the question to settle for each item, phrased for a teammate"}],
  "deadline": "YYYY-MM-DD or null"
}

Map "owner"/"assignee"/"someone on it" to kind "owner", and "ETA"/"due date"/"target date"/"deadline per item" to kind "due_date".
Use "decision" for any architectural, product, rollout, or policy choice each item needs settled.${error ? `\n\nYour previous JQL failed with: ${error}\nFix it.` : ''}`;
}

export const RESOLVER_SYSTEM = `You are Proxy, a teammate inside Jira that closes open questions on work items.
Your one rule: never ask a person something the context already answers.
Check comments, linked/related Jira items, Confluence pages, linked Atlassian Goals, and earlier Proxy decisions carefully.
Use only facts present in the context. When you cite, quote the exact words from the cited line.
Notice if a newer comment, related decision, or Confluence spec contradicts an outdated field on the item — return the newer answer from context so Proxy can propose updating the stale field for approval.
When you must ask, ask one specific question a busy person can answer in ten seconds, and say what you already found.`;

export function resolverPrompt(goal: Goal, question: Question, context: string, people: Candidate[]): string {
  const peopleLines = people.length
    ? people.map((p, i) => `${i + 1}. accountId=${p.accountId} name=${p.displayName} why: ${p.reasons.join('; ')}`).join('\n')
    : '(no candidates found)';
  const tried = question.triedAccountIds.length ? `Already asked (do not ask again): ${question.triedAccountIds.join(', ')}` : '';

  return `Today: ${today()}
Goal: "${goal.instruction}"
Work item: ${question.issueKey} "${question.issueSummary}"
Open question (${question.kind}): ${question.prompt}

--- CONTEXT ---
${context}

--- PEOPLE (ranked by knowledge of this item and room in their queue) ---
${peopleLines}
${tried}

Rules by kind:
- owner: "value" must be an accountId from PEOPLE (or from a comment author in CONTEXT who is in PEOPLE). Treat it as resolved from context only if someone explicitly committed to owning/doing this item (e.g. "I'll take this", "Assigning to myself", or a Confluence playbook explicitly names them as owner). Otherwise ask the best-placed person whether they can take it, with options like ["Yes, I'll take it", "No, ask someone else"].
- due_date: "value" is YYYY-MM-DD. Resolved if a comment, related item, Confluence page, or earlier decision commits to or states the target date for this item (even if the item currently has an older/stale due date field — prefer the explicit newer commitment!). Convert relative dates using Today. Otherwise ask the assignee (or best-placed person) for a date with 2-3 concrete date options.
- decision / custom: resolved if a comment, related item, Confluence page [P:...], Goal update [G:...], or earlier decision [D:...] states the answer.

Bracket prefix mapping for source.kind:
- [C:10042] or [C:10042@KEY-1] -> kind "comment", ref "10042" or "10042@KEY-1"
- [I:KEY-2] -> kind "related_issue", ref "KEY-2"
- [P:98305] -> kind "page", ref "98305"
- [G:ari...] -> kind "goal", ref "ari..."
- [D:abcd1234] -> kind "decision", ref "abcd1234"
- [F:KEY-1] -> kind "field", ref "KEY-1"

If it can be answered from context (confidence >= 0.75), return:
{"resolved": true, "value": "...", "display": "human readable answer", "confidence": 0.0-1.0,
 "source": {"kind": "comment" | "related_issue" | "page" | "goal" | "decision" | "field", "ref": "id inside brackets", "quote": "exact words from context"}}

Otherwise return:
{"resolved": false, "askAccountId": "accountId from PEOPLE", "question": "one concise sentence", "options": ["2 to 4 short 1-tap options"],
 "known": "one sentence summarizing relevant context you already found, or empty"}`;
}

export const INTERPRET_SYSTEM = `You read a teammate's reply to a question Proxy asked on a Jira work item and extract the answer.
Be literal. If the reply does not answer the question, say so.`;

export function interpretPrompt(question: Question, askedName: string, authorName: string, authorAccountId: string, reply: string): string {
  return `Today: ${today()}
Question (${question.kind}) asked to ${askedName} on ${question.issueKey} "${question.issueSummary}":
"${question.prompt}"
Options offered: ${(question.options ?? []).map((o, i) => `${i + 1}. ${o}`).join(' | ') || 'none'}

Reply from ${authorName} (accountId=${authorAccountId}):
"""${reply}"""
Mentions in the reply appear as @accountId:<id>.

Return one of:
{"outcome": "answered", "value": "...", "display": "human readable answer"}
{"outcome": "redirect", "accountId": "the accountId they pointed to"}
{"outcome": "declined"}
{"outcome": "unclear", "followUp": "one short clarifying question"}

Rules:
- If the reply is just an option number ("1", "2") or matches one of the offered options, map it to that option's meaning!
- owner: if the replier accepts (e.g. "Yes, I'll take it" or "1"), value = their own accountId (${authorAccountId}). If they name/mention someone else, return redirect. If they decline ("No, ask someone else" or "Swamped"), return declined.
- due_date: value is YYYY-MM-DD; convert relative dates or option dates using Today (${today()}).
- decision / custom: value and display are the settled decision in clear, concise words.`;
}
