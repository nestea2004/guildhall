'use client';

import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { useState } from 'react';
import { post } from '@/lib/client';
import { timeAgo } from '@/lib/format';

type Session = { ref: number; created_at: string; last_seen_at: string; ip: string | null; user_agent: string | null; current: boolean };
type Event = { kind: string; ip: string | null; user_agent: string | null; created_at: string };

const EVENT_LABELS: Record<string, string> = {
  account_created: 'Account created',
  login: 'Signed in',
  login_failed: 'Failed sign-in attempt',
  logout: 'Signed out',
  password_changed: 'Password changed',
  password_reset_requested: 'Password reset email requested',
  password_reset: 'Password reset',
  '2fa_enabled': 'Two-factor sign-in turned on',
  '2fa_disabled': 'Two-factor sign-in turned off',
  recovery_codes_regenerated: 'New recovery codes made',
  recovery_code_used: 'Signed in with a recovery code',
  session_revoked: 'A device was signed out',
  other_sessions_revoked: 'All other devices signed out',
  bnet_linked: 'Battle.net linked',
  bnet_unlinked: 'Battle.net unlinked',
};
const WARN = new Set(['login_failed', '2fa_disabled', 'recovery_code_used', 'password_reset']);

function device(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

function Codes({ codes }: { codes: string[] }) {
  return (
    <div className="recovery">
      <p>
        <strong>Save these recovery codes somewhere safe</strong> (a password manager is ideal). Each one signs you in once if you lose your
        phone. They won’t be shown again.
      </p>
      <ul className="codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ul>
      <div className="row">
        <button type="button" className="secondary" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>
          Copy codes
        </button>
        <a
          className="button secondary"
          download="guildhall-recovery-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(codes.join('\n') + '\n')}`}
        >
          Download
        </a>
      </div>
    </div>
  );
}

export default function SecuritySettings({
  totpEnabled,
  recoveryLeft,
  recoveryLow,
  sessions,
  events,
}: {
  totpEnabled: boolean;
  recoveryLeft: number;
  recoveryLow: boolean;
  sessions: Session[];
  events: Event[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  // ----- password -----
  const [pwMsg, setPwMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function changePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (f.get('next') !== f.get('confirm')) return setPwMsg({ ok: false, text: 'The new passwords don’t match.' });
    setBusy(true);
    const { ok, data } = await post('/api/account/password', { current: f.get('current'), next: f.get('next') });
    setBusy(false);
    setPwMsg(ok ? { ok: true, text: 'Password changed. Your other devices were signed out.' } : { ok: false, text: data.error });
    if (ok) {
      form.reset();
      router.refresh();
    }
  }

  // ----- two-factor -----
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [tfMsg, setTfMsg] = useState('');
  const [manage, setManage] = useState<'disable' | 'codes' | null>(null);

  async function startSetup() {
    setBusy(true);
    setTfMsg('');
    const { ok, data } = await post('/api/account/2fa/setup');
    setBusy(false);
    if (!ok) return setTfMsg(data.error);
    const qr = await QRCode.toDataURL(data.uri, { margin: 1, width: 200 });
    setSetup({ secret: data.secret, qr });
  }

  async function enable(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const { ok, data } = await post('/api/account/2fa/enable', { code: new FormData(e.currentTarget).get('code') });
    setBusy(false);
    if (!ok) return setTfMsg(data.error);
    setSetup(null);
    setCodes(data.recoveryCodes);
    setTfMsg('Two-factor sign-in is on.');
    router.refresh();
  }

  async function confirmAction(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    const path = manage === 'disable' ? '/api/account/2fa/disable' : '/api/account/2fa/recovery-codes';
    const { ok, data } = await post(path, { password: f.get('password'), code: f.get('code') });
    setBusy(false);
    if (!ok) return setTfMsg(data.error);
    setManage(null);
    if (data.recoveryCodes) setCodes(data.recoveryCodes);
    setTfMsg(manage === 'disable' ? 'Two-factor sign-in is off.' : 'New recovery codes made. The old ones no longer work.');
    router.refresh();
  }

  // ----- sessions -----
  async function revoke(path: string) {
    setBusy(true);
    await post(path);
    setBusy(false);
    router.refresh();
  }

  return (
    <>
      <section className="card">
        <h2>Two-factor sign-in</h2>
        {recoveryLow && totpEnabled && (
          <p className="error">You’re running low on recovery codes. Make new ones below so you don’t get locked out.</p>
        )}
        {tfMsg && <p className="notice">{tfMsg}</p>}
        {codes && <Codes codes={codes} />}

        {!totpEnabled && !setup && (
          <>
            <p>Protect your account with a code from an authenticator app (Google Authenticator, Authy, 1Password, Bitwarden, Aegis…) as well as your password.</p>
            <button disabled={busy} onClick={startSetup}>
              Turn on two-factor sign-in
            </button>
          </>
        )}

        {setup && (
          <form onSubmit={enable}>
            <ol className="steps">
              <li>
                Scan this with your authenticator app:
                <div>
                  <img className="qr" src={setup.qr} alt="QR code for your authenticator app" width={200} height={200} />
                </div>
                <span className="muted small">
                  Can’t scan it? Enter this key instead: <code className="secret">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
                </span>
              </li>
              <li>
                <label>
                  Enter the 6-digit code it shows
                  <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required />
                </label>
              </li>
            </ol>
            <div className="row">
              <button disabled={busy}>Turn on</button>
              <button type="button" className="secondary" onClick={() => setSetup(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {totpEnabled && !manage && (
          <>
            <p>
              <span className="pill">On</span> You’ll be asked for a code from your app when you sign in. {recoveryLeft} recovery{' '}
              {recoveryLeft === 1 ? 'code' : 'codes'} left.
            </p>
            <div className="row">
              <button className="secondary" disabled={busy} onClick={() => setManage('codes')}>
                Make new recovery codes
              </button>
              <button className="secondary" disabled={busy} onClick={() => setManage('disable')}>
                Turn off
              </button>
            </div>
          </>
        )}

        {manage && (
          <form onSubmit={confirmAction}>
            <p>{manage === 'disable' ? 'To turn off two-factor sign-in, confirm it’s you.' : 'To make new recovery codes, confirm it’s you.'}</p>
            <label>
              Password
              <input name="password" type="password" autoComplete="current-password" required />
            </label>
            <label>
              Code from your app (or a recovery code)
              <input name="code" autoComplete="one-time-code" required />
            </label>
            <div className="row">
              <button disabled={busy}>{manage === 'disable' ? 'Turn off two-factor sign-in' : 'Make new codes'}</button>
              <button type="button" className="secondary" onClick={() => setManage(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Password</h2>
        <form onSubmit={changePassword} className="narrow">
          <label>
            Current password
            <input name="current" type="password" autoComplete="current-password" required />
          </label>
          <label>
            New password
            <input name="next" type="password" autoComplete="new-password" minLength={10} maxLength={200} required />
          </label>
          <label>
            New password again
            <input name="confirm" type="password" autoComplete="new-password" required />
          </label>
          {pwMsg && <p className={pwMsg.ok ? 'notice' : 'error'}>{pwMsg.text}</p>}
          <button disabled={busy}>Change password</button>
        </form>
      </section>

      <section className="card">
        <div className="row space">
          <h2>Signed-in devices</h2>
          {sessions.length > 1 && (
            <button className="secondary" disabled={busy} onClick={() => revoke('/api/account/sessions/revoke-others')}>
              Sign out all other devices
            </button>
          )}
        </div>
        <ul className="plain-list">
          {sessions.map((s) => (
            <li key={s.ref} className="row space">
              <div>
                <strong>{device(s.user_agent)}</strong> {s.current && <span className="pill">This device</span>}
                <div className="muted small">
                  {s.ip ?? 'unknown address'} · signed in {timeAgo(s.created_at)} · last active {timeAgo(s.last_seen_at)}
                </div>
              </div>
              {!s.current && (
                <button className="link-button" disabled={busy} onClick={() => revoke(`/api/account/sessions/${s.ref}/revoke`)}>
                  Sign out
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h2>Recent account activity</h2>
        <ul className="plain-list">
          {events.length === 0 && <li className="muted">Nothing yet.</li>}
          {events.map((ev, i) => (
            <li key={i}>
              <span className={WARN.has(ev.kind) ? 'error' : undefined}>{EVENT_LABELS[ev.kind] ?? ev.kind}</span>
              <div className="muted small">
                {timeAgo(ev.created_at)} · {device(ev.user_agent)} · {ev.ip ?? 'unknown address'}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
