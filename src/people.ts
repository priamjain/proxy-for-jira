import type { ConfluencePageHit } from './confluence';
import { pageAri, pageContributorAccountIds, projectAri, projectTeamMembers } from './graph';
import { assignableUsers, countIssues, readerFor, type JiraComment, type JiraIssue } from './jira';

export interface Candidate {
  accountId: string;
  displayName: string;
  score: number;
  openItems: number;
  reasons: string[];
}

export interface PeopleContext {
  issue: JiraIssue;
  comments: JiraComment[];
  related: Array<{ issue: JiraIssue; comments: JiraComment[] }>;
  pages?: ConfluencePageHit[];
}

/**
 * Ranks who knows most about an issue and has room to act on it.
 * Combines Jira activity, Confluence authorship (Teamwork Graph), team membership (Teamwork Graph), and open workload.
 */
export async function rankCandidates(
  ctx: PeopleContext,
  readAs: string,
  cloudId: string | undefined,
  limit = 5,
): Promise<Candidate[]> {
  const assignable = await assignableUsers(ctx.issue.key);
  const byId = new Map<string, Candidate>(
    assignable.map((u) => [
      u.accountId,
      { accountId: u.accountId, displayName: u.displayName, score: 0, openItems: 0, reasons: [] },
    ]),
  );

  const add = (accountId: string | undefined, points: number, reason: string) => {
    const candidate = accountId ? byId.get(accountId) : undefined;
    if (!candidate) return;
    candidate.score += points;
    if (!candidate.reasons.includes(reason)) candidate.reasons.push(reason);
  };

  if (ctx.issue.fields.assignee?.accountId) {
    add(ctx.issue.fields.assignee.accountId, 3.5, `assigned to ${ctx.issue.key}`);
  }

  const ownComments = new Map<string, number>();
  for (const c of ctx.comments) ownComments.set(c.author.accountId, (ownComments.get(c.author.accountId) ?? 0) + 1);
  for (const [accountId, n] of ownComments) add(accountId, Math.min(n, 3) * 3, `commented ${n}× on ${ctx.issue.key}`);

  add(ctx.issue.fields.reporter?.accountId, 1, `reported ${ctx.issue.key}`);

  for (const { issue, comments } of ctx.related) {
    add(issue.fields.assignee?.accountId, 2, `owns related ${issue.key}`);
    for (const c of comments) add(c.author.accountId, 1, `discussed related ${issue.key}`);
  }

  const projectId = ctx.issue.fields.project?.id;
  if (cloudId && projectId) {
    const members = await projectTeamMembers(readAs, projectAri(cloudId, projectId));
    for (const accountId of members) add(accountId, 1.5, 'team member for this space (Teamwork Graph)');
  }

  if (ctx.pages?.length) {
    await Promise.all(
      ctx.pages.slice(0, 3).map(async (page) => {
        const directAuthors = [page.authorId, page.ownerId].filter((id): id is string => Boolean(id));
        const graphContributors = cloudId ? await pageContributorAccountIds(readAs, pageAri(cloudId, page.id)) : [];
        for (const accountId of new Set([...directAuthors, ...graphContributors])) {
          add(accountId, 2.5, `authored "${page.title.slice(0, 32)}"`);
        }
      }),
    );
  }

  const reader = readerFor(readAs);
  const ranked = [...byId.values()].sort((a, b) => b.score - a.score).slice(0, limit + 3);
  await Promise.all(
    ranked.map(async (candidate) => {
      try {
        candidate.openItems = await countIssues(
          reader,
          `assignee = "${candidate.accountId}" AND statusCategory != Done`,
        );
      } catch {
        candidate.openItems = 0;
      }
      candidate.score -= Math.min(candidate.openItems, 15) * 0.25;
      candidate.reasons.push(`${candidate.openItems} open items`);
    }),
  );

  return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}
