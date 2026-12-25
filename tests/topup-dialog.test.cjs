const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const read=p=>fs.readFileSync(__dirname+'/../'+p,'utf8');
function open(config){
 let Service,options,leave,stopped=0;const closed=[],scope={};
 vm.runInNewContext(read('js/service/lup-topup-service.js'),{window:{LUP_CONFIG:config,LUP_BUILD:'t'},document:{body:{}},Number,Math,angular:{element:x=>x,module:()=>({service:(name,make)=>{Service=make;}})}});
 const shown=new Service({show:o=>{options=o;return Promise.resolve();},hide:x=>closed.push(x),cancel:()=>closed.push('cancel')},{$on:(name,f)=>{assert.equal(name,'$routeChangeStart');leave=f;return ()=>{stopped++;};}},{use:()=>'de'}).open(700);
 options.controller[1](scope);return {topup:scope.topup,closed,shown,leave:()=>leave(),stopped:()=>stopped};
}
test('without a payment method the server offers there is no way to the checkout',()=>{
 for(const config of [{},{payments:[]},{payments:['unknown']}]){const x=open(config);assert.equal(x.topup.canPay,false);x.topup.next();assert.deepEqual(x.closed,[]);x.topup.close();assert.deepEqual(x.closed,['cancel']);}
});
test('one real payment method opens the checkout with the chosen credits',()=>{
 const x=open({payments:['paypal'],creditPrice:0.01});assert.equal(x.topup.canPay,true);assert.deepEqual([...x.topup.amounts],[5,10,20,50,100]);
 x.topup.euro=50;x.topup.next();assert.equal(x.closed.length,1);assert.equal(x.closed[0].credits,5000);
});
test('leaving the page with the back button also closes the dialog, once',async()=>{
 const x=open({});x.leave();assert.deepEqual(x.closed,['cancel']);await x.shown;assert.equal(x.stopped(),1);
});
test('the button is disabled in the dialog and the reason is written next to it',()=>{
 const html=read('js/dialogs/lup-topup-dialog.html');assert.match(html,/class="place-dialog-primary" ng-disabled="!topup\.canPay"/);assert.match(html,/topup\.canPay \? 'TOPUP_NOTE' : 'TOPUP_WAIT'/);
 for(const l of ['de','en'])assert.ok(JSON.parse(read('locale/locale-'+l+'.json')).TOPUP_WAIT);
});
