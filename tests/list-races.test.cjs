'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const flush = () => new Promise(resolve => setImmediate(resolve));
function pending() {
    let resolve, reject;
    const promise = new Promise((ok, fail) => {resolve=ok; reject=fail;});
    return {promise, resolve, reject};
}

function setup(files, globals={}) {
    const types={}, events={};
    const module = {
        controller(key, fn) {types[key]=fn; return this;},
        service(key, fn) {types[key]=fn; return this;},
        config() {return this;}, directive() {return this;}
    };
    const scope = {data:{authenticated:true, activeTab3:1}, $on(event, fn) {events[event]=fn;},
        catchUnknown(e) {throw e;}};
    const context=vm.createContext({
        console:{log() {}}, window:{}, LUPNotification:class {},
        angular:{module:()=>module, forEach() {}}, clearInterval() {}, ...globals
    });
    for (const file of files) {
        vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file+'.js'),'utf8'),context);
    }
    return {scope, events, types};
}

function eventInbox() {
    const noop = () => {}, calls = [];
    class Note {
        constructor() {this.JSON={};}
        id() {return this.JSON.note_id;}
        read() {return !!this.JSON.note_read;}
        created() {return this.id() * 1000;}
        resolveData() {this.TYPE=1;}
    }
    const {scope, types, events} = setup(['model/gws-message', 'model/gwf-pagination',
        'service/lup-notification-service', 'pages/notifications/lup-notification'], {
        GWF_USER:{id:()=>1}, LUPNotification:Note, setTimeout:noop, setInterval:noop, $:()=>({off:noop})
    });
    const socket = {sendBinary(packet) {
        const request = pending();
        calls.push({cmd:packet.CMD, payload:packet.BUFFER.slice(5), ...request});
        return request.promise;
    }};
    const service = new types.NotificationSrvc({$on:noop,updateNotificationCount:noop}, Promise, socket,
        {parseBinaryGDO(frame, type, note) {note.JSON.note_id=frame.read32();}}, {}, {});
    types.NotificationCtrl(scope,{},Promise,{instant:noop},{},{},{},{},{},{},service,{showHelp:noop},{},{});
    const frame = (...args) => {
        let index = 0;
        return {read32:()=>args[index++], hasMore:()=>index<args.length, moveIndex:n=>{index+=n/4;}};
    };
    return {scope, service, events, calls, frame};
}

test('An unread event after an empty page makes the list reload on its next opening', async () => {
    const {scope, service, calls, frame} = eventInbox();
    scope.init(); calls[0].resolve(frame(0)); await flush();
    const count = service.queryUnreadNotificationCount();
    calls[1].resolve(frame(1,0)); await count;
    const show = scope.selectNotificationTab(1);
    assert.deepEqual(calls.map(c=>c.cmd), [0x1141,0x1143,0x1141]);
    assert.deepEqual(Array.from(calls[2].payload), Array(8).fill(0));
    calls[2].resolve(frame(1,42)); await show;
    assert.equal(scope.data.notifications.getItemAtIndex(0).id(), 42);
    assert.equal(service.UNREAD, 1);
});

test('Reconnect refreshes the head once, stale pages cannot overwrite it and retry starts at zero', async () => {
    const {scope, service, calls, frame, events} = eventInbox();
    scope.init(); calls[0].resolve(frame(2,7)); await flush();
    scope.showNotifications();
    assert.equal(calls[1].payload.at(-1),7);
    const count = service.queryUnreadNotificationCount(true);
    events['lup-session-restored']();
    scope.selectNotificationTab(1);
    assert.deepEqual(calls.map(c=>c.cmd), [0x1141,0x1141,0x1143,0x1141]);
    calls[2].resolve(frame(1,0)); await count;
    calls[3].reject('offline'); await flush();
    assert.equal(scope.data.notifications.error, true);
    const retry=scope.showNotifications();
    assert.deepEqual(Array.from(calls[4].payload),Array(8).fill(0));
    calls[4].resolve(frame(3,10,9)); await retry;
    calls[1].resolve(frame(2,6)); await flush();
    assert.equal(scope.data.notifications.error, false);
    assert.deepEqual(Array.from(scope.data.notifications.items,n=>n.id()),[10,9]);
    assert.equal(service.OLDEST.id(),9);
    assert.equal(service.COUNT,3);
    const next=scope.showNotifications();
    assert.equal(calls[5].payload.at(-1),9);
    calls[5].resolve(frame(3,8)); await next;
    assert.deepEqual(Array.from(scope.data.notifications.items,n=>n.id()),[10,9,8]);
});

test('A live event stays visible when a late empty snapshot arrives after reconnect', async () => {
    const {scope, service, calls, frame, events} = eventInbox();
    scope.init(); calls[0].resolve(frame(0)); await flush();
    scope.data.activeTab3 = 0;
    const count = service.queryUnreadNotificationCount(true);
    events['lup-session-restored']();
    calls[1].resolve(frame(0,0)); await count;
    assert.equal(calls.length, 2);
    const show = scope.selectNotificationTab(1);
    const note = service.parseNotification(frame(99), true);
    service.resort();
    scope.onNotification(null, note);
    calls[2].resolve(frame(0)); await show;
    assert.equal(scope.data.notifications.getItemAtIndex(0), note);
    assert.equal(scope.data.notifications.getLength(), 1);
    assert.equal(service.UNREAD, 1);
    assert.equal(calls.length, 3);
});

test('A swipe can only target the unique notification selected at gesture start', async () => {
    for (const change of ['none','before','after','rebound','missing','duplicate','destroy','vertical','error','logout','cache','tab']) {
        const handlers={}, sent=[], style={};
        const attrs={'data-index':'0','data-notification-id':'30'};
        let complete;
        const row={
            off() {return this;},
            on(keys,fn) {for (const key of keys.split(' ')) handlers[key.split('.')[0]]=fn; return this;},
            attr(key) {return attrs[key];}, css(key,value) {style[key]=value; return this;},
            animate(props,ms,easing,fn) {Object.assign(style,props); complete=fn;}
        };
        const {scope,events,types}=setup(['pages/notifications/lup-notification'], {$:()=>row});
        const note=id=>({id:()=>id});
        const service={SORTED:[note(30),note(20)], deleteNotification(n) {
            sent.push(n.id());
            return change==='error' ? Promise.reject('offline') : Promise.resolve(n);
        }};
        types.NotificationCtrl(scope,{},Promise,{instant(){}},{websocketMaybeJSONError(){}},{},{},{},{},{},service,{},{},{});
        scope.data.notifications.items=service.SORTED;
        scope.initSwipeHandlers();
        const touch=(x,y)=>{
            const point={identifier:0,clientX:x,clientY:y};
            return {originalEvent:{touches:[point],changedTouches:[point]}};
        };
        handlers.touchstart.call(row,touch(0,0));
        if (change==='before') service.SORTED.unshift(note(40));
        if (change==='rebound') attrs['data-notification-id']='40';
        handlers.touchmove.call(row,touch(170,change==='vertical'?200:1));
        handlers.touchend.call(row,touch(175,1));
        if (change==='after') service.SORTED.unshift(note(40));
        if (change==='missing') service.SORTED.shift();
        if (change==='duplicate') service.SORTED.push(note(30));
        if (change==='destroy') events.$destroy();
        if (change==='logout') scope.data.authenticated=false;
        if (change==='tab') scope.data.activeTab3=0;
        if (change==='cache') {
            events['lup-clear-cache']();
            scope.data.notifications.items=service.SORTED=[note(30)];
        }
        if (complete) complete.call(row);
        await flush();
        assert.deepEqual(sent,['none','after','error'].includes(change)?[30]:[],change);
        if (complete) {assert.equal(style.left,0); assert.equal(Number(style.opacity),1);}
    }
});

test('A swipe belongs to one finger, even when the second touch lands outside the row', async () => {
    const handlers={}, sent=[], listeners=new Set();
    const row={
        ownerDocument:{
            addEventListener(type,fn) {if (type==='touchstart') listeners.add(fn);},
            removeEventListener(type,fn) {if (type==='touchstart') listeners.delete(fn);}
        },
        off() {return this;},
        on(keys,fn) {for (const key of keys.split(' ')) handlers[key.split('.')[0]]=fn; return this;},
        attr(key) {return key==='data-index'?'0':'30';},
        css() {return this;}, animate(props,ms,easing,done) {done();}
    };
    const {scope,types,events}=setup(['pages/notifications/lup-notification'], {$:()=>row});
    const service={SORTED:[{id:()=>30}],deleteNotification(n) {sent.push(n.id());return Promise.resolve(n);}};
    types.NotificationCtrl(scope,{},Promise,{instant(){}},{},{},{},{},{},{},service,{},{},{});
    scope.data.notifications.items=service.SORTED;
    scope.initSwipeHandlers();
    const at=(identifier,clientX)=>({identifier,clientX,clientY:22});
    const first=at(0,60), second=at(1,280);
    function touch(type,point,points=[point],outside=false) {
        const originalEvent={changedTouches:[point],touches:points};
        if (type==='touchstart') for (const fn of listeners) fn(originalEvent);
        if (!outside) handlers[type].call(row,{originalEvent});
    }
    for (const change of ['same row','outside','different finger','multiple move','cancel','mouse']) {
        touch('touchstart',first);
        if (change==='same row') {
            touch('touchstart',second,[first,second]);
            touch('touchmove',at(0,85),[at(0,85),second]);
        }
        if (change==='outside') touch('touchstart',second,[first,second],true);
        if (change==='different finger') touch('touchmove',second);
        if (change==='multiple move') touch('touchmove',at(0,260),[at(0,260),second]);
        if (change==='cancel') touch('touchcancel',first,[]);
        if (change==='mouse') handlers.mousemove.call(row,{originalEvent:{clientX:275,clientY:22}});
        touch('touchmove',at(0,230));
        touch('touchend',at(0,230),[]);
        await flush();
        assert.deepEqual(sent,[],change);
        assert.equal(listeners.size,0);
    }
    touch('touchstart',first);
    touch('touchmove',at(0,230));
    await flush();
    assert.deepEqual(sent,[30]);
    assert.equal(listeners.size,0);
    touch('touchstart',first);
    events.$destroy();
    assert.equal(listeners.size,0);
});

test('After removal, paging ignores old profile and page replies', async () => {
    for (const count of [11,12,20,21,22]) {
        const {scope,types}=setup(['model/gwf-pagination','pages/friends/lup-friends']);
        const late=pending(), stale=pending();
        const owner={id:()=>900,displayName:()=>'Test'};
        const people=Array.from({length:count},(_,i)=>({id:()=>i+1}));
        let waiting=true, delay=true;
        const users={withUser(id) {
            if (id===2 && waiting) {waiting=false; return late.promise;}
            return Promise.resolve(id===900?owner:people.find(u=>u.id()===id));
        }};
        const service={getFriendList(user,page) {
            const meta=[page,Math.ceil(people.length/10),people.length,10];
            const ids=people.slice((page-1)*10,page*10).map(p=>p.id());
            const msg={hasMore:()=>ids.length>0,read16:()=>meta.shift(),read32:()=>meta.length?meta.shift():ids.shift()};
            if (page===2 && delay) {delay=false; return stale.promise.then(()=>msg);}
            return Promise.resolve(msg);
        },removeFriend() {people.shift(); return Promise.resolve({});}};
        types.FriendsCtrl(scope,{id:900},{instant(){}},{showHelp(){}},users,{},service,{},{},{});
        scope.init(); await flush();
        scope.loadFriends(); await flush();
        scope.deleteFriend(scope.data.friends[0]); await flush();
        stale.resolve(); late.resolve(people[0]); await flush();
        for (let i=0; i<3 && scope.data.pagemenu.page<scope.data.pagemenu.nPages; ++i) {
            scope.loadFriends(); await flush();
        }
        assert.equal(scope.data.pagemenu.nItems,people.length);
        assert.deepEqual(Array.from(scope.data.friends,u=>u.id()).sort((a,b)=>a-b),people.map(u=>u.id()));
    }
});

test('Concurrent removal dialogs settle and send once per user', async () => {
    const {types}=setup(['service/lup-friend-service'], {
        GWS_Message:class {cmd(){return this;} sync(){return this;} write32(){return this;}}
    });
    const ack=pending(), results=[];
    let sent=0;
    const service=new types.FriendSrvc({defer:pending},{sendBinary(){sent++;return ack.promise;}},{},
        {confirm:()=>Promise.resolve()},{});
    const user={id:()=>7,JSON:{relationship:'friend'}};
    for (let i=0;i<2;++i) service.removeFriend(user).then(x=>results.push(x));
    await flush(); ack.resolve('ok'); await flush();
    assert.equal(sent,1);
    assert.deepEqual(results.sort(),[null,'ok']);
});

test('Repeating a search term does not revive its older results', async () => {
    const {scope,types,events}=setup(['pages/friends/lup-search-friends']);
    const requests=[];
    types.SearchFriendsCtrl(scope,{searchUsers(){const r=pending(); requests.push(r); return r.promise;}},{});
    for (const text of ['North','West','North']) scope.searchFriends(scope.data.friendsearch=text);
    requests[2].resolve([3]); await flush();
    requests[0].resolve([1]); await flush();
    assert.deepEqual(scope.data.friendsearchusers,[3]);
    events.$destroy();
    requests[1].resolve([2]); await flush();
    assert.deepEqual(scope.data.friendsearchusers,[3]);
});

test('A later dialog cannot send another removal after the first receipt', async () => {
    const {types}=setup(['service/lup-friend-service'], {
        GWS_Message:class {cmd(){return this;} sync(){return this;} write32(){return this;}}
    });
    let sent=0;
    const dialogs=[];
    const service=new types.FriendSrvc({defer:pending},{sendBinary(){sent++;return Promise.resolve('ok');}},{},
        {confirm(){const p=pending(); dialogs.push(p); return p.promise;}},{});
    const user={id:()=>7, JSON:{relationship:'friend'}, isFriend(){return this.JSON.relationship!==null;}};
    const first=service.removeFriend(user), second=service.removeFriend(user);
    dialogs[0].resolve();
    assert.equal(await first,'ok');
    await flush();
    dialogs[1].resolve();
    assert.equal(await second,null);
    assert.equal(sent,1);
});
