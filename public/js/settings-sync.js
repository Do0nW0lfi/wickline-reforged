// Keeps Wickline's settings in a file when the server has one configured (WICKLINE_SETTINGS_FILE or
// `--settings <file>`), also a file that several computers share (a cloud folder). A plain script that runs first,
// before any module reads localStorage:
//   1. asks the server for the file (a synchronous request, so the app starts with the saved data);
//   2. file has data → it replaces the browser's wickline.* entries; file empty or missing → the browser's current
//      entries are written to it (so existing settings move over);
//   3. from then on a change of a wickline.* key sends just what changed (not a snapshot of everything), so what
//      another computer changed meanwhile stays in the file;
//   4. every 20 seconds, and when the window comes back, it looks whether another computer changed the file; if so,
//      it takes those changes (a setting you changed here and haven't sent yet wins) and reloads the page when you
//      aren't busy.
// Settings of one computer (window and panel sizes, the open charts, caches: the server's DEVICE_KEYS) stay out, and so
// do the alerts while an alert service holds them. Without a server, or without a settings file on it, nothing
// happens. A file the server can't read is left alone. A separate file because the page's Content-Security-Policy
// allows no inline scripts.
(function () {
  var PREFIX = 'wickline.';
  var ls;
  try { ls = window.localStorage; ls.length; } catch (e) { return; }

  var answer = null;
  try {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', 'api/settings', false);
    xhr.setRequestHeader('X-Wickline', '1');
    xhr.send();
    if (xhr.status === 200) answer = JSON.parse(xhr.responseText);
  } catch (e) { /* static site, or no server */ }
  if (!answer || !answer.enabled || answer.error) return;

  var HEADERS = { 'Content-Type': 'application/json', 'X-Wickline': '1' };
  var DEVICE = {};
  (answer.local || []).forEach(function (k) { DEVICE[PREFIX + k] = true; });
  var data = answer.data || {};
  var version = answer.version || '';
  var POPOUT = /[?&]popout=1\b/.test(location.search || '');

  /** The alerts live in the alert service when one is set (Settings): then they aren't kept in the file. */
  function hasService() {
    try {
      var h = JSON.parse(ls.getItem(PREFIX + 'alertHook'));
      return !!(h && h.url && String(h.url).trim());
    } catch (e) { return false; }
  }
  function isLocal(k) {
    if (DEVICE[k]) return true;
    return (k === PREFIX + 'alerts' || k === PREFIX + 'alertsDeleted') && hasService();
  }
  /** What the browser holds of the settings that are kept in the file. */
  function mine() {
    var o = {};
    for (var i = 0; i < ls.length; i++) {
      var k = ls.key(i);
      if (k && k.indexOf(PREFIX) === 0 && !isLocal(k)) o[k] = ls.getItem(k);
    }
    return o;
  }
  var has = Object.prototype.hasOwnProperty;

  // what the file holds of them, as far as this page knows: the start of every comparison
  var base = {};
  var fileKeys = Object.keys(data);
  if (has.call(data, PREFIX + 'alertHook')) { // first, it decides whether the alerts belong here
    if (ls.getItem(PREFIX + 'alertHook') !== data[PREFIX + 'alertHook']) ls.setItem(PREFIX + 'alertHook', data[PREFIX + 'alertHook']);
  }
  var shared = fileKeys.filter(function (k) { return !isLocal(k); });
  if (shared.length) {
    var local = mine();
    for (var k in local) if (!has.call(data, k)) ls.removeItem(k);
    shared.forEach(function (key) {
      base[key] = data[key];
      if (local[key] !== data[key]) ls.setItem(key, data[key]);
    });
  }

  function diff() {
    var cur = mine(), set = {}, remove = [], any = false, key;
    for (key in base) if (isLocal(key)) delete base[key]; // became a local one (an alert service was set)
    for (key in cur) if (!has.call(base, key) || base[key] !== cur[key]) { set[key] = cur[key]; any = true; }
    for (key in base) if (!has.call(cur, key)) { remove.push(key); any = true; }
    return any ? { set: set, remove: remove } : null;
  }

  var timer = null, inflight = false, again = false;
  function schedule() { if (!timer) timer = setTimeout(flush, 400); }
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (inflight) { again = true; return; }
    var d = diff();
    if (!d) return;
    inflight = true;
    var body = JSON.stringify(d);
    var done = function () { inflight = false; if (again) { again = false; schedule(); } };
    try {
      fetch('api/settings', {
        method: 'POST', headers: HEADERS, body: body,
        keepalive: body.length < 60000, // lets a small save finish while the page closes
      }).then(function (r) { return r.ok; }, function () { return false; }).then(function (ok) {
        if (ok) { // the file has these now (the version is not taken: it may hold other computers' changes too)
          for (var key in d.set) base[key] = d.set[key];
          d.remove.forEach(function (x) { delete base[x]; });
        }
        done();
      });
    } catch (e) { done(); }
  }

  // --- changes made on another computer -------------------------------------------------------------
  var lastActivity = Date.now(), reloadWanted = false;
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(function (t) {
    window.addEventListener(t, function () { lastActivity = Date.now(); }, true);
  });
  function reload() {
    try {
      // not twice in a row: two computers writing the same setting must not send each other round in circles
      var last = Number(window.sessionStorage.getItem(PREFIX + 'syncReload')) || 0;
      if (Date.now() - last < 30000) { reloadWanted = false; return; }
      window.sessionStorage.setItem(PREFIX + 'syncReload', String(Date.now()));
    } catch (e) { /* no session storage: go ahead */ }
    flush();
    location.reload();
  }
  function maybeReload() {
    if (!reloadWanted) return;
    if (document.visibilityState === 'hidden' || Date.now() - lastActivity > 3000) reload();
    else setTimeout(maybeReload, 1000);
  }

  /** The file's current contents: take what another computer changed, leave what is changed here and not sent yet. */
  function receive(file) {
    var remote = {}, key, changed = false;
    for (key in file) if (!isLocal(key)) remote[key] = file[key];
    for (key in base) if (isLocal(key)) delete base[key];
    var cur = mine();
    var dirty = function (x) { return (has.call(cur, x) ? cur[x] : undefined) !== (has.call(base, x) ? base[x] : undefined); };
    for (key in remote) {
      if (has.call(base, key) && base[key] === remote[key]) continue;
      if (dirty(key)) continue;
      base[key] = remote[key];
      ls.setItem(key, remote[key]);
      changed = true;
    }
    for (key in base) {
      if (has.call(remote, key) || dirty(key)) continue;
      delete base[key];
      ls.removeItem(key);
      changed = true;
    }
    if (changed) { reloadWanted = true; maybeReload(); }
  }

  var checking = false;
  function check() {
    if (checking || inflight) return;
    checking = true;
    fetch('api/settings?version=' + encodeURIComponent(version), { headers: HEADERS, cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.enabled || j.error || j.unchanged || !j.data) return;
        version = j.version || version;
        receive(j.data);
      })
      .then(function () { checking = false; }, function () { checking = false; });
  }

  var proto = Storage.prototype, set = proto.setItem, remove = proto.removeItem, clear = proto.clear;
  proto.setItem = function (key, value) {
    set.call(this, key, value);
    if (this === ls && String(key).indexOf(PREFIX) === 0) schedule();
  };
  proto.removeItem = function (key) {
    remove.call(this, key);
    if (this === ls && String(key).indexOf(PREFIX) === 0) schedule();
  };
  proto.clear = function () {
    clear.call(this);
    if (this === ls) schedule();
  };

  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush();
    else if (!POPOUT) check();
  });
  if (!POPOUT) {
    window.addEventListener('focus', check);
    setInterval(check, 20000);
  }
  if (!shared.length) flush(); // first run with this file: save what the browser already has
})();
