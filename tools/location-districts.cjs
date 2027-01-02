'use strict';
// Offline-only: use fixed public catalogue pins, never a user's position.
// Venue pins may locate a building. They do not define its tenancy or chat zone.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('base64');

function catalogue(root) {
	const seeds=fs.readFileSync(path.join(root,'install/Install.php'),'utf8');
	const list=[];
	function add(id,name,category,lat,lng) {
		assert.ok(name && Number.isInteger(category) && lat>50 && lat<54 && lng>8 && lng<13);
		list.push({key:'seed-'+id,name,category,lat,lng});
	}
	// The seven venue tables have fixed, disjoint ID ranges in Install.php.
	// Parse their literal prefixes only, without executing the installation.
	const venues=seeds.split('function createBraunschweigTestBars()')[1].split('function regionalVenueId(')[0];
	const tables=Array.from(venues.matchAll(/\$(?:places|cafes|clubs) = \[([^]*?)\];/g),m=>m[1]);
	assert.equal(tables.length,7);
	tables.forEach((text,series)=>{
		const rows=text.split('\n').map(l=>l.trim()).filter(l=>l.startsWith('['));
		assert.ok(rows.length && rows.length<100);
		rows.forEach((line,i)=>{
			const match=line.match(/^\['((?:[^'\\]|\\.)+)',\s*(?:(\d+),\s*)?(?:'([^']+)',\s*)?([\d.]+),\s*([\d.]+),/);
			assert.ok(match,'Unexpected catalogue row '+series+'-'+i);
			const [,name,cat,city,lat,lng]=match;
			const base=!city ? 2000 : ({Peine:1000,Braunschweig:2000,Wolfsburg:3000})[city]||4000;
			const category=cat ? Number(cat) : series===5 ? 11 : 5;
			add(base+series*100+i,name.replaceAll("\\'","'"),category,+lat,+lng);
		});
	});
	// Two additional public catalogues, independent of the seven venue tables.
	// Parse only literals. Never run the installer or export operator records.
	const registry=fs.readFileSync(path.join(root,'install/LocationRegistry.php'),'utf8');
	const source=registry.split('public const LOCATIONS = [')[1].split('];')[0];
	const entries=source.split(/^\s*'[^']+'\s*=>\s*\[\s*$/m).slice(1);
	assert.ok(entries.length>0);
	for(const entry of entries) {
		const value=field=>{
			const literal=entry.split("'"+field+"' => ")[1]?.split('\n')[0].trim();
			assert.ok(literal?.endsWith(','),field);
			const v=literal.slice(0,-1);
			if (/^[\d.]+$/.test(v)) return Number(v);
			assert.ok(/^(['"])(?:\\.|(?!\1).)*\1$/.test(v),field);
			return v.slice(1,-1).replace(/\\(['"\\])/g,'$1');
		};
		if(value('status')==='approved') add(value('room_id'),value('name'),value('category'),value('lat'),value('lng'));
	}
	const peine=fs.readFileSync(path.join(root,'install/InstallPeine.php'),'utf8');
	for(const match of peine.matchAll(/'room_id' => '(1\d{3})'([^]*?)\]\)->/g)) {
		const field=k=>match[2].split("'room_"+k+"' => '")[1]?.split("'")[0];
		// Old radius and placement polygons are not verified building plans.
		add(+match[1],field('name'),+field('category'),+field('pos_lat'),+field('pos_lng'));
	}
	// Earlier public Peine venue locations were moved in the main catalogue.
	// Keep their maps distinct: no using the revised building for the old pin.
	for(const [id,name,lng,lat] of [[1000,'Garage',10.2295,52.3227],
		[1001,'Rathaus & Bürgerbüro',10.2333,52.3217],[1003,'Standesamt',10.2468,52.3208]]) {
		const pin=list.find(p=>p.key==='seed-'+id);
		assert.equal(pin.name,name);
		pin.previous={lng,lat};
	}
	assert.equal(new Set(list.map(e=>e.key)).size,list.length);
	return list;
}

function windowOf(lon,lat,radius) {
	const y=radius/111200, x=y/Math.cos(lat*Math.PI/180);
	return [lon-x,lat-y,lon+x,lat+y];
}
function areas(root) {
	const reviewed=require('./reviewed-location-art.cjs')(root);
	const buildings=require('./location-art-atlas.cjs').collect(root);
	const out=catalogue(root).map(o=>windowOf(o.lng,o.lat,o.category===13?680:310));
	for (const [key,ring] of [...reviewed,...buildings]) {
		if (key==='seed-1'||key==='seed-3') continue;
		const xs=ring.map(p=>p[0]),ys=ring.map(p=>p[1]);
		const a=Math.min(...xs),b=Math.max(...xs),c=Math.min(...ys),d=Math.max(...ys);
		const lat=(c+d)/2, size=Math.max((b-a)*Math.cos(lat*Math.PI/180),d-c)*111200;
		out.push(windowOf((a+b)/2,lat,Math.min(750,Math.max(100,3*size))));
	}
	return out;
}

function districtData(source) {
	const buildings=[],roads=[],water=[];
	for (const way of source.elements) {
		if(way?.type!=='way') continue;
		if(way.tags?.water || way.tags?.waterway) {
			const area=!!way.tags.water, parts=area ? way.points : [way.points];
			if(Array.isArray(parts) && parts.length && parts.every(r=>Array.isArray(r) && r.length>=(area?4:2) &&
				r.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90) &&
				(!area || (r[0][0]===r.at(-1)[0] && r[0][1]===r.at(-1)[1])))) {
				water.push({pts:parts[0],holes:parts.slice(1),area});
			}
			continue;
		}
		if(!Array.isArray(way.geometry)) continue;
		const tags=way.tags||{};
		const pts=way.geometry.map(p=>[p?.lon,p?.lat]);
		if (!pts.every(([x,y])=>Number.isFinite(x)&&Math.abs(x)<=180&&Number.isFinite(y)&&Math.abs(y)<=90)) continue;
		if (tags.building && !['no','construction','proposed','ruins'].includes(tags.building)) {
			const n=pts.length;
			if(n>=4 && n<=2000 && pts[0][0]===pts[n-1][0] && pts[0][1]===pts[n-1][1]) {
				buildings.push({pts,id:way.id,hollow:!!way.hollow});
			}
		} else if(tags.highway && tags.area!=='yes' && !['construction','proposed','abandoned'].includes(tags.highway)) {
			roads.push({pts,path:['footway','bridleway','cycleway','steps','path','track'].includes(tags.highway)});
		}
	}
	return {buildings,roads,water};
}
module.exports={areas,catalogue,districtData,hash};
if(require.main===module) console.log(JSON.stringify(areas(process.argv[2])));
