const { requireCredentials } = require('./credentials');

const BASE_URL = 'https://api.supabase.com/v1';
const REQUEST_TIMEOUT_MS = 30000;

/**
 * Make an authenticated request to the Supabase Management API.
 *
 * @param {string} endpoint  - Path relative to /v1 (e.g. '/projects')
 * @param {object} options
 * @param {string} [options.method='GET']
 * @param {object} [options.body]         - Will be JSON-serialised
 * @param {AbortSignal} [options.signal]  - Forwarded from ToolContext
 * @param {string} [options.accessToken]  - Override; otherwise read from credentials
 * @returns {Promise<any>}  Parsed JSON response body
 */
async function supabaseRequest(endpoint, options = {}) {
  const { method = 'GET', body, signal, accessToken: tokenOverride } = options;

  let accessToken = tokenOverride;
  if (!accessToken) {
    const creds = await requireCredentials();
    accessToken = creds.accessToken;
  }

  const url = `${BASE_URL}${endpoint}`;

  const headers = {
    'Authorization': `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    'User-Agent': 'omni-supabase/1.0.0',
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const combinedSignal = signal
    ? AbortSignal.any([signal, controller.signal])
    : controller.signal;

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: combinedSignal,
    });

    clearTimeout(timeout);

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ApiError(res.status, text, url);
    }

    const text = await res.text();
    if (!text) return null;

    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch (err) {
    clearTimeout(timeout);
    if (err instanceof ApiError) throw err;
    throw new Error(`Network error calling Supabase API: ${err.message}`);
  }
}

class ApiError extends Error {
  constructor(status, body, url) {
    let message;
    if (status === 401) {
      message = 'Supabase API returned 401 Unauthorized. Run SupabaseConnect with a valid Personal Access Token.';
    } else if (status === 403) {
      message = 'Supabase API returned 403 Forbidden. Your token may not have access to this resource.';
    } else if (status === 404) {
      message = `Supabase API returned 404 Not Found for ${url}. Check the project_ref and resource name.`;
    } else if (status === 429) {
      message = 'Supabase API rate limit exceeded. Wait a moment and try again.';
    } else {
      let detail = body;
      try {
        const parsed = JSON.parse(body);
        detail = parsed.message || parsed.error || JSON.stringify(parsed);
      } catch { /* use raw text */ }
      message = `Supabase API error ${status}: ${detail || '(empty response)'}`;
    }
    super(message);
    this.status = status;
    this.body = body;
  }
}

module.exports = { supabaseRequest, ApiError, BASE_URL };
