'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function deferred() {
    let resolve, reject;
    const promise = new Promise((ok, err) => {resolve = ok; reject = err;});
    return {resolve, reject, promise};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const user = id => ({user_id: id, user_type: id ? 'member' : 'ghost', permissions: id === 5 ? {staff: true} : {}});
const settings = (id, value) => ({data: {data: {user: user(id), Profile: {status: {options: {var: value}}}}}});
function fixture() {
    const ctors = {}, reads = [], routes = [], menu = [], logout = deferred();
    const noop = () => {}, ready = () => Promise.resolve();
    const register = (name, fn) => {ctors[name] = fn;};
    const module = {config() {return this;}, controller: register, service: register};
    const context = {
        console: {log: noop, warn: noop}, document: {cookie: '', querySelector: () => null},
        location: {hash: '#!/login'}, angular: {module: () => module, noop},
        LUP_CONFIG: {}, LUPRoom: {}, LUPRoomVisit: {}, LUPNotification: {}, LUPComment: {},
        LUP_QueryThread: {}, LUP_QueryMessage: {}, GWFPagination: {}
    };
    context.window = context;
    vm.createContext(context);
    for (const name of ['model/gwf-user', 'service/lup-settings-service', 'controller/lup-ctrl', 'pages/login/lup-login']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name+'.js'), 'utf8'), context);
    }
    context.GWF_USER = new context.GWF_User(user(0));
    const scope = {$on: noop, $watch: noop, $broadcast: noop};
    const deps = {
        $scope: scope, $rootScope: {$on: noop, $broadcast(name) {menu.push(name);}},
        $q: {when: Promise.resolve.bind(Promise), all: Promise.all.bind(Promise)},
        $translate: {use: ready, instant: k => k},
        $location: {path(href) {if (href) routes.push(href); return this;}, replace: noop, search: noop},
        AuthSrvc: {isChanging: () => false}, ChatSrvc: {reset: noop}, LoadingSrvc: {stopTasks: noop, stopTask: noop},
        ConfigSrvc: {withConfig: ready, ipp: () => 10}, WebsocketSrvc: {connect: ready},
        CategorySrvc: {withCategories: ready}, EnumSrvc: {withEnums: ready},
        TypeSrvc: {withTypes: ready}, TimezoneSrvc: {withTimezoneFor: ready},
        UserSrvc: {CACHE: {}, loggedIn: noop, withUser: async () => context.GWF_USER,
            logout() {return logout.promise.then(() => context.GWF_USER.update(user(0), true));}},
        RequestSrvc: {sendGWF(mod,method,data,verb,timeout) {
            if (mod === 'Websocket') return new Promise(noop); // hold bootstrap
            assert.equal(mod, 'Account');
            assert.equal(method, 'AjaxSettings');
            assert.equal(verb, 'GET');
            assert.ok(timeout > 0 && timeout <= 12000);
            const d = deferred(); reads.push(d); return d.promise;
        }}
    };
    function start(name) {
        const c = ctors[name];
        return new c(...c.toString().match(/function\(([^)]*)\)/)[1].split(',').map(p => deps[p.trim()] || {}));
    }
    const service = deps.SettingsSrvc = start('SettingsSrvc');
    start('LUPCtrl');
    scope.setCookie = noop;
    function enter(id) {
        context.GWF_USER.update(user(id),true);
        return scope.onAuthenticated();
    }
    return {context, scope, deps, enter, service, reads, routes, menu, logout, start};
}

for (const oldFails of [false,true]) {
    test('same-session concurrency uses latest GET even after an old '+(oldFails ? 'error' : 'success'), async () => {
        const x = fixture();
        const login = x.enter(5), fast = x.service.withConfig();
        if (oldFails) x.reads[0].reject('offline');
        else x.reads[0].resolve(settings(5,'old'));
        await tick();
        assert.equal(x.service.CACHE,null);
        assert.equal(x.scope.data.configFailed,false);
        assert.equal(x.scope.data.authRedirectPending,true);
        x.reads[1].resolve(settings(5,'new'));
        await Promise.all([login,fast]);
        assert.equal(x.service.CACHE.Profile.status.options.var,'new');
        assert.deepEqual(x.routes,['/locations']);
    });
}
test('A → B → A, same object and same numeric ID, never revives older success or failure',async () => {
    const x = fixture();
    const first = x.enter(5), second = x.enter(6), third = x.enter(5);
    x.reads[2].resolve(settings(5,'now'));
    await third;
    x.reads[0].resolve(settings(5,'old'));
    x.reads[1].reject('offline');
    await Promise.all([first,second]);
    assert.deepEqual(x.routes,['/locations']);
    assert.equal(x.service.CACHE.Profile.status.options.var,'now');
    assert.equal(x.scope.data.configFailed,false);
    assert.equal(x.scope.data.authRedirectPending,false);
    assert.equal(x.menu.filter(n => n === 'lup-menu-refresh').length,1);
});
test('settings timeout after login keeps a neutral retry, no role or field carried forward', async () => {
    const x = fixture();
    const first = x.enter(5);
    x.reads[0].resolve(settings(5,'old')); await first;
    const old = x.service.withConfig();
    Object.assign(x.scope.data,{groups:[{}],profileVisibility:{},roomReviewDrafts:{},commentText:'draft'});
    const next = x.enter(6);
    x.reads[2].reject('timeout'); await next;
    x.reads[1].resolve(settings(5,'late'));
    await assert.rejects(old,/SESSION_UNCONFIRMED/);
    const d = x.scope.data;
    assert.equal(x.service.CACHE,null);
    assert.equal(d.groups.length,0);
    assert.equal(d.profileVisibility,null);
    assert.equal(d.roomReviewDrafts,null);
    assert.equal(d.commentText,'');
    assert.equal(d.ownUser.hasPermission('staff'),false);
    assert.ok(d.configFailed && d.authenticated && d.authRedirectPending);
    assert.deepEqual(x.routes,['/locations']);
    const retry = x.scope.retrySettings();
    x.scope.retrySettings();
    assert.equal(x.reads.length,4);
    x.reads[3].resolve(settings(6,'fresh'));
    await retry;
    assert.equal(x.service.CACHE.Profile.status.options.var,'fresh');
    assert.equal(x.scope.retrySettings,null);
    assert.equal(d.authRedirectPending,false);
    assert.deepEqual(x.routes,['/locations','/locations']);
});
test('logout before GET completion and login with the same ID cannot inherit settings',async () => {
    const x = fixture();
    const login = x.enter(5), exit = x.scope.logout();
    x.logout.resolve(); await exit;
    assert.equal(x.scope.data.authRedirectPending,false);
    assert.equal(x.scope.data.authenticated,false);
    const newer = x.enter(5);
    x.reads[0].resolve(settings(5,'late')); await login;
    assert.equal(x.service.CACHE,null);
    assert.equal(x.scope.data.authRedirectPending,true);
    assert.deepEqual(x.routes,['/login']);
    x.reads[1].resolve(settings(5,'fresh')); await newer;
    assert.equal(x.service.CACHE.Profile.status.options.var,'fresh');
});
test('a late GET during the logout POST cannot enter or restore the session',async () => {
    const x = fixture();
    const login = x.enter(5), exit = x.scope.logout();
    x.reads[0].resolve(settings(5,'late')); await login;
    assert.equal(x.service.CACHE,null);
    assert.deepEqual(x.routes,[]);
    x.logout.resolve(); await exit;
    assert.equal(x.scope.retrySettings,null);
});
test('foreign or malformed settings fail closed, retry preserves the requested target',async () => {
    const x = fixture();
    x.scope.data.initialUrl='/profile/5';
    const login = x.enter(5);
    x.reads[0].resolve(settings(6,'wrong')); await login;
    const retry = x.scope.retrySettings();
    x.reads[1].resolve({data:{}}); await retry;
    assert.equal(x.service.CACHE,null);
    assert.ok(x.scope.data.configFailed);
    assert.deepEqual(x.routes,[]);
    const more = x.scope.retrySettings();
    x.reads[2].resolve(settings(5,'new')); await more;
    assert.deepEqual(x.routes,['/profile/5']);
});
test('failed settings on an existing authenticated bootstrap retry only settings', async () => {
    const x = fixture();
    let inits = 0;
    x.scope.initedConnection = () => ++inits;
    const boot = x.scope.gotCookie({data:{data:{user:user(5)}}});
    x.reads[0].reject('offline'); await boot;
    assert.equal(x.scope.data.configFailed,true);
    assert.equal(inits,0);
    const retry=x.scope.retrySettings();
    x.reads[1].resolve(settings(5,'fresh')); await retry;
    assert.equal(inits,1);
    assert.equal(x.scope.data.authRedirectPending,false);
});
test('late login failure after leaving a form never writes to the next view',async () => {
    const x = fixture(), form = deferred(), errors=[];
    x.deps.AuthSrvc = {isChanging:()=>false, tosLine:()=>'', login:()=>form.promise};
    x.deps.ErrorSrvc = {populateScope(){errors.push('stale');}};
    x.start('LoginCtrl');
    x.scope.data.navigationRevision=1;
    const pending = x.scope.login();
    x.scope.data.navigationRevision=3;
    x.scope.data.error='new view';
    form.reject('ERR_LOGIN_REJECTED'); await pending;
    assert.deepEqual(errors,[]);
    assert.equal(x.scope.data.error,'new view');
});

test('verified reconnect preserves the current profile, identity reference and unsent text', async () => {
    const x = fixture();
    const login = x.enter(5);
    x.reads[0].resolve(settings(5,'ready')); await login;
    const d = x.scope.data, view = new x.context.GWF_User(user(6));
    const owner = x.context.GWF_USER, generation = d.sessionRevision;
    const events = [];
    d.user = view;
    d.message = 'draft';
    x.scope.$broadcast = name => events.push(name);
    x.scope.doAuthCheck = () => {};
    x.service.useLanguage = async () => {};
    const get = x.deps.RequestSrvc.sendGWF;
    x.deps.RequestSrvc.sendGWF = (...args) => args[0] === 'Websocket'
        ? Promise.resolve({data:{data:{user:user(5)}}}) : get(...args);
    x.deps.AuthSrvc.compareSession = () => 'same';
    const connecting = x.scope.initConnection();
    await tick();
    x.reads[1].resolve(settings(5,'refreshed')); await connecting;
    assert.equal(x.context.GWF_USER, owner);
    assert.equal(d.user, view);
    assert.equal(d.sessionRevision, generation);
    assert.equal(d.message, 'draft');
    assert.equal(x.service.CACHE.Profile.status.options.var,'refreshed');
    assert.deepEqual(events,['lup-session-restored']);
});

test('changed session stops before binding the old view to another account', async () => {
    const x = fixture(), login=x.enter(5);
    x.reads[0].resolve(settings(5,'ready')); await login;
    const generation=x.scope.data.sessionRevision;
    const events=[];
    x.context.document.documentElement={classList:{add:name=>events.push(name)}};
    x.context.history={replaceState:(state,title,path)=>events.push(path)};
    x.context.location.reload=()=>events.push('reload');
    x.deps.WebsocketSrvc.expectPageUnload=()=>events.push('unload');
    x.deps.AuthSrvc.compareSession=()=> 'changed';
    x.deps.RequestSrvc.sendGWF=async () => ({data:{data:{user:user(6)}}});
    await x.scope.initConnection();
    assert.deepEqual(events,['unload','lup-leaving-session','#!/login','reload']);
    assert.equal(x.context.GWF_USER.id(),5);
    assert.notEqual(x.scope.data.sessionRevision,generation);
});

test('profile deep links keep the viewer separate until the requested identity is available', async () => {
    for (const route of ['/profile/5', '/profile/6', '/locations']) {
        const x = fixture();
        x.deps.$location.path = () => route;
        const pending = x.scope.gotCookie({data:{data:{user:user(5)}}});
        assert.equal(x.scope.data.ownUser.id(), 5);
        assert.equal(x.scope.data.authenticated, true);
        assert.equal(x.scope.data.user, route === '/locations' ? x.context.GWF_USER : null);
        const initial = [];
        x.scope.doAuthCheck = fresh => initial.push(fresh);
        x.service.useLanguage = async () => {};
        x.reads[0].resolve(settings(5,'ready'));
        await pending;
        assert.deepEqual(initial, [route === '/profile/5' ? x.context.GWF_USER : undefined]);
    }
});
