// Price alerts: checked against live prices while Wickline is open in a browser tab.

import { QuoteStream } from './datafeed.js';
import { store, uid } from './util.js';
import { t } from './i18n.js';
import { alertLineStyle } from './alert-line-style.js';

/** Condition id -> its label (the ids are what alerts store). */
export const CONDITIONS = { cross: t('alert.cond.cross'), up: t('alert.cond.up'), down: t('alert.cond.down') };

const TEXT = {
  cross: (v) => t('alert.text.cross', v),
  up: (v) => t('alert.text.up', v),
  down: (v) => t('alert.text.down', v),
};
/** What an alert waits for, as a sentence: "AAPL crossing up 190.50". */
export const alertText = (condition, symbol, price) => (TEXT[condition] || TEXT.cross)({ symbol, price });

/**
 * What of an alert counts as a change for the alert service (the service's list is shared by every PC): an alert is
 * `changed` while this differs from what it was when it was last synced (alert.sig).
 */
export const alertSig = (a) => JSON.stringify([a.symbol, a.condition, Number(a.price), a.message || '', !!a.active, a.triggeredAt ?? null, a.triggerPrice ?? null]);

/** An alert as the service has it, in the shape Wickline stores. */
const fromService = (r) => {
  const a = { id: r.id, symbol: r.symbol, condition: r.condition, price: r.price, message: r.message || '', active: !!r.active, created: r.created ?? Date.now(), rev: r.rev };
  if (r.triggeredAt != null) Object.assign(a, { triggeredAt: r.triggeredAt, triggerPrice: r.triggerPrice ?? r.price });
  a.sig = alertSig(a);
  return a;
};

export class AlertManager {
  /** evaluate: false in pop-out windows, so only the main window fires alerts. */
  constructor({ onTrigger, onChange, evaluate = true }) {
    this.items = store.get('alerts', []);
    this.deleted = store.get('alertsDeleted', []);   // ids deleted here that the alert service doesn't know yet
    this.onTrigger = onTrigger;
    this.onChange = onChange;
    this.evaluate = evaluate;
    this.last = new Map();
    this.stream = evaluate ? new QuoteStream((full, q) => this.check(full, q.price)) : null;
    window.addEventListener('storage', (e) => {
      if (e.key !== 'wickline.alerts') return;
      this.items = store.get('alerts', []);
      this.sync();
    });
    this.sync();
  }

  get activeCount() { return this.items.filter((a) => a.active).length; }

  add({ symbol, condition, price, message, line }) {
    const a = { id: uid(), symbol, condition, price: Number(price), message: message || '',
      line: alertLineStyle(line), active: true, created: Date.now() };
    this.items.unshift(a);
    this.save();
    return a;
  }

  /**
   * Changes an alert (symbol, condition, price, message). It is armed again, also when it had triggered, and the price
   * seen so far is forgotten, so it can't trigger on the price it is changed at. Returns the alert, or null.
   */
  update(id, { symbol, condition, price, message, line }) {
    const a = this.items.find((x) => x.id === id);
    if (!a || !Number.isFinite(Number(price))) return null;
    this.last.delete(a.symbol);
    this.last.delete(symbol);
    Object.assign(a, { symbol, condition, price: Number(price), message: message || '', active: true, triggeredAt: null, triggerPrice: null });
    if (line) a.line = alertLineStyle(line);
    this.save();
    return a;
  }

  /** Removes alerts (and remembers the ones the alert service knows, so the sync deletes them there and on the other PCs). */
  drop(keep) {
    for (const a of this.items) if (!keep(a) && a.rev > 0 && !this.deleted.includes(a.id)) this.deleted.push(a.id);
    store.set('alertsDeleted', this.deleted);
    this.items = this.items.filter(keep);
    this.save();
  }

  remove(id) { this.drop((a) => a.id !== id); }

  /** Appearance only: never re-arm, reset the observed price, or change the alert condition. */
  updateLine(id, patch) {
    const a = this.items.find((x) => x.id === id);
    if (!a) return false;
    a.line = alertLineStyle({ ...alertLineStyle(a.line), ...patch });
    this.save();
    return true;
  }

  rearm(id) {
    const a = this.items.find((x) => x.id === id);
    if (!a) return;
    Object.assign(a, { active: true, triggeredAt: null, triggerPrice: null });
    this.last.delete(a.symbol);
    this.save();
  }

  /**
   * What the sync sends to the alert service: the alerts (the ones changed here say `changed`, with the `rev` of the
   * version they were changed from) and the ids deleted here. `sigs` is for applyRemote and isn't sent.
   */
  syncPayload() {
    this.deleted = store.get('alertsDeleted', []);   // a pop-out window may have deleted one
    const sigs = new Map();
    const alerts = this.items.map((a) => {
      const sig = alertSig(a);
      sigs.set(a.id, sig);
      return { id: a.id, symbol: a.symbol, condition: a.condition, price: a.price, message: a.message, active: a.active, created: a.created,
        triggeredAt: a.triggeredAt, triggerPrice: a.triggerPrice, rev: a.rev || 0, changed: !(a.rev > 0) || sig !== a.sig };
    });
    return { alerts, deleted: [...this.deleted], sigs };
  }

  /**
   * The service's answer to a sync: its whole list (with revs) and the ids deleted lately. The service's version of an
   * alert is taken, except for one changed here while the request was on its way: that one keeps the change and is sent
   * again. New alerts from the other PCs appear, deleted ones go. An alert that triggered while Wickline was closed
   * (or on another PC) is shown as triggered, with the usual notice if it was still waiting here.
   */
  applyRemote(answer, sent) {
    this.deleted = store.get('alertsDeleted', []);
    let any = false;
    const triggered = [];
    const sentIds = new Set(sent.deleted);
    for (const r of answer.alerts) {
      if (this.deleted.includes(r.id)) continue;   // deleted here meanwhile: the next sync tells the service
      const a = this.items.find((x) => x.id === r.id);
      if (!a) { this.items.push(fromService(r)); any = true; continue; }
      const remote = fromService(r);
      if (sent.sigs.has(r.id) && alertSig(a) !== sent.sigs.get(r.id)) {   // changed here while the request was on its way
        Object.assign(a, { rev: remote.rev, sig: remote.sig });
        any = true;
        continue;
      }
      if (a.rev === remote.rev && a.sig === remote.sig && alertSig(a) === remote.sig) continue;
      const wasWaiting = a.active;
      for (const k of ['triggeredAt', 'triggerPrice']) delete a[k];
      Object.assign(a, remote);
      any = true;
      if (wasWaiting && !a.active && a.triggeredAt != null) triggered.push(a);
    }
    for (const id of answer.deleted) {
      if (this.items.some((a) => a.id === id)) { this.items = this.items.filter((a) => a.id !== id); any = true; }
    }
    if (sentIds.size) {
      this.deleted = this.deleted.filter((id) => !sentIds.has(id));
      store.set('alertsDeleted', this.deleted);
    }
    if (any) {
      this.items.sort((x, y) => (y.created || 0) - (x.created || 0));
      this.save();
    }
    for (const a of triggered) this.onTrigger?.(a);
  }

  clearTriggered() { this.drop((a) => a.active); }

  save() {
    store.set('alerts', this.items);
    this.sync();
  }

  sync() {
    this.stream?.setSymbols([...new Set(this.items.filter((a) => a.active).map((a) => a.symbol))]);
    this.onChange?.(this.items);
  }

  check(full, price) {
    if (!Number.isFinite(price)) return;
    const prev = this.last.get(full);
    this.last.set(full, price);
    if (prev == null || prev === price) return;
    let fired = false;
    for (const a of this.items) {
      if (!a.active || a.symbol !== full) continue;
      const up = prev < a.price && price >= a.price;
      const down = prev > a.price && price <= a.price;
      if ((a.condition === 'cross' && (up || down)) || (a.condition === 'up' && up) || (a.condition === 'down' && down)) {
        Object.assign(a, { active: false, triggeredAt: Date.now(), triggerPrice: price });
        fired = true;
        this.onTrigger?.(a);
      }
    }
    if (fired) this.save();
  }
}

let audioCtx = null;
/** A short two-tone chime (no audio files needed). */
export function chime() {
  try {
    audioCtx ||= new AudioContext();
    const t = audioCtx.currentTime;
    [[880, 0], [1320, 0.16]].forEach(([f, d]) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = f;
      o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.25, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.3);
      o.connect(g).connect(audioCtx.destination);
      o.start(t + d);
      o.stop(t + d + 0.32);
    });
  } catch { /* sound is optional */ }
}
