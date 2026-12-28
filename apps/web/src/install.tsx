import { useState, useSyncExternalStore } from 'react';

/** Chrome and Edge send this when the app can be installed. It isn't in TypeScript's list yet. */
interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
}

let ready: InstallEvent | null = null;
const listeners = new Set<() => void>();
function setReady(event: InstallEvent | null) {
  ready = event;
  listeners.forEach((listener) => listener());
}
// Can come before any screen is up, so it is caught as soon as the app starts.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  setReady(event as InstallEvent);
});
window.addEventListener('appinstalled', () => setReady(null));

const isInstalled =
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
// An iPad calls itself a Mac, but Macs have no touch screen.
const isApplePhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);

const STEPS = (
  <ol>
    <li>Open this page in Safari.</li>
    <li>Tap the Share button.</li>
    <li>Tap Add to Home Screen, then Add.</li>
    <li>Open TPR from your Home Screen and sign in there.</li>
  </ol>
);

/** How to install, for the Account screen. */
export function InstallSection() {
  const event = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => ready,
  );
  if (isInstalled || (!isApplePhone && !event)) return null;
  return (
    <section>
      <h2>Install the app</h2>
      {isApplePhone ? (
        <>
          {STEPS}
          <p className="mute">Send any waiting reports first. The installed app keeps its own copy and can't see them.</p>
        </>
      ) : (
        <button type="button" className="alt" onClick={() => void event?.prompt().then(() => setReady(null))}>
          Install TPR
        </button>
      )}
    </section>
  );
}

const DISMISSED = 'tpr.installHint';

/** Safari can clear a website's data after a week without a visit, but not an installed app's. */
export function InstallHint() {
  const [hidden, setHidden] = useState(() => !isApplePhone || isInstalled || localStorage.getItem(DISMISSED) === 'yes');
  if (hidden) return null;
  return (
    <div className="callout">
      <b>Add TPR to your Home Screen</b>
      <span>Safari may delete unsent reports if you don't open this page for a week. The installed app keeps them.</span>
      {STEPS}
      <button
        type="button"
        className="plain"
        onClick={() => {
          localStorage.setItem(DISMISSED, 'yes');
          setHidden(true);
        }}
      >
        Got it
      </button>
    </div>
  );
}
