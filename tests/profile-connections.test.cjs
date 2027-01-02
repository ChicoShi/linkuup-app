const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function history(page, words, resolve) {
  const handlers = {}, calls = [];
  const scope = {data:{authenticated:true, navigationRevision:1, sessionRevision:1}, $on(event, fn) {handlers[event]=fn;}};
  let controller;
  const module = {config(){return this;}, controller(name, ctor){controller=ctor;}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','js','pages',page,'lup-'+page+'.js'),'utf8'),
    {angular:{module:()=>module}});
  const user = id => ({id:()=>id, isSelf:()=>Number(id)===1});
  const read = async () => {
    const data = words.slice();
    return {read32(){if (!data.length) {this.TRUNCATED=true;return 0;} return data.shift();},hasMore:()=>!!data.length};
  };
  const services = {
    $scope:scope,$routeParams:{id:'1'},$q:{all:values=>Promise.all(values)},
    UserSrvc:{withUser:async id=>{calls.push(Number(id));return resolve && Number(id)!==1?resolve(id,user):user(id);}},
    LikeSrvc:{getLikeList:read},CuddleSrvc:{getUserCuddles:read},
  };
  controller(...controller.toString().match(/function\(([^)]*)\)/)[1].split(',').map(p=>services[p.trim()]));
  return {scope,data:scope.data,calls,handlers};
}

test('Ups show the exact received total including zero, without a synthetic progress score', async () => {
  for(const count of [0,1,5,20,21,1000000,4294967295]) {
    const {scope,data}=history('likes', count ? [1,2,count] : [1]);
    await scope.init();
    assert.equal(data.totalUps,count);
    assert.equal(data.upsProgress,undefined);
    assert.equal(data.upConnections.length,count?1:0);
    if(count) {
      assert.equal(data.upConnections[0].count,count);
      assert.equal(data.upConnections[0].leader,false);
    }
  }
});

test('Equally frequent contributors share the top marker, row shares add up to 100%', async () => {
  const {scope,data}=history('likes',[1,4,2,2,4,3,4]);
  await scope.init();
  assert.equal(data.totalUps,10);
  assert.deepEqual(Array.from(data.upConnections,c=>[c.user.id(),c.count,c.share,c.leader]),
    [[2,4,40,true],[3,4,40,true],[4,2,20,false]]);
});

test('High Five dates keep server order and resolve each partner once', async () => {
  const {scope,data,calls}=history('cuddles',[3,1757116800,2,1757030400,3,1756944000]);
  await scope.init();
  assert.deepEqual(calls,[1,2,3]);
  assert.deepEqual(Array.from(data.cuddles,c=>[c.partner.id(),c.day,c.count]),
    [[3,1757116800000,2],[2,1757030400000,1],[3,1756944000000,2]]);
});

for(const page of ['likes','cuddles']) {
  const ups=page==='likes', dataKey=ups?'upConnections':'cuddles', errorKey=ups?'upsError':'cuddlesError';
  const words=ups?[1,2,1]:[2,1757116800];
  test(page+': incomplete frame and wrong user cause no partial success', async () => {
    for(const sample of [history(page,words.slice(0,-1)),history(page,words,(_id,user)=>user(9))]) {
      await sample.scope.init();
      assert.equal(sample.data[errorKey],true);
      assert.equal(sample.data[dataKey].length,0);
    }
  });
  test(page+': delayed partner must not redraw a new session or A → B → A', async () => {
    for(const key of ['sessionRevision','navigationRevision']){
      let resume, started;
      const wait=new Promise(resolve=>started=resolve);
      const {scope,data}=history(page,words,(id,user)=>new Promise(resolve=>{
        resume=()=>resolve(user(id));started();
      }));
      const finished=scope.init();
      await wait;
      data[key]+=2;
      data[dataKey]=['new'];
      resume();
      await finished;
      assert.deepEqual(data[dataKey],['new']);
    }
  });
}

test('Duplicate sender or confirmed pair/day is unavailable, never twice the total', async () => {
  const likes=history('likes',[1,2,4,2,4]);
  const encounters=history('cuddles',[2,1757116800,2,1757116800]);
  await Promise.all([likes.scope.init(),encounters.scope.init()]);
  assert.equal(likes.data.upsError,true);
  assert.equal(likes.data.totalUps,0);
  assert.equal(encounters.data.cuddlesError,true);
  assert.equal(encounters.data.cuddles.length,0);
});
