import api, { route } from '@forge/api';

type Reader = ReturnType<typeof api.asApp>;

/**
 * Uses asApp() so the same client works identically in UI resolvers, Rovo/MCP actions,
 * background @forge/events queue consumers, product triggers, and scheduled sweeps
 * without requiring offline user-impersonation scopes.
 */
export const readerFor = (_accountId?: string): Reader => api.asApp();
const writer = () => api.asApp();

async function json<T>(response: Awaited<ReturnType<Reader['requestJira']>>, what: string): Promise<T> {
  if (!response.ok) {
    throw new Error(`${what} failed: ${response.status} ${await response.text()}`);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export interface JiraUser {
  accountId: string;
  displayName: string;
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    description?: unknown;
    status?: { name: string; statusCategory?: { key: string } };
    assignee?: JiraUser | null;
    reporter?: JiraUser | null;
    duedate?: string | null;
    priority?: { name: string } | null;
    labels?: string[];
    issuelinks?: Array<{
      type: { outward: string; inward: string };
      outwardIssue?: { key: string; fields: { summary: string } };
      inwardIssue?: { key: string; fields: { summary: string } };
    }>;
    parent?: { key: string; fields: { summary: string } };
    project?: { key: string; id: string; name?: string };
  };
}

export interface JiraComment {
  id: string;
  author: JiraUser;
  body: unknown;
  created: string;
}

export const ISSUE_FIELDS = [
  'summary', 'description', 'status', 'assignee', 'reporter', 'duedate',
  'priority', 'labels', 'issuelinks', 'parent', 'project',
];

export async function searchIssues(reader: Reader, jql: string, maxResults = 50): Promise<JiraIssue[]> {
  const response = await reader.requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql, fields: ISSUE_FIELDS, maxResults }),
  });
  return (await json<{ issues: JiraIssue[] }>(response, 'Issue search')).issues;
}

export async function countIssues(reader: Reader, jql: string): Promise<number> {
  const response = await reader.requestJira(route`/rest/api/3/search/approximate-count`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql }),
  });
  return (await json<{ count: number }>(response, 'Issue count')).count;
}

export async function getIssue(reader: Reader, key: string): Promise<JiraIssue> {
  const response = await reader.requestJira(route`/rest/api/3/issue/${key}?fields=${ISSUE_FIELDS.join(',')}`);
  return json<JiraIssue>(response, `Get ${key}`);
}

export async function getComments(reader: Reader, key: string, maxResults = 30): Promise<JiraComment[]> {
  const response = await reader.requestJira(
    route`/rest/api/3/issue/${key}/comment?orderBy=-created&maxResults=${maxResults}`,
  );
  return (await json<{ comments: JiraComment[] }>(response, `Comments on ${key}`)).comments;
}

export async function getUser(accountId: string): Promise<JiraUser> {
  const response = await writer().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
  return json<JiraUser>(response, 'Get user');
}

export async function assignableUsers(issueKey: string): Promise<JiraUser[]> {
  const response = await writer().requestJira(
    route`/rest/api/3/user/assignable/search?issueKey=${issueKey}&maxResults=50`,
  );
  const users = await json<Array<JiraUser & { accountType?: string; active?: boolean }>>(response, 'Assignable users');
  return users.filter((u) => u.accountType !== 'app' && u.active !== false);
}

export async function listProjects(_reader?: Reader): Promise<Array<{ id: string; key: string; name: string }>> {
  const response = await writer().requestJira(route`/rest/api/3/project/search?maxResults=50`);
  if (response.ok) {
    const values = ((await response.json()) as { values?: Array<{ id: string; key: string; name: string }> }).values ?? [];
    if (values.length) return values;
  }
  try {
    // Fallback to active interactive user session (no accountId arg -> no offline impersonation)
    const userResp = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=50`);
    if (userResp.ok) {
      return ((await userResp.json()) as { values?: Array<{ id: string; key: string; name: string }> }).values ?? [];
    }
  } catch {
    // Not in an interactive user context
  }
  return [];
}

export async function addComment(issueKey: string, body: AdfDoc): Promise<string> {
  const response = await writer().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });
  return (await json<{ id: string }>(response, `Comment on ${issueKey}`)).id;
}

export async function assignIssue(issueKey: string, accountId: string | null): Promise<void> {
  const response = await writer().requestJira(route`/rest/api/3/issue/${issueKey}/assignee`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId }),
  });
  await json<void>(response, `Assign ${issueKey}`);
}

export async function setDueDate(issueKey: string, date: string | null): Promise<void> {
  const response = await writer().requestJira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { duedate: date } }),
  });
  await json<void>(response, `Set due date on ${issueKey}`);
}

export async function setIssueProperty(issueKey: string, propertyKey: string, value: unknown): Promise<void> {
  const response = await writer().requestJira(route`/rest/api/3/issue/${issueKey}/properties/${propertyKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  await json<void>(response, `Set property on ${issueKey}`);
}

export async function createIssue(fields: Record<string, unknown>): Promise<{ id: string; key: string }> {
  const response = await writer().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return json<{ id: string; key: string }>(response, 'Create issue');
}

export async function linkIssues(inwardKey: string, outwardKey: string, typeName = 'Relates'): Promise<void> {
  const response = await writer().requestJira(route`/rest/api/3/issueLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: { name: typeName },
      inwardIssue: { key: inwardKey },
      outwardIssue: { key: outwardKey },
    }),
  });
  if (!response.ok) {
    console.warn(`Could not link ${inwardKey} -> ${outwardKey}: ${response.status}`);
  }
}

export const issueUrl = (siteUrl: string, key: string) => `${siteUrl}/browse/${key}`;

// ---------- Atlassian Document Format ----------

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: unknown[];
}

export type Inline = string | { mention: string } | { link: string; text: string } | { strong: string };

export function adfParagraphs(...paragraphs: Inline[][]): AdfDoc {
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((parts) => ({
      type: 'paragraph',
      content: parts.map((part) => {
        if (typeof part === 'string') return { type: 'text', text: part };
        if ('mention' in part) return { type: 'mention', attrs: { id: part.mention } };
        if ('link' in part) return { type: 'text', text: part.text, marks: [{ type: 'link', attrs: { href: part.link } }] };
        return { type: 'text', text: part.strong, marks: [{ type: 'strong' }] };
      }),
    })),
  };
}

/** Flattens ADF to plain text; mentions become @accountId:<id> so replies can be traced. */
export function adfToText(node: unknown): string {
  if (!node || typeof node !== 'object') return typeof node === 'string' ? node : '';
  const n = node as { type?: string; text?: string; attrs?: { id?: string; text?: string }; content?: unknown[] };
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'mention') return n.attrs?.text ?? `@accountId:${n.attrs?.id}`;
  if (n.type === 'hardBreak') return '\n';
  const inner = (n.content ?? []).map(adfToText).join('');
  return ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote'].includes(n.type ?? '') ? `${inner}\n` : inner;
}
