'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const noop = () => {};
const q = {
    defer() {
        let resolve, reject;
        const promise = new Promise((ok, no) => {resolve = ok; reject = no;});
        return {resolve, reject, promise};
    },
    reject: value => Promise.reject(value), resolve: value => Promise.resolve(value)
};

function fixture() {
    const ctors = {}, events = {}, requests = [], timers = new Set(), emitted = [];
    const root = {
        $on(name, fn) { (events[name] ||= []).push(fn); },
        $broadcast(name) { emitted.push(name); (events[name] || []).forEach(fn => fn({})); },
        $evalAsync(fn) {fn();}, updateNotificationCount: noop
    };
    function register(name, fn) { ctors[name] = fn; return module; }
    const module = {service: register, factory: register, config: noop};
    function Message(response) {
        if (response) return response;
        this.cmd = this.sync = this.write32 = () => this;
    }
    function timer(fn, ms) { const t = {fn, ms}; timers.add(t); return t; }
    timer.cancel = t => timers.delete(t);
    const context = {
        GWF_USER: {id: () => 1},
        angular: {module: () => module, noop}, window: {addEventListener: noop}, console: {log: noop, warn: noop},
        LUP_CONFIG: {}, sprintf: noop, GWS_Message: Message, GWFPagination: function(){this.reset = noop;},
        t: key => key, GWF_User: {ghost: id => ({id,loaded: () => false})}
    };
    for (const service of ['loading', 'notification', 'chat', 'request-interceptor', 'websocket', 'user']) {
        const name = service === 'request-interceptor' ? service : service+'-service';
        vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/service/lup-'+name+'.js'), 'utf8'), context);
    }
    const socket = {sendBinary() { const d = q.defer(); requests.push(d); return d.promise; }};
    const chat = new ctors.ChatSrvc(root, q, {}, socket);
    const notices = new ctors.NotificationSrvc(root, q, socket, {}, {}, chat);
    const loading = new ctors.LoadingSrvc(q, root, timer);
    return {ctors, socket, requests, root, chat, notices, loading, timers, timer, emitted};
}

test('HTTP and room task releases are idempotent and only affect their view', () => {
    const {loading: s} = fixture();
    s.addTask('gps'); const old = s.addTask('http'), oldPage = s.addTask('ws_rooms_page');
    s.leaveView();
    const current = s.addTask('http'), second = s.addTask('http'), page = s.addTask('ws_rooms_page');
    old(); oldPage(); current(); current();
    assert.equal(s.countTasks(), 3); assert.ok(s.hasTask('gps'));
    second(); s.stopTask('gps');
    assert.ok(s.hasTask('ws_rooms_page')); assert.equal(s.isLoading(), false);
    page(); assert.equal(s.countTasks(), 0);
});

test('obsolete HTTP errors reject for callers but cannot display a dialog over another view', async () => {
    const {ctors, loading} = fixture(), alerts = [];
    const h = ctors.RequestInterceptor(q, {get: () => ({showServerError: m => alerts.push(m)})}, loading);
    const stale = h.request({url: '/api'});
    loading.leaveView();
    for (const config of [stale, h.request({url: 'js/pages/account/lup-account.html?v=1'}), h.request({url:'/api'})]) {
        const error = {config,status:503};
        await assert.rejects(h.responseError(error), e => e === error);
    }
    assert.equal(alerts.length, 1);
});

const numbers = (...values) => ({read32: () => values.shift(), hasMore: () => false});
for (const late of [false, true]) for (const failure of [false, true]) {
    test('notifications survive old page + unread response, late='+late+' failure='+failure, async () => {
        const {notices:s, chat, root, requests:r} = fixture();
        const old = Promise.allSettled([s.loadMore(),s.queryUnreadNotificationCount()]);
        root.$broadcast('lup-clear-cache');
        const page = s.loadMore(), count = s.queryUnreadNotificationCount();
        assert.equal(s.loadMore(), page);
        const finishNew = async () => {
            r[2].resolve(numbers(7)); r[3].resolve(numbers(3,5)); await Promise.all([page,count]);
        };
        if (late) await finishNew();
        const current = s.SORTED, cache = s.CACHE;
        if (failure) {r[0].reject('obsolete');r[1].reject('obsolete');}
        else {r[0].resolve(numbers(99));r[1].resolve(numbers(27,31));}
        await old;
        assert.equal(s.SORTED, current); assert.equal(s.CACHE, cache);
        if (!late) {
            assert.equal(s.WORKING, page); assert.equal(s.COUNT,1);
            assert.equal(s.UNREAD,0); assert.equal(chat.UNREAD, null);
            await finishNew();
        }
        assert.equal(s.WORKING,false); assert.equal(s.COUNT,7);
        assert.equal(s.UNREAD,3); assert.equal(chat.UNREAD,5);
    });
}
test('most recent unread counter wins even in the same login', async () => {
    const {notices:s, chat, requests:r} = fixture();
    const a=s.queryUnreadNotificationCount(), b=s.queryUnreadNotificationCount();
    r[1].resolve(numbers(3,5)); await b; r[0].resolve(numbers(91,92)); await a;
    assert.equal(s.UNREAD,3); assert.equal(chat.UNREAD,5);
});

test('chat detaches a failed parser and allows an explicit read retry', async () => {
    const {chat,requests} = fixture(), thread={id:()=>7};
    chat.QUERIES.push(thread);
    const request = chat.loadThreadMessages(thread);
    requests[0].resolve({hasMore(){ throw new Error('incomplete'); }});
    await assert.rejects(request, /incomplete/);
    assert.equal(thread.loading,null);
    const next = chat.loadThreadMessages(thread);
    requests[1].resolve(numbers());
    assert.equal(await next,thread);
    assert.equal(thread.loading,null);
});

test('concurrent profile lookups share a request, forced refresh settles older readers with fresh result', async () => {
    const {ctors, socket, root, requests} = fixture();
    const users = new ctors.UserSrvc(q,root,socket);
    const parsed=[];
    users.gotUser = (d, value) => {parsed.push(value);d.resolve(value);};
    const a=users.withUser(7), b=users.withUser(7), c=users.withUser(7,true);
    assert.equal(requests.length,2);
    requests[1].resolve('new');
    assert.deepEqual(await Promise.all([a,b,c]),['new','new','new']);
    requests[0].resolve('old'); await Promise.resolve();
    assert.deepEqual(parsed,['new']);
    const old = users.withUser(7,true);
    users.CACHE={};
    const renewed=users.withUser(7,true);
    requests[2].resolve('old login'); requests[3].resolve('fresh login');
    await assert.rejects(old);
    assert.equal(await renewed,'fresh login');
    assert.deepEqual(parsed,['new','fresh login']);
});

test('socket read timeout and delayed replies do not become push events, writes never replay', async () => {
    const {ctors, root, timer, timers, emitted} = fixture();
    const ws=new ctors.WebsocketSrvc(q,root,{}, {},timer);
    let sends=0;
    ws.CONNECTED=true; ws.SOCKET={send(){sends++;}};
    const packet=(CMD,SYNC)=>({CMD,SYNC,binaryBuffer:noop});
    const reply=mid=>ws.onBinaryMessage({data:{readCmd:()=>0x1141,isSync:()=>mid>0,readMid:()=>mid}});
    const old=ws.sendBinary(packet(0x1141,1));
    const [watch]=timers; assert.equal(watch.ms,20000); watch.fn();
    await assert.rejects(old); reply(1);
    const current=ws.sendBinary(packet(0x1141,2));
    reply(2); reply(2); await current;
    assert.equal(timers.size,0);
    const send=ws.sendBinary(packet(0x1108,3));
    assert.equal(timers.size,0); reply(3); await send;
    assert.equal(emitted.length,0);
    reply(0); assert.deepEqual(emitted,['gws-ws-message']);
    assert.equal(sends,3); assert.deepEqual(Object.keys(ws.SYNC_MSGS),[]);
    ws.SOCKET.send=()=>{throw new Error('offline');};
    await assert.rejects(ws.sendBinary(packet(0x1141,4)), /offline/);
    assert.equal(timers.size,0); assert.deepEqual(Object.keys(ws.SYNC_MSGS),[]);
});
