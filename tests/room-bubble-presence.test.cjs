'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../js/directives/lup-room-signal.js'), 'utf8');
const guest = id => ({id: () => id, isSelf: () => false});

test('Ortschat A → B → A übernimmt keine alten Blasen und zeigt jede Änderung nur einmal', () => {
  let factory;
  const angular = {module: () => ({directive: (_, fn) => { factory = fn; }})};
  vm.runInNewContext(source, {angular, window: {}});
  const pending = new Set();
  const timeout = fn => {pending.add(fn); return fn;};
  timeout.cancel = fn => pending.delete(fn);
  const directive = factory({displayUsers: room => room.USERS}, timeout);
  const events = {};
  const scope = {
    compact: 'true',
    $on: (name, fn) => {events[name] = fn;},
    $watch: (name, fn) => {events[name] = fn;},
    $watchCollection: (read, fn) => {events.refresh = () => fn(read());}
  };
  directive.link(scope);
  function show(id, users) {
    scope.room = {id: () => id, USERS: users};
    events.room();
    events.refresh();
    assert.equal(pending.size, 0);
    assert.equal(scope.signal.length, 0);
    return scope.room;
  }
  const person = guest(9);
  const presence = (room, type) => events['lup-room-presence']({}, room, person, type);
  const old = show(1, [guest(1)]);
  old.USERS.push(person);
  presence(old, 'join');
  assert.equal(scope.faces[0], person);
  assert.equal(pending.size, 1);
  const other = show(2, [guest(2)]);
  const current = show(1, [guest(1)]);
  presence(other, 'join');
  presence(old, 'join'); // Gleiche Raum-ID, aber kein neuer Gast im aktuellen Raum.
  assert.equal(scope.signal.length, 0);
  current.USERS = [guest(1), person];
  presence(old, 'join'); // Der neue Stand liegt vor, der Watcher ist noch nicht gelaufen.
  assert.equal(scope.signal.length, 0);
  events.refresh(); // Die Teilnehmerliste allein kündigt keinen Eintritt an.
  presence(current, 'join');
  assert.equal(scope.signal.length, 0);
  for (const type of ['part', 'join', 'part']) {
    if (type === 'join') current.USERS.push(person);
    else current.USERS.pop();
    presence(current, type);
    events.refresh();
    const change = scope.signal[0];
    assert.equal(change.join, type === 'join');
    assert.equal(scope.faces.includes(person), change.join);
    presence(current, type);
    assert.equal(scope.signal[0], change);
    assert.equal(pending.size, 1);
  }
  events.$destroy();
  assert.equal(pending.size, 0);
});

test('Nur vollständige und neue Präsenzänderungen erzeugen Ton und Hinweis', () => {
  let controller;
  const ctx = {
    angular: {module: () => ({controller: (_, fn) => {controller = fn;}})},
    console: {log() {}, warn() {}}, document: {cookie: ''}, location: {hash: ''}, LUP_CONFIG: {},
    LUPRoomVisit: {}, LUP_QueryThread: {}, LUP_QueryMessage: {}, LUPNotification: {}, LUPComment: {},
    GWF_USER: {id: () => 1, isSelf: () => true}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const file of ['model/gws-message', 'model/lup-room', 'controller/lup-ctrl']) {
    vm.runInContext(fs.readFileSync(require.resolve('../js/' + file + '.js'), 'utf8'), ctx);
  }
  const room = new ctx.LUPRoom({room_id: 3});
  const scope = {$on() {}, $watch() {}};
  const calls = [];
  const services = {
    $scope: scope, $rootScope: {$on() {}, $broadcast: (name, r, u, type) => calls.push(type)},
    $translate: {use: async () => {}, instant: k => k},
    RequestSrvc: {sendGWF: () => new Promise(() => {})},
    RoomSrvc: {getRoom: id => id === 3 && room},
    UserSrvc: {getOrCreate(id) {calls.push('get' + id); return id === 1 ? ctx.GWF_USER : guest(id);}},
    ChatSrvc: {leftRoom: () => calls.push('left'), confirmRoom: () => calls.push('own'), noteEvent: () => calls.push('note')},
    FXSrvc: {play: () => calls.push('sound')}
  };
  const args = controller.toString().match(/function\(([^)]*)\)/)[1].split(',');
  controller(...args.map(arg => services[arg.trim()] || {}));
  function push(command, bytes = 16, truncated = false, id = 9) {
    const data = new ctx.GWS_Message().cmd(command).writeDouble(27).write32(3).write32(id).binaryBuffer();
    const message = new ctx.GWS_Message(data.slice(0, 2 + bytes));
    message.readCmd();
    message.TRUNCATED = truncated;
    scope['cmd_' + command.toString(16)](message);
  }
  const join = 0x1103, part = 0x1104;
  room.USERS = [guest(9)];
  for (const command of [part, join]) {
    for (let size = 0; size < 16; size++) push(command, size);
    push(command, 16, true);
  }
  assert.deepEqual(calls, []);
  assert.equal(room.USERS.length, 1);
  push(join); // Bereits im vollständigen Snapshot, noch vor dem Watcher.
  assert.deepEqual(calls, []);
  push(part); push(part);
  assert.equal(room.USERS.length, 0);
  assert.deepEqual(calls.splice(0), ['left', 'part', 'sound']);
  push(join); push(join);
  assert.equal(room.USERS.length, 1);
  assert.deepEqual(calls.splice(0), ['get9', 'note', 'join', 'sound']);
  room.USERS = [ctx.GWF_USER];
  push(join, 16, false, 1);
  room.USERS = [];
  push(part, 16, false, 1);
  assert.deepEqual(calls, ['own', 'left']);
});

test('Mobile Blasen enden bei Tastatur, Wechsel und schnellem Wiedereintritt ohne Wiederholung', () => {
  let factory, keyboard=false, observer, disconnected=false;
  const hooks={}, events={}, pending=new Set();
  const angular={module:()=>({directive:(_,fn)=>{factory=fn;}})};
  const media={
    matches:true,
    addEventListener:(k,fn)=>{hooks[k]=fn;},
    removeEventListener:k=>{delete hooks[k];}
  };
  const doc={...media,hidden:false,documentElement:{classList:{contains:()=>keyboard}}};
  const window={matchMedia:()=>media,innerHeight:844,MutationObserver:class {
    constructor(fn){observer=fn;}
    observe(){}
    disconnect(){disconnected=true;}
  }};
  vm.runInNewContext(source,{angular,document:doc,window});
  function timeout(fn,ms){const id={fn,ms};pending.add(id);return id;}
  timeout.cancel=job=>pending.delete(job);
  const scope={compact:'true',room:{id:()=>9,USERS:[]},$watch:(k,fn)=>{events[k]=fn;},
    $watchCollection:(read,fn)=>{events.snapshot=()=>fn(read());},
    $on:(k,fn)=>{events[k]=fn;},$evalAsync(){}};
  factory({displayUsers:r=>r.USERS},timeout).link(scope);
  const emit=(p,type)=>events['lup-room-presence'](null,scope.room,p,type);
  events.room();
  const same=guest(49);
  scope.room.USERS=Array.from({length:1000},(_,i)=>guest(i+100));
  events.snapshot();
  assert.equal(scope.faces.length,5);
  assert.equal(scope.signal.length,0);
  scope.room.USERS.push(same);emit(same,'join');
  const first=[...pending][0];
  assert.equal(first.ms,590);
  assert.equal(scope.faces.at(-1),same);
  events.snapshot();emit(same,'join');
  assert.equal(pending.size,1);
  scope.room.USERS.pop();emit(same,'part');
  assert.equal([...pending][0].ms,350);
  assert.equal(scope.signal[0].join,false);
  scope.room.USERS.push(same);emit(same,'join');
  first.fn();
  assert.equal(scope.signal[0].join,true);
  assert.equal(scope.faces.filter(p=>p===same).length,1);
  keyboard=true;observer();
  assert.equal(scope.signal.length,0);
  assert.equal(pending.size,0);
  scope.room.USERS.pop();emit(same,'part');
  keyboard=false;observer();events.snapshot();
  assert.equal(pending.size,0);
  assert.equal(scope.signal.length,0);
  scope.room.USERS.push(same);emit(same,'join');
  doc.hidden=true;hooks.visibilitychange();
  assert.equal(pending.size,0);
  doc.hidden=false;hooks.visibilitychange();
  assert.equal(scope.signal.length,0);
  media.matches=false;hooks.change();
  assert.equal(scope.floating,false);
  assert.equal(scope.faces[0],scope.room.USERS[0]);
  events.$destroy();
  assert.deepEqual(hooks,{});
  assert.ok(disconnected);
});
