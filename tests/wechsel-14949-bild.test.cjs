const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(file, extras = {}) {
	const registry = {};
	const mod = {
		config() { return this; },
		controller(name, ctor) { registry[name] = ctor; return this; },
		directive(name, factory) { registry[name] = factory; return this; }
	};
	vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), {
		window: {LUP_CONFIG: {server: '/', cors: ''}},
		angular: {module: () => mod}, GDO_Profile: class {}, ...extras
	});
	return registry;
}

test('Avatar entfernt das alte Bild sofort und ignoriert verspätete Ladeereignisse', () => {
	const images = [], visible = new Set();
	class Image {
		constructor() { images.push(this); }
		remove() { visible.delete(this); }
	}
	const placeholder = {after: image => visible.add(image)};
	let refresh, destroy, uri = '5.webp', id = 5;
	const scope = {
		ngUser: {id: () => id, avatarURI: () => uri},
		$watchGroup(read, fn) { refresh = () => fn(read.map(f => f())); },
		$on(event, fn) { if (event === '$destroy') destroy = fn; }
	};
	load('directives/lup-avatar.js', {Image}).lupAvatar().link(scope, [{querySelector: () => placeholder}]);
	refresh();
	images[0].onload();
	assert.ok(visible.has(images[0]));
	uri = '5.webp?v=2';
	refresh();
	assert.equal(visible.size, 0);
	assert.equal(placeholder.hidden, false);
	const late = images[1].onload;
	id = 3;
	uri = '3.webp';
	refresh();
	images[2].onload();
	late();
	assert.deepEqual([...visible], [images[2]]);
	uri = 'broken.webp';
	refresh();
	images[3].onerror();
	assert.equal(visible.size, 0);
	assert.equal(placeholder.hidden, false);
	uri = '';
	refresh();
	assert.equal(images.length, 4);
	uri = '3.webp?v=2';
	refresh();
	const pending = images[4].onload;
	destroy();
	pending();
	assert.equal(visible.size, 0);
});

test('Nur die jüngste Antwort des noch geöffneten Profils wird angezeigt', async () => {
	const requests = [], shown = [];
	const scope = {data: {}, $on() {}, catchUnknown(err) { throw err; }};
	const deps = {
		$scope: scope,
		ProfileSrvc: {withProfile: () => new Promise(resolve => requests.push(resolve))}
	};
	const ctor = load('pages/profile/lup-profile.js').ProfileCtrl;
	const args = ctor.toString().match(/function\(([^)]*)\)/)[1].split(',');
	ctor(...args.map(name => deps[name.trim()] || {}));
	scope.data.user = {};
	scope.loadedInformation = value => shown.push(value);
	const first = scope.loadInformation(), second = scope.loadInformation();
	requests[1]('neu');
	await second;
	requests[0]('alt');
	await first;
	const third = scope.loadInformation();
	scope.data.user = {};
	requests[2]('fremd');
	await third;
	const fourth = scope.loadInformation();
	scope.$$destroyed = true;
	requests[3]('geschlossen');
	await fourth;
	assert.deepEqual(shown, ['neu']);
});
