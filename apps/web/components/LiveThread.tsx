'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { PostCard, type Post } from './PostCard';

export default function LiveThread({
  topicId,
  initialPosts,
  signedIn,
  realtimeUrl,
}: {
  topicId: number;
  initialPosts: Post[];
  signedIn: boolean;
  realtimeUrl: string;
}) {
  const [posts, setPosts] = useState<Post[]>(initialPosts);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [live, setLive] = useState(false);

  const addPost = (p: Post) => setPosts((cur) => (cur.some((x) => x.id === p.id) ? cur : [...cur, p]));

  useEffect(() => {
    const socket = io(realtimeUrl, { transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      setLive(true);
      socket.emit('topic:join', topicId);
    });
    socket.on('disconnect', () => setLive(false));
    socket.on('post:new', addPost);
    return () => {
      socket.emit('topic:leave', topicId);
      socket.disconnect();
    };
  }, [topicId, realtimeUrl]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setError('');
    const res = await fetch(`/api/topics/${topicId}/posts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body }),
    });
    const data = await res.json().catch(() => ({}));
    setSending(false);
    if (!res.ok) return setError(data.error || 'Could not post your reply.');
    addPost(data.post);
    setBody('');
  }

  return (
    <>
      <div className="muted small live-status">{live ? '● Live: new replies appear automatically' : '○ Connecting…'}</div>
      {posts.map((p, i) => (
        <PostCard key={p.id} post={p} index={i} />
      ))}
      {signedIn ? (
        <form className="card reply" onSubmit={submit}>
          <label htmlFor="reply">Your reply</label>
          <textarea id="reply" rows={5} value={body} onChange={(e) => setBody(e.target.value)} required />
          {error && <p className="error">{error}</p>}
          <button disabled={sending || !body.trim()}>{sending ? 'Posting…' : 'Post reply'}</button>
        </form>
      ) : (
        <p className="card">
          <Link href={`/login?next=/t/${topicId}`}>Sign in</Link> to reply.
        </p>
      )}
    </>
  );
}
