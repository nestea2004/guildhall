import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArmoryCard, type ArmoryCharacter } from '@/components/Character';
import { apiGet } from '@/lib/api';

type Data = {
  user: { username: string; role: string; created_at: string; battletag: string | null };
  stats: { topics: number; posts: number };
  characters: ArmoryCharacter[];
};

type Props = { params: Promise<{ username: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { username } = await params;
  return { title: decodeURIComponent(username) };
}

export default async function ProfilePage({ params }: Props) {
  const { username } = await params;
  const { status, data } = await apiGet<Data>(`/api/users/${encodeURIComponent(username)}`);
  if (status === 404 || !data) notFound();
  const joined = new Date(data.user.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  return (
    <section>
      <h1>
        {data.user.username} {data.user.role === 'admin' && <span className="pill">Admin</span>}
      </h1>
      <p className="muted">
        Joined {joined} · {data.stats.topics} {data.stats.topics === 1 ? 'topic' : 'topics'} · {data.stats.posts}{' '}
        {data.stats.posts === 1 ? 'post' : 'posts'}
        {data.user.battletag ? ` · Battle.net linked` : ''}
      </p>
      <h2>WoW: Forever characters</h2>
      {data.characters.length === 0 ? (
        <p className="card muted">No characters linked yet.</p>
      ) : (
        <div className="armory-grid">
          {data.characters.map((c) => (
            <ArmoryCard key={c.id} c={c} />
          ))}
        </div>
      )}
    </section>
  );
}
