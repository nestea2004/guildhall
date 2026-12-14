import type { Metadata } from 'next';
import Link from 'next/link';
import LogoutButton from '@/components/LogoutButton';
import { getMe } from '@/lib/api';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Guildhall', template: '%s · Guildhall' },
  description: 'A community for World of Warcraft: Forever players.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <div className="wrap header-inner">
            <Link href="/" className="brand">
              Guildhall
            </Link>
            <nav>
              <Link href="/">Forums</Link>
              {me ? (
                <>
                  <Link href="/new">New topic</Link>
                  <Link href={`/u/${me.username}`}>{me.username}</Link>
                  <Link href="/settings">Settings</Link>
                  <LogoutButton />
                </>
              ) : (
                <>
                  <Link href="/login">Sign in</Link>
                  <Link href="/register" className="button small-button">
                    Join
                  </Link>
                </>
              )}
            </nav>
          </div>
        </header>
        <main className="wrap">{children}</main>
        <footer className="wrap muted small site-footer">
          Guildhall alpha. World of Warcraft and Battle.net are trademarks of Blizzard Entertainment; this site is not affiliated with Blizzard.
        </footer>
      </body>
    </html>
  );
}
