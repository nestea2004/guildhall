import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="card">
      <h1>Not found</h1>
      <p className="muted">That page wandered off into the Barrens.</p>
      <Link href="/">Back to the forums</Link>
    </section>
  );
}
