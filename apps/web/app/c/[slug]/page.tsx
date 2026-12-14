import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet } from '@/lib/api';
import { timeAgo } from '@/lib/format';

type Data = {
  category: { slug: string; name: string; description: string };
  topics: { id: number; title: string; reply_count: number; last_post_at: string; username: string }[];
  page: number;
};

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ page?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const { data } = await apiGet<Data>(`/api/categories/${encodeURIComponent(slug)}`);
  return { title: data?.category.name ?? 'Category' };
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { page = '1' } = await searchParams;
  const { status, data } = await apiGet<Data>(`/api/categories/${encodeURIComponent(slug)}?page=${Number(page) || 1}`);
  if (status === 404 || !data) notFound();
  return (
    <section>
      <div className="crumbs muted small">
        <Link href="/">Forums</Link> ›
      </div>
      <div className="row space">
        <div>
          <h1>{data.category.name}</h1>
          <p className="muted">{data.category.description}</p>
        </div>
        <Link className="button" href={`/new?c=${data.category.slug}`}>
          New topic
        </Link>
      </div>
      <ul className="card topic-list">
        {data.topics.length === 0 && <li className="muted">No topics here yet.</li>}
        {data.topics.map((t) => (
          <li key={t.id} className="row space">
            <div>
              <Link href={`/t/${t.id}`}>{t.title}</Link>
              <div className="muted small">started by {t.username}</div>
            </div>
            <div className="muted small right">
              {t.reply_count} replies
              <div>{timeAgo(t.last_post_at)}</div>
            </div>
          </li>
        ))}
      </ul>
      <div className="row">
        {data.page > 1 && <Link href={`/c/${slug}?page=${data.page - 1}`}>← Newer</Link>}
        {data.topics.length === 30 && <Link href={`/c/${slug}?page=${data.page + 1}`}>Older →</Link>}
      </div>
    </section>
  );
}
