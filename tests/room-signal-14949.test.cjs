const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const src = fs.readFileSync(require.resolve('../js/directives/lup-room-signal.js'),'utf8');
const person = (n, self=false) => ({id:()=>n, isSelf:()=>self});
function start() {
	let ctor;
	const angular = {module:()=>({directive:(key,f)=>{ctor=f;}})};
	vm.runInNewContext(src,{angular, window:{LUP_BUILD:1}});
	const events={}, pending=new Set();
	const timer = fn => {pending.add(fn);return fn;};
	timer.cancel=fn=>pending.delete(fn);
	const room={id:()=>13, USERS:[person(1,true),person(2)]};
	const scope={room,$on:(k,f)=>events[k]=f,$watch:(k,f)=>events[k]=f,
		$watchCollection:(get,f)=>events.refresh=()=>f(get())};
	ctor({displayUsers:r=>r.USERS},timer).link(scope);
	events.room();
	events.refresh();
	return {scope,room,events,pending,emit:(u,type,r=room)=>events['lup-room-presence']({},r,u,type)};
}
test('Anfang und Aktualisierung ohne Zutrittsmeldung, maximal fünf Avatare',()=>{
	const {room,scope,events}=start();
	room.USERS=Array.from({length:80},(_,i)=>person(i+1));
	events.refresh();
	assert.equal(scope.count,80);
	assert.equal(scope.faces.length,5);
	assert.equal(scope.signal.length,0);
});
test('Fremde Räume, eigene, veraltete und doppelte Meldungen bleiben still',()=>{
	const {room,scope,events,emit,pending}=start();
	const next=person(7);
	emit(next,'join');
	emit(room.USERS[0],'part');
	room.USERS.push(next);
	emit(next,'join',{id:()=>24});
	assert.equal(scope.signal.length,0);
	emit(next,'join');
	events.refresh();
	const saved=scope.signal;
	assert.equal(saved[0].person,next);
	assert.equal(saved[0].join,true);
	emit(person(7),'join');
	assert.equal(scope.signal,saved);
	assert.equal(pending.size,1);
	[...pending][0]();
	assert.equal(scope.signal.length,0);
});
test('Schneller Wechsel ersetzt den alten Hinweis und beendet Timer beim Verlassen',()=>{
	const {room,events,emit,pending,scope}=start();
	const next=person(8);
	room.USERS.push(next);
	emit(next,'join');
	room.USERS.pop();
	emit(next,'part');
	assert.equal(scope.signal.length,1);
	assert.equal(scope.signal[0].join,false);
	assert.equal(pending.size,1);
	events.$destroy();
	assert.equal(scope.signal.length,0);
	assert.equal(pending.size,0);
});
test('Veraltete Ankunft verschwindet bei stiller Korrektur des Raumstatus',()=>{
	const {room,events,emit,pending,scope}=start();
	const next=person(8);
	room.USERS.push(next);
	emit(next,'join');
	events.refresh();
	room.USERS.pop();
	events.refresh();
	assert.equal(scope.signal.length,0);
	assert.equal(pending.size,0);
});

test('Ein neuer Gast ist auch bei fünf belegten Plätzen sichtbar und geht ohne veraltetes Porträt',()=>{
 const {room,events,scope,emit,pending}=start();
 room.USERS.push(person(3),person(4),person(5));
 events.refresh();
 const guest=person(6);
 room.USERS.push(guest);
 emit(guest,'join');
 events.refresh();
 assert.equal(scope.faces[0],guest);
 assert.equal(scope.faces.length,5);
 assert.equal(scope.count,6);
 [...pending][0]();
 assert.equal(scope.faces.includes(guest),false);
 room.USERS.pop();
 emit(guest,'part');
 events.refresh();
 assert.equal(scope.count,5);
 assert.equal(scope.signal[0].join,false);
 assert.equal(scope.faces.includes(guest),false);
});
