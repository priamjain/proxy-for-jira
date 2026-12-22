import api, { route } from '@forge/api';
import { createOrUpdateConfluencePage, listSpaces } from './confluence';
import { displayName, enqueue, startGoal } from './engine';
import {
  addComment, adfParagraphs, assignableUsers, assignIssue, createIssue, linkIssues, listProjects,
  readerFor, setDueDate,
} from './jira';
import { getQuestion } from './store';

interface IssueTypeMeta {
  id: string;
  name: string;
  subtask?: boolean;
}

async function pickIssueTypeId(projectKey: string): Promise<string> {
  const resp = await api.asApp().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  if (resp.ok) {
    const data = (await resp.json()) as { issueTypes?: IssueTypeMeta[]; values?: IssueTypeMeta[] };
    const types = (data.issueTypes ?? data.values ?? []).filter((t) => !t.subtask);
    const preferred =
      types.find((t) => /^task$/i.test(t.name)) ??
      types.find((t) => /^story$/i.test(t.name)) ??
      types.find((t) => /^bug$/i.test(t.name)) ??
      types[0];
    if (preferred) return preferred.id;
  }
  const projResp = await api.asApp().requestJira(route`/rest/api/3/project/${projectKey}`);
  if (!projResp.ok) throw new Error(`Could not inspect project ${projectKey}.`);
  const proj = (await projResp.json()) as { issueTypes?: IssueTypeMeta[] };
  const fallback = (proj.issueTypes ?? []).find((t) => !t.subtask);
  if (!fallback) throw new Error(`No standard issue types found in project ${projectKey}.`);
  return fallback.id;
}

export interface SeedResult {
  projectKey: string;
  createdIssues: string[];
  confluenceUrl?: string;
  goalId?: string;
}

/**
 * Seeds a realistic 5-issue Q1 Enterprise Launch workspace (+ Confluence Playbook page if available)
 * and optionally starts a live Proxy goal immediately so judges can test every branch in 30 seconds.
 */
export async function seedDemoWorkspace(
  requestedProjectKey: string | undefined,
  ownerAccountId: string,
  cloudId: string | undefined,
  autoStartGoal = true,
): Promise<SeedResult> {
  const projects = await listProjects(readerFor(ownerAccountId));
  if (!projects.length) {
    throw new Error('Create at least one Jira project on this site first, then run the demo seeder.');
  }
  const projectKey =
    projects.find((p) => p.key === requestedProjectKey)?.key ?? projects[0].key;
  const issueTypeId = await pickIssueTypeId(projectKey);
  const label = `proxy-demo-${Date.now().toString(36).slice(-4)}`;

  // 1. Seed a Confluence Launch Playbook page if Confluence is available on this site
  let confluenceUrl: string | undefined;
  const spaces = await listSpaces();
  if (spaces[0]) {
    const page = await createOrUpdateConfluencePage(
      spaces[0].id,
      'Q1 Enterprise Billing Launch Playbook',
      `<p><strong>Official Q1 Enterprise Billing Launch Decisions</strong> (Product, Platform, Legal &amp; RevOps):</p>
<ul>
  <li><strong>Enterprise API Rate-Limit Tier:</strong> Settled at <strong>500 req/min burst per tenant</strong> (confirmed with Platform &amp; Enterprise Sales; dynamic per-seat quotas deferred to Q2).</li>
  <li><strong>EU GDPR Invoice Export Target Date:</strong> Committed ETA is <strong>2027-01-24</strong> following Legal review.</li>
  <li><strong>Billing Webhook Retry Policy:</strong> Capped at <strong>5 attempts with exponential backoff</strong>, worker target date <strong>2027-01-20</strong>.</li>
  <li><strong>Customer Migration Rollback Window:</strong> <em>OPEN — not yet decided.</em> Need Ops sign-off between a 24-hour vs 72-hour dual-write rollback window before cutover.</li>
</ul>`,
    );
    confluenceUrl = page?.url;
  }

  const make = (summary: string, description: string) =>
    createIssue({
      project: { key: projectKey },
      issuetype: { id: issueTypeId },
      summary,
      description: adfParagraphs([description]),
      labels: ['proxy-demo', label],
    });

  // Issue 1: Reference architecture issue holding cross-linked decisions
  const refIssue = await make(
    'Billing Architecture Sign-Off & Webhook Spec',
    'Tracks architectural decisions for the Q1 Enterprise Billing launch.',
  );
  await assignIssue(refIssue.key, ownerAccountId).catch(() => undefined);
  await setDueDate(refIssue.key, '2027-01-18').catch(() => undefined);
  await addComment(
    refIssue.key,
    adfParagraphs([
      'Architecture review settled two items: (1) Billing webhook retry worker is capped at 5 attempts with exponential backoff and ships by 2027-01-20. (2) Enterprise API rate-limit tier is 500 req/min burst per tenant, with EU GDPR export shipping 2027-01-24.',
    ]),
  );

  // Issue 2: Unassigned + no due date, linked to Issue 1, with an explicit ownership commitment comment
  const retryIssue = await make(
    'Implement billing webhook retry worker',
    'Build the retry worker for failed enterprise invoice webhooks.',
  );
  await linkIssues(retryIssue.key, refIssue.key);
  const ownerName = await displayName(ownerAccountId);
  await addComment(
    retryIssue.key,
    adfParagraphs([
      `I'll take ownership of the billing webhook retry worker this sprint (${ownerName}). Follow the linked architecture sign-off for retry cap and ETA.`,
    ]),
  );

  // Issue 3: Assigned, missing due date -> answered from Confluence Playbook (or linked spec)
  const rateIssue = await make(
    'Configure Enterprise API rate-limit tier & EU GDPR export',
    'Apply the agreed Q1 Enterprise API rate-limit tier and prepare EU GDPR invoice export.',
  );
  await assignIssue(rateIssue.key, ownerAccountId).catch(() => undefined);
  if (!confluenceUrl) await linkIssues(rateIssue.key, refIssue.key);

  // Issue 4: Has an EXPIRED due date on the field + newer revised date in comment -> triggers Approvals Inbox!
  const cutoverIssue = await make(
    'Finalize legacy invoice batch cutover schedule',
    'Coordinate final batch invoice cutover with Finance Ops.',
  );
  await assignIssue(cutoverIssue.key, ownerAccountId).catch(() => undefined);
  await setDueDate(cutoverIssue.key, '2026-11-30').catch(() => undefined);
  await addComment(
    cutoverIssue.key,
    adfParagraphs([
      'Update from Finance Ops sync: the old Nov 30 date slipped; everyone committed to 2027-01-22 as the new cutover ETA.',
    ]),
  );

  // Issue 5: Genuinely undecided -> Proxy must ask one person a crisp 1-tap question!
  const rollbackIssue = await make(
    'Confirm customer migration rollback window',
    'Decide dual-write rollback retention window (24-hour vs 72-hour) before enterprise tenant migration.',
  );
  await assignIssue(rollbackIssue.key, ownerAccountId).catch(() => undefined);

  const createdIssues = [refIssue.key, retryIssue.key, rateIssue.key, cutoverIssue.key, rollbackIssue.key];

  let goalId: string | undefined;
  if (autoStartGoal) {
    const goal = await startGoal(
      `For items labeled ${label} in project ${projectKey}, make sure every item has an owner and a valid target due date, and confirm any open rollout or rate-limit decision`,
      ownerAccountId,
      cloudId,
    );
    goalId = goal.id;
  }

  return { projectKey, createdIssues, confluenceUrl, goalId };
}

/**
 * Allows a solo judge testing on a single-user dev site to simulate how Proxy handles
 * a teammate answering, declining ("swamped, ask someone else"), or redirecting to another user.
 */
export async function simulateTeammateReply(
  questionId: string,
  mode: 'answer' | 'decline' | 'redirect',
  actorAccountId: string,
): Promise<{ text: string }> {
  const question = await getQuestion(questionId);
  if (!question) throw new Error('Question not found.');

  let text: string;
  if (mode === 'answer') {
    if (question.kind === 'due_date') {
      text = 'We can commit to 2027-01-23 for this.';
    } else if (question.kind === 'owner') {
      text = "Yes, I'll take it.";
    } else {
      text = question.options?.[0] ?? 'Go with the 72-hour dual-write rollback window for enterprise safety.';
    }
  } else if (mode === 'decline') {
    text = "I'm swamped with P1 releases this week — please ask someone else.";
  } else {
    const users = await assignableUsers(question.issueKey);
    const other = users.find((u) => u.accountId !== (question.askedAccountId ?? actorAccountId)) ?? users[0];
    text = other
      ? `Pointing you to @accountId:${other.accountId} (${other.displayName}) who owns this area.`
      : "I don't own this area — escalate to the goal owner.";
  }

  const authorId = question.askedAccountId ?? actorAccountId;
  const commentId = await addComment(
    question.issueKey,
    adfParagraphs(['[Simulated teammate reply] ', text]),
  );

  await enqueue([
    {
      type: 'interpret_reply',
      questionId: question.id,
      commentId,
      authorAccountId: authorId,
      text,
    },
  ]);

  return { text };
}
