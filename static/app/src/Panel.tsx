import { useCallback, useEffect, useState } from 'react';
import { router } from '@forge/bridge';
import { api, type Question } from './api';
import { StatusChip } from './ui';

export function Panel() {
  const [questions, setQuestions] = useState<Question[]>();
  const [accountId, setAccountId] = useState<string>();

  const refresh = useCallback(async () => {
    const result = await api.issueQuestions();
    setQuestions(result.questions);
    setAccountId(result.accountId);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (!questions) return <div className="panel muted">Loading…</div>;
  if (!questions.length) return <div className="panel muted">Proxy has no open or settled questions on this item yet.</div>;

  return (
    <div className="panel">
      {questions.map((q) => (
        <PanelQuestion key={q.id} question={q} isForMe={q.askedAccountId === accountId} onChanged={refresh} />
      ))}
    </div>
  );
}

function PanelQuestion({
  question: q,
  isForMe,
  onChanged,
}: {
  question: Question;
  isForMe: boolean;
  onChanged: () => void;
}) {
  const [text, setText] = useState('');
  const [sent, setSent] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);
  const waiting = q.status === 'asked' || q.status === 'escalated';

  const send = async (answer: string) => {
    setSent(true);
    await api.answer(q.id, answer);
    setTimeout(onChanged, 3000);
  };

  const undo = async () => {
    setUndoBusy(true);
    try {
      await api.undoChange(q.id);
      onChanged();
    } finally {
      setUndoBusy(false);
    }
  };

  return (
    <div className="panel-q">
      <div className="panel-q-head">
        <StatusChip status={q.status} resolvedBy={q.answer?.resolvedBy} />
        {waiting && q.askedName && (
          <span className="muted small">
            asked <strong>{isForMe ? 'you' : q.askedName}</strong>
          </span>
        )}
      </div>
      <div className="panel-q-text">{q.askedText ?? q.prompt}</div>
      {q.knownContext && <div className="muted small" style={{ marginBottom: 6 }}>Checked first: {q.knownContext}</div>}

      {q.answer && (
        <div className="panel-answer">
          <strong>{q.answer.display}</strong>
          {q.answer.resolvedBy === 'context' && (
            <span className="muted small"> · found in context, no one was pinged</span>
          )}
          {q.answer.source.quote && <div className="quote">“{q.answer.source.quote}”</div>}
          <div className="row-links">
            {q.answer.source.url && (
              <button className="link small" onClick={() => router.open(q.answer!.source.url!)}>
                {q.answer.source.label ?? 'source'} ↗
              </button>
            )}
            {q.appliedChange && !q.appliedChange.undoneAt && (
              <button className="link small danger-link" disabled={undoBusy} onClick={undo}>
                Undo
              </button>
            )}
          </div>
        </div>
      )}

      {waiting && !sent && (
        <div className="panel-reply">
          {(q.options ?? []).map((option) => (
            <button key={option} className="chip" onClick={() => send(option)}>
              {option}
            </button>
          ))}
          <div className="panel-free">
            <input
              value={text}
              placeholder="Or answer in your own words…"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && text.trim()) void send(text);
              }}
            />
            <button className="primary" disabled={!text.trim()} onClick={() => send(text)}>
              Send
            </button>
          </div>
        </div>
      )}
      {sent && <div className="muted small">Got it — Proxy is recording your answer and updating the Decision Ledger…</div>}
    </div>
  );
}
