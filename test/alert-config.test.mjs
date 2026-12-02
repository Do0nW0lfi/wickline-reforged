// service/wickline-alerts.py reads its settings from a configuration file (command line > environment > file > default).
// Needs python3; skipped without. Run: node test/alert-config.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (spawnSync('python3', ['--version']).status !== 0) { console.log('  skip: no python3'); process.exit(0); }
const dir0 = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'service');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-cfg-'));
const conf = path.join(dir, 'conf');
fs.mkdirSync(conf);

// resolve() / read_config() directly
const py = (code, env = {}) => {
  const r = spawnSync('python3', ['-I', '-c', `import importlib.util,json,sys\ns=importlib.util.spec_from_file_location('w',${JSON.stringify(path.join(dir0, 'wickline-alerts.py'))});w=importlib.util.module_from_spec(s);s.loader.exec_module(w)\n${code}`], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env }, cwd: dir });
  return r;
};
const resolve = (file, argv = [], env = {}, body) => {
  if (body !== undefined) fs.writeFileSync(file, body);
  const r = py(`a,c=w.resolve(${JSON.stringify(argv)},${JSON.stringify(env)});print(json.dumps([a,c]))`);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};
const fails = (file, body, re, argv = []) => {
  fs.writeFileSync(file, body);
  const r = spawnSync('python3', ['-I', path.join(dir0, 'wickline-alerts.py'), '--config', file, '--port', '0', ...argv], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, re);
};
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${name}`); };

try {
  const f = path.join(conf, 'a.conf');
  ok('defaults without a file', () => {
    const [a] = resolve(f, [], {}, '');
    assert.equal(a.port, 8787); assert.equal(a.host, '127.0.0.1'); assert.equal(a.interval, 20); assert.equal(a.script, '');
  });

  ok('reads the file: with and without [service], comments, quotes, # inside a value, = inside a value', () => {
    const body = '# comment\n; another\n\nhost = 0.0.0.0\nport=9001\ntoken = "a#b=c"\ninterval = 2.5\n  script-timeout = 7\n';
    const [a, c] = resolve(f, ['--config', f], {}, body);
    assert.equal(c, f);
    assert.equal(a.host, '0.0.0.0'); assert.equal(a.port, 9001); assert.equal(a.token, 'a#b=c');
    assert.equal(a.script_timeout, 7); assert.equal(a.interval, 2.5);
    const [b] = resolve(f, ['--config', f], {}, '[service]\nport = 9002\n');
    assert.equal(b.port, 9002);
  });

  ok('relative paths are relative to the file, absolute ones stay', () => {
    const [a] = resolve(f, ['--config', f], {}, 'db = data/x.db\nscript = hooks/run.sh\nfake_prices = /abs/p.json\n');
    assert.equal(a.db, path.join(conf, 'data/x.db')); assert.equal(a.script, path.join(conf, 'hooks/run.sh')); assert.equal(a.fake_prices, '/abs/p.json');
  });

  ok('command line beats environment beats file beats default', () => {
    const body = 'port = 9001\nhost = 10.0.0.1\ninterval = 30\n';
    const [a] = resolve(f, ['--config', f, '--port', '9100'], { WICKLINE_ALERTS_PORT: '9200', WICKLINE_ALERTS_HOST: '10.0.0.2' }, body);
    assert.equal(a.port, 9100); assert.equal(a.host, '10.0.0.2'); assert.equal(a.interval, 30); assert.equal(a.script_timeout, 60);
  });

  ok('the file can come from WICKLINE_ALERTS_CONFIG', () => {
    fs.writeFileSync(f, 'port = 9333\n');
    const [a, c] = resolve(f, [], { WICKLINE_ALERTS_CONFIG: f });
    assert.equal(a.port, 9333); assert.equal(c, f);
  });

  ok('token_from_file only when the token really comes from the file', () => {
    assert.equal(resolve(f, ['--config', f], {}, 'token = x\n')[0].token_from_file, true);
    assert.equal(resolve(f, ['--config', f, '--token', 'y'], {}, 'token = x\n')[0].token_from_file, false);
    assert.equal(resolve(f, ['--config', f], {}, 'port = 1\n')[0].token_from_file, false);
  });

  ok('mistakes stop the start with exit code 2 and a message that names the file', () => {
    fails(f, 'prot = 1\n', /unknown setting 'prot'/);
    fails(f, 'port = abc\n', /port must be a whole number/);
    fails(f, 'port = 70000\n', /port must be between/);
    fails(f, 'interval = 0\n', /interval must be more than 0/);
    fails(f, 'port 8787\n', /conf/);
    fails(f, '[other]\nport = 1\n', /only heading allowed is \[service\]/);
    fails(f, 'port = 1\nport = 2\n', /port/);
    const r = spawnSync('python3', ['-I', path.join(dir0, 'wickline-alerts.py'), '--config', path.join(conf, 'missing.conf')], { encoding: 'utf8', cwd: dir });
    assert.equal(r.status, 2); assert.match(r.stderr, /cannot read .*missing\.conf/);
    const e = spawnSync('python3', ['-I', path.join(dir0, 'wickline-alerts.py')], { encoding: 'utf8', cwd: dir, env: { PATH: process.env.PATH, WICKLINE_ALERTS_PORT: 'x' } });
    assert.equal(e.status, 2); assert.match(e.stderr, /WICKLINE_ALERTS_PORT/);
  });

  // the whole service started from a file
  const started = (args, env = {}) => new Promise((resolve_, reject) => {
    const p = spawn('python3', ['-I', path.join(dir0, 'wickline-alerts.py'), ...args], { cwd: dir, env: { PATH: process.env.PATH, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; if (/price check every/.test(err)) setTimeout(() => resolve_({ p, err }), 50); });
    p.on('exit', (code) => reject(new Error(`exited ${code}: ${err}`)));
  });
  const stop = (s) => new Promise((r) => { s.p.removeAllListeners('exit'); s.p.on('exit', r); s.p.kill('SIGTERM'); });

  let svcRun = null;
  try {
    const prices = path.join(conf, 'prices.json');
    fs.writeFileSync(prices, '{"YAHOO:NVDA": 100}');
    const sc = path.join(conf, 'run.sh');
    fs.writeFileSync(sc, '#!/bin/sh\necho "$1|$2|$3" >> "$(dirname "$0")/ran.log"\n', { mode: 0o755 });
    const file = path.join(conf, 'svc.conf');
    fs.writeFileSync(file, 'host = 127.0.0.1\nport = 0\ndb = svc.db\ntoken = T0K\nscript = run.sh\ninterval = 0.2\nfake_prices = prices.json\n');
    fs.chmodSync(file, 0o644);
    svcRun = await started(['--config', file]);
    n++; console.log('  ok the service starts from the file, warns about a token in a readable file');
    assert.match(svcRun.err, /settings from .*svc\.conf/);
    assert.match(svcRun.err, /database .*conf\/svc\.db/);
    assert.match(svcRun.err, /script .*conf\/run\.sh/);
    assert.match(svcRun.err, /chmod 600 .*svc\.conf/);
    assert.ok(fs.existsSync(path.join(conf, 'svc.db')));
    const port = /http:\/\/127\.0\.0\.1:(\d+)\//.exec(svcRun.err)?.[1];
    assert.ok(port);
    // port 0 above is only for the test; the token from the file is required
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 401);
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`, { headers: { Authorization: 'Bearer T0K' } })).status, 200);
    await stop(svcRun); svcRun = null;
    fs.chmodSync(file, 0o600);
    svcRun = await started(['--config', file]);
    assert.doesNotMatch(svcRun.err, /chmod 600/);
    n++; console.log('  ok no warning for a private file');
  } finally { if (svcRun) await stop(svcRun); }
  console.log(`${n} passed`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
