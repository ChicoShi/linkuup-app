const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/../js/pages/profile/lup-profile.js','utf8');
const block=src.slice(src.indexOf('\t$scope.data.galleryIndex = 0;'),src.indexOf('\t/**\n\t * Delete gallery image.'));
function setup(width=390){
 const on={},moves=[],deleted=[];let resized;
 const track={clientWidth:width,scrollLeft:0,focus(){},addEventListener:(name,f)=>{on[name]=f;},scrollBy:o=>moves.push(o.left)};
 const viewer={open:false,showModal(){this.open=true;},close(){this.open=false;},querySelector:()=>track};
 const scope={data:{galleryImages:['a','b','c','d','e']},$evalAsync:f=>f(),deleteGalleryImage:x=>deleted.push(x)};
 vm.runInNewContext(block,{$scope:scope,document:{getElementById:()=>viewer},window:{matchMedia:()=>({matches:false})},Math,ResizeObserver:class{constructor(f){resized=f;}observe(){}}});
 return {scope,track,viewer,on,moves,deleted,resize:()=>resized()};
}
test('photo three opens as photo three, swiping moves the counter along',()=>{
 const x=setup();x.scope.openGalleryViewer(2);assert.equal(x.viewer.open,true);assert.equal(x.track.scrollLeft,780);assert.equal(x.scope.data.galleryIndex,2);
 x.track.scrollLeft=1170;x.on.scroll();assert.equal(x.scope.data.galleryIndex,3);
});
test('turning the phone keeps photo and counter together',()=>{
 const x=setup();x.scope.openGalleryViewer(2);x.track.scrollLeft=1170;x.on.scroll();
 x.track.clientWidth=844;x.on.scroll();assert.equal(x.scope.data.galleryIndex,3,'the stale offset must not move the counter');
 x.resize();assert.equal(x.track.scrollLeft,3*844);x.on.scroll();assert.equal(x.scope.data.galleryIndex,3);
 x.track.clientWidth=390;x.on.scroll();x.resize();assert.equal(x.track.scrollLeft,1170);assert.equal(x.scope.data.galleryIndex,3);
});
test('arrows move one photo, delete closes the viewer and takes the shown photo',()=>{
 const x=setup();x.scope.openGalleryViewer(1);x.scope.stepGallery(1);x.scope.stepGallery(-1);assert.deepEqual(x.moves,[390,-390]);
 let prevented=0;x.on.keydown({key:'ArrowRight',preventDefault:()=>prevented++});x.on.keydown({key:'a',preventDefault:()=>prevented++});assert.equal(prevented,1);assert.equal(x.moves.length,3);
 x.track.scrollLeft=780;x.on.scroll();x.scope.deleteShownGalleryImage();assert.equal(x.viewer.open,false);assert.deepEqual(x.deleted,['c']);
});
