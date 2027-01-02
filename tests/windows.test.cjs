const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=p=>fs.readFileSync(__dirname+'/../'+p,'utf8');
const quiet={log(){},warn(){}};
const tick=()=>new Promise(r=>setImmediate(r));

/* The shared window behaviour with a small page around it. */
function page(){
 const on={},open=[],shown=[],cancelled=[],waiting=[];let containers=0,run;
 const button={isConnected:true,focused:0,matches:s=>/button/.test(s),focus(){this.focused++;document.activeElement=this;}};
 const field={isConnected:true,focused:0,matches:()=>false,focus(){this.focused++;}};
 const body={},dialogs=[{closed:0,close(){this.closed++;}}],style={};
 const document={body,activeElement:button,documentElement:{style:{setProperty:(k,v)=>{style[k]=v;}}},
  addEventListener:(n,f)=>{on[n]=f;},querySelector:()=>containers?{}:null,
  querySelectorAll:s=>s==='dialog[open]'?dialogs:Array.from({length:containers},()=>({}))};
 const $mdDialog={show(o){shown.push(o);return new Promise((res,rej)=>open.push({res,rej}));},cancel(){cancelled.push(1);}};
 vm.runInNewContext(read('js/service/lup-dialog-windows.js'),{window:{document,addEventListener:(n,f)=>{on[n]=f;},setTimeout:f=>setImmediate(f)},Math,
  angular:{element:e=>e,module:()=>({run:f=>{run=f;}})}});
 run({reject:()=>Promise.reject()},$mdDialog,{get:n=>({dropWaiting(){waiting.push(n);}})});
 return {on,open,shown,cancelled,waiting,button,field,body,document,dialogs,style,$mdDialog,visible:n=>{containers=n;}};
}
test('a double tap while the template is loading opens one window',{timeout:3000},async()=>{
 const p=page(),first=p.$mdDialog.show({templateUrl:'a.html'});
 await assert.rejects(p.$mdDialog.show({templateUrl:'a.html'}));assert.equal(p.shown.length,1);
 // A different window is a different wish, and the same one may open again later.
 p.$mdDialog.show({templateUrl:'b.html'});assert.equal(p.shown.length,2);
 p.open[0].res('done');assert.equal(await first,'done');await tick();
 p.$mdDialog.show({templateUrl:'a.html'});assert.equal(p.shown.length,3);
});
test('a window that is already on screen can put the same template on top',()=>{
 const p=page();p.$mdDialog.show({templateUrl:'a.html'});p.visible(1);p.$mdDialog.show({templateUrl:'a.html',multiple:true});assert.equal(p.shown.length,2);
});
test('messages without a template are never swallowed',()=>{
 const p=page();p.$mdDialog.show({});p.$mdDialog.show({});p.$mdDialog.show();assert.equal(p.shown.length,3);
});
test('after closing, the focus returns to the button but never into a text field',async()=>{
 let p=page();const a=p.$mdDialog.show({templateUrl:'a.html'});p.document.activeElement=p.body;p.open[0].rej();await assert.rejects(a);await tick();assert.equal(p.button.focused,1);
 p=page();p.document.activeElement=p.field;const b=p.$mdDialog.show({templateUrl:'a.html'});p.document.activeElement=p.body;p.open[0].res();await b;await tick();assert.equal(p.field.focused,0);
 // The person is already somewhere else.
 p=page();const c=p.$mdDialog.show({templateUrl:'a.html'});p.document.activeElement=p.field;p.open[0].res();await c;await tick();assert.equal(p.button.focused,0);
});
test('the back button closes every window, also the plain ones',()=>{
 const p=page();p.visible(2);p.on.popstate();assert.equal(p.cancelled.length,2);assert.equal(p.dialogs[0].closed,1);assert.deepEqual(p.waiting,['DialogSrvc']);
});
test('a window that finishes opening after a step back closes itself',async()=>{
 const p=page();let own=0;p.$mdDialog.show({templateUrl:'a.html',onComplete(){own++;}});p.on.popstate();assert.equal(p.cancelled.length,0);
 p.shown[0].onComplete();await tick();assert.equal(own,1);assert.equal(p.cancelled.length,1);
 // Without a step back it stays, and so does the next one on the new page.
 p.$mdDialog.show({templateUrl:'b.html'});p.shown[1].onComplete();await tick();assert.equal(p.cancelled.length,1);
});
test('each dialog keeps its origin while another opener is clicked or loaded first',()=>{
 const p=page(),target={},parent=[p.body];
 const firstClick={detail:1,clientX:40.4,clientY:300.6,target};
 p.on.click(firstClick);
 p.$mdDialog.show({templateUrl:'a',targetEvent:firstClick,parent});
 const key={detail:0,target:{getBoundingClientRect:()=>({left:10,top:20,width:100,height:40})}};
 p.on.click(key);
 p.$mdDialog.show({templateUrl:'b',targetEvent:key,parent:()=>parent});
 assert.deepEqual(p.style,{});
 function dialog(i){
  const local={},node={style:{setProperty:(key,val)=>local[key]=val}};
  const container={querySelector:k=>k==='md-dialog'?node:null};
  assert.equal(p.shown[i].parent({},[container],p.shown[i]),parent);
  return {node,local};
 }
 firstClick.clientX=777;
 const second=dialog(1),first=dialog(0);
 assert.deepEqual(first.local,{'--lup-tap-x':'40px','--lup-tap-y':'301px'});
 assert.deepEqual(second.local,{'--lup-tap-x':'60px','--lup-tap-y':'40px'});
 p.on.click({detail:1,clientX:77,clientY:180,target:{closest:k=>k==='md-dialog'?second.node:null}});
 assert.deepEqual(second.local,{'--lup-tap-x':'77px','--lup-tap-y':'180px'});
 assert.equal(first.local['--lup-tap-x'],'40px');
 assert.deepEqual(p.style,{});
});
test('programmatic opens do not inherit an unrelated old click',()=>{
 const p=page();p.on.click({detail:1,clientX:55,clientY:77,target:{}});
 const config={template:'x',parent:[p.body]};
 p.$mdDialog.show(config);
 assert.equal(p.shown[0].parent,config.parent);
 assert.deepEqual(p.style,{});
});

/* The queue for confirmations and messages. */
function queue(){
 let Service;const open=[],shown=[];
 const $q={defer(){const d={};d.promise=new Promise((a,b)=>{d.resolve=a;d.reject=b;});return d;},reject:r=>Promise.reject(r)};
 vm.runInNewContext(read('js/service/lup-dialog-service.js'),{window:{LUP_BUILD:'t'},document:{body:{}},console:quiet,Object,
  angular:{element:x=>x,module:()=>({service:(n,f)=>{Service=f;}})}});
 const srvc=new Service($q,{show(o){shown.push(o);return new Promise((a,b)=>open.push({a,b}));},cancel(){}},()=>({close(){}}),{});
 return {srvc,open,shown};
}
test('the same question waits only once, another one waits its turn',{timeout:3000},async()=>{
 const {srvc,open,shown}=queue(),friend={},other={};
 srvc.confirm('delete.html',{friend}).catch(()=>{});await assert.rejects(srvc.confirm('delete.html',{friend}));
 const next=srvc.confirm('delete.html',{friend:other});next.catch(()=>{});assert.equal(shown.length,1);assert.equal(srvc.lastDialog.length,2);
 open[0].b();await tick();assert.equal(shown.length,2);assert.equal(shown[1].content.friend,other);
 open[1].b();await tick();assert.equal(srvc.lastDialog.length,0);
 srvc.confirm('delete.html',{friend}).catch(()=>{});assert.equal(shown.length,3);
});
test('after a step back, windows of the old page no longer wait, messages still do',{timeout:3000},async()=>{
 const {srvc,open,shown}=queue(),first=srvc.confirm('a.html',{a:1}),second=srvc.confirm('b.html',{b:1}),message={text:'Offline'};
 first.catch(()=>{});srvc.show(message);srvc.dropWaiting();await assert.rejects(second);
 // The open one is closed by the browser step itself. Then comes the message, never the old window.
 assert.equal(srvc.lastDialog.length,2);open[0].b();await tick();assert.equal(shown.length,2);assert.equal(shown[1],message);
 open[1].a();await tick();srvc.confirm('b.html',{b:1}).catch(()=>{});assert.equal(shown.length,3);
 // With nothing open, nothing breaks.
 const empty=queue();empty.srvc.dropWaiting();assert.equal(empty.srvc.lastDialog.length,0);
});
test('a tap next to the window means no',async()=>{
 const {srvc,open,shown}=queue(),answer=srvc.confirm('delete.html',{});assert.equal(shown[0].clickOutsideToClose,true);open[0].b();await assert.rejects(answer);
});

/* Messages people can read. */
function errors(){
 let Service;const shown=[],alert=()=>{const a={v:{}};for(const k of ['css','multiple','title','htmlContent','ariaLabel','clickOutsideToClose','ok'])a[k]=x=>{a.v[k]=x;return a;};return a;};
 const window={t:k=>'<'+k+'>'};
 vm.runInNewContext(read('js/service/lup-error-service.js'),{window,t:window.t,console:quiet,JSON,Object,
  angular:{module:()=>({service:(n,f)=>{Service=f;}})}});
 return {shown,srvc:new Service({resolve:()=>Promise.resolve()},{alert},{},{},{show:a=>{shown.push(a.v);return Promise.resolve();},confirm:()=>Promise.resolve()})};
}
test('every kind of error becomes a sentence',()=>{
 const {srvc}=errors(),says=(e,x)=>assert.equal(srvc.readable(e),x);
 says('ERR: Zu kurz','Zu kurz');says('{"json":{"error":"Zu kurz"}}','Zu kurz');says({data:{error:'Zu kurz'}},'Zu kurz');says({data:{topResponse:{error:'Zu kurz'}}},'Zu kurz');
 for(const e of [undefined,null,'','undefined','ERR: undefined',{},'{"a":1}','{broken','[object Object]','<!DOCTYPE html><title>500</title>',new Error('x is not a function')])says(e,'<ERR_GENERIC>');
 const ring={};ring.data=ring;says(ring,'<ERR_GENERIC>');
});
test('a message lies on top of the open form and has a normal title',()=>{
 const {srvc,shown}=errors();srvc.showError('Zu kurz','Websocket Error');srvc.showError('Zu kurz');srvc.showError('Zu kurz','Eigener Titel');srvc.showMessage('Fertig');
 assert.deepEqual(shown.map(s=>s.title),['<ERR_TITLE_CONNECTION>','<ERR_TITLE>','Eigener Titel','<MSGT_DONE>']);
 for(const s of shown){assert.equal(s.multiple,true);assert.match(s.css,/place-dialog/);assert.equal(s.ariaLabel,s.title);}
});

/* A shout costs credits. */
function shout(answer){
 let Service,options;const sent=[],hidden=[],reported=[],window={LUP_BUILD:'t'};
 vm.runInNewContext(read('js/service/lup-shout-service.js'),{window,document:{body:{}},Math,Number,String,Error,console:quiet,
  angular:{element:x=>x,module:()=>({service:(n,f)=>{Service=f;}})}});
 const $mdDialog={show:o=>{options=o;return Promise.resolve();},hide:x=>hidden.push(x),cancel(){}};
 const $q={when:()=>Promise.resolve(),reject:e=>Promise.reject(e)},say={instant:k=>k,use:()=>'de'};
 new Service($mdDialog,$q,f=>f(),say,{sendShout:(...a)=>{sent.push(a);return answer();}},{shoutCreditsKM:()=>10},{websocketError:e=>reported.push(e)},{hasPosition:()=>true,CURRENT:{lat:52,lng:10}},{}).open(' Kicker? ');
 const scope={$on(){},$applyAsync(){}};options.controller(scope,$mdDialog,options.locals.initialMessage);return {scope,sent,hidden,reported};
}
test('a double tap sends and charges a shout once',async()=>{
 const x=shout(()=>new Promise(r=>setImmediate(()=>r('ok'))));const a=x.scope.send();x.scope.send();x.scope.send();await a;
 assert.equal(x.sent.length,1);assert.equal(x.sent[0][1],'Kicker?');assert.deepEqual(x.hidden,['ok']);
});
test('after a failed shout the text stays and it can be sent again',async()=>{
 let good=false;const x=shout(()=>good?Promise.resolve('ok'):Promise.reject('weg'));await x.scope.send();
 assert.deepEqual(x.reported,['weg']);assert.deepEqual(x.hidden,[]);assert.equal(x.scope.data.message,'Kicker?');assert.equal(x.scope.data.sending,false);
 good=true;await x.scope.send();assert.equal(x.sent.length,2);assert.deepEqual(x.hidden,['ok']);
});
test('an empty shout is not sent and the slider keeps its price',()=>{
 const x=shout(()=>Promise.resolve());x.scope.data.message='  ';x.scope.send();assert.equal(x.sent.length,0);
 assert.equal(x.scope.data.radius,1);assert.equal(x.scope.data.cost,10);x.scope.data.step=x.scope.data.steps;x.scope.useStep();assert.equal(x.scope.data.radius,100);assert.equal(x.scope.data.cost,1000);
});

/* The window inside the table area and the app around it. */
test('the app hides its own close button only while the card shows a window',()=>{
 const loc=read('js/pages/location/lup-location.js'),frame={contentWindow:{}},classes=new Set();
 const d={querySelector:()=>frame,close(){},classList:{toggle:(n,on)=>{on?classes.add(n):classes.delete(n);}}};
 const ctx={gastroDestroyed:false,document:{getElementById:()=>d},location:{origin:'http://app.localhost'}};
 vm.runInNewContext(loc.slice(loc.indexOf('    function closeGastroFromFrame('),loc.indexOf("    window.addEventListener('message',closeGastroFromFrame)")),ctx);
 const say=(open,more)=>ctx.closeGastroFromFrame({origin:ctx.location.origin,source:frame.contentWindow,data:{type:'gastro-dialog',open},...more});
 say(true,{origin:'https://external.invalid'});assert.equal(classes.size,0);say(true,{source:{}});assert.equal(classes.size,0);
 say(true);assert.ok(classes.has('has-dialog'));say(false);assert.equal(classes.size,0);say('yes');assert.equal(classes.size,0);
 assert.match(read('css/lup-gastro-local.css'),/#lup-gastro-sheet\.has-dialog > \.place-dialog-close \{display:none;\}/);
});
test('every window template has one headline, a name and a labelled close button',()=>{
 const files=[];(function walk(p){for(const f of fs.readdirSync(__dirname+'/../'+p,{withFileTypes:true})){if(f.isDirectory())walk(p+'/'+f.name);else if(f.name.endsWith('.html'))files.push(p+'/'+f.name);}})('js');
 const windows=files.map(f=>[f,read(f)]).filter(([f,h])=>/<md-dialog[^>]*class="place-dialog/.test(h));assert.ok(windows.length>=20,String(windows.length));
 for(const [f,h] of windows){assert.match(h,/<md-dialog[^>]*aria-label(ledby)?=/,f);assert.equal((h.match(/<h2/g)||[]).length,1,f);
  for(const b of h.match(/<button[^>]*place-dialog-close[^>]*>/g)||[])assert.match(b,/aria-label=/,f);}
});
test('pointing at a button never moves it away from the pointer',()=>{
 // A button that jumps up loses the pointer at its lower edge, falls back and trembles.
 const files=[...new Set(read('index_debug.php').match(/(?:css|js)\/[\w./-]+\.css/g))].filter(f=>fs.existsSync(__dirname+'/../'+f)).concat('preview/gastro/style.css');
 assert.ok(files.length>20);
 for(const file of files)for(const [,selector,body] of read(file).replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]*)\{([^{}]*)\}/g)){
  const states=selector.replace(/\([^()]*\)/g,'').split(',').map(s=>s.trim());
  // Skip rules for things inside the button, and those that name the resting state too: there nothing jumps.
  if(!/:hover/.test(selector)||!states.every(s=>/:(?:hover|focus|active)[^\s>+~]*$/.test(s))||/translateY\(70px\)/.test(body))continue;
  assert.doesNotMatch(body,/transform\s*:[^;]*translate(?:X|Y|3d)?\([^)]*[1-9]/,file+' '+selector.trim());
 }
});
/* build.php: ng-annotate names the services after the parameters, uglify-js drops "use strict". */
test('services and parameters carry the same names, so the built app finds them',()=>{
 const files=[];(function walk(p){for(const f of fs.readdirSync(__dirname+'/../'+p,{withFileTypes:true})){if(f.isDirectory())walk(p+'/'+f.name);else if(f.name.endsWith('.js'))files.push(p+'/'+f.name);}})('js');
 let found=0;const names=s=>s.split(',').map(x=>x.trim().replace(/^['"]|['"]$/g,'')).filter(Boolean);
 for(const file of files)for(const [,services,params] of read(file).matchAll(/\[((?:\s*['"][^'"\]]+['"]\s*,)+)\s*function\s*\w*\s*\(([^)]*)\)/g)){found++;assert.deepEqual(names(params),names(services),file);}
 assert.ok(found>=2);
 // Without strict mode, "arguments" follows a parameter the build uses again.
 assert.doesNotMatch(read('js/service/lup-dialog-windows.js'),/\barguments\b/);
});
