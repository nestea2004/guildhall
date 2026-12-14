'use client';

/**
 * Browser-side calls to the API. Every call carries the X-Requested-With header
 * that the API's cross-site protection requires for anything that changes data.
 */
export async function api<T = any>(
  path: string,
  body?: unknown,
  method: 'GET' | 'POST' = body === undefined ? 'GET' : 'POST',
): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const res = await fetch(path, {
    method,
    headers: {
      'x-requested-with': 'guildhall',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, body, 'POST');
