import { redirect } from 'next/navigation';
import SettingsPanel from '@/components/SettingsPanel';
import { apiGet, getMe } from '@/lib/api';

export const metadata = { title: 'Settings' };

type Props = { searchParams: Promise<{ error?: string; linked?: string }> };

export default async function SettingsPage({ searchParams }: Props) {
  const me = await getMe();
  if (!me) redirect('/login?next=/settings');
  const { error, linked } = await searchParams;
  const { data } = await apiGet<{ characters: any[] }>('/api/me/characters');
  return (
    <section>
      <h1>Settings</h1>
      <SettingsPanel battletag={me.bnet?.battletag ?? null} characters={data?.characters ?? []} error={error} linked={linked === '1'} />
    </section>
  );
}
