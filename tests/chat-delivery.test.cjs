'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the real frame decoder, service, controller and effects with only
// binary fixtures and a deferred, in-memory transport. No browser or socket.
function fixture() {
  const ctors = {}, listeners = {}, sent = [], broadcasts = [], effects = [], logs = [];
  const register = (name, fn) => { ctors[name] = fn; };
  const on = (name, fn) => { listeners[name] = fn; };
  const actor = id => ({id: () => id, isSelf: () => Number(id) === 1, isAuthed: () => true, friends: () => 0});
  const ctx = {
    angular: {module: () => ({controller: register, service: register})},
    console: {log: (...args) => logs.push(args), warn() {}},
    document: {cookie: ''}, location: {hash: '#!/query/user/2'},
    GWF_USER: actor('1'), LUP_CONFIG: {}, LUPRoom: {}, LUPRoomVisit: {}, LUPNotification: {}, LUPComment: {},
    LUPAudio: {play: name => effects.push(name)}, navigator: {vibrate: ms => effects.push(ms)}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of ['model/gws-message', 'model/lup-query-message', 'model/lup-query-thread',
    'service/lup-type-service', 'service/lup-chat-service', 'service/lup-fx-service', 'controller/lup-ctrl']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), ctx);
  }
  const scope = {$on: on, $watch() {}};
  const root = {$on: on, $broadcast(name, message) {broadcasts.push([name, message.id()]);}};
  const rooms = {};
  const deps = {
    RoomSrvc: {getRoom: id => rooms[id], getOrCreate: id => rooms[id]},
    $scope: scope, $rootScope: root, $translate: {use: async () => {}, instant: k => k},
    $q: {resolve: x => Promise.resolve(x), when: x => Promise.resolve(x), reject: x => Promise.reject(x)},
    RequestSrvc: {sendGWF: () => new Promise(() => {})}, UserSrvc: {getOrCreate: actor},
    WebsocketSrvc: {sendBinary: frame => new Promise((resolve, reject) => sent.push({frame, resolve, reject}))},
    NotificationSrvc: {unreadNotificationCount: () => 0, requests: 0, async queryUnreadNotificationCount() {this.requests++;}},
    ErrorSrvc: {showMessage() {}}
  };
  function construct(name) {
    const ctor = ctors[name];
    return new ctor(...ctor.toString().match(/function\(([^)]*)\)/)[1].split(',').map(p => deps[p.trim()] || {}));
  }
  const types = deps.TypeSrvc = construct('TypeSrvc');
  const int = {type:'GDO\\Core\\GDT_Int', options:{bytes:4, primary:true}};
  const user = {type:'GDO\\Core\\GDT_Object', options:{table:'user'}};
  const str = {type:'GDO\\Core\\GDT_String'}, date = {type:'GDO\\Date\\GDT_Timestamp'};
  types.TYPES = {};
  types.FIELDS = {
    user: {user_id:int},
    'GDO\\LinkUUp\\LUP_QueryMessage': {
      lupqm_id:int, lupqm_thread:int, lupqm_from:user, lupqm_to:user, lupqm_text:str,
      lupqm_created:date, lupqm_delivered:date, lupqm_read:date, lupqm_ack:str
    },
    'GDO\\LinkUUp\\LUP_QueryThread': {
      lupqt_id:int, lupqt_user_a:user, lupqt_user_b:user, lupqt_created:date, lupqt_updated:date,
      lupqt_last_text:str, lupqt_a_deleted:str, lupqt_b_deleted:str
    }
  };
  const chat = deps.ChatSrvc = construct('ChatSrvc');
  deps.FXSrvc = construct('FXSrvc');
  construct('LUPCtrl');
  scope.updateNotificationCount = root.updateNotificationCount;
  scope.data.authenticated = true;
  chat.UNREAD = 0;
  function frame(cmd, ...rows) {
    const f = new ctx.GWS_Message().cmd(cmd);
    for (const row of rows) {
      const {id = 7, thread = 32, from = 2, to = 1, text = 'Test + Grüße', time = 3, delivered = 0, read = 0, ack = 0} = row;
      if (cmd === 0x110C) f.write32(1);
      else if (cmd === 0x1109) f.write32(id).write32(delivered).write32(read).write8(ack);
      else if (cmd === 0x110A) {
        f.write32(thread).write32(from).write32(to).writeDouble(1).writeDouble(time).writeString(text).writeString('0').writeString('0');
      } else {
        f.write32(id).write32(thread).write32(from).write32(to).writeString(text)
          .writeDouble(time).writeDouble(delivered).writeDouble(read).writeString(String(ack));
      }
    }
    const result = new ctx.GWS_Message(f.binaryBuffer());
    result.readCmd();
    return result;
  }
  const push = row => scope.cmd_1108(frame(0x1108, row));
  return {chat, scope, sent, broadcasts, effects, frame, push, actor, listeners, logs, notices: deps.NotificationSrvc, rooms, ctx, socket: deps.WebsocketSrvc};
}

test('Separate encodings of one push trigger one row, badge, sound, vibration and UI event', () => {
  const {chat, scope, push, broadcasts, effects, logs} = fixture();
  push({}); push({});
  assert.equal(chat.QUERIES[0].messages.length, 1);
  assert.equal(scope.data.pmCount, 1);
  assert.deepEqual(effects, ['privateMessage', 500]);
  assert.deepEqual(broadcasts, [['lup-query-message', 7]]);
  assert.doesNotMatch(JSON.stringify(logs), /Test \+ Grüße/);
  push({id:9, text:'latest'}); push({id:8, text:'older'}); push({});
  assert.deepEqual(Array.from(chat.QUERIES[0].messages, m => m.id()), [7, 8, 9]);
  assert.equal(chat.QUERIES[0].lastText(), 'latest');
});

test('A receipt cannot be undone by stale delivery, history or status frames; no duplicate read', async () => {
  const {chat, scope, sent, push, frame, effects} = fixture();
  push({});
  const thread = chat.QUERIES[0], msg = thread.messages[0];
  const history = chat.loadThreadMessages(thread);
  scope.cmd_1109(frame(0x1109, {delivered:5, read:6, ack:1}));
  scope.cmd_1109(frame(0x1109, {delivered:4}));
  push({});
  sent[0].resolve(frame(0x110B, {}));
  await history;
  await chat.updateReadState(msg);
  assert.equal(sent.length, 1);
  assert.equal(thread.messages[0], msg);
  assert.deepEqual([msg.delivered(), msg.read(), msg.isAcknowledged()], [5000, 6000, true]);
  assert.equal(scope.data.pmCount, 0);
  assert.deepEqual(effects, ['privateMessage', 500]);
});

test('Wrong participant, thread, altered existing message or truncated push never mutates the bound row', async () => {
  const {chat, scope, sent, push, frame, broadcasts} = fixture();
  push({});
  push({from:3, id:8}); push({to:3, thread:33, id:8}); push({thread:41}); push({text:'different'});
  const broken = frame(0x1108, {id:8}); broken.LENGTH--;
  scope.cmd_1108(broken);
  assert.deepEqual(Object.keys(chat.MESSAGES), ['7']);
  assert.equal(chat.MESSAGES[7].text(), 'Test + Grüße');
  assert.equal(broadcasts.length, 1);
  const history = chat.loadThreadMessages(chat.QUERIES[0]);
  sent[0].resolve(frame(0x110B, {id:10}, {id:11, thread:33}));
  await assert.rejects(history);
  assert.deepEqual(Object.keys(chat.MESSAGES), ['7']);
  const read = chat.updateReadState(chat.MESSAGES[7]);
  sent[1].resolve(frame(0x1109, {id:8, read:9}));
  await assert.rejects(read);
  assert.equal(chat.MESSAGES[7].isRead(), false);
  assert.equal(chat.MESSAGES[7].pending, false);
});

test('Pending send survives a view change; confirmation for a new thread clears only the matching draft', async () => {
  const {chat, actor, sent, frame, broadcasts} = fixture();
  const pending = chat.sendQuery(actor(2), 'Hallo', 32, ' Hallo ');
  assert.equal(chat.queryPending('2'), pending);
  assert.equal(chat.sendQuery(actor('2'), 'Hallo', 32), pending);
  await assert.rejects(chat.sendQuery(actor(2), 'Warte', 32));
  assert.equal(sent.length, 1);
  chat.saveQueryView('2', '32', {draft:' Hallo ', anchor:{id:'10', offset:-7}});
  chat.saveQueryView(2, 33, {draft:'other'});
  sent[0].resolve(frame(0x1108, {id:10, from:1, to:2, text:'Hallo', thread:33}));
  const confirmed = await pending;
  assert.equal(confirmed.threadId(), 33);
  assert.equal(chat.queryPending(2), null);
  assert.equal(chat.getQueryView(2, 32).draft, '');
  assert.equal(chat.getQueryView(2, 32).anchor.offset, -7);
  assert.equal(chat.getQueryView(2, 33).draft, 'other');
  assert.deepEqual(broadcasts, [['lup-query-message', 10]]);
  const repeat = chat.sendQuery(actor(2), 'Hallo', 33);
  sent[1].resolve(frame(0x1108, {id:11, from:1, to:2, text:'Hallo', thread:33}));
  await repeat;
  assert.equal(chat.getQueryView(2, 33).draft, 'other');
  assert.equal(chat.QUERIES[0].messages.length, 2);
});

test('Missing, rejected or foreign echo never clears a draft, inserts a row or resends automatically', async () => {
  const {chat, actor, sent, frame, broadcasts} = fixture();
  chat.saveQueryView(2, 0, {draft:'Hallo'});
  for (const reply of [null, frame(0x1109, {}), frame(0x1108, {from:1,to:3,text:'Hallo'}),
    frame(0x1108, {from:1,to:2,text:'different'}), frame(0x1108, {text:'Hallo'})]) {
    const pending = chat.sendQuery(actor(2), 'Hallo', 0);
    sent.at(-1).resolve(reply);
    await assert.rejects(pending);
    assert.equal(chat.queryPending(2), null);
  }
  const failed = chat.sendQuery(actor(2), 'Hallo', 0);
  sent.at(-1).reject(new Error('offline'));
  await assert.rejects(failed, /offline/);
  assert.equal(sent.length, 6);
  assert.equal(chat.getQueryView(2, 0).draft, 'Hallo');
  assert.deepEqual(Object.keys(chat.MESSAGES), []);
  assert.deepEqual(broadcasts, []);
});

test('A pending send first discovered by history confirms without an extra event; wrong target cannot send', async () => {
  const {chat, actor, sent, frame, push, broadcasts} = fixture();
  push({});
  await assert.rejects(chat.sendQuery(actor(3), 'Test', 32));
  assert.equal(sent.length, 0);
  const own = {from:1, to:2, text:'Hallo', id:8};
  const pending = chat.sendQuery(actor(2), 'Hallo', 32);
  const history = chat.loadThreadMessages(chat.QUERIES[0]);
  sent[1].resolve(frame(0x110B, own));
  await history;
  sent[0].resolve(frame(0x1108, own));
  assert.equal(await pending, chat.MESSAGES[8]);
  assert.equal(chat.QUERIES[0].messages.length, 2);
  assert.deepEqual(broadcasts, [['lup-query-message', 7]]);
});

test('An old push cannot restore a removed thread, while a new message can', async () => {
  const {chat, sent, frame, push, broadcasts} = fixture();
  push({});
  chat.saveQueryView(2, 32, {draft:'Test'});
  const remove = chat.deleteQuery(chat.QUERIES[0]);
  sent[0].resolve(frame(0x110C, {}));
  await remove;
  push({});
  assert.equal(chat.getQueryView(2, 32), null);
  assert.equal(chat.QUERIES.length, 0);
  push({id:9, time:7}); push({});
  assert.equal(chat.QUERIES[0].messages.length, 1);
  assert.deepEqual(broadcasts, [['lup-query-message', 7], ['lup-query-message', 9]]);
});

test('Refreshes coalesce across shell and view, retain bound histories and skip superseded metadata', async () => {
  const {chat, actor, sent, frame, listeners, notices, push} = fixture();
  const cold = chat.loadChats(1);
  sent[0].resolve(frame(0x110A, {})); await cold;
  const original = chat.forUser(actor(2));
  push({time:4});
  assert.equal(chat.forUser(actor('2')), original);
  await chat.loadChats('1');
  listeners['lup-session-restored']();
  listeners['lup-session-restored']();
  const refresh = chat.loadChats(1, true);
  assert.equal(chat.loadChats('1'), refresh);
  assert.equal(sent.length, 2);
  assert.equal(notices.requests, 1);
  sent[1].resolve(frame(0x110A, {time:5, text:'updated'}, {time:6, thread:33}));
  await refresh;
  assert.equal(chat.forThreadId(32), original);
  assert.equal(original.messages.length, 1);
  assert.equal(original.lastText(), 'updated');
  assert.equal(chat.forUser(actor(2)).id(), 33);
  const again = chat.loadChats(1, true);
  push({id:11, time:8, text:'latest'});
  sent[2].resolve(frame(0x110A, {time:7, text:'old'})); await again;
  assert.equal(original.lastText(), 'latest');
  await assert.rejects(chat.loadChats(7, true));
  assert.equal(sent.length, 3);
});

test('Bounded RAM snapshots are independent, reset blocks old sends and reloads for the same account', async () => {
  const {chat, actor, sent, frame, broadcasts} = fixture();
  const state = {draft:'Test', anchor:{id:'1', offset:5}};
  chat.saveQueryView(2, 0, state);
  state.anchor.offset = 9;
  const copy = chat.getQueryView(2, 0);
  assert.equal(copy.anchor.offset, 5);
  copy.anchor.offset = 13;
  assert.equal(chat.getQueryView('2', '0').anchor.offset, 5);
  assert.equal(chat.getQueryView(3, 0), null);
  chat.saveQueryView(2, 0, null);
  assert.equal(chat.getQueryView(2, 0), null);
  for (let i=1; i<=25; i++) chat.saveQueryView(2, i, state);
  assert.equal(chat.getQueryView(2, 1), null);
  const old = chat.sendQuery(actor(2), 'Test', 25), list = chat.loadChats(1);
  chat.reset();
  assert.equal(chat.getQueryView(2, 25), null);
  assert.equal(chat.queryPending(2), null);
  chat.saveQueryView(2, 25, state);
  const active = chat.sendQuery(actor(2), 'Test', 25);
  sent[0].resolve(frame(0x1108, {from:1,to:2,text:'Test'}));
  sent[1].resolve(frame(0x110A, {}));
  await Promise.all([old, list]);
  assert.equal(chat.queryPending(2), active);
  assert.equal(chat.getQueryView(2, 25).draft, 'Test');
  assert.equal(chat.QUERIES.length, 0);
  assert.deepEqual(broadcasts, []);
  sent[2].resolve(frame(0x1108, {from:1,to:2,text:'Test'}));
  await active;
  assert.equal(chat.getQueryView(2, 25).draft, '');
});

test('A pending list cannot restore a removed preview or overwrite the next real message', async () => {
  for (const pushFirst of [true, false]) {
    const {chat, sent, frame, push} = fixture();
    push({});
    const oldList = chat.loadChats(1, true);
    const remove = chat.deleteQuery(chat.forThreadId(32));
    sent[1].resolve(frame(0x110C, {}));
    await remove;
    const incoming = () => push({id:9, time:7, text:'Neu'});
    if (pushFirst) incoming();
    sent[0].resolve(frame(0x110A, {time:10, text:'alt'}, {thread:33}));
    await oldList;
    assert.ok(chat.forThreadId(33));
    if (!pushFirst) {
      assert.equal(chat.forThreadId(32), null);
      incoming();
    }
    assert.equal(chat.forThreadId(32).lastText(), 'Neu');
    const fresh = chat.loadChats(1, true);
    sent[2].resolve(frame(0x110A, {time:12, text:'Aktuell'}));
    await fresh;
    assert.equal(chat.forThreadId(32).lastText(), 'Aktuell');
  }
});

test('Only fresh own presence or a complete snapshot confirms the current room and connection', async () => {
  const {chat, scope, socket, rooms, ctx, broadcasts, listeners} = fixture();
  const here = rooms[4] = {id: () => '4', USERS: [ctx.GWF_USER],
    addUser(u) { this.USERS.push(u); }, isSelfInRoom() { return this.USERS.some(u => u.isSelf()); }};
  rooms[5] = {...here, id: () => 5, USERS: []};
  const joins = [];
  socket.SOCKET = {};
  socket.withConnection = async () => {};
  socket.sendBinary = async m => { joins.push(m.CMD); };
  ctx.GWF_POSITION = {lat:1, lng:2};
  function snapshot(id, ...users) {
    const out = new ctx.GWS_Message().cmd(0x1105).write32(id);
    users.forEach(u => out.write32(u));
    const input = new ctx.GWS_Message(out.binaryBuffer());
    input.readCmd();
    scope.cmd_1105(input);
  }
  snapshot(4,1);
  await chat.join(here);
  assert.equal(chat.roomConfirmed(here), false);
  snapshot(5,1);
  assert.equal(chat.roomConfirmed(here), false);
  const clipped = () => {
    const msg = new ctx.GWS_Message(new ctx.GWS_Message().cmd(0x1105).write32(4).write32(1).write8(0).binaryBuffer());
    msg.readCmd();
    scope.cmd_1105(msg);
  };
  clipped();
  assert.equal(chat.roomConfirmed(here), false);
  snapshot(4,1);
  snapshot(4,1);
  assert.equal(chat.roomConfirmed(here), true);
  assert.equal(broadcasts.filter(([name]) => name === 'lup-room-confirmed').length, 1);
  const confirmedUsers = here.USERS;
  clipped();
  assert.equal(here.USERS, confirmedUsers);
  socket.SOCKET = {};
  assert.equal(chat.roomConfirmed(here), false);
  listeners['gws-ws-disconnect']();
  snapshot(4,1);
  await chat.join(here);
  assert.equal(chat.roomConfirmed(here), false);
  const own = new ctx.GWS_Message(new ctx.GWS_Message().cmd(0x1103).writeDouble(27).write32(4).write32(1).binaryBuffer());
  own.readCmd();
  scope.cmd_1103(own);
  assert.equal(chat.roomConfirmed(here), true);
  snapshot(4,2);
  assert.equal(chat.roomConfirmed(here), false);
  snapshot(4,1);
  assert.equal(chat.roomConfirmed(here), false);
  assert.deepEqual(joins, [0x1103, 0x1103]);
});
