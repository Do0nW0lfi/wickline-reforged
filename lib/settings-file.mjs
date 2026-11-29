// Wickline's settings kept in a file of the user's choice (instead of only in the browser).
//
// The page keeps its settings, watchlist, drawings, scripts and alerts in localStorage (every key starts
// with "wickline."). With a settings file configured, js/settings-sync.js loads that file into
// localStorage before the app starts, and sends a snapshot back to the server whenever something changes.
// The file is one JSON object: { "wickline.theme": "\"dark\"", ... } (the raw localStorage strings).

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const PREFIX = 'wickline.';
export const SETTINGS_LIMIT = 20 * 1024 * 1024; // bytes of request body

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
  let text;
  try { text = await fs.readFile(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw e;
  }
  if (!text.trim()) return {};
  const data = cleanSettings(JSON.parse(text.replace(/^﻿/, '')));
  if (!data) throw new Error('The settings file is not a JSON object');
  return data;
}

let queue = Promise.resolve();

/** Writes the settings (through a temporary file, so a crash can't leave half a file). Writes run one after another. */
export function writeSettings(file, data) {
  const run = async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tmp, file);
  };
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}
