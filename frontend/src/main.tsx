import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { config } from 'zod';
import '@fontsource-variable/schibsted-grotesk/wght.css';
import { App } from './App';
import './index.css';
import { auth } from './lib/auth';

// Zod would otherwise try to generate code, which the security policy of the page forbids.
config({ jitless: true });

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element #root was not found in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <BrowserRouter>
      <App client={auth} />
    </BrowserRouter>
  </StrictMode>,
);
