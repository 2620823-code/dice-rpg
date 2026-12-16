'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { io } = require('socket.io-client');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const serverFile = path.join(root, 'server.js');

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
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
      JWT_SECRET: 'local-socket-test-secret',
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
      if (response.ok) return { child, baseUrl };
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

async function api(baseUrl, route, body) {
  const response = await fetch(baseUrl + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const payload = await response.json();
  assert.equal(response.ok, true, 'API request failed: ' + JSON.stringify(payload));
  return payload;
}

function waitForEvent(socket, event) {
  return new Promise(resolve => socket.once(event, resolve));
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    socket.emit(event, payload, result => {
      if (result?.ok) resolve(result);
      else reject(new Error(result?.error || event + ' was rejected'));
    });
  });
}

async function connect(baseUrl, token) {
  const socket = io(baseUrl, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
    timeout: 5000
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

test('two authenticated clients synchronize a room, arena, readiness, and turn actions', { timeout: 20000 }, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dice-rpg-socket-'));
  let server;
  const clients = [];

  t.after(async () => {
    for (const client of clients) client.disconnect();
    if (server) await stopServer(server.child).catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  server = await startServer(dataDir);
  const alice = await api(server.baseUrl, '/api/signup', {
    id: 'socket_alice', password: 'socket-test-pass-1', name: 'Socket Alice'
  });
  const bob = await api(server.baseUrl, '/api/signup', {
    id: 'socket_bob', password: 'socket-test-pass-2', name: 'Socket Bob'
  });

  const host = await connect(server.baseUrl, alice.token);
  const guest = await connect(server.baseUrl, bob.token);
  clients.push(host, guest);

  const created = await emitAck(host, 'room:create', {});
  assert.match(created.room.code, /^[A-Z0-9]{7}$/);
  await emitAck(guest, 'room:join', { code: created.room.code });
  await emitAck(host, 'setup:start', {});

  const hostStageUpdate = waitForEvent(host, 'stage:update');
  const guestStageUpdate = waitForEvent(guest, 'stage:update');
  await emitAck(host, 'stage:select', { stage: 'desert' });
  const stages = await Promise.all([hostStageUpdate, guestStageUpdate]);
  assert.equal(stages[0].stage, 'desert');
  assert.equal(stages[1].stage, 'desert');

  const hostBattleStart = waitForEvent(host, 'battle:start');
  const guestBattleStart = waitForEvent(guest, 'battle:start');
  const character = { hp: 150, maxHp: 250, str: 20, int: 10, cls: 'test' };
  await emitAck(host, 'setup:ready', { character });
  await emitAck(guest, 'setup:ready', { character });
  const battles = await Promise.all([hostBattleStart, guestBattleStart]);
  assert.equal(battles[0].stage, 'desert');
  assert.equal(battles[1].stage, 'desert');

  const roundResult = waitForEvent(host, 'battle:round');
  await emitAck(host, 'battle:action', { key: 'basic_attack', name: '기본 공격', cost: 0 });
  await emitAck(guest, 'battle:action', { key: 'guard', name: '방어', cost: 0 });
  const round = await roundResult;
  assert.equal(round.actions.player.key, 'basic_attack');
  assert.equal(round.actions.enemy.key, 'guard');
});
