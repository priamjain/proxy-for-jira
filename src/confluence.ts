import api, { route } from '@forge/api';
import { getSettings, saveSettings } from './store';
import type { Decision } from './types';

export interface ConfluencePageHit {
  id: string;
  title: string;
  url: string;
  bodyText: string;
  authorId?: string;
  ownerId?: string;
}

export interface ConfluenceSpace {
  id: string;
  key: string;
  name: string;
  type?: string;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function htmlToText(html: string): string {
  return html
    .replace(/<\/(p|h[1-6]|li|tr|div|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function listSpaces(): Promise<ConfluenceSpace[]> {
  try {
    const response = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?limit=25&status=current`);
    if (!response.ok) return [];
    const data = (await response.json()) as { results?: Array<{ id: string; key: string; name: string; type?: string }> };
    return (data.results ?? []).sort((a, b) => (a.type === 'global' ? -1 : 1) - (b.type === 'global' ? -1 : 1));
  } catch {
    return [];
  }
}

/** Searches Confluence pages matching key terms so Proxy can answer from specs and policies without pinging anyone. */
export async function searchConfluencePages(terms: string[], _readAs?: string, limit = 4): Promise<ConfluencePageHit[]> {
  const clean = terms.map((t) => t.replace(/[^a-z0-9-]/gi, '')).filter((t) => t.length >= 3);
  if (!clean.length) return [];

  const cql = `type = page AND (${clean.map((t) => `text ~ "${t}"`).join(' OR ')}) ORDER BY lastmodified DESC`;

  try {
    const response = await api.asApp().requestConfluence(route`/wiki/rest/api/search?cql=${cql}&limit=${limit}`);
    if (!response.ok) return [];

    const data = (await response.json()) as {
      _links?: { base?: string };
      results?: Array<{
        excerpt?: string;
        content?: { id?: string; title?: string; _links?: { webui?: string } };
      }>;
    };
    const base = data._links?.base ?? '';
    const hits = (data.results ?? [])
      .filter((r) => r.content?.id && r.content?.title && r.content.title !== 'Proxy Decision Ledger')
      .slice(0, limit);

    const hydrated = await Promise.all(
      hits.map(async (hit) => {
        const id = hit.content!.id!;
        const title = hit.content!.title!;
        const webui = hit.content?._links?.webui ?? `/spaces/viewpage.action?pageId=${id}`;
        const url = base ? `${base}${webui}` : `/wiki${webui}`;
        let bodyText = htmlToText(hit.excerpt ?? '');
        let authorId: string | undefined;
        let ownerId: string | undefined;

        try {
          const pageResp = await api.asApp().requestConfluence(
            route`/wiki/api/v2/pages/${id}?body-format=storage`,
          );
          if (pageResp.ok) {
            const pageJson = (await pageResp.json()) as {
              authorId?: string;
              ownerId?: string;
              body?: { storage?: { value?: string } };
            };
            authorId = pageJson.authorId;
            ownerId = pageJson.ownerId;
            const full = htmlToText(pageJson.body?.storage?.value ?? '');
            if (full) bodyText = full;
          }
        } catch {
          // keep search excerpt
        }

        return { id, title, url, bodyText, authorId, ownerId };
      }),
    );

    return hydrated.filter((h) => h.bodyText.length > 0);
  } catch (error) {
    console.warn('Confluence search skipped', String(error));
    return [];
  }
}

const LEDGER_HEADER = `<p><em>Maintained automatically by <strong>Proxy</strong>. Every answer settled across goals lands here with its source so teammates and agents never have to ask twice.</em></p>
<table><thead><tr><th>When</th><th>Work item</th><th>Question</th><th>Settled answer</th><th>How</th><th>Source</th></tr></thead><tbody></tbody></table>`;

function buildRow(decision: Decision): string {
  const when = escapeHtml(decision.at.slice(0, 16).replace('T', ' '));
  const item = escapeHtml(decision.issueKey);
  const topic = escapeHtml(decision.topic);
  const answer = `<strong>${escapeHtml(decision.answer)}</strong>`;
  const how = decision.decidedBy === 'context' ? 'From context (0 pings)' : 'Answered by teammate';
  const src = decision.source.url
    ? `<a href="${escapeHtml(decision.source.url)}">${escapeHtml(decision.source.label ?? decision.source.kind)}</a>`
    : escapeHtml(decision.source.label ?? decision.source.ref);
  return `<tr><td>${when}</td><td>${item}</td><td>${topic}</td><td>${answer}</td><td>${how}</td><td>${src}</td></tr>`;
}

/** Creates or updates a living "Proxy Decision Ledger" page in Confluence. Fails soft if Confluence is unavailable. */
export async function syncDecisionToConfluence(decision: Decision): Promise<string | undefined> {
  const settings = await getSettings();
  if (!settings.syncConfluenceLedger) return undefined;

  try {
    let spaceId = settings.confluenceSpaceId;
    if (!spaceId) {
      const spaces = await listSpaces();
      spaceId = spaces[0]?.id;
    }
    if (!spaceId) return undefined;

    let pageId = settings.confluenceLedgerPageId;
    let webUrl = settings.confluenceLedgerUrl;

    if (pageId) {
      const getResp = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`);
      if (getResp.ok) {
        const existing = (await getResp.json()) as {
          title: string;
          version?: { number?: number };
          body?: { storage?: { value?: string } };
          _links?: { base?: string; webui?: string };
        };
        const currentHtml = existing.body?.storage?.value || LEDGER_HEADER;
        const row = buildRow(decision);
        const updatedHtml = currentHtml.includes('<tbody>')
          ? currentHtml.replace('<tbody>', `<tbody>${row}`)
          : `${currentHtml}<table><tbody>${row}</tbody></table>`;

        const putResp = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
          method: 'PUT',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: pageId,
            status: 'current',
            title: existing.title || 'Proxy Decision Ledger',
            body: { representation: 'storage', value: updatedHtml },
            version: { number: (existing.version?.number ?? 1) + 1, message: `Recorded decision for ${decision.issueKey}` },
          }),
        });
        if (putResp.ok) {
          if (!webUrl && existing._links?.webui) {
            webUrl = `${existing._links.base ?? '/wiki'}${existing._links.webui}`;
            await saveSettings({ ...settings, confluenceSpaceId: spaceId, confluenceLedgerUrl: webUrl });
          }
          return webUrl;
        }
      }
      pageId = undefined;
    }

    // Check if a page titled "Proxy Decision Ledger" already exists in this space before creating
    const findResp = await api.asApp().requestConfluence(
      route`/wiki/api/v2/pages?space-id=${spaceId}&title=Proxy Decision Ledger&status=current&limit=1`,
    );
    if (findResp.ok) {
      const found = (await findResp.json()) as { results?: Array<{ id: string }> };
      if (found.results?.[0]?.id) {
        await saveSettings({ ...settings, confluenceSpaceId: spaceId, confluenceLedgerPageId: found.results[0].id });
        return syncDecisionToConfluence(decision);
      }
    }

    const initialHtml = LEDGER_HEADER.replace('<tbody>', `<tbody>${buildRow(decision)}`);
    const createResp = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        spaceId,
        status: 'current',
        title: 'Proxy Decision Ledger',
        body: { representation: 'storage', value: initialHtml },
      }),
    });
    if (!createResp.ok) return undefined;

    const created = (await createResp.json()) as { id: string; _links?: { base?: string; webui?: string } };
    webUrl = created._links?.webui ? `${created._links.base ?? '/wiki'}${created._links.webui}` : undefined;
    await saveSettings({
      ...settings,
      confluenceSpaceId: spaceId,
      confluenceLedgerPageId: created.id,
      confluenceLedgerUrl: webUrl,
    });
    return webUrl;
  } catch (error) {
    console.warn('Confluence ledger sync skipped', String(error));
    return undefined;
  }
}

export async function createOrUpdateConfluencePage(
  spaceId: string,
  title: string,
  storageHtml: string,
): Promise<{ id: string; url?: string } | undefined> {
  try {
    const findResp = await api.asApp().requestConfluence(
      route`/wiki/api/v2/pages?space-id=${spaceId}&title=${title}&status=current&limit=1`,
    );
    if (findResp.ok) {
      const found = (await findResp.json()) as { results?: Array<{ id: string; version?: { number?: number } }> };
      const hit = found.results?.[0];
      if (hit) {
        const putResp = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${hit.id}`, {
          method: 'PUT',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: hit.id,
            status: 'current',
            title,
            body: { representation: 'storage', value: storageHtml },
            version: { number: (hit.version?.number ?? 1) + 1, message: 'Updated demo playbook' },
          }),
        });
        if (putResp.ok) {
          const updated = (await putResp.json()) as { id: string; _links?: { base?: string; webui?: string } };
          const url = updated._links?.webui ? `${updated._links.base ?? '/wiki'}${updated._links.webui}` : undefined;
          return { id: updated.id, url };
        }
      }
    }

    const createResp = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        spaceId,
        status: 'current',
        title,
        body: { representation: 'storage', value: storageHtml },
      }),
    });
    if (!createResp.ok) return undefined;
    const created = (await createResp.json()) as { id: string; _links?: { base?: string; webui?: string } };
    const url = created._links?.webui ? `${created._links.base ?? '/wiki'}${created._links.webui}` : undefined;
    return { id: created.id, url };
  } catch {
    return undefined;
  }
}
