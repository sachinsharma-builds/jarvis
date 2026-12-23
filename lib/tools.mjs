import { execFile, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
const run = promisify(execFile);

async function safe(fn, fallback = 'No result.') {
  try {
    const { stdout } = await fn();
    const t = stdout.trim();
    return t ? t : fallback;
  } catch (e) {
    return `Tool error: ${e.message.split('\n')[0].slice(0, 200)}`;
  }
}

async function getTime() {
  return safe(() => run('date', ['+%Y-%m-%d %H:%M:%S %Z']));
}
async function listApps() {
  try {
    const { readdirSync } = await import('node:fs');
    const names = readdirSync('/Applications').filter((f) => f.endsWith('.app')).map((f) => f.replace(/\.app$/, ''));
    return names.slice(0, 60).join(', ') || 'No apps found.';
  } catch {
    return 'Tool error: /Applications not readable.';
  }
}
async function openApp({ app }) {
  await run('open', ['-a', app]);
  return `Opening ${app}…`;
}
async function openUrl({ url }) {
  let u = String(url || '').trim();
  if (!/^[a-z]+:\/\//i.test(u)) u = 'https://' + u; // behave like an address bar
  if (!/^https?:\/\//i.test(u)) return `Invalid URL: ${url}`;
  // JARVIS_BROWSER="Brave Browser" forces a specific browser; otherwise the
  // system default is used.
  const browser = process.env.JARVIS_BROWSER;
  if (browser) await run('open', ['-a', browser, u]);
  else await run('open', [u]);
  return `Opened ${u}${browser ? ` in ${browser}` : ''}`;
}
async function getClipboard() {
  return safe(() => run('pbpaste'));
}
async function setClipboard({ text }) {
  await new Promise((resolve, reject) => {
    const p = spawn('pbcopy');
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error('pbcopy failed'))));
    p.stdin.end(text ?? '');
  });
  return 'Clipboard updated.';
}
async function setVolume({ level }) {
  if (typeof level !== 'number' || level < 0 || level > 100) return 'Invalid level (0-100).';
  await run('osascript', ['-e', `set volume to ${Math.round(level)}`]);
  return `Volume set to ${Math.round(level)}%.`;
}
async function searchFiles({ query, limit = 10 }) {
  const { stdout } = await run('mdfind', ['-name', query]);
  const lines = stdout.split('\n').filter(Boolean).slice(0, limit);
  return lines.length ? lines.join('\n') : 'No files found.';
}
async function readFile({ path, maxChars = 4000 }) {
  const { readFileSync, statSync } = await import('node:fs');
  const st = statSync(path);
  if (st.isDirectory()) return 'That is a directory, not a file.';
  if (st.size > 2_000_000) return `File too large (${st.size} bytes; limit 2 MB).`;
  const text = readFileSync(path, 'utf8');
  return text.length > maxChars ? text.slice(0, maxChars) + '\n…(truncated)' : text;
}
async function notify({ title = 'Jarvis', message }) {
  const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  await run('osascript', ['-e', `display notification "${esc(message)}" with title "${esc(title)}"`]);
  return 'Notification shown.';
}
async function getBattery() {
  const { stdout } = await run('pmset', ['-g', 'batt']);
  const line = stdout.split('\n').find((l) => /%;/.test(l)) || stdout.trim();
  return line.trim();
}
async function getWeather({ location = '' }) {
  const url = `https://wttr.in/${encodeURIComponent(location)}?format=3`;
  return safe(() => run('curl', ['-s', '--max-time', '10', url]), 'Weather unavailable.');
}
async function lockScreen() {
  await run('pmset', ['displaysleepnow']);
  return 'Screen locked.';
}
async function takeScreenshot() {
  const path = join(tmpdir(), `jarvis-screenshot-${Date.now()}.png`);
  await run('screencapture', ['-x', path]);
  return `Screenshot saved to ${path}`;
}
async function remember({ key, value }) {
  const { rememberFact } = await import('./memory.mjs');
  rememberFact(key, value);
  return `I'll remember: ${key} = ${value}`;
}
async function listFacts() {
  const { getFacts } = await import('./memory.mjs');
  const facts = getFacts();
  return facts.length ? facts.map((f) => `${f.key} = ${f.value}`).join('\n') : 'No facts stored.';
}
async function forgetFactTool({ key }) {
  const { forgetFact } = await import('./memory.mjs');
  const n = forgetFact(key);
  return n ? `Forgot "${key}".` : `I had nothing stored for "${key}".`;
}
async function searchMemory({ query, limit = 5 }) {
  const { searchMessages } = await import('./memory.mjs');
  const rows = searchMessages(query, limit);
  return rows.length
    ? rows.map((r) => `[${r.ts}] ${r.role}: ${r.content}`).join('\n')
    : 'Nothing in memory matches.';
}

export const tools = {
  get_time: { description: 'Returns the current date and time.', parameters: { type: 'object', properties: {} }, execute: getTime },
  list_apps: { description: 'Lists installed macOS applications.', parameters: { type: 'object', properties: {} }, execute: listApps },
  open_app: { description: 'Opens an application by name (e.g. "Safari").', parameters: { type: 'object', properties: { app: { type: 'string' } }, required: ['app'] }, execute: openApp },
  open_url: { description: 'Opens a web page in the default browser.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }, execute: openUrl },
  get_clipboard: { description: 'Returns the current clipboard text.', parameters: { type: 'object', properties: {} }, execute: getClipboard },
  set_clipboard: { description: 'Replaces the clipboard with the given text.', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, execute: setClipboard },
  set_volume: { description: 'Sets the system volume (0-100).', parameters: { type: 'object', properties: { level: { type: 'number' } }, required: ['level'] }, execute: setVolume },
  search_files: { description: 'Finds files on this Mac by name (Spotlight).', parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] }, execute: searchFiles },
  read_file: { description: 'Reads a text file from disk (up to 2 MB, returns the first maxChars characters).', parameters: { type: 'object', properties: { path: { type: 'string' }, maxChars: { type: 'number' } }, required: ['path'] }, execute: readFile },
  notify: { description: 'Shows a macOS notification.', parameters: { type: 'object', properties: { title: { type: 'string' }, message: { type: 'string' } }, required: ['message'] }, execute: notify },
  get_battery: { description: 'Returns battery status and charge level.', parameters: { type: 'object', properties: {} }, execute: getBattery },
  get_weather: { description: 'Returns a short weather report (leave location empty for here).', parameters: { type: 'object', properties: { location: { type: 'string' } } }, execute: getWeather },
  lock_screen: { description: 'Locks the screen immediately.', parameters: { type: 'object', properties: {} }, execute: lockScreen },
  take_screenshot: { description: 'Takes a screenshot and saves it to a temp file.', parameters: { type: 'object', properties: {} }, execute: takeScreenshot },
  remember: { description: 'Stores a fact the assistant should remember (e.g. "my boss is X", "call mom on Sundays").', parameters: { type: 'object', properties: { key: { type: 'string' }, value: { type: 'string' } }, required: ['key', 'value'] }, execute: remember },
  list_facts: { description: 'Lists the facts stored about the user.', parameters: { type: 'object', properties: {} }, execute: listFacts },
  forget_fact: { description: 'Deletes a stored fact by key.', parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] }, execute: forgetFactTool },
  search_memory: { description: 'Searches past conversation messages for a phrase.', parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] }, execute: searchMemory },
};

export const toolSchemas = Object.entries(tools).map(([name, t]) => ({
  type: 'function',
  function: { name, description: t.description, parameters: t.parameters },
}));
