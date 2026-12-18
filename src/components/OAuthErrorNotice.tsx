import React, { useState } from 'react';
import { AlertCircle, Check, Copy, ShieldAlert } from 'lucide-react';
import {
  OAUTH_AUDIENCE_CONSOLE_URL,
  ParsedGoogleAuthError,
} from '../services/firebase';

interface OAuthErrorNoticeProps {
  error: ParsedGoogleAuthError | null;
}

export const OAuthErrorNotice: React.FC<OAuthErrorNoticeProps> = ({ error }) => {
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [copiedConsoleUrl, setCopiedConsoleUrl] = useState(false);

  if (!error) return null;

  const copyText = async (
    value: string,
    onDone: React.Dispatch<React.SetStateAction<boolean>>
  ) => {
    try {
      await navigator.clipboard.writeText(value);
      onDone(true);
      setTimeout(() => onDone(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-900 space-y-3">
      <div className="flex items-start gap-2.5">
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
        <span className="text-xs sm:text-sm font-medium leading-relaxed">
          {error.message}
        </span>
      </div>

      {error.unauthorizedDomain && (
        <div className="pl-6 space-y-2 text-xs text-red-800">
          <p>
            Add this domain in{' '}
            <strong>
              Firebase Console → Authentication → Settings → Authorized domains
            </strong>
            :
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-lg bg-white border border-red-200 px-2.5 py-1.5 font-mono text-[11px] text-slate-900 truncate">
              {error.unauthorizedDomain}
            </code>
            <button
              type="button"
              onClick={() => copyText(error.unauthorizedDomain!, setCopiedDomain)}
              className="inline-flex items-center gap-1 shrink-0 rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700"
            >
              {copiedDomain ? (
                <>
                  <Check className="h-3 w-3" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  Copy
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {error.isOAuthTestingBlocked && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 space-y-2">
          <div className="flex items-center gap-1.5 font-bold text-amber-900">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-700" />
            <span>How to fix Error 403: access_denied immediately</span>
          </div>
          <ol className="list-decimal pl-4 space-y-1 text-[11px] leading-relaxed">
            <li>
              Sign in with the project owner account or an already-approved staff Google account, <strong>or</strong>
            </li>
            <li>
              Have the admin open{' '}
              <strong>Google Cloud Console → Google Auth Platform → Audience → Test users</strong>{' '}
              and add this staff Gmail address (works immediately without waiting for Google verification).
            </li>
          </ol>
          <div className="flex items-center gap-2 pt-0.5">
            <code className="flex-1 rounded bg-white border border-amber-200 px-2 py-1 font-mono text-[10px] text-slate-800 truncate">
              {OAUTH_AUDIENCE_CONSOLE_URL}
            </code>
            <button
              type="button"
              onClick={() => copyText(OAUTH_AUDIENCE_CONSOLE_URL, setCopiedConsoleUrl)}
              className="inline-flex items-center gap-1 shrink-0 rounded bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800"
            >
              {copiedConsoleUrl ? (
                <>
                  <Check className="h-3 w-3" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  Copy Link
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
