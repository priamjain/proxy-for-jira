import api from '@forge/api';
import { kvs } from '@forge/kvs';

/**
 * Teamwork Graph helpers.
 *
 * Forge's `requestTeamworkGraph` is only exposed on `api.asUser()` (interactive user token —
 * NEVER `api.asUser(accountId)`, which triggers offline user impersonation and 401s without
 * impersonation scopes).
 *
 * When a user creates a goal from the UI, Rovo Chat, or MCP, we capture a live Teamwork Graph
 * snapshot using `api.asUser().requestTeamworkGraph(...)` and cache it in KVS so background
 * queue jobs (`@forge/events`) can also read team membership and Goal context without impersonation.
 */

export const userAri = (accountId: string) => `ari:cloud:identity::user/${accountId}`;
export const projectAri = (cloudId: string, projectId: string) => `ari:cloud:jira:${cloudId}:project/${projectId}`;
export const issueAri = (cloudId: string, issueId: string) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
export const pageAri = (cloudId: string, pageId: string) => `ari:cloud:confluence:${cloudId}:page/${pageId}`;
export const accountIdFromAri = (ari: string) => ari.split('/').pop() ?? ari;

interface Edge<T = { __typename?: string; id?: string }> {
  node?: T;
}

async function queryGraphInteractive<T>(
  field: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<T[] | undefined> {
  try {
    // IMPORTANT: Call asUser() with NO argument so Forge uses the active interactive session
    // instead of offline impersonation. In background queue jobs this throws and fails soft.
    const response = await api.asUser().requestTeamworkGraph(query, variables);
    if (!response.ok) return undefined;
    const body = (await response.json()) as { data?: Record<string, { edges?: Array<Edge<T>> }>; errors?: unknown[] };
    if (body.errors?.length) {
      console.warn(`Teamwork Graph ${field} warnings`, JSON.stringify(body.errors).slice(0, 300));
    }
    return (body.data?.[field]?.edges ?? []).map((e) => e.node).filter((n): n is T => Boolean(n));
  } catch {
    return undefined;
  }
}

export async function teamsForProject(spaceAri: string): Promise<string[]> {
  const nodes = await queryGraphInteractive<{ id?: string }>(
    'atlassianTeamsBySpace',
    `query proxy_teamsBySpace($spaceAri: ID!) {
      atlassianTeamsBySpace(spaceAri: $spaceAri, first: 10) { edges { node { __typename ... on AtlassianTeam { id } } } }
    }`,
    { spaceAri },
  );
  return (nodes ?? []).map((n) => n.id).filter((id): id is string => Boolean(id));
}

export async function teamMemberAccountIds(teamAri: string): Promise<string[]> {
  const nodes = await queryGraphInteractive<{ id?: string }>(
    'atlassianTeamMembers',
    `query proxy_teamMembers($teamAri: ID!) {
      atlassianTeamMembers(teamAri: $teamAri, first: 25) { edges { node { __typename ... on AtlassianUser { id } } } }
    }`,
    { teamAri },
  );
  return (nodes ?? []).map((n) => n.id).filter((id): id is string => Boolean(id)).map(accountIdFromAri);
}

/**
 * Captures a live Teamwork Graph snapshot during an interactive user request (UI / Rovo / MCP)
 * and stores it in KVS so background queue consumers can use it without user impersonation.
 */
export async function warmTeamworkGraphSnapshot(
  accountId: string | undefined,
  cloudId: string | undefined,
  projectIds: string[],
): Promise<void> {
  if (!accountId || !cloudId) return;
  try {
    // 1. User's own teams -> peers
    const userTeams = await queryGraphInteractive<{ id?: string }>(
      'atlassianUserInTeams',
      `query proxy_userTeams($userId: ID!) {
        atlassianUserInTeams(userId: $userId, first: 10) { edges { node { __typename ... on AtlassianTeam { id } } } }
      }`,
      { userId: userAri(accountId) },
    );
    if (userTeams?.length) {
      const teamIds = userTeams.map((t) => t.id).filter((id): id is string => Boolean(id));
      const peerLists = await Promise.all(teamIds.map((t) => teamMemberAccountIds(t)));
      await kvs.set(`twg:user-peers:${accountId}`, [...new Set(peerLists.flat())]);
    }

    // 2. Project space -> linked teams -> members
    await Promise.all(
      projectIds.slice(0, 6).map(async (projectId) => {
        const sAri = projectAri(cloudId, projectId);
        const teams = await teamsForProject(sAri);
        if (!teams.length) return;
        const members = (await Promise.all(teams.map((t) => teamMemberAccountIds(t)))).flat();
        if (members.length) {
          await kvs.set(`twg:space-members:${sAri}`, [...new Set(members)]);
        }
      }),
    );
  } catch {
    // Soft-fail: Teamwork Graph warming is best-effort
  }
}

/** Everyone on the teams linked to a Jira project, using live Teamwork Graph or cached snapshot. */
export async function projectTeamMembers(asAccountId: string, spaceAri: string): Promise<Set<string>> {
  const liveTeams = await teamsForProject(spaceAri);
  if (liveTeams.length) {
    const members = (await Promise.all(liveTeams.map((team) => teamMemberAccountIds(team)))).flat();
    if (members.length) {
      await kvs.set(`twg:space-members:${spaceAri}`, [...new Set(members)]).catch(() => undefined);
      return new Set(members);
    }
  }
  const cachedSpace = await kvs.get<string[]>(`twg:space-members:${spaceAri}`);
  if (cachedSpace?.length) return new Set(cachedSpace);

  const cachedPeers = await kvs.get<string[]>(`twg:user-peers:${asAccountId}`);
  return new Set(cachedPeers ?? []);
}

/** Contributors and owners of a Confluence page via Teamwork Graph (when interactive) or empty array. */
export async function pageContributorAccountIds(_asAccountId: string, confluencePageAri: string): Promise<string[]> {
  const [contributors, owners] = await Promise.all([
    queryGraphInteractive<{ id?: string }>(
      'confluencePageContributors',
      `query proxy_pageContributors($id: ID!) {
        confluencePageContributors(id: $id, first: 15) { edges { node { __typename ... on AtlassianUser { id } } } }
      }`,
      { id: confluencePageAri },
    ),
    queryGraphInteractive<{ id?: string }>(
      'confluencePageOwners',
      `query proxy_pageOwners($id: ID!) {
        confluencePageOwners(id: $id, first: 10) { edges { node { __typename ... on AtlassianUser { id } } } }
      }`,
      { id: confluencePageAri },
    ),
  ]);
  const ids = [...(owners ?? []), ...(contributors ?? [])]
    .map((n) => n.id)
    .filter((id): id is string => Boolean(id))
    .map(accountIdFromAri);
  return [...new Set(ids)];
}

export interface LinkedGoalContext {
  id: string;
  name: string;
  latestUpdate?: string;
}

/** Atlassian Goals linked to a Jira work item via Teamwork Graph, plus their latest update. */
export async function workItemLinkedGoals(_asAccountId: string, workItemAri: string): Promise<LinkedGoalContext[]> {
  const goals = await queryGraphInteractive<{ id?: string; name?: string }>(
    'jiraWorkItemGoals',
    `query proxy_itemGoals($id: ID!) {
      jiraWorkItemGoals(id: $id, first: 5) { edges { node { __typename ... on AtlassianGoal { id name } } } }
    }`,
    { id: workItemAri },
  );
  const valid = (goals ?? []).filter((g): g is { id: string; name: string } => Boolean(g.id && g.name));
  return Promise.all(
    valid.map(async (g) => {
      const updates = await queryGraphInteractive<{ summary?: string }>(
        'atlassianGoalUpdates',
        `query proxy_goalUpdates($goalId: ID!) {
          atlassianGoalUpdates(goalId: $goalId, first: 1) { edges { node { __typename ... on AtlassianGoalUpdate { summary } } } }
        }`,
        { goalId: g.id },
      );
      return { id: g.id, name: g.name, latestUpdate: updates?.[0]?.summary };
    }),
  );
}
