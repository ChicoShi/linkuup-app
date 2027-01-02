'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const tick = () => new Promise(resolve => setImmediate(resolve));
const noop = () => {};
function delayed() {
  let resolve, reject;
  const promise = new Promise((ok, no) => {resolve = ok; reject = no;});
  return {promise, resolve, reject};
}

// ng-view destroys controllers but retains the shell's data, including on A -> B -> A.
function harness() {
  const constructors = {};
  const module = {config() {return this;}, controller(key, fn) {constructors[key] = fn;}};
  const user = {id: () => 10};
  const context = vm.createContext({
    angular: {module: () => module, element: el => el, noop}, console: {log: noop, warn: noop},
    GWF_USER: user, window: {GWF_USER: user, addEventListener: noop, removeEventListener: noop},
    location: {hostname: 'offline.invalid'}, document: {querySelector: () => null, getElementById: () => null},
    GWS_Message: class {
      cmd(code) {assert.equal(code, 0x1120); return this;}
      sync() {return this;}
      write32(id) {this.id = id; return this;}
      write8(value) {this.rating = value; return this;}
    }
  });
  for (const file of ['model/gwf-pagination', 'pages/location/lup-location', 'pages/comments/lup-comments']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), context);
  }
  const route = {}, data = {navigationRevision: 0, sessionRevision: 1, authenticated: true};
  const rooms = [0, 1, 2].map(n => ({id: () => n}));
  const writes = [], errors = [], events = [], requests = [], waiting = new Map();
  function request(key, value) {
    requests.push(key);
    const next = waiting.get(key);
    waiting.delete(key);
    return next ? next.promise : Promise.resolve(value);
  }
  function hold(key) {
    const next = delayed();
    waiting.set(key, next);
    return next;
  }
  const error = value => {errors.push(value);};
  let view, dialog;
  const services = {
    $routeParams: route, $translate: {instant: key => key}, $timeout: fn => fn(),
    $controller: name => instantiate(name), $location: {path: () => '/location/' + route.id},
    $mdDialog: {
      show(config) {
        dialog = {$on(name, fn) { this[name] = fn; }};
        config.controller.at(-1)(dialog, this);
        return Promise.resolve();
      },
      cancel() {dialog.closed = true; dialog.$destroy();}
    },
    HelpSrvc: {showHelp: noop}, AuthSrvc: {isChanging: () => false},
    RoomSrvc: {
      BLANK_ROOM: rooms[0],
      withRoom: (id, refresh) => request((refresh ? 'refresh:' : 'room:') + id, rooms[id]),
      parseRoomsMessage() {events.push('parse');}
    },
    WebsocketSrvc: {SOCKET: {}, sendBinary(msg) {writes.push(['vote', msg.id, msg.rating]); return request('vote');}},
    CommentSrvc: {
      withOwnComment: room => request('own', {roomId: room.id(), userId: 10, commentInput: 'own' + room.id(), rating: 5}),
      withTopComments: room => request('top', ['top' + room.id()]),
      parseOwnCommentMessage: x => x,
      withCommentsPage(room) {
        const items = [{id: () => room.id(), title: 'page' + room.id()}];
        items.pagination = new context.GWFPagination(1, 1, 1);
        return request('page', items);
      },
      saveComment(room, text) {writes.push(['comment', room.id(), text]); return request('write');},
      deleteComment(comment) {writes.push(['delete', comment.title]); return request('delete');}
    },
    ErrorSrvc: {websocketError: error, websocketFormError: error, showError: error, showMessage() {events.push('saved');}}
  };
  function instantiate(name) {
    const ctor = constructors[name];
    const params = ctor.toString().match(/function\s*\(([^)]*)\)/)[1].split(',');
    ctor(...params.map(s => services[s.trim()] || {}));
  }
  async function open(id, ctrl = 'CommentsCtrl') {
    ++data.navigationRevision;
    if (view) {view.emit('$routeChangeStart'); view.emit('$destroy'); view.$$destroyed = true;}
    route.id = String(id);
    const events = {};
    view = services.$scope = {
      data, catchUnknown: error, $evalAsync: fn => fn(),
      $on(key, fn) {(events[key] ||= []).push(fn);},
      emit(key) {for (const fn of events[key] || []) fn();}
    };
    instantiate(ctrl);
    view.emit('$viewContentLoaded');
    await tick();
    return view;
  }
  function form() {view.onVoteDialog(); return dialog;}
  return {data, writes, errors, events, requests, services, open, form, hold, rooms};
}

test('Eine verspätete eigene Bewertung ergänzt nur unberührte Dialogfelder', async () => {
  for (const edit of ['none', 'rating', 'text', 'cleared', 'cancel']) {
    const h = harness(), late = h.hold('own');
    await h.open(1);
    const dialog = h.form();
    if (edit === 'rating') dialog.setRating(6);
    if (edit === 'text') dialog.data.comment = 'Neu';
    if (edit === 'cleared') dialog.data.commentEdited = true;
    if (edit === 'cancel') dialog.cancel();
    late.resolve({roomId:1, userId:10, rating:9, commentInput:'Alt'});
    await tick();
    assert.equal(dialog.data.rating, edit === 'cancel' ? 0 : edit === 'rating' ? 6 : 9, edit);
    assert.equal(dialog.data.comment, ['cancel','cleared'].includes(edit) ? '' : edit === 'text' ? 'Neu' : 'Alt', edit);
    assert.deepEqual(h.writes, []);
  }
});

function pageOf(page, ids, nItems = 4) {
  const rows = ids.map(id => ({id: () => id, title: 'row-' + id}));
  rows.pagination = {page, nItems, nPages:4, nextPage() { return ++this.page; }};
  return rows;
}

test('Direkteinstieg Seite 3, Wiederholung und Folgeseite behalten den richtigen Cursor ohne doppelte IDs', async () => {
  const h = harness(), pages = [];
  h.services.$routeParams.page = '3';
  h.services.CommentSrvc.withCommentsPage = async (room, page) => {
    pages.push(page);
    if (pages.length === 1) throw Error('offline');
    return pageOf(page, page === 3 ? [31, 32] : ['32', 33, 33]);
  };
  await h.open(1);
  const list = h.data.comments;
  assert.equal(list.failed, true);
  await list.loadNextPage();
  await list.loadNextPage();
  assert.deepEqual(pages, [3,3,4]);
  assert.deepEqual(Array.from(list.items, row => row.id()), [31,32,33]);
});

test('Ungültige Seiten werden nicht als 16-Bit-Seitennummer übertragen', async () => {
  for (const value of ['0','-1','1.5','2e1','65536','abc']) {
    const h = harness(), pages = [];
    h.services.$routeParams.page = value;
    h.services.CommentSrvc.withCommentsPage = async (room, page) => {
      pages.push(page);
      return pageOf(page, [1]);
    };
    await h.open(1);
    assert.deepEqual(pages, [1]);
  }
});

test('Alte Seitenantwort und bestätigte Löschung entfernen dieselbe ID unabhängig von der Reihenfolge', async () => {
  for (const reload of [false, true]) {
    for (const deleteFirst of [true, false]) {
      const h = harness(), late = delayed(), removal = h.hold('delete');
      let first = true;
      h.services.CommentSrvc.withCommentsPage = async () => {
        if (!first) return late.promise;
        first = false;
        return pageOf(1, [31, 32], 3);
      };
      const view = await h.open(1), list = h.data.comments;
      const pending = view.deleteComment(list.items[1]);
      if (reload) view.reloadComments();
      else list.loadNextPage();
      if (deleteFirst) { removal.resolve(); await pending; }
      late.resolve(pageOf(reload ? 1 : 2, reload ? [31,'32',33] : ['32',33], 3));
      await tick();
      if (!deleteFirst) {
        assert.equal(list.items[1].deleting, true);
        view.deleteComment(list.items[1]);
        removal.resolve();
        await pending;
      }
      assert.deepEqual(h.writes, [['delete','row-32']]);
      assert.deepEqual(Array.from(list.items, row => row.id()), [31,33]);
      assert.equal(list.pagination.nItems, 2);
      assert.equal(list.loading, false);
    }
  }
});

test('Abgelehnte Löschung gibt die nachgeladene Zeile wieder für eine ausdrückliche Wiederholung frei', async () => {
  const h = harness(), removal = h.hold('delete');
  const view = await h.open(1), list = h.data.comments;
  const first = list.items[0];
  const pending = view.deleteComment(first);
  view.reloadComments();
  await tick();
  assert.notEqual(list.items[0], first);
  assert.equal(list.items[0].deleting, true);
  removal.reject('abgelehnt');
  await pending;
  assert.deepEqual(h.errors, ['abgelehnt']);
  assert.equal(list.items[0].deleting, false);
  assert.equal(list.pagination.nItems, 1);
  assert.equal(h.writes.length, 1);
  await view.deleteComment(list.items[0]);
  assert.equal(h.writes.length, 2);
  assert.equal(list.items.length, 0);
  assert.equal(list.pagination.nItems, 0);
});

test('vote completion cannot write, parse, notify or redirect on a newer route, session or socket', async () => {
  for (const action of ['B', 'ABA', 'same session route pending', 'same id new session', 'logout', 'socket', 'error']) {
    const h = harness(), initial = await h.open(1), late = h.hold('vote');
    const pending = initial.onRoomVoteComment(8, 'A draft');
    if (action === 'same session route pending') ++h.data.navigationRevision;
    else if (action === 'same id new session') ++h.data.sessionRevision;
    else if (action === 'logout') h.data.logoutPending = true;
    else if (action === 'socket') h.services.WebsocketSrvc.SOCKET = {};
    else {
      await h.open(2);
      assert.equal(h.data.commentInput, 'own2');
      if (action === 'ABA') await h.open(1);
    }
    if (action === 'error') late.reject('old'); else late.resolve();
    await pending;
    assert.deepEqual(h.writes, [['vote', 1, 8]], action);
    assert.deepEqual(h.errors, [], action);
    assert.deepEqual(h.events, [], action);
    if (action === 'ABA') assert.equal(h.form().data.comment, 'A draft');
    if (action === 'same id new session') {
      await h.open(1);
      assert.equal(h.form().data.comment, 'own1');
    }
  }
});

test('a double tap submits once and explicit retry after a confirmed rating sends only the missing text', async () => {
  const h = harness(), view = await h.open(1), late = h.hold('write');
  const dialog = h.form();
  dialog.data.rating = 7;
  dialog.data.comment = '  draft  ';
  const pending = dialog.vote();
  dialog.vote();
  view.saveComment();
  await tick();
  assert.equal(view.reviewPending, true);
  assert.deepEqual(h.writes, [['vote', 1, 7], ['comment', 1, 'draft']]);
  late.reject('not saved');
  await pending;
  assert.equal(view.reviewPending, false);
  assert.equal(view.reviewDraft, true);
  assert.deepEqual(h.errors, ['not saved']);
  assert.deepEqual(h.events, ['parse']);
  await h.open(2);
  assert.equal(h.form().data.comment, 'own2');
  const again = await h.open(1), retry = h.form();
  assert.equal(retry.data.comment, '  draft  ');
  assert.equal(retry.data.rating, 7);
  await retry.vote();
  assert.deepEqual(h.writes, [['vote', 1, 7], ['comment', 1, 'draft'], ['comment', 1, 'draft']]);
  assert.deepEqual(h.events, ['parse', 'saved']);
  assert.equal(again.reviewDraft, false);
});

test('direct saves ignore stale success and failure, and stale refreshes do not replace the room', async () => {
  for (const step of ['write', 'refresh:1']) {
    for (const fail of [false, true]) {
      const h = harness(), a = await h.open(1, 'LocationCtrl'), late = h.hold(step);
      h.data.commentInput = 'direct A';
      const pending = a.saveComment();
      a.saveComment();
      await tick();
      await h.open(2, 'LocationCtrl');
      if (fail) late.reject('old'); else late.resolve(h.rooms[1]);
      await pending;
      assert.deepEqual(h.writes, [['comment', 1, 'direct A']]);
      assert.deepEqual(h.errors, []);
      assert.deepEqual(h.events, []);
      assert.equal(h.data.room, h.rooms[2]);
      assert.equal(h.data.commentInput, 'own2');
      assert.deepEqual(h.data.topComments, ['top2']);
    }
  }
});

test('an older own review cannot overwrite user input or the latest fetch, even in the same room', async () => {
  const h = harness(), a = await h.open(1), late = h.hold('own');
  const pending = a.loadOwnComment();
  await a.loadOwnComment();
  late.resolve({roomId: 1, userId: 10, commentInput: 'late'});
  await pending;
  for (const [roomId, userId] of [[2, 10], [1, 11]]) {
    const bad = h.hold('own'), load = a.loadOwnComment();
    bad.resolve({roomId, userId, commentInput: 'wrong'});
    await load;
  }
  assert.equal(h.data.commentInput, 'own1');
  const write = h.hold('own'), loading = a.loadOwnComment();
  h.data.commentInput = 'my edit';
  write.resolve({roomId: 1, userId: 10, commentInput: 'late'});
  await loading;
  assert.equal(h.data.commentInput, 'my edit');
});

test('room, top and page reloads drop stale data and failures, including paginated ABA', async () => {
  const h = harness(), a = await h.open(1, 'LocationCtrl');
  const top = h.hold('top'), stale = a.loadTopComments();
  await a.loadTopComments();
  top.resolve(['older']);
  await stale;
  assert.deepEqual(h.data.topComments, ['top1']);
  const delayedRoom = h.hold('room:2');
  await h.open(2);
  assert.equal(h.data.room.id(), 0);
  assert.equal(h.data.topComments.length, 0);
  const old = h.hold('page'), first = await h.open(1);
  first.reloadComments();
  await tick();
  old.reject('obsolete');
  delayedRoom.reject('obsolete');
  await tick();
  assert.equal(h.data.comments.loading, false);
  assert.equal(h.data.comments.items.length, 1);
  assert.equal(h.data.comments.items[0].title, 'page1');
  assert.equal(h.data.roomLoadFailed, false);
  assert.deepEqual(h.errors, []);
});

test('a failed room load allows retry, a late deletion cannot mutate a new list', async () => {
  const h = harness(), load = h.hold('room:1'), a = await h.open(1);
  load.reject('unavailable');
  await tick();
  assert.equal(h.data.roomLoadFailed, true);
  await a.init();
  assert.equal(h.data.roomReady, true);
  const old = h.hold('delete'), item = h.data.comments.items[0];
  const pending = a.deleteComment(item);
  a.deleteComment(item);
  await h.open(2);
  old.reject('obsolete');
  await pending;
  assert.deepEqual(h.writes, [['delete', 'page1']]);
  assert.deepEqual(h.errors, ['unavailable']);
  assert.equal(h.data.comments.items[0].title, 'page2');
});

test('room review reads fail locally and retry preserves edits without posting', async () => {
  const h = harness();
  const top = h.hold('top'), own = h.hold('own');
  const view = await h.open(1,'LocationCtrl');
  top.reject('offline'); own.reject('offline'); await tick();
  assert.ok(view.voicesUnavailable && view.ownUnavailable);
  h.data.commentInput = 'unsent';
  h.data.rating = 8;
  const from = h.requests.length;
  view.retryVoices(); view.retryVoices(); await tick();
  assert.deepEqual(h.requests.slice(from),['top','own']);
  assert.ok(!view.voicesUnavailable && !view.ownUnavailable);
  assert.equal(h.data.commentInput,'unsent'); assert.equal(h.data.rating,8);
  assert.equal(h.data.topComments[0],'top1');
  assert.deepEqual(h.errors,[]); assert.deepEqual(h.writes,[]);
});

test('obsolete room failure cannot expose a retry on another room', async () => {
  const h = harness(), late = h.hold('top');
  const old = await h.open(1,'LocationCtrl');
  const view = await h.open(2,'LocationCtrl');
  late.reject('offline'); await tick();
  old.retryVoices();
  assert.equal(view.voicesUnavailable,false);
  assert.equal(h.data.topComments[0],'top2');
  assert.deepEqual(h.errors,[]); assert.deepEqual(h.writes,[]);
});
