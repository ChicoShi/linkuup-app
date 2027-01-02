'use strict';
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const src = p => fs.readFileSync(require.resolve('../js/' + p + '.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));

function service() {
  let factory;
  const env = {
    angular: {module: () => ({service(name, fn) {factory = fn;}})},
    console: {warn() {}}, LUPRoom: function Room() {}
  };
  vm.runInNewContext(src('model/gws-message'), env);
  vm.runInNewContext(src('service/lup-room-service'), env);
  const api = {}, ws = {sendBinary(msg) {ws.sent = msg; return Promise.resolve(ws.response);}};
  factory.call(api, {reject: v => Promise.reject(v)}, {}, {}, {}, {}, ws, {});
  const M = env.GWS_Message;
  function response(ids, group=9, trim=0) {
    const m = new M().write32(group).write8(ids.length);
    ids.forEach(id => m.write32(id).writeString('Text & ☕ ' + id));
    const data = m.binaryBuffer();
    ws.response = new M(data.slice(0, data.byteLength - trim));
    ws.response.CMD = 0x1128;
  }
  return {api, ws, response};
}

test('Room bios use one addressed batch and no shared user cache', async () => {
  const {api, ws, response} = service();
  response([7,9]);
  const list = await api.readVisitorBios(9,[7,8,9]);
  assert.deepEqual({...list},{7:'Text & ☕ 7',9:'Text & ☕ 9'});
  assert.equal(ws.sent.CMD,0x1128);
  assert.ok(ws.sent.SYNC > 0);
  assert.deepEqual(Array.from(ws.sent.BUFFER.slice(5)),[0,0,0,9,3,0,0,0,7,0,0,0,8,0,0,0,9]);
  assert.deepEqual(Object.keys(api.CACHE),[]);
  for (const bad of [[],[1,1],[0],[1.5],[-1],[4294967296],Array.from({length:25},(_,i)=>i+1)]) {
    ws.sent = null;
    await assert.rejects(api.readVisitorBios(9,bad));
    assert.equal(ws.sent,null);
  }
});
test('Reject mixed, cut, duplicate and unexpected replies as a whole', async () => {
  const {api, ws, response} = service();
  for (const bad of [[[7],10],[[7,7]],[[7,21]],[[7,8],9,1],[[7],9,14],[[7],9,18]]) {
    response(...bad);
    await assert.rejects(api.readVisitorBios(9,[7,8]));
  }
  response([7]);
  ws.response.CMD = 0x1126;
  await assert.rejects(api.readVisitorBios(9,[7]));
  response([7]); ws.response.LENGTH++;
  await assert.rejects(api.readVisitorBios(9,[7]));
});

function tab() {
  let factory, prev, watch, active = true;
  const doc = {hidden:false, addEventListener(k,f){this[k]=f;}, removeEventListener(k){delete this[k];}};
  const observers = [], calls = [], timers = new Set(), listeners = {};
  const rows = Array.from({length:29},(_,i)=>({dataset:{visitor:String(i+1)},id:()=>i+1,isSelf:()=>false}));
  class Observer {
    constructor(fn){this.fn=fn; observers.push(this);}
    observe() {}
    disconnect() {this.stopped=true;}
    show(which,show=true) {this.fn(which.map(target=>({target,isIntersecting:show})));}
  }
  const env={angular:{module:()=>({directive(k,f){factory=f;}})},document:doc,window:{IntersectionObserver:Observer}};
  vm.runInNewContext(src('directives/lup-room-bios'),env);
  function timeout(fn,delay){const t={fn,delay}; timers.add(t);return t;}
  timeout.cancel=t=>timers.delete(t);
  const run=delay=>{for(const t of [...timers])if(t.delay===delay&&timers.delete(t))t.fn();};
  const socket={SOCKET:{}}, api={readVisitorBios(id,ids){
    return new Promise((ok,fail)=>calls.push({id,ids,ok,fail}));
  }};
  const scope={
    data:{room:{id:()=>9},user:{},selectedTab:2,sessionRevision:1},
    $on(k,f){listeners[k]=f;},$evalAsync(f){f();},$watchCollection(read,reload){
      watch=()=>{const state=read(); if((!prev!==!state)||state?.some((v,i)=>prev[i]!==v)){prev=state;reload();}};
    },
    sortedVisitors:()=>rows, visitorActionsAvailable:()=>active,roomChatReady:()=>true
  };
  const settings={sessionRevision:1};
  factory(api,socket,timeout,settings).link(scope,[{querySelectorAll:()=>rows}]);
  function start(count=2){watch();run(0);observers.at(-1).show(rows.slice(0,count));run(55);}
  return {scope, settings, browser:env.window, socket, calls, observers, rows, doc, listeners, timers, run, start, watch, revoke(){active=false;watch();}};
}
test('A → B → A, same account reconnect, hide, leave and teardown invalidate old responses',async()=>{
  for (const kind of ['room','session','socket','hidden','destroy','exit','tab']) {
    const f=tab(), d=f.scope.data;
    f.start();
    if(kind==='room'){const a=d.room;d.room={id:()=>11};f.watch();d.room=a;f.start();}
    if(kind==='session'){d.sessionRevision++;f.start();}
    if(kind==='socket'){f.socket.SOCKET={};f.start();}
    if(kind==='hidden'){f.doc.hidden=true;f.doc.visibilitychange();}
    if(kind==='destroy')f.listeners.$destroy();
    if(kind==='exit')f.revoke();
    if(kind==='tab'){d.selectedTab=0;f.watch();}
    const fresh=f.calls.length===2;
    if(fresh){f.calls[1].ok({1:'new'});await tick();}
    f.calls[0].ok({1:'old'});await tick();
    assert.equal(f.scope.visitorBios[1],fresh?'new':undefined,kind);
    f.listeners.$destroy();assert.equal(f.timers.size,0);
    assert.equal(f.doc.visibilitychange,undefined);
  }
});
test('Viewport batches, stable scroll, bounded renewal, no automatic retry after failure',async()=>{
  const f=tab();f.start(29);
  assert.equal(f.calls[0].ids.length,24);
  f.calls[0].ok({1:'hello'});await tick();f.run(55);
  assert.equal(f.calls[1].ids.length,5);
  f.calls[1].ok({});await tick();
  const o=f.observers[0];
  o.show(f.rows,false);o.show(f.rows);f.run(55);
  assert.equal(f.calls.length,2);
  assert.equal(f.scope.visitorBios[1],'hello');
  f.run(60000);assert.equal(f.scope.visitorBios[1],undefined);
  f.start();
  f.calls[2].fail('offline');await tick();f.run(60000);f.run(55);
  assert.equal(f.calls.length,3);
  assert.equal(f.timers.size,0);
});

function ownTab() {
  const f = tab(), d = f.scope.data;
  d.roomReady = d.authenticated = true;
  f.scope.currentRoom = room => room === d.room;
  f.browser.GWF_USER = d.user = {id:()=>1};
  Object.assign(f.rows[0], {id:()=>1, isSelf:()=>true});
  f.settings.CACHE = {
    user:{user_id:'1'}, AboutMe:{about_me:{options:{var:'  Ein  🌿\nAbend  '}, value:'Draft'}},
    LinkUUp:{lup_status:{options:{var:'Header'}}}
  };
  return f;
}
test('Own Online row uses the saved AboutMe field even without a chat echo', async()=>{
  const f = ownTab();
  f.start();
  assert.equal(f.scope.visitorBios[1],'Ein 🌿 Abend');
  assert.deepEqual([...f.calls[0].ids],[2]);
  f.calls[0].ok({1:'old',2:'Allowed'});await tick();
  assert.equal(f.scope.visitorBios[1],'Ein 🌿 Abend');
  assert.equal(f.scope.visitorBios[2],'Allowed');
  f.scope.roomChatReady=()=>false;
  f.watch();f.run(0);f.run(55);
  assert.equal(f.scope.visitorBios[1],'Ein 🌿 Abend');
  assert.equal(f.scope.visitorBios[2],undefined);
  assert.equal(f.calls.length,1);
  f.settings.CACHE.AboutMe.about_me.options.var='';
  f.watch();
  assert.equal(f.scope.visitorBios[1],undefined);
  f.listeners.$destroy();
});
test('Own excerpt requires matching settings, session and an actual self row', ()=>{
  for (const change of [
    f=>f.settings.CACHE.user.user_id='2', f=>f.settings.sessionRevision++,
    f=>f.browser.GWF_USER={id:()=>2}, f=>f.rows[0].isPreview=true,
    f=>f.rows[0].isSelf=()=>false, f=>f.scope.data.authenticated=false,
    f=>f.scope.currentRoom=()=>false, f=>f.scope.data.selectedTab=0,
    f=>f.settings.CACHE=null, f=>delete f.settings.CACHE.AboutMe.about_me.options.var
  ]) {
    const f=ownTab(); f.scope.roomChatReady=()=>false; f.watch();
    assert.equal(f.scope.visitorBios[1],'Ein 🌿 Abend');
    change(f); f.watch();
    assert.deepEqual(Object.keys(f.scope.visitorBios),[]);
    f.listeners.$destroy();
  }
});
test('Explicit clearing is authoritative even when a prior server reply arrives late', async()=>{
  const f=ownTab(), cache=f.settings.CACHE;
  f.settings.CACHE=null;f.start();
  assert.deepEqual([...f.calls[0].ids],[1,2]);
  cache.AboutMe.about_me.options.var='';
  f.settings.CACHE=cache;f.start();
  f.calls[0].ok({1:'stale'});await tick();
  assert.deepEqual([...f.calls[1].ids],[2]);
  assert.equal(f.scope.visitorBios[1],undefined);
  f.listeners.$destroy();
});
