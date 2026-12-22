import { Fragment, useCallback, useEffect, useState } from 'react';
import { router } from '@forge/bridge';
import {
  api, type Overview, type Question, type RoutineCadence, type SeedResult, type Settings,
} from './api';
import { IssueLink, ProgressBar, StatusChip, timeAgo } from './ui';

const EXAMPLES = [
  'Make sure every open bug has an owner and a valid due date by Friday',
  'Every open item in our project needs an owner and target ETA',
  'Settle any open rollout or rate-limit decision on Q1 launch items',
];

const ROUTINE_TEMPLATES: Array<{ title: string; instruction: string; cadence: RoutineCadence }> = [
  {
    title: 'Daily Unowned Priority Work Sweep',
    instruction: 'Make sure every open High or Highest priority work item has an owner and a valid due date',
    cadence: 'daily',
  },
  {
    title: 'Sprint Missing-ETA Check',
    instruction: 'Ensure every active open work item updated in the last 7 days has a target due date',
    cadence: 'daily',
  },
  {
    title: 'Weekly Blocked & Open Decisions Sweep',
    instruction: 'For every open blocked or launch-tagged work item, confirm who owns unblocking it and the target date',
    cadence: 'weekly',
  },
];

type Tab = 'goals' | 'inbox' | 'routines' | 'decisions' | 'settings';

export function Home() {
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState<string>();
  const [tab, setTab] = useState<Tab>('goals');
  const [showDemo, setShowDemo] = useState(false);
  const [sweepNotice, setSweepNotice] = useState<string>();

  const refresh = useCallback(async () => {
    try {
      setData(await api.overview());
      setError(undefined);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const pending = data?.approvals.length ?? 0;
  const activeRoutines = data?.routines.filter((r) => r.enabled).length ?? 0;

  const runSweep = async () => {
    setSweepNotice('Running follow-up sweep…');
    try {
      const res = await api.forceSweep();
      setSweepNotice(`Sweep complete: ${res.nudged} nudged · ${res.escalated} escalated`);
      await refresh();
      setTimeout(() => setSweepNotice(undefined), 4000);
    } catch (e) {
      setSweepNotice(`Sweep failed: ${String(e)}`);
    }
  };

  return (
    <main className="page">
      <header className="hero">
        <div className="hero-top">
          <div>
            <div className="title-row">
              <h1>Proxy</h1>
              <span className="pill-subtle">Context-First Goal Teammate</span>
            </div>
            <p>Hand it a goal. It sees it through — and only asks people what your Jira &amp; Confluence context can't already answer.</p>
          </div>
          <div className="hero-actions">
            {data?.settings.speed === 'demo' && (
              <button onClick={runSweep} title="Fast-forward timers to test nudges and escalations immediately">
                Fast-forward timers
              </button>
            )}
            <button onClick={() => setShowDemo((v) => !v)}>
              {showDemo ? 'Hide Demo Studio' : 'Demo Studio'}
            </button>
          </div>
        </div>
        {sweepNotice && <div className="banner info">{sweepNotice}</div>}
      </header>

      {data && !data.apiKeyStatus.configured && (
        <ApiKeyBanner onSaved={refresh} />
      )}

      {data && (showDemo || data.goals.length === 0) && (
        <DemoStudio projects={data.projects} onSeeded={refresh} />
      )}

      {data && <Totals totals={data.totals} />}
      <Composer onCreated={refresh} />

      <nav className="tabs">
        {(
          [
            ['goals', `Goals${data?.goals.length ? ` (${data.goals.length})` : ''}`],
            ['inbox', `Approvals Inbox${pending ? ` (${pending})` : ''}`],
            ['routines', `Routines${activeRoutines ? ` (${activeRoutines})` : ''}`],
            ['decisions', `Decision Ledger${data?.decisions.length ? ` (${data.decisions.length})` : ''}`],
            ['settings', 'Settings'],
          ] as Array<[Tab, string]>
        ).map(([key, label]) => (
          <button key={key} className={tab === key ? 'tab active' : 'tab'} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </nav>

      {error && <div className="error">{error}</div>}
      {!data && !error && <div className="muted">Loading Proxy…</div>}
      {data && tab === 'goals' && <Goals data={data} onChange={refresh} />}
      {data && tab === 'inbox' && <Inbox data={data} onChange={refresh} />}
      {data && tab === 'routines' && <Routines data={data} onChange={refresh} onOpenGoals={() => setTab('goals')} />}
      {data && tab === 'decisions' && <Decisions data={data} />}
      {data && tab === 'settings' && <SettingsForm data={data} onSaved={refresh} />}
    </main>
  );
}

function ApiKeyBanner({ onSaved }: { onSaved: () => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.saveApiKey(key);
      setKey('');
      onSaved();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="banner warn">
      <div>
        <strong>Connect Google Gemini API key to enable live reasoning</strong>
        <div className="small">
          Stored encrypted in Forge KVS Secret Store (or set via CLI: <code>forge variables set --encrypt GEMINI_API_KEY …</code>).
        </div>
      </div>
      <div className="inline-form">
        <input
          type="password"
          placeholder="AIza..."
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <button className="primary" disabled={busy || !key.trim()} onClick={save}>
          {busy ? 'Saving…' : 'Save key'}
        </button>
      </div>
    </section>
  );
}

function DemoStudio({
  projects,
  onSeeded,
}: {
  projects: Overview['projects'];
  onSeeded: () => void;
}) {
  const [projectKey, setProjectKey] = useState(projects[0]?.key ?? '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SeedResult>();
  const [err, setErr] = useState<string>();

  useEffect(() => {
    if (!projectKey && projects[0]?.key) setProjectKey(projects[0].key);
  }, [projects, projectKey]);

  const seed = async () => {
    setBusy(true);
    setErr(undefined);
    try {
      const res = await api.seedDemo(projectKey || undefined, true);
      setResult(res);
      onSeeded();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card demo-card">
      <div className="demo-head">
        <div>
          <strong>One-Click Demo Workspace (for testing on fresh sites)</strong>
          <div className="muted small">
            Creates 5 linked Q1 Enterprise Billing work items + a Confluence Launch Playbook page, then launches a live goal so you can see context resolution, overwrite protection in Inbox, and 1-tap human questions in 30 seconds.
          </div>
        </div>
        <div className="inline-form">
          {projects.length > 0 && (
            <select value={projectKey} onChange={(e) => setProjectKey(e.target.value)}>
              {projects.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.key} — {p.name}
                </option>
              ))}
            </select>
          )}
          <button className="primary" disabled={busy || !projects.length} onClick={seed}>
            {busy ? 'Seeding workspace…' : 'Seed scenario & run goal'}
          </button>
        </div>
      </div>
      {!projects.length && (
        <div className="small muted">
          No Jira projects found on this site yet —{' '}
          <button className="link small" onClick={() => router.open('/jira/projects')}>
            create a Jira project ↗
          </button>{' '}
          first to seed sample items.
        </div>
      )}
      {result && (
        <div className="small demo-result">
          Seeded {result.createdIssues.join(', ')} in <strong>{result.projectKey}</strong>
          {result.confluenceUrl && (
            <>
              {' '}·{' '}
              <button className="link small" onClick={() => router.open(result.confluenceUrl!)}>
                Confluence Playbook ↗
              </button>
            </>
          )}
          {' '}— Proxy is resolving them now below.
        </div>
      )}
      {err && <div className="error small">{err}</div>}
    </section>
  );
}

function Totals({ totals }: { totals: Overview['totals'] }) {
  const closed = totals.fromContext + totals.fromPeople;
  const pct = closed > 0 ? Math.round((totals.fromContext / closed) * 100) : null;
  return (
    <section className="totals">
      <div className="metric">
        <span className="value">{closed}</span>
        <span className="label">questions closed</span>
      </div>
      <div className="metric accent">
        <span className="value">
          {totals.fromContext}
          {pct !== null && <span className="pct">{pct}%</span>}
        </span>
        <span className="label">answered from context, no one pinged</span>
      </div>
      <div className="metric">
        <span className="value">{totals.fromPeople}</span>
        <span className="label">answered by teammates</span>
      </div>
      <div className="metric">
        <span className="value">{totals.waiting + totals.escalated + totals.awaitingApproval}</span>
        <span className="label">in progress / awaiting action</span>
      </div>
    </section>
  );
}

function Composer({ onCreated }: { onCreated: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await api.createGoal(text);
      setText('');
      onCreated();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="composer">
      <textarea
        value={text}
        placeholder="What should become true across your work? e.g. Make sure every open bug has an owner and a valid due date by Friday"
        onChange={(e) => setText(e.target.value)}
        rows={2}
      />
      <div className="composer-row">
        <div className="chips">
          {EXAMPLES.map((ex) => (
            <button key={ex} className="chip" onClick={() => setText(ex)}>
              {ex}
            </button>
          ))}
        </div>
        <button className="primary" disabled={busy || text.trim().length < 8} onClick={submit}>
          {busy ? 'Handing over…' : 'Hand it to Proxy'}
        </button>
      </div>
      {error && <div className="error">{error}</div>}
    </section>
  );
}

function Goals({ data, onChange }: { data: Overview; onChange: () => void }) {
  if (!data.goals.length) {
    return (
      <div className="empty">
        No goals yet. Enter a goal above — or click <strong>Seed scenario &amp; run goal</strong> in Demo Studio to watch Proxy resolve items live.
      </div>
    );
  }
  return (
    <section className="list">
      {data.goals.map(({ goal, questions, stats }) => (
        <article key={goal.id} className="card">
          <div className="card-head">
            <div>
              <h2>{goal.title}</h2>
              <div className="muted">
                “{goal.instruction}” · {timeAgo(goal.createdAt)}
                {goal.deadline ? ` · target ${goal.deadline}` : ''}
              </div>
            </div>
            <div className="actions">
              <StatusChip status={goal.status} />
              {goal.status === 'failed' && (
                <button
                  className="primary"
                  onClick={async () => {
                    await api.retryGoal(goal.id);
                    onChange();
                  }}
                >
                  Retry
                </button>
              )}
              {(goal.status === 'failed' || goal.status === 'done') && (
                <button
                  onClick={async () => {
                    await api.deleteGoal(goal.id);
                    onChange();
                  }}
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
          {goal.status === 'planning' && (
            <div className="muted">Planning: turning your goal into a Jira query and per-item checklist…</div>
          )}
          {goal.summary && <div className="goal-summary">{goal.summary}</div>}
          {goal.error && <div className="error">{goal.error}</div>}
          {stats.total > 0 && <ProgressBar stats={stats} />}
          {goal.jql && <code className="jql">{goal.jql}</code>}
          <QuestionTable
            questions={questions}
            demoSpeed={data.settings.speed === 'demo'}
            onChange={onChange}
          />
        </article>
      ))}
    </section>
  );
}

function QuestionTable({
  questions,
  demoSpeed,
  onChange,
}: {
  questions: Question[];
  demoSpeed: boolean;
  onChange: () => void;
}) {
  const [expanded, setExpanded] = useState<string>();
  const [busyId, setBusyId] = useState<string>();

  if (!questions.length) return null;

  const undo = async (questionId: string) => {
    setBusyId(questionId);
    try {
      await api.undoChange(questionId);
      onChange();
    } finally {
      setBusyId(undefined);
    }
  };

  const simulate = async (questionId: string, mode: 'answer' | 'decline' | 'redirect') => {
    setBusyId(questionId);
    try {
      await api.simulateReply(questionId, mode);
      setTimeout(onChange, 2500);
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <table className="questions">
      <thead>
        <tr>
          <th>Item</th>
          <th>Open question</th>
          <th>Status</th>
          <th>Resolution / Active step</th>
        </tr>
      </thead>
      <tbody>
        {questions.map((q) => {
          const isOpen = expanded === q.id;
          return (
            <Fragment key={q.id}>
              <tr>
                <td>
                  <IssueLink issueKey={q.issueKey} />
                  <div className="muted small">{q.issueSummary}</div>
                </td>
                <td>
                  <div>{q.askedText ?? q.prompt}</div>
                  {q.knownContext && (
                    <div className="muted small">Checked first: {q.knownContext}</div>
                  )}
                  <button
                    className="link small"
                    onClick={() => setExpanded(isOpen ? undefined : q.id)}
                  >
                    {isOpen ? 'Hide trail' : `Audit trail (${q.history.length})`}
                  </button>
                </td>
                <td>
                  <StatusChip status={q.status} resolvedBy={q.answer?.resolvedBy} />
                </td>
                <td>
                  {q.answer ? (
                    <div>
                      <strong>{q.answer.display}</strong>
                      {q.answer.source.quote && <div className="quote">“{q.answer.source.quote}”</div>}
                      <div className="row-links">
                        {q.answer.source.url && (
                          <button className="link small" onClick={() => router.open(q.answer!.source.url!)}>
                            {q.answer.source.label ?? 'source'} ↗
                          </button>
                        )}
                        {q.appliedChange && !q.appliedChange.undoneAt && (
                          <button
                            className="link small danger-link"
                            disabled={busyId === q.id}
                            onClick={() => undo(q.id)}
                          >
                            Undo change
                          </button>
                        )}
                        {q.appliedChange?.undoneAt && (
                          <span className="muted small">Undone</span>
                        )}
                      </div>
                    </div>
                  ) : q.askedName ? (
                    <div>
                      <div>
                        Waiting on <strong>{q.askedName}</strong>
                        {q.nudges ? (
                          <span className="muted small">
                            {' '}· {q.nudges} nudge{q.nudges > 1 ? 's' : ''}
                          </span>
                        ) : null}
                      </div>
                      {q.askedWhy && <div className="muted small">Chosen because: {q.askedWhy}</div>}
                      {demoSpeed && (q.status === 'asked' || q.status === 'escalated') && (
                        <div className="sim-bar">
                          <span className="muted small">Simulate reply:</span>
                          <button
                            className="chip small-chip"
                            disabled={busyId === q.id}
                            onClick={() => simulate(q.id, 'answer')}
                          >
                            Answer
                          </button>
                          <button
                            className="chip small-chip"
                            disabled={busyId === q.id}
                            onClick={() => simulate(q.id, 'decline')}
                          >
                            Decline
                          </button>
                          <button
                            className="chip small-chip"
                            disabled={busyId === q.id}
                            onClick={() => simulate(q.id, 'redirect')}
                          >
                            Redirect
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <span className="muted">Checking Jira, Confluence &amp; Teamwork Graph…</span>
                  )}
                </td>
              </tr>
              {isOpen && (
                <tr className="trail-row">
                  <td colSpan={4}>
                    <ul className="trail">
                      {q.history.map((h, idx) => (
                        <li key={idx}>
                          <span className="muted">{h.at.slice(11, 19)}</span> — <strong>{h.event}</strong>
                          {h.detail ? `: ${h.detail}` : ''}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function Inbox({ data, onChange }: { data: Overview; onChange: () => void }) {
  const [busy, setBusy] = useState<string>();
  if (!data.approvals.length) {
    return (
      <div className="empty">
        Nothing needs your approval right now. Proxy pauses here before overwriting any assignee or due date someone already set.
      </div>
    );
  }

  const decide = async (id: string, approve: boolean) => {
    setBusy(id);
    try {
      await api.decideApproval(id, approve);
      onChange();
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section className="list">
      {data.approvals.map((a) => (
        <article key={a.id} className="card approval">
          <div>
            <div>
              <IssueLink issueKey={a.action.issueKey} />{' '}
              {a.action.type === 'assign' ? 'Change assignee' : a.action.type === 'set_due_date' ? 'Update due date' : 'Comment'}:{' '}
              {a.action.previousDisplay ? (
                <>
                  <span className="strike">{a.action.previousDisplay}</span> →{' '}
                </>
              ) : null}
              <strong>{a.action.display}</strong>
            </div>
            <div className="muted small">{a.reason}</div>
            {a.source?.quote && <div className="quote">“{a.source.quote}”</div>}
            {a.source?.url && (
              <button className="link small" onClick={() => router.open(a.source!.url!)}>
                {a.source.label ?? 'source'} ↗
              </button>
            )}
          </div>
          <div className="actions">
            <button className="primary" disabled={busy === a.id} onClick={() => decide(a.id, true)}>
              Approve &amp; apply
            </button>
            <button disabled={busy === a.id} onClick={() => decide(a.id, false)}>
              Reject
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}

function Routines({
  data,
  onChange,
  onOpenGoals,
}: {
  data: Overview;
  onChange: () => void;
  onOpenGoals: () => void;
}) {
  const [title, setTitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [cadence, setCadence] = useState<RoutineCadence>('daily');
  const [busy, setBusy] = useState(false);

  const create = async (t: string, inst: string, cad: RoutineCadence) => {
    setBusy(true);
    try {
      await api.createRoutine(t, inst, cad);
      setTitle('');
      setInstruction('');
      onChange();
    } finally {
      setBusy(false);
    }
  };

  const runNow = async (id: string) => {
    setBusy(true);
    try {
      await api.runRoutine(id);
      onChange();
      onOpenGoals();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="list">
      <article className="card">
        <h2>Recurring Routines</h2>
        <div className="muted small">
          Routines run automatically on schedule while you're away — checking context first and only pinging people when something is genuinely unknown.
        </div>
        <div className="chips" style={{ marginTop: 10 }}>
          {ROUTINE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.title}
              className="chip"
              disabled={busy}
              onClick={() => create(tpl.title, tpl.instruction, tpl.cadence)}
            >
              + {tpl.title} ({tpl.cadence})
            </button>
          ))}
        </div>
        <div className="routine-form">
          <input
            placeholder="Routine name (e.g. Friday Release Readiness)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            placeholder="Goal instruction to enforce"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
          />
          <select value={cadence} onChange={(e) => setCadence(e.target.value as RoutineCadence)}>
            <option value="hourly">Hourly</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
          <button
            className="primary"
            disabled={busy || !title.trim() || instruction.trim().length < 8}
            onClick={() => create(title, instruction, cadence)}
          >
            Add routine
          </button>
        </div>
      </article>

      {!data.routines.length ? (
        <div className="empty">No routines yet. Click one of the starter templates above to put recurring hygiene on autopilot.</div>
      ) : (
        data.routines.map((r) => (
          <article key={r.id} className="card approval">
            <div>
              <div>
                <strong>{r.title}</strong>{' '}
                <span className={`chip-static ${r.enabled ? 'green' : 'grey'}`}>
                  {r.enabled ? r.cadence : 'paused'}
                </span>
              </div>
              <div className="muted small">“{r.instruction}”</div>
              {r.lastRunAt && <div className="muted small">Last ran {timeAgo(r.lastRunAt)}</div>}
            </div>
            <div className="actions">
              <button className="primary" disabled={busy} onClick={() => runNow(r.id)}>
                Run now
              </button>
              <button
                disabled={busy}
                onClick={async () => {
                  await api.toggleRoutine(r.id, !r.enabled);
                  onChange();
                }}
              >
                {r.enabled ? 'Pause' : 'Enable'}
              </button>
              <button
                disabled={busy}
                onClick={async () => {
                  await api.deleteRoutine(r.id);
                  onChange();
                }}
              >
                Delete
              </button>
            </div>
          </article>
        ))
      )}
    </section>
  );
}

function Decisions({ data }: { data: Overview }) {
  const ledgerUrl = data.settings.confluenceLedgerUrl ?? data.decisions.find((d) => d.confluenceLedgerUrl)?.confluenceLedgerUrl;

  return (
    <section className="list">
      {ledgerUrl && (
        <div className="banner info">
          <div>
            <strong>Synced to Confluence Decision Ledger</strong>
            <div className="small">Every settled answer is automatically written to Confluence so teammates, Rovo Search, and future goals find it first.</div>
          </div>
          <button className="primary" onClick={() => router.open(ledgerUrl)}>
            Open in Confluence ↗
          </button>
        </div>
      )}

      {!data.decisions.length ? (
        <div className="empty">Every answer Proxy settles lands here (and in Confluence), so nobody has to ask twice.</div>
      ) : (
        <table className="questions">
          <thead>
            <tr>
              <th>Item</th>
              <th>Question</th>
              <th>Settled answer</th>
              <th>How</th>
              <th>When</th>
            </tr>
          </thead>
          <tbody>
            {data.decisions.map((d) => (
              <tr key={d.id}>
                <td>
                  <IssueLink issueKey={d.issueKey} />
                </td>
                <td>{d.topic}</td>
                <td>
                  <strong>{d.answer}</strong>
                  {d.source.quote && <div className="quote">“{d.source.quote}”</div>}
                  {d.source.url && (
                    <div>
                      <button className="link small" onClick={() => router.open(d.source.url!)}>
                        {d.source.label ?? 'source'} ↗
                      </button>
                    </div>
                  )}
                </td>
                <td>
                  {d.decidedBy === 'context' ? (
                    <span className="chip-static green">from context</span>
                  ) : (
                    <span className="chip-static blue">by a person</span>
                  )}
                </td>
                <td className="muted small">{timeAgo(d.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function SettingsForm({ data, onSaved }: { data: Overview; onSaved: () => void }) {
  const [draft, setDraft] = useState<Settings>(data.settings);
  const [apiKey, setApiKey] = useState('');
  const [saved, setSaved] = useState(false);

  const save = async () => {
    await api.saveSettings(draft);
    if (apiKey.trim()) {
      await api.saveApiKey(apiKey);
      setApiKey('');
    }
    setSaved(true);
    onSaved();
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <section className="card settings">
      <label>
        Follow-up speed
        <select value={draft.speed} onChange={(e) => setDraft({ ...draft, speed: e.target.value as Settings['speed'] })}>
          <option value="demo">Demo mode: follow up in minutes (+ simulate teammate replies)</option>
          <option value="real">Production mode: follow up after 24 hours</option>
        </select>
      </label>
      <label>
        Minutes before a nudge (in Demo mode)
        <input
          type="number"
          min={5}
          value={draft.nudgeAfterMinutes}
          onChange={(e) => setDraft({ ...draft, nudgeAfterMinutes: Number(e.target.value) })}
        />
      </label>
      <label>
        Nudges before escalating to the goal owner
        <input
          type="number"
          min={0}
          max={5}
          value={draft.escalateAfterNudges}
          onChange={(e) => setDraft({ ...draft, escalateAfterNudges: Number(e.target.value) })}
        />
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={draft.autoApplyWhenEmpty}
          onChange={(e) => setDraft({ ...draft, autoApplyWhenEmpty: e.target.checked })}
        />
        Apply answers automatically when a field is empty (overwriting an existing non-empty field always asks in Approvals Inbox)
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={draft.syncConfluenceLedger}
          onChange={(e) => setDraft({ ...draft, syncConfluenceLedger: e.target.checked })}
        />
        Sync settled decisions to a living "Proxy Decision Ledger" page in Confluence
      </label>
      {draft.syncConfluenceLedger && data.confluenceSpaces.length > 0 && (
        <label>
          Confluence space for Decision Ledger
          <select
            value={draft.confluenceSpaceId ?? data.confluenceSpaces[0]?.id ?? ''}
            onChange={(e) => setDraft({ ...draft, confluenceSpaceId: e.target.value })}
          >
            {data.confluenceSpaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.key})
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Google Gemini model
        <select
          value={draft.model || 'gemini-4-neon'}
          onChange={(e) => setDraft({ ...draft, model: e.target.value })}
        >
          <option value="gemini-4-neon">Gemini 4 Neon (Recommended — fast frontier reasoning)</option>
          <option value="gemini-4-carbon">Gemini 4 Carbon (Deepest reasoning)</option>
          <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (High-speed everyday agentic)</option>
          <option value="gemini-3.8-flash">Gemini 3.8 Flash (Stable Flash)</option>
        </select>
      </label>
      <label>
        Google Gemini API Key ({data.apiKeyStatus.configured ? `configured via ${data.apiKeyStatus.source} · active model: ${data.apiKeyStatus.model}` : 'not configured'})
        <input
          type="password"
          placeholder={data.apiKeyStatus.configured ? 'Enter a new AIza... key to replace stored key…' : 'AIza...'}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
        />
      </label>
      <button className="primary" onClick={save}>
        {saved ? 'Saved!' : 'Save settings'}
      </button>
    </section>
  );
}
