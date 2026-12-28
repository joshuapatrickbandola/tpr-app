// Loaded only when someone opens a PDF. The "legacy" build works on older phones.
import { getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

export function openDocument(data: ArrayBuffer): PDFDocumentLoadingTask {
  return getDocument({
    data: new Uint8Array(data),
    useWasm: false, // the security rules in _headers don't allow it
    wasmUrl: `${location.origin}/pdf/`, // the plain versions of the decoders for scanned pages (see offlineApp.ts)
  });
}
