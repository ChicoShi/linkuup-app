'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {build}=require('../tools/location-context.cjs');

const box=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
const main=box(-.005,-.005,.01,.01);
const digest=(key,ring)=>createHash('sha256').update(JSON.stringify([key,ring])).digest('base64');
const line=(points,tags={highway:'residential'})=>({
	type:'way',tags,geometry:points.map(p=>p && {lon:p[0],lat:p[1]})
});
function result(extras=[], elements=[],ring=main) {
	return build(new Map([['origin',ring],...extras]),{elements})[digest('origin',ring)];
}

test('geprüfte Rohkanten nordorientiert, gleicher Maßstab, sichtbarer Ausschnitt',()=>{
	const path=line([[-.05,.01],[.05,.01]]);
	const beside=box(.01,-.002,.002,.004);
	assert.deepEqual(result([['next',beside]],[path]),
		['M100 20L120 20L120 -20L100 -20L100 20','M-250 -100L250 -100']);
	const north=box(-.01,59.995,.02,.01);
	assert.deepEqual(result([],[line([[.02,59.99],[.02,60.01]])],north),['','M100 100L100 -100']);
});
test('keine Wiederholung der Hauptfläche, keine Radius- oder Ersatzstraßen',()=>{
	assert.equal(result(),undefined);
	assert.equal(result([['copy',main.slice().reverse()],['seed-3',box(.01,0,.01,.01)],
		['seed-1',box(-.01,.01,.01,.01)],['far',box(.2,.2,.1,.1)]]),undefined);
	const pts=[[.01,0],[.01,.01]];
	assert.equal(result([], [line(pts,{}),line(pts,{highway:'pedestrian',area:'yes'}),
		line(pts,{highway:'proposed'}),line([pts[0],null,pts[1]])]),undefined);
});
test('keine Überlagerung durch enthaltene, schneidende, umgebende Objekte oder Straßen',()=>{
	const rooms=[['inside',box(0,0,.001,.001)],['cross',box(.004,.004,.01,.01)],
		['large',box(-.1,-.1,.2,.2)]];
	assert.equal(result(rooms, [line([[-.2,0],[.2,0]]),line([[-.01,.005],[.01,.005]]),
		line([[0,0],[.1,0]]),line([[0,0],[.001,.001]])]),undefined);
	const gap=line([[-.01,.01],[-.01,0],[.01,0],[.01,.01]]);
	assert.equal(result([], [gap])[1],'M-100 -100L-100 0M100 0L100 -100');
});
test('Dubletten in beiden Richtungen entfallen, Ausgabebudget ist hart',()=>{
	const neighbour=box(.01,-.002,.002,.004);
	const one=result([['first',neighbour]]);
	assert.deepEqual(result([['first',neighbour],['second',neighbour.slice().reverse()]],
		[line(neighbour.slice().reverse())]),one);
	const many=Array.from({length:120},(_,i)=>line([[.008,i*.0001],[.018,i*.0001]]));
	const out=result([],many);
	assert.equal(JSON.stringify(out).length<=500,true);
	assert.match(out[1],/^((M|L)-?\d+ -?\d+)+$/);
});
test('kein Veröffentlichen von Daten außer Hash und gezeichneten Linien',()=>{
	const e=new Map([['never expose this name',main]]);
	const r={elements:[line([[-.01,.01],[.01,.01]])]};
	const out=build(e,r);
	assert.deepEqual(out,{[digest('never expose this name',main)]:['','M-100 -100L100 -100']});
	assert.deepEqual(build(e,r),out);
	assert.deepEqual(build(new Map([['malformed',[[0,0],[1,1],[2,2],[0,0]]]]),r),{});
});

const {neighbourhood}=require('../tools/location-context.cjs');
const {districtData}=require('../tools/location-districts.cjs');

test('local districts keep real walls, streets and paths separate on the same grid',()=>{
	const neighbour=box(.01,-.002,.002,.004);
	const ways=[
		line(neighbour,{building:'yes'}),line([[-.05,.01],[.05,.01]]),
		line([[-.02,.007],[.01,.007]],{highway:'footway'}),
		line([[.001,0],[.01,0]]),line([[0,0],[.001,0]],{highway:'construction'})
	];
	const get=entries=>neighbourhood(districtData({elements:entries})).sketch(main);
	assert.deepEqual(get(ways),['','M-320 -100L320 -100','M100 20L120 20L120 -20L100 -20Z','M-200 -70L100 -70']);
	assert.deepEqual(get(ways.slice(0,3)),get(ways));
	assert.equal(get([]),null);
	assert.equal(get([line([[-.02,.01],null,[.01,.01]])]),null);
	assert.equal(get([line(main,{building:'yes'})]),null);
});
test('a catalogue pin never chooses between two footprints, on a wall or in a courtyard',()=>{
	const building=line(main,{building:'yes'});
	const choose=(...elements)=>neighbourhood(districtData({elements})).containing;
	assert.deepEqual(choose(building)(0,0),main);
	assert.equal(choose(building)(.005,0),null);
	assert.equal(choose(building)(.004999,0),null);
	assert.equal(choose({...building,hollow:true})(0,0),null);
	assert.equal(choose(building,line(box(-.001,-.001,.002,.002),{building:'yes'}))(0,0),null);
	assert.equal(choose(line(main.slice(1),{building:'yes'}))(0,0),null);
});
test('the swipe rail keeps its landmark and only the detail artwork is a chat shortcut',()=>{
	const read=file=>require('node:fs').readFileSync(require.resolve('../js/pages/'+file),'utf8');
	const list=read('locations/lup-locations.html');
	assert.match(list,/class="nav-landmark"/);
	assert.doesNotMatch(list,/lup-living-location|place-map-open|nav-map-open/);
	assert.match(list,/ng-click="openRoom\(room\)"/);
	const detail=read('location/html/lup-location-tab.html');
	assert.match(detail,/class="place-art" lup-living-location aria-hidden="true"/);
	assert.match(detail,/class="place-map-open" ng-if="inChatRange\(\)" ng-click="inChatRange\(\) && openPlaceChat\(\$event\)"/);
	assert.match(detail,/ng-click="openVisitorsTab\(\)"/);
});

test('Ufer und Kanal bleiben getrennt, Inseln erhalten und der Kachelrand ist kein Ufer',()=>{
	const water={type:'way',tags:{water:'water'},points:[box(.01,-.1,.01,.2),box(.013,-.001,.002,.003)]};
	const canal={type:'way',tags:{waterway:'canal'},points:[[.015,-.1],[.015,.1]]};
	const values=neighbourhood(districtData({elements:[water,canal]})).sketch(main);
	assert.equal(values[4],'');
	assert.equal((values[5].match(/Z/g)||[]).length,2);
	assert.equal((values[6].match(/M/g)||[]).length,3);
	assert.ok(values[6].includes('M200 152L200 -152'));
	assert.equal(values[7],'M150 152L150 -152');
	assert.equal(neighbourhood(districtData({elements:[{...water,points:[[[0,1],[0,2],[1,1]]]}]})).sketch(main),null);
});
