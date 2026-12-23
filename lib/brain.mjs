import { CONFIG } from './config.mjs';
import { toolSchemas, tools as toolsRegistry } from './tools.mjs';

// Talk to Ollama's native /api/chat endpoint (the /v1 one ignores think:false).
async function ollamaChat(payload) {
  const res = await fetch(`${CONFIG.base}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res;
}

// Read a streaming (NDJSON) response, calling onToken for each text piece.
async function readStream(res, onToken) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let content = '';
  const toolCalls = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const obj = JSON.parse(line);
      const msg = obj.message || {};
      if (msg.content) {
        content += msg.content;
        onToken(msg.content);
      }
      if (msg.tool_calls) toolCalls.push(...msg.tool_calls);
    }
  }
  const message = { role: 'assistant', content };
  if (toolCalls.length) message.tool_calls = toolCalls;
  return message;
}

async function complete(messages, tools, onToken) {
  const payload = {
    model: CONFIG.model,
    messages,
    tools: tools || undefined,
    stream: !!onToken,
    // false = answer directly instead of "thinking" first (much faster).
    // Re-enable with JARVIS_THINK=true.
    think: CONFIG.think,
    keep_alive: CONFIG.keepAlive, // how long the model stays in memory between messages
    options: { temperature: 0.2, num_predict: 800 },
  };
  const res = await ollamaChat(payload);
  if (onToken) return readStream(res, onToken);
  const data = await res.json();
  return data.message;
}

export async function ask({ messages, tools = toolSchemas, maxToolRounds = 6, onToken } = {}) {
  let msgs = [...messages];
  let usedTool = false;
  let nudged = false;
  for (let round = 0; round < maxToolRounds; round++) {
    const msg = await complete(msgs, tools, onToken);
    if (!msg) throw new Error('No message from model.');
    if (msg.content && (!msg.tool_calls || msg.tool_calls.length === 0)) {
      // Small models sometimes announce the next action instead of doing it
      // ("Now, let me open ..."). Nudge them once to actually call the tool.
      const pending = /let me|i will|i'll now|now,? (i'll|i will|let me)|opening/i.test(msg.content);
      if (usedTool && pending && !nudged) {
        nudged = true;
        msgs.push({ role: 'assistant', content: msg.content });
        msgs.push({ role: 'user', content: '(continue: call the tool for the remaining action now, or say it is done)' });
        continue;
      }
      return { text: msg.content.trim(), toolCalls: [] };
    }
    if (msg.tool_calls && msg.tool_calls.length) {
      usedTool = true;
      msgs.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
      for (const tc of msg.tool_calls) {
        const fn = tc.function || {};
        let args = {};
        try {
          args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments || '{}') : fn.arguments || {};
        } catch {}
        let result;
        try {
          if (process.env.JARVIS_DEBUG === '1') console.log(`[tool] ${fn.name}(${JSON.stringify(args)})`);
          result = await toolsRegistry[fn.name].execute(args);
        } catch (e) {
          result = `Tool ${fn.name} failed: ${e.message}`;
        }
        msgs.push({
          role: 'tool',
          tool_name: fn.name, // native API links results by tool name
          content: typeof result === 'string' ? result : JSON.stringify(result),
        });
      }
      continue;
    }
    return { text: msg.content || '(no text)', toolCalls: [] };
  }
  throw new Error('Too many tool rounds.');
}
