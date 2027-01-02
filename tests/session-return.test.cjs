'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tick = () => new Promise(resolve => setImmediate(resolve));
const token = c => '2-' + c.repeat(32);
const member = {user_id:'5', user_type:'member', user_name:'A', permissions:{staff:1}, lup_vip:1};
const ghost = {user_type:'ghost', user_id:0};
const response = (user, key) => ({data:{data:{user,secret:token(key)}}});
function deferred() {
    let resolve, reject;
    const promise = new Promise((ok,err) => {resolve=ok;reject=err;});
    return {resolve,reject,promise};
}
function session() {
    const ctors = {}, events = {}, calls = [], routes = [], classes = new Set();
    const angularModule = {service(n,ctor){ctors[n]=ctor;},controller(n,ctor){ctors[n]=ctor;}};
    const on = (name,fn) => {events[name]=fn;};
    const off = name => {delete events[name];};
    const config = {ws_secret:token('a'),server:'https://example.test/'};
    const guard = {open:false, showModal(){this.open=true;},close(){this.open=false;},
        addEventListener:on,removeEventListener:off};
    classes.remove = k=>classes.delete(k);
    const context = {
        document:{getElementById:key=>key==='lup-session-guard'?guard:null,cookie:'',addEventListener:on,removeEventListener:off,documentElement:{classList:classes}},
        location:{hash:'#!/login',reload(){routes.push('reload');}},
        history:{replaceState(a,b,url){routes.push(url);}},
        addEventListener:on,removeEventListener:off,
        console:{log(){},warn(){}}, angular:{module:()=>angularModule,noop(){}},
        LUP_CONFIG:config, LUPRoom:{}, LUPRoomVisit:{}, LUPNotification:{}, LUPComment:{},
        LUP_QueryThread:{}, LUP_QueryMessage:{}
    };
    context.window = context;
    vm.createContext(context);
    for(const file of ['model/gwf-user','service/lup-user-service','service/lup-auth-service','controller/lup-ctrl']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname,'../js',file+'.js'),'utf8'),context);
    }
    const user = context.GWF_USER = new context.GWF_User({...member});
    const scope = {$on:on,$watch(){},$broadcast(){}};
    const deps = {
        $scope:scope,$rootScope:{$on:on,$broadcast(){}},$q:{reject:e=>Promise.reject(e),when:x=>Promise.resolve(x)},
        $mdSidenav:()=>({close(){}}),$translate:{use:async()=>{},instant:k=>k},
        $location:{path(v){if (v) routes.push(v);return this;},replace(){routes.push('replace');}},
        WebsocketSrvc:{isPageUnloading:()=>false,expectPageUnload(){context.expectingUnload=true;},disconnect(){},withConnection:async()=>{}},
        ChatSrvc:{reset(){}},SettingsSrvc:{withConfig:async()=>{}},
        RequestSrvc:{sendGWF(mod,method,data,verb,timeout){
            const d=deferred();calls.push({mod,method,verb,timeout,...d});return d.promise;
        }}
    };
    function instantiate(name) {
        const ctor = ctors[name];
        return new ctor(...ctor.toString().match(/function\(([^)]*)\)/)[1].split(',').map(p=>deps[p.trim()]||{}));
    }
    const auth = deps.AuthSrvc = instantiate('AuthSrvc');
    const users = deps.UserSrvc = instantiate('UserSrvc');
    instantiate('LUPCtrl');
    calls.shift(); // Pending initial bootstrap; the fixture starts already authenticated.
    Object.assign(scope.data,{user,ownUser:user,inited:true,authenticated:true});
    return {context,scope,events,calls,routes,classes,config,auth,users,user,guard};
}
test('partial frames retain fields, switched identities discard the old guest name, role and credits',()=>{
    const {user}=session();
    user.update({user_credits:5,user_guest_name:'old'});
    assert.equal(user.hasPermission('staff'),true);
    user.update({user_id:6,user_type:'member'});
    assert.equal(user.credits(),0);
    assert.ok(!user.hasPermission('staff'));
    assert.equal(user.hasGuestName(),false);
    user.update(ghost);
    assert.equal(user.authenticated(true),false);
});
test('one logout POST, old menu and late post-login redirect cannot survive confirmation',async()=>{
    const {scope,calls,routes,users,user}=session();
    const old = deferred();
    users.withUser = () => old.promise;
    const prior = scope.onAuthenticated();
    Object.assign(scope.data,{navstack:['/profile/5'],password:'synthetic',pmCount:9,friendsCount:8});
    const first = scope.logout();
    scope.logout();
    assert.equal(calls.length,1);
    assert.equal(calls[0].method,'Logout');
    assert.equal(calls[0].verb,'POST');
    calls[0].resolve({data:[{message:'ok'}]});
    await tick();
    calls[1].resolve(response(ghost,'b'));
    await first;
    old.resolve({JSON:member});
    await prior;
    assert.equal(user.authenticated(true),false);
    assert.ok(!user.hasPermission('staff'));
    assert.equal(scope.data.authenticated,false);
    assert.equal(scope.data.ownUser,user);
    assert.equal(scope.data.logoutPending,false);
    assert.equal(scope.data.pmCount + scope.data.friendsCount,0);
    assert.equal(scope.data.navstack.length,0);
    assert.equal(scope.data.password,'');
    assert.deepEqual(routes,['/login','replace']);
    assert.equal(scope.data.authRedirectPending,false);
});
test('unverified logout stays unconfirmed, unlocks retry, and never repeats the POST',async()=>{
    const {scope,calls,routes}=session();
    scope.catchUnknown=()=>{};
    const pending=scope.logout();
    calls[0].resolve({data:[{message:'ok'}]});
    await tick();
    calls[1].reject('offline');
    await pending;
    assert.equal(scope.data.logoutPending,false);
    assert.equal(scope.data.authenticated,true);
    assert.equal(scope.data.sessionCheckFailed,true);
    assert.deepEqual(routes,[]);
    const check=scope.checkReturningSession();
    calls[2].resolve(response(ghost,'c'));
    await check;
    assert.deepEqual(routes,['#!/login','reload']);
    assert.equal(calls.filter(x=>x.verb==='POST').length,1);
});
test('return from backend compares session AND user, stale responses cannot reload a new session',async()=>{
    const {calls,events,scope,config,routes}=session();
    events.visibilitychange();
    assert.equal(calls[0].verb,'GET');
    assert.equal(calls[0].timeout,8000);
    config.ws_secret=token('b');
    calls[0].resolve(response(ghost,'c'));
    await tick();
    assert.deepEqual(routes,[]);
    const same=scope.checkReturningSession();
    calls[1].resolve(response(member,'b'));
    await same;
    assert.deepEqual(routes,[]);
    const next=scope.checkReturningSession();
    calls[2].resolve(response({...member,user_id:'8'},'b'));
    await next;
    assert.deepEqual(routes,['#!/login','reload']);
});
test('missing evidence, overlapping returns, offline and recovery have explicit outcomes',async()=>{
    const {scope,events,calls,routes}=session();
    for(let i=0;i<5;i++) events.visibilitychange();
    assert.equal(calls.length,1);
    calls[0].resolve({data:{}});
    await tick();
    assert.equal(scope.data.sessionCheckFailed,true);
    assert.equal(calls.length,2);
    calls[1].reject('offline');
    await tick();
    assert.equal(scope.data.sessionCheckFailed,true);
    const fresh=scope.checkReturningSession();
    calls[2].resolve(response(member,'a'));
    await fresh;
    assert.equal(scope.data.sessionCheckFailed,false);
    assert.deepEqual(routes,[]);
    events.$destroy();
    assert.equal(events.visibilitychange,undefined);
});
test('a bfcache return masks old content and only requests one new page',()=>{
    const {calls,events,routes,classes}=session();
    events.pageshow({persisted:false});
    assert.deepEqual(routes,[]);
    events.pagehide({persisted:true});
    assert.ok(classes.has('lup-leaving-session'));
    events.pageshow({persisted:true});
    events.pageshow({persisted:true});
    assert.deepEqual(routes,['reload']);
    assert.equal(calls.length,0);
});
test('a concurrent registration or login cannot reuse a stale confirmation',async()=>{
    const {auth,config,calls}=session();
    const login=auth.login('test','synthetic');
    await assert.rejects(auth.register({}));
    calls[0].resolve({data:[{message:'ok'}]});
    await tick();
    config.ws_secret=token('d');
    calls[1].resolve(response(member,'b'));
    await assert.rejects(login);
    assert.equal(calls.length,2);
    assert.equal(config.ws_secret,token('d'));
    assert.equal(auth.isChanging(),false);
});

test('startup guard cannot overtake the actual public route',()=>{
    for (const path of ['/login','/signup','/recovery','/guest-login']) {
        for (const fast of [true,false]) {
            const {context,scope,events,user}=session();
            const scheduled=[];
            let redirects=0;
            context.setTimeout=fn=>scheduled.push(fn);
            user.update(ghost,true);
            scope.gotoLogin=()=>redirects++;
            scope.data.authCheck=true;
            scope.data.inited=fast;
            if (fast) scope.doAuthCheck();
            events.$routeChangeStart({},{$$route:{originalPath:path,params:{authCheck:false}}});
            scope.data.inited=true;
            if (!fast) scope.doAuthCheck();
            scheduled.forEach(fn=>fn());
            assert.equal(redirects,0,path);
        }
    }
});

test('one current guard still redirects a signed-out visitor on a protected route',()=>{
    const {context,scope,events,user}=session(),scheduled=[];
    context.setTimeout=fn=>scheduled.push(fn);
    user.update(ghost,true);
    let redirects=0;
    scope.gotoLogin=()=>redirects++;
    scope.doAuthCheck();
    events.$routeChangeStart({},{$$route:{originalPath:'/account',params:{authCheck:true}}});
    scheduled.forEach(fn=>fn());
    assert.equal(redirects,1);
});

test('a guest name alone never signs in a ghost or disabled user',()=>{
    const {user}=session();
    for (const type of ['ghost','disabled','guest']) {
        user.update({...ghost,user_type:type,user_guest_name:'Example'},true);
        assert.equal(user.authenticated(true),type==='guest');
        assert.equal(user.authenticated(false),false);
    }
});

test('switching identity removes account, profile, gallery and shared form values',()=>{
    const {scope}=session();
    const previous={user_email:'test@example.invalid'};
    Object.assign(scope.data,{account:previous,profile:previous,profileGroups:[previous],
        profileStatus:'before',galleryImages:[previous],gallery:previous,identifier:'before',
        email:'before',password:'before',password_retype:'before',passwordVisible:true});
    scope.clearCache();
    for(const k of ['account','profile','gallery']) assert.equal(scope.data[k],null);
    for(const k of ['profileGroups','galleryImages']) assert.equal(scope.data[k].length,0);
    for(const k of ['identifier','email','password','password_retype','profileStatus']) assert.equal(scope.data[k],'');
    assert.equal(scope.data.passwordVisible,false);
});

test('after a dropped connection only the same session may reuse an existing page',async()=>{
    for (const [next, reset] of [
        [response(member,'a'),false],
        [response({...member,user_id:'6'},'a'),true],
        [response(member,'d'),true],
        [response(ghost,'c'),true],
        [{data:{}},true]
    ]) {
        const {context,scope,routes,calls,classes}=session();
        context.location.hash='#!/query/thread/22';
        let accepted=0;
        scope.gotCookie=()=>accepted++;
        const pending=scope.initConnection();
        calls[0].resolve(next);
        await pending;
        assert.equal(accepted,reset?0:1);
        assert.equal(classes.has('lup-leaving-session'),reset);
        assert.deepEqual(routes,reset?['#!/login','reload']:[]);
        assert.equal(calls.length,1);
    }
});

test('a late profile refresh cannot revive a previous bootstrap',async()=>{
    const {scope,users}=session();
    const refreshing=deferred();
    let completed = 0;
    scope.catchUnknown=()=>completed++;
    users.withUser=()=>refreshing.promise;
    const old = scope.initedConnection();
    scope.initConnection();
    refreshing.resolve();
    await old;
    await tick();
    assert.equal(completed,0);
    assert.equal(scope.data.inited,false);
});

test('hide the old account across a tab change, offline, Escape and a successful recheck',async()=>{
    const {scope,context,events,calls,guard}=session();
    context.document.hidden=true;
    events.visibilitychange();
    assert.equal(guard.open,true);
    assert.equal(calls.length,0);
    context.document.hidden=false;
    events.visibilitychange();
    assert.equal(guard.open,true);
    let canceled=false;
    events.cancel({preventDefault(){canceled=true;}});
    assert.equal(canceled,true);
    calls[0].reject('offline');
    await tick();
    assert.equal(guard.open,true);
    const retry=scope.checkReturningSession();
    assert.equal(guard.open,true);
    calls[1].resolve(response(member,'a'));
    await retry;
    assert.equal(guard.open,false);
});
test('a late successful check cannot unmask a hidden tab or a newer pending check',async()=>{
    const {context,events,calls,guard}=session();
    events.visibilitychange();
    context.document.hidden=true;
    events.visibilitychange();
    calls[0].resolve(response(member,'a'));
    await tick();
    assert.equal(guard.open,true);
    context.document.hidden=false;
    events.visibilitychange();
    events.visibilitychange();
    calls[1].resolve(response(member,'a'));
    await tick();
    assert.equal(guard.open,true);
    calls[2].resolve(response(member,'a'));
    await tick();
    assert.equal(guard.open,false);
});
test('a concurrent reconnect leaves a recovery button, never an indefinite cover',async()=>{
    const {scope,config,calls,guard}=session();
    const first=scope.checkReturningSession();
    config.ws_secret=token('b');
    calls[0].resolve(response(member,'a'));
    await first;
    assert.equal(guard.open,true);
    assert.equal(scope.data.sessionCheckFailed,true);
    const next=scope.checkReturningSession();
    calls[1].resolve(response(member,'b'));
    await next;
    assert.equal(guard.open,false);
});

test('the public backend story switch preserves the configured prefix and announces same-tab navigation',()=>{
    for (const root of ['https://example.test/service/', '/backend', '/']) {
        const {context,scope,config,calls,routes,user} = session();
        config.server = root;
        const visits=[];
        Object.defineProperty(context.location,'href',{set:target=>visits.push(target)});
        for (const state of [member, {...member,permissions:{}}, {...member,user_type:'guest',user_guest_name:'Gast'}]) {
            user.update({...state});
            context.expectingUnload=false;
            scope.gotoBackendHome();
            assert.equal(context.expectingUnload,true);
        }
        const target = (root.endsWith('/') ? root : root+'/') + '?lup_story=1';
        assert.deepEqual(visits,[target,target,target]);
        assert.deepEqual(routes,[]);
        assert.equal(calls.length,0);
        scope.data.ownUser = new context.GWF_User(ghost);
        scope.gotoBackendHome();
        scope.data.ownUser = null;
        scope.gotoBackendHome();
        assert.equal(visits.length,3);
    }
});
test('backend team and account shortcuts remain separate from the public destination',()=>{
    const {context,scope,config,user} = session();
    scope.gotoBackend();
    assert.equal(context.location.href,config.server+'linkuup.main.html');
    user.update({...member,permissions:{owner:1}});
    scope.gotoBackend();
    assert.equal(context.location.href,config.server+'account.allsettings.html');
});
