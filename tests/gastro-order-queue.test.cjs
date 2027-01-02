const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../preview/gastro/app.js'),'utf8');
const ctx={};vm.createContext(ctx);vm.runInContext(src.slice(src.indexOf('function chronologicalOrders'),src.indexOf('const dateFormat=')),ctx);
test('newest creation goes below older orders regardless of response order, without mutation',()=>{const input=[{id:'new',created:'2026-11-09T10:00:00Z'},{id:'old',created:'2026-11-09T09:00:00Z'}];assert.equal(ctx.chronologicalOrders(input).map(o=>o.id).join(','),'old,new');assert.equal(input[0].id,'new')});
test('equal timestamps retain server insertion order; status changes do not reorder',()=>{const rows=[{id:'a',created:'2026-11-09T09:00:00Z',status:'preparing'},{id:'b',created:'2026-11-09T09:00:00Z',status:'new'}];assert.equal(ctx.chronologicalOrders(rows).map(o=>o.id).join(','),'a,b')});
test('legacy missing and invalid timestamps have deterministic stable placement',()=>{const rows=[{id:'c',created:'2026-11-09T09:00:00Z'},{id:'a'},{id:'b',created:'invalid'}];assert.equal(ctx.chronologicalOrders(rows).map(o=>o.id).join(','),'a,b,c')});

function historyFixture(open,limit){
 const x={orderHistoryOpen:open,document:{documentElement:{lang:'de'}}};
 vm.runInNewContext(src.slice(src.indexOf('const historyBatch='),src.indexOf('function bindHistory('))+'\nhistoryLimit='+limit,x);
 return x;
}
test('no archived ticket is built while history is collapsed',()=>{
 const x=historyFixture(false,20);
 assert.equal(x.historyRows([1,2],()=>assert.fail('hidden card rendered')),'');
});
test('recent receipts first, older pages accessible and no mutation',()=>{
 const rows=Array.from({length:27},(_,i)=>i);
 const page=limit=>historyFixture(true,limit).historyRows(rows,i=>'['+i+']');
 assert.match(page(20),/^\[26\]\[25\].*\[7\]<button .*load-history.*\(\+7\)/);
 assert.doesNotMatch(page(20),/\[6\]/);
 assert.equal(page(40),rows.slice().reverse().map(i=>'['+i+']').join(''));
 assert.equal(rows[0],0);
 assert.doesNotMatch(historyFixture(true,20).historyRows(rows.slice(0,20),String),/button/);
});
