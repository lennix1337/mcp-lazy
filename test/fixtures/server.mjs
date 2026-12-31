import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const [log, marker] = process.argv.slice(2);
const record = value => appendFileSync(log, `${JSON.stringify(value)}\n`);
const send = message => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
let initializeAnswered = false;
let initialized = false;
let callback;
record({ pid: process.pid });

createInterface({ input: process.stdin }).on('line', line => {
  const message = JSON.parse(line);
  const { id, method, params } = message;
  const answer = result => send({ id, result });
  record(method ? { method, params } : { response: id });
  if (!method && callback?.id === id) {
    answer({ callback: message.result });
    callback = undefined;
    return;
  }
  const modern = process.env.MCP_LAZY_FIXTURE_MODERN && params?._meta?.['io.modelcontextprotocol/protocolVersion'];
  if (modern && method === 'server/discover') {
    answer({ resultType: 'complete', supportedVersions: [modern], capabilities: { tools: {} } });
  } else if (modern && method === 'tools/list') {
    answer({ resultType: 'complete', tools: [{ name: 'echo' }] });
  } else if (modern && method === 'tools/call') {
    answer({ resultType: 'complete', value: params.arguments.text });
  } else if (method === 'server/discover') {
    send({ id, error: { code: -32601, message: 'Unknown method' } });
  } else if (method === 'initialize') {
    const initializeDelayMs = Number(process.env.MCP_LAZY_FIXTURE_INITIALIZE_DELAY_MS ?? 0);
    const answerInitialize = () => {
      initializeAnswered = true;
      if (initializeDelayMs) record({ initializeAnswered });
      answer({
        protocolVersion: process.env.MCP_LAZY_FIXTURE_PROTOCOL ?? params.protocolVersion,
        serverInfo: { name: 'fake-mcp', version: process.env.MCP_LAZY_FIXTURE_VERSION ?? '1' },
        capabilities: { tools: {}, resources: {}, prompts: {} },
      });
    };
    if (initializeDelayMs) setTimeout(answerInitialize, initializeDelayMs);
    else answerInitialize();
  } else if (method === 'notifications/initialized') {
    if (!initializeAnswered) throw new Error('notifications/initialized received before the child sent its initialize reply');
    initialized = true;
  } else if (!initialized) {
    throw new Error('request received before the child handshake');
  } else if (method === 'tools/list') {
    answer({ tools: [{ name: `echo${process.env.MCP_LAZY_FIXTURE_VERSION ?? ''}`, inputSchema: { type: 'object', properties: { text: {} }, required: ['text'] } }] });
  } else if (method === 'resources/list') {
    answer({ resources: [{ name: 'fake', uri: 'test://fake' }] });
  } else if (method === 'prompts/list') {
    answer({ prompts: [{ name: 'fake' }] });
  } else if (method === 'tools/call') {
    if (params.crash) process.exit(7);
    if (params.hang) return;
    if (params.callback) {
      callback = { id };
      send({ method: 'notifications/message', params: { level: 'info', data: 'fixture' } });
      send({ id, method: 'roots/list' });
    } else {
      const descendant = params.descendant && spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }).pid;
      if (descendant) record({ descendant });
      setTimeout(() => answer({
        value: params.value, pid: process.pid, cwd: process.cwd(), env: process.env.MCP_LAZY_FIXTURE, marker,
        ...(descendant ? { descendant } : {}),
      }), params.delay ?? 0);
    }
  } else {
    send({ id, error: { code: -32601, message: 'Unknown method' } });
  }
});
