'use strict';
// Offline artwork only. No browsing, routing, location checks or tracking.
// Retain attribution to © OpenStreetMap contributors (ODbL) on derived maps.
const {createHash} = require('node:crypto');

const X = 250, Y = 150, LIMIT = 500;
const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) &&
	Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const equal = (a,b) => a[0] === b[0] && a[1] === b[1];
const cross = (a,b,p) => (b[0]-a[0])*(p[1]-a[1]) - (b[1]-a[1])*(p[0]-a[0]);
function feature(points) {
	let w=Infinity, e=-Infinity, s=Infinity, n=-Infinity;
	for (const p of points) if (p) {
		w=Math.min(w,p[0]); e=Math.max(e,p[0]); s=Math.min(s,p[1]); n=Math.max(n,p[1]);
	}
	return {points,w,e,s,n};
}
function inside([x,y], ring) {
	let inRing = false;
	for (let i=1;i<ring.length;i++) {
		const [a,b]=ring[i-1], [c,d]=ring[i];
		if ((b>y)!==(d>y) && x < (c-a)*(y-b)/(d-b)+a) inRing = !inRing;
	}
	return inRing;
}
function distance2([x,y], [u,v], [a,b]) {
	const dx=a-u, dy=b-v;
	const t=Math.max(0, Math.min(1, ((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy || 1)));
	return (x-u-dx*t)**2 + (y-v-dy*t)**2;
}
// Check the final quantized line too. Even a narrow notch in a concave
// footprint can be crossed by an edge whose endpoints are both outside.
function touches(a,b,ring) {
	if (inside(a,ring) || inside(b,ring)) return true;
	for (let i=1;i<ring.length;i++) {
		const c=ring[i-1], d=ring[i];
		if (cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0) return true;
		if (Math.min(distance2(a,c,d),distance2(b,c,d),distance2(c,a,b),distance2(d,a,b)) <= 4) return true;
	}
	return false;
}
// Clip one source edge at a time. Never join across a missing or removed edge.
function clip(a,b, width=X, height=Y) {
	let lo=0, hi=1;
	for (const [k,r] of [[0,width],[1,height]]) {
		const delta=b[k]-a[k];
		if (delta===0) {
			if (Math.abs(a[k])>r) return null;
		} else {
			const t=(-r-a[k])/delta, u=(r-a[k])/delta;
			lo=Math.max(lo,Math.min(t,u)); hi=Math.min(hi,Math.max(t,u));
			if (lo>=hi) return null;
		}
	}
	const at=t=>a.map((v,k)=>{
		const limit=k===0?width:height;
		return Math.min(limit,Math.max(-limit,Math.round(v+t*(b[k]-v))));
	});
	return [at(lo),at(hi)];
}
function overlap([a,b],[c,d]) {
	if (cross(a,b,c) || cross(a,b,d)) return false;
	const k=a[0]===b[0]?1:0;
	return Math.max(Math.min(a[k],b[k]),Math.min(c[k],d[k])) <
		Math.min(Math.max(a[k],b[k]),Math.max(c[k],d[k]));
}
function context(main, neighbours, roads) {
	const lon=(main.e+main.w)/2, lat=(main.n+main.s)/2;
	const cos=Math.cos(lat*Math.PI/180);
	const sy=100/Math.max((main.e-main.w)*cos, main.n-main.s), sx=sy*cos;
	const project=([x,y])=>[(x-lon)*sx,(lat-y)*sy];
	const ring=main.points.map(project), groups=[];
	for (const [index,list] of [neighbours,roads].entries()) for (const f of list) {
		if (f===main || f.w>lon+X/sx || f.e<lon-X/sx || f.s>lat+Y/sy || f.n<lat-Y/sy) continue;
		const pts=f.points.map(p=>p && project(p));
		if (!index && inside(ring[0],pts)) continue;
		let edges=[], nearest=Infinity;
		for (let i=1;i<pts.length;i++) {
			if (!pts[i-1] || !pts[i]) continue;
			const line=clip(pts[i-1],pts[i]);
			if (!line || equal(...line)) continue;
			if (touches(...line,ring)) {
				if (!index) { edges=[]; break; }
				continue;
			}
			nearest=Math.min(nearest,distance2([0,0],...line));
			edges.push(line);
		}
		if (edges.length) groups.push({index,edges,nearest});
	}
	// Prioritise nearby source strokes and preserve their original order.
	groups.sort((a,b)=>a.nearest-b.nearest || a.index-b.index);
	const paths=['',''], drawn=[];
	for (const {index,edges} of groups) {
		let end=null;
		for (const line of edges) {
			if (drawn.some(e=>overlap(e,line))) continue;
			const [a,b]=line;
			const add=(end && equal(end,a) ? '' : 'M'+a.join(' '))+'L'+b.join(' ');
			if (paths[0].length+paths[1].length+add.length+7>LIMIT) break;
			paths[index]+=add;
			drawn.push(line);
			end=b;
		}
	}
	return drawn.length ? paths : null;
}
function build(entries,roads) {
	const features=new Map(), ways=[];
	for (const [key,ring] of entries) {
		if (key==='seed-1'||key==='seed-3'||!Array.isArray(ring)||ring.length<4||ring.length>2000||
			!ring.every(point)||!equal(ring[0],ring.at(-1))) continue;
		const f=feature(ring);
		const twiceArea=ring.reduce((sum,p,i)=>i?sum+cross(ring[0],ring[i-1],p):0,0);
		if (twiceArea && f.e>f.w && f.e-f.w<180 && f.n>f.s) features.set(key,f);
	}
	for (const way of roads?.elements || []) {
		if (way?.type!=='way'||!way.tags?.highway||way.tags.area==='yes'||
			['construction','proposed','abandoned'].includes(way.tags.highway)||
			!Array.isArray(way.geometry)) continue;
		ways.push(feature(way.geometry.map(p=>point([p?.lon,p?.lat])?[p.lon,p.lat]:null)));
	}
	const neighbours=Array.from(features.values()), out={};
	for (const [key,f] of features) {
		const paths=context(f,neighbours,ways);
		if (paths) out[createHash('sha256').update(JSON.stringify([key,f.points])).digest('base64')]=paths;
	}
	return out;
}
module.exports=build;
module.exports.build=build;

// Clip just the fill at the tile edges. A clipping edge is never a bank.
// The original shoreline is clipped segment by segment below. Islands stay
// in the same compound path as their lake for the SVG even-odd fill.
function waterFill(points,width,height) {
	for(const [k,r] of [[0,width],[1,height]]) for(const sign of [-1,1]) {
		let p=points.at(-1);
		const clipped=[];
		for(const q of points) {
			if ((p[k]*sign<=r)!==(q[k]*sign<=r)) {
				const t=(sign*r-p[k])/(q[k]-p[k]);
				clipped.push(p.map((v,i)=>v+t*(q[i]-v)));
			}
			if(q[k]*sign<=r) clipped.push(q);
			p=q;
		}
		points=clipped;
		if(points.length<3) return '';
	}
	const data=points.map(p=>p.map(Math.round).join(' ')).filter((v,i,a)=>v!==a[i-1]);
	if (data.length>1 && data.at(-1)===data[0]) data.pop();
	return data.length>2 ? 'M'+data.join('L')+'Z' : '';
}

// Regional street and building data are separate from the approved outlines.
// Tile only the offline inputs. The app receives no addresses, tags or map URLs.
function neighbourhood(source) {
	const buckets=new Map(), large=[];
	const cells=(b,fn)=>{
		const i=Math.floor(100*b.w), j=Math.floor(100*b.s);
		const x=Math.floor(100*b.e), y=Math.floor(100*b.n);
		if ((x-i+1)*(y-j+1)>64) return false;
		for(let a=i;a<=x;a++) for(let c=j;c<=y;c++) fn(a+':'+c);
		return true;
	};
	const features=[];
	for (const [kind,list] of [source.buildings,source.roads,source.water||[]].entries()) for(const row of list) {
		const layer=kind===2 ? (row.area?6:7) : kind===1 ? (row.path?3:1) : 0;
		const f=Object.assign(feature(row.pts),{kind:layer,hollow:row.hollow,holes:row.holes});
		features.push(f);
		if (!cells(f,k=>{
			if (!buckets.has(k)) buckets.set(k,[]);
			buckets.get(k).push(f);
		})) large.push(f);
	}
	function lookup(b) {
		const found=new Set(large);
		const local=cells(b,key=>{for(const f of buckets.get(key)||[]) found.add(f);});
		return [...(local ? found : features)].filter(f=>f.w<=b.e && f.e>=b.w && f.n>=b.s && f.s<=b.n);
	}
	function containing(lng,lat) {
		const hits=lookup({w:lng,e:lng,s:lat,n:lat}).filter(f=>!f.kind && inside([lng,lat],f.points));
		if (hits.length!==1 || hits[0].hollow) return null;
		const ring=hits[0].points;
		// Avoid guessing across a shared wall or mapping an entire complex
		// when the point falls on a courtyard or entrance.
		if(ring.some((p,i)=>i && distance2([lng,lat],ring[i-1],p)<1e-10)) return null;
		return ring;
	}
	function sketch(outline,pin,pitch,ground) {
		const b=outline ? feature(outline) : null;
		const lon=b ? (b.e+b.w)/2 : pin.lng, lat=b ? (b.s+b.n)/2 : pin.lat;
		const cos=Math.cos(lat*Math.PI/180);
		const span=b ? Math.max((b.e-b.w)*cos,b.n-b.s) : (pin.category===13?210:42)/111200;
		if (!span || span>.05 || cos<.01) return null;
		const sy=100/span, sx=sy*cos, width=320, height=152;
		const project=([x,y])=>[(x-lon)*sx,(lat-y)*sy];
		const ring=outline?.map(project);
		const layers=[[],[],[],[]], waters=[];
		for (const f of lookup({w:lon-width/sx,e:lon+width/sx,s:lat-height/sy,n:lat+height/sy})) {
			const pts=f.points.map(project);
			if (f.kind>=6) {
				let fill='', line='', nearest=Infinity;
				for(const part of [pts,...f.holes.map(h=>h.map(project))]) {
					if(f.kind===6) fill+=waterFill(part,width,height);
					let last;
					for(let i=1;i<part.length;i++) {
						const edge=clip(part[i-1],part[i],width,height);
						if(!edge || equal(...edge)) continue;
						const [a,c]=edge;
						if(!last || !equal(last,a)) line+='M'+a.join(' ');
						line+='L'+c.join(' ');
						last=c;
						nearest=Math.min(nearest,distance2([0,0],a,c));
					}
				}
				if(line) waters.push({fill,line,nearest,kind:f.kind});
				continue;
			}
			if (!f.kind && ring && inside(ring[0],pts) && inside(ring[Math.floor(ring.length/2)],pts)) continue;
			let d='', last, nearest=Infinity, whole=!f.kind && !f.hollow;
			for (let i=1;i<pts.length;i++) {
				const edge=clip(pts[i-1],pts[i],width,height);
				if (!edge) {whole=false;continue;}
				const [a,c]=edge;
				if (equal(a,c)) continue;
				if (ring && touches(a,c,ring)) {whole=false;continue;}
				if (!last || !equal(last,a)) {
					if(i>1) whole=false;
					d+='M'+a.join(' ');
				}
				d+='L'+c.join(' ');
				last=c;
				nearest=Math.min(nearest,distance2([0,0],a,c));
			}
			if (!d) continue;
			if (whole && d.startsWith('M'+last.join(' ')+'L')) {
				d=d.slice(0,d.lastIndexOf('L'))+'Z';
				layers[2].push({d,nearest});
			} else layers[f.kind].push({d,nearest});
		}
		// Give each layer a budget. A dense footpath mesh must never starve
		// streets, and an object is either retained in full or omitted.
		const paths=layers.map((layer,i)=>{
			let path='';
			for(const {d} of layer.sort((a,b)=>a.nearest-b.nearest)) {
				const limit = pitch ? [3800,4100,6100,2100] : [1250,970,1650,570];
				if(path.length+d.length <= limit[i]) path+=d;
			}
			return path;
		});
		const line=pt=>pt.map(n=>+n.toFixed(2)).join(' ');
		if (pitch) {
			const p=pitch.slice(0,-1).map(project);
			const mid=(a,b)=>a.map((v,i)=>(v+b[i])/2);
			// Keep the original bevels in Wolfsburg. Only the midfield mark is symbolic.
			const [a,b]=p.length===8 ? [mid(p[3],p[4]),mid(p[7],p[0])] : [mid(p[0],p[1]),mid(p[2],p[3])];
			const [x,y]=mid(a,b), r=+(Math.hypot(a[0]-b[0],a[1]-b[1])*.115).toFixed(2);
			paths.push('M'+p.map(line).join('L')+'ZM'+line(a)+'L'+line(b)+
				'M'+line([x-r,y])+'a'+r+' '+r+' 0 1 0 '+2*r+' 0a'+r+' '+r+' 0 1 0 '+(-2*r)+' 0');
		} else if (ground) {
			paths.push('M'+ground.slice(0,-1).map(project).map(line).join('L')+'Z');
		}
		// 4 = pitch, 5 = water surface, 6 = banks, 7 = linear waterways.
		// Bound the cost per place and never truncate an individual polygon.
		if(waters.length) {
			const water=['','',''];
			let left=2800;
			for(const {fill,line,kind} of waters.sort((a,b)=>a.nearest-b.nearest)) {
				if(fill.length+line.length>left) continue;
				water[0]+=fill;
				water[kind-5]+=line;
				left-=fill.length+line.length;
			}
			if(water.some(Boolean)) {
				if(paths.length===4) paths.push('');
				paths.push(...water);
			}
		}
		return paths.some(Boolean) ? paths : null;
	}
	return {sketch,containing};
}
module.exports.neighbourhood=neighbourhood;
