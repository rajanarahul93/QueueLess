import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './app.tsx';
import { ApiError } from './lib/api.ts';
import './styles.css';
import { ErrorState } from './ui/kit.tsx';

// By default a "busy" state reaches the screen one timer tick later, and a fast double click gets in before the button
// is disabled. A microtask runs before the browser can deliver the second click.
notifyManager.setScheduler(queueMicrotask);

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      // The API client already retries dropped connections. Repeating a refusal would not help.
      retry: (count, error) => !(error instanceof ApiError) && count < 2,
    },
  },
});

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="mx-auto max-w-lg px-4 py-20">
        <ErrorState
          error={new Error('This page stopped working. Reload to continue.')}
          retry={() => window.location.reload()}
        />
      </main>
    );
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={client}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
