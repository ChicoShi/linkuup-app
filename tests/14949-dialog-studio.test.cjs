const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '../js/pages', file), 'utf8');

test('Profilcode nutzt das eigene Profil und bewahrt die App-Basis beim Öffnen', async () => {
    let init, shown;
    const module = {config() { return this; }, controller(name, ctor) { init = ctor; }};
    vm.runInNewContext(read('friends/lup-friends.js'), {
        angular: {module: () => module, noop() {}}, GWFPagination: class {},
        LUP_CONFIG: {server: '/'}, window: {location: {href: 'http://127.0.0.1:18447/app/#!/friends/9'}}
    });
    const owner = {id: () => 21};
    const scope = {data: {ownUser: owner}, $on() {}};
    init(scope, {}, {}, {}, {}, {}, {}, {}, {}, {
        confirm(file, data) { shown = {file, data}; return Promise.reject(); }
    });
    await scope.showQRCode();
    assert.equal(shown.file, 'js/pages/friends/lup-friends-qr-dialog.html');
    assert.equal(shown.data.target, 'http://127.0.0.1:18447/app/#!/profile/21');
    assert.equal(shown.data.url, '/linkuup.qrforprofile.user_id.21.html?lang=en');
    assert.equal(shown.data.user, owner);
});

test('QR-Bild reagiert auch bei Cachetreffern, Fehler und erneutem Laden; Listener wird entfernt', () => {
    let directive, update, destroy;
    const module = {controller() { return this; }, directive(name, make) { directive = make(); }};
    vm.runInNewContext(read('friends/lup-search-friends.js'), {angular: {module: () => module}});
    const scope = {$evalAsync: fn => fn(), $on(event, fn) { if (event === '$destroy') destroy = fn; }};
    const image = {src: '/demo', complete: true, naturalWidth: 0};
    directive.link(scope, {
        0: image, on(events, fn) { update = fn; },
        off(events, fn) { assert.equal(fn, update); update = null; }
    });
    assert.equal(scope.qrUnavailable, true);
    image.naturalWidth = 370;
    update();
    assert.equal(scope.qrUnavailable, false);
    image.naturalWidth = 0;
    update();
    assert.equal(scope.qrUnavailable, true);
    destroy();
    assert.equal(update, null);
});
