'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { post } from '@/lib/client';

export default function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const params = useSearchParams();
  const rawNext = params.get('next') || '/';
  // Only same-site paths, so a crafted link can't bounce people to another site after sign-in.
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [useRecovery, setUseRecovery] = useState(false);

  function done(recoveryLeft?: number) {
    if (recoveryLeft !== undefined && recoveryLeft <= 3) {
      router.push(`/settings?recovery_low=${recoveryLeft}`);
    } else {
      router.push(next);
    }
    router.refresh();
  }

  async function submitPassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const form = Object.fromEntries(new FormData(e.currentTarget));
    const { ok, data } = await post(`/api/auth/${mode}`, form);
    setBusy(false);
    if (!ok) return setError(data.error || 'Something went wrong.');
    if (data.mfa) return setStep('code');
    done();
  }

  async function submitCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const code = String(new FormData(e.currentTarget).get('code') || '');
    const { ok, data } = await post('/api/auth/login/2fa', { code });
    setBusy(false);
    if (!ok) {
      if (data.restart) setStep('password');
      return setError(data.error || 'That code didn’t work.');
    }
    done(data.recoveryCodesLeft);
  }

  if (step === 'code') {
    return (
      <form className="card auth" onSubmit={submitCode}>
        <h1>Two-factor sign-in</h1>
        <p className="muted">
          {useRecovery
            ? 'Enter one of the recovery codes you saved when you turned on two-factor sign-in. Each works once.'
            : 'Open your authenticator app and enter the 6-digit code for this site.'}
        </p>
        <label>
          {useRecovery ? 'Recovery code' : 'Code'}
          <input
            key={useRecovery ? 'r' : 'c'}
            name="code"
            autoComplete="one-time-code"
            inputMode={useRecovery ? 'text' : 'numeric'}
            pattern={useRecovery ? undefined : '[0-9 ]{6,7}'}
            placeholder={useRecovery ? 'XXXXX-XXXXX' : '123456'}
            autoFocus
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
        <p className="muted small">
          <button type="button" className="link-button" onClick={() => setUseRecovery(!useRecovery)}>
            {useRecovery ? 'Use a code from my app instead' : 'Lost your phone? Use a recovery code'}
          </button>
        </p>
      </form>
    );
  }

  return (
    <form className="card auth" onSubmit={submitPassword}>
      <h1>{mode === 'login' ? 'Sign in' : 'Create an account'}</h1>
      {mode === 'register' ? (
        <>
          <label>
            Username
            <input name="username" autoComplete="username" required minLength={3} maxLength={24} />
          </label>
          <label>
            Email
            <input name="email" type="email" autoComplete="email" required />
          </label>
        </>
      ) : (
        <label>
          Username or email
          <input name="login" autoComplete="username" required />
        </label>
      )}
      <label>
        Password
        <input
          name="password"
          type="password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          minLength={mode === 'register' ? 10 : 1}
          maxLength={200}
        />
        {mode === 'register' && (
          <span className="muted small">At least 10 characters. A few unrelated words make a strong, memorable password.</span>
        )}
      </label>
      {error && <p className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'One moment…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
      <p className="muted small">
        {mode === 'login' ? (
          <>
            <Link href="/forgot">Forgot your password?</Link> · New here?{' '}
            <Link href={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link>
          </>
        ) : (
          <>
            Already have an account? <Link href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link>
          </>
        )}
      </p>
    </form>
  );
}
