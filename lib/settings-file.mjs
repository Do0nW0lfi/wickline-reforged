// Wickline's settings kept in a file of the user's choice (instead of only in the browser).
//
// The page keeps its settings, watchlist, drawings, scripts and alerts in localStorage (every key starts
// with "wickline."). With a settings file configured, js/settings-sync.js loads that file into
// localStorage before the app starts, and sends a snapshot back to the server whenever something changes.
// The file is one JSON object: { "wickline.theme": "\"dark\"", ... } (the raw localStorage strings).

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const PREFIX = 'wickline.';
export const SETTINGS_LIMIT = 20 * 1024 * 1024; // bytes of request body

/**
 * Settings that belong to one computer and stay out of the file (names without the "wickline." prefix): sizes of the
 * window and its panels, the open charts and layout, what a panel was last looking at, and caches. With them in the
 * file, two computers would keep changing each other's windows. (The alerts are left out by the page when an alert
 * service holds them: public/js/settings-sync.js.)
 */
export const DEVICE_KEYS = [
  'workspace', 'state', 'layoutSizes', 'sideWidth', 'sideTab', 'editorHeight', 'newsHeight', 'optionsHeight', 'testerHeight',
  'tradingHeight', 'screenerHeight', 'heatmapHeight', 'watchlistCollapsed', 'marketGroup', 'editorScript', 'news', 'screener',
  'heatmap', 'testerDates', 'testerRange', 'symNames', 'paint', 'updateCheck', 'updateDismissed', 'alertsDeleted',
];
const DEVICE = new Set(DEVICE_KEYS.map((k) => PREFIX + k));
export const isDeviceKey = (k) => DEVICE.has(k);

/** A short fingerprint of the file's text: a page asks "has it changed since this version?". */
export const versionOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16);

/**
 * The settings file's absolute path, from `--settings <file>` / `--settings=<file>` or the
 * WICKLINE_SETTINGS_FILE environment variable; null when neither is set (the feature is off).
 * "~" means the home folder; a folder (an existing directory or a path ending in a slash) gets
 * "wickline-settings.json" in it.
 */
export function resolveSettingsPath(argv = [], env = {}) {
  let raw = null;
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    if (a === '--settings') raw = argv[i + 1] ?? null;
    else if (a.startsWith('--settings=')) raw = a.slice('--settings='.length);
  }
  if (raw == null || raw === '') raw = env.WICKLINE_SETTINGS_FILE;
  if (!raw || !String(raw).trim()) return null;
  let p = String(raw).trim().replace(/^"(.*)"$/, '$1'); // cmd users like quotes
  const dirLike = /[\\/]$/.test(p);
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(1));
  p = path.resolve(p);
  return dirLike ? path.join(p, 'wickline-settings.json') : p;
}

/** A body's `data` reduced to what may be stored: wickline.* keys with string values. null when it isn't an object. */
export function cleanSettings(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (k.startsWith(PREFIX) && typeof v === 'string') out[k] = v;
  }
  return out;
}

/**
 * The saved settings: {} when there is no file yet. A file that exists but can't be read as settings
 * throws (the page then leaves it alone instead of overwriting it).
 */
export async function readSettings(file) {
  return (await readSettingsFile(file)).data;
}

/** The saved settings and the version of the file's text ('' while there is no file). Throws like readSettings. */
export async function readSettingsFile(file) {
  let text;
  try { text = await fs.readFile(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { data: {}, version: '' };
    throw e;
  }
  if (!text.trim()) return { data: {}, version: versionOf(text) };
  const data = cleanSettings(JSON.parse(text.replace(/^﻿/, '')));
  if (!data) throw new Error('The settings file is not a JSON object');
  return { data, version: versionOf(text) };
}

let queue = Promise.resolve();

async function writeText(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  await fs.writeFile(tmp, text, 'utf8');
  await fs.rename(tmp, file);
}

const enqueue = (run) => {
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
};

/** Writes all the settings (through a temporary file, so a crash can't leave half a file). Writes run one after another. */
export function writeSettings(file, data) {
  return enqueue(() => writeText(file, JSON.stringify(data, null, 2)));
}

/**
 * Changes some entries of the file and leaves the others as they are: `set` {key: value} (wickline.* strings, not a
 * device's own settings) and `remove` [key]. The file is read again for each change, so what another computer wrote
 * meanwhile stays. Nothing is written if nothing changes. A file that can't be read is left alone (throws).
 * Resolves { version } of the file afterwards.
 */
export function updateSettings(file, { set, remove } = {}) {
  return enqueue(async () => {
    const { data, version } = await readSettingsFile(file);
    const next = { ...data };
    const add = cleanSettings(set) || {};
    for (const [k, v] of Object.entries(add)) if (!isDeviceKey(k)) next[k] = v;
    for (const k of Array.isArray(remove) ? remove : []) if (typeof k === 'string' && !isDeviceKey(k)) delete next[k];
    if (JSON.stringify(next) === JSON.stringify(data)) return { version };
    const text = JSON.stringify(next, null, 2);
    await writeText(file, text);
    return { version: versionOf(text) };
  });
}
