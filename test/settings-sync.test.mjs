// A settings file that several computers share (a cloud folder): only changes are written, other computers' changes are
// kept and taken over, settings of one computer stay out. Server side (lib/settings-file.mjs, /api/settings) and the
// page script (public/js/settings-sync.js) with two pages against one file. Run: node test/settings-sync.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { DEVICE_KEYS, isDeviceKey, readSettingsFile, updateSettings, versionOf, writeSettings } from '../lib/settings-file.mjs';
import { startServer } from '../server.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wickline-sync-'));
const file = path.join(dir, 'shared.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await ok('updateSettings changes only the given entries and keeps the others', async () => {
  await writeSettings(file, { 'wickline.a': '1', 'wickline.b': '2' });
  const r = await updateSettings(file, { set: { 'wickline.b': '3', 'wickline.c': '4' }, remove: ['wickline.a'] });
  const got = await readSettingsFile(file);
  assert.deepEqual(got.data, { 'wickline.b': '3', 'wickline.c': '4' });
  assert.equal(got.version, r.version);
});

await ok('updateSettings keeps what another computer wrote meanwhile (the file is read again each time)', async () => {
  await Promise.all([updateSettings(file, { set: { 'wickline.x': '1' } }), updateSettings(file, { set: { 'wickline.y': '2' } })]);
  await writeSettings(file, { ...(await readSettingsFile(file)).data, 'wickline.other': 'pc2' }); // "another computer" writes a whole file
  await updateSettings(file, { set: { 'wickline.z': '3' } });
  assert.deepEqual((await readSettingsFile(file)).data, { 'wickline.b': '3', 'wickline.c': '4', 'wickline.x': '1', 'wickline.y': '2', 'wickline.other': 'pc2', 'wickline.z': '3' });
});

await ok('updateSettings: device settings and foreign keys are refused, nothing is written when nothing changes', async () => {
  const before = await fs.stat(file);
  await sleep(20);
  const r = await updateSettings(file, { set: { 'wickline.layoutSizes': '[1]', 'wickline.workspace': '{}', other: 'x', 'wickline.c': '4' }, remove: ['wickline.sideWidth', 5] });
  assert.equal((await fs.stat(file)).mtimeMs, before.mtimeMs, 'untouched');
  assert.equal(r.version, versionOf(await fs.readFile(file, 'utf8')));
  assert.ok(isDeviceKey('wickline.workspace') && isDeviceKey('wickline.layoutSizes') && !isDeviceKey('wickline.watchlists') && !isDeviceKey('wickline.drawings.BINANCE:BTCUSDT'));
  assert.ok(DEVICE_KEYS.includes('sideWidth'));
});

await ok('updateSettings: an unreadable file is left alone', async () => {
  const bad = path.join(dir, 'bad.json');
  await fs.writeFile(bad, '{ broken');
  await assert.rejects(updateSettings(bad, { set: { 'wickline.a': '1' } }));
  assert.equal(await fs.readFile(bad, 'utf8'), '{ broken');
  assert.deepEqual((await fs.readdir(dir)).filter((f) => f.endsWith('.tmp')), [], 'no temporary file is left');
});

// --- the server ----------------------------------------------------------------------------------------------
await writeSettings(file, { 'wickline.theme': '"dark"' });
const { server, port } = await startServer({ port: 0, host: '127.0.0.1', settingsFile: file });
const base = `http://127.0.0.1:${port}`;
const H = { 'X-Wickline': '1', 'Content-Type': 'application/json' };
const post = (body) => fetch(`${base}/api/settings`, { method: 'POST', headers: H, body: JSON.stringify(body) });
const get = (q = '') => fetch(`${base}/api/settings${q}`, { headers: H }).then((r) => r.json());

await ok('server: GET has the version and the device settings; the same version asks for nothing new', async () => {
  const j = await get();
  assert.deepEqual(j.data, { 'wickline.theme': '"dark"' });
  assert.ok(j.version && j.local.includes('workspace'));
  assert.deepEqual(await get(`?version=${j.version}`), { enabled: true, file, version: j.version, unchanged: true });
  assert.equal((await get('?version=old')).data['wickline.theme'], '"dark"');
});

await ok('server: POST { set, remove } merges, answers the new version, refuses odd bodies; the old { data } still replaces', async () => {
  const r = await (await post({ set: { 'wickline.a': '1' }, remove: ['wickline.theme'] })).json();
  assert.equal(r.ok, true);
  assert.deepEqual((await get()).data, { 'wickline.a': '1' });
  assert.equal(r.version, (await get()).version);
  assert.equal((await post({ set: 5 })).status, 400);
  assert.equal((await post({ remove: 'x' })).status, 400);
  assert.equal((await post({ data: { 'wickline.only': '1' } })).status, 200);
  assert.deepEqual((await get()).data, { 'wickline.only': '1' });
});

// --- two pages ------------------------------------------------------------------------------------------------
const script = await fs.readFile(new URL('../public/js/settings-sync.js', import.meta.url), 'utf8');

/** A page (one computer) running the sync script against the server. Resolves once the script has started. */
async function openPage(entries = {}, search = '') {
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
  const session = new Map();
  const listeners = {};
  const timers = [];
  let intervalFn = null;
  const p = { mem, localStorage, reloads: 0, posts: [], busy: () => { p.lastActivity = 0; } };
  const win = {
    localStorage,
    sessionStorage: { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)) },
    addEventListener: (t, f) => { (listeners[t] ||= []).push(f); },
  };
  const answer = await get();   // what the synchronous request at the start gets
  const ctx = {
    window: win, Storage: FakeStorage, console, JSON, Date, Object, Array, Number, String, Promise, encodeURIComponent,
    XMLHttpRequest: class { open() {} setRequestHeader() {} send() { this.status = 200; this.responseText = JSON.stringify(answer); } },
    fetch: (url, init) => {
      if (init?.method === 'POST') p.posts.push(JSON.parse(init.body));
      return fetch(`${base}/${url}`, init);
    },
    location: { search, reload() { p.reloads++; } },
    setInterval: (f) => { intervalFn = f; return 1; },
    setTimeout: (f) => { timers.push(f); return timers.length; },
    clearTimeout: (id) => { timers[id - 1] = null; },
    document: { addEventListener: (t, f) => { (listeners[t] ||= []).push(f); }, visibilityState: 'visible' },
  };
  vm.runInNewContext(script, ctx);
  p.document = ctx.document;
  p.run = () => { while (timers.length) timers.shift()?.(); };
  p.save = async () => { p.run(); await sleep(60); };                      // the pause is over: send
  p.check = async () => { intervalFn(); await sleep(80); p.run(); await sleep(20); };    // the 20 seconds are over: look at the file
  p.fire = (t) => (listeners[t] || []).forEach((f) => f());
  return p;
}
const readFile = async () => (await readSettingsFile(file)).data;

await ok('two computers: a change on one is written alone and the other keeps its own change', async () => {
  await writeSettings(file, { 'wickline.theme': '"dark"', 'wickline.watchlist': '["A"]' });
  const A = await openPage({}), B = await openPage({});
  assert.equal(A.mem.get('wickline.theme'), '"dark"'); assert.equal(B.mem.get('wickline.watchlist'), '["A"]');
  A.localStorage.setItem('wickline.theme', '"light"');            // A changes the theme ...
  B.localStorage.setItem('wickline.flags', '{"X":"red"}');         // ... B a flag, while A's change is still on its way
  await B.save(); await A.save();
  assert.deepEqual(A.posts.at(-1), { set: { 'wickline.theme': '"light"' }, remove: [] }, 'A sends only its theme');
  assert.deepEqual(B.posts.at(-1), { set: { 'wickline.flags': '{"X":"red"}' }, remove: [] });
  assert.deepEqual(await readFile(), { 'wickline.theme': '"light"', 'wickline.watchlist': '["A"]', 'wickline.flags': '{"X":"red"}' }, 'nothing was overwritten');
});

await ok('each takes what the other changed, and reloads when its user is not busy', async () => {
  const A = await openPage({}), B = await openPage({});
  A.localStorage.setItem('wickline.watchlist', '["A","B"]');
  A.localStorage.removeItem('wickline.flags');
  await A.save();
  await B.check();
  assert.equal(B.mem.get('wickline.watchlist'), '["A","B"]'); assert.equal(B.mem.has('wickline.flags'), false);
  assert.equal(B.reloads, 0, 'a moment ago it was used: waits');
  await sleep(10);
  B.fire('visibilitychange');                                        // still visible
  assert.equal(B.reloads, 0);
});

await ok('a visible page that was idle reloads, and not twice in a row', async () => {
  const A = await openPage({}), B = await openPage({});
  A.localStorage.setItem('wickline.theme', '"dark"');
  await A.save();
  await sleep(3100);                                                  // B has been idle for more than 3 seconds
  await B.check();
  await sleep(1100);
  B.run();
  assert.equal(B.reloads, 1);
  assert.equal(B.mem.get('wickline.theme'), '"dark"');
  // not a second time right away
  A.localStorage.setItem('wickline.theme', '"light"');
  await A.save();
  await sleep(3100);
  await B.check(); await sleep(1100); B.run();
  assert.equal(B.reloads, 1, 'twice within 30 seconds would be a loop between two computers');
  assert.equal(B.mem.get('wickline.theme'), '"light"', 'the setting is taken over all the same');
});

await ok('a hidden page (minimised, another tab) reloads at once', async () => {
  const A = await openPage({}), B = await openPage({});
  A.localStorage.setItem('wickline.theme', '"hidden"');
  await A.save();
  B.document.visibilityState = 'hidden';
  await B.check();
  assert.equal(B.reloads, 1);
});

await ok('a setting changed here and not sent yet wins over the other computer\'s change', async () => {
  const A = await openPage({}), B = await openPage({});
  A.localStorage.setItem('wickline.theme', '"A"');
  await A.save();
  B.localStorage.setItem('wickline.theme', '"B"');                   // B changed it too, its save is still waiting
  await B.check();
  assert.equal(B.mem.get('wickline.theme'), '"B"');
  await B.save();
  assert.equal((await readFile())['wickline.theme'], '"B"');
});

await ok('settings of one computer stay out of the file and are not taken over', async () => {
  const A = await openPage({ 'wickline.workspace': '{"mine":1}', 'wickline.sideWidth': '400' }), B = await openPage({ 'wickline.workspace': '{"B":1}' });
  A.localStorage.setItem('wickline.sideWidth', '500');
  A.localStorage.setItem('wickline.layoutSizes', '[1,2]');
  A.localStorage.setItem('wickline.newKey', '1');
  await A.save();
  assert.deepEqual(A.posts.at(-1), { set: { 'wickline.newKey': '1' }, remove: [] });
  const f = await readFile();
  assert.equal('wickline.sideWidth' in f || 'wickline.layoutSizes' in f || 'wickline.workspace' in f, false);
  await B.check();
  assert.equal(B.mem.get('wickline.workspace'), '{"B":1}'); assert.equal(B.mem.has('wickline.sideWidth'), false);
  assert.equal(B.mem.get('wickline.newKey'), '1');
});

await ok('with an alert service the alerts stay out of the file; without one they are shared', async () => {
  const hook = JSON.stringify({ url: 'http://pi:8787/alerts', token: 't' });
  const A = await openPage({ 'wickline.alertHook': hook, 'wickline.alerts': '[{"id":"x"}]' });
  await A.save();
  assert.equal('wickline.alerts' in await readFile(), false);
  const B = await openPage({});          // no service on this one
  B.localStorage.setItem('wickline.alerts', '[{"id":"y"}]');
  await B.save();
  assert.equal((await readFile())['wickline.alerts'], '[{"id":"y"}]');
  const C = await openPage({});
  assert.equal(C.mem.get('wickline.alerts'), '[{"id":"y"}]', 'shared through the file');
  // now the service is set up on C: its alerts are no longer touched by the file
  C.localStorage.setItem('wickline.alertHook', hook);
  C.localStorage.setItem('wickline.alerts', '[{"id":"mine"}]');
  await C.save();
  await B.localStorage.setItem('wickline.alerts', '[{"id":"later"}]'); await B.save();
  await C.check();
  assert.equal(C.mem.get('wickline.alerts'), '[{"id":"mine"}]');
});

await ok('a computer that deletes a setting deletes it for the others, not other computers\' new ones', async () => {
  await writeSettings(file, { 'wickline.k1': '1', 'wickline.k2': '2' });
  const A = await openPage({}), B = await openPage({});
  A.localStorage.removeItem('wickline.k1');
  B.localStorage.setItem('wickline.k3', '3');
  await A.save(); await B.save();
  assert.deepEqual(await readFile(), { 'wickline.k2': '2', 'wickline.k3': '3' });
  await A.check(); await B.check();
  assert.deepEqual([...A.mem.keys()].sort(), ['wickline.k2', 'wickline.k3']); assert.deepEqual([...B.mem.keys()].sort(), ['wickline.k2', 'wickline.k3']);
});

await ok('pop-out windows write but do not look for changes', async () => {
  const P = await openPage({}, '?popout=1');
  P.localStorage.setItem('wickline.pop', '1');
  await P.save();
  assert.equal((await readFile())['wickline.pop'], '1');
});

await new Promise((r) => server.close(r));
await fs.rm(dir, { recursive: true, force: true });
console.log(`settings-sync: ${n} checks passed`);
process.exit(0);
