import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useLocation, useParams } from 'react-router';
import { ApiError, connection, messageOf } from './api';
import { filePath, openPdf } from './pdfs';
import { Loading, Screen } from './Screen';

/** Sent by the link, so the title shows at once. */
export interface PdfLinkState {
  title: string;
  module: string;
}

const SHARPEST = 2000; // pixels across. More uses too much memory on phones.

/** V1 */
export function PdfScreen({ account, versionId }: { account: string; versionId: number }) {
  const { moduleId, fileId } = useParams();
  const link = useLocation().state as Partial<PdfLinkState> | null;
  const [attempt, setAttempt] = useState(0);
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const offline = useSyncExternalStore(connection.subscribe, connection.isOffline);

  useEffect(() => {
    let current = true;
    let close = () => {};
    setDoc(undefined);
    setError(undefined);
    void (async () => {
      try {
        const [data, { openDocument }] = await Promise.all([openPdf({ account, versionId }, Number(fileId)), import('./pdfjs')]);
        if (!current) return;
        const task = openDocument(data);
        close = () => void task.destroy();
        const opened = await task.promise;
        if (current) setDoc(opened);
      } catch (problem) {
        if (current) setError(problem instanceof ApiError ? messageOf(problem) : "This PDF couldn't be shown here. Try opening it in a new tab.");
      }
    })();
    return () => {
      current = false;
      close();
    };
  }, [account, versionId, fileId, attempt]);

  return (
    <Screen title={link?.title ?? 'PDF'} sub={link?.module} back={`/v/${versionId}/modules/${moduleId}`}>
      {!offline && (
        <a className="plain" href={`/api${filePath(versionId, fileId!)}`} target="_blank" rel="noreferrer">
          Open in a new tab to print
        </a>
      )}
      {doc ? <Pages doc={doc} /> : <Loading error={error} onRetry={() => setAttempt((n) => n + 1)} />}
    </Screen>
  );
}

function Pages({ doc }: { doc: PDFDocumentProxy }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width))); // also when the phone turns
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className="pdf">
      {width > 0 && Array.from({ length: doc.numPages }, (_, i) => <Page key={i} doc={doc} number={i + 1} width={width} />)}
    </div>
  );
}

/** Draws a page only while it is near the screen, so a long PDF doesn't fill the phone's memory. */
function Page({ doc, number, width }: { doc: PDFDocumentProxy; number: number; width: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(Math.SQRT2); // A4 until the page loads
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { rootMargin: '1000px 0px' });
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = canvas.current!;
    if (!near) return undefined;
    let current = true;
    let stop = () => {};
    void (async () => {
      try {
        const page = await doc.getPage(number);
        if (!current) return;
        const natural = page.getViewport({ scale: 1 });
        // Sharper than the screen, so it stays readable when they zoom in.
        const pixels = Math.min(width * window.devicePixelRatio * 1.5, SHARPEST);
        const viewport = page.getViewport({ scale: pixels / natural.width });
        target.width = Math.floor(viewport.width);
        target.height = Math.floor(viewport.height);
        setRatio(natural.height / natural.width);
        const task = page.render({ canvas: target, viewport });
        stop = () => task.cancel();
        await task.promise;
      } catch {
        if (current) setFailed(true);
      }
    })();
    return () => {
      current = false;
      stop();
      target.width = 0; // frees its memory
      target.height = 0;
    };
  }, [doc, number, width, near]);

  return (
    <figure>
      <canvas ref={canvas} role="img" aria-label={`Page ${number} of ${doc.numPages}`} style={{ height: width * ratio }} />
      <figcaption>
        {failed ? `Page ${number} couldn't be shown.` : `Page ${number} of ${doc.numPages}`}
      </figcaption>
    </figure>
  );
}
