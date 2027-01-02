'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const flush = () => new Promise(resolve => setImmediate(resolve));
const user = id => ({id: () => id, displayName: () => 'Test', isSelf: () => false});
const initial = () => ({authenticated: true, navigationRevision: 1, sessionRevision: 1});

function pending() {
    let resolve, reject;
    const promise = new Promise((ok, fail) => {resolve = ok; reject = fail;});
    return {promise, resolve, reject};
}

function page(name, data, services) {
    const hooks = {}, errors = [];
    const scope = {data, errors, hooks, $on(k, fn) {hooks[k] = fn;}, catchUnknown(e) {errors.push(e);}};
    const own = user(99);
    const dependencies = {
        $scope: scope, $routeParams: {id: '5'}, $q: {all: Promise.all.bind(Promise)},
        $timeout: fn => fn(), $translate: {instant() {}}, HelpSrvc: {showHelp() {}},
        ErrorSrvc: {websocketError: async e => errors.push(e)}, ...services
    };
    let ctor;
    const module = {config() {return this;}, controller(_, f) {ctor = f; return this;}, directive() {}};
    const context = vm.createContext({
        angular: {module: () => module, forEach() {}, noop() {}}, GWF_USER: own,
        GWS_Message: class {cmd() {return this;} sync() {return this;} write32() {return this;}},
        GDO_Profile: class {}, GWF_User: {ghost: () => null}, LUPNotification: class {},
        window: {GWF_USER: own, LUP_CONFIG: {}, LupCourseSummary: () => ({}), document: {getElementById() {}, querySelector() { return null; }}},
        console: {log() {}, warn() {}}, setTimeout() {}, setInterval() {}, clearInterval() {},
        $: () => ({off() {}})
    });
    function read(file) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', file + '.js'), 'utf8'), context);
    }
    read('model/gwf-pagination');
    read('pages/' + name + '/lup-' + (name === 'notifications' ? 'notification' : name));
    const args = ctor.toString().match(/function\(([^)]*)\)/)[1].split(',');
    ctor(...args.map(key => dependencies[key.trim()] || {}));
    return scope;
}

test('Friends: rejected owner and page stop loading, retry starts on page one', async () => {
    const data = initial(), pages = [];
    let owners = 0;
    const s = page('friends', data, {
        UserSrvc: {withUser: () => ++owners === 1 ? Promise.reject('offline') : Promise.resolve(user(5))},
        FriendSrvc: {getFriendList(owner, n) {
            pages.push(n);
            if (pages.length === 1) return Promise.reject('denied');
            const fields = [1, 1, 0, 10];
            return Promise.resolve({read16: () => fields.shift(), read32: () => fields.shift(), hasMore: () => false});
        }}
    });
    for (const failed of [true, true, false]) {
        const first = s.init();
        s.init();
        await first;
        await flush();
        assert.equal(data.friendsLoading, false);
        assert.equal(data.friendsError, failed);
    }
    assert.equal(owners, 3);
    assert.deepEqual(pages, [1, 1]);
    assert.deepEqual(s.errors, []);
});

for (const [name, loading, error] of [
    ['friends', 'friendsLoading', 'friendsError'], ['likes', 'upsLoading', 'upsError'],
    ['cuddles', 'cuddlesLoading', 'cuddlesError'], ['course', 'courseLoading', 'courseError']
]) {
    test(name + ': no stale owner or spinner even before ngRoute destroys the old view', async () => {
        for (const revision of ['navigationRevision', 'sessionRevision']) {
            const data = initial(), owner = pending(), calls = [];
            const record = () => {calls.push('stale'); return Promise.reject('bad page');};
            const s = page(name, data, {
                UserSrvc: {withUser: () => owner.promise},
                FriendSrvc: {getFriendList: record}, LikeSrvc: {getLikeList: record},
                CuddleSrvc: {getUserCuddles: record}, CourseSrvc: {getCourse: record}
            });
            s.init();
            assert.equal(data[loading], true);
            data[revision] += 2; // Away and back, including the same account ID.
            owner.resolve(user(5));
            await flush();
            assert.equal(data[loading], true, 'do not clear the new view’s spinner');
            assert.equal(data[error], false);
            assert.deepEqual(calls, []);
        }
    });
}

test('Profile permission replies cannot override a newer choice, reopen a view or show a stale error', async () => {
    const data = initial(), owner = user(5), events = [];
    const course = pending(), friends = pending(), denial = pending();
    const permissions = [course.promise, course.promise, denial.promise];
    const s = page('profile', data, {
        CourseSrvc: {getCourseAllowed: () => permissions.shift()},
        FriendSrvc: {isFriendListAllowed: () => friends.promise},
        ErrorSrvc: {websocketMaybeJSONError: () => events.push('error')}
    });
    data.user = owner;
    s.gotoCourse = () => events.push('course');
    s.gotoFriends = () => events.push('friends');
    s.gotoUserCourse(owner);
    s.gotoUserFriends(owner);
    course.resolve();
    await flush();
    assert.deepEqual(events, []);
    friends.resolve();
    await flush();
    assert.deepEqual(events, ['friends']);
    s.gotoUserCourse(owner);
    data.navigationRevision += 2;
    await flush();
    assert.deepEqual(events, ['friends']);
    const next = page('profile', data, {
        CourseSrvc: {getCourseAllowed: () => permissions.shift()},
        ErrorSrvc: {websocketMaybeJSONError: () => events.push('late error')}
    });
    data.user = owner;
    next.gotoUserCourse(owner);
    data.navigationRevision++;
    denial.reject('private');
    await flush();
    assert.deepEqual(events, ['friends']);
    assert.deepEqual(s.errors, []);
    assert.deepEqual(next.errors, []);
});

test('Profile owner failure can be retried, a foreign profile frame stays hidden', async () => {
    const data = initial(), shown = [];
    let requests = 0;
    const s = page('profile', data, {
        UserSrvc: {withUser: () => ++requests === 1 ? Promise.reject('offline') : Promise.resolve(user(5))},
        ProfileSrvc: {withProfile: () => Promise.resolve({user: user(6)})}
    });
    s.loadedInformation = item => shown.push(item);
    await s.init();
    assert.equal(s.profileUnavailable, true);
    await s.init();
    assert.equal(s.profileUnavailable, false);
    assert.equal(data.profileInfoError, true);
    assert.equal(data.profileInfoLoading, false);
    assert.deepEqual(shown, []);
});

test('Inbox: new controller owns the spinner, old chat list failure stays silent, retry works', async () => {
    const data = initial(), first = pending(), second = pending();
    const requests = [first.promise, second.promise, Promise.resolve([])];
    const deps = {ChatSrvc: {loadChats: () => requests.shift()}, NotificationSrvc: {SORTED: []}};
    const a = page('notifications', data, deps);
    a.init();
    assert.equal(data.loadingChats, true);
    data.navigationRevision += 2;
    const b = page('notifications', data, deps);
    b.init();
    assert.equal(requests.length, 1);
    first.reject('old failure');
    await flush();
    assert.equal(data.loadingChats, true);
    assert.deepEqual(a.errors, []);
    second.reject('offline');
    await flush();
    assert.equal(data.chatsError, true);
    assert.equal(data.loadingChats, null);
    await b.loadChats();
    assert.equal(data.chatsError, false);
    assert.equal(data.loadingChats, false);
});

test('Inbox does not discard an in-flight page, retry cannot loop from virtual rendering', async () => {
    const data = {...initial(), activeTab3: 1};
    const first = pending(), items = [user(1)], cursor = {};
    let count = 0;
    const service = {SORTED: [], OLDEST: cursor, WORKING: first.promise, COUNT: 1, shouldLoadMore: () => true,
        loadMore: () => ++count === 1 ? first.promise : Promise.resolve(items)};
    const s = page('notifications', data, {NotificationSrvc: service});
    s.init();
    assert.equal(service.WORKING, first.promise);
    assert.equal(service.OLDEST, cursor);
    first.reject('offline');
    await flush();
    assert.equal(data.notifications.error, true);
    data.notifications.getItemAtIndex(0);
    assert.equal(count, 1);
    await s.showNotifications();
    assert.equal(data.notifications.getItemAtIndex(0), items[0]);
    assert.equal(data.notifications.error, false);
});

test('Private chat: failed history never shows empty success, retry keeps the unsent draft', async () => {
    const data = initial(), thread = {id: () => 55, user: () => user(5)};
    let calls = 0;
    const s = page('query', data, {$routeParams: {thread: '55'}, ChatSrvc: {
        forThreadId: () => thread, loadThreadMessages: () => ++calls === 1 ? Promise.reject('offline') : Promise.resolve()
    }});
    s.init();
    s.init();
    data.message = 'draft';
    await flush();
    assert.equal(calls, 1);
    assert.equal(data.queryLoading, false);
    assert.equal(data.queryError, true);
    s.init();
    await flush();
    assert.equal(data.queryLoading, false);
    assert.equal(data.queryError, false);
    assert.equal(data.message, 'draft');
});

test('Inbox: confirmed read updates only the original notification cache', async () => {
    for (const reset of [true, false]) {
        const data = {...initial(), activeTab3: 1}, reply = pending(), updated = [];
        const note = {id: () => 5, read: () => false};
        const service = {CACHE: {5: note}, SORTED: [note], markedRead: () => updated.push(5)};
        const s = page('notifications', data, {
            NotificationSrvc: service, WebsocketSrvc: {sendBinary: () => reply.promise}
        });
        s.updateTabHighlights = () => updated.push('stale tab');
        const result = s.markRead(note);
        assert.equal(note.loading, true);
        data.navigationRevision++;
        if (reset) service.CACHE = {5: {...note}};
        reply.resolve({});
        await result;
        assert.equal(note.loading, false);
        assert.deepEqual(updated, reset ? [] : [5]);
    }
});
