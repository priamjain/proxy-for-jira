import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import { syncDecisionToConfluence } from './confluence';
import { gatherContext, renderContext, type ContextBundle } from './context';
import { warmTeamworkGraphSnapshot } from './graph';
import {
  addComment, adfParagraphs, assignIssue, getIssue, getUser, listProjects, readerFor, searchIssues,
  setDueDate, setIssueProperty, type Inline,
} from './jira';
import { askJson } from './llm';
import { rankCandidates } from './people';
import {
  INTERPRET_SYSTEM, PLANNER_SYSTEM, RESOLVER_SYSTEM, interpretPrompt, plannerPrompt, resolverPrompt, today,
} from './prompts';
import {
  addHistory, getApproval, getGoal, getQuestion, getRoutine, getSettings, listGoals, listQuestions,
  listRoutines, newId, now, questionsForGoal, questionsForIssue, saveApproval, saveDecision, saveGoal,
  saveQuestion, saveRoutine,
} from './store';
import type {
  Answer, AppliedChange, Decision, Goal, Job, ProposedAction, Question, Requirement, Routine, Source,
} from './types';

const MAX_ISSUES_PER_GOAL = 20;
const MIN_CONFIDENCE = 0.75;

// ---------- queue ----------

const queue = new Queue({ key: 'proxy-jobs' });

export async function enqueue(jobs: Job[], delayInSeconds?: number): Promise<void> {
  if (!jobs.length) return;
  for (let i = 0; i < jobs.length; i += 50) {
    await queue.push(
      jobs.slice(i, i + 50).map((body) => ({ body, ...(delayInSeconds ? { delayInSeconds } : {}) })),
    );
  }
}

// ---------- site helpers ----------

export async function siteUrl(): Promise<string> {
  const cached = await kvs.get<string>('site-url');
  if (cached) return cached;
  const response = await api.asApp().requestJira(route`/rest/api/3/serverInfo`);
  const { baseUrl } = (await response.json()) as { baseUrl: string };
  await kvs.set('site-url', baseUrl);
  return baseUrl;
}

const commentUrl = (base: string, issueKey: string, commentId: string) =>
  `${base}/browse/${issueKey}?focusedCommentId=${commentId}`;

async function enrichSource(source: Source, issueKey: string, ctx?: ContextBundle): Promise<Source> {
  const base = await siteUrl();
  if (source.kind === 'page') {
    const page = ctx?.pages.find((p) => p.id === source.ref);
    const url = page?.url ? (page.url.startsWith('http') ? page.url : `${base}${page.url}`) : `${base}/wiki/spaces/viewpage.action?pageId=${source.ref}`;
    return { ...source, label: page ? `Confluence: ${page.title}` : 'Confluence page', url };
  }
  if (source.kind === 'comment' || source.kind === 'reply') {
    const [commentId, onIssue] = source.ref.split('@');
    const target = onIssue || issueKey;
    const url = commentId === 'panel' ? `${base}/browse/${target}` : commentUrl(base, target, commentId);
    return { ...source, label: onIssue ? `Comment on ${onIssue}` : `Comment on ${target}`, url };
  }
  if (source.kind === 'related_issue' || source.kind === 'field') {
    return { ...source, label: source.ref, url: `${base}/browse/${source.ref}` };
  }
  if (source.kind === 'decision') {
    const dec = ctx?.decisions.find((d) => d.id === source.ref);
    return {
      ...source,
      label: dec ? `Prior decision on ${dec.issueKey}` : 'Decision ledger',
      url: dec?.source.url ?? `${base}/browse/${dec?.issueKey ?? issueKey}`,
    };
  }
  if (source.kind === 'goal') {
    const g = ctx?.goals.find((goal) => goal.id === source.ref);
    return { ...source, label: g ? `Goal: ${g.name}` : 'Atlassian Goal' };
  }
  return source;
}

export async function displayName(accountId: string): Promise<string> {
  try {
    return (await getUser(accountId)).displayName;
  } catch {
    return 'a teammate';
  }
}

function clipTitle(text: string, max = 68): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${space > 24 ? cut.slice(0, space) : cut}…`;
}

// ---------- goals ----------

export async function startGoal(
  instruction: string,
  ownerAccountId: string,
  cloudId?: string,
  routineId?: string,
): Promise<Goal> {
  // Capture live Teamwork Graph team/peer snapshot while interactive user context is active
  const projects = await listProjects(readerFor()).catch(() => []);
  await warmTeamworkGraphSnapshot(
    ownerAccountId,
    cloudId,
    projects.map((p) => p.id),
  );

  const goal: Goal = {
    id: newId(),
    title: clipTitle(instruction),
    instruction,
    jql: '',
    requirements: [],
    ownerAccountId,
    cloudId,
    routineId,
    createdAt: now(),
    status: 'planning',
    questionIds: [],
  };
  await saveGoal(goal);
  await enqueue([{ type: 'plan_goal', goalId: goal.id }]);
  return goal;
}

export async function retryGoal(goalId: string): Promise<Goal | undefined> {
  const goal = await getGoal(goalId);
  if (!goal) return undefined;
  const reset: Goal = {
    ...goal,
    title: clipTitle(goal.instruction),
    status: 'planning',
    error: undefined,
    summary: undefined,
  };
  await saveGoal(reset);
  await enqueue([{ type: 'plan_goal', goalId: reset.id }]);
  return reset;
}

interface Plan {
  title: string;
  jql: string;
  requirements: Requirement[];
  deadline?: string | null;
}

export async function planGoal(goalId: string): Promise<void> {
  const goal = await getGoal(goalId);
  if (!goal || goal.status !== 'planning') return;

  try {
    const reader = readerFor(goal.ownerAccountId);
    const projects = await listProjects(reader);
    const prioritiesResponse = await reader.requestJira(route`/rest/api/3/priority`);
    const priorities = ((await prioritiesResponse.json()) as Array<{ name: string }>).map((p) => p.name);

    let plan: Plan | undefined;
    let issues: Awaited<ReturnType<typeof searchIssues>> | undefined;
    let lastError: string | undefined;
    for (let attempt = 0; attempt < 2 && !issues; attempt++) {
      plan = await askJson<Plan>(
        PLANNER_SYSTEM,
        plannerPrompt(goal.instruction, projects.map((p) => `${p.key} - ${p.name}`), priorities, lastError),
      );
      try {
        issues = await searchIssues(reader, plan.jql, MAX_ISSUES_PER_GOAL);
      } catch (error) {
        lastError = String(error).slice(0, 300);
      }
    }
    if (!plan || !issues) throw new Error(`Could not build a working Jira query: ${lastError}`);

    const todayIso = today();
    const questions: Question[] = [];
    for (const issue of issues) {
      for (const requirement of plan.requirements) {
        if (requirement.kind === 'owner' && issue.fields.assignee) continue;
        // An expired due date (< today) is no longer a valid ETA and should be re-verified!
        if (requirement.kind === 'due_date' && issue.fields.duedate && issue.fields.duedate >= todayIso) continue;
        questions.push({
          id: newId(),
          goalId: goal.id,
          issueKey: issue.key,
          issueSummary: issue.fields.summary,
          kind: requirement.kind,
          prompt: requirement.description,
          status: 'open',
          nudges: 0,
          triedAccountIds: [],
          history: [{ at: now(), event: 'created' }],
        });
      }
    }

    await Promise.all(questions.map(saveQuestion));
    const doneImmediately = questions.length === 0;
    await saveGoal({
      ...goal,
      title: plan.title,
      jql: plan.jql,
      requirements: plan.requirements,
      deadline: plan.deadline ?? undefined,
      questionIds: questions.map((q) => q.id),
      status: doneImmediately ? 'done' : 'active',
      ...(doneImmediately
        ? {
            completedAt: now(),
            summary: issues.length
              ? `Checked ${issues.length} item${issues.length === 1 ? '' : 's'}: every item already satisfies this goal.`
              : 'No matching open work items needed updates.',
          }
        : {}),
    });
    await enqueue(questions.map((q) => ({ type: 'resolve_question' as const, questionId: q.id })));
  } catch (error) {
    console.error('planGoal failed', String(error));
    await saveGoal({ ...goal, status: 'failed', error: String(error).slice(0, 500) });
  }
}

async function maybeCompleteGoal(goalId: string): Promise<void> {
  const goal = await getGoal(goalId);
  if (!goal || goal.status !== 'active') return;
  const questions = await questionsForGoal(goal);
  if (questions.length && questions.every((q) => q.status === 'resolved')) {
    const fromContext = questions.filter((q) => q.answer?.resolvedBy === 'context').length;
    const fromPeople = questions.length - fromContext;
    const summary = `Closed all ${questions.length} question${questions.length === 1 ? '' : 's'}: ${fromContext} answered from existing context without pinging anyone, ${fromPeople} answered by teammates.`;
    await saveGoal({ ...goal, status: 'done', completedAt: now(), summary });
  }
}

// ---------- questions ----------

async function syncIssueProperty(issueKey: string): Promise<void> {
  const questions = await questionsForIssue(issueKey);
  await setIssueProperty(issueKey, 'proxy.questions', {
    updatedAt: now(),
    questions: questions.map((q) => ({
      id: q.id,
      kind: q.kind,
      prompt: q.askedText ?? q.prompt,
      status: q.status,
      askedAccountId: q.askedAccountId,
      answer: q.answer?.display,
      resolvedBy: q.answer?.resolvedBy,
    })),
  });
}

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

function actionFor(
  question: Question,
  answer: Answer,
  previousValue: string | null,
  previousDisplay: string,
): ProposedAction | undefined {
  if (question.kind === 'owner') {
    return {
      type: 'assign',
      issueKey: question.issueKey,
      value: answer.value,
      display: answer.display,
      previousValue,
      previousDisplay,
    };
  }
  if (question.kind === 'due_date') {
    return {
      type: 'set_due_date',
      issueKey: question.issueKey,
      value: answer.value,
      display: answer.display,
      previousValue,
      previousDisplay,
    };
  }
  return undefined;
}

export async function applyAction(action: ProposedAction): Promise<AppliedChange> {
  if (action.type === 'assign') await assignIssue(action.issueKey, action.value);
  if (action.type === 'set_due_date') await setDueDate(action.issueKey, action.value);
  return {
    type: action.type,
    previousValue: action.previousValue ?? null,
    previousDisplay: action.previousDisplay ?? 'unassigned / none',
    newValue: action.value,
    newDisplay: action.display,
    appliedAt: now(),
  };
}

/** Reverts a field change Proxy applied, restoring the exact previous Jira value. */
export async function undoQuestionChange(questionId: string): Promise<void> {
  const question = await getQuestion(questionId);
  if (!question?.appliedChange || question.appliedChange.undoneAt) return;
  const change = question.appliedChange;

  if (change.type === 'assign') {
    await assignIssue(question.issueKey, change.previousValue);
  } else if (change.type === 'set_due_date') {
    await setDueDate(question.issueKey, change.previousValue);
  }

  await addComment(
    question.issueKey,
    adfParagraphs([
      'Proxy · Reverted ',
      { strong: change.newDisplay },
      ` back to ${change.previousDisplay || 'empty'}.`,
    ]),
  );

  await saveQuestion(
    addHistory(
      { ...question, appliedChange: { ...change, undoneAt: now() } },
      'change undone',
      `restored ${change.previousDisplay || 'empty'}`,
    ),
  );
}

/** Records an answer: applies it (or queues an approval), comments, and logs the decision to KVS + Confluence. */
async function settle(question: Question, goal: Goal, rawAnswer: Answer, ctx?: ContextBundle): Promise<void> {
  const enrichedSource = await enrichSource(rawAnswer.source, question.issueKey, ctx);
  const answer: Answer = { ...rawAnswer, source: enrichedSource };

  const issue = await getIssue(readerFor(), question.issueKey);
  const previousValue =
    question.kind === 'owner'
      ? (issue.fields.assignee?.accountId ?? null)
      : question.kind === 'due_date'
        ? (issue.fields.duedate ?? null)
        : null;
  const previousDisplay =
    question.kind === 'owner'
      ? (issue.fields.assignee?.displayName ?? 'Unassigned')
      : question.kind === 'due_date'
        ? (issue.fields.duedate ?? 'None')
        : '';

  const action = actionFor(question, answer, previousValue, previousDisplay);
  let appliedChange: AppliedChange | undefined;

  if (action) {
    const settings = await getSettings();
    if ((previousValue && previousValue !== answer.value) || !settings.autoApplyWhenEmpty) {
      await saveApproval({
        id: newId(),
        questionId: question.id,
        goalId: goal.id,
        action,
        source: enrichedSource,
        reason: previousValue
          ? `Replaces existing ${question.kind === 'owner' ? 'assignee' : 'due date'} "${previousDisplay}" on ${question.issueKey} (${answer.resolvedBy === 'context' ? `found in ${enrichedSource.label ?? enrichedSource.kind}` : 'from teammate reply'}).`
          : 'Auto-apply when empty is turned off in Settings.',
        status: 'pending',
        createdAt: now(),
      });
      await saveQuestion(
        addHistory({ ...question, status: 'awaiting_approval', answer }, 'awaiting approval', answer.display),
      );
      await syncIssueProperty(question.issueKey);
      return;
    }
    appliedChange = await applyAction(action);
  }

  await finalize({ ...question, appliedChange }, goal, answer);
}

/** Marks a question resolved, explains it on the issue, and logs the decision to KVS + Confluence Ledger. */
async function finalize(question: Question, goal: Goal, answer: Answer): Promise<void> {
  await saveQuestion(
    addHistory({ ...question, status: 'resolved', answer }, `resolved by ${answer.resolvedBy}`, answer.display),
  );

  const label = answer.source.label ?? 'source';
  const sourceInline: Inline = answer.source.url ? { link: answer.source.url, text: label } : label;
  const paragraphs: Inline[][] =
    answer.resolvedBy === 'context'
      ? [
          [
            'Proxy · ',
            { strong: 'Answered from context, no one was pinged.' },
            ` ${question.prompt} → `,
            { strong: answer.display },
          ],
          [answer.source.quote ? `“${answer.source.quote}” (` : '(', sourceInline, ')'],
        ]
      : [['Proxy · Thanks. Recorded: ', { strong: answer.display }, ' (', sourceInline, ').']];
  await addComment(question.issueKey, adfParagraphs(...paragraphs));

  const decision: Decision = {
    id: newId(),
    issueKey: question.issueKey,
    topic: question.prompt,
    answer: answer.display,
    decidedBy: answer.resolvedBy,
    source: answer.source,
    at: now(),
  };
  const ledgerUrl = await syncDecisionToConfluence(decision);
  await saveDecision({ ...decision, ...(ledgerUrl ? { confluenceLedgerUrl: ledgerUrl } : {}) });

  await syncIssueProperty(question.issueKey);
  await maybeCompleteGoal(goal.id);
}

async function ask(
  question: Question,
  goal: Goal,
  accountId: string,
  text: string,
  options: string[],
  known?: string,
  whyChosen?: string,
): Promise<void> {
  const paragraphs: Inline[][] = [['Proxy · ', { mention: accountId }, ` ${text}`]];
  if (known) paragraphs.push([`Context already checked: ${known}`]);
  if (options.length) {
    paragraphs.push([`Reply with a number or in your own words: ${options.map((o, i) => `${i + 1}) ${o}`).join('   ')}`]);
  }
  paragraphs.push(['For ', { mention: goal.ownerAccountId }, `'s goal: ${goal.title}`]);
  await addComment(question.issueKey, adfParagraphs(...paragraphs));

  const askedName = await displayName(accountId);
  const updated: Question = {
    ...question,
    status: 'asked',
    askedAccountId: accountId,
    askedName,
    askedWhy: whyChosen,
    askedText: text,
    knownContext: known || undefined,
    askedAt: now(),
    lastNudgeAt: undefined,
    nudges: 0,
    options,
    triedAccountIds: [...new Set([...question.triedAccountIds, accountId])],
  };
  await saveQuestion(addHistory(updated, 'asked', `${askedName}${whyChosen ? ` (${whyChosen})` : ''}`));
  await syncIssueProperty(question.issueKey);
}

async function escalate(question: Question, goal: Goal, why: string): Promise<void> {
  await addComment(
    question.issueKey,
    adfParagraphs([
      'Proxy · ',
      { mention: goal.ownerAccountId },
      ` ${why} Reply here with the answer, or with who should decide.`,
    ]),
  );
  await saveQuestion(
    addHistory(
      {
        ...question,
        status: 'escalated',
        escalatedTo: goal.ownerAccountId,
        askedAccountId: goal.ownerAccountId,
        askedName: await displayName(goal.ownerAccountId),
      },
      'escalated',
      why,
    ),
  );
  await syncIssueProperty(question.issueKey);
}

interface ResolverVerdict {
  resolved: boolean;
  value?: string;
  display?: string;
  confidence?: number;
  source?: { kind: Source['kind']; ref: string; quote?: string };
  askAccountId?: string;
  question?: string;
  options?: string[];
  known?: string;
}

export async function resolveQuestion(questionId: string): Promise<void> {
  const question = await getQuestion(questionId);
  if (!question || question.status !== 'open') return;
  const goal = await getGoal(question.goalId);
  if (!goal) return;

  const ctx = await gatherContext(question.issueKey, goal.ownerAccountId, goal.cloudId);
  const fields = ctx.issue.fields;
  const fieldSource: Source = { kind: 'field', ref: question.issueKey };

  if (question.kind === 'owner' && fields.assignee) {
    return settle(
      question,
      goal,
      { value: fields.assignee.accountId, display: fields.assignee.displayName, resolvedBy: 'context', source: fieldSource },
      ctx,
    );
  }
  if (question.kind === 'due_date' && fields.duedate && fields.duedate >= today()) {
    return settle(
      question,
      goal,
      { value: fields.duedate, display: fields.duedate, resolvedBy: 'context', source: fieldSource },
      ctx,
    );
  }

  const people = await rankCandidates(ctx, goal.ownerAccountId, goal.cloudId);
  const verdict = await askJson<ResolverVerdict>(
    RESOLVER_SYSTEM,
    resolverPrompt(goal, question, renderContext(ctx), people),
  );

  const valueIsValid = (value?: string) =>
    Boolean(value) &&
    (question.kind !== 'owner' || people.some((p) => p.accountId === value)) &&
    (question.kind !== 'due_date' || isDate(value!));

  if (verdict.resolved && (verdict.confidence ?? 0) >= MIN_CONFIDENCE && valueIsValid(verdict.value) && verdict.source) {
    const matchedOwner = question.kind === 'owner' ? people.find((p) => p.accountId === verdict.value) : undefined;
    return settle(
      question,
      goal,
      {
        value: verdict.value!,
        display: matchedOwner?.displayName ?? verdict.display ?? verdict.value!,
        resolvedBy: 'context',
        source: { kind: verdict.source.kind, ref: verdict.source.ref, quote: verdict.source.quote },
      },
      ctx,
    );
  }

  const untried = people.filter((p) => !question.triedAccountIds.includes(p.accountId));
  const target = untried.find((p) => p.accountId === verdict.askAccountId) ?? untried[0];
  if (!target) {
    return escalate(question, goal, `I couldn't find anyone else to ask about "${question.prompt}".`);
  }
  await ask(
    question,
    goal,
    target.accountId,
    verdict.question ?? question.prompt,
    verdict.options ?? [],
    verdict.known,
    target.reasons.join(', '),
  );
}

// ---------- replies ----------

interface Interpretation {
  outcome: 'answered' | 'redirect' | 'declined' | 'unclear';
  value?: string;
  display?: string;
  accountId?: string;
  followUp?: string;
}

/** Picks the open question a new comment most likely answers. */
export async function questionForReply(issueKey: string, authorAccountId: string): Promise<Question | undefined> {
  const waiting = (await questionsForIssue(issueKey))
    .filter((q) => q.status === 'asked' || q.status === 'escalated')
    .sort((a, b) => (b.askedAt ?? '').localeCompare(a.askedAt ?? ''));
  return waiting.find((q) => q.askedAccountId === authorAccountId) ?? waiting[0];
}

export async function interpretReply(job: Extract<Job, { type: 'interpret_reply' }>): Promise<void> {
  const question = await getQuestion(job.questionId);
  if (!question || (question.status !== 'asked' && question.status !== 'escalated')) return;
  const goal = await getGoal(question.goalId);
  if (!goal) return;

  const askedName = question.askedAccountId ? await displayName(question.askedAccountId) : 'the team';
  const authorName = await displayName(job.authorAccountId);
  const result = await askJson<Interpretation>(
    INTERPRET_SYSTEM,
    interpretPrompt(
      { ...question, prompt: question.askedText ?? question.prompt },
      askedName,
      authorName,
      job.authorAccountId,
      job.text,
    ),
  );

  if (result.outcome === 'answered' && result.value) {
    if (question.kind === 'due_date' && !isDate(result.value)) return;
    await settle(question, goal, {
      value: result.value,
      display: question.kind === 'owner' ? await displayName(result.value) : (result.display ?? result.value),
      resolvedBy: 'human',
      source: { kind: 'reply', ref: `${job.commentId}@${question.issueKey}`, quote: job.text.slice(0, 200) },
    });
    return;
  }

  if (result.outcome === 'redirect' && result.accountId) {
    const text = `${authorName} pointed me to you. ${question.askedText ?? question.prompt}`;
    await ask(question, goal, result.accountId, text, question.options ?? [], question.knownContext, `redirected by ${authorName}`);
    return;
  }

  if (result.outcome === 'declined') {
    await saveQuestion(addHistory({ ...question, status: 'open' }, 'declined', authorName));
    await enqueue([{ type: 'resolve_question', questionId: question.id }]);
    return;
  }

  if (result.followUp) {
    await addComment(question.issueKey, adfParagraphs(['Proxy · ', { mention: job.authorAccountId }, ` ${result.followUp}`]));
    await saveQuestion(addHistory(question, 'asked to clarify', result.followUp));
  }
}

// ---------- routines ----------

const CADENCE_MS: Record<Routine['cadence'], number> = {
  hourly: 60 * 60_000,
  daily: 24 * 60 * 60_000,
  weekly: 7 * 24 * 60 * 60_000,
};

export async function runRoutineNow(routineId: string): Promise<Goal | undefined> {
  const routine = await getRoutine(routineId);
  if (!routine) return undefined;
  const goal = await startGoal(routine.instruction, routine.ownerAccountId, routine.cloudId, routine.id);
  await saveRoutine({ ...routine, lastRunAt: now(), lastGoalId: goal.id });
  return goal;
}

// ---------- follow-through ----------

/** Runs nudges, escalations, due routines, and goal completions. Pass `force=true` in demo UI to fast-forward timers! */
export async function sweep(force = false): Promise<{ nudged: number; escalated: number; routinesRun: number }> {
  const settings = await getSettings();
  const waitMinutes = settings.speed === 'demo' ? settings.nudgeAfterMinutes : 24 * 60;
  const nowMs = Date.now();
  let nudged = 0;
  let escalated = 0;
  let routinesRun = 0;

  for (const question of await listQuestions()) {
    if (question.status !== 'asked' || !question.askedAccountId) continue;
    const since = question.lastNudgeAt ?? question.askedAt;
    if (!force && (!since || nowMs - Date.parse(since) < waitMinutes * 60_000)) continue;
    const goal = await getGoal(question.goalId);
    if (!goal || goal.status !== 'active') continue;

    if (question.nudges < settings.escalateAfterNudges) {
      await addComment(
        question.issueKey,
        adfParagraphs(['Proxy · ', { mention: question.askedAccountId }, ` Quick nudge: ${question.askedText ?? question.prompt}`]),
      );
      await saveQuestion(addHistory({ ...question, nudges: question.nudges + 1, lastNudgeAt: now() }, 'nudged'));
      nudged++;
    } else {
      const name = await displayName(question.askedAccountId);
      await escalate(
        question,
        goal,
        `${name} hasn't answered after ${question.nudges} nudge${question.nudges === 1 ? '' : 's'}: "${question.askedText ?? question.prompt}"`,
      );
      escalated++;
    }
  }

  for (const routine of await listRoutines()) {
    if (!routine.enabled) continue;
    const due = !routine.lastRunAt || nowMs - Date.parse(routine.lastRunAt) >= CADENCE_MS[routine.cadence];
    if (due) {
      await runRoutineNow(routine.id);
      routinesRun++;
    }
  }

  for (const goal of await listGoals()) {
    if (goal.status === 'active') await maybeCompleteGoal(goal.id);
  }

  return { nudged, escalated, routinesRun };
}

// ---------- approvals ----------

export async function decideApproval(approvalId: string, approve: boolean): Promise<void> {
  const approval = await getApproval(approvalId);
  if (!approval || approval.status !== 'pending') return;
  await saveApproval({ ...approval, status: approve ? 'approved' : 'rejected', decidedAt: now() });

  const question = await getQuestion(approval.questionId);
  const goal = await getGoal(approval.goalId);
  if (!question || !goal || !question.answer) return;

  if (approve) {
    const appliedChange = await applyAction(approval.action);
    await finalize({ ...question, appliedChange }, goal, question.answer);
    return;
  }
  const rejected = question.kind === 'owner' ? [question.answer.value] : [];
  await saveQuestion(
    addHistory(
      { ...question, status: 'open', answer: undefined, triedAccountIds: [...question.triedAccountIds, ...rejected] },
      'approval rejected',
    ),
  );
  await enqueue([{ type: 'resolve_question', questionId: question.id }]);
}

export async function runJob(job: Job): Promise<void> {
  if (job.type === 'plan_goal') return planGoal(job.goalId);
  if (job.type === 'resolve_question') return resolveQuestion(job.questionId);
  if (job.type === 'interpret_reply') return interpretReply(job);
}
