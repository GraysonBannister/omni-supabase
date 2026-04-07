const fs = require('fs/promises');
const path = require('path');
const os = require('os');

const CONFIG_DIR = path.join(os.homedir(), '.config', 'omni-supabase');
const CREDENTIALS_FILE = path.join(CONFIG_DIR, 'credentials.json');

/**
 * Read saved credentials. Returns null if not configured.
 */
async function readCredentials() {
  try {
    const raw = await fs.readFile(CREDENTIALS_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * Save credentials to disk, creating the config directory if needed.
 */
async function writeCredentials(credentials) {
  await fs.mkdir(CONFIG_DIR, { recursive: true });
  await fs.writeFile(CREDENTIALS_FILE, JSON.stringify(credentials, null, 2), 'utf-8');
}

/**
 * Load credentials and throw a descriptive error if not configured.
 */
async function requireCredentials() {
  const creds = await readCredentials();
  if (!creds || !creds.accessToken) {
    throw new Error(
      'Not connected to Supabase. Run the SupabaseConnect tool first with your Personal Access Token.'
    );
  }
  return creds;
}

/**
 * Resolve the project ref: prefer explicit input, fall back to saved default.
 */
async function resolveProjectRef(inputRef) {
  if (inputRef) return inputRef;
  const creds = await readCredentials();
  if (creds && creds.defaultProject) return creds.defaultProject;
  throw new Error(
    'No project_ref provided and no default project configured. Pass project_ref or run SupabaseConnect with a project_ref to set a default.'
  );
}

module.exports = { readCredentials, writeCredentials, requireCredentials, resolveProjectRef };
