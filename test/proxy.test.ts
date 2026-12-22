import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlToText } from '../src/confluence';
import { keyTerms, renderContext, type ContextBundle } from '../src/context';
import { adfParagraphs, adfToText } from '../src/jira';
import { extractInteractionText, parseJson } from '../src/llm';
import { interpretPrompt, plannerPrompt, resolverPrompt } from '../src/prompts';
import { statsFor } from '../src/resolvers';
import type { Goal, Question } from '../src/types';

test('parseJson extracts JSON from plain and markdown-fenced model replies', () => {
  assert.deepEqual(parseJson<{ ok: boolean }>('{"ok": true}'), { ok: true });
  assert.deepEqual(
    parseJson<{ resolved: boolean; value: string }>(
      'Here is the result:\n```json\n{"resolved": true, "value": "2027-01-24"}\n```\nDone.',
    ),
    { resolved: true, value: '2027-01-24' },
  );
  assert.throws(() => parseJson('no json object here'));
});

test('extractInteractionText reads the final model_output step from Gemini Interactions API responses', () => {
  const text = extractInteractionText({
    id: 'int_1',
    status: 'completed',
    steps: [
      { type: 'thought', content: [{ type: 'text', text: 'internal reasoning' }] },
      { type: 'model_output', content: [{ type: 'text', text: '{"resolved": true, "value": "2027-01-24"}' }] },
    ],
  });
  assert.equal(text, '{"resolved": true, "value": "2027-01-24"}');
});

test('adfParagraphs and adfToText round-trip text, mentions, links, and bold spans', () => {
  const doc = adfParagraphs(
    ['Proxy · ', { mention: 'acc-123' }, ' ', { strong: 'Answered from context' }],
    ['See ', { link: 'https://example.atlassian.net/browse/PAY-1', text: 'PAY-1' }],
  );
  const plain = adfToText(doc);
  assert.match(plain, /@accountId:acc-123/);
  assert.match(plain, /Answered from context/);
  assert.match(plain, /PAY-1/);
});

test('htmlToText converts Confluence storage tables and lists into clean readable text', () => {
  const html =
    '<p><strong>Playbook</strong></p><ul><li>Rate limit: 500 req/min</li><li>Target: 2027-01-24</li></ul><table><tr><th>Item</th><th>Decision</th></tr><tr><td>PAY-9</td><td>5 retries &amp; backoff</td></tr></table>';
  const text = htmlToText(html);
  assert.match(text, /Rate limit: 500 req\/min/);
  assert.match(text, /5 retries & backoff/);
});

test('keyTerms filters stopwords and keeps meaningful domain keywords', () => {
  const terms = keyTerms('Fix billing webhook retry worker for enterprise invoices', 4);
  assert.ok(terms.includes('enterprise'));
  assert.ok(!terms.includes('for'));
  assert.ok(!terms.includes('fix'));
});

test('renderContext emits bracketed source tags for fields, comments, related issues, Confluence pages, goals, and prior decisions', () => {
  const bundle: ContextBundle = {
    issue: {
      id: '1001',
      key: 'PAY-10',
      fields: {
        summary: 'Configure Enterprise API rate limit',
        status: { name: 'In Progress' },
        assignee: null,
        reporter: { accountId: 'u-1', displayName: 'Priam' },
        duedate: null,
      },
    },
    comments: [
      {
        id: '501',
        author: { accountId: 'u-2', displayName: 'Devika' },
        body: adfParagraphs(['Checking with platform on burst tier.']),
        created: '2026-12-12T10:00:00.000Z',
      },
    ],
    related: [
      {
        issue: {
          id: '1000',
          key: 'PAY-9',
          fields: {
            summary: 'Architecture sign-off',
            status: { name: 'Done' },
            assignee: { accountId: 'u-2', displayName: 'Devika' },
            duedate: '2027-01-20',
          },
        },
        comments: [],
      },
    ],
    pages: [
      {
        id: '98305',
        title: 'Q1 Enterprise Billing Launch Playbook',
        url: '/wiki/spaces/ENG/pages/98305',
        bodyText: 'Enterprise API rate limit settled at 500 req/min burst per tenant.',
      },
    ],
    goals: [
      {
        id: 'ari:cloud:townsquare::goal/g-1',
        name: 'Q1 Enterprise Launch',
        latestUpdate: 'EU GDPR target locked for Jan 24.',
      },
    ],
    decisions: [
      {
        id: 'dec-1',
        issueKey: 'PAY-8',
        topic: 'Retry policy',
        answer: '5 attempts exponential backoff',
        decidedBy: 'context',
        source: { kind: 'comment', ref: '400' },
        at: '2026-12-11T09:00:00.000Z',
      },
    ],
    terms: ['enterprise', 'rate', 'limit'],
  };

  const rendered = renderContext(bundle);
  assert.match(rendered, /\[F:PAY-10\]/);
  assert.match(rendered, /\[C:501\]/);
  assert.match(rendered, /\[I:PAY-9\]/);
  assert.match(rendered, /\[P:98305\]/);
  assert.match(rendered, /\[G:ari:cloud:townsquare::goal\/g-1\]/);
  assert.match(rendered, /\[D:dec-1\]/);
});

test('statsFor separates context-resolved questions from human-resolved, waiting, approval, and escalated', () => {
  const base: Omit<Question, 'id' | 'status' | 'answer'> = {
    goalId: 'g1',
    issueKey: 'PAY-1',
    issueSummary: 'Test',
    kind: 'owner',
    prompt: 'Who owns this?',
    triedAccountIds: [],
    nudges: 0,
    history: [],
  };
  const questions: Question[] = [
    { ...base, id: '1', status: 'resolved', answer: { value: 'u1', display: 'Devika', resolvedBy: 'context', source: { kind: 'page', ref: '99' } } },
    { ...base, id: '2', status: 'resolved', answer: { value: 'u2', display: 'Priya', resolvedBy: 'context', source: { kind: 'comment', ref: '12' } } },
    { ...base, id: '3', status: 'resolved', answer: { value: 'u3', display: 'Alex', resolvedBy: 'human', source: { kind: 'reply', ref: '15' } } },
    { ...base, id: '4', status: 'asked' },
    { ...base, id: '5', status: 'awaiting_approval' },
    { ...base, id: '6', status: 'escalated' },
  ];

  const stats = statsFor(questions);
  assert.deepEqual(stats, {
    total: 6,
    fromContext: 2,
    fromPeople: 1,
    waiting: 1,
    awaitingApproval: 1,
    escalated: 1,
  });
});

test('prompts include project constraints, tried-person exclusions, and option mapping rules', () => {
  const planText = plannerPrompt('Every bug needs an ETA', ['PAY - Payments'], ['Highest', 'High'], 'Bad JQL');
  assert.match(planText, /PAY - Payments/);
  assert.match(planText, /Bad JQL/);

  const goal: Goal = {
    id: 'g1',
    title: 'Launch readiness',
    instruction: 'Every item needs an owner',
    jql: 'project = PAY',
    requirements: [{ kind: 'owner', description: 'Who owns this?' }],
    ownerAccountId: 'u-owner',
    createdAt: '2026-12-12T00:00:00Z',
    status: 'active',
    questionIds: ['q1'],
  };
  const question: Question = {
    id: 'q1',
    goalId: 'g1',
    issueKey: 'PAY-2',
    issueSummary: 'Webhook retries',
    kind: 'owner',
    prompt: 'Who owns this?',
    status: 'open',
    triedAccountIds: ['u-busy'],
    nudges: 0,
    history: [],
  };
  const resText = resolverPrompt(goal, question, '[F:PAY-2]', [
    { accountId: 'u-devika', displayName: 'Devika', score: 5, openItems: 2, reasons: ['authored Playbook'] },
  ]);
  assert.match(resText, /Already asked \(do not ask again\): u-busy/);
  assert.match(resText, /u-devika/);

  const intText = interpretPrompt({ ...question, options: ["Yes, I'll take it", 'No'] }, 'Devika', 'Devika', 'u-devika', '1');
  assert.match(intText, /1\. Yes, I'll take it/);
});
