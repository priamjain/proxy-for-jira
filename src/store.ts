import { kvs, WhereConditions } from '@forge/kvs';
import { randomUUID } from 'crypto';
import type { Approval, Decision, Goal, HistoryEntry, Question, Routine, Settings } from './types';

const DEFAULT_SETTINGS: Settings = {
  speed: 'demo',
  nudgeAfterMinutes: 10,
  escalateAfterNudges: 2,
  autoApplyWhenEmpty: true,
  syncConfluenceLedger: true,
  model: 'gemini-4-neon',
};

export const newId = (): string => randomUUID().slice(0, 8);
export const now = (): string => new Date().toISOString();

async function listByPrefix<T>(prefix: string): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany<T>();
    items.push(...page.results.map((r) => r.value));
    cursor = page.nextCursor;
  } while (cursor);
  return items;
}

export const getGoal = (id: string) => kvs.get<Goal>(`goal:${id}`);
export const saveGoal = (goal: Goal) => kvs.set(`goal:${goal.id}`, goal);
export const listGoals = () => listByPrefix<Goal>('goal:');

export async function removeGoal(id: string): Promise<void> {
  const goal = await getGoal(id);
  if (goal) {
    await Promise.all(
      goal.questionIds.map(async (qId) => {
        const q = await getQuestion(qId);
        if (q) await kvs.delete(`issue-question:${q.issueKey}:${qId}`);
        await kvs.delete(`question:${qId}`);
      }),
    );
  }
  await kvs.delete(`goal:${id}`);
}

export const getQuestion = (id: string) => kvs.get<Question>(`question:${id}`);
export const listQuestions = () => listByPrefix<Question>('question:');

export async function saveQuestion(question: Question): Promise<void> {
  await kvs.set(`question:${question.id}`, question);
  await kvs.set(`issue-question:${question.issueKey}:${question.id}`, question.id);
}

export async function questionsForIssue(issueKey: string): Promise<Question[]> {
  const ids = await listByPrefix<string>(`issue-question:${issueKey}:`);
  const questions = await Promise.all(ids.map((id) => getQuestion(id)));
  return questions.filter((q): q is Question => Boolean(q));
}

export async function questionsForGoal(goal: Goal): Promise<Question[]> {
  const questions = await Promise.all(goal.questionIds.map((id) => getQuestion(id)));
  return questions.filter((q): q is Question => Boolean(q));
}

export function addHistory(question: Question, event: string, detail?: string): Question {
  const entry: HistoryEntry = { at: now(), event, ...(detail ? { detail } : {}) };
  return { ...question, history: [...question.history, entry] };
}

export const getApproval = (id: string) => kvs.get<Approval>(`approval:${id}`);
export const saveApproval = (approval: Approval) => kvs.set(`approval:${approval.id}`, approval);
export const listApprovals = () => listByPrefix<Approval>('approval:');

export const saveDecision = (decision: Decision) => kvs.set(`decision:${decision.id}`, decision);
export const listDecisions = () => listByPrefix<Decision>('decision:');

export const getRoutine = (id: string) => kvs.get<Routine>(`routine:${id}`);
export const saveRoutine = (routine: Routine) => kvs.set(`routine:${routine.id}`, routine);
export const deleteRoutine = (id: string) => kvs.delete(`routine:${id}`);
export const listRoutines = () => listByPrefix<Routine>('routine:');

export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...((await kvs.get<Partial<Settings>>('settings')) ?? {}) };
}

export const saveSettings = (settings: Settings) => kvs.set('settings', settings);

export const getStoredApiKey = () => kvs.getSecret<string>('google-api-key');
export const setStoredApiKey = (key: string) =>
  key.trim() ? kvs.setSecret('google-api-key', key.trim()) : kvs.deleteSecret('google-api-key');
