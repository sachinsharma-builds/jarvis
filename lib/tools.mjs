import { execFile, spawn } from 'node:child_process';
import { readdirSync, unlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
const run = promisify(execFile);

// Where macOS keeps apps, and a helper to list / fuzzy-match them
const APP_DIRS = ['/Applications', '/System/Applications', join(homedir(), 'Applications')];

function installedApps() {
  const apps = [];
  for (const dir of APP_DIRS) {
    try {
      for (const f of readdirSync(dir)) {
        if (f.endsWith('.app')) apps.push(f.replace(/\.app$/, ''));
      }
    } catch {
      // folder may not exist - ignore
    }
  }
  return apps;
}

function resolveApp(name) {
  const q = name.toLowerCase().replace(/\.app$/, '').trim();
  const apps = installedApps();
  return (
    apps.find((a) => a.toLowerCase() === q) ||
    apps.find((a) => a.toLowerCase().includes(q)) ||
    apps.find((a) => q.includes(a.toLowerCase())) ||
    null
  );
}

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
  const names = installedApps();
  return names.slice(0, 60).join(', ') || 'No apps found.';
}
async function openApp({ app }) {
  const name = String(app || '').trim();
  if (!name) return 'No app name given.';
  try {
    await run('open', ['-a', name]);
    return `Opening ${name}…`;
  } catch {
    // exact name failed - try a fuzzy match against installed apps
    const match = resolveApp(name);
    if (match) {
      await run('open', ['-a', match]);
      return `Opening ${match}…`;
    }
    return `No app matching "${name}". Installed apps include: ${installedApps().slice(0, 20).join(', ')}`;
  }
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

// ------------------------------------------------- app + browser control --
async function isRunning(appName) {
  try {
    await run('pgrep', ['-x', appName]);
    return true;
  } catch {
    return false;
  }
}

async function applescript(script) {
  const { stdout } = await run('osascript', ['-e', script]);
  return stdout.trim();
}

const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');

async function listOpenApps() {
  const out = await applescript(
    'tell application "System Events" to get name of every process whose background only is false'
  );
  return out.split(', ').join(', ');
}

async function focusApp({ app }) {
  const name = resolveApp(app) || app;
  await run('open', ['-a', name]); // opening an already-running app brings it forward
  return `Focused ${name}.`;
}

async function quitApp({ app }) {
  const name = resolveApp(app) || app;
  await applescript(`tell application "${esc(name)}" to quit`);
  return `Quit ${name}.`;
}

// Which browser to drive: a running Brave/Safari, else Safari.
async function browserApp() {
  for (const b of ['Brave Browser', 'Safari', 'Google Chrome']) {
    if (await isRunning(b)) return b;
  }
  return 'Safari';
}

async function browserTabs({ action = 'list', url = '', match = '', index = 0 }) {
  const browser = await browserApp();
  const chromium = browser !== 'Safari';

  if (action === 'list') {
    const script = chromium
      ? `tell application "${browser}"
  set out to ""
  repeat with w in windows
    repeat with t in tabs of w
      set out to out & (title of t) & " | " & (URL of t) & linefeed
    end repeat
  end repeat
  return out
end tell`
      : `tell application "Safari"
  set out to ""
  repeat with w in windows
    repeat with t in tabs of w
      set out to out & (name of t) & " | " & (URL of t) & linefeed
    end repeat
  end repeat
  return out
end tell`;
    const out = await applescript(script);
    return out || 'No tabs open.';
  }

  if (action === 'open') {
    let u = String(url || '').trim();
    if (!/^[a-z]+:\/\//i.test(u)) u = 'https://' + u;
    const script = chromium
      ? `tell application "${browser}" to open location "${esc(u)}"`
      : `tell application "Safari"
  if (count of windows) = 0 then
    make new document with properties {URL:"${esc(u)}"}
  else
    tell window 1 to set current tab to (make new tab with properties {URL:"${esc(u)}"})
  end if
end tell`;
    await applescript(script);
    return `Opened a new tab: ${u}`;
  }

  if (action === 'close') {
    const script = chromium
      ? `tell application "${browser}" to close active tab of front window`
      : 'tell application "Safari" to close current tab of front window';
    await applescript(script);
    return 'Closed the active tab.';
  }

  if (action === 'switch') {
    const needle = String(match || url || '').toLowerCase();
    if (!needle) return 'Give a match string (part of the tab title or URL).';
    const script = chromium
      ? `tell application "${browser}"
  set found to false
  repeat with w in windows
    set tabCount to count of tabs of w
    repeat with i from 1 to tabCount
      set t to tab i of w
      if (URL of t contains "${esc(needle)}") or (title of t contains "${esc(needle)}") then
        set active tab index of w to i
        set found to true
        exit repeat
      end if
    end repeat
    if found then
      set index of w to 1
      activate
      exit repeat
    end if
  end repeat
  return found
end tell`
      : `tell application "Safari"
  set found to false
  repeat with w in windows
    set tabCount to count of tabs of w
    repeat with i from 1 to tabCount
      set t to tab i of w
      if (URL of t contains "${esc(needle)}") or (name of t contains "${esc(needle)}") then
        set current tab of w to t
        set found to true
        exit repeat
      end if
    end repeat
    if found then
      set index of w to 1
      activate
      exit repeat
    end if
  end repeat
  return found
end tell`;
    const out = await applescript(script);
    return out === 'true' ? `Switched to the tab matching "${match || url}".` : `No tab matching "${match || url}".`;
  }

  return `Unknown browser action "${action}" (use list, open, close or switch).`;
}

async function typeText({ text }) {
  // Paste through the clipboard so any characters work.
  const saved = await new Promise((resolve) => {
    const p = spawn('pbpaste');
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('close', () => resolve(out));
  });
  await new Promise((resolve, reject) => {
    const p = spawn('pbcopy');
    p.on('close', (c) => (c === 0 ? resolve() : reject(new Error('pbcopy failed'))));
    p.stdin.end(String(text ?? ''));
  });
  await applescript('tell application "System Events" to keystroke "v" using command down');
  await new Promise((r) => setTimeout(r, 300));
  await new Promise((resolve) => {
    const p = spawn('pbcopy');
    p.on('close', resolve);
    p.stdin.end(saved);
  });
  return 'Typed the text into the active app.';
}

async function runAppleScriptTool({ script }) {
  if (!script || !script.trim()) return 'No script given.';
  return (await applescript(script)) || 'Script ran (no output).';
}

// ------------------------------------------------ seeing / acting on screen --
// key codes for System Events
const KEY_CODES = {
  enter: 36, return: 36, escape: 53, esc: 53, tab: 48, space: 49,
  backspace: 51, delete: 117, up: 126, down: 125, left: 123, right: 124,
};
const MODIFIERS = {
  cmd: 'command down', command: 'command down',
  ctrl: 'control down', control: 'control down',
  alt: 'option down', option: 'option down',
  shift: 'shift down',
};

async function pressKeys({ keys }) {
  // e.g. "cmd+f", "enter", "cmd+shift+t"
  const parts = String(keys || '').toLowerCase().split('+').map((s) => s.trim()).filter(Boolean);
  const mods = [];
  while (parts.length > 1 && MODIFIERS[parts[0]]) mods.push(MODIFIERS[parts.shift()]);
  const key = parts.join('+');
  if (!key) return 'No key given.';
  const using = mods.length ? ` using {${mods.join(', ')}}` : '';
  const action = KEY_CODES[key] !== undefined
    ? `key code ${KEY_CODES[key]}${using}`
    : `keystroke "${esc(key)}"${using}`;
  await applescript(`tell application "System Events" to ${action}`);
  return `Pressed ${keys}.`;
}

async function clickAt({ x, y }) {
  const px = Math.round(Number(x));
  const py = Math.round(Number(y));
  if (Number.isNaN(px) || Number.isNaN(py)) return 'Invalid coordinates.';
  const script = `ObjC.import('CoreGraphics');
var p = $.CGPointMake(${px},${py});
var d = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, p, $.kCGMouseButtonLeft);
var u = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, p, $.kCGMouseButtonLeft);
$.CGEventPost($.kCGHIDEventTap, d);
$.CGEventPost($.kCGHIDEventTap, u);
'ok';`;
  await run('osascript', ['-l', 'JavaScript', '-e', script]);
  return `Clicked at (${px}, ${py}).`;
}

async function readScreen() {
  // Screenshot + OCR (needs Screen Recording permission for the terminal).
  const path = join(tmpdir(), `jarvis-screen-${Date.now()}.png`);
  await run('screencapture', ['-x', path]);
  try {
    const { stdout } = await run(join(homedir(), 'jarvis/bin/jarvis-ocr'), [path]);
    const text = stdout.trim();
    return text ? text.slice(0, 3000) : 'No text found on screen.';
  } finally {
    try { unlinkSync(path); } catch {}
  }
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
  list_open_apps: { description: 'Lists the apps that are currently open.', parameters: { type: 'object', properties: {} }, execute: listOpenApps },
  focus_app: { description: 'Brings an already-open app to the front.', parameters: { type: 'object', properties: { app: { type: 'string' } }, required: ['app'] }, execute: focusApp },
  quit_app: { description: 'Quits an app by name.', parameters: { type: 'object', properties: { app: { type: 'string' } }, required: ['app'] }, execute: quitApp },
  browser_tabs: { description: 'Controls browser tabs. action: "list" (default), "open" (with url), "close" (active tab), "switch" (to the tab matching title/url).', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'open', 'close', 'switch'] }, url: { type: 'string' }, match: { type: 'string' } }, required: ['action'] }, execute: browserTabs },
  type_text: { description: 'Types text into whatever app is active (uses the clipboard).', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, execute: typeText },
  run_applescript: { description: 'Runs arbitrary AppleScript on this Mac and returns its output. Powerful escape hatch for anything the other tools cannot do.', parameters: { type: 'object', properties: { script: { type: 'string' } }, required: ['script'] }, execute: runAppleScriptTool },
  press_keys: { description: 'Presses a key or shortcut in the active app. Examples: "cmd+f", "enter", "tab", "escape", "cmd+shift+t", "down".', parameters: { type: 'object', properties: { keys: { type: 'string' } }, required: ['keys'] }, execute: pressKeys },
  click_at: { description: 'Left-clicks at screen pixel coordinates (x, y).', parameters: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] }, execute: clickAt },
  read_screen: { description: 'Reads the text currently visible on screen (screenshot + OCR). Lines are "x,y text" where x,y (0..1) locate the text on screen - useful to find what to click.', parameters: { type: 'object', properties: {} }, execute: readScreen },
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
