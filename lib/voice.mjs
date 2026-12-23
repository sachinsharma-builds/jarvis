import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { CONFIG } from './config.mjs';

const run = promisify(execFile);
let recProc = null;
let recFile = null;

// How long to record the command after the wake word (ms)
export const WAKE_RECORD_MS = Number(process.env.JARVIS_RECORD_MS || 5000);

export function startRecording() {
  if (recProc) return;
  recFile = join(tmpdir(), `jarvis-mic-${Date.now()}.wav`);
  const mic = CONFIG.micPath || join(homedir(), 'jarvis/bin/jarvis-mic');
  recProc = spawn(mic, [recFile], { stdio: 'ignore' });
  recProc.on('error', (e) => console.log(`mic error: ${e.message}`));
}

export function stopRecording() {
  if (!recProc) return;
  try { recProc.kill('SIGINT'); } catch {}
  recProc = null;
}

export async function transcribe() {
  if (!recFile || !existsSync(recFile)) throw new Error('No recording.');
  const { stdout } = await run('whisper-cli', ['-m', CONFIG.whisperModel, '-f', recFile, '-nt']);
  return stdout.trim();
}

// Spawn the always-on wake listener. Emits 'wake' each time it hears the phrase.
// Returns an EventEmitter with a .kill() method, or null if not installed.
// JARVIS_WAKE_ENGINE: "whisper" (default, accent-robust) or "oww" (lighter).
export function startWakeListener() {
  const engine = (process.env.JARVIS_WAKE_ENGINE || 'whisper').toLowerCase();
  if (engine === 'oww') {
    const oww = startOwwListener();
    if (oww) return oww;
  }
  return startWhisperListener();
}

function startOwwListener() {
  const py = join(homedir(), 'jarvis/.venv/bin/python');
  const script = join(homedir(), 'jarvis/scripts/wake-listener.py');
  if (!existsSync(py) || !existsSync(script)) return null;

  const events = new EventEmitter();
  const child = spawn(py, [script], { stdio: ['ignore', 'pipe', 'inherit'] });
  events.kill = () => { try { child.kill(); } catch {} };
  child.on('error', (e) => events.emit('error', e));

  let buf = '';
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line === 'WAKE') events.emit('wake');
      else if (line === 'READY') events.emit('ready');
    }
  });
  child.on('close', () => events.emit('close'));
  return events;
}

// Whisper misspells names a lot ("Jervis", "Jarvas", "Javis"), so accept any
// word that starts with "j" and is within edit distance 2 of "jarvis".
function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  return dp[a.length][b.length];
}

export function isWakePhrase(text) {
  const words = text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  return words.some((w) => w.length >= 4 && w[0] === 'j' && editDistance(w, 'jarvis') <= 2);
}

// Wake engine #2: whisper-stream listens continuously and we look for
// "jarvis" in its transcriptions. Heavier, but accent-robust.
function startWhisperListener() {
  const events = new EventEmitter();
  const child = spawn('whisper-stream', [
    '-m', CONFIG.whisperModel,
    '-t', '4',
    // shorter step = react to the wake word faster
    '--step', '1000', '--length', '4000', '--keep', '500',
    '-c', process.env.JARVIS_CAPTURE_ID || '0',
  ], { stdio: ['ignore', 'pipe', 'ignore'] });
  events.kill = () => { try { child.kill(); } catch {} };
  child.on('error', (e) => events.emit('error', e));

  const debug = process.env.JARVIS_WAKE_DEBUG === '1';
  let lastLine = '';
  let buf = '';
  // whisper-stream redraws its line with \r and ANSI codes and often leaves the
  // text un-terminated, so just clean the buffer and look for the phrase in it.
  const clean = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/\[2K/g, '');
  child.stdout.on('data', (d) => {
    buf += d;
    const text = clean(buf);
    if (debug) {
      // show the line whisper is currently displaying
      const line = text.split(/[\r\n]+/).filter((l) => l.trim()).pop() || '';
      if (line.trim() && line.trim() !== lastLine) {
        lastLine = line.trim();
        console.log(`heard: ${lastLine}`);
      }
    }
    if (isWakePhrase(text)) {
      events.emit('wake');
      buf = ''; // don't re-fire on the same text
    }
    if (buf.length > 8192) buf = buf.slice(-2048); // keep memory bounded
  });
  child.on('close', () => events.emit('close'));
  return events;
}

// True if a WAV file contains actual speech (not just silence/noise).
// Reads it as 16-bit PCM and checks whether any 100 ms window is loud.
export function wavHasSpeech(file, threshold = Number(process.env.JARVIS_SPEECH_THRESHOLD || 400)) {
  if (!file || !existsSync(file)) return false;
  const buf = readFileSync(file);
  // find the "data" chunk (skips the WAV header)
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'data') {
      off += 8;
      const end = Math.min(buf.length, off + size);
      const win = 1600; // 100 ms at 16 kHz
      for (let i = off; i + win * 2 <= end; i += win * 2) {
        let sum = 0;
        for (let j = 0; j < win; j++) {
          const v = buf.readInt16LE(i + j * 2);
          sum += v * v;
        }
        if (Math.sqrt(sum / win) > threshold) return true;
      }
      return false;
    }
    off += 8 + size + (size % 2); // chunks are padded to even sizes
  }
  return false;
}

// Same check for the latest recording.
export function recordedSpeechDetected(threshold) {
  return wavHasSpeech(recFile, threshold);
}

function say(text) {
  // Fallback: macOS built-in voice
  const p = spawn('say', ['-v', CONFIG.sayVoice, text], { stdio: 'ignore' });
  p.on('error', (e) => console.log(`say error: ${e.message}`));
}

export function speak(text) {
  // Prefer the neural Piper voice when it is installed; else use `say`.
  // Resolves when playback finishes.
  if (existsSync(CONFIG.piperBin) && existsSync(CONFIG.piperModel)) {
    return new Promise((resolve) => {
      const wav = join(tmpdir(), `jarvis-say-${Date.now()}.wav`);
      const p = spawn(CONFIG.piperBin, ['-m', CONFIG.piperModel, '-f', wav], {
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      p.on('error', () => { say(text); resolve(); });
      p.on('close', (code) => {
        if (code !== 0) return resolve();
        // afplay is the macOS built-in WAV player
        const player = spawn('afplay', [wav], { stdio: 'ignore' });
        player.on('close', () => {
          try { unlinkSync(wav); } catch {}
          resolve();
        });
      });
      p.stdin.write(text + '\n');
      p.stdin.end();
    });
  }
  return new Promise((resolve) => {
    const p = spawn('say', ['-v', CONFIG.sayVoice, text], { stdio: 'ignore' });
    p.on('error', (e) => { console.log(`say error: ${e.message}`); resolve(); });
    p.on('close', () => resolve());
  });
}
