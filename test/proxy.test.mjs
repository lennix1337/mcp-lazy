import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const proxy = process.env.MCP_LAZY ?? fileURLToPath(new URL(`../build/mcp-lazy${process.platform === 'win32' ? '.exe' : ''}`, import.meta.url));
const server = fileURLToPath(new URL('./fixtures/server.mjs', import.meta.url));
const initParams = {
  protocolVersion: '2025-11-25',
  clientInfo: { name: 'fixture', version: '1' },
  capabilities: { roots: {} },
};
const options = { timeout: 8000 };

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'mcp-lazy-')));
  const log = join(home, 'server.jsonl');
  writeFileSync(log, '');
  const records = () => readFileSync(log, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line));
  const pids = () => records().flatMap(event => event.pid ? [event.pid] : []);
  const instances = [];
  t.after(async () => {
    await Promise.all(instances.map(instance => instance.close()));
    for (const { descendant } of records()) {
      if (descendant && running(descendant)) process.kill(descendant, 'SIGKILL');
    }
    rmSync(home, { recursive: true, force: true });
  });

  function run({ onDemand = false, idle = '10', marker = 'argument with spaces', protocol = initParams.protocolVersion, requestTimeout, initializeDelayMs = 0, version, modern = '' } = {}) {
    const flags = ['--idle-min', idle];
    if (onDemand) flags.push('--on-demand-tools');
    if (requestTimeout !== undefined) flags.push('--request-timeout-min', requestTimeout);
    const child = spawn(proxy, [...flags, '--', process.execPath, server, log, marker], {
      cwd: home,
      env: {
        ...process.env, HOME: home, USERPROFILE: home, NODE_OPTIONS: '', MCP_LAZY_FIXTURE: 'inherited',
        MCP_LAZY_FIXTURE_PROTOCOL: protocol, MCP_LAZY_FIXTURE_VERSION: version, MCP_LAZY_FIXTURE_INITIALIZE_DELAY_MS: String(initializeDelayMs),
        MCP_LAZY_FIXTURE_MODERN: modern,
      },
    });
    const closed = once(child, 'close');
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') throw error;
    });
    const send = message => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    const next = async () => {
      const line = await lines.next();
      if (line.done) {
        await closed;
        assert.fail(`proxy closed before replying: ${stderr}`);
      }
      return JSON.parse(line.value);
    };
    const request = (id, method, params) => send({ id, method, params });
    const instance = {
      send, next, request,
      async initialize() {
        request(1, 'initialize', initParams);
        const initialized = await next();
        assert.equal(initialized.id, 1);
        assert.equal(initialized.result?.protocolVersion, initParams.protocolVersion);
        send({ method: 'notifications/initialized' });
        return initialized.result;
      },
      close() {
        child.stdin.end();
        const kill = setTimeout(() => child.kill('SIGKILL'), 1000);
        return closed.finally(() => clearTimeout(kill));
      },
    };
    instances.push(instance);
    return instance;
  }

  async function warm() {
    const client = run();
    await client.initialize();
    for (const [index, kind] of ['tools', 'resources', 'prompts'].entries()) {
      client.request(index + 2, `${kind}/list`);
      assert.equal((await client.next()).result[kind][0].name, kind === 'tools' ? 'echo' : 'fake');
    }
    assert.deepEqual(await client.close(), [0, null]);
    assert.equal(pids().length, 1);
  }
  return { home, run, warm, records, pids };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return false;
  }
}

function running(pid) {
  if (!alive(pid)) return false;
  if (process.platform !== 'linux') return true;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const zombieState = 'Z';
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== zombieState;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
    return false;
  }
}

async function waitForExit(pid, isAlive = alive) {
  const deadline = Date.now() + 3000;
  while (isAlive(pid) && Date.now() < deadline) await delay(20);
  assert.equal(isAlive(pid), false, `fixture pid ${pid} is still alive`);
}

test('a cold start initializes the server and writes a reusable discovery cache', options, async t => {
  const f = fixture(t);
  await f.warm();
  const cacheDir = join(f.home, '.cache', 'mcp-lazy');
  const files = readdirSync(cacheDir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[a-f0-9]{64}\.json$/);
  assert.deepEqual(f.records().flatMap(event => event.method ?? []), [
    'initialize', 'notifications/initialized', 'tools/list', 'resources/list', 'prompts/list',
  ]);
  assert.deepEqual(f.records()[1].params, initParams);
  const differentArgs = f.run({ marker: 'different arguments' });
  await differentArgs.initialize();
  assert.equal(f.pids().length, 2, 'different real args must miss the cache');
});

const modernMeta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

test('2026-07-28 requests need no initialize, and discovery and lists are then cached', options, async t => {
  const f = fixture(t);
  for (const cold of [true, false]) {
    const client = f.run({ modern: '1' });
    client.request(1, 'server/discover', { _meta: modernMeta });
    assert.deepEqual((await client.next()).result.supportedVersions, ['2026-07-28']);
    client.request(2, 'tools/list', { _meta: modernMeta });
    assert.equal((await client.next()).result.tools[0].name, 'echo');
    if (cold) {
      client.request(3, 'tools/call', { name: 'echo', arguments: { text: 'no handshake' }, _meta: modernMeta });
      assert.equal((await client.next()).result.value, 'no handshake');
    }
    await client.close();
    assert.equal(f.pids().length, 1);
    assert.deepEqual(f.records().flatMap(event => event.method ?? []), ['server/discover', 'tools/list', 'tools/call']);
  }
});

test('an older server refuses server/discover, and the fallback then starts no child', options, async t => {
  const f = fixture(t);
  for (const cold of [true, false]) {
    const client = f.run();
    client.request(9, 'server/discover', { _meta: modernMeta });
    assert.equal((await client.next()).error?.code, -32601);
    await client.initialize();
    await client.close();
    assert.equal(f.pids().length, 2, cold ? 'one process for the probe, a fresh one for the session' : 'nothing new');
  }
});

test('cached initialize and advertised lists start no child', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run();
  assert.equal((await client.initialize()).serverInfo.name, 'fake-mcp');
  for (const [index, name] of ['tools', 'resources', 'prompts'].entries()) {
    const id = `list-${index}`;
    client.request(id, `${name}/list`, {});
    const reply = await client.next();
    assert.equal(reply.id, id);
    assert.equal(reply.result[name][0].name, name === 'tools' ? 'echo' : 'fake');
  }
  assert.deepEqual(await client.close(), [0, null]);
  assert.equal(f.pids().length, 1);
});

test('first call starts one child and forwards id, result, args, cwd and env', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run();
  await client.initialize();
  client.request('first', 'tools/call', { value: 'hello' });
  const response = await client.next();
  const pids = f.pids();
  assert.equal(pids.length, 2);
  assert.deepEqual(response, {
    jsonrpc: '2.0', id: 'first',
    result: { value: 'hello', pid: pids[1], cwd: f.home, env: 'inherited', marker: 'argument with spaces' },
  });
});

test('concurrent first calls share one child and preserve out-of-order ids', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run();
  await client.initialize();
  client.request(31, 'tools/call', { value: 'slow', delay: 100 });
  client.request('fast', 'tools/call', { value: 'fast' });
  const first = await client.next();
  const second = await client.next();
  assert.deepEqual([first.id, first.result.value, second.id, second.result.value], ['fast', 'fast', 31, 'slow']);
  assert.equal(first.result.pid, second.result.pid);
  assert.equal(f.pids().length, 2);
});

test('relays notifications and maps a server request whose id overlaps a call', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run();
  await client.initialize();
  client.request('caller', 'tools/call', { callback: true });
  assert.equal((await client.next()).method, 'notifications/message');
  const callback = await client.next();
  assert.equal(callback.method, 'roots/list');
  assert.notEqual(callback.id, 'caller');
  const result = { roots: [{ uri: 'file:///test' }] };
  client.send({ id: callback.id, result });
  assert.deepEqual(await client.next(), { jsonrpc: '2.0', id: 'caller', result: { callback: result } });
});

test('idle expiry waits for in-flight calls, kills the pid and allows respawn', options, async t => {
  const f = fixture(t);
  await f.warm();
  const idleMinutes = '0.005';
  const client = f.run({ idle: idleMinutes });
  await client.initialize();
  client.request(3, 'tools/call', { value: 'past idle', delay: 450, descendant: true });
  const first = await client.next();
  assert.equal(first.result?.value, 'past idle');
  assert.ok(first.result.descendant > 0);
  assert.equal(running(first.result.descendant), true);
  await waitForExit(first.result.pid);
  await waitForExit(first.result.descendant, running);
  client.request(4, 'tools/call', { value: 'after idle' });
  const second = await client.next();
  assert.equal(second.result.value, 'after idle');
  assert.notEqual(second.result.pid, first.result.pid);
  assert.equal(f.pids().length, 3);
});

test('a crash errors the call and only the next request spawns again, without replay', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run();
  await client.initialize();
  client.request('crash', 'tools/call', { crash: true });
  const failure = await client.next();
  assert.equal(failure.id, 'crash');
  assert.equal(failure.error?.code, -32000);
  assert.match(failure.error.message, /not replayed/i);
  assert.equal(f.pids().length, 2);
  client.request('next', 'tools/call', { value: 'new call' });
  assert.equal((await client.next()).result.value, 'new call');
  assert.equal(f.pids().length, 3);
  assert.deepEqual(f.records().filter(event => event.method === 'tools/call').map(event => event.params), [
    { crash: true }, { value: 'new call' },
  ]);
});

test('closing stdin kills the active child and exits the proxy', options, async t => {
  const f = fixture(t);
  const client = f.run();
  await client.initialize();
  client.request(3, 'tools/call', { value: 'alive' });
  const { result } = await client.next();
  assert.equal(alive(result.pid), true);
  assert.deepEqual(await client.close(), [0, null]);
  await waitForExit(result.pid);
});

test('rejects a duplicate in-flight client id without replacing the original request', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run();
  await client.initialize();
  client.request('same', 'tools/call', { value: 'original', delay: 200 });
  client.request('same', 'tools/call', { value: 'duplicate' });
  const rejected = await client.next();
  assert.equal(rejected.id, 'same');
  assert.equal(rejected.error?.code, -32600);
  const original = await client.next();
  assert.equal(original.id, 'same');
  assert.equal(original.result?.value, 'original');
  client.request('same', 'tools/call', { value: 'reused' });
  assert.equal((await client.next()).result?.value, 'reused');
  assert.deepEqual(f.records().filter(event => event.method === 'tools/call').map(event => event.params.value), ['original', 'reused']);
});

test('a protocol change requires reconnect and the new proxy uses the updated cache', options, async t => {
  const f = fixture(t);
  await f.warm();
  const protocol = '2025-06-18';
  const stale = f.run({ protocol });
  await stale.initialize();
  stale.request(2, 'tools/call', { value: 'must not run' });
  const failure = await stale.next();
  assert.equal(failure.id, 2);
  assert.equal(failure.error?.code, -32000);
  assert.match(failure.error.message, /reconnect/i);
  await waitForExit(f.pids()[1]);
  stale.request(3, 'tools/list');
  assert.deepEqual((await stale.next()).error, failure.error);
  await stale.close();
  assert.equal(f.pids().length, 2, 'the stale session must not start another child');

  const fresh = f.run({ protocol });
  fresh.request(1, 'initialize', initParams);
  assert.equal((await fresh.next()).result?.protocolVersion, protocol);
  assert.equal(f.pids().length, 2, 'the new session must read the updated cache before any spawn');
  fresh.send({ method: 'notifications/initialized' });
  fresh.request(2, 'tools/call', { value: 'after reconnect' });
  assert.equal((await fresh.next()).result?.value, 'after reconnect');
  assert.deepEqual(f.records().filter(event => event.method === 'tools/call').map(event => event.params.value), ['after reconnect']);
});

test('an updated server announces its new lists and replaces the cached ones', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run({ version: '2' });
  await client.initialize();
  client.request(2, 'tools/call', { value: 'wake' });
  const seen = [await client.next(), await client.next(), await client.next(), await client.next()];
  assert.deepEqual(seen.flatMap(message => message.method ?? []).sort(), ['prompts', 'resources', 'tools'].map(kind => `notifications/${kind}/list_changed`));
  assert.equal(seen.find(message => message.id === 2)?.result?.value, 'wake');
  client.request(3, 'tools/list');
  assert.equal((await client.next()).result.tools[0].name, 'echo2');
  await client.close();
  const later = f.run({ version: '2' });
  await later.initialize();
  later.request(2, 'tools/list');
  assert.equal((await later.next()).result.tools[0].name, 'echo2');
  assert.equal(f.pids().length, 2, 'the next session must read the new lists from the cache');
});

test('--on-demand-tools shows two tools, describes the real ones and runs them', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run({ onDemand: true });
  await client.initialize();
  const call = async (id, name, args) => {
    client.request(id, 'tools/call', { name, arguments: args });
    return (await client.next()).result;
  };
  client.request(2, 'tools/list');
  const { tools } = (await client.next()).result;
  assert.deepEqual(tools.map(tool => tool.name), ['describe_tools', 'call_tool']);
  assert.match(tools[0].description, /echo/);
  assert.match((await call(3, 'describe_tools', { names: ['echo'] })).content[0].text, /"inputSchema":\{"type":"object","properties":\{"text":\{\}\},"required":\["text"\]\}/);
  assert.equal((await call(4, 'call_tool', { name: 'nope', arguments: {} })).isError, true);
  const guess = await call(5, 'call_tool', { name: 'echo', arguments: {} });
  assert.equal(guess.isError, true);
  assert.match(guess.content[0].text, /"text" is required/);
  assert.match((await call(7, 'call_tool', { name: 'echo', arguments: { text: 'hi', txt: 1 } })).content[0].text, /no argument "txt"/);
  assert.equal(f.pids().length, 1, 'none of this may start the server');
  await call(6, 'call_tool', { name: 'echo', arguments: { text: 'hi' } });
  assert.deepEqual(f.records().at(-1).params, { name: 'echo', arguments: { text: 'hi' } });
});

test('an unanswered request times out, lets the child go idle, and is not replayed', options, async t => {
  const f = fixture(t);
  await f.warm();
  const client = f.run({ idle: '0.003', requestTimeout: '0.03' });
  await client.initialize();
  client.request('hang', 'tools/call', { hang: true });
  const failure = await client.next();
  assert.equal(failure.id, 'hang');
  assert.equal(failure.error?.code, -32000);
  assert.match(failure.error.message, /timed out.*not replayed/i);
  const pid = f.pids()[1];
  assert.ok(pid > 0);
  await waitForExit(pid);
  client.request('next', 'tools/call', { value: 'after timeout' });
  const response = await client.next();
  assert.equal(response.result?.value, 'after timeout', JSON.stringify(response));
  assert.notEqual(response.result.pid, pid);
  assert.deepEqual(f.records().filter(event => event.method === 'tools/call').map(event => event.params), [
    { hang: true }, { value: 'after timeout' },
  ]);
});

function handshakeOrder(records) {
  return records.flatMap(event => event.initializeAnswered ? ['initialize reply'] :
    ['initialize', 'notifications/initialized', 'tools/call'].includes(event.method) ? [event.method] : []);
}

const expectedHandshakeOrder = ['initialize', 'initialize reply', 'notifications/initialized', 'tools/call'];

test('cold initialize delivers a pipelined initialized notification only after the delayed child reply', options, async t => {
  const f = fixture(t);
  const client = f.run({ initializeDelayMs: 100 });
  client.request(1, 'initialize', initParams);
  client.send({ method: 'notifications/initialized' });
  assert.equal((await client.next()).result?.protocolVersion, initParams.protocolVersion);
  client.request(2, 'tools/call', { value: 'after init reply' });
  assert.equal((await client.next()).result?.value, 'after init reply');
  assert.deepEqual(handshakeOrder(f.records()), expectedHandshakeOrder);
});

test('cold initialize waits for a delayed child reply before handling a pipelined first call', options, async t => {
  const f = fixture(t);
  const client = f.run({ initializeDelayMs: 100 });
  client.request(1, 'initialize', initParams);
  client.send({ method: 'notifications/initialized' });
  client.request(2, 'tools/call', { value: 'pipelined' });
  const handshake = await client.next();
  assert.equal(handshake.id, 1, JSON.stringify(handshake));
  assert.equal(handshake.result?.protocolVersion, initParams.protocolVersion);
  const call = await client.next();
  assert.equal(call.id, 2);
  assert.equal(call.result?.value, 'pipelined');
  assert.deepEqual(handshakeOrder(f.records()), expectedHandshakeOrder);
});
