import { redirect } from 'next/navigation';
import NewTopicForm from '@/components/NewTopicForm';
import { apiGet, getMe } from '@/lib/api';

export const metadata = { title: 'New topic' };

type Props = { searchParams: Promise<{ c?: string }> };

export default async function NewTopicPage({ searchParams }: Props) {
  const { c } = await searchParams;
  const me = await getMe();
  if (!me) redirect(`/login?next=${encodeURIComponent(`/new${c ? `?c=${c}` : ''}`)}`);
  const { data } = await apiGet<{ categories: { slug: string; name: string }[] }>('/api/categories');
  return <NewTopicForm categories={data?.categories ?? []} initial={c} />;
}
