'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../js/directives/lup-message-state.js'), 'utf8');

function fixture(withObserver = true) {
  const reads = [], frames = new Map(), digests = [], changes = [], rows = [];
  let link, refresh, destroy, io, next = 0;
  const events = () => ({
    listeners: new Map(),
    addEventListener(name, fn) { this.listeners.set(name, fn); },
    removeEventListener(name, fn) { assert.equal(this.listeners.get(name), fn); this.listeners.delete(name); },
    emit(name) { this.listeners.get(name)?.(); }
  });
  const viewport = {...events(), offsetTop:0, offsetLeft:0, width:390, height:640};
  const sidebar = {};
  const doc = {...events(), documentElement:{}, body:{}, visibilityState:'visible',
    elementFromPoint(x, y) {
      if (doc.overlay) return doc.overlay;
      return rows.find(row => row.text.lines.some(r => r.left <= x && r.right > x && r.top <= y && r.bottom > y))?.text;
    }
  };
  const list = {...events(), isConnected:true, ownerDocument:doc, parentNode:{},
    getBoundingClientRect: () => ({top:60, left:10, bottom:570, right:380}),
    querySelector: () => ({}), querySelectorAll: () => rows, contains: row => rows.includes(row),
    closest: selector => selector === '.place-query' ? {querySelector: () => sidebar} : list.guarded
  };
  const win = {...events(), visualViewport:viewport, GWF_USER:{id:() => 5},
    requestAnimationFrame(fn) { frames.set(++next, fn); return next; },
    cancelAnimationFrame(id) { frames.delete(id); },
    MutationObserver: class {
      constructor(fn) { this.callback = fn; changes.push(this); }
      observe(node) { node.changed = this.callback; }
      disconnect() { this.closed = true; }
    },
    IntersectionObserver: withObserver && class {
      constructor(fn, options) { io = this; this.notify = fn; this.targets = new Set(); assert.equal(options.root, list); }
      observe(row) { this.targets.add(row); }
      unobserve(row) { this.targets.delete(row); }
      disconnect() { this.targets.clear(); }
    }
  };
  const data = {chat:{id:() => 61, messages:[]}, authenticated:true, sessionRevision:1, navigationRevision:2};
  const scope = {
    data, $watchGroup(keys, fn) { refresh = fn; fn(); return () => { scope.stopped = true; }; },
    $on(event, fn) { assert.equal(event, '$destroy'); destroy = fn; },
    $evalAsync(fn) { digests.push(fn); },
    onMessageRead(msg) { reads.push(msg.id()); return scope.reply; }
  };
  const angular = {module: () => ({directive(name, fn) { if (name === 'lupQueryVisibility') link = fn().link; }})};
  vm.runInNewContext(source, {window:win, angular});
  link(scope, [list]);
  function add(id, top, values = {}) {
    const msg = {id:() => id, isOwnMessage:() => false, readMyself:() => false, threadId:() => 61, toId:() => 5, ...values};
    data.chat.messages.push(msg);
    const text = {lines:[line(top)], getClientRects() { return this.lines; }, checkVisibility() { return !this.hidden; }};
    const row = {text, msg, getAttribute:() => String(id), classList:{contains:() => false}, querySelector:() => text};
    rows.push(row);
    return row;
  }
  function paint() {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(fn => fn());
  }
  function digest() { digests.splice(0).forEach(fn => fn()); }
  function intersect() { io.notify([...io.targets].map(target => ({target, isIntersecting:true}))); }
  function ready() { data.queryViewReady = true; refresh(); paint(); if (io) intersect(); }
  function flush() { paint(); digest(); }
  return {add, ready, paint, digest, intersect, flush, io, refresh, destroy, data, scope, rows, doc, sidebar,
    viewport, list, win, reads, changes, frames, digests};
}
function line(top) { return {top, bottom:top + 16, left:70, right:140, height:16, width:70}; }

test('Erst nach Wiederherstellung zählt eine sichtbare Textzeile, auch in einer sehr langen Nachricht', () => {
  const f = fixture();
  const msg = f.add(1, 200);
  f.flush();
  assert.equal(f.io.targets.size, 0);
  msg.text.lines = [line(560), line(580)];
  f.ready(); f.flush();
  assert.deepEqual(f.reads, []);
  assert.equal(f.digests.length, 0);
  msg.text.lines = [line(45), line(65), line(580)];
  f.list.emit('scroll'); f.list.emit('scroll');
  assert.equal(f.frames.size, 1);
  f.flush();
  assert.deepEqual(f.reads, [1]);
});

test('Nur ungelesene Eingänge im eigenen Verlauf, je ID einmal trotz neuer Liste und doppelter Observer-Rückmeldung', () => {
  const f = fixture();
  f.add(1, 100, {isOwnMessage:() => true});
  f.add(2, 130, {readMyself:() => true});
  f.add(3, 160, {toId:() => 7});
  f.add(4, 190, {threadId:() => 91});
  f.add(5, 220, {pending:true});
  f.add(6, 250);
  f.add(6, 280);
  f.ready(); f.intersect(); f.flush();
  f.add(7, 320);
  f.refresh(); f.paint(); f.intersect(); f.flush();
  assert.deepEqual(f.reads, [6, 7]);
});

test('Tastatur, Sprunghinweis und verdeckter Tab blockieren, bis auch die Sitzungsprüfung endet', () => {
  const f = fixture();
  f.add(1, 510);
  f.viewport.height = 515;
  f.ready(); f.flush();
  f.viewport.height = 640; f.doc.overlay = {};
  f.viewport.emit('resize'); f.flush();
  f.doc.overlay = null; f.doc.hidden = true;
  f.doc.emit('visibilitychange'); f.flush();
  f.doc.hidden = false; f.list.guarded = true;
  f.doc.emit('visibilitychange'); f.flush();
  assert.deepEqual(f.reads, []);
  f.list.guarded = false; f.doc.documentElement.changed(); f.flush();
  assert.deepEqual(f.reads, [1]);
});

test('Schließen der Seitenleiste gibt den Text ohne Scrollen frei', () => {
  const f = fixture();
  f.doc.overlay = {};
  f.add(1, 150); f.ready(); f.flush();
  assert.deepEqual(f.reads, []);
  f.doc.overlay = null; f.sidebar.changed(); f.flush();
  assert.deepEqual(f.reads, [1]);
});

test('Zwischen Bild und Digest werden Navigation, Sitzung, Empfänger, Text und Listenbindung erneut geprüft', () => {
  for (const change of [
    f => f.data.navigationRevision++,
    f => f.data.sessionRevision++,
    f => { f.data.queryViewReady = false; },
    f => { f.data.logoutPending = true; },
    f => { f.data.sessionCheckFailed = true; },
    f => { f.win.GWF_USER = {id:() => 7}; },
    f => { f.win.GWF_USER = null; },
    f => { f.data.chat = {...f.data.chat}; },
    f => { f.data.chat.messages = []; },
    f => { f.rows[0].text.hidden = true; },
    f => { f.rows[0].text.lines = [line(600)]; },
    f => { f.list.isConnected = false; },
    f => { f.doc.overlay = {}; },
    f => f.destroy()
  ]) {
    const f = fixture();
    f.add(1, 150); f.ready(); f.paint();
    assert.equal(f.digests.length, 1);
    change(f); f.digest();
    assert.deepEqual(f.reads, [], String(change));
  }
});

test('Bei einer fehlgeschlagenen Bestätigung ist erst nach neuer Sichtprüfung ein Versuch möglich', async () => {
  const f = fixture();
  f.add(1, 160); f.scope.reply = Promise.resolve(false);
  f.ready(); f.flush();
  await f.scope.reply;
  assert.equal(f.frames.size, 0);
  assert.deepEqual(f.reads, [1]);
  f.scope.reply = Promise.resolve(true);
  f.list.emit('scroll'); f.paint(); f.intersect(); f.flush();
  assert.deepEqual(f.reads, [1, 1]);
});

test('Ohne IntersectionObserver bleibt die Prüfung aktiv. Abbau stoppt alle Listener und verspäteten Aufrufe', () => {
  const f = fixture(false);
  f.add(1, 100); f.ready(); f.flush();
  assert.deepEqual(f.reads, [1]);
  f.add(2, 160); f.refresh();
  assert.equal(f.frames.size, 1);
  f.destroy(); f.changes.forEach(observer => { assert.ok(observer.closed); observer.callback(); });
  assert.equal(f.frames.size, 0);
  assert.ok(f.scope.stopped);
  for (const el of [f.doc, f.list, f.win, f.viewport]) assert.equal(el.listeners.size, 0);
  assert.deepEqual(f.reads, [1]);
});
