import { searchConfluencePages } from './confluence';
import { keyTerms } from './context';
import { startGoal } from './engine';
import { adfToText, getComments, readerFor, searchIssues } from './jira';
import { statsFor } from './resolvers';
import { listDecisions, listGoals, questionsForGoal } from './store';

interface ActionContext {
  principal?: { accountId?: string };
  accountId?: string;
  cloudId?: string;
}

interface ActionPayload {
  context?: ActionContext;
  [input: string]: unknown;
}

const callerOf = (payload: ActionPayload, context?: ActionContext) =>
  context?.principal?.accountId ??
  context?.accountId ??
  payload.context?.principal?.accountId ??
  payload.context?.accountId;

/** Rovo / MCP: hand Proxy a goal. */
export async function createGoalAction(payload: ActionPayload, context?: ActionContext) {
  const instruction = String(payload.instruction ?? '').trim();
  const accountId = callerOf(payload, context);
  if (!instruction) return { error: 'Missing instruction.' };
  if (!accountId) return { error: 'Could not determine requesting user.' };
  const goal = await startGoal(instruction, accountId, context?.cloudId ?? payload.context?.cloudId);
  return {
    goalId: goal.id,
    message: `Proxy accepted goal "${instruction}" (${goal.id}). It is checking existing Jira, Confluence, and Teamwork Graph context first and will only ask teammates what context cannot answer.`,
  };
}

/** Rovo / MCP: progress on one goal, or all active goals. */
export async function goalStatusAction(payload: ActionPayload) {
  const wanted = String(payload.goalId ?? '').trim();
  const goals = (await listGoals()).filter((g) => (wanted ? g.id === wanted : true)).slice(0, 10);
  const report = await Promise.all(
    goals.map(async (goal) => {
      const questions = await questionsForGoal(goal);
      const stats = statsFor(questions);
      return {
        goalId: goal.id,
        title: goal.title,
        status: goal.status,
        summary: goal.summary,
        ...stats,
        resolvedFromContext: questions
          .filter((q) => q.status === 'resolved' && q.answer?.resolvedBy === 'context')
          .map((q) => ({ issue: q.issueKey, question: q.prompt, answer: q.answer?.display, source: q.answer?.source.label })),
        waitingOn: questions
          .filter((q) => q.status === 'asked' || q.status === 'escalated')
          .map((q) => ({
            issue: q.issueKey,
            question: q.askedText ?? q.prompt,
            asked: q.askedName ?? q.askedAccountId,
            nudges: q.nudges,
          })),
      };
    }),
  );
  return { goals: report };
}

/**
 * Rovo / MCP: "has this already been decided?"
 * Searches Proxy's Decision Ledger first, plus live Confluence pages and Jira comments so nobody gets pinged unnecessarily.
 */
export async function checkDecidedAction(payload: ActionPayload, context?: ActionContext) {
  const topic = String(payload.topic ?? '').trim();
  const readAs = callerOf(payload, context);
  const terms = keyTerms(topic, 5);
  if (!terms.length) return { decided: false, message: 'Please provide specific topic keywords to check.' };

  const decisions = (await listDecisions())
    .map((d) => ({
      d,
      hits: terms.filter((t) => `${d.issueKey} ${d.topic} ${d.answer}`.toLowerCase().includes(t)).length,
    }))
    .filter((m) => m.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 5)
    .map(({ d }) => ({
      issue: d.issueKey,
      topic: d.topic,
      answer: d.answer,
      decidedBy: d.decidedBy,
      source: d.source.url,
      confluenceLedger: d.confluenceLedgerUrl,
      at: d.at,
    }));

  const pages = await searchConfluencePages(terms, readAs, 3);
  const pageEvidence = pages.map((p) => ({
    title: p.title,
    url: p.url,
    excerpt: p.bodyText.slice(0, 450),
  }));

  const issueEvidence: Array<{ key: string; summary: string; latestComment?: string }> = [];
  try {
    const reader = readerFor(readAs);
    const jql = `(${terms.map((t) => `text ~ "${t}"`).join(' OR ')}) ORDER BY updated DESC`;
    const issues = await searchIssues(reader, jql, 3);
    for (const issue of issues) {
      const comments = await getComments(reader, issue.key, 2);
      issueEvidence.push({
        key: issue.key,
        summary: issue.fields.summary,
        latestComment: comments[0] ? adfToText(comments[0].body).trim().slice(0, 300) : undefined,
      });
    }
  } catch {
    // ignore JQL edge cases
  }

  return {
    decided: decisions.length > 0,
    settledDecisions: decisions,
    relatedConfluenceSpecs: pageEvidence,
    relatedJiraItems: issueEvidence,
    message: decisions.length
      ? `Found ${decisions.length} settled decision(s) in Proxy's ledger.`
      : pageEvidence.length || issueEvidence.length
        ? 'No formal Proxy decision entry yet, but found matching Confluence/Jira context above.'
        : 'Nothing recorded yet across decisions, Confluence, or Jira. Hand Proxy a goal to settle it.',
  };
}
