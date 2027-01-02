const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function setup({type='member',secret='1-'+ 'b'.repeat(32),network=false,httpError=false,reply=[{message:'ok'}],id=type==='member'?'7':'0'}={}){
 let ctor;const calls=[];const config={ws_secret:'1-'+'a'.repeat(32)};
 const context={angular:{module:()=>({service(n,f){ctor=f;}})},window:{LUP_CONFIG:config},console:{log(){}},sprintf:()=>''};
 vm.runInNewContext(fs.readFileSync(__dirname+'/../js/service/lup-auth-service.js','utf8'),context);
 const ws={disconnect(){calls.push('disconnect');},withConnection(){calls.push('connect:'+config.ws_secret);return network?Promise.reject('network'):Promise.resolve();}};
 const req={sendGWF(module,method,data,verb){calls.push(module+'.'+method);if(module==='Login')return httpError?Promise.reject(httpError):Promise.resolve({status:200,data:reply});return Promise.resolve({data:{data:{user:{user_type:type,user_id:id},secret}}});}};
 return {s:new ctor({reject:v=>Promise.reject(v)},null,null,ws,null,req),calls,config};
}
test('Login verifies rotated HTTP session before reconnecting; password never sent as a WS frame',async()=>{
 const {s,calls}=setup();const user=JSON.parse(await s.login('qa','synthetic'));
 assert.equal(user.user_type,'member');assert.deepEqual(calls,['Login.Form','Websocket.GetSecret','disconnect','connect:1-'+'b'.repeat(32)]);
});
test('Wrong password or unaccepted cookie cannot reconnect or report a login',async()=>{
 for(const options of [{type:'ghost'},{secret:'1-'+'a'.repeat(32)},{secret:'GDO_like_16_byte'}]){
  const {s,calls}=setup(options);await assert.rejects(s.login('qa','wrong'));assert.equal(calls.includes('disconnect'),false);
 }
});
test('HTTP failure never tries to reconnect',async()=>{const {s,calls}=setup({httpError:true});await assert.rejects(s.login('qa','synthetic'));assert.deepEqual(calls,['Login.Form']);});
test('WS failure after HTTP authentication is not reported as a completed login',async()=>{const {s}=setup({network:true});await assert.rejects(s.login('qa','synthetic'),e=>e==='err_websocket_connection');});
test('Confirmed HTTP logout succeeds without waiting for unavailable WS',async()=>{const {s,calls}=setup({type:'ghost',network:true});assert.equal(JSON.parse(await s.logout()).user_type,'ghost');assert.deepEqual(calls,['Login.Logout','Websocket.GetSecret','disconnect']);});
test('a different tab rotating to a valid member never makes a denied POST successful',async()=>{
 for(const reply of [
  {error:'declined'}, {form:{form_error:'declined'}}, {form:{errors:{login:'declined'}}},
  [{message:'ok'},{error:'declined'}], {message:'ok',error:'declined'},
  {message:''}, null, {}, [], '<p>declined</p>'
 ]){
  const {s,calls,config}=setup({reply});
  const before=config.ws_secret;
  await assert.rejects(s.login('qa','synthetic'),e=>e==='ERR_LOGIN_REJECTED');
  assert.deepEqual(calls,['Login.Form']);
  assert.equal(config.ws_secret,before);
  assert.equal(s.isChanging(),false);
 }
});
test('HTTP denial and network errors discard response text and HTTP request details',async()=>{
 for(const status of [0,-1,403,500]){
  const {s,calls}=setup({httpError:{status,config:{data:'test only'},data:{error:'<b>details</b>'}}});
  await assert.rejects(s.login('qa','synthetic'),e=>e===(status===403?'ERR_LOGIN_REJECTED':'err_websocket_connection'));
  assert.deepEqual(calls,['Login.Form']);
 }
});
test('a rejected logout does not accept a concurrent cookie change',async()=>{
 const {s,calls}=setup({type:'ghost',reply:{error:'declined'}});
 await assert.rejects(s.logout(),e=>e==='SESSION_UNCONFIRMED');
 assert.deepEqual(calls,['Login.Logout']);
});
test('member identity is required before switching credentials or connecting',async()=>{
 for(const id of [null,'','0',0,-2,'abc',[],{}]){
  const {s,calls,config}=setup({id});
  const before=config.ws_secret;
  await assert.rejects(s.login('qa','synthetic'),e=>e==='SESSION_UNCONFIRMED');
  assert.deepEqual(calls,['Login.Form','Websocket.GetSecret']);
  assert.equal(config.ws_secret,before);
 }
});
test('single and multiple GDT_Success messages allow verification without reading their content',async()=>{
 for(const reply of [{message:'ok'},[{message:'ok'},{message:'ok'}]]){
  const {s}=setup({reply,id:7});
  assert.equal(JSON.parse(await s.login('qa','synthetic')).user_id,7);
 }
});

test('logout requires the anonymous identity and cannot keep a member ID', async()=>{
 const {s,calls}=setup({type:'ghost',id:'17'});
 await assert.rejects(s.logout(),e=>e==='SESSION_UNCONFIRMED');
 assert.deepEqual(calls,['Login.Logout','Websocket.GetSecret']);
});
