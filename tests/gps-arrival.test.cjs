const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../js', name+'.js'), 'utf8');

function device() {
  let factory, now = 1800000000000;
  const reads = [], watches = [], timers = new Map(), events = [], listeners = {};
  const root = {
    $evalAsync(fn) { fn(); },
    $broadcast(key) { events.push(key); if (listeners[key]) listeners[key](); },
    $on(key, fn) { listeners[key] = fn; }
  };
  const ctx = vm.createContext({
    Date: class extends Date { constructor() {super(now);} static now() {return now;} },
    console: {log(){},warn(){},debug(){}}, document: {hidden:false},
    angular:{module:()=>({service:(_name, fn)=>{factory=fn;}})},
    navigator:{geolocation:{
      getCurrentPosition(ok, fail, opts){reads.push({ok,fail,opts});},
      watchPosition(ok,fail){watches.push({ok,fail});return watches.length;},
      clearWatch(){}
    }},
    setTimeout(fn,ms){timers.set(fn,now+ms);return fn;},clearTimeout(fn){timers.delete(fn);},
    setInterval(){return 1;},clearInterval(){},
    LUP_CONFIG:{positionInterval:60},addEventListener(){}
  });
  ctx.window=ctx;
  vm.runInContext(source('service/lup-position-service'),ctx);
  vm.runInContext(source('model/lup-room'),ctx);
  function defer() {
    let resolve, reject;
    const promise = new Promise((ok, fail) => {resolve=ok;reject=fail;});
    return {resolve,reject,promise};
  }
  const position = new factory({defer},root,{addTask(){}, stopTask(){}},{});
  ctx.LUPRoom.PositionSrvc=position;
  const room=new ctx.LUPRoom({room_pos_lat:52.0077, room_pos_lng:10, room_radius:0.01});
  return {position,room,reads,watches,events,root,ctx,
    tick(ms){now+=ms;for(const [fn,due] of [...timers])if(due<=now && timers.delete(fn))fn();},
    fix(lat=52.0077,offset=0){return {timestamp:now+offset,coords:{latitude:lat,longitude:10}};},
    async start(lat=52.0077){const done=position.probe();reads.at(-1).ok(this.fix(lat));await done;}
  };
}
test('Zero distance, one metre, poles and antipodes remain finite',()=>{
  const {position:p}=device();
  const invalid=Array.from({length:10000},(_,i)=>52+i/10000)
    .filter(x=>!Number.isFinite(p.distanceBetween(x,10,x,10)));
  assert.equal(invalid.length,0);
  assert.equal(p.distanceBetween(52.0077,10,52.0077,10),0);
  assert.ok(Math.abs(p.distanceBetween(52,10,52.000009,10)-.001)<.00001);
  assert.ok(p.distanceBetween(90,-180,90,180)<1e-10);
  assert.ok(p.distanceBetween(52.0077,10,-52.0077,-170)>20000);
});
test('Arrival changes the action, old and malformed samples cannot move the venue',async()=>{
  const d=device();await d.start(52.01);
  assert.equal(d.room.inChatRange(),false);
  d.tick(1000);
  d.watches[0].ok(d.fix());
  assert.equal(d.room.inChatRange(),true);
  d.watches[0].ok(d.fix(52.02,-900));
  d.watches[0].ok(d.fix(950));
  assert.equal(d.room.inChatRange(),true);
  d.watches[0].ok(d.fix(52.009));
  assert.equal(d.room.inChatRange(),false);
});
test('Revocation invalidates watch and outstanding refresh, including on an idle phone',async()=>{
  const d=device();await d.start(52);
  d.position.refresh(true); const pending=d.reads.at(-1);
  d.watches[0].fail({code:1});
  d.events.length=0;
  pending.ok(d.fix()); d.watches[0].ok(d.fix());
  d.position.intervalCalled();
  assert.equal(d.position.hasPosition(true),false);
  assert.equal(d.events.includes('gwf-position-changed'),false);
  assert.equal(d.position.CURRENT.lat,null);
  assert.equal(d.position.PROBED,false);
});
test('Late one-off read may not replace a newer watch fix, recoverable failure keeps it',async()=>{
  const d=device();await d.start(52);
  d.position.refresh(true);d.tick(2500);d.watches[0].ok(d.fix());
  d.reads.at(-1).ok(d.fix(52.1,-1600));d.watches[0].fail({code:3});
  assert.equal(d.room.inChatRange(),true);
});
test('No fresh position after standby means no old chat eligibility or presence replay',async()=>{
  const d=device();await d.start(52.00771);
  d.ctx.document.hidden=true;d.tick(3600000);
  d.events.length=0;d.position.intervalCalled();
  assert.equal(d.room.inChatRange(),false);
  assert.equal(d.events.includes('gwf-position-changed'),false);
  assert.equal(d.reads.length,1);
  d.ctx.document.hidden=false;d.position.refresh(true);
  d.reads.at(-1).ok(d.fix(52.00771));assert.equal(d.room.inChatRange(),true);
});
test('Session reset drops old callbacks without a new permission prompt',async()=>{
  const d=device();await d.start(52);
  d.root.$broadcast('lup-clear-cache');d.watches[0].ok(d.fix(52.00771));
  assert.equal(d.position.hasPosition(true),false);
  assert.equal(d.reads.length,1);
});
test('A cached fix keeps its real age and a stationary user can refresh in place',async()=>{
  const d=device(), wait=d.position.probe();
  d.reads[0].ok(d.fix(52.00771,-295000));await wait;
  assert.equal(d.position.age(),295000);
  d.tick(5500);
  assert.equal(d.room.inChatRange(),false);
  assert.equal(d.reads.length,2);
  d.reads.at(-1).ok(d.fix(52.00771));
  assert.equal(d.room.inChatRange(),true);
});

test('An explicit new grant restarts one watch, an older denial cannot revoke it',async()=>{
  const d=device();await d.start();
  d.watches[0].fail({code:1});
  assert.equal(d.position.permissionDenied,true);
  const a=d.position.probe(),b=d.position.probe();
  assert.equal(a,b);assert.equal(d.reads.length,2);
  d.reads.at(-1).ok(d.fix());await a;
  d.watches[0].fail({code:1});
  assert.equal(d.position.permissionDenied,false);
  assert.equal(d.watches.length,2);
  assert.equal(d.room.inChatRange(),true);
});
test('A cached position near expiry cannot start an immediate refresh loop',async()=>{
  const d=device(), first=d.position.probe();
  const cached=d.fix(52.0077,-295000);
  d.reads[0].ok(cached);await first;d.tick(10);
  d.reads.at(-1).ok(cached);d.tick(10);
  assert.equal(d.reads.length,2);
});
