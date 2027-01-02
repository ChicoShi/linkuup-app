'use strict';
// node tools/reviewed-location-art.cjs /path/to/phpgdo-linkuup [--write]
// Build only from the public, reviewed data in the paired repository. No DB,
// network, private addresses or coordinates are copied into the app bundle.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

function collect(root) {
	const read = file => fs.readFileSync(path.join(root, file), 'utf8');
	const entries = new Map();
	function add(key, shape) {
		assert.equal(shape.type, 'Polygon');
		assert.equal(shape.coordinates.length, 1);
		const ring = shape.coordinates[0];
		assert.ok(ring.length >= 4 && ring.length <= 2000);
		assert.deepEqual(ring[0], ring[ring.length - 1]);
		assert.ok(ring.every(p => p.length === 2 && p.every(Number.isFinite)));
		if (entries.has(key)) assert.deepEqual(entries.get(key), ring);
		entries.set(key, ring);
	}
	const seeds = read('install/InstallPeine.php');
	const country = read('install/Install.php').match(/const GERMANY_POLYGON = '([^']+)'/);
	const city = seeds.match(/function seedCityChat\b[^]*?'room_id'\s*=>\s*'3'[^]*?'room_polygon'\s*=>\s*'([^']+)'/);
	add('seed-1', JSON.parse(country[1]));
	add('seed-3', JSON.parse(city[1]));
	const verified = JSON.parse(read('data/polygon-review.json')).entries.filter(entry => entry.status === 'verified');
	for (const [table, first] of [['restaurants', 1013], ['landmarks', 1041], ['doctors', 1100]]) {
		const rows = seeds.split('$' + table + ' = [')[1].split('];')[0].split('\n').filter(line => line.trim().startsWith("["));
		rows.forEach((row, i) => {
			const review = verified.find(record => record.room_id === first + i);
			if (!review) return;
			assert.ok(row.trim().startsWith("['" + review.name.replaceAll("'", "\\'") + "',"), 'Review / seed mismatch at ' + (first + i));
			const polygon = row.match(/'(\{"type":"Polygon",[^']+\})'/);
			assert.ok(polygon, 'Verified record without a polygon');
			add('seed-' + (first + i), JSON.parse(polygon[1]));
		});
	}
	assert.equal(entries.size, 2 + verified.length);
	const dir = 'data/location-expansion-4';
	for (const file of fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.json')).sort()) {
		const records = JSON.parse(read(path.join(dir, file))).entries;
		if (!Array.isArray(records)) continue;
		for (const e of records) {
			if (e.import_ready !== true || e.polygon_origin !== 'source_geometry') continue;
			assert.match(e.key, /^osm-(way|relation|node)-\d+$/);
			for (const field of ['operation', 'address', 'pin', 'boundary', 'radius']) {
				assert.equal(e.review[field].verified, true);
			}
			add(e.key, e.polygon);
		}
	}
	return entries;
}
module.exports = collect;
if (require.main === module) {
	const entries = collect(process.argv[2]);
	const hashes = Array.from(entries, ([key, ring]) =>
		crypto.createHash('sha256').update(JSON.stringify([key, ring])).digest('base64')).sort();
	const file = path.join(__dirname, '../js/directives/lup-living-location.js');
	const old = fs.readFileSync(file, 'utf8');
	const section = /\/\/ BEGIN reviewed\n[^]*?\/\/ END reviewed/;
	assert.match(old, section);
	const next = old.replace(section, '// BEGIN reviewed\n' + hashes.map(h => "\t\t'" + h + "',").join('\n') + '\n\t// END reviewed');
	if (process.argv[3] === '--write') fs.writeFileSync(file, next);
	else assert.ok(old === next, 'Reviewed artwork manifest is out of sync');
	console.log(hashes.length + ' registered public outlines');
}
