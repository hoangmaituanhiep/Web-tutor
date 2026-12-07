import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initPwaServiceWorker } from './utils/deviceNotifications';

window.addEventListener(
  'unhandledrejection',
  (event) => {
    const msg =
      event.reason instanceof Error
        ? event.reason.message
        : String(event.reason ?? '');
    if (msg.includes('WebSocket closed without opened')) {
      event.preventDefault();
    }
  },
  true
);

initPwaServiceWorker();

createRoot(document.getElementById('root')!).render(<App />);
