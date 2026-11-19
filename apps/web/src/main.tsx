import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { validateWebEnv } from './config/envSchema';
import './index.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');
const root = createRoot(container);

const envResult = validateWebEnv(import.meta.env);

if (!envResult.ok) {
  // Stop here with a readable message instead of failing somewhere deep in the app.
  console.error('Invalid environment configuration:', envResult.problems);
  root.render(
    <div className="mx-auto flex min-h-svh max-w-lg flex-col justify-center gap-3 px-6">
      <h1 className="text-xl font-semibold">AdNest is not configured</h1>
      <p className="text-sm text-muted-foreground">
        Fix these in <code>apps/web/.env</code> and restart the dev server:
      </p>
      <ul className="list-disc space-y-1 pl-5 font-mono text-sm">
        {envResult.problems.map((problem) => (
          <li key={problem}>{problem}</li>
        ))}
      </ul>
    </div>,
  );
} else {
  // Loaded only after the environment is known to be valid, because these modules read it on import.
  void import('./App').then(({ App }) => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
}
