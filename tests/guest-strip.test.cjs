const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture(ids = [], initialWidth = 260) {
 const events = {}, timers = new Set(), after = [];
 let directive, roomChanged, changed, resize, stopped = false;
 const user = n => ({id: () => n});
 const room = (id, members) => ({id: () => id, USERS: members.map(user)});
 const delay = fn => { timers.add(fn); return fn; };
 delay.cancel = fn => timers.delete(fn);
 const angular = {module: () => ({directive(name, fn) {
  if (name === 'lupPresence') directive = fn({displayUsers: r => r.USERS}, delay);
 }})};
 const document = {addEventListener() {}, removeEventListener() {}};
 const root = {clientWidth: initialWidth, ownerDocument: document};
 const media = {matches: false};
 const window = {matchMedia: () => media, ResizeObserver: class {
  constructor(fn) { resize = fn; } observe() {} disconnect() { stopped = true; }
 }};
 const scope = {
  ngRoom: room(1, ids), guestStrip: 'true',
  $watch(field, fn) {roomChanged = fn;}, $watchCollection(get, fn) {changed = () => fn(get());},
  $on(name, fn) {events[name] = fn;}, $evalAsync(fn) {fn();}, $$postDigest(fn) {after.push(fn);}
 };
 vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/directives/lup-avatar.js'), 'utf8'), {angular, window});
 directive.link(scope, [root]);
 roomChanged(scope.ngRoom); changed(); resize();
 function event(type, n, source = scope.ngRoom) {
  if (type === 'join') source.USERS.push(user(n));
  else source.USERS = source.USERS.filter(u => u.id() !== n);
  events['lup-room-presence'](null, source, user(n), type);
 }
 function flush(update = true) {if (update) changed(); after.splice(0).forEach(fn => fn());}
 return {scope, timers, event, flush, media, root,
  face: n => scope.renderedFaces.find(f => f.key === String(n)),
  snapshot(members) {scope.ngRoom.USERS = members.map(user); flush();},
  switchTo(id, members) {scope.ngRoom = room(id, members); roomChanged(scope.ngRoom); flush();},
  size(w) {root.clientWidth = w; resize();}, destroy() {events.$destroy(); assert.ok(stopped);}
 };
}

test('Opposite events in one digest do not animate a later silent snapshot', () => {
 const a = fixture();
 a.event('join', 7); a.event('part', 7); a.flush(false);
 a.snapshot([7]);
 assert.equal(a.face(7).arriving, false);
 const b = fixture([7]);
 b.event('part', 7); b.event('join', 7); b.flush(false);
 b.snapshot([]);
 assert.equal(b.face(7), undefined);
 assert.equal(b.timers.size, 0);
});

test('Guest row uses actual available width and distinguishes overflow from leaving', () => {
 const x = fixture([1,2,3,4,5,6,7,8]);
 const face = x.face(2);
 assert.equal(x.scope.more, 0);
 x.event('join', 9); x.flush();
 assert.equal(x.scope.more, 1);
 x.size(204);
 assert.equal(x.scope.more, 3);
 assert.equal(x.face(2), face);
 assert.equal(x.timers.size, 0);
 x.size(320);
 assert.ok(x.face(9) && !x.face(9).arriving);
 x.snapshot(Array.from({length:1000}, (_, i) => i+1));
 assert.equal(x.scope.more, 99);
 assert.equal(x.scope.count, 1000);
 assert.equal(x.scope.renderedFaces.length, 10);
 x.destroy();
});

test('A returning guest keeps identity, stale room and timer cannot remove the new face', () => {
 const x = fixture([1,2]);
 const old = x.scope.ngRoom, face = x.face(1);
 x.event('part', 1); x.flush();
 assert.ok(face.leaving && x.timers.size === 1);
 x.event('join', 1); x.flush();
 assert.ok(face.arriving && !face.leaving);
 assert.equal(x.face(1), face);
 assert.equal(x.timers.size, 0);
 x.switchTo(2, [1]); x.switchTo(1, [1]);
 x.event('join', 9, old); x.snapshot([1,9]);
 assert.equal(x.face(9).arriving, false);
 x.event('part', 1); x.flush();
 x.destroy();
 assert.equal(x.timers.size, 0);
});

test('Reduced motion and background refresh never synthesize an entrance', () => {
 const x = fixture();
 x.media.matches = true; x.event('join', 1); x.flush();
 assert.equal(x.face(1).arriving, false);
 x.media.matches = false; x.root.ownerDocument.hidden = true;
 x.event('part', 1); x.flush(); x.event('join', 2); x.flush();
 assert.equal(x.face(2).arriving, false);
 assert.equal(x.timers.size, 0);
});

test('An unmeasured guest strip never flashes a false overflow count', () => {
 const x = fixture([1,2], 0);
 assert.equal(x.scope.count, 2);
 assert.equal(x.scope.more, 0);
 x.size(260);
 assert.equal(x.scope.renderedFaces.length, 2);
 x.size(0);
 assert.equal(x.scope.more, 0);
 assert.equal(x.scope.renderedFaces.length, 2);
});
