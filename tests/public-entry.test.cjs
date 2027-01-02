'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8');

function page(file, extra={}) {
    const routes={};
    let create;
    const mod={
        config(fn) {fn({when(k,v){routes[k]=v;}});return mod;},
        controller(name,fn){create=fn;}
    };
    const window={LUP_CONFIG:{ws_secret:'initial'}};
    vm.runInNewContext(read('js/pages/'+file+'.js'),{window,angular:{module:()=>mod},...extra});
    return {window,create,routes};
}

function recovery() {
    const posted=[],results=[];
    class Message {
        constructor(){this.fields=[];}
        cmd(n){this.op=n;return this;}
        sync(){return this;}
        writeString(value){this.fields.push(value);}
    }
    const {create,window}=page('recovery/lup-recovery',{GWS_Message:Message,t:x=>x});
    const config={recoveryLogin:()=>true,recoveryEmail:()=>true,recoveryCaptcha:()=>false};
    const socket={withConnection:async()=>{},sendBinary:async m=>posted.push(m)};
    const scope={data:{},catchUnknown:e=>{throw e;}};
    create(scope,{},socket,config,{showMessage:s=>results.push(s),populateScope:(_,code)=>results.push(code)});
    return {scope,socket,config,window,posted,results};
}

test('recovery ignores empty input and double submit, sends the requested fields once',async()=>{
    for (const [value,fields] of [['  user  ',['user','']],['u@example.invalid',['','u@example.invalid']]]) {
        const {scope,config,posted,results}=recovery();
        scope.recover();
        scope.data.identifier=value;
        config.recoveryCaptcha=()=>true;
        assert.equal(scope.canRecover(),false);
        scope.data.captcha='test';
        await Promise.all([scope.recover(),scope.recover()]);
        assert.equal(posted.length,1);
        assert.equal(posted[0].op,0x0106);
        assert.deepEqual(posted[0].fields,[...fields,'test']);
        assert.deepEqual(results,['MSG_RECOVERY_SENT']);
        assert.equal(scope.recoverPending,false);
    }
});

test('recovery never sends from a destroyed view, changed session, or failed connection',async()=>{
    for (const event of ['disabled','changed','left','offline']) {
        const {scope,window,config,posted,socket,results}=recovery();
        scope.data.identifier='test';
        if (event==='disabled') config.recoveryLogin=config.recoveryEmail=()=>false;
        if (event==='offline') socket.withConnection=()=>Promise.reject('closed');
        const pending=scope.recover();
        if (event==='changed') window.LUP_CONFIG.ws_secret='other';
        if (event==='left') scope.$$destroyed=true;
        await pending;
        assert.equal(posted.length,0);
        assert.deepEqual(results,event==='offline'?['err_websocket_connection']:[]);
        assert.equal(!!scope.recoverPending,false);
    }
});

test('old create-place link uses the existing protected editor',()=>{
    const {routes}=page('location/lup-new-location');
    assert.equal(routes['/new-location'].redirectTo,'/add-room');
    assert.equal(routes['/new-location'].params.authCheck,true);
    assert.ok(read('js/pages/add-room/lup-add-room.html').trim());
});

test('account summary only copies display fields and initializes once',()=>{
    const {window,create}=page('account/lup-account');
    window.GWF_USER={JSON:{user_name:'Demo',user_email:'demo@example.invalid',permissions:{staff:true}}};
    const events={},scope={data:{authenticated:true},$on(k,v){events[k]=v;}};
    let calls=0;
    create(scope,{instant:k=>k},{showHelp(){calls++;}});
    events['lup-inited']();
    events.$viewContentLoaded();
    assert.equal(calls,1);
    assert.equal(scope.data.account.user_name,'Demo');
    assert.equal(scope.data.account.user_email,'demo@example.invalid');
    assert.equal(scope.data.account.permissions,undefined);
});

test('all shipped languages contain the same keys and interpolation names',()=>{
    const english=JSON.parse(read('locale/locale-en.json'));
    const placeholders=text=>(String(text).match(/{{[^}]+}}/g)||[]).sort();
    for (const lang of ['de','ko']) {
        const labels=JSON.parse(read('locale/locale-'+lang+'.json'));
        assert.deepEqual(Object.keys(labels).sort(),Object.keys(english).sort());
        for (const [k,v] of Object.entries(english)) {
            assert.deepEqual(placeholders(labels[k]),placeholders(v),lang+' '+k);
        }
    }
});

test('recovery distinguishes connection loss from a refusal without displaying server details',async()=>{
    for (const [error,expected] of [
        [{type:'error'},'err_websocket_connection'],[{type:'close'},'err_websocket_connection'],
        ['{"form":{"form_error":"<em>details</em>"}}','ERR_RECOVERY_REJECTED']
    ]) {
        const {scope,socket,results}=recovery();
        scope.data.identifier='test';
        socket.sendBinary=async()=>{throw error;};
        await scope.recover();
        assert.deepEqual(results,[expected]);
        assert.equal(scope.recoverPending,false);
        scope.data.error='old';
        socket.sendBinary=async()=>{};
        await scope.recover();
        assert.equal(scope.data.error,null);
        assert.deepEqual(results,[expected,'MSG_RECOVERY_SENT']);
    }
});
