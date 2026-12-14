import { cookies } from 'next/headers';

const API = process.env.API_INTERNAL_URL || 'http://localhost:4000';

/** Server-side fetch to the API, forwarding the visitor's session cookie. */
export async function apiGet<T = any>(path: string): Promise<{ status: number; data: T | null }> {
  const cookieHeader = (await cookies()).toString();
  try {
    const res = await fetch(`${API}${path}`, { headers: { cookie: cookieHeader }, cache: 'no-store' });
    const data = res.ok ? ((await res.json()) as T) : null;
    return { status: res.status, data };
  } catch {
    return { status: 503, data: null };
  }
}

export type Me = {
  id: number;
  username: string;
  role: string;
  email: string;
  totp_enabled: boolean;
  recovery_codes_left: number;
  bnet: { battletag: string; region: string } | null;
} | null;

export async function getMe(): Promise<Me> {
  const { data } = await apiGet<{ user: Me }>('/api/me');
  return data?.user ?? null;
}

export function realtimeUrl() {
  return process.env.REALTIME_PUBLIC_URL || 'http://localhost:4000';
}
