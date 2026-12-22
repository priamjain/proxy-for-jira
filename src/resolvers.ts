import Resolver from '@forge/resolver';
import { listSpaces } from './confluence';
import { seedDemoWorkspace, simulateTeammateReply } from './demo';
import {
  decideApproval, enqueue, retryGoal, runRoutineNow, startGoal, sweep, undoQuestionChange,
} from './engine';
import { listProjects, readerFor } from './jira';
import { hasApiKey } from './llm';
import {
  deleteRoutine, getRoutine, getSettings, listApprovals, listDecisions, listGoals, listRoutines,
  newId, now, questionsForGoal, questionsForIssue, removeGoal, saveRoutine, saveSettings, setStoredApiKey,
} from './store';
import type { Goal, Question, Routine, RoutineCadence, Settings } from './types';

const resolver = new Resolver();

export interface GoalStats {
  total: number;
  fromContext: number;
  fromPeople: number;
  waiting: number;
  escalated: number;
  awaitingApproval: number;
}

export function statsFor(questions: Question[]): GoalStats {
  const resolved = questions.filter((q) => q.status === 'resolved');
  return {
    total: questions.length,
    fromContext: resolved.filter((q) => q.answer?.resolvedBy === 'context').length,
    fromPeople: resolved.filter((q) => q.answer?.resolvedBy === 'human').length,
    waiting: questions.filter((q) => q.status === 'asked' || q.status === 'open').length,
    escalated: questions.filter((q) => q.status === 'escalated').length,
    awaitingApproval: questions.filter((q) => q.status === 'awaiting_approval').length,
  };
}

resolver.define('getOverview', async ({ context }) => {
  const [rawGoals, allApprovals, allDecisions, allRoutines, settings, apiKeyStatus, projects, confluenceSpaces] =
    await Promise.all([
      listGoals(),
      listApprovals(),
      listDecisions(),
      listRoutines(),
      getSettings(),
      hasApiKey(),
      listProjects(readerFor(context.accountId)).catch(() => []),
      listSpaces(),
    ]);

  const goals = rawGoals.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const withQuestions = await Promise.all(
    goals.map(async (goal: Goal) => {
      const questions = await questionsForGoal(goal);
      return { goal, questions, stats: statsFor(questions) };
    }),
  );

  return {
    goals: withQuestions,
    approvals: allApprovals.filter((a) => a.status === 'pending'),
    decisions: allDecisions.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60),
    routines: allRoutines.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    totals: statsFor(withQuestions.flatMap((g) => g.questions)),
    settings,
    apiKeyStatus,
    projects: projects.map((p) => ({ key: p.key, name: p.name })),
    confluenceSpaces: confluenceSpaces.map((s) => ({ id: s.id, key: s.key, name: s.name })),
  };
});

resolver.define('createGoal', async ({ payload, context }) => {
  const instruction = String(payload.instruction ?? '').trim();
  if (instruction.length < 8) throw new Error('Describe the goal in a sentence.');
  return startGoal(instruction, context.accountId, context.cloudId);
});

resolver.define('retryGoal', async ({ payload }) => {
  return retryGoal(String(payload.id));
});

resolver.define('deleteGoal', async ({ payload }) => {
  await removeGoal(String(payload.id));
  return { ok: true };
});

resolver.define('decideApproval', async ({ payload }) => {
  await decideApproval(String(payload.id), Boolean(payload.approve));
  return { ok: true };
});

resolver.define('undoChange', async ({ payload }) => {
  await undoQuestionChange(String(payload.questionId));
  return { ok: true };
});

resolver.define('createRoutine', async ({ payload, context }) => {
  const title = String(payload.title ?? '').trim();
  const instruction = String(payload.instruction ?? '').trim();
  const cadence = (payload.cadence as RoutineCadence) || 'daily';
  if (!title || instruction.length < 8) throw new Error('Provide a title and goal instruction.');
  const routine: Routine = {
    id: newId(),
    title,
    instruction,
    cadence,
    enabled: true,
    ownerAccountId: context.accountId,
    cloudId: context.cloudId,
    createdAt: now(),
  };
  await saveRoutine(routine);
  return routine;
});

resolver.define('toggleRoutine', async ({ payload }) => {
  const routine = await getRoutine(String(payload.id));
  if (!routine) throw new Error('Routine not found.');
  const updated = { ...routine, enabled: Boolean(payload.enabled) };
  await saveRoutine(updated);
  return updated;
});

resolver.define('runRoutine', async ({ payload }) => {
  const goal = await runRoutineNow(String(payload.id));
  return { ok: Boolean(goal), goalId: goal?.id };
});

resolver.define('deleteRoutine', async ({ payload }) => {
  await deleteRoutine(String(payload.id));
  return { ok: true };
});

resolver.define('seedDemo', async ({ payload, context }) => {
  const projectKey = payload.projectKey ? String(payload.projectKey) : undefined;
  const autoStartGoal = payload.autoStartGoal !== false;
  return seedDemoWorkspace(projectKey, context.accountId, context.cloudId, autoStartGoal);
});

resolver.define('simulateReply', async ({ payload, context }) => {
  const questionId = String(payload.questionId);
  const mode = (payload.mode as 'answer' | 'decline' | 'redirect') || 'answer';
  return simulateTeammateReply(questionId, mode, context.accountId);
});

resolver.define('forceSweep', async () => {
  return sweep(true);
});

resolver.define('saveSettings', async ({ payload }) => {
  const current = await getSettings();
  const next: Settings = { ...current, ...(payload as Partial<Settings>) };
  await saveSettings(next);
  return next;
});

resolver.define('saveApiKey', async ({ payload }) => {
  await setStoredApiKey(String(payload.apiKey ?? ''));
  return hasApiKey();
});

resolver.define('getIssueQuestions', async ({ context }) => {
  const issueKey = context.extension?.issue?.key as string | undefined;
  if (!issueKey) return { questions: [] };
  return { issueKey, questions: await questionsForIssue(issueKey), accountId: context.accountId };
});

resolver.define('answerFromPanel', async ({ payload, context }) => {
  const issueKey = context.extension?.issue?.key as string | undefined;
  const text = String(payload.text ?? '').trim();
  if (!issueKey || !text) throw new Error('Nothing to answer.');
  await enqueue([
    {
      type: 'interpret_reply',
      questionId: String(payload.questionId),
      commentId: 'panel',
      authorAccountId: context.accountId,
      text,
    },
  ]);
  return { ok: true };
});

export const handler = resolver.getDefinitions();
