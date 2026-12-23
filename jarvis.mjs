#!/usr/bin/env node
import * as readline from 'node:readline/promises';
import { EventEmitter } from 'node:events';
import { CONFIG, SYSTEM_PROMPT } from './lib/config.mjs';
import { ask } from './lib/brain.mjs';
import { addMessage, getFacts, getRecentMessages } from './lib/memory.mjs';
import { startRecording, stopRecording, transcribe, speak, startWakeListener, recordedSpeechDetected, WAKE_RECORD_MS } from './lib/voice.mjs';

const HELP = `jarvis — local AI assistant (chat / voice)

Usage:
  node jarvis.mjs chat    # text conversation loop
  node jarvis.mjs voice   # push-to-talk voice loop
  node jarvis.mjs wake    # wake-word voice loop ("hey jarvis")
  node jarvis.mjs setup   # print setup instructions

Environment:
  JARVIS_BASE   Ollama base URL (default http://127.0.0.1:11434)
  JARVIS_MODEL  model name (default qwen3:8b)
  JARVIS_WHISPER_MODEL  whisper model path
  JARVIS_VOICE   macOS say voice (default Aman)
`;

async function handleUser(text, onToken) {
  const facts = getFacts();
  // a preferred name / form of address, e.g. boss
  const address = facts.find((f) => /^(boss|name|nickname|call_?me|address)$/i.test(f.key));
  const factText = facts.length
    ? `Things you know about the user:\n${facts.map((f) => `- ${f.key}: ${f.value}`).join('\n')}`
    : '';
  const systemContent = [SYSTEM_PROMPT(address ? address.value : 'the user'), factText].filter(Boolean).join('\n');
  const history = [{ role: 'system', content: systemContent }];
  for (const m of getRecentMessages(12)) history.push({ role: m.role, content: m.content });
  const res = await ask({ messages: [...history, { role: 'user', content: text }], onToken });
  addMessage('user', text);
  addMessage('assistant', res.text);
  return res.text;
}

async function chatLoop() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('Jarvis chat — type your message, Ctrl+D to exit.');
  while (true) {
    let line;
    try { line = await rl.question('> '); } catch { break; }
    if (!line || !line.trim()) continue;
    if (line.trim() === '.exit') break;
    // Stream the reply as it is generated.
    let streamed = false;
    const reply = await handleUser(line.trim(), (t) => {
      streamed = true;
      process.stdout.write(t);
    });
    if (streamed) console.log();
    else console.log(reply);
  }
}

async function voiceLoop() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log("Voice mode: press Enter to start recording, Enter again to stop.");
  console.log("After each utterance I'll transcribe it and reply out loud.");
  let rec = false;
  while (true) {
    let line;
    try { line = await rl.question('> '); } catch { break; }
    if (line && line.trim() === '.exit') break;
    if (!line || !line.trim()) {
      if (!rec) {
        console.log('Listening… press Enter to stop.');
        startRecording();
        rec = true;
      } else {
        stopRecording();
        rec = false;
        await new Promise((r) => setTimeout(r, 300));
        let transcript = '';
        try {
          transcript = await transcribe();
        } catch {
          transcript = '(transcription failed)';
        }
        if (transcript && transcript.trim()) {
          console.log(`You: ${transcript.trim()}`);
          const reply = await handleUser(transcript.trim());
          console.log(`Jarvis: ${reply}`);
          speak(reply);
        }
      }
    }
  }
}

// Wake-word mode: say "hey jarvis", then speak your command for a few seconds.
async function wakeLoop() {
  console.log(`Wake mode: say "hey jarvis", then speak your command (${Math.round(WAKE_RECORD_MS / 1000)}s). Ctrl+C to exit.`);
  let busy = false;
  let listener = null;
  let stopped = false;

  const onWake = async () => {
    if (busy) return;
    busy = true;
    try {
      // Keep the conversation going after the first command: listen for
      // follow-ups without the wake word, until the user stays silent.
      let attempt = 0;
      while (true) {
        attempt += 1;
        console.log(attempt === 1
          ? 'Heard the wake word - listening…'
          : 'Listening for a follow-up… (stay silent to stop)');
        startRecording();                              // record the command
        await new Promise((r) => setTimeout(r, WAKE_RECORD_MS));
        stopRecording();
        await new Promise((r) => setTimeout(r, 400));   // let the WAV finish
        if (!recordedSpeechDetected()) {
          if (attempt > 1) console.log('(no follow-up heard - say "hey jarvis" to talk again)');
          break;                                       // silence -> back to wake word
        }
        const transcript = (await transcribe()).trim();
        if (!transcript) break;
        console.log(`You: ${transcript}`);
        const reply = await handleUser(transcript);
        console.log(`Jarvis: ${reply}`);
        await speak(reply);                            // wait until it finishes talking
        await new Promise((r) => setTimeout(r, 500));   // small gap before listening again
      }
    } catch (e) {
      console.log(`error: ${e.message}`);
    }
    busy = false;
  };

  // (Re)start the listener; if it dies, bring it back automatically.
  const attach = () => {
    if (stopped) return;
    if (process.env.JARVIS_FAKE_WAKE === '1') {
      // dev aid: pretend the wake word was heard after 1 second
      listener = new EventEmitter();
      listener.kill = () => {};
      setTimeout(() => listener.emit('wake'), 1000);
    } else {
      listener = startWakeListener();
      if (!listener) {
        console.log('Wake listener not available (need whisper-stream). Use "voice" mode instead.');
        stopped = true;
        return;
      }
      listener.on('close', () => {
        if (stopped) return;
        console.log('Wake listener stopped - restarting in 1s…');
        setTimeout(attach, 1000);
      });
    }
    listener.on('wake', onWake);
  };
  attach();

  process.on('SIGINT', () => {
    stopped = true;
    try { listener?.kill(); } catch {}
    process.exit(0);
  });
  // Keep the process alive until Ctrl+C
  await new Promise(() => {});
}

const args = process.argv.slice(2);
if (args[0] === 'chat') await chatLoop();
else if (args[0] === 'voice') await voiceLoop();
else if (args[0] === 'wake') await wakeLoop();
else if (args[0] === 'setup') {
  console.log('Jarvis is not installed yet. Run the setup script:');
  console.log('  bash scripts/setup.sh');
} else {
  console.log(HELP);
}
