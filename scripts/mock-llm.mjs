// Minimal mock of Ollama's native /api/chat for testing the tool loop.
import http from 'node:http';

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const payload = JSON.parse(body || '{}');
    const lastMsg = payload.messages?.slice(-1)?.[0] || {};
    const last = (lastMsg.role === 'user' ? lastMsg.content : '') || '';
    if (last.includes('what time')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        message: { role: 'assistant', content: '', tool_calls: [
          { function: { name: 'get_time', arguments: {} } }
        ]},
      }));
      return;
    }
    if (last.includes('boss')) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        message: { role: 'assistant', content: '', tool_calls: [
          { function: { name: 'remember', arguments: { key: 'boss', value: 'Someone' } } }
        ]},
      }));
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ message: { role: 'assistant', content: 'The time is 12:00 UTC.' } }));
  });
});
server.listen(0, '127.0.0.1', () => {
  console.log(server.address().port);
});
