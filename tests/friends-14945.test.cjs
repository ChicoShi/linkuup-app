const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function controller(file, dependencies) {
    let init;
    const module = {config() { return this; }, controller(name, fn) { init = fn; }};
    const globals = {
        angular: {module: () => module, forEach() {}},
        GWFPagination: class {}, LUPNotification: class {}, console: {log() {}}
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/pages', file), 'utf8'), globals);
    const errors = [];
    const scope = {data: {}, $on() {}, catchUnknown: error => { if (error) errors.push(error); }};
    const deps = {$scope: scope, $rootScope: {}, $translate: {instant() {}}, ...dependencies};
    const params = init.toString().match(/function\s*\(([^)]*)\)/)[1].split(',');
    init(...params.map(name => deps[name.trim()] || {}));
    return {scope, errors};
}

function deferred() {
    let resolve, reject;
    const promise = new Promise((ok, fail) => {resolve = ok; reject = fail;});
    return {promise, resolve, reject};
}

for (const deny of [false, true]) {
    test((deny ? 'Ablehnen' : 'Annehmen') + ' sperrt beide Antworten und entfernt nur die bestätigte Anfrage', async () => {
        const first = deferred(), calls = [], deleted = [];
        const note = {friend: {id: () => 5}};
        const other = {friend: {id: () => 8}};
        const {scope, errors} = controller('notifications/lup-notification.js', {
            FriendSrvc: {
                acceptFriendRequest(user) { calls.push(['accept', user.id()]); return first.promise; },
                denyFriendRequest(user) { calls.push(['deny', user.id()]); return first.promise; }
            },
            NotificationSrvc: {
                SORTED: [other],
                deleteNotification(n) { deleted.push(n); return Promise.resolve(n); }
            }
        });
        scope.data.notifications.items = [note, other];
        const pending = scope.acceptFriendRequest(note, deny);
        scope.acceptFriendRequest(note, !deny);
        assert.equal(note.working, true);
        assert.deepEqual(calls, [[deny ? 'deny' : 'accept', 5]]);
        assert.deepEqual(deleted, []);
        scope.data.notifications.items.reverse();
        first.resolve();
        await pending;
        assert.deepEqual(deleted, [note]);
        assert.deepEqual(scope.data.notifications.items, [other]);
        assert.equal(note.working, false);
        assert.deepEqual(errors, []);
    });
}

test('Fehler lässt die Anfrage sichtbar und erneut bedienbar', async () => {
    const note = {friend: {}};
    let deleted = 0;
    const {scope, errors} = controller('notifications/lup-notification.js', {
        FriendSrvc: {acceptFriendRequest: () => Promise.reject('offline'), denyFriendRequest: () => Promise.resolve()},
        NotificationSrvc: {SORTED: [], deleteNotification() { deleted++; return Promise.resolve(); }}
    });
    scope.data.notifications.items = [note];
    await scope.acceptFriendRequest(note);
    assert.deepEqual(errors, ['offline']);
    assert.equal(note.working, false);
    assert.equal(deleted, 0);
    assert.equal(scope.data.notifications.items[0], note);
    await scope.acceptFriendRequest(note, true);
    assert.equal(deleted, 1);
});

test('Freund bleibt bis zur Bestätigung und bei Abbruch in der Liste', async () => {
    const friend = {}, other = {};
    let confirmation = deferred();
    const {scope, errors} = controller('friends/lup-friends.js', {
        FriendSrvc: {removeFriend(user) { assert.equal(user, friend); return confirmation.promise; }}
    });
    scope.data.friends = [friend, other];
    scope.data.pagemenu.nItems = 2;
    scope.deleteFriend(friend);
    confirmation.reject();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(scope.data.friends, [friend, other]);
    assert.equal(scope.data.pagemenu.nItems, 2);
    confirmation = deferred();
    scope.deleteFriend(friend);
    assert.equal(scope.data.pagemenu.nItems, 2);
    confirmation.resolve({});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(scope.data.friends, [other]);
    assert.equal(scope.data.pagemenu.nItems, 1);
    assert.deepEqual(errors, []);
});
