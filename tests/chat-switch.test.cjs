'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, no) => {resolve = ok; reject = no;});
  return {resolve, reject, promise};
}
function controller(page, data, deps, list = {}) {
  const events = {}, errors = [];
  const scope = {
    data, $on(key, fn) { (events[key] ||= []).push(fn); },
    emit(key, ...args) { for (const fn of events[key] || []) fn(null, ...args); },
    $evalAsync(fn) { fn(); }, catchUnknown(e) { errors.push(e); }, errors
  };
  const doc = {getElementById: id => id.startsWith('lup-query-list-') ? list.el : null, querySelector: () => list.el};
  const window = {
    document: doc, GWF_USER: {id: () => 1}, addEventListener() {}, removeEventListener() {},
    jQuery(el) {
      return {
        on(keys, fn) { for (const key of keys.split(' ')) el[key.split('.')[0]] = fn; return this; },
        off() { delete el.scroll; }
      };
    }
  };
  let init;
  const mod = {config() { return this; }, controller(n, fn) { init = fn; }};
  vm.runInNewContext(source('util/lup-chat-tail'), {window});
  vm.runInNewContext(source('pages/' + page + '/lup-' + page),
      {window, document: doc, console: {log() {}}, angular: {module: () => mod}});
  const values = {$scope: scope, $timeout: fn => fn(), HelpSrvc: {showHelp() {}},
    $translate: {instant: s => s}, ...deps};
  init(...init.toString().match(/function\(([^)]*)\)/)[1].split(',').map(p => values[p.trim()] || {}));
  return scope;
}
const contact = i => ({id: () => i});
const thread = i => ({id: () => i + 100, user: () => contact(i)});

test('Late A cannot change the active recipient or move the new thread, with or without a cached A', async () => {
  for (const cached of [false, true]) {
    const data = {authenticated: true}, sent = [], late = deferred();
    const list = {el: {scrollTop: 0, scrollHeight: 950}};
    const chat = {
      forThreadId: id => thread(id - 100),
      loadThreadMessages: t => t.id() === 102 ? late.promise : Promise.resolve(),
      forUser: u => thread(u.id()), sendQuery(u, text) {sent.push([u.id(), text]); return Promise.resolve();}
    };
    const a = controller('query', data, {ChatSrvc: chat, UserSrvc: {withUser: () => late.promise},
      $routeParams: cached ? {thread: '102'} : {user: '2'}}, list);
    a.init();
    a.emit('$destroy');
    const route = {thread: '103'};
    const b = controller('query', data, {ChatSrvc: chat, $routeParams: route}, list);
    b.init();
    await flush();
    list.el.scrollTop = 0;
    data.message = 'for B';
    late.resolve(contact(2));
    await flush();
    assert.equal(list.el.scrollTop, 0);
    assert.equal(data.user.id(), 3);
    await a.sendMessage();
    await b.sendMessage();
    assert.deepEqual(sent, [[3, 'for B']]);
    data.message = 'unsent';
    data.user = contact(2);
    b.sendMessage();
    data.user = contact(3);
    route.thread = '104';
    b.sendMessage();
    assert.equal(sent.length, 1);
  }
});

test('Room waits for server echo once, preserves rejected and subsequently edited drafts', async () => {
  const sent = [], echoes = [];
  let Service;
  class Frame {
    cmd(n) {this.command = n; return this;}
    sync() {this.wait = true; return this;}
    write32(id) {this.room = id;}
    writeString(s) {this.message = s;}
    readCmd() {return this.command;}
  }
  vm.runInNewContext(source('service/lup-chat-service'), {GWS_Message: Frame, console: {log() {}},
    angular: {module: () => ({service(n, f) {Service = f;}})}});
  const socket = {sendBinary(m) {const d = deferred(); sent.push({m,d}); return d.promise;}};
  const root = {$on() {}, $broadcast(name, m) {echoes.push([name,m.message]);}};
  const service = new Service(root, {reject: e => Promise.reject(e)}, {}, socket);
  const data = {room: {id: () => 4, inChatRange: () => true}};
  const s = controller('location', data, {ChatSrvc: service});
  data.message = 'draft';
  const first = s.sendMessage();
  s.sendMessage();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].m.wait, true);
  assert.equal(sent[0].m.room, 4);
  sent[0].d.reject('disconnected');
  await first;
  assert.equal(data.message, 'draft');
  assert.deepEqual(s.errors, ['disconnected']);
  const retry = s.sendMessage();
  data.message = 'next';
  sent[1].d.resolve(sent[1].m);
  await retry;
  assert.deepEqual(echoes, [['gws-ws-message', 'draft']]);
  assert.equal(data.message, 'next');
  const next = s.sendMessage();
  sent[2].d.resolve(sent[2].m);
  await next;
  assert.equal(data.message, '');
  assert.equal(data.roomSending, false);
});

test('Late room list keeps position during join and clears unseen arrow at the bottom', async () => {
  const data = {room: {id: () => 4, inChatRange: () => true}}, list = {}, slow = deferred();
  const s = controller('location', data, {ChatSrvc: {join: () => slow.promise}}, list);
  s.init();
  data.selectedTab = 1;
  const joining = s.chatVisible();
  list.el = {scrollTop: 0, scrollHeight: 850, clientHeight: 300};
  s.bindChatScroll();
  list.el.touchstart();
  slow.resolve();
  await joining;
  assert.equal(list.el.scrollTop, 0);
  s.emit('lup-room-message', data.room, {isOwnMessage: () => false});
  assert.equal(data.newRoomMessages, true);
  list.el.scrollTop = 550;
  list.el.scroll();
  assert.equal(data.newRoomMessages, false);
  s.emit('$destroy');
  assert.equal(list.el.scroll, undefined);
});

test('First chat visit catches up after a fast join and a late template, only once', async () => {
  const data = {room: {id: () => 4, inChatRange: () => true}}, list = {};
  const s = controller('location', data, {ChatSrvc: {join: async () => {}}}, list);
  assert.equal(data.chatOpened, false);
  data.selectedTab = 1;
  await s.openChatTab();
  list.el = {scrollTop: 0, scrollHeight: 1250, clientHeight: 300};
  s.bindChatScroll();
  assert.equal(list.el.scrollTop, 1250);
  list.el.scrollTop = 0;
  list.el.scroll();
  s.openVisitorsTab();
  data.selectedTab = 1;
  await s.openChatTab();
  assert.equal(list.el.scrollTop, 0);
});

test('Room follows both senders at the end and resumes after catching up', async () => {
  const data = {room: {id: () => 4, inChatRange: () => true}};
  const el = {scrollTop: 0, scrollHeight: 950, clientHeight: 400};
  const s = controller('location', data, {ChatSrvc: {join: async () => {}}}, {el});
  data.selectedTab = 1;
  await s.openChatTab();
  for (const own of [false, true]) {
    el.scrollTop = el.scrollHeight - el.clientHeight;
    el.scroll();
    el.scrollHeight += 90;
    s.emit('lup-room-message', data.room, {isOwnMessage: () => own});
    assert.equal(el.scrollTop, el.scrollHeight);
    assert.equal(data.newRoomMessages, false);
  }
  el.scrollTop = 90;
  el.scroll();
  s.emit('lup-room-message', data.room, {isOwnMessage: () => false});
  assert.equal(el.scrollTop, 90);
  assert.equal(data.newRoomMessages, true);
  s.scrollChatToBottom(false);
  assert.equal(el.scrollTop, el.scrollHeight);
  assert.equal(data.newRoomMessages, false);
});

test('Private chat follows only the visible conversation and preserves a draft while reading', async () => {
  const data = {authenticated: true};
  const el = {scrollTop: 0, scrollHeight: 950, clientHeight: 400};
  const current = {...thread(2), addNewMessage() {}};
  const other = {...thread(2), id: () => 999, addNewMessage() {}};
  const chat = {forUser: () => current, forMessage: m => m.thread, loadThreadMessages: async () => {}};
  const s = controller('query', data, {ChatSrvc: chat, UserSrvc: {withUser: async () => contact(2)},
    $routeParams: {user: '2'}}, {el});
  s.init();
  await flush();
  const receive = t => s.emit('lup-query-message', {thread: t, isOwnMessage: () => false});
  data.message = 'draft';
  el.scrollTop = 550;
  el.scroll();
  el.scrollHeight += 80;
  receive(current);
  assert.equal(el.scrollTop, 1030);
  el.scrollTop = 100;
  el.scroll();
  receive(other);
  assert.equal(data.chat, current);
  assert.equal(data.newQueryMessages, false);
  receive(current);
  assert.equal(data.newQueryMessages, true);
  assert.equal(el.scrollTop, 100);
  s.latestQueryMessages();
  assert.equal(el.scrollTop, 1030);
  assert.equal(data.newQueryMessages, false);
  assert.equal(data.message, 'draft');
});

test('Resizing the keyboard or late content follows only an active, bottom-pinned list', () => {
  let resize, active = true, disconnected = false;
  const observed = [], stack = {};
  const el = {scrollTop: 0, scrollHeight: 950, clientHeight: 400, querySelector: () => stack};
  const window = {ResizeObserver: class {
    constructor(cb) { resize = cb; }
    observe(target) { observed.push(target); }
    disconnect() { disconnected = true; }
  }};
  vm.runInNewContext(source('util/lup-chat-tail'), {window});
  const tail = window.LupChatTail(el, () => active, () => {});
  assert.deepEqual(observed, [el, stack]);
  resize();
  assert.equal(el.scrollTop, 950);
  el.scrollTop = 550;
  el.clientHeight = 210;
  resize();
  assert.equal(el.scrollTop, 950);
  el.scrollTop = 150;
  tail.scrolled();
  el.scrollHeight += 70;
  resize();
  assert.equal(el.scrollTop, 150);
  tail.jump();
  assert.equal(el.scrollTop, 1020);
  active = false;
  el.scrollHeight += 75;
  resize();
  assert.equal(el.scrollTop, 1020);
  tail.dispose();
  assert.ok(disconnected);
  active = true;
  resize();
  assert.equal(el.scrollTop, 1020);
});

test('Inactive chat neither marks messages read nor takes focus after a late join', async () => {
  const slow = deferred(), read = [], hints = [];
  let near = true;
  const data = {room: {id: () => 4, inChatRange: () => near}};
  const s = controller('location', data, {
    ChatSrvc: {join: () => slow.promise, markRead: msg => read.push(msg)},
    HelpSrvc: {showHelp: key => hints.push(key)}
  });
  data.selectedTab = 1;
  const joining = s.openChatTab();
  s.onMessageRead('visible');
  s.openVisitorsTab();
  s.visitorsVisible();
  slow.resolve();
  await joining;
  s.onMessageRead('hidden');
  near = false;
  data.selectedTab = 1;
  s.onMessageRead('outside');
  near = true;
  s.emit('$destroy');
  s.onMessageRead('disposed');
  assert.deepEqual(read, ['visible']);
  assert.deepEqual(hints, ['help_visitors']);
});

test('Late GPS result cannot switch from Online to a previously requested Chat', async () => {
  const gps = deferred(), data = {room: {id: () => 4, inChatRange: () => true}};
  const s = controller('location', data, {
    $location: {path: () => '/location/4/chat'},
    PositionSrvc: {hasPosition: () => false, probe: () => gps.promise},
    CommentSrvc: {withOwnComment: () => new Promise(() => {})}
  });
  s.loadTopComments = () => {};
  s.afterLoadedRoom();
  s.openVisitorsTab();
  s.visitorsVisible();
  gps.resolve();
  await flush();
  assert.equal(data.selectedTab, 2);
  assert.equal(data.chatOpened, false);
});

test('Regional GPS completion cannot join or navigate after a newer tab choice', async () => {
  for (const step of ['probe', 'update', 'stay', 'destroy']) {
    const gps = deferred(), update = deferred();
    let near = false, joins = 0;
    const data = {room: {id: () => 4, inChatRange: () => near}};
    const s = controller('location', data, {
      PositionSrvc: {hasPosition: () => near, probe: () => gps.promise},
      ChatSrvc: {join: async () => { joins++; }}
    });
    s.updatePosition = () => update.promise;
    const action = s.openPlaceChat();
    if (step === 'probe') s.openVisitorsTab();
    gps.resolve({});
    await flush();
    if (step === 'update') s.visitorsVisible();
    if (step === 'destroy') s.emit('$destroy');
    near = true;
    update.resolve();
    await action;
    assert.equal(joins, 0);
    assert.equal(data.selectedTab, step === 'stay' ? 1 : step === 'probe' ? 2 : 0);
    if (step === 'stay') {
      await s.openChatTab();
      assert.equal(joins, 1);
    }
  }
});

test('A delayed confirmation in either chat respects scrolling since send', async () => {
  for (const page of ['location', 'query']) {
    const sent = deferred(), data = {authenticated: true, room: {id: () => 4, inChatRange: () => true}};
    const el = {scrollTop: 0, scrollHeight: 950, clientHeight: 400};
    const current = {...thread(2), addNewMessage() {}};
    const s = controller(page, data, {ChatSrvc: {join: async () => {}, forThreadId: () => current,
      forMessage: () => current, loadThreadMessages: async () => {},
      sendMessage: () => sent.promise, sendQuery: () => sent.promise}, $routeParams: {thread: '102'}}, {el});
    if (page === 'location') { data.selectedTab = 1; await s.openChatTab(); }
    else { s.init(); await flush(); }
    data.message = 'sent';
    const send = s.sendMessage();
    el.scrollTop = 180;
    el.scroll();
    el.scrollHeight += 90;
    if (page === 'query') s.emit('lup-query-message', {isOwnMessage: () => true});
    else s.emit('lup-room-message', data.room, {isOwnMessage: () => true});
    sent.resolve();
    await send;
    assert.equal(data.message, '');
    assert.equal(el.scrollTop, 180);
  }
});

test('Late in-view callbacks only mark messages from the active private thread', async () => {
  const read = [], msg = {}, current = {...thread(2), messages: [msg]};
  const s = controller('query', {authenticated: true}, {ChatSrvc: {
    forThreadId: () => current, loadThreadMessages: async () => {},
    updateReadState: async m => read.push(m)}, $routeParams: {thread: '102'}});
  s.init();
  await flush();
  s.onMessageRead({});
  s.onMessageRead(msg);
  s.emit('$destroy');
  s.onMessageRead(msg);
  assert.deepEqual(read, [msg]);
});

test('Room transport matches binary replies and never shows a rejected message', async () => {
  const constructors = {}, replies = [], requests = [];
  const ctx = {
    console: {log() {}}, window: {addEventListener() {}}, LUP_CONFIG: {}, sprintf: () => '',
    angular: {module: () => ({service(name, fn) { constructors[name] = fn; }})}
  };
  for (const file of ['model/gws-message', 'service/lup-websocket-service', 'service/lup-chat-service']) {
    vm.runInNewContext(source(file), ctx);
  }
  const q = {defer: deferred, reject: e => Promise.reject(e), resolve: v => Promise.resolve(v)};
  const root = {$on() {}, $evalAsync(fn) {fn();}, $broadcast(event, m) {
    replies.push([event, m.readCmd(), m.read32(), m.read32(), m.read32(), m.readString()]);
  }};
  const socket = new constructors.WebsocketSrvc(q, root, {}, {});
  socket.CONNECTED = true;
  socket.SOCKET = {send(buffer) {requests.push(new ctx.GWS_Message(buffer));}};
  const service = new constructors.ChatSrvc(root, q, {}, socket);
  const target = {id: () => 4};
  function reply(cmd) {
    const sent = requests.shift();
    assert.equal(sent.readCmd(), 0x1107);
    assert.ok(sent.isSync());
    const mid = sent.readMid();
    assert.equal(sent.read32(), 4);
    return new ctx.GWS_Message().cmd(0x8000 | cmd).write24(mid);
  }
  const ok = service.sendMessage(target, 'Hallo');
  assert.equal(replies.length, 0);
  socket.onBinaryMessage({data: reply(0x1107).write32(100).write32(1).write32(4).writeString('Hallo').binaryBuffer()});
  await ok;
  assert.deepEqual(replies, [['gws-ws-message', 0x1107, 100, 1, 4, 'Hallo']]);
  const denied = service.sendMessage(target, 'nicht erlaubt');
  socket.onBinaryMessage({data: reply(0).write16(1).writeString('err_not_in_room').binaryBuffer()});
  await assert.rejects(denied, e => e === 'err_not_in_room');
  assert.equal(replies.length, 1);
});
