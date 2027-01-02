const test=require('node:test'), assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../preview/gastro/app.js'),'utf8').split('// Automatic order refresh:')[1];
function fixture(){
 const events={}, label={}, x={state:{orders:[]},table:'',view:'operator',tab:'menu',activityEpoch:0,lastOrderSync:0,busy:false,integrated:false,csrf:'',calls:0,renders:0};
 x.notices=[];Object.assign(x,{notice:text=>x.notices.push(text),document:{documentElement:{lang:"de"},hidden:false,activeElement:null,addEventListener:(k,f)=>events[k]=f},dialog:{open:false,addEventListener:(k,f)=>events[k]=f},window:{addEventListener:(k,f)=>events[k]=f},$ :()=>label,render:()=>x.renders++,setInterval:(f,ms)=>{x.tick=f;x.interval=ms},api:async()=>{x.calls++;return {orders:[{id:'new',status:'new'}]}}});
 vm.createContext(x);vm.runInContext('// Automatic order refresh:'+source,x);return {x,events,label};
}
test('open board receives new orders; unchanged data does not redraw; guest receives status',async()=>{
 const {x}=fixture();await x.tick();assert.equal(x.calls,1);assert.equal(x.renders,1);assert.equal(x.state.orders[0].id,'new');assert.deepEqual(x.notices,['Neue Bestellung eingegangen']);await x.tick();assert.equal(x.renders,1);assert.equal(x.notices.length,1);
 x.view='guest';x.tab='orders';x.api=async()=>({orders:[{id:'new',status:'delivered'}]});await x.tick();assert.equal(x.state.orders[0].status,'delivered');assert.equal(x.renders,2);assert.equal(x.interval,5000);
});
test('no calls from hidden pages, editor, dialogs, mutations or departed page',async()=>{
 const {x,events}=fixture();x.document.hidden=true;await x.tick();x.document.hidden=false;x.tab='editor';await x.tick();x.tab='menu';x.dialog.open=true;await x.tick();x.dialog.open=false;x.busy=true;await x.tick();x.busy=false;events.pagehide();await x.tick();assert.equal(x.calls,0);
 events.pageshow();await new Promise(setImmediate);assert.equal(x.calls,1);
});
test('one pending request; a later user action invalidates its result',async()=>{
 const {x}=fixture();let resolve;x.api=()=>{x.calls++;return new Promise(r=>resolve=r)};const first=x.tick();await x.tick();assert.equal(x.calls,1);x.activityEpoch++;resolve({orders:[{id:'stale'}]});await first;assert.equal(x.renders,0);assert.equal(x.state.orders.length,0);
});
test('view switch or opened dialog prevents stale background redraw',async()=>{
 for(const change of [x=>x.tab='editor',x=>x.dialog.open=true,x=>x.document.hidden=true]){const {x}=fixture();let resolve;x.api=()=>new Promise(r=>resolve=r);const p=x.tick();change(x);resolve({orders:[{id:'stale'}]});await p;assert.equal(x.renders,0);}
});
test('error remains visible, retry recovers without parallel requests',async()=>{
 const {x,label}=fixture();x.api=async()=>{throw Error('offline')};await x.tick();assert.match(label.textContent,/fehlgeschlagen/);x.api=async()=>({orders:[]});await x.tick();assert.match(label.textContent,/alle 5 Sekunden/);
});

test('open sidebar pauses polling, including a response already in flight',async()=>{
 const {x}=fixture();let nav=true;x.document.body={classList:{contains:()=>nav}};
 await x.tick();assert.equal(x.calls,0);nav=false;
 let resolve;x.api=()=>new Promise(r=>resolve=r);const pending=x.tick();nav=true;
 resolve({orders:[{id:'new'}]});await pending;assert.equal(x.renders,0);
 nav=false;x.api=async()=>({orders:[{id:'new'}]});await x.tick();assert.equal(x.renders,1);
});

test('closed host sheet does not poll and resumes on reopening',async()=>{
 const {x}=fixture();x.hostVisible=false;await x.tick();assert.equal(x.calls,0);
 x.hostVisible=true;await x.tick();assert.equal(x.calls,1);
});

test('conversation updates only its log, with no background redraw and no response after the window changes',async()=>{
 const {x}=fixture();
 const form={dataset:{order:'n'}};
 let current=form;
 x.dialog.open=true;
 x.dialog.querySelector=()=>current;
 const updates=[];
 x.paintConversation=(target,order)=>updates.push([target,order.id]);
 x.api=async()=>({orders:[{id:'n',messages:[]}]});
 await x.tick();
 assert.deepEqual(updates,[[form,'n']]);
 assert.equal(x.renders,0);
 let finish;
 x.api=()=>new Promise(resolve=>{finish=resolve});
 const pending=x.tick();
 current={dataset:{order:'n'}};
 finish({orders:[{id:'n',messages:[]}]});
 await pending;
 assert.equal(updates.length,1);
 assert.equal(x.renders,0);
});

test('loss of order access closes an open conversation without showing further messages',async()=>{
 const {x}=fixture(),form={dataset:{order:'a'}};
 x.dialog.open=true;
 x.dialog.querySelector=()=>form;
 x.dialog.close=()=>{x.dialog.open=false};
 x.api=async()=>({orders:[]});
 await x.tick();
 assert.equal(x.dialog.open,false);
 assert.equal(x.renders,0);
});

test('public card refreshes on pause and unpublish, without touching the member menu',async()=>{
 const {x}=fixture();
 Object.assign(x,{integrated:true,view:'guest',state:{readOnly:true,menuPublished:true,orderingEnabled:true}});
 const requests=[];
 x.api=async(...args)=>{requests.push(args);return {...x.state,orderingEnabled:false}};
 await x.tick();
 assert.equal(requests[0][0],'state');
 assert.equal(requests[0][2],true);
 assert.equal(x.state.orderingEnabled,false);
 assert.equal(x.state.menuPublished,true);
 await x.tick();
 assert.equal(x.renders,1);
 x.api=async()=>({...x.state,menuPublished:false});
 await x.tick();
 assert.equal(x.state.menuPublished,false);
 assert.equal(x.renders,2);
 x.state={readOnly:false};
 requests.length=0;
 x.api=async()=>requests.push('unexpected');
 await x.tick();
 assert.equal(requests.length,0);
});
test('failed public poll disables ordering until a successful refresh even with unchanged data',async()=>{
 const {x}=fixture();
 const entry={}, hint={};
 Object.assign(x,{integrated:true,view:'guest',state:{readOnly:true,orderingEnabled:true}});
 x.$=s=>s==='#enter-ordering'?entry:s==='.public-menu-footer p'?hint:null;
 x.api=async()=>{throw Error('offline')};
 await x.tick();
 assert.equal(entry.disabled,true);
 assert.match(hint.textContent,/erneut|Versuch/);
 x.api=async()=>({...x.state});
 await x.tick();
 assert.equal(x.renders,1);
});

test('guest refresh drops only an inactive table, including after a reduction to one',async()=>{
 const {x}=fixture();
 Object.assign(x,{view:'guest',tab:'orders',table:'99'});
 x.api=async()=>({orders:[],tableCount:99});
 await x.tick();assert.equal(x.table,'99');
 x.api=async()=>({orders:[],tableCount:1});
 await x.tick();assert.equal(x.table,'');
 x.table='1';await x.tick();assert.equal(x.table,'1');
});
test('a guest returning to the menu reads current prices and stays on orders if offline',async()=>{
 const js=fs.readFileSync(require.resolve('../preview/gastro/app.js'),'utf8');
 const x={busy:false,view:'guest',tab:'orders',render:()=>assert.fail('stale menu rendered'),run:f=>f(),refresh:async()=>{throw Error('offline')}};
 vm.runInNewContext(js.slice(js.indexOf('function switchTab('),js.indexOf('function bind(){')),x);
 await assert.rejects(x.switchTab('menu'),/offline/);
 assert.equal(x.tab,'orders');
 let calls=0;x.refresh=async()=>{calls++};
 await x.switchTab('menu');assert.equal(x.tab,'menu');assert.equal(calls,1);
});
