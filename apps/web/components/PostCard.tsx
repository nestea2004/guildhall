import Link from 'next/link';
import { timeAgo } from '@/lib/format';
import { CharacterBadge, type MainCharacter } from './Character';

export type Post = {
  id: number;
  body: string;
  created_at: string;
  username: string;
  main_character: MainCharacter;
};

export function PostCard({ post, index }: { post: Post; index: number }) {
  return (
    <article className="card post" id={`post-${post.id}`}>
      <aside className="post-author">
        <Link href={`/u/${post.username}`} className="username">
          {post.username}
        </Link>
        <CharacterBadge c={post.main_character} />
      </aside>
      <div className="post-body">
        <div className="muted small post-meta">
          <span>{timeAgo(post.created_at)}</span>
          <a href={`#post-${post.id}`}>#{index + 1}</a>
        </div>
        <div className="body-text">{post.body}</div>
      </div>
    </article>
  );
}
