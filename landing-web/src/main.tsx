import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './brand.css';
import '../styles.css';
import { App } from './shell/App';

let lastWebErr = '';
function reportWebsiteError(message: string, stack?: string): void {
  const cleanMsg = (message || '').trim().slice(0, 500);
  if (!cleanMsg || cleanMsg === lastWebErr) return;
  lastWebErr = cleanMsg;
  try {
    void fetch('/api/system-logs/client', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        source: 'FRONTEND_WEBSITE',
        level: 'ERROR',
        path: window.location.pathname,
        message: cleanMsg,
        stack: (stack || '').slice(0, 2000),
      }),
    }).catch(() => {});
  } catch {
    // Non-fatal
  }
}

window.addEventListener('error', (ev) => {
  reportWebsiteError(ev.message || 'Unhandled website error', ev.error?.stack);
});
window.addEventListener('unhandledrejection', (ev) => {
  const reason = ev.reason;
  reportWebsiteError(reason instanceof Error ? reason.message : String(reason || 'Unhandled promise rejection'), reason instanceof Error ? reason.stack : undefined);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
