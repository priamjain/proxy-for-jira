import { invoke } from '@forge/bridge';
import type { Approval, Decision, Goal, Question, Routine, RoutineCadence, Settings } from '../../../src/types';

export type { Approval, Decision, Goal, Question, Routine, RoutineCadence, Settings };

export interface GoalStats {
  total: number;
  fromContext: number;
  fromPeople: number;
  waiting: number;
  escalated: number;
  awaitingApproval: number;
}

export interface ApiKeyStatus {
  configured: boolean;
  source: 'env' | 'settings' | 'none';
  model: string;
}

export interface Overview {
  goals: Array<{ goal: Goal; questions: Question[]; stats: GoalStats }>;
  approvals: Approval[];
  decisions: Decision[];
  routines: Routine[];
  totals: GoalStats;
  settings: Settings;
  apiKeyStatus: ApiKeyStatus;
  projects: Array<{ key: string; name: string }>;
  confluenceSpaces: Array<{ id: string; key: string; name: string }>;
}

export interface SeedResult {
  projectKey: string;
  createdIssues: string[];
  confluenceUrl?: string;
  goalId?: string;
}

/** We never request invoke metadata, so the response is always the plain body. */
const call = async <T,>(key: string, payload?: Record<string, unknown>): Promise<T> =>
  (await invoke<T>(key, payload)) as T;

export const api = {
  overview: () => call<Overview>('getOverview'),
  createGoal: (instruction: string) => call<Goal>('createGoal', { instruction }),
  retryGoal: (id: string) => call<Goal>('retryGoal', { id }),
  deleteGoal: (id: string) => call<{ ok: boolean }>('deleteGoal', { id }),
  decideApproval: (id: string, approve: boolean) => call<{ ok: boolean }>('decideApproval', { id, approve }),
  undoChange: (questionId: string) => call<{ ok: boolean }>('undoChange', { questionId }),
  createRoutine: (title: string, instruction: string, cadence: RoutineCadence) =>
    call<Routine>('createRoutine', { title, instruction, cadence }),
  toggleRoutine: (id: string, enabled: boolean) => call<Routine>('toggleRoutine', { id, enabled }),
  runRoutine: (id: string) => call<{ ok: boolean; goalId?: string }>('runRoutine', { id }),
  deleteRoutine: (id: string) => call<{ ok: boolean }>('deleteRoutine', { id }),
  seedDemo: (projectKey?: string, autoStartGoal = true) =>
    call<SeedResult>('seedDemo', { projectKey, autoStartGoal }),
  simulateReply: (questionId: string, mode: 'answer' | 'decline' | 'redirect') =>
    call<{ text: string }>('simulateReply', { questionId, mode }),
  forceSweep: () => call<{ nudged: number; escalated: number; routinesRun: number }>('forceSweep'),
  saveSettings: (settings: Partial<Settings>) => call<Settings>('saveSettings', settings),
  saveApiKey: (apiKey: string) => call<ApiKeyStatus>('saveApiKey', { apiKey }),
  issueQuestions: () => call<{ issueKey?: string; questions: Question[]; accountId?: string }>('getIssueQuestions'),
  answer: (questionId: string, text: string) => call<{ ok: boolean }>('answerFromPanel', { questionId, text }),
};
