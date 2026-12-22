import { router } from '@forge/bridge';
import type { GoalStats } from './api';

const STATUS_LABEL: Record<string, string> = {
  planning: 'Planning',
  active: 'Working',
  done: 'Done',
  failed: 'Failed',
  open: 'Checking context',
  asked: 'Asked',
  awaiting_approval: 'Needs approval',
  escalated: 'Escalated',
  resolved: 'Resolved',
};

const STATUS_COLOR: Record<string, string> = {
  planning: 'grey',
  active: 'blue',
  done: 'green',
  failed: 'red',
  open: 'grey',
  asked: 'yellow',
  awaiting_approval: 'purple',
  escalated: 'red',
  resolved: 'green',
};

export function StatusChip({ status, resolvedBy }: { status: string; resolvedBy?: 'context' | 'human' }) {
  const label =
    status === 'resolved' && resolvedBy ? (resolvedBy === 'context' ? 'From context' : 'Answered') : STATUS_LABEL[status] ?? status;
  const color = status === 'resolved' && resolvedBy === 'human' ? 'blue' : STATUS_COLOR[status] ?? 'grey';
  return <span className={`chip-static ${color}`}>{label}</span>;
}

export function IssueLink({ issueKey }: { issueKey: string }) {
  return (
    <button className="link" onClick={() => router.open(`/browse/${issueKey}`)}>
      {issueKey}
    </button>
  );
}

export function ProgressBar({ stats }: { stats: GoalStats }) {
  const parts = [
    { n: stats.fromContext, cls: 'green', label: 'from context' },
    { n: stats.fromPeople, cls: 'blue', label: 'by people' },
    { n: stats.awaitingApproval, cls: 'purple', label: 'needs approval' },
    { n: stats.waiting, cls: 'yellow', label: 'waiting' },
    { n: stats.escalated, cls: 'red', label: 'escalated' },
  ];
  return (
    <div className="progress-wrap">
      <div className="progress">
        {parts.map((p) => (p.n ? <span key={p.cls} className={p.cls} style={{ flexGrow: p.n }} title={`${p.n} ${p.label}`} /> : null))}
      </div>
      <div className="legend">
        {parts
          .filter((p) => p.n)
          .map((p) => (
            <span key={p.cls}>
              <i className={p.cls} /> {p.n} {p.label}
            </span>
          ))}
      </div>
    </div>
  );
}

export function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
