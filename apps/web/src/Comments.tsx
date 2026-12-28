import { COMMENT_ABOUT, commentListSchema, myCommentsSchema, type CommentAbout, type CommentList, type MyComments, type SendComment } from '@tpr/shared';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { messageOf, send } from './api';
import { commentsPath } from './cache';
import { Problems, useOutbox } from './Outbox';
import { Loading, Screen } from './Screen';
import { isComment, readCommentDraft, submitComment, writeCommentDraft, type CommentDraft } from './store';
import { sync, useSync } from './sync';
import { useLoad } from './useLoad';

const ABOUT: Record<CommentAbout, string> = { tutee: 'Tutee', tutor: 'Tutor', module: 'Module', session: 'Session', app: 'App' };

interface Props {
  account: string;
  versionId: number;
  tutorView: boolean;
}

function useMyComments({ account, versionId, tutorView }: Props) {
  const { saves } = useSync();
  return useLoad(commentsPath(versionId), myCommentsSchema, tutorView, { refresh: saves, offline: { account, versionId } });
}

function aboutText({ about, target }: { about: CommentAbout; target: string | null }): string {
  return about === 'app' ? 'About this app' : target ? `${ABOUT[about]}: ${target}` : 'A tutee';
}

/** T6 */
export function MyComments(props: Props) {
  const { account, versionId } = props;
  const { data, error, retry } = useMyComments(props);
  const outbox = useOutbox(account).filter(isComment).filter((e) => e.versionId === versionId);
  const waiting = outbox.filter((e) => e.status === 'waiting');
  const navigate = useNavigate();
  const wasSent = (useLocation().state as { sent?: boolean } | null)?.sent;
  return (
    <Screen title="My comments" sub="Sent to ERDA">
      {wasSent && (
        <p role="status" className="saved">
          {waiting.length > 0 ? 'Your comment is saved on this device and will send by itself.' : 'Comment sent.'}
        </p>
      )}
      <button type="button" onClick={() => void navigate('new')}>
        Write a comment
      </button>
      <Problems entries={outbox} />
      {!data && waiting.length === 0 ? (
        <Loading error={error} onRetry={retry} />
      ) : (
        <ul className="list">
          {waiting.map((e) => (
            <li key={e.mutationId} className="report-row">
              <span className="grow typed">
                {e.comment.body}
                <span className="row-sub">{aboutText({ about: e.comment.about, target: e.tuteeName })}</span>
              </span>
              <span className="status warn">Waiting</span>
            </li>
          ))}
          {data?.comments
            .filter((c) => !waiting.some((e) => e.mutationId === c.id))
            .map((c) => (
              <li key={c.id} className="report-row">
                <span className="grow typed">
                  {c.body}
                  <span className="row-sub">{aboutText(c)}</span>
                </span>
                <span className={`status ${c.resolved ? 'ok' : ''}`}>{c.resolved ? 'Resolved' : 'Open'}</span>
              </li>
            ))}
        </ul>
      )}
      {data?.comments.length === 0 && waiting.length === 0 && <p>No comments yet.</p>}
    </Screen>
  );
}

/** T7 */
export function NewComment(props: Props) {
  const { account, versionId } = props;
  const { data, error, retry } = useMyComments(props);
  const [start, setStart] = useState<CommentDraft>();
  useEffect(() => {
    const empty: CommentDraft = { about: 'tutee', targetId: '', body: '' };
    // Storage can be blocked. The form still works then, but can't keep anything.
    void readCommentDraft({ account, versionId }).then((draft) => setStart(draft ?? empty), () => setStart(empty));
  }, [account, versionId]);
  return (
    <Screen title="New comment" back={`/v/${versionId}/comments`}>
      {data && start ? <Form {...props} choices={data.choices} start={start} /> : <Loading error={error} onRetry={retry} />}
    </Screen>
  );
}

function Form({ account, versionId, choices, start }: Props & { choices: MyComments['choices']; start: CommentDraft }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState(start);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { about, body } = draft;
  const options: { id: string | number; name: string }[] = about === 'app' ? [] : choices[about];
  // A kept draft can be about someone who isn't on the list any more.
  const target = options.find((o) => String(o.id) === draft.targetId);

  useEffect(() => {
    if (touched) void writeCommentDraft({ account, versionId }, draft).catch(() => undefined);
  }, [draft, touched, account, versionId]);

  function change(changes: Partial<CommentDraft>) {
    setTouched(true);
    setError('');
    setDraft({ ...draft, ...changes });
  }

  async function submit() {
    if (about !== 'app' && !target) return setError(`Choose which ${about} it is about.`);
    if (!body.trim()) return setError('Write your comment first.');
    setBusy(true);
    const comment = { about, targetId: target?.id ?? null, body: body.trim(), submittedAt: new Date().toISOString() } as SendComment;
    try {
      await submitComment({ account, versionId }, target?.name ?? 'This app', comment);
    } catch {
      setError("This device couldn't save your comment. Free up some storage, then try again.");
      return setBusy(false);
    }
    void sync.syncNow(account);
    void navigate(`/v/${versionId}/comments`, { state: { sent: true } });
  }

  return (
    <>
      <fieldset>
        <legend>What is it about?</legend>
        <div className="chips">
          {COMMENT_ABOUT.map((a) => (
            <button key={a} type="button" className="chip" aria-pressed={about === a} onClick={() => change({ about: a, targetId: '' })}>
              {ABOUT[a]}
            </button>
          ))}
        </div>
      </fieldset>
      {about !== 'app' && (
        <label className="field">
          <span>Which one?</span>
          <select value={target ? String(target.id) : ''} onChange={(e) => change({ targetId: e.target.value })}>
            <option value="">{options.length > 0 ? 'Choose' : 'None yet'}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        <span>Comment</span>
        <textarea value={body} maxLength={4000} onChange={(e) => change({ body: e.target.value })} />
      </label>
      <p role="alert" className="error">
        {error}
      </p>
      <button type="button" disabled={busy} onClick={() => void submit()}>
        Send comment
      </button>
      <p className="mute">Only ERDA can read this, with your name.</p>
    </>
  );
}

/** S9 */
export function Comments({ versionId, canResolve }: { versionId: number; canResolve: boolean }) {
  const [changes, setChanges] = useState(0);
  const { data, error, retry } = useLoad(`/v/${versionId}/comments`, commentListSchema, false, { refresh: changes });
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');

  async function resolve(id: string, resolved: boolean) {
    setBusy(id);
    setProblem('');
    try {
      await send(`/v/${versionId}/comments/${id}`, { resolved }, 'PATCH');
      setChanges((n) => n + 1);
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy('');
  }

  const section = (title: string, comments: CommentList, empty: string) => (
    <section>
      <h2>{title}</h2>
      {comments.length === 0 && <p className="mute">{empty}</p>}
      <ul className="list">
        {comments.map((c) => (
          <li key={c.id} className="report-row">
            <span className="grow typed">
              {c.body}
              <span className="row-sub">
                {aboutText(c)}, from {c.authorName}, {dayOf(c.sentAt)}
              </span>
            </span>
            {canResolve && (
              <button type="button" className="plain" disabled={busy === c.id} onClick={() => void resolve(c.id, !c.resolved)}>
                {c.resolved ? 'Reopen' : 'Resolve'}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <Screen title="Comments" sub="Only ERDA sees these" back={`/v/${versionId}/more`}>
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
      {!data ? (
        <Loading error={error} onRetry={retry} />
      ) : (
        <>
          {section('Open', data.filter((c) => !c.resolved), 'No open comments.')}
          {section('Resolved', data.filter((c) => c.resolved), 'None yet.')}
        </>
      )}
    </Screen>
  );
}

function dayOf(time: string): string {
  return new Date(time).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric' });
}
