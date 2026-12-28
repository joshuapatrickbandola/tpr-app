import '@fontsource/aileron/300.css';
import '@fontsource/aileron/400.css';
import '@fontsource/aileron/600.css';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import './install';
import './style.css';

if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined); // the app still works online without it
  } else {
    // "npm run preview" uses the same address, and its saved copy would hide changes here.
    void navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => void r.unregister()));
  }
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
