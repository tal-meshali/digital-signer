import { apiBase } from './config.js';

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data || {};
  }
}

/**
 * Call the backend. `getToken` (optional) supplies the admin's ID token.
 * Returns parsed JSON, or an ArrayBuffer for PDF responses.
 */
export async function api(method, path, { json, body, headers, getToken } = {}) {
  const h = { ...headers };
  if (json !== undefined) h['Content-Type'] = 'application/json';
  if (getToken) h.Authorization = `Bearer ${await getToken()}`;
  let res;
  try {
    res = await fetch(apiBase + path, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : body });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }
  const type = res.headers.get('content-type') || '';
  if (!res.ok) {
    const data = type.includes('json') ? await res.json().catch(() => ({})) : {};
    throw new ApiError(data.error || `Request failed (${res.status}).`, res.status, data);
  }
  if (res.status === 204) return null;
  return type.includes('json') ? res.json() : res.arrayBuffer();
}
