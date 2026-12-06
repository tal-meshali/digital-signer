import { apiBase } from './config.js';
import { getStrings, pickLanguage } from './i18n.js';

// Known failures carry a `code`, shown in the reader's language.
const errorText = (code) => getStrings(pickLanguage()).errors[code];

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
    throw new ApiError(errorText('network'), 0);
  }
  const type = res.headers.get('content-type') || '';
  if (!res.ok) {
    const data = type.includes('json') ? await res.json().catch(() => ({})) : {};
    throw new ApiError(errorText(data.code) || data.error || errorText('server'), res.status, data);
  }
  if (res.status === 204) return null;
  return type.includes('json') ? res.json() : res.arrayBuffer();
}
