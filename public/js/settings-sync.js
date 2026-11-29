// Keeps Wickline's settings in a file when the server has one configured (WICKLINE_SETTINGS_FILE or
// `--settings <file>`). A plain script that runs first, before any module reads localStorage:
//   1. asks the server for the file (a synchronous request, so the app starts with the saved data);
//   2. file has data → it replaces the browser's wickline.* entries; file empty or missing → the
//      browser's current entries are written to it (so existing settings move over);
//   3. from then on every localStorage write of a wickline.* key sends a snapshot back, after a short pause.
// Without a server, or without a settings file on it, nothing happens. A file the server can't read is
// left alone. A separate file because the page's Content-Security-Policy allows no inline scripts.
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

  function snapshot() {
    var o = {};
    for (var i = 0; i < ls.length; i++) {
      var k = ls.key(i);
      if (k && k.indexOf(PREFIX) === 0) o[k] = ls.getItem(k);
    }
    return o;
  }

  var data = answer.data || {};
  var fileKeys = Object.keys(data);
  var last = null;
  if (fileKeys.length) {
    var local = snapshot();
    for (var k in local) if (!(k in data)) ls.removeItem(k);
    for (var j = 0; j < fileKeys.length; j++) {
      if (local[fileKeys[j]] !== data[fileKeys[j]]) ls.setItem(fileKeys[j], data[fileKeys[j]]);
    }
    last = JSON.stringify({ data: snapshot() });
  }

  var timer = null;
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    var body = JSON.stringify({ data: snapshot() });
    if (body === last) return;
    last = body;
    try {
      fetch('api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Wickline': '1' },
        body: body,
        keepalive: body.length < 60000, // lets a small save finish while the page closes
      }).then(function (r) { if (!r.ok) last = null; }, function () { last = null; });
    } catch (e) { last = null; }
  }
  function schedule() { if (!timer) timer = setTimeout(flush, 400); }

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
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
  if (!fileKeys.length) flush(); // first run with this file: save what the browser already has
})();
