import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import LiveThread from '@/components/LiveThread';
import type { Post } from '@/components/PostCard';
import { apiGet, getMe, realtimeUrl } from '@/lib/api';

type Data = {
  topic: { id: number; title: string; category_slug: string; category_name: string };
  posts: Post[];
};

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const { data } = await apiGet<Data>(`/api/topics/${encodeURIComponent(id)}`);
  return { title: data?.topic.title ?? 'Topic', description: data?.posts[0]?.body.slice(0, 160) };
}

export default async function TopicPage({ params }: Props) {
  const { id } = await params;
  const [{ status, data }, me] = await Promise.all([apiGet<Data>(`/api/topics/${encodeURIComponent(id)}`), getMe()]);
  if (status === 404 || !data) notFound();
  return (
    <section>
      <div className="crumbs muted small">
        <Link href="/">Forums</Link> › <Link href={`/c/${data.topic.category_slug}`}>{data.topic.category_name}</Link> ›
      </div>
      <h1>{data.topic.title}</h1>
      <LiveThread topicId={data.topic.id} initialPosts={data.posts} signedIn={!!me} realtimeUrl={realtimeUrl()} />
    </section>
  );
}
