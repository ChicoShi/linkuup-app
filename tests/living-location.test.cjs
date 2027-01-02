'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const source = fs.readFileSync(require.resolve('../js/directives/lup-living-location.js'), 'utf8');
const synthetic = [[11,52],[11.01,52],[11.01,52.001],[11.002,52.001],[11.002,52.005],[11,52.005],[11,52]];
const asShape = ring => ({type:'Polygon',coordinates:[ring]});
const hash = crypto.createHash('sha256').update(JSON.stringify(['seed-99',synthetic])).digest('base64');
const flush = () => new Promise(resolve => setImmediate(resolve));

function run() {
	let factory, update, status, destroy, move, resized;
	const queued = [];
	const fakeSVG = () => ({
		children:[],attrs:{},classList:{toggle(){},remove(){}},
		setAttribute(k,v) {this.attrs[k] = String(v);},
		removeAttribute(k) {delete this.attrs[k];},
		appendChild(n) {this.children.push(n);n.remove=()=>{this.children=this.children.filter(x=>x!==n);};},
		replaceChildren(...nodes) {this.children = nodes;},
		flat() {return [this,...this.children.flatMap(n=>n.flat())];}
	});
	const root = fakeSVG();
	const env = {document:{createElementNS:fakeSVG},angular:{module:()=>({directive(name,f){factory=f;}})}};
	// Inject exactly one synthetic, test-only source, never a production entry.
	vm.runInNewContext(source.replace('// BEGIN reviewed', JSON.stringify(hash) + ', // BEGIN reviewed'),env);
	const win = {TextEncoder, btoa,
		crypto:{subtle:{digest:(algorithm,bytes)=>new Promise(resolve=>{
			assert.equal(algorithm,'SHA-256');
			queued.push(()=>resolve(crypto.createHash('sha256').update(bytes).digest()));
		})}}};
	const data = {room:{JSON:{room_id:99,room_category:3,room_polygon:asShape(synthetic)}}};
	const scope = {
		data, roomChatReady:()=>scope.confirmed, visitorActionsAvailable:()=>scope.visible,
		$watchGroup(fields,listener){if(fields.length===3)move=listener;else update=listener;},
		$watch(read,listener){status=()=>listener(read());},
		$on(name,listener){if(name==='$destroy')destroy=listener;}
	};
	root.parentElement={querySelector:()=>null};
	win.ResizeObserver=class {
		constructor(callback){resized=callback;}
		observe(){}
		disconnect(){resized=null;}
	};
	const srvc={CURRENT:{real:{},patch:{}},patching:()=>scope.patched,hasPosition:allow=>scope.position && (allow||!scope.patched)};
	factory(srvc,win).link(scope,[root]);
	const find = cls => root.flat().find(n=>n.attrs.class===cls);
	return {root,scope,raw:data.room.JSON,win,update,status,destroy,queued,find,move,real:srvc.CURRENT.real,patch:srvc.CURRENT.patch,resize:()=>resized?.()};
}

test('living location ignores stale verification after A–B–A and after navigation',async()=>{
	const {raw,update,queued,root,destroy,find}=run();
	update();
	raw.room_id=100;
	update();
	raw.room_id=99;
	raw.room_category=13;
	update();
	queued[2]();await flush();
	assert.ok(find('place-outline'));
	assert.match(find('place-emblem').attrs.transform,/rotate\(-12\)/);
	const first=root.children[0];
	queued[1](); queued[0]();await flush();
	assert.strictEqual(root.children[0],first);
	raw.room_category=3; update(); destroy(); queued[3]();await flush();
	assert.equal(root.children.length,0);
});

test('missing, unknown, unsupported and modified rings never become a map', async()=>{
	const {raw,win,update,queued,find}=run();
	for (const bad of [null,'{',{},asShape(synthetic.slice(1)),asShape(Array(2001).fill([0,0])),
		{type:'MultiPolygon',coordinates:[[synthetic]]},{type:'Polygon',coordinates:[synthetic,synthetic]},
		asShape([[11,52],[90,NaN],[11,52],[11,52]])]) {
		raw.room_polygon=bad;update();
		assert.ok(find('place-emblem'));assert.ok(!find('place-outline'));
	}
	assert.equal(queued.length,0);
	raw.room_polygon=asShape(synthetic);
	raw.room_info='[osm-way-7]';update();queued[0]();await flush();
	assert.ok(!find('place-outline'));
	raw.room_info='';raw.room_polygon=JSON.stringify(asShape(synthetic));update();queued[1]();await flush();
	assert.ok(find('place-outline'));
	raw.room_polygon=asShape(synthetic.map((p,i)=>i===1?[11.02,52]:p));
	update();queued[2]();await flush();assert.ok(!find('place-outline'));
	win.crypto=null;
	raw.room_polygon=asShape(synthetic);update();
	assert.ok(!find('place-outline'));assert.ok(find('place-emblem'));
});

test('only confirmed participation with a current fix sets mint, no redraw for presence updates', async()=>{
	const {scope,root,status,update,queued}=run();
	update();queued[0]();await flush();
	const before=root.children[0];
	for (const [position,confirmed,visible,state] of [
		[false,true,true,'unknown'],[true,false,true,'outside'],[true,true,false,'outside'],
		[true,true,true,'joined'],[true,true,false,'outside'],[false,false,false,'unknown']]) {
		Object.assign(scope,{position,confirmed,visible});status();
		assert.equal(root.attrs['data-presence'],state);
		assert.strictEqual(root.children[0],before);
	}
});

function withAtlas(kind) {
	const h=run(), requests=[];
	const file=fs.readFileSync(require.resolve('../images/lup-location-atlas.json'));
	const asset=JSON.parse(file);
	const key='osm-way-7';
	const approved=crypto.createHash('sha256').update(JSON.stringify([key,synthetic])).digest('base64');
	Object.assign(h.win,{AbortController,setTimeout,clearTimeout,TextDecoder,
		fetch(url,options) {
			requests.push({url,options});
			return Promise.resolve({ok:kind!=='missing',arrayBuffer:()=>Promise.resolve(kind==='wrong'?Buffer.from('{}'):file)});
		}});
	h.raw.room_info='['+key+']';
	// Bind a synthetic shape to one registered building in the fake digest only.
	const digest=h.win.crypto.subtle.digest;
	const id=asset.buildings.find(k=>asset.nearby[k]);
	h.win.crypto.subtle.digest=(algo,bytes)=>{
		const actual=crypto.createHash('sha256').update(bytes).digest('base64');
		if(actual===approved) return Promise.resolve(Buffer.from(id,'base64'));
		return digest(algo,bytes);
	};
	return {...h,requests};
}

test('atlas is local, checked once, and stable across repeated updates',async()=>{
	const {requests,update,queued,root,find,raw}=withAtlas('valid');
	update(); await flush();
	assert.equal(queued.length,1);
	assert.equal(find('place-outline'),undefined);
	queued.shift()();await flush();
	assert.ok(find('place-outline'));assert.ok(find('place-context'));
	const svg=root.children[0];
	raw.room_polygon=JSON.parse(JSON.stringify(raw.room_polygon));
	update(); await flush();assert.strictEqual(root.children[0],svg);
	raw.room_category=5;update();await flush();
	assert.ok(find('place-context'));
	assert.equal(requests.length,1);
	assert.match(requests[0].url,/^images\/lup-location-atlas\.json\?v=[a-zA-Z0-9%]+$/);
	assert.equal(requests[0].options.mode,'same-origin');
	assert.equal(requests[0].options.credentials,'omit');
	assert.equal(requests[0].options.referrerPolicy,'no-referrer');
});

test('missing or wrong atlas and late atlas for a different place do not invent a building', async()=>{
	for(const kind of ['missing','wrong','late']) {
		const {raw,update,queued,root,find}=withAtlas(kind);
		update(); await flush();
		if(kind==='late'){raw.room_polygon=null;update();}
		const fallback=root.children[0];
		if(queued.length) queued.shift()();
		await flush();
		if(kind==='late') assert.strictEqual(root.children[0],fallback);
		assert.ok(find('place-emblem'));assert.ok(!find('place-outline'));assert.ok(!find('place-context'));
	}
});

test('legacy pins render only the indexed place, without changing its missing chat polygon',async()=>{
	const {raw,update,queued,root,find}=withAtlas('valid');
	const settle=async()=>{
		update();
		await flush();
		while(queued.length) {queued.shift()();await flush();}
	};
	Object.assign(raw,{room_id:'1',room_name:'Deutschland',room_info:'',room_category:'2',
		room_polygon:null,room_pos_lat:'51.1094',room_pos_lng:'10.3988'});
	await settle();
	assert.ok(find('place-outline'));assert.ok(find('place-core'));
	assert.equal(raw.room_polygon,null);
	const drawing=root.children[0];
	await settle(); assert.strictEqual(root.children[0],drawing);
	for(const delta of [{room_name:'Umbenannt'},{room_id:3},{room_pos_lat:0},{room_category:13},
		{room_info:'[osm-way-7]'},{room_polygon:'{'},{room_polygon:asShape(synthetic)}]) {
		const previous={...raw};Object.assign(raw,delta);await settle();
		assert.ok(!find('place-outline'));assert.ok(find('place-emblem'));
		Object.assign(raw,previous);await settle();
		assert.ok(find('place-outline'));
	}
});

test('legacy building needs matching OSM source, category, name and rounded public pin',async()=>{
	const {raw,update,queued,find}=withAtlas('valid');
	const file=JSON.parse(fs.readFileSync(require.resolve('../images/lup-location-atlas.json'),'utf8'));
	const id=crypto.createHash('sha256').update(JSON.stringify(['osm-node-5537342824','HENKs kuechen.bar',3])).digest('base64');
	const [,x,y]=file.artwork[id];
	Object.assign(raw,{room_info:'[osm-node-5537342824]',room_category:3,room_name:'HENKs kuechen.bar',
		room_pos_lat:(y/1e7).toFixed(4),room_pos_lng:(x/1e7).toFixed(4),room_polygon:''});
	const settle=async()=>{
		update();await flush();
		while(queued.length) {queued.shift()();await flush();}
	};
	const original={...raw};
	await settle();
	assert.ok(find('place-outline'));assert.ok(find('place-context'));
	assert.deepEqual(raw,original);
	for(const edit of [{room_name:'A'},{room_info:''},{room_pos_lat:y/1e7+.001},{room_category:1},{room_polygon:asShape(synthetic)}]){
		Object.assign(raw,original,edit); await settle();
		assert.ok(!find('place-outline'));assert.ok(!find('place-context'));
	}
});

test('the stadium uses the matching public site and field only in the absence of a room polygon',async()=>{
	const {raw,update,queued,find}=withAtlas('valid');
	Object.assign(raw,{room_info:'',room_id:'2228',room_name:'Eintracht-Stadion',room_category:13,
		room_pos_lat:52.2901176,room_pos_lng:10.521496,room_polygon:null});
	const settle=async()=>{
		update();await flush();
		while(queued.length) {queued.shift()();await flush();}
	};
	const snapshot={...raw};
	await settle();
	assert.ok(find('place-pitch'));assert.ok(find('place-outline'));assert.ok(find('place-context'));
	assert.ok(find('place-streets'));assert.ok(find('place-blocks'));
	assert.deepEqual(snapshot,raw);
	for (const change of [{room_pos_lat:52.2911},{room_name:'Stadion'},{room_category:11},{room_id:2230},
		{room_polygon:'bad'},{room_polygon:asShape(synthetic)}]) {
		Object.assign(raw,snapshot,change);
		await settle();
		assert.ok(!find('place-pitch'));assert.ok(!find('place-outline'));assert.ok(!find('place-context'));
	}
});

test('only a current real fix gets a point, including before entry; sub-25 m movements update just that point',async()=>{
	const {move,scope,real,update,queued,root,find,destroy,resize}=run();
	update();
	const fix=(lng,lat)=>{Object.assign(real,{lng,lat});move();};
	scope.position=true;
	fix(11.001,52.002);
	queued.shift()();await flush();
	const svg=root.children[0], dot=find('place-core');
	assert.equal(dot.attrs.visibility,'visible');
	const {cx,cy}=dot.attrs;
	fix(11.0011,52.0021);
	assert.ok(+dot.attrs.cx>+cx && +dot.attrs.cy<+cy);
	assert.strictEqual(root.children[0],svg);
	assert.equal(queued.length,0);
	for (const bad of [[NaN,52],[11,null],[11,Infinity],[20,52],[11,52.5]]) {
		fix(...bad);
		assert.equal(dot.attrs.visibility,'hidden');
		assert.equal(dot.attrs.cx,undefined);
		assert.equal(dot.attrs.cy,undefined);
	}
	scope.patched=true;fix(11.001,52.002);
	assert.equal(dot.attrs.visibility,'hidden');
	scope.patched=false;move();
	assert.equal(dot.attrs.visibility,'visible');
	scope.position=false;move();
	assert.equal(dot.attrs.visibility,'hidden');
	scope.position=true;move();
	root.clientWidth=460;resize();
	const next=find('place-core');
	const [west,,east]=find('place-outline').attrs.d.match(/[\d.]+/g).map(Number);
	assert.ok(+next.attrs.cx>+cx);
	assert.ok(Math.abs(+next.attrs.cx-(west+.1*(east-west)))<.01);
	assert.equal(root.children[0].attrs.class,undefined);
	destroy();fix(11,60);resize();
	assert.equal(next.attrs.visibility,'visible');
});
test('Germany uses a geographic outline with islands. No invented point or replay after switching places',async()=>{
	const {scope,raw,move,real,queued,find,update,root,requests}=withAtlas('valid');
	Object.assign(raw,{room_id:'1',room_name:'Deutschland',room_info:'',room_category:'2',
		room_polygon:null,room_pos_lat:'51.1094',room_pos_lng:'10.3988'});
	update();await flush();
	while(queued.length) {queued.shift()();await flush();}
	const dot=find('place-core'), svg=root.children[0];
	assert.equal(dot.attrs.visibility,'hidden');
	assert.equal(find('place-outline').attrs.d.match(/M/g).length,22);
	scope.position=true;
	Object.assign(real,{lng:13.405,lat:52.52});move();
	const berlin=Number(dot.attrs.cx);
	assert.equal(dot.attrs.visibility,'visible');
	assert.ok(berlin>202 && +dot.attrs.cy<77);
	Object.assign(real,{lng:6.96,lat:50.94});move();
	assert.ok(+dot.attrs.cx<202 && +dot.attrs.cy>77);
	assert.strictEqual(root.children[0],svg);
	assert.equal(requests.length,1);
	raw.room_id='90';update();move();
	assert.equal(find('place-core'),undefined);
});

test('city art needs the original radius-only catalogue identity, point and category', async()=>{
	const {raw,update,queued,find,real,scope}=withAtlas('valid');
	const row={room_id:126,room_name:'Helmstedt Chat',room_info:'',room_category:2,
		room_polygon:null,room_pos_lat:52.2087,room_pos_lng:11.0030};
	const paint=async(delta={})=>{
		Object.assign(raw,row,delta);
		update(); await flush();
		while (queued.length) {queued.shift()();await flush();}
	};
	scope.position=true;
	Object.assign(real,{lat:52.2087491,lng:11.0030275});
	await paint();
	assert.equal(find('place-outline').attrs.d.match(/M/g).length,3);
	assert.equal(find('place-core').attrs.visibility,'visible');
	assert.equal(raw.room_polygon,null);
	for (const delta of [{room_id:125},{room_name:'Anderer Ort'},{room_category:4},{room_pos_lng:11.004},
		{room_info:'[osm-way-7]'},{room_polygon:'{'},{room_polygon:asShape(synthetic)}]) {
		await paint(delta);
		assert.ok(!find('place-outline')&&!find('place-core'));
	}
});

test('only the configured and active localhost preview gets a separate test ring',async()=>{
	const {win,scope,raw,real,patch,move,update,queued,find}=withAtlas('valid');
	Object.assign(raw,{room_id:'1',room_name:'Deutschland',room_info:'',room_category:'2',
		room_polygon:null,room_pos_lat:'51.1094',room_pos_lng:'10.3988'});
	win.location={hostname:'example.org'};
	win.LUP_CONFIG={positionPatch:{lat:52.52,lng:13.405}};
	Object.assign(real,{lat:50.94,lng:6.96});
	Object.assign(patch,win.LUP_CONFIG.positionPatch);
	scope.position=scope.patched=true;
	update();await flush();
	while(queued.length) {queued.shift()();await flush();}
	const dot=find('place-core');
	assert.equal(dot.attrs.visibility,'hidden');
	win.location.hostname='app.localhost';move();
	assert.equal(dot.attrs.visibility,'visible');
	const ring=find('place-preview-ring');
	assert.equal(ring.attrs.cx,dot.attrs.cx);
	assert.ok(+dot.attrs.cx>202);
	patch.lat+=.01;move();
	assert.equal(dot.attrs.visibility,'hidden');
	assert.ok(!find('place-preview-ring'));
	Object.assign(patch,win.LUP_CONFIG.positionPatch);move();
	assert.ok(find('place-preview-ring'));
	scope.patched=false;move();
	assert.ok(!find('place-preview-ring'));
	assert.ok(+dot.attrs.cx<202);
	scope.position=false;move();
	assert.equal(dot.attrs.cx,undefined);
});

test('gespeicherte Ortsdaten behalten eigene Wasser-, Spielfeld- und Altpunktdarstellung',async()=>{
	const {raw,update,queued,find}=withAtlas('valid');
	const settle=async(data)=>{
		Object.assign(raw,{room_polygon:null,room_info:''},data);
		update();await flush();
		while(queued.length) {queued.shift()();await flush();}
	};
	await settle({room_id:'100050',room_name:'Dalmacija Am Kanal',room_category:'14',room_info:'[osm-way-123536835]',
		room_pos_lat:Math.fround(52.333),room_pos_lng:Math.fround(10.5107)});
	for (const c of ['place-outline','place-bank','place-water','place-stream','place-streets']) assert.ok(find(c),c);
	await settle({room_id:'2228',room_name:'Eintracht-Stadion',room_category:'13',
		room_pos_lat:Math.fround(52.2901),room_pos_lng:Math.fround(10.5215)});
	assert.ok(find('place-pitch'));
	await settle({room_id:'1000',room_name:'Garage',room_category:'4',
		room_pos_lat:Math.fround(52.3227),room_pos_lng:Math.fround(10.2295)});
	assert.ok(find('place-marker')&&find('place-context'));
	assert.ok(!find('place-outline')&&!find('place-pitch'));
	assert.equal(raw.room_polygon,null);
	await settle({room_pos_lng:10.23});
	assert.ok(!find('place-context')&&!find('place-outline'));
});
