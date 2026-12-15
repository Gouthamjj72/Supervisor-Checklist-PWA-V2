import React from 'react';
import { AlertTriangle, ExternalLink, RotateCcw } from 'lucide-react';
import { FIRESTORE_QUOTA_UPGRADE_URL } from '../services/firebase';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.errorMessage;
      let isQuota = friendly.toLowerCase().includes('quota');
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed && parsed.error) {
          isQuota = String(parsed.error).toLowerCase().includes('quota');
          friendly = isQuota
            ? 'Daily Firestore free-tier quota has been reached. Quota resets daily at midnight Pacific Time, or you can upgrade the database plan.'
            : `Database sync error (${parsed.operationType || 'read/write'}): ${parsed.error}`;
        }
      } catch {
        // non-JSON message
      }

      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
            <div className="flex items-center gap-3 text-red-600">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h2 className="text-lg font-bold text-slate-900">
                {isQuota ? 'Database Daily Quota Reached' : 'Unable to Complete Action'}
              </h2>
            </div>
            <p className="text-sm text-slate-600 break-words">
              {friendly}
            </p>
            {isQuota && (
              <a
                href={FIRESTORE_QUOTA_UPGRADE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                <ExternalLink className="h-4 w-4" />
                Open Firebase Quota &amp; Upgrade Settings
              </a>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <RotateCcw className="h-4 w-4" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
