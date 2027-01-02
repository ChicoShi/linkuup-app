const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const q = {all: Promise.all.bind(Promise)};
function setup(file, name, deps, extras = {}) {
 let ctor;
 const chain = {config(){return chain}, controller(n,fn){if(n===name)ctor=fn;return chain}, directive(){return chain}};
 const context = {window:{GWF_USER:{id:()=>1},LUP_CONFIG:{server:"http://localhost/",cors:"local"}}, console:{log(){}}, angular:{module:()=>chain}, GDO_Profile:class{}, ...extras};
 vm.runInNewContext(fs.readFileSync(path.join(root,file),'utf8'),context);
 const args = ctor.toString().match(/function\(([^)]*)\)/)[1].split(',').map(s=>s.trim());
 ctor(...args.map(n=>deps[n]||{}));
 return deps.$scope;
}
function scope() { const handlers={}; return {data:{authenticated:true},$on(n,f){handlers[n]=f},handlers}; }
const user = (id) => ({id:()=>id, isSelf:()=>id===1, JSON:{}});
function profile(own=false, savedInterest='owner default') {
 const s=scope();
 setup('js/pages/profile/lup-profile.js','ProfileCtrl',{$scope:s,SettingsSrvc:{CACHE:{About:{lup_interest:{options:{var:savedInterest}},lup_drinks:{},lup_has_pet:{}}},setting:()=>null},RenderSrvc:{renderClass:(_,value)=>value}});
 s.data.user=user(own?1:2); return s;
}
test('Profile light states honour server denials for guests/members and permitted friends without fallback leaks',()=>{
 for(const role of ['guest','member','friend']){
  const s=profile(),p={JSON:{lup_interest:'sensitive',lup_drinks:'tea'},ACL:{lup_interest:'acl_friends',lup_drinks:'acl_members'},EMPTY:{},ERRORS:{}};
  if(role!=='friend')p.ERRORS.lup_interest='not allowed';
  if(role==='guest')p.ERRORS.lup_drinks='not allowed';
  const fields=s.buildProfileGroups(p).flatMap(g=>g.fields),interest=fields.find(f=>f.key==='lup_interest'),drink=fields.find(f=>f.key==='lup_drinks');
  assert.equal(interest.visible,role==='friend');assert.equal(drink.visible,role!=='guest');
  if(!interest.visible){assert.equal(interest.value,undefined);assert.equal(s.renderProfileSetting(interest),'');}
  const empty=fields.find(f=>f.key==='lup_has_pet');assert.equal(empty.visible,false);assert.equal(empty.value,undefined);
 }
});
test('Stored privacy restricts visitors while owners see their own populated facts',()=>{
 for(const acl of ['acl_noone','acl_hidden','acl_friends','acl_members']){
  for(const own of [true,false]){
   const s=profile(own),p={JSON:{lup_interest:'saved fact'},ACL:{lup_interest:acl},ERRORS:{}};
   if(!own)p.ERRORS.lup_interest='not allowed';
   const field=s.buildProfileGroups(p).flatMap(g=>g.fields).find(f=>f.key==='lup_interest');
   assert.equal(field.visible,own,`${acl}, owner=${own}`);
   assert.equal(field.value,own?'saved fact':undefined);
   assert.equal(s.renderProfileSetting(field),own?'saved fact':'');
   assert.equal(field.acl,acl);
  }
 }
});
test('Owner denials, explicit emptiness and unset enum values remain unlit',()=>{
 const s=profile(true, '');
 for(const p of [
  {JSON:{lup_interest:'stale'},ERRORS:{lup_interest:'not allowed'}},
  {JSON:{lup_interest:'stale'},EMPTY:{lup_interest:true}},
  {JSON:{lup_interest:0}},
  {JSON:{lup_interest:'0'}}
 ]){
  const field=s.buildProfileGroups(p).flatMap(g=>g.fields).find(f=>f.key==='lup_interest');
  assert.equal(field.visible,false);assert.equal(field.value,undefined);
  assert.equal(s.renderProfileSetting(field),'');
 }
 assert.doesNotThrow(()=>s.buildProfileGroups({JSON:{lup_interest:'readable'}}));
});
test('Missing legacy enum placeholders use saved facts only in the owner view',()=>{
 for(const value of [undefined,0,'0']){
  for(const own of [true,false]){
   const s=profile(own),p={JSON:{lup_interest:value}};
   const field=s.buildProfileGroups(p).flatMap(g=>g.fields).find(f=>f.key==='lup_interest');
   assert.equal(field.visible,own);
   assert.equal(field.value,own?'owner default':undefined);
  }
 }
});
test('Explicit server denials and empty markers override saved owner fallbacks',()=>{
 const s=profile(true);
 for(const p of [
  {JSON:{lup_interest:'0'},ERRORS:{lup_interest:'not allowed'}},
  {JSON:{lup_interest:'0'},EMPTY:{lup_interest:true}}
 ]){
  const field=s.buildProfileGroups(p).flatMap(g=>g.fields).find(f=>f.key==='lup_interest');
  assert.equal(field.visible,false);assert.equal(field.value,undefined);
 }
});
test('Visitors never recover private facts from cached owner settings',()=>{
 const s=profile();
 for(const acl of ['acl_noone','acl_hidden']){
  const p={JSON:{lup_interest:'must stay private'},ACL:{lup_interest:acl}};
  const field=s.buildProfileGroups(p).flatMap(g=>g.fields).find(f=>f.key==='lup_interest');
  assert.equal(field.visible,false);assert.equal(field.value,undefined);
  assert.equal(s.renderProfileSetting(field),'');
 }
 const field=s.buildProfileGroups({JSON:{}}).flatMap(g=>g.fields).find(f=>f.key==='lup_interest');
 assert.equal(field.visible,false);assert.equal(field.value,undefined);
});
const packet=(values)=>({read32:()=>values.shift(),hasMore:()=>values.length>0});
test('Unset account basics do not light up as completed profile facts',()=>{
 const s=profile(true);
 s.data.user.gender=()=> 'no_gender';s.data.user.countryId=()=> 'zz';
 const fields=s.buildProfileGroups({JSON:{},ACL:{}}).flatMap(g=>g.fields);
 for(const key of ['gender','country_of_origin']){
  const field=fields.find(f=>f.key===key);
  assert.equal(field.visible,false);assert.equal(field.value,undefined);assert.equal(s.renderProfileSetting(field),'');
 }
});
test('Profile status appears only above the actions, even with an incomplete catalogue',()=>{
 const s=profile(true);
 s.data.profile={JSON:{lup_status:'Am See',lup_city:'Bremen'}};
 s.rebuildProfileGroups();
 const fields=s.data.profileGroups.flatMap(group=>group.fields);
 assert.equal(s.data.profileStatus,'Am See');
 assert.equal(fields.some(f=>f.key==='lup_status'),false);
 assert.equal(fields.find(f=>f.key==='lup_city').value,'Bremen');
});
test('Colour preview uses only a visible six-digit colour',()=>{
 const s=scope();
 setup('js/pages/profile/lup-profile.js','ProfileCtrl',{$scope:s,SettingsSrvc:{CACHE:{User:{color:{}}}}});
 s.data.user=user(2);
 const colour=(value,flags={})=>s.buildProfileGroups({JSON:{color:value},...flags}).flatMap(g=>g.fields).find(f=>f.key==='color');
 assert.equal(colour('#a7BCff').swatch,'#a7BCff');
 for(const flags of [{EMPTY:{color:true}},{ERRORS:{color:'denied'}},{ACL:{color:'acl_noone'}}]){
  assert.equal(colour('#a7bcff',flags).swatch,undefined);
 }
 for(const value of ['#12', ['#a7bcff'], 'red', '#a7bcff;background:none']){
  assert.equal(colour(value).swatch,undefined);
 }
});
function likesSetup(){
 const s=scope(),state={calls:0,fail:false,values:[2,7,3,8,5]},users=new Map([1,2,7,8].map(id=>[id,user(id)]));
 setup('js/pages/likes/lup-likes.js','LikesCtrl',{$scope:s,$routeParams:{id:2},$q:q,UserSrvc:{withUser:async id=>users.get(id)},LikeSrvc:{getLikeList:()=>{state.calls++;return state.fail?Promise.reject('denied'):Promise.resolve(packet(state.values.slice()))}}});
 return {s,state,users};
}
test('Ups coalesce entry events, resolve real portraits, replace refreshes and never store counts on shared users',async()=>{
 const {s,state,users}=likesSetup();const first=s.init();assert.equal(s.init(),first);await first;
 assert.equal(state.calls,1);assert.equal(s.data.totalUps,8);assert.deepEqual(Array.from(s.data.upConnections,c=>c.user.id()),[8,7]);
 assert.equal(users.get(8).likedMe,undefined);assert.equal(s.data.upsLoading,false);
 state.values=[2,7,1];await s.init();assert.equal(s.data.totalUps,1);assert.equal(s.data.upConnections.length,1);
 state.fail=true;await s.init();assert.equal(s.data.upsError,true);assert.equal(s.data.upConnections.length,0);
 state.fail=false;await s.init();assert.equal(s.data.upsError,false);
});
test('Ups reject mismatched/truncated responses and cannot repaint a page after leaving it',async()=>{
 const {s,state}=likesSetup();state.values=[3,7,5];await s.init();assert.equal(s.data.upsError,true);assert.equal(s.data.totalUps,0);
 state.values=[2,7];await s.init();assert.equal(s.data.upsError,true);
 state.values=[2,7,5];const pending=s.init();s.handlers.$destroy();s.data.upConnections=['new page'];await pending;
 assert.deepEqual(s.data.upConnections,['new page']);
});

test('Status und Biografie werden unabhängig aktualisiert, auch beim Leeren', () => {
 const s=scope();
 const settings={CACHE:{LinkUUp:{lup_status:{options:{var:'  Am See  '}}}}};
 setup('js/pages/profile/lup-profile.js','ProfileCtrl',{$scope:s,SettingsSrvc:settings});
 const card={JSON:{about_me:'Kurzprofil',lup_status:'alt'},ERRORS:{}};
 s.data.user=user(1);
 s.syncOwnProfileAbout(card,{name:'lup_status',options:{var:'neuer Status'}});
 assert.equal(card.JSON.about_me,'Kurzprofil');
 assert.equal(s.visibleProfileStatus(card),'Am See');
 settings.CACHE.LinkUUp.lup_status.options.var='';
 assert.equal(s.visibleProfileStatus(card),'');
 settings.CACHE.LinkUUp.lup_status.options.var='neu';
 card.ERRORS.lup_status='denied';
 assert.equal(s.visibleProfileStatus(card),'');
});

test('Beim Profilwechsel werden keine privaten Statuswerte aus dem Cache sichtbar', () => {
 const s=scope(),settings={CACHE:{LinkUUp:{lup_status:{options:{var:'privat'}}}}};
 setup('js/pages/profile/lup-profile.js','ProfileCtrl',{$scope:s,SettingsSrvc:settings});
 s.data.user=user(2); s.data.user.JSON.lup_status='alt';
 const card={JSON:{},canGloballySee:()=>true};
 assert.equal(s.visibleProfileStatus(card),'');
 card.JSON.lup_status='Besuch';
 assert.equal(s.visibleProfileStatus(card),'Besuch');
 for(const acl of ['acl_hidden','acl_noone']){
  card.ACL={lup_status:acl};
  assert.equal(s.visibleProfileStatus(card),'');
 }
 card.ACL={};card.EMPTY={lup_status:true};
 assert.equal(s.visibleProfileStatus(card),'');
 card.EMPTY={};card.canGloballySee=()=>false;
 assert.equal(s.visibleProfileStatus(card),'');
});

test('High Fives unterscheiden Ausfall und leere Liste und ignorieren verspätete Antworten', async () => {
 const s=scope(),u=user(1);
 let n=0,finish;
 setup('js/pages/cuddles/lup-cuddles.js','CuddlesCtrl',{
  $scope:s,$routeParams:{id:1},UserSrvc:{withUser:()=>Promise.resolve(u)},
  CuddleSrvc:{getUserCuddles(){
   if(++n===1)return Promise.reject('offline');
   if(n===2)return Promise.resolve({hasMore:()=>false});
   return new Promise(resolve=>{finish=resolve;});
  }}
 },{GWF_User:{ghost:()=>null},console:{log(){},warn(){}}});
 const loading=s.init();s.init();
 assert.equal(s.data.cuddlesLoading,true);
 await loading;assert.equal(n,1);assert.equal(s.data.cuddlesError,true);
 await s.init();assert.equal(s.data.cuddlesError,false);assert.equal(s.data.cuddlesLoading,false);
 const last=s.init();await Promise.resolve();s.handlers.$destroy();
 s.data.cuddles=['other'];
 finish({hasMore:()=>{throw Error('must not parse')}});await last;
 assert.deepEqual(s.data.cuddles,['other']);
});
