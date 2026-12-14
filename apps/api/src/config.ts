function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export const config = {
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
