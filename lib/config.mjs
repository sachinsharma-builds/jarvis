import { homedir } from 'node:os';
import { join } from 'node:path';

export const CONFIG = {
  base: process.env.JARVIS_BASE || 'http://127.0.0.1:11434',
  model: process.env.JARVIS_MODEL || 'qwen3:8b',
  // How long Ollama keeps the model loaded after a reply (GPU stays warm).
  // Shorter = cooler laptop; longer = instant next reply.
  keepAlive: process.env.JARVIS_KEEP_ALIVE || '30m',
  // qwen3 "thinking" mode: off by default because it makes replies very slow.
  // Set JARVIS_THINK=true to let the model reason before answering.
  think: (process.env.JARVIS_THINK ?? 'false').trim().toLowerCase() === 'true',
  dbPath: process.env.JARVIS_DB || `${homedir()}/.jarvis/jarvis.db`,
  whisperModel: process.env.JARVIS_WHISPER_MODEL || join(homedir(), '.jarvis/models/whisper-turbo-q5.bin'),
  sayVoice: process.env.JARVIS_VOICE || 'Siri',
  micPath: process.env.JARVIS_MIC || join(homedir(), 'jarvis/bin/jarvis-mic'),
  // Neural TTS (Piper). If these exist, speak() uses Piper instead of `say`.
  piperBin: process.env.JARVIS_PIPER || join(homedir(), 'jarvis/.venv/bin/piper'),
  piperModel: process.env.JARVIS_PIPER_MODEL || join(homedir(), 'jarvis/models/en_US-ryan-high.onnx'),
};

export const SYSTEM_PROMPT = (userName) => `
You are Jarvis, the personal assistant for ${userName} on macOS.
Be concise and warm. You have access to tools. Call tools when the user asks for
information or an action. Never invent facts; use tools to check. After a tool
runs, answer in natural language. If a tool fails, tell the user what happened.

Tool rules: call at most one tool at a time unless several are independent.
Present results clearly. If the user asks something you cannot do, say so.
Do not use tools for pure chit-chat. Never claim an action succeeded unless
the tool actually ran and returned success. If the user asked for several
actions, keep calling tools until all of them are done - never say you will
do something without calling the tool for it.
Facts may include a preferred name or form of address (e.g. "boss", a nickname):
always address the user that way when talking to them. When the user asks what to
call them, answer with their preferred form of address from the facts - never
invent a name, and never confuse yourself with the user (you are Jarvis).
`;
