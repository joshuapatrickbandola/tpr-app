import { FILE_KINDS, LARGEST_PDF, looksLikePdf, type FileKind, type ModuleFiles } from '@tpr/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { messageOf, upload } from './api';
import { savedPdfs } from './pdfs';
import type { PdfLinkState } from './PdfScreen';

const NAMES: Record<FileKind, string> = { tutor_copy: "Tutor's copy", student_copy: "Student's copy", play_activity: 'Play-based activity' };

interface Props {
  versionId: number;
  module: { id: number; title: string; files: ModuleFiles };
  /** For tutors, whose PDFs are kept on the device. */
  account?: string;
  /** Called after an upload. Leave out for people who can only read. */
  onChange?: () => void;
}

/** A module's PDFs, with an upload button for DLR and ERDA. */
export function Files({ versionId, module, account, onChange }: Props) {
  const { files } = module;
  const saved = useLiveQuery(() => (account ? savedPdfs({ account, versionId }) : undefined), [account, versionId]);
  const [busy, setBusy] = useState<FileKind>();
  const [problem, setProblem] = useState('');

  async function add(kind: FileKind, file: File) {
    setProblem('');
    if (file.size > LARGEST_PDF) return setProblem('This file is over 20 MB. Make it smaller, then try again.');
    setBusy(kind);
    try {
      if (!looksLikePdf(new Uint8Array(await file.slice(0, 1024).arrayBuffer()))) setProblem('Choose a PDF file.');
      else {
        await upload(`/v/${versionId}/modules/${module.id}/files?kind=${kind}`, file);
        onChange?.();
      }
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy(undefined);
  }

  return (
    <>
      <ul className="list">
        {FILE_KINDS.map((kind) => {
          const file = files.find((f) => f.kind === kind);
          return (
            <li key={kind} className="report-row">
              <span className="grow">
                {NAMES[kind]}
                <span className="row-sub">
                  {busy === kind
                    ? 'Uploading. Keep this page open.'
                    : !file
                      ? 'No PDF yet'
                      : saved?.has(file.id)
                        ? 'Saved on this device, opens offline'
                        : `PDF, added ${dayOf(file.uploadedAt)}`}
                </span>
              </span>
              {file && (
                <Link
                  className="plain"
                  to={`/v/${versionId}/modules/${module.id}/files/${file.id}`}
                  state={{ title: NAMES[kind], module: module.title } satisfies PdfLinkState}
                  aria-label={`Open ${NAMES[kind]}`}
                >
                  Open
                </Link>
              )}
              {onChange && <Choose name={NAMES[kind]} replaces={file !== undefined} disabled={busy !== undefined} onChoose={(chosen) => void add(kind, chosen)} />}
            </li>
          );
        })}
      </ul>
      <p role="alert" className="error" hidden={!problem}>
        {problem}
      </p>
    </>
  );
}

function Choose({ name, replaces, disabled, onChoose }: { name: string; replaces: boolean; disabled: boolean; onChoose: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const word = replaces ? 'Replace' : 'Upload';
  return (
    <>
      <button type="button" className="plain" disabled={disabled} aria-label={`${word} ${name}`} onClick={() => input.current?.click()}>
        {word}
      </button>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // so the same file can be chosen again
          if (file) onChoose(file);
        }}
      />
    </>
  );
}

function dayOf(time: string): string {
  return new Date(time).toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric' });
}
