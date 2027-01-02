'use strict';
// node tools/location-art-atlas.cjs /path/to/LinkUUp [roads.json district.json municipalities.geojson] [--write]
// Optional roads.json is a public Overpass export of highway ways with geometry.
// Build locally, without network, users, DB or any change to chat boundaries.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const reviewed = require('./reviewed-location-art.cjs');
const context = require('./location-context.cjs');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const digest = value => createHash('sha256').update(value).digest('base64');
const fingerprint = pair => digest(JSON.stringify(pair));
const objectUrl = /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/([1-9]\d*)$/;
function contains([x,y], ring) {
	let inside = false;
	for (let i=1;i<ring.length;i++) {
		const [a,b]=ring[i-1], [c,d]=ring[i];
		if ((b>y)!==(d>y) && x < (c-a)*(y-b)/(d-b)+a) inside=!inside;
	}
	return inside;
}
// These are OSM building outlines, not evidence of a venue's leased floor area.
// Keep them separate from the approved location boundaries in reviewed-location-art.
function footprint(entry, feature) {
	const {key,polygon,lat,lng}=entry;
	const source = objectUrl.exec(entry.source_url);
	assert.ok(source && key==='osm-'+source[1]+'-'+source[2], 'Source mismatch');
	assert.ok(Number.isInteger(entry.source_version) && entry.source_version>0);
	if (entry.polygon_status==='CONTAINING_BUILDING_NOT_TENANCY_VERIFIED') {
		assert.equal(objectUrl.exec(entry.building_source_url)?.[1], 'way');
		assert.ok(Number.isInteger(entry.building_version) && entry.building_version>0);
	} else {
		assert.equal(entry.polygon_status, 'OSM_CONTOUR_REVIEW_REQUIRED');
		assert.equal(source[1], 'way');
	}
	assert.equal(feature.properties.key,key);
	assert.deepEqual(feature.geometry,polygon);
	assert.equal(polygon.type,'Polygon');
	assert.equal(polygon.coordinates.length,1);
	const ring=polygon.coordinates[0];
	assert.ok(ring.length>=4 && ring.length<=2000);
	assert.ok(ring.every(p=>p.length===2 && p.every(Number.isFinite) && Math.abs(p[0])<=180 && Math.abs(p[1])<=90));
	assert.deepEqual(ring[0],ring.at(-1));
	assert.equal(new Set(ring.map(p=>p.join(','))).size,ring.length-1);
	assert.ok(Number.isFinite(lng) && Number.isFinite(lat) && contains([lng,lat],ring));
	const side=([a,b],[c,d],[x,y])=>(c-a)*(y-b)-(d-b)*(x-a);
	let area=0;
	for(let i=1;i<ring.length;i++) {
		const a=ring[i-1], b=ring[i];
		area+=side(ring[0],a,b);
		for(let j=i+2;j<ring.length;j++) {
			if(i===1 && j===ring.length-1) continue;
			const c=ring[j-1], d=ring[j];
			if ([0,1].some(k=>Math.max(a[k],b[k])<Math.min(c[k],d[k]) || Math.max(c[k],d[k])<Math.min(a[k],b[k]))) continue;
			assert.ok(side(a,b,c)*side(a,b,d)>0 || side(c,d,a)*side(c,d,b)>0, 'Non-simple ring');
		}
	}
	assert.ok(Math.abs(area)>1e-12);
	return ring;
}
function collect(root, onBuilding) {
	const buildings=new Map();
	for(const name of ['location-expansion','bar-expansion','location-expansion-2','location-expansion-3']) {
		const base=path.join(root,'data',name,'locations.');
		const entries=read(base+'json').entries, geo=read(base+'geojson').features;
		assert.equal(entries.length,geo.length);
		assert.ok(entries.length>0);
		entries.forEach((entry,i)=>{
			assert.ok(!buildings.has(entry.key));
			const ring=footprint(entry,geo[i]);
			buildings.set(entry.key,ring);
			if (onBuilding) onBuilding(entry,ring);
		});
	}
	return buildings;
}
// Legacy public rows can carry just a rounded venue pin. Precompute the
// artwork from the source files only. The client never copies it into room_polygon.
function addArtwork(index, {key,name,category,lng,lat}, ring) {
	assert.ok(name && Number.isInteger(category));
	const id=fingerprint([key,name,category]);
	assert.ok(!index[id]);
	const x=Math.round(lng*1e7), y=Math.round(lat*1e7);
	const relative=ring.map(([a,b])=>[Math.round(a*1e7)-x,Math.round(b*1e7)-y]);
	index[id]=[fingerprint([key,ring]),x,y,relative];
}
// Optional display shapes for the twelve radius-only city chats. No city
// name lookup at runtime. Use AGS so that namesakes cannot swap geometry.
// Germany Municipalities 2025-01 (low res), Open Data Product, CC BY 4.0,
// based on BKG VG250, dl-de/by-2-0. See location-art.md for source and credit.
function cityArt(root, file) {
	const bytes=fs.readFileSync(file);
	assert.equal(createHash('sha256').update(bytes).digest('hex'),
		'2f5e1c7f903f7cd6d35f384c2f7b4eb44a62d2cf69291f4696d73d85782c4c84');
	const data=JSON.parse(bytes);
	assert.ok(data.crs.properties.name.endsWith('::4326'));
	const ids=['03101000','03103000','03241001','03254021','03102000','03158037',
		'03351006','03153017','03154028','03151009','03154013','03241011'];
	const source=fs.readFileSync(path.join(root,'install/Install.php'),'utf8');
	const pins=[4,5].map(id=>{
		const row=source.split("'room_id' => '"+id+"'")[1].split('])->')[0];
		const field=k=>row.split("'room_"+k+"' => '")[1].split("'")[0];
		assert.equal(field('category'),'2');
		return [id,field('name'),Number(field('pos_lat')),Number(field('pos_lng'))];
	});
	const cities=source.split('function createRegionalCityChats()')[1].split('$cities = [')[1].split('];')[0];
	for (const [,name,lat,lng] of cities.matchAll(/\['([^']+ Chat)',\s*([\d.]+),\s*([\d.]+),/g)) {
		pins.push([120+(pins.length-2),name,+lat,+lng]);
	}
	assert.equal(pins.length,ids.length);
	const index={};
	pins.forEach(([id,name,lat,lng],i)=>{
		const found=data.features.filter(f=>f.properties.ags===ids[i]);
		assert.equal(found.length,1);
		const {properties,geometry:g}=found[0];
		assert.equal(properties.name+' Chat',name);
		assert.ok(['Polygon','MultiPolygon'].includes(g.type));
		const rings=g.type==='Polygon'?g.coordinates:g.coordinates.flat();
		assert.ok(rings.some(r=>contains([lng,lat],r)),name);
		const points=rings.flat();
		assert.ok(points.length<=2000 && points.every(([u,v])=>u>8 && u<13 && v>50 && v<54));
		const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
		const west=Math.min(...xs), east=Math.max(...xs), south=Math.min(...ys), north=Math.max(...ys);
		const norm=([u,v])=>Math.round((u-west)*1000/(east-west))+' '+Math.round((north-v)*1000/(north-south));
		const path=rings.map(r=>{
			assert.deepEqual(r[0],r.at(-1));
			assert.ok(r.length>=4);
			return 'M'+r.slice(0,-1).map(norm).join('L')+'Z';
		}).join('');
		index[fingerprint(['seed-'+id,name,2])]={lng,lat,west,east,south,north,path};
	});
	return index;
}
module.exports={collect,footprint,addArtwork};
if(require.main===module) {
	const [root,streets,district,municipalities]=process.argv.slice(2).filter(s=>s!=='--write');
	const file=path.join(__dirname,'../images/lup-location-atlas.json');
	const js=path.join(__dirname,'../js/directives/lup-living-location.js');
	const artwork={};
	const buildings=collect(root,(e,ring)=>addArtwork(artwork,e,ring));
	const all=new Map([...reviewed(root),...buildings]);
	for (const [key,name,lng,lat] of [['seed-1','Deutschland',10.398766823981518,51.1093728415025],['seed-3','Peine',10.2341,52.3204]]) {
		const ring=all.get(key);
		assert.ok(contains([lng,lat],ring));
		addArtwork(artwork,{key,name,category:2,lng,lat},ring);
	}
	assert.equal(all.size,reviewed(root).size+buildings.size);
	const write=process.argv.includes('--write');
	if (write && !(streets && district && municipalities)) throw new Error('Provide street, district and municipal data');
	const cities=municipalities ? cityArt(root,municipalities) : read(file).cities;
	assert.equal(Object.keys(cities).length,12);
	const hashes=Array.from(buildings,fingerprint).sort();
	const nearby=streets ? context(all,read(streets)) : read(file).nearby;
	const known=new Set(Array.from(all,fingerprint));
	const {districtData,catalogue}=require('./location-districts.cjs');
	const pins=catalogue(root);
	const districts={};
	const sites=read(path.join(__dirname,'location-sites.json')).sites;
	assert.equal(new Set(sites.map(s=>s.key)).size,sites.length);
	for(const s of sites) assert.ok(pins.some(p=>p.key===s.key && p.name===s.name && p.category===s.category),'Unmatched site '+s.key);
	if (district) {
		const {sketch,containing}=context.neighbourhood(districtData(read(district)));
		for(const pair of all) {
			if(pair[0]==='seed-1'||pair[0]==='seed-3') continue;
			const result=sketch(pair[1]);
			if(result) nearby[fingerprint(pair)]=result;
		}
		for(const pin of pins) {
			const {key,lng,lat,name,category}=pin;
			const site=sites.find(s=>s.key===key && s.name===name && s.category===category);
			const siteShape=site?.area || site?.stadium;
			const ring=siteShape?.ring || containing(lng,lat);
			const holes=siteShape?.holes || [];
			const pitch=site?.pitch?.ring;
			const ground=site?.ground?.ring;
			if (site) {
				assert.ok(siteShape && /^\d+$/.test(siteShape.osm_id));
				for(const part of [ring,...holes,pitch,ground].filter(Boolean)) {
					assert.ok(part.length>=4 && part.length<=2000 && part.every(([u,v])=>Number.isFinite(u)&&Number.isFinite(v)));
					assert.deepEqual(part[0],part.at(-1));
					// The school playing ground shares boundary vertices with its site.
					if(part!==ring) assert.ok(part.every(p=>contains(p,ring) ||
						(part===ground && ring.some(q=>q[0]===p[0] && q[1]===p[1]))),key);
				}
				if (pitch) assert.ok([5,9].includes(pitch.length));
				// A matched, named site can have a historic entrance pin just
				// outside its walls. Bound that offset per reviewed source.
				if (!contains([lng,lat],ring)) {
					assert.ok(site.maxOffsetM>0 && site.maxOffsetM<=40 && (siteShape.poiId||siteShape.osmName));
					const projected=ring.map(([a,b])=>[(a-lng)*111200*Math.cos(lat*Math.PI/180),(b-lat)*111200]);
					assert.ok(projected.some(([u,v],i)=>{
						if(!i) return false;
						const [x,y]=projected[i-1], dx=u-x, dy=v-y;
						const t=Math.min(1,Math.max(0,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
						return Math.hypot(x+t*dx,y+t*dy)<=site.maxOffsetM;
					}),key);
				}
			}
			const result=sketch(ring,pin,pitch,ground);
			assert.ok(result,'Missing surroundings for '+key);
			const id=fingerprint([key,name,category]);
			addArtwork(districts,pin,ring||[]);
			nearby[districts[id][0]]=result;
			if(holes.length) districts[id][5]=holes;
			if (pin.previous) {
				const old={...pin,...pin.previous};
				const tile=sketch(null,old);
				assert.ok(tile);
				const code=fingerprint([key,old.lng,old.lat]);
				districts[id].push([code,Math.round(old.lng*1e7),Math.round(old.lat*1e7),[]]);
				nearby[code]=tile;
			}
		}
	} else {
		assert.ok(!streets,'Supply a district extract together with roads');
		Object.assign(districts,read(file).districts);
	}
	for(const {key,name,category,lng,lat} of pins) {
		const record=districts[fingerprint([key,name,category])];
		assert.ok(record,'Missing catalogue pin '+key);
		assert.equal(record[1],Math.round(lng*1e7));
		assert.equal(record[2],Math.round(lat*1e7));
		known.add(record[0]);
		if(record[4]) known.add(record[4][0]);
	}
	for(const key of Object.keys(nearby)) assert.ok(known.has(key));
	for(const [key,ring] of all) if (key!=='seed-1' && key!=='seed-3') {
		assert.ok(nearby[fingerprint([key,ring])],'Missing surroundings for '+key);
	}
	const body=JSON.stringify({credit:'© OpenStreetMap contributors · ODbL 1.0 · https://www.openstreetmap.org/copyright',buildings:hashes,nearby,artwork,districts,cities,cityCredit:'BKG VG250 · dl-de/by-2-0 · Open Data Product · CC BY 4.0 · simplified 2025-01'})+'\n';
	const script=fs.readFileSync(js,'utf8');
	const updated=script.replace(/const atlasHash = '[^']+';/, "const atlasHash = '"+digest(body)+"';");
	assert.ok(updated.includes(digest(body)));
	if(write) {
		fs.writeFileSync(file,body);
		if(updated!==script)fs.writeFileSync(js,updated);
	} else {
		assert.ok(fs.readFileSync(file,'utf8')===body,'Atlas out of date');
		assert.ok(script===updated,'Atlas revision out of date');
	}
	console.log(JSON.stringify({cities:Object.keys(cities).length,footprints:buildings.size,context:Object.keys(nearby).length,districts:Object.keys(districts).length,total:all.size,bytes:Buffer.byteLength(body)}));
}
