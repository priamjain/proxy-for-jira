export type RequirementKind = 'owner' | 'due_date' | 'decision' | 'custom';

/** One thing a goal needs to be true for every issue in its scope. */
export interface Requirement {
  kind: RequirementKind;
  /** What must be known, phrased for a teammate, e.g. "Who owns fixing this?" */
  description: string;
}

export type GoalStatus = 'planning' | 'active' | 'done' | 'failed';

export interface Goal {
  id: string;
  title: string;
  instruction: string;
  jql: string;
  requirements: Requirement[];
  ownerAccountId: string;
  cloudId?: string;
  createdAt: string;
  completedAt?: string;
  deadline?: string;
  status: GoalStatus;
  questionIds: string[];
  summary?: string;
  routineId?: string;
  error?: string;
}

export type QuestionStatus =
  | 'open'
  | 'resolved'
  | 'asked'
  | 'awaiting_approval'
  | 'escalated'
  | 'failed';

export type SourceKind = 'field' | 'comment' | 'related_issue' | 'decision' | 'page' | 'goal' | 'reply';

export interface Source {
  kind: SourceKind;
  /** Issue key, comment id, page id, goal ari or decision id. */
  ref: string;
  label?: string;
  url?: string;
  quote?: string;
}

export interface Answer {
  /** Machine value: accountId for owner, YYYY-MM-DD for due_date, free text otherwise. */
  value: string;
  /** Human-readable version, e.g. a display name. */
  display: string;
  resolvedBy: 'context' | 'human';
  source: Source;
}

export interface HistoryEntry {
  at: string;
  event: string;
  detail?: string;
}

/** Snapshot taken before Proxy modifies a Jira field, enabling 1-click Undo. */
export interface AppliedChange {
  type: ActionType;
  previousValue: string | null;
  previousDisplay: string;
  newValue: string;
  newDisplay: string;
  appliedAt: string;
  undoneAt?: string;
}

export interface Question {
  id: string;
  goalId: string;
  issueKey: string;
  issueSummary: string;
  kind: RequirementKind;
  prompt: string;
  status: QuestionStatus;
  answer?: Answer;
  askedAccountId?: string;
  askedName?: string;
  /** Why this person was chosen (from Teamwork Graph + Jira activity). */
  askedWhy?: string;
  /** The exact sentence Proxy posted, which can be more specific than `prompt`. */
  askedText?: string;
  /** What Proxy already discovered before asking. */
  knownContext?: string;
  askedAt?: string;
  /** Everyone already asked, so Proxy never asks the same person twice. */
  triedAccountIds: string[];
  options?: string[];
  nudges: number;
  lastNudgeAt?: string;
  escalatedTo?: string;
  appliedChange?: AppliedChange;
  history: HistoryEntry[];
}

export type ActionType = 'assign' | 'set_due_date' | 'comment';

export interface ProposedAction {
  type: ActionType;
  issueKey: string;
  value: string;
  display: string;
  previousValue?: string | null;
  previousDisplay?: string;
}

export interface Approval {
  id: string;
  questionId: string;
  goalId: string;
  action: ProposedAction;
  reason: string;
  source?: Source;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedAt?: string;
}

/** A settled answer, kept so Proxy can find it next time instead of asking again. */
export interface Decision {
  id: string;
  issueKey: string;
  topic: string;
  answer: string;
  decidedBy: 'context' | 'human';
  source: Source;
  confluenceLedgerUrl?: string;
  at: string;
}

export type RoutineCadence = 'hourly' | 'daily' | 'weekly';

/** A recurring goal Proxy runs automatically on a schedule. */
export interface Routine {
  id: string;
  title: string;
  instruction: string;
  cadence: RoutineCadence;
  enabled: boolean;
  ownerAccountId: string;
  cloudId?: string;
  lastRunAt?: string;
  lastGoalId?: string;
  createdAt: string;
}

export interface Settings {
  /** 'demo' turns days into minutes so judges can watch a full cycle. */
  speed: 'demo' | 'real';
  nudgeAfterMinutes: number;
  escalateAfterNudges: number;
  /** Apply answers without asking the goal owner when the field is empty. */
  autoApplyWhenEmpty: boolean;
  /** Write settled decisions to a living Confluence Decision Ledger page. */
  syncConfluenceLedger: boolean;
  /** Google Gemini model ID, e.g. gemini-4-neon, gemini-4-carbon, gemini-4-hydrogen, gemini-3.8-flash. */
  model: string;
  confluenceSpaceId?: string;
  confluenceLedgerPageId?: string;
  confluenceLedgerUrl?: string;
}

export type Job =
  | { type: 'plan_goal'; goalId: string }
  | { type: 'resolve_question'; questionId: string }
  | { type: 'interpret_reply'; questionId: string; commentId: string; authorAccountId: string; text: string };
