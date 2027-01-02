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
    const deps = {$scope: scope, $rootScope: {}, $timeout: fn => Promise.resolve().then(fn), $translate: {instant() {}}, ...dependencies};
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
            FriendSrvc: {needsCheck: () => false,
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
        FriendSrvc: {needsCheck: () => false, acceptFriendRequest: () => Promise.reject('offline'), denyFriendRequest: () => Promise.resolve()},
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
        FriendSrvc: {needsCheck: () => false, removeFriend(user) { assert.equal(user, friend); return confirmation.promise; }}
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

for (const deny of [false, true]) {
    test('Nur ein bestätigtes ' + (deny ? 'Ablehnen' : 'Annehmen') + ' erscheint am ursprünglichen Eintrag', async () => {
        const ack = deferred(), hold = deferred(), deleted = [];
        const note = {TYPE: 3, friend: {id: () => 6, JSON: {relation_incoming: 1}, isFriend: () => false}};
        const {scope} = controller('notifications/lup-notification.js', {
            FriendSrvc: {needsCheck: () => false,
                acceptFriendRequest: () => ack.promise,
                denyFriendRequest: () => ack.promise
            },
            NotificationSrvc: {SORTED: [note], deleteNotification: n => Promise.resolve(deleted.push(n))},
            $timeout(fn) {return hold.promise.then(fn);}
        });
        const task = scope.acceptFriendRequest(note, deny);
        assert.equal(scope.friendDecision(note), undefined);
        ack.resolve();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(scope.friendDecision(note), deny ? 'declined' : 'accepted');
        assert.equal(scope.friendDecision({...note}), undefined);
        assert.equal(scope.acceptFriendRequest(note, !deny), undefined);
        assert.equal(deleted.length, 0);
        hold.resolve();
        await task;
        assert.deepEqual(deleted, [note]);
        assert.equal(scope.friendDecision(note), undefined);
    });
}

test('Wechsel nach Bestätigung löscht nichts im nächsten Postfach', async () => {
    const hold = deferred(), deleted = [];
    const note = {TYPE: 3, friend: {id: () => 6}};
    const {scope} = controller('notifications/lup-notification.js', {
        FriendSrvc: {needsCheck: () => false, acceptFriendRequest: () => Promise.resolve()},
        NotificationSrvc: {SORTED: [note], deleteNotification: n => Promise.resolve(deleted.push(n))},
        $timeout(fn) {return hold.promise.then(fn);}
    });
    const pending = scope.acceptFriendRequest(note);
    await new Promise(resolve => setImmediate(resolve));
    scope.data.navigationRevision = 42;
    hold.resolve();
    await pending;
    assert.equal(deleted.length, 0);
});

function searchFixture() {
    const types = {}, writes = [], reads = [], timers = [], events = {}, errors = [];
    const module = {controller(name, fn) {types[name] = fn;}, directive() {}, service(name, fn) {types[name] = fn;}};
    let now = 0;
    const clock = {now: () => now};
    function timeout(fn, delay) {
        const timer = {fn, delay};
        timers.push(timer);
        return timer;
    }
    timeout.cancel = timer => {timer.cancelled = true;};
    function advance(delay) {
        now += delay;
        for (const timer of timers) {
            if (timer.delay === delay && !timer.cancelled) {timer.cancelled = true; timer.fn();}
        }
    }
    const globals = {
        angular: {module: () => module, noop() {}}, console: {log() {}}, Date: clock,
        GWS_Message: class {
            cmd(value) {this.code = value; return this;}
            write32(value) {this.id = value; return this;}
            sync() {return this;}
            write16() {return this;}
            writeString() {return this;}
        }
    };
    for (const file of ['service/lup-friend-service.js', 'pages/friends/lup-search-friends.js']) {
        vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js', file), 'utf8'), globals);
    }
    const person = id => ({id: () => id, JSON: {}, isSelf: () => false, isFriend() {return this.JSON.relationship === 'friend';}});
    const users = [person(2), person(3)];
    const reader = {withUser(id, refresh) {
        assert.equal(refresh, true);
        const read = deferred();
        reads.push(read);
        return read.promise;
    }};
    const FriendSrvc = new types.FriendSrvc({defer: deferred, reject: Promise.reject.bind(Promise)},
        {sendBinary(msg) {const ack = deferred(); writes.push({msg, ack}); return ack.promise;}},
        {}, {}, reader, timeout, {$on(event, fn) {events[event] = fn;}});
    const scope = {data: {ownUser: {isAuthed: () => true}}, $on() {}, catchUnknown: e => errors.push(e)};
    types.SearchFriendsCtrl(scope, reader, FriendSrvc, timeout);
    scope.data.friendsearchusers = users;
    return {scope, user: users[0], other: users[1], advance, writes, reads, errors, events, FriendSrvc};
}

test('Sofortige Bestätigung zwischen zwei Tipps löst weder Zurückziehen noch erneute Anfrage aus', async () => {
    const {scope, user, other, writes, advance} = searchFixture();
    const first = scope.changeSearchFriend(user);
    assert.equal(scope.friendState(user), 'new');
    writes[0].ack.resolve();
    await first;
    assert.equal(scope.friendState(user), 'pending');
    scope.changeSearchFriend(user);
    scope.changeSearchFriend(other);
    assert.deepEqual(writes.map(r => [r.msg.id, r.msg.code]), [[2,0x1131], [3,0x1131]]);
    advance(350);
    const cancel = scope.changeSearchFriend(user);
    writes[2].ack.resolve();
    await cancel;
    scope.changeSearchFriend(user);
    assert.equal(writes.length, 3);
    assert.equal(scope.friendState(user), 'new');
    user.JSON.relationship = 'friend';
    assert.equal(scope.friendState(user), 'friend');
});

test('Keine Quittung: keine Uhr, kein Auto-Retry, explizite Statusprüfung und verspätete Antwort', async () => {
    const {scope, user, errors, writes, reads, advance, FriendSrvc} = searchFixture();
    const original = scope.changeSearchFriend(user);
    advance(10000);
    await original;
    assert.equal(FriendSrvc.busy[2], undefined);
    assert.equal(scope.friendState(user), 'unknown');
    assert.equal(reads.length, 0);
    const firstRead = scope.changeSearchFriend(user);
    reads[0].reject('offline');
    await firstRead;
    assert.equal(scope.friendState(user), 'unknown');
    const status = scope.changeSearchFriend(user);
    scope.changeSearchFriend(user);
    assert.equal(reads.length, 2);
    reads[1].resolve(user);
    await status;
    writes[0].ack.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(errors, ['offline']);
    assert.equal(scope.friendState(user), 'new');
    assert.equal(writes.length, 1);
    assert.equal(reads.length, 2);
});

test('Neue Sitzung derselben ID ignoriert die alte Quittung und behält ihre Sperre', async () => {
    const {scope, user, writes, events, FriendSrvc} = searchFixture();
    const original = scope.changeSearchFriend(user);
    events['lup-clear-cache']();
    const current = FriendSrvc.addFriend(user, true);
    writes[0].ack.resolve();
    await original;
    assert.equal(FriendSrvc.busy[2], current);
    assert.equal(scope.friendState(user), 'new');
    writes[1].ack.resolve();
    await current;
    assert.equal(scope.friendState(user), 'pending');
});

test('Transportabbruch nach möglichem Versand blockiert neue Schreibaktionen bis zur expliziten Statusprüfung', async () => {
    const {scope, user, writes, reads, FriendSrvc, errors, advance} = searchFixture();
    const first = scope.changeSearchFriend(user);
    writes[0].ack.reject('err_websocket_connection');
    await first;
    assert.equal(scope.friendState(user), 'unknown');
    assert.equal(FriendSrvc.busy[2], undefined);
    await assert.rejects(FriendSrvc.addFriend(user), e => e === 'FRIEND_UNCONFIRMED');
    assert.equal(reads.length, 0);
    scope.changeSearchFriend(user);
    assert.equal(reads.length, 0);
    advance(350);
    const check = scope.changeSearchFriend(user);
    user.JSON.relation_pending = 1;
    reads[0].resolve(user);
    await check;
    assert.equal(scope.friendState(user), 'pending');
    assert.equal(writes.length, 1);
    assert.deepEqual(errors, []);
});

test('Sichere fachliche Ablehnung zeigt keinen Erfolg und lässt neue Eingabe zu', async () => {
    const {scope, user, writes, reads, errors} = searchFixture();
    const first = scope.changeSearchFriend(user);
    writes[0].ack.reject('request_denied');
    await first;
    assert.equal(scope.friendState(user), 'new');
    assert.deepEqual(errors, ['request_denied']);
    assert.equal(reads.length, 0);
    const second = scope.changeSearchFriend(user);
    assert.equal(writes.length, 2);
    writes[1].ack.resolve();
    await second;
    assert.equal(scope.friendState(user), 'pending');
});

test('Unvollständige Person ist keine Freundschaft. Erst den Status lesen und niemals blind senden', async () => {
    const {scope, user, writes, reads, FriendSrvc, advance} = searchFixture();
    const env = {};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/model/gwf-user.js'), 'utf8'), env);
    const partial = new env.GWF_User({user_id: user.id()});
    partial.isSelf = () => false;
    scope.data.friendsearchusers = [partial];
    assert.equal(partial.isFriend(), false);
    assert.equal(scope.friendState(partial), 'unknown');
    await assert.rejects(FriendSrvc.addFriend(partial), e => e === 'FRIEND_UNCONFIRMED');
    const req = scope.changeSearchFriend(partial);
    partial.JSON.relationship = 'Not specified';
    reads[0].resolve(partial);
    await req;
    advance(350);
    assert.equal(scope.friendState(partial), 'new');
    partial.JSON.relationship = 'Friend';
    assert.equal(scope.friendState(partial), 'friend');
    partial.JSON.relationship = null;
    assert.equal(scope.friendState(partial), 'new');
    assert.equal(writes.length, 0);
});
