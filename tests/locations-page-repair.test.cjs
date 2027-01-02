const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
test('Overlapping location pages preserve one card per ID and stop on repeated pages', async () => {
 let controller; const chain = {config(){return this;},controller(name, fn){controller=fn;}};
 vm.runInNewContext(source('js/pages/locations/lup-locations.js'), {angular:{module:()=>chain},window:{},console});
 const room = id => ({id:()=>id});
 const pages = [[room(1),room(1),room(2)],[room(2),room(3)],[room(3)]];
 const scope = {data:{},$on(){}};
 const deps = {$scope:scope,$timeout(){},RoomSrvc:{NUM_ROOMS:9,loadRoomsPage:async()=>pages.shift()},LoadingSrvc:{hasTask:()=>false,addTask(){},removeTask(){}},PositionSrvc:{CURRENT:{lat:52,lng:10},hasPosition:()=>true}};
 const names=controller.toString().match(/function\(([^)]*)\)/)[1].split(',').map(x=>x.trim());
 controller(...names.map(n=>deps[n]||{}));
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 scope.loadFirstPage();await settle();
 assert.deepEqual(Array.from(scope.data.rooms,r=>r.id()),[1,2]);
 scope.loadNextPage();await settle();
 assert.deepEqual(Array.from(scope.data.rooms,r=>r.id()),[1,2,3]);
 scope.loadNextPage();await settle();
 assert.equal(scope.data.hasMoreLocations,false);
});
test('Flat legacy categories and hierarchical categories both remain selectable', () => {
 let Service;vm.runInNewContext(source('js/service/lup-category-service.js'),{angular:{module:()=>({service:(name,fn)=>{Service=fn;}}),forEach:(obj,fn)=>Object.values(obj).forEach(fn)},console});
 const service=new Service({},{});
 service.CACHE={'5':{cat_id:5,cat_name:'Cafe'}};
 assert.deepEqual(Array.from(service.locationGroups()[0].ids),['5']);
 service.CACHE={'30':{cat_id:30,cat_parent:null},'5':{cat_id:5,cat_parent:30}};
 assert.deepEqual(Array.from(service.locationGroups()[0].ids),['30','5']);
});

test('Next page keeps its original sort origin and stops on permission loss',async()=>{
 let controller;const angularModule={config(){return this;},controller(name,ctor){controller=ctor;}};
 vm.runInNewContext(source('js/pages/locations/lup-locations.js'),{angular:{module:()=>angularModule},window:{},console});
 const scope={data:{},$on(){}},position={lat:52,lng:10},calls=[];
 let granted=true;
 const deps={$scope:scope,$timeout(){},PositionSrvc:{CURRENT:position,hasPosition:()=>granted},
   RoomSrvc:{NUM_ROOMS:10,loadRoomsPage:async(p,n)=>{calls.push([p.lat,p.lng,n]);return [{id:()=>n}];}},
   LoadingSrvc:{hasTask:()=>false,addTask(){},removeTask(){}}};
 controller(...controller.toString().match(/function\(([^)]*)\)/)[1].split(',').map(n=>deps[n.trim()]||{}));
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 scope.loadFirstPage();await settle();
 position.lng=10.4;scope.loadNextPage();await settle();
 granted=false;scope.loadNextPage();await settle();
 assert.deepEqual(calls,[[52,10,1],[52,10,2]]);
});

test('Revocation discards a pending page and re-grant starts with a new origin',async()=>{
 let controller;const angularModule={config(){return this;},controller(name,ctor){controller=ctor;}};
 vm.runInNewContext(source('js/pages/locations/lup-locations.js'),{angular:{module:()=>angularModule},window:{},console});
 const events={}, scope={data:{},$on(k,v){events[k]=v;}},position={lat:52,lng:10},calls=[];
 let granted=true,busy=false;
 const deps={$scope:scope,$timeout(){},PositionSrvc:{CURRENT:position,hasPosition:()=>granted,probe:async()=>{granted=true;}},
   RoomSrvc:{NUM_ROOMS:10,loadRoomsPage:(p,n,size,current)=>new Promise(resolve=>calls.push({p,n,resolve,current}))},
   LoadingSrvc:{hasTask:()=>busy,addTask(){busy=true;return ()=>{busy=false;};}}};
 controller(...controller.toString().match(/function\(([^)]*)\)/)[1].split(',').map(n=>deps[n.trim()]||{}));
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 scope.loadFirstPage();granted=false;events['lup-position-revoked']();
 assert.equal(calls[0].current(),false);
 position.lng=10.4;await scope.requestLocation();await settle();
 calls[0].resolve([{id:()=>1}]);await settle();
 assert.equal(scope.data.rooms.length,0);assert.equal(calls.length,2);
 assert.equal(calls[1].p.lng,10.4);assert.equal(calls[1].n,1);
 calls[1].resolve([{id:()=>2}]);await settle();
 assert.equal(scope.data.rooms[0].id(),2);assert.equal(busy,false);
});
