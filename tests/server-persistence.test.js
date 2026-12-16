'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const serverFile = path.join(root, 'server.js');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function startServer(dataDir) {
  const port = await freePort();
  const child = spawn(process.execPath, [serverFile], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      DATA_DIR: dataDir,
      JWT_SECRET: 'local-test-secret-only',
      ALLOWED_ORIGINS: '*'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk.toString(); });
  child.stderr.on('data', chunk => { logs += chunk.toString(); });

  const baseUrl = 'http://127.0.0.1:' + port;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error('Server exited early:\n' + logs);
    try {
      const response = await fetch(baseUrl + '/health');
      if (response.ok) return { child, baseUrl, logs: () => logs };
    } catch {}
    await delay(100);
  }
  child.kill('SIGTERM');
  throw new Error('Server did not become healthy:\n' + logs);
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
}

async function api(baseUrl, route, { token, method = 'GET', body } = {}) {
  const response = await fetch(baseUrl + route, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: 'Bearer ' + token } : {})
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const payload = await response.json();
  assert.equal(response.ok, true, method + ' ' + route + ' failed: ' + JSON.stringify(payload));
  return payload;
}

test('accounts, friendships, and messages survive a server process restart', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dice-rpg-persistence-'));
  let running;

  t.after(async () => {
    if (running) await stopServer(running.child).catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  running = await startServer(dataDir);
  const health = await api(running.baseUrl, '/health');
  assert.equal(health.database, 'ok');
  assert.equal(health.storage.kind, 'ephemeral');

  const alice = await api(running.baseUrl, '/api/signup', {
    method: 'POST',
    body: { id: 'alice_test', password: 'test-password-123', name: 'Alice Test' }
  });
  const bob = await api(running.baseUrl, '/api/signup', {
    method: 'POST',
    body: { id: 'bob_test', password: 'test-password-456', name: 'Bob Test' }
  });

  const invite = await api(running.baseUrl, '/api/friends/code', { method: 'POST', token: alice.token });
  assert.match(invite.code, /^[A-Z0-9]{7}$/);
  await api(running.baseUrl, '/api/friends/add', {
    method: 'POST',
    token: bob.token,
    body: { code: invite.code }
  });

  const sent = await api(running.baseUrl, '/api/friends/bob_test/messages', {
    method: 'POST',
    token: alice.token,
    body: { body: 'hello\nworld' }
  });
  assert.equal(sent.message.body, 'hello world');

  await stopServer(running.child);
  running = await startServer(dataDir);

  const aliceAgain = await api(running.baseUrl, '/api/login', {
    method: 'POST',
    body: { id: 'alice_test', password: 'test-password-123' }
  });
  const bobAgain = await api(running.baseUrl, '/api/login', {
    method: 'POST',
    body: { id: 'bob_test', password: 'test-password-456' }
  });

  const aliceFriends = await api(running.baseUrl, '/api/friends', { token: aliceAgain.token });
  assert.deepEqual(aliceFriends.friends.map(friend => friend.id), ['bob_test']);

  const messages = await api(running.baseUrl, '/api/friends/alice_test/messages', { token: bobAgain.token });
  assert.equal(messages.messages.length, 1);
  assert.equal(messages.messages[0].senderId, 'alice_test');
  assert.equal(messages.messages[0].body, 'hello world');
});
