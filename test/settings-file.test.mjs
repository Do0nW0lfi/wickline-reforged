// Settings kept in a file: the path option, reading and writing, the server's /api/settings, and the page
// script that loads the file before the app starts and saves changes back. Run: node test/settings-file.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { cleanSettings, readSettings, resolveSettingsPath, writeSettings } from '../lib/settings-file.mjs';
import { startServer } from '../server.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wickline-settings-'));

await ok('resolveSettingsPath: option, env, quotes, folders, off', () => {
  assert.equal(resolveSettingsPath([], {}), null);
  assert.equal(resolveSettingsPath([], { WICKLINE_SETTINGS_FILE: '  ' }), null);
  assert.equal(resolveSettingsPath([], { WICKLINE_SETTINGS_FILE: '/data/w.json' }), path.resolve('/data/w.json'));
  assert.equal(resolveSettingsPath(['--settings', '/a/b.json'], { WICKLINE_SETTINGS_FILE: '/x.json' }), path.resolve('/a/b.json'), 'the option wins');
  assert.equal(resolveSettingsPath(['--settings=/a/c.json'], {}), path.resolve('/a/c.json'));
  assert.equal(resolveSettingsPath([], { WICKLINE_SETTINGS_FILE: '"/with space/w.json"' }), path.resolve('/with space/w.json'));
  assert.equal(resolveSettingsPath([], { WICKLINE_SETTINGS_FILE: '~/w.json' }), path.join(os.homedir(), 'w.json'));
  assert.equal(resolveSettingsPath([], { WICKLINE_SETTINGS_FILE: '/data/folder/' }), path.join(path.resolve('/data/folder'), 'wickline-settings.json'));
});

await ok('cleanSettings keeps only wickline.* strings', () => {
  assert.deepEqual(cleanSettings({ 'wickline.a': '1', 'other': '2', 'wickline.b': 3, 'wickline.c': null }), { 'wickline.a': '1' });
  assert.equal(cleanSettings(null), null);
  assert.equal(cleanSettings([]), null);
  assert.equal(cleanSettings('x'), null);
});

await ok('write then read; folders are created; no temp file is left', async () => {
  const file = path.join(dir, 'deep', 'er', 'w.json');
  assert.deepEqual(await readSettings(file), {}, 'no file yet');
  await writeSettings(file, { 'wickline.x': '"ä€"' });
  assert.deepEqual(await readSettings(file), { 'wickline.x': '"ä€"' });
  await Promise.all([writeSettings(file, { 'wickline.n': '1' }), writeSettings(file, { 'wickline.n': '2' }), writeSettings(file, { 'wickline.n': '3' })]);
  assert.deepEqual(await readSettings(file), { 'wickline.n': '3' }, 'writes run in order');
  assert.deepEqual((await fs.readdir(path.dirname(file))).sort(), ['w.json']);
});

await ok('a damaged or foreign file is reported, an empty one is fine, a BOM is ignored', async () => {
  const bad = path.join(dir, 'bad.json');
  await fs.writeFile(bad, '{ not json');
  await assert.rejects(readSettings(bad));
  await fs.writeFile(bad, '[1,2]');
  await assert.rejects(readSettings(bad));
  await fs.writeFile(bad, '');
  assert.deepEqual(await readSettings(bad), {});
  await fs.writeFile(bad, '﻿{"wickline.a":"1"}');
  assert.deepEqual(await readSettings(bad), { 'wickline.a': '1' });
});

// --- the server ---------------------------------------------------------------------------------
const file = path.join(dir, 'server.json');
const { server, port } = await startServer({ port: 0, host: '127.0.0.1', settingsFile: file });
const base = `http://127.0.0.1:${port}`;
const H = { 'X-Wickline': '1', 'Content-Type': 'application/json' };
const post = (body, headers = H) => fetch(`${base}/api/settings`, { method: 'POST', headers, body: JSON.stringify(body) });

await ok('server: GET and POST /api/settings round-trip through the file', async () => {
  let j = await (await fetch(`${base}/api/settings`, { headers: H })).json();
  assert.equal(j.enabled, true);
  assert.equal(j.file, file);
  assert.deepEqual(j.data, {});
  const r = await post({ data: { 'wickline.watchlist': '["A"]', 'evil': 'x' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), null, 'no open CORS');
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { 'wickline.watchlist': '["A"]' });
  j = await (await fetch(`${base}/api/settings`, { headers: H })).json();
  assert.deepEqual(j.data, { 'wickline.watchlist': '["A"]' });
});

await ok('server: only Wickline\'s own page may use it', async () => {
  assert.equal((await fetch(`${base}/api/settings`)).status, 403, 'no X-Wickline header');
  assert.equal((await post({ data: {} }, { 'Content-Type': 'application/json' })).status, 403);
  assert.equal((await post({ data: {} }, { ...H, Origin: 'https://evil.example' })).status, 403, 'another origin');
  assert.equal((await post({ data: {} }, { ...H, Origin: base })).status, 200, 'its own origin');
  assert.equal((await post({ data: 'nope' })).status, 400);
  const raw = await fetch(`${base}/api/settings`, { method: 'POST', headers: H, body: '{broken' });
  assert.equal(raw.status, 400);
  assert.equal((await fetch(`${base}/api/settings`, { method: 'PUT', headers: H, body: '{}' })).status, 405);
});

await ok('server: an unreadable file is reported and not overwritten by a GET', async () => {
  await fs.writeFile(file, '{ broken');
  const j = await (await fetch(`${base}/api/settings`, { headers: H })).json();
  assert.equal(j.enabled, true);
  assert.ok(j.error && !j.data);
  assert.equal(await fs.readFile(file, 'utf8'), '{ broken');
});
await new Promise((r) => server.close(r));

await ok('server: without a settings file the feature is off', async () => {
  const s = await startServer({ port: 0, host: '127.0.0.1' });
  const j = await (await fetch(`http://127.0.0.1:${s.port}/api/settings`, { headers: H })).json();
  assert.deepEqual(j, { enabled: false });
  await new Promise((r) => s.server.close(r));
});

// --- the page script -----------------------------------------------------------------------------
const script = await fs.readFile(new URL('../public/js/settings-sync.js', import.meta.url), 'utf8');

function page({ answer, status = 200, entries = {} }) {
  const mem = new Map(Object.entries(entries));
  class FakeStorage {
    get length() { return mem.size; }
    key(i) { return [...mem.keys()][i] ?? null; }
    getItem(k) { return mem.has(k) ? mem.get(k) : null; }
    setItem(k, v) { mem.set(k, String(v)); }
    removeItem(k) { mem.delete(k); }
    clear() { mem.clear(); }
  }
  const localStorage = new FakeStorage();
  const sent = [];
  const timers = [];
  const listeners = {};
  const win = {
    localStorage,
    sessionStorage: new FakeStorage(),
    addEventListener: (t, f) => { listeners[t] = f; },
  };
  const ctx = {
    window: win, Storage: FakeStorage, console,
    XMLHttpRequest: class { open() {} setRequestHeader() {} send() { this.status = status; this.responseText = JSON.stringify(answer); } },
    fetch: (url, init) => { sent.push({ url, body: JSON.parse(init.body), headers: init.headers }); return Promise.resolve({ ok: true }); },
    location: { search: '', reload() {} },
    setInterval: () => 0,
    setTimeout: (f) => { timers.push(f); return timers.length; },
    clearTimeout: (id) => { timers[id - 1] = null; },
    document: { addEventListener() {}, visibilityState: 'visible' },
  };
  vm.runInNewContext(script, ctx);
  const runTimers = () => { while (timers.length) timers.shift()?.(); };
  return { mem, localStorage, sent, runTimers, listeners };
}

await ok('page: a saved file replaces the browser\'s wickline.* entries, other keys stay', () => {
  const p = page({
    answer: { enabled: true, data: { 'wickline.theme': '"light"', 'wickline.watchlist': '["B"]' } },
    entries: { 'wickline.theme': '"dark"', 'wickline.old': '1', 'unrelated': 'keep' },
  });
  assert.equal(p.mem.get('wickline.theme'), '"light"');
  assert.equal(p.mem.get('wickline.watchlist'), '["B"]');
  assert.equal(p.mem.has('wickline.old'), false);
  assert.equal(p.mem.get('unrelated'), 'keep');
  p.runTimers();
  assert.equal(p.sent.length, 0, 'nothing to send: browser and file agree');
});

await ok('page: an empty file receives what the browser already has', () => {
  const p = page({ answer: { enabled: true, data: {} }, entries: { 'wickline.theme': '"dark"', 'unrelated': 'x' } });
  assert.equal(p.sent.length, 1);
  assert.deepEqual(p.sent[0].body, { set: { 'wickline.theme': '"dark"' }, remove: [] });
  assert.equal(p.sent[0].headers['X-Wickline'], '1');
  assert.equal(p.sent[0].url, 'api/settings');
});

const tick = () => new Promise((r) => setImmediate(r));
await ok('page: changes are saved after a pause, once, and only for wickline.* keys', async () => {
  const p = page({ answer: { enabled: true, data: { 'wickline.a': '1' } } });
  p.localStorage.setItem('unrelated', 'x');
  p.runTimers();
  assert.equal(p.sent.length, 0, 'not ours');
  p.localStorage.setItem('wickline.a', '2');
  p.localStorage.setItem('wickline.b', '3');
  p.localStorage.removeItem('wickline.a');
  assert.equal(p.sent.length, 0, 'waits for the pause');
  p.runTimers();
  assert.equal(p.sent.length, 1);
  assert.deepEqual(p.sent[0].body, { set: { 'wickline.b': '3' }, remove: ['wickline.a'] }, 'only what changed');
  await tick();
  p.localStorage.setItem('wickline.b', '3');
  p.runTimers();
  assert.equal(p.sent.length, 1, 'unchanged: nothing sent');
  p.listeners.pagehide?.();
});

await ok('page: no server, no settings file, or an unreadable file: nothing is touched', async () => {
  for (const args of [{ answer: null, status: 404 }, { answer: { enabled: false } }, { answer: { enabled: true, error: 'broken' } }]) {
    const p = page({ ...args, entries: { 'wickline.a': '1' } });
    p.localStorage.setItem('wickline.a', '2');
    p.runTimers();
    assert.equal(p.sent.length, 0);
    assert.equal(p.mem.get('wickline.a'), '2');
  }
});

await fs.rm(dir, { recursive: true, force: true });
console.log(`settings-file: ${n} checks passed`);
