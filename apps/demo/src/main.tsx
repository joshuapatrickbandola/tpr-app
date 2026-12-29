import '@fontsource/aileron/300.css';
import '@fontsource/aileron/400.css';
import '@fontsource/aileron/600.css';
import '../../web/src/style.css';
import './demo.css';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from '../../web/src/App';
import { startBackend, startOver, switchRole } from './backend';

function DemoBar() {
  return (
    <aside className="demo-bar">
      <span>Demo with made-up people</span>
      <button type="button" onClick={switchRole}>
        Switch role
      </button>
      <button type="button" onClick={startOver}>
        Start over
      </button>
    </aside>
  );
}

function start(): Promise<void> {
  // Two tabs can't share the database, so the first one keeps it until it closes.
  return new Promise((resolve, reject) => {
    void navigator.locks.request('tpr-demo', { ifAvailable: true }, async (lock) => {
      if (!lock) return reject(new Error('The demo is already open in another tab. Close that one, then reload this page.'));
      await startBackend().then(resolve, () => reject(new Error("The demo couldn't start here. Try a current version of Chrome, Edge, Firefox or Safari, and not a private window.")));
      return new Promise(() => undefined);
    });
  });
}

start().then(
  () =>
    createRoot(document.getElementById('root')!).render(
      <BrowserRouter>
        <DemoBar />
        <App />
      </BrowserRouter>,
    ),
  (problem: Error) => {
    document.getElementById('starting')!.textContent = problem.message;
  },
);
