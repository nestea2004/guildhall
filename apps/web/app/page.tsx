import Link from 'next/link';
import { apiGet } from '@/lib/api';
import { timeAgo } from '@/lib/format';

type Data = {
  categories: { slug: string; name: string; description: string; topic_count: number; last_post_at: string | null }[];
  latest: { id: number; title: string; reply_count: number; last_post_at: string; category_slug: string; category_name: string; username: string }[];
};

export default async function Home() {
  const { data } = await apiGet<Data>('/api/categories');
  if (!data) return <p className="card error">The forum API isn’t reachable right now.</p>;
  return (
    <div className="two-col">
      <section>
        <h1>Forums</h1>
        {data.categories.map((c) => (
          <Link key={c.slug} href={`/c/${c.slug}`} className="card category">
            <div>
              <h2>{c.name}</h2>
              <p className="muted">{c.description}</p>
            </div>
            <div className="muted small right">
              {c.topic_count} topics
              {c.last_post_at && <div>active {timeAgo(c.last_post_at)}</div>}
            </div>
          </Link>
        ))}
      </section>
      <section>
        <h2>Latest</h2>
        <ul className="card topic-list">
          {data.latest.length === 0 && <li className="muted">No topics yet. Start the first one.</li>}
          {data.latest.map((t) => (
            <li key={t.id}>
              <Link href={`/t/${t.id}`}>{t.title}</Link>
              <div className="muted small">
                {t.category_name} · {t.username} · {t.reply_count} replies · {timeAgo(t.last_post_at)}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
