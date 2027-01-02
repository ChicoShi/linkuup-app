const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
  let factory;
  const chain = {
    config() { return this; },
    controller() { return this; },
    directive(name, fn) { if (name === 'lupStatusSpace') factory=fn; return this; }
  };
  const window = {innerWidth:390, ResizeObserver:class {
    constructor(cb) { this.cb=cb; }
    observe(el) { el.observer=this; }
    disconnect() { this.stopped=true; }
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/pages/profile/lup-profile.js'),'utf8'),
    {angular:{module:()=>chain}, window});
  const directive=factory(), owner={id:()=>5};
  function render(extra={}) {
    const data={sessionRevision:1,navigationRevision:7,ownUser:owner,user:{isSelf:()=>true,id:()=>5},
      authenticated:true,profileInfoLoading:true,...extra};
    const node={style:{removeProperty(key){assert.equal(key,'min-height');delete this.minHeight;}}};
    const scope={data,$watch(key,cb){assert.equal(key,'data.profileInfoLoading');this.change=cb;},
      $on(key,cb){assert.equal(key,'$destroy');this.stop=cb;}};
    directive.link(scope,[node]);
    return {data,node,scope,
      finish(ok=true){data.profileInfoLoaded=ok;data.profileInfoLoading=false;scope.change(false);},
      resize(height){node.observer.cb([{contentRect:{height}}]);}};
  }
  return {render,window};
}

test('previous height is provisional and scoped to the same owner, session and width',()=>{
  const {render,window}=fixture();
  const a=render();
  assert.equal(a.node.style.minHeight,undefined);
  a.finish();a.resize(121.5);a.scope.stop();
  assert.equal(a.node.observer.stopped,true);
  for (const change of [{sessionRevision:2},{ownUser:{id:()=>5}},{user:{isSelf:()=>false,id:()=>6}},
      {authenticated:false},{profileInfoLoading:false}]) {
    assert.equal(render(change).node.style.minHeight,undefined);
  }
  window.innerWidth=320;
  assert.equal(render().node.style.minHeight,undefined);
  window.innerWidth=390;
  const b=render();
  assert.equal(b.node.style.minHeight,'121.5px');
  b.finish(false);
  assert.equal(b.node.style.minHeight,undefined);
  const c=render();
  c.finish();c.resize(44);
  assert.equal(c.node.style.minHeight,undefined);
  assert.equal(render().node.style.minHeight,'44px');
});

test('hidden, superseded or destroyed portraits cannot overwrite a valid measurement',()=>{
  const {render,window}=fixture();
  const a=render();
  a.finish();a.resize(122);a.resize(0);
  a.data.navigationRevision++;a.resize(1);
  a.data.navigationRevision--;a.data.sessionRevision++;a.resize(2);
  a.data.sessionRevision--;a.scope.$$destroyed=true;a.scope.stop();a.resize(3);
  assert.equal(render().node.style.minHeight,'122px');
  delete window.ResizeObserver;
  assert.equal(render().node.style.minHeight,undefined);
});
