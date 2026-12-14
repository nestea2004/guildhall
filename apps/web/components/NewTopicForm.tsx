'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { post } from '@/lib/client';

export default function NewTopicForm({
  categories,
  initial,
}: {
  categories: { slug: string; name: string }[];
  initial?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const form = Object.fromEntries(new FormData(e.currentTarget));
    const { ok, data } = await post('/api/topics', form);
    setBusy(false);
    if (!ok) return setError(data.error || 'Could not create the topic.');
    router.push(`/t/${data.id}`);
  }

  return (
    <form className="card auth wide" onSubmit={submit}>
      <h1>New topic</h1>
      <label>
        Category
        <select name="categorySlug" defaultValue={initial || categories[0]?.slug}>
          {categories.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Title
        <input name="title" required minLength={3} maxLength={150} />
      </label>
      <label>
        Post
        <textarea name="body" rows={10} required />
      </label>
      {error && <p className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'Posting…' : 'Create topic'}</button>
    </form>
  );
}
