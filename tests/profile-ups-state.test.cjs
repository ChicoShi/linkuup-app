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
 deps.FriendSrvc ||= {};
 deps.FriendSrvc.needsCheck = function(user) {return !!this.unconfirmed?.[user.id()];};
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
test('About excludes the colour preference without mutating profile data or the chosen border',()=>{
 for (const own of [true,false]) {
  const s=scope(), settings={User:{color:{options:{var:'#d99566'}},gender:{},country_of_origin:{}}};
  setup('js/pages/profile/lup-profile.js','ProfileCtrl',{$scope:s,SettingsSrvc:{CACHE:settings,setting:()=>null},RenderSrvc:{renderClass:(_,value)=>value}});
  s.data.user=user(own?1:2);
  for (const color of ['#a7BCff',123456,'#12',null]) {
   const profile={JSON:{color,gender:'female',country_of_origin:'de',lup_height:1.75}};
   const facts=s.buildProfileGroups(profile).flatMap(g=>g.fields);
   assert.equal(facts.some(f=>f.key==='color'),false);
   assert.equal(facts.find(f=>f.key==='gender').value,'female');
   assert.equal(facts.find(f=>f.key==='country_of_origin').value,'de');
   assert.equal(profile.JSON.color,color);
   assert.equal(settings.User.color.options.var,'#d99566');
  }
  assert.equal(s.profileRoleStyle({JSON:{profile_color:'#a7BCff'}}).borderColor,'#a7BCff');
  assert.equal(s.profileRoleStyle({JSON:{profile_color:'#a7BCff;background:none'}}).borderColor,undefined);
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

test('Statuseditor setzt eine aktive, passende Mitgliedssitzung und geladene Profildaten voraus', () => {
 const s=scope(), settings={CACHE:{LinkUUp:{lup_status:{type:'String'}}}}, paths=[];
 setup('js/pages/profile/lup-profile.js','ProfileCtrl',{$scope:s,SettingsSrvc:settings,$location:{path:p=>paths.push(p)}});
 const member=id=>({...user(id),isMember:()=>true});
 const own={authenticated:true,user:member(1),ownUser:member(1),profileInfoLoaded:true,profileInfoError:false,profile:{JSON:{}}};
 for (const change of [
  {authenticated:false},{user:member(2)},{ownUser:member(2)},{ownUser:null},{user:null},
  {ownUser:{...user(1),isMember:()=>false}},{profileInfoLoaded:false},{profileInfoError:true},
  {profile:{ERRORS:{lup_status:'denied'}}}
 ]) {
  s.data={...own,...change};
  assert.equal(s.canEditProfileStatus(),false);
  s.openProfileSettings(null,'lup_status');
  assert.equal(settings.focusField,undefined);
  assert.deepEqual(paths,[]);
 }
 s.data={...own,profile:{EMPTY:{lup_status:true},ACL:{lup_status:'acl_noone'}}};
 for (const setting of [null,{type:'String',writeable:false},{}]) {
  settings.CACHE.LinkUUp.lup_status=setting;
  assert.equal(s.canEditProfileStatus(),false);
  s.openProfileSettings(null,'lup_status');
  assert.deepEqual(paths,[]);
 }
 settings.CACHE.LinkUUp.lup_status={type:'String'};
 assert.equal(s.canEditProfileStatus(),true);
 s.openProfileSettings(null,'lup_status');
 assert.equal(settings.focusField,'lup_status');
 assert.deepEqual(paths,['/settings']);
});

test('Profil behält VIP, Team und Gast auch ohne persönliche Profilfarbe',()=>{
 const s=profile();
 for(const role of ['PROFILE_ROLE_VIP','PROFILE_ROLE_CREW','PROFILE_ROLE_BOSS','PROFILE_ROLE_STAFF','PROFILE_ROLE_ADMIN','PROFILE_ROLE_GUEST']){
  assert.equal(s.profileRole({JSON:{lup_role:role}}),role);
 }
 assert.equal(s.profileRole({JSON:{},isVIP:()=>true}),'PROFILE_ROLE_VIP');
 assert.equal(s.profileRole({JSON:{},isVIP:()=>false,isGuest:()=>true}),'PROFILE_ROLE_GUEST');
 assert.equal(s.profileRole({JSON:{},isVIP:()=>false,isGuest:()=>false}),'PROFILE_ROLE_MEMBER');
});

test('Profilsymbole wechseln mit dem Freundschaftsstatus und verwenden ausschließlich lokale Pfade',()=>{
 let icon;
 const chain={config:()=>chain,controller:()=>chain,directive(name,factory){
  if(name==='lupProfileIcon')icon=factory();
  return chain;
 }};
 vm.runInNewContext(fs.readFileSync(path.join(root,'js/pages/profile/lup-profile.js'),'utf8'),{angular:{module:()=>chain}});
 let observe, pathData;
 icon.link({},[{querySelector:()=>({setAttribute(_,d){pathData=d;}})}],{$observe(_,fn){observe=fn;}});
 const draw=name=>{observe(name);return pathData;};
 const fallback=draw('tune');
 assert.equal(draw('__proto__'),fallback);
 assert.equal(draw('https://invalid.example/icon.svg'),fallback);
 const s=profile(true);
 const friends=draw(s.profileFriendActionIcon());
 s.data.user={...user(2),isFriend:()=>false};
 const add=draw(s.profileFriendActionIcon());
 s.data.user.JSON.relation_pending=true;
 const wait=draw(s.profileFriendActionIcon());
 s.data.user.JSON.relation_incoming=true;
 const inbox=draw(s.profileFriendActionIcon());
 assert.equal(s.profileFriendActionKey(),'PROFILE_ACTION_ACCEPT_FRIEND_REQUEST');
 const symbols=[friends,add,wait,inbox,draw('place'),draw('heart'),draw('highfive'),draw('chat'),draw('gallery')];
 assert.equal(new Set(symbols).size,symbols.length);
 s.data.user=user(1);
 const fields=s.buildProfileGroups({JSON:{}}).flatMap(group=>group.fields);
 assert.equal(fields.length,13);
 for (const data of [...symbols,...fields.map(field=>draw(s.profileFieldIcon(field.key)))]) {
  assert.notEqual(data,fallback);
  assert.match(data,/^[Mm][MmVvHhLlAaCcSsQqTtZz.\s0-9,-]+$/);
 }
});

test('Profilgesten trennen Tippen, Ziehen, Abbruch, Wischen und Tastatur',()=>{
 let directive;
 const delayed=[], calls=[], events={};
 const chain={config:()=>chain,controller:()=>chain,directive(name,factory){
  if(name==='lupPullAction')directive=factory(fn=>delayed.push(fn));
  return chain;
 }};
 vm.runInNewContext(fs.readFileSync(path.join(root,'js/pages/profile/lup-profile.js'),'utf8'),
  {angular:{module:()=>chain},window:{PointerEvent:class {}}});
 const element={0:{focus(){}, setPointerCapture(){}},css(){},toggleClass(){},addClass(){},removeClass(){},
  on(names,fn){for(const name of names.split(' '))events[name]=fn;}};
 directive.link({data:{},$applyAsync:fn=>fn(),$eval:cmd=>calls.push(cmd),$on(){}},
  element,{lupPullOpen:'tap',lupPullAction:'pull'});
 function event(type,x,y,detail=0) {
  events[type]({type,clientX:x,clientY:y,detail,pointerId:1,button:0,preventDefault(){},stopPropagation(){}});
 }
 for(const [x,y,release,expected] of [
  [2,3,'pointerup',['tap']],[0,26,'pointerup',['pull']],[0,22,'pointerup',[]],
  [0,-19,'pointerup',[]],[37,28,'pointerup',[]],[0,31,'pointercancel',[]],[0,30,'lostpointercapture',[]]
 ]){
  event('pointerdown',0,0);
  event('pointermove',x,y);
  event(release,x,y);
  event('click',x,y,1);
  delayed.splice(0).forEach(fn=>fn());
  event('click',x,y,1);
  assert.deepEqual(calls.splice(0),expected);
 }
 event('click',0,0);
 assert.deepEqual(calls,['tap']);
});

test('Up-Dienst trennt echte Bestätigung, Ablehnung, veraltete Sitzung und Zählerfehler',async()=>{
 let service, failed=false, refresh=0, errors=0;
 class Message {cmd(id){assert.equal(id,0x1130);return this;} sync(){return this;} write32(id){assert.equal(id,2);return this;}}
 const chain={service(name,ctor){service=ctor;}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'js/service/lup-like-service.js'),'utf8'),
  {angular:{module:()=>chain,noop(){}},GWS_Message:Message,console:{log(){}}});
 const likes={};
 service.call(likes,{sendBinary:()=>failed?Promise.reject('offline'):Promise.resolve({readCmd:()=>0x1130})},
  {withUser(){refresh++;return Promise.reject('offline');}},{websocketMaybeJSONError(){errors++;}});
 assert.equal(await likes.likeUser(user(2),()=>false),false);
 assert.equal(await likes.likeUser(user(2),()=>true),true);
 assert.equal(likes.likedUser(2, {readCmd:()=>0x1131}),false);
 assert.equal(likes.likedUser(2, {readCmd:()=>0x1130, TRUNCATED:true}),false);
 failed=true;
 assert.equal(await likes.likeUser(user(2),()=>false),false);
 assert.equal(await likes.likeUser(user(2)),false);
 assert.deepEqual([refresh,errors],[1,1]);
});

test('Unklare Freundschaftsantwort erlaubt nur eine Statusprüfung am Profil', async () => {
 const s=profile();
 let checks=0;
 s.FriendSrvc.unconfirmed={2:true};
 s.FriendSrvc.checkStatus=async user=>{assert.equal(user.id(),2);checks++;};
 assert.equal(s.profileFriendActionKey(),'FRIEND_UNCONFIRMED');
 await s.profileOpenFriends();
 s.FriendSrvc.busy={2:true};
 await s.profilePullFriends();
 assert.equal(checks,1);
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

test('only the first matching self profile can reuse a verified startup response', async () => {
 for(const [event,id,source,reused] of [
  ['lup-inited',1,'current',true],['lup-inited',1,'previous',false],
  ['lup-inited',2,'current',false],['lup-inited',1,'missing',false],
  ['$viewContentLoaded',1,'current',false]
 ]){
  const s=scope(), owner=user(1), reads=[], rendered=[];
  const UserSrvc={withUser:async id=>{reads.push(id);return user(id)}};
  setup('js/pages/profile/lup-profile.js','ProfileCtrl',{$scope:s,$routeParams:{id},UserSrvc},
    {window:{GWF_USER:owner,LUP_CONFIG:{server:'http://localhost/',cors:'local'}}});
  s.loadedUser=person=>rendered.push(person);
  await s.handlers[event]({name:event},source==='current'?owner:source==='previous'?user(1):undefined);
  await s.init();
  assert.deepEqual(reads,reused?[]:[id]);
  assert.equal(rendered.length,1);
  assert.equal(rendered[0].id(),id);
  assert.equal(rendered[0]===owner,reused);
 }
});

test('Lichtzug gehört nur zur aktuellen Geste und überlebt keinen Seitenwechsel',()=>{
 let directive;
 const jobs=[], calls=[];
 function timeout(fn,delay){const job={fn,delay,cancelled:false};jobs.push(job);return job;}
 timeout.cancel=job=>{job.cancelled=true;};
 const chain={config:()=>chain,controller:()=>chain,directive(name,factory){
  if(name==='lupPullAction')directive=factory(timeout);return chain;
 }};
 vm.runInNewContext(fs.readFileSync(path.join(root,'js/pages/profile/lup-profile.js'),'utf8'),
  {angular:{module:()=>chain},window:{PointerEvent:class {}}});
 function tile(name){
  const events={},css={},classes=new Set();
  const element={0:{focus(){},setPointerCapture(){}},css(k,v){css[k]=v;},
   toggleClass(k,v){v?classes.add(k):classes.delete(k);},
   addClass(k){classes.add(k);},removeClass(k){k.split(' ').forEach(c=>classes.delete(c));},
   on(keys,f){keys.split(' ').forEach(k=>events[k]=f);},
   off(keys){keys.split(' ').forEach(k=>delete events[k]);}};
  directive.link({$applyAsync:fn=>fn(),$eval:f=>calls.push(f),$on(k,f){events[k]=f;}},
   element,{lupPullOpen:name+'-open',lupPullAction:name+'-pull'});
  return {events,css,classes,emit(type,y=0,id=1){events[type]({type,clientX:0,clientY:y,
   pointerId:id,detail:0,button:0,preventDefault(){},stopPropagation(){}});}};
 }
 const a=tile('a'),b=tile('b');
 a.emit('pointerdown');
 for(const dy of [0,10.5,21,31.5,42,60,26]){
  a.emit('pointermove',dy);
  assert.equal(Number(a.css['--pull-distance']),Math.min(dy,42));
 }
 a.emit('pointerup',26);
 assert.equal(a.css['--lup-release-distance'],'26');
 assert.ok(a.classes.has('is-released'));
 const first=jobs.find(j=>j.delay===460);
 b.emit('pointerdown');b.emit('pointermove',21);
 a.emit('pointerdown');a.emit('pointermove',31.5);
 assert.equal(first.cancelled,true);
 // Auch ein schon eingereihter alter Callback ist wirkungslos.
 first.fn();
 assert.equal(a.css['--pull-distance'],'31.5');
 assert.equal(b.css['--pull-distance'],'21');
 a.emit('pointercancel',33,99);
 assert.equal(a.css['--pull-distance'],'31.5');
 a.emit('pointercancel',31.5);
 assert.equal(a.css['--pull-distance'],'0');
 assert.equal(b.css['--pull-distance'],'21');
 b.emit('pointerup',25.99);
 assert.ok(b.classes.has('is-relaxing'));
 assert.ok(!b.classes.has('is-released'));
 assert.ok(!a.classes.has('is-relaxing'));
 b.emit('pointerdown');b.emit('pointermove',21);
 assert.ok(!b.classes.has('is-relaxing'));
 b.emit('pointercancel',21);
 assert.ok(!b.classes.has('is-relaxing'));
 assert.deepEqual(calls,['a-pull']);
 a.emit('pointerdown');a.emit('pointerup',42);
 const last=jobs.filter(j=>j.delay===460).at(-1);
 a.events.$destroy();
 assert.ok(last.cancelled);
 assert.equal(a.events.pointerdown,undefined);
 assert.ok(!a.classes.has('is-released'));
 last.fn();
 assert.equal(a.css['--pull-distance'],'0');
 b.emit('pointerdown');b.emit('pointerup',26);
 jobs.at(-2).fn();
 assert.ok(!b.classes.has('is-released'));
 assert.equal(b.css['--pull-distance'],'0');
 assert.deepEqual(calls,['a-pull','a-pull','b-pull']);
});

test('Über mich bleibt im Online-Tab, Profilkopf und Fakten sind davon unabhängig', () => {
 const template = name => fs.readFileSync(path.join(root, 'js/pages', name), 'utf8');
 const info = template('profile/lup-profile-information.html');
 assert.doesNotMatch(info, /profileBio|profile-about-me|about_me|displayAbout/);
 assert.match(info, /data\.profileGroups/);
 const visitors = template('location/html/lup-location-visitors.html');
 assert.match(visitors, /<\/strong>\s*<small class="guest-bio"[^>]+ng-bind="visitorBios\[user\.id\(\)\]"/);
 for (const own of [true,false]) {
  const s=scope(), settings={About:{about_me:{},lup_interest:{}},LinkUUp:{lup_status:{}}};
  setup('js/pages/profile/lup-profile.js','ProfileCtrl',{$scope:s,SettingsSrvc:{CACHE:settings,setting:()=>null}});
  s.data.user=user(own?1:2);
  for (const status of ['','Treffen im Park','Bin unterwegs']) {
   const values=Object.freeze({about_me:'Treffen im Park',lup_status:status,lup_interest:'Kino'});
   s.data.profile={JSON:values,canGloballySee:()=>true};
   s.rebuildProfileGroups();
   assert.equal(s.data.profileStatus,status);
   const fields=s.data.profileGroups.flatMap(group=>group.fields);
   assert.equal(fields.some(f=>f.key==='about_me'),false);
   assert.equal(fields.find(f=>f.key==='lup_interest').value,'Kino');
  }
 }
});
