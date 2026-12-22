import { searchConfluencePages, type ConfluencePageHit } from './confluence';
import { issueAri, workItemLinkedGoals, type LinkedGoalContext } from './graph';
import { adfToText, getComments, getIssue, readerFor, searchIssues, type JiraComment, type JiraIssue } from './jira';
import { listDecisions } from './store';
import type { Decision } from './types';

export interface ContextBundle {
  issue: JiraIssue;
  comments: JiraComment[];
  related: Array<{ issue: JiraIssue; comments: JiraComment[] }>;
  pages: ConfluencePageHit[];
  goals: LinkedGoalContext[];
  decisions: Decision[];
  terms: string[];
}

const STOPWORDS = new Set(
  'the a an and or for to of in on with when is are be not after before from by at it this that should fix bug issue add update new page item task work demo'.split(
    ' ',
  ),
);

export function keyTerms(text: string, max = 4): string[] {
  const words = text.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? [];
  const unique = [...new Set(words.filter((w) => w.length >= 3 && !STOPWORDS.has(w)))];
  return unique.sort((a, b) => b.length - a.length).slice(0, max);
}

/** Everything Proxy reads before deciding whether a person needs to be asked. */
export async function gatherContext(issueKey: string, readAs: string, cloudId?: string): Promise<ContextBundle> {
  const reader = readerFor(readAs);
  const issue = await getIssue(reader, issueKey);
  const comments = await getComments(reader, issueKey, 30);
  const descText = adfToText(issue.fields.description).slice(0, 300);
  const terms = keyTerms(`${issue.fields.summary} ${descText}`, 4);

  const linkedKeys = new Set<string>();
  for (const link of issue.fields.issuelinks ?? []) {
    const other = link.outwardIssue ?? link.inwardIssue;
    if (other) linkedKeys.add(other.key);
  }
  if (issue.fields.parent) linkedKeys.add(issue.fields.parent.key);

  const projectKey = issue.fields.project?.key;
  if (projectKey && terms.length) {
    const textClause = terms.map((t) => `text ~ "${t}"`).join(' OR ');
    try {
      const similar = await searchIssues(
        reader,
        `project = "${projectKey}" AND key != "${issueKey}" AND (${textClause}) ORDER BY updated DESC`,
        5,
      );
      similar.forEach((s) => linkedKeys.add(s.key));
    } catch (error) {
      console.warn('Related issue search failed', String(error));
    }
  }

  const [relatedRaw, pages, goals, allDecisions] = await Promise.all([
    Promise.all(
      [...linkedKeys].slice(0, 6).map(async (key) => {
        try {
          return { issue: await getIssue(reader, key), comments: await getComments(reader, key, 10) };
        } catch {
          return undefined;
        }
      }),
    ),
    searchConfluencePages(terms, readAs, 4),
    cloudId && issue.id ? workItemLinkedGoals(readAs, issueAri(cloudId, issue.id)) : Promise.resolve([]),
    listDecisions(),
  ]);

  const decisions = allDecisions.filter(
    (d) => d.issueKey === issueKey || terms.some((t) => `${d.topic} ${d.answer}`.toLowerCase().includes(t)),
  );

  return {
    issue,
    comments,
    related: relatedRaw.filter((r): r is NonNullable<typeof r> => Boolean(r)),
    pages,
    goals,
    decisions: decisions.slice(0, 10),
    terms,
  };
}

const clip = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Renders the bundle with bracketed ids the model must cite, e.g. [C:10042] or [P:98305]. */
export function renderContext(ctx: ContextBundle): string {
  const lines: string[] = [];
  const f = ctx.issue.fields;
  lines.push(`[F:${ctx.issue.key}] ${ctx.issue.key} "${f.summary}"`);
  lines.push(
    `  status=${f.status?.name ?? '?'} priority=${f.priority?.name ?? '-'} assignee=${f.assignee?.displayName ?? 'none'} (accountId=${f.assignee?.accountId ?? 'none'}) reporter=${f.reporter?.displayName ?? '-'} (accountId=${f.reporter?.accountId ?? 'none'}) due=${f.duedate ?? 'none'}`,
  );
  const description = clip(adfToText(f.description).trim(), 800);
  if (description) lines.push(`  description: ${description}`);

  lines.push('', 'Comments on this item (newest first):');
  if (!ctx.comments.length) lines.push('  (none)');
  for (const c of ctx.comments) {
    lines.push(
      `[C:${c.id}] ${c.author.displayName} (accountId=${c.author.accountId}, ${c.created.slice(0, 10)}): ${clip(adfToText(c.body).trim())}`,
    );
  }

  lines.push('', 'Related and linked Jira items:');
  if (!ctx.related.length) lines.push('  (none)');
  for (const r of ctx.related) {
    const rf = r.issue.fields;
    lines.push(
      `[I:${r.issue.key}] "${rf.summary}" status=${rf.status?.name ?? '?'} assignee=${rf.assignee?.displayName ?? 'none'} (accountId=${rf.assignee?.accountId ?? 'none'}) due=${rf.duedate ?? 'none'}`,
    );
    const rDesc = clip(adfToText(rf.description).trim(), 300);
    if (rDesc) lines.push(`  description: ${rDesc}`);
    for (const c of r.comments.slice(0, 5)) {
      lines.push(
        `  [C:${c.id}@${r.issue.key}] ${c.author.displayName} (accountId=${c.author.accountId}): ${clip(adfToText(c.body).trim(), 250)}`,
      );
    }
  }

  lines.push('', 'Confluence pages in workspace:');
  if (!ctx.pages.length) lines.push('  (none)');
  for (const p of ctx.pages) {
    lines.push(`[P:${p.id}] "${p.title}": ${clip(p.bodyText, 700)}`);
  }

  if (ctx.goals.length) {
    lines.push('', 'Linked Atlassian Goals (Teamwork Graph):');
    for (const g of ctx.goals) {
      lines.push(`[G:${g.id}] "${g.name}"${g.latestUpdate ? `: ${clip(g.latestUpdate, 300)}` : ''}`);
    }
  }

  lines.push('', 'Earlier decisions recorded by Proxy:');
  if (!ctx.decisions.length) lines.push('  (none)');
  for (const d of ctx.decisions) lines.push(`[D:${d.id}] on ${d.issueKey}: ${d.topic} → ${d.answer}`);

  return lines.join('\n');
}
