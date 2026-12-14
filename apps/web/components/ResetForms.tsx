'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { post } from '@/lib/client';

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { ok, data } = await post('/api/auth/reset/request', { email: new FormData(e.currentTarget).get('email') });
    setBusy(false);
    if (!ok) return setError(data.error || 'Something went wrong.');
    setSent(true);
  }

  if (sent) {
    return (
      <div className="card auth">
        <h1>Check your email</h1>
        <p>If an account uses that address, a reset link is on its way. It works for one hour.</p>
        <Link href="/login">Back to sign in</Link>
      </div>
    );
  }
  return (
    <form className="card auth" onSubmit={submit}>
      <h1>Reset your password</h1>
      <p className="muted">Enter the email address on your account and we’ll send you a link.</p>
      <label>
        Email
        <input name="email" type="email" autoComplete="email" required />
      </label>
      {error && <p className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
    </form>
  );
}

export function ResetForm() {
  const token = useSearchParams().get('token') || '';
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('password') !== f.get('confirm')) return setError('The two passwords don’t match.');
    setBusy(true);
    setError('');
    const { ok, data } = await post('/api/auth/reset/confirm', { token, password: f.get('password') });
    setBusy(false);
    if (!ok) return setError(data.error || 'Something went wrong.');
    setDone(true);
  }

  if (!token) return <p className="card auth error">This reset link is incomplete. Copy the whole link from the email.</p>;
  if (done) {
    return (
      <div className="card auth">
        <h1>Password changed</h1>
        <p>You’ve been signed out everywhere. Sign in with your new password.</p>
        <Link className="button" href="/login">
          Sign in
        </Link>
      </div>
    );
  }
  return (
    <form className="card auth" onSubmit={submit}>
      <h1>Choose a new password</h1>
      <label>
        New password
        <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required />
      </label>
      <label>
        Type it again
        <input name="confirm" type="password" autoComplete="new-password" required />
      </label>
      {error && <p className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
    </form>
  );
}
