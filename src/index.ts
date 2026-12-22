import api, { route } from '@forge/api';
import type { AsyncEvent } from '@forge/events';
import { adfToText, type JiraComment } from './jira';
import { enqueue, questionForReply, runJob, sweep } from './engine';
import type { Job } from './types';

export { handler as resolver } from './resolvers';
export { createGoalAction, goalStatusAction, checkDecidedAction } from './actions';

/** Queue consumer: every background step runs here. */
export async function jobHandler(event: AsyncEvent<Job>): Promise<void> {
  await runJob(event.body);
}

interface CommentEvent {
  issue: { key: string };
  comment: { id: string; author?: { accountId: string } };
}

/** Wakes Proxy when someone comments on an issue it is waiting on. */
export async function onComment(event: CommentEvent): Promise<void> {
  const issueKey = event.issue?.key;
  const commentId = event.comment?.id;
  if (!issueKey || !commentId) return;

  const response = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`);
  if (!response.ok) return;
  const comment = (await response.json()) as JiraComment;
  const text = adfToText(comment.body).trim();
  if (!text || text.startsWith('Proxy ·') || text.startsWith('[Simulated teammate reply]')) return;

  const question = await questionForReply(issueKey, comment.author.accountId);
  if (!question) return;

  await enqueue([
    { type: 'interpret_reply', questionId: question.id, commentId, authorAccountId: comment.author.accountId, text },
  ]);
}

/** Every five minutes: nudge, escalate, run due routines, and close finished goals. */
export async function onSchedule(): Promise<void> {
  await sweep(false);
}
