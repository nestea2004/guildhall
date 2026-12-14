import { redirect } from 'next/navigation';
import SecuritySettings from '@/components/SecuritySettings';
import SettingsPanel from '@/components/SettingsPanel';
import { apiGet, getMe } from '@/lib/api';

export const metadata = { title: 'Settings' };

type Props = { searchParams: Promise<{ error?: string; linked?: string; recovery_low?: string }> };

export default async function SettingsPage({ searchParams }: Props) {
  const me = await getMe();
  if (!me) redirect('/login?next=/settings');
  const { error, linked, recovery_low } = await searchParams;
  const [chars, sessions, events] = await Promise.all([
    apiGet<{ characters: any[] }>('/api/me/characters'),
    apiGet<{ sessions: any[] }>('/api/account/sessions'),
    apiGet<{ events: any[] }>('/api/account/events'),
  ]);
  return (
    <section>
      <h1>Settings</h1>
      <p className="muted">Signed in as {me.username} ({me.email})</p>
      <SecuritySettings
        totpEnabled={me.totp_enabled}
        recoveryLeft={me.recovery_codes_left}
        recoveryLow={recovery_low !== undefined}
        sessions={sessions.data?.sessions ?? []}
        events={events.data?.events ?? []}
      />
      <SettingsPanel battletag={me.bnet?.battletag ?? null} characters={chars.data?.characters ?? []} error={error} linked={linked === '1'} />
    </section>
  );
}
