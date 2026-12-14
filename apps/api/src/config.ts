function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing environment variable ${name}`);
  return v;
}

const isProd = process.env.NODE_ENV === 'production';
const DEV_SECRET = 'dev-only-secret-change-me';
const appSecret = process.env.APP_SECRET || '';
if (!appSecret) {
  if (isProd) {
    console.error('APP_SECRET is not set. Run deploy/cachyos-setup.sh again or add a long random APP_SECRET to .env.');
    process.exit(1);
  }
  console.warn('APP_SECRET is not set; using an insecure development secret.');
} else if (appSecret.length < 32) {
  console.error('APP_SECRET must be at least 32 characters.');
  process.exit(1);
}

export const config = {
  isProd,
  appSecret: appSecret || DEV_SECRET,
  siteName: env('SITE_NAME', 'Guildhall'),
  mail: {
    smtpUrl: process.env.SMTP_URL || '',
    from: env('MAIL_FROM', 'Guildhall <no-reply@localhost>'),
  },
  port: Number(env('PORT', '4000')),
  databaseUrl: env('DATABASE_URL', 'postgres://guildhall:guildhall@localhost:5432/guildhall'),
  redisUrl: process.env.REDIS_URL || '',
  webOrigin: env('WEB_ORIGIN', 'http://localhost:3000'),
  cookieSecure: env('COOKIE_SECURE', 'false') === 'true',
  sessionDays: 30,
  bnet: {
    clientId: process.env.BNET_CLIENT_ID || '',
    clientSecret: process.env.BNET_CLIENT_SECRET || '',
    region: env('BNET_REGION', 'us'),
    redirectUri: env('BNET_REDIRECT_URI', 'http://localhost:3000/api/bnet/callback'),
    // Mock mode lets you try the whole flow without Battle.net credentials.
    mock: env('BNET_MOCK', 'false') === 'true',
    refreshHours: Number(env('BNET_REFRESH_HOURS', '3')),
  },
};
