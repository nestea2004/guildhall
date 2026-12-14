'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CLASS_COLORS, timeAgo } from '@/lib/format';

type Char = {
  id: number;
  name: string;
  level: number | null;
  class_name: string | null;
  race_name: string | null;
  is_main: boolean;
  fetched_at: string | null;
};

const ERRORS: Record<string, string> = {
  not_configured: 'Battle.net isn’t set up on this server yet. Add BNET_CLIENT_ID and BNET_CLIENT_SECRET, or set BNET_MOCK=true to try it with sample data.',
  denied: 'Battle.net sign-in was cancelled.',
  expired: 'That sign-in took too long. Please try again.',
  link_failed: 'Battle.net didn’t accept the sign-in. Please try again.',
};

export default function SettingsPanel({
  battletag,
  characters,
  error,
  linked,
}: {
  battletag: string | null;
  characters: Char[];
  error?: string;
  linked?: boolean;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState(linked ? 'Battle.net linked. Your characters are below.' : '');
  const [busy, setBusy] = useState(false);

  async function post(path: string, okMsg: string) {
    setBusy(true);
    const res = await fetch(path, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? data.note || okMsg : data.error || 'Something went wrong.');
    router.refresh();
  }

  return (
    <section className="card">
      <h2>World of Warcraft: Forever</h2>
      {error && <p className="error">{ERRORS[error] || 'Something went wrong.'}</p>}
      {msg && <p className="notice">{msg}</p>}
      {!battletag ? (
        <>
          <p>Link your Battle.net account to show your Forever characters and their gear on your profile and next to your posts.</p>
          <a className="button" href="/api/bnet/connect">
            Link Battle.net
          </a>
        </>
      ) : (
        <>
          <p>
            Linked as <strong>{battletag}</strong>
          </p>
          <div className="row">
            <button disabled={busy} onClick={() => post('/api/bnet/sync', 'Characters refreshed.')}>
              Refresh characters
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => confirm('Unlink Battle.net and remove your characters from this site?') && post('/api/bnet/unlink', 'Battle.net unlinked.')}
            >
              Unlink
            </button>
          </div>
          <h3>Your characters</h3>
          {characters.length === 0 && <p className="muted">No Forever characters found yet. Log in to the game once, then refresh.</p>}
          <ul className="char-list">
            {characters.map((c) => (
              <li key={c.id}>
                <span style={{ color: (c.class_name && CLASS_COLORS[c.class_name]) || 'inherit', fontWeight: 600 }}>{c.name}</span>{' '}
                <span className="muted small">
                  Lv {c.level ?? '?'} {[c.race_name, c.class_name].filter(Boolean).join(' ')} · updated {timeAgo(c.fetched_at)}
                </span>
                {c.is_main ? (
                  <span className="pill">Main</span>
                ) : (
                  <button className="link-button" disabled={busy} onClick={() => post(`/api/characters/${c.id}/main`, `${c.name} is now your main.`)}>
                    Make main
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="muted small">Your main character shows next to your forum posts.</p>
        </>
      )}
    </section>
  );
}
