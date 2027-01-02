const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const summary = require('../js/model/lup-course-summary.js');
const controller = fs.readFileSync(require.resolve('../js/pages/course/lup-course.js'), 'utf8');

function fixture(rows, room = id => ({
 id: () => id, name: () => 'Eckcafé', category: () => id === 1 ? 5 : 3
})) {
 const scope = {data:{authenticated:true}, $on(){}};
 const chain = {config(){return this;}, controller(_, ctor) {
  ctor(scope, {id:5}, {all:promises=>Promise.all(promises)},
   {withUser:async()=>({id:()=>5})},
   {getCourse:async()=>rows && ({
    INDEX:0, LENGTH:rows.length*4,
    read32(){this.INDEX+=4;return rows[this.INDEX/4-1];},
    hasMore(){return this.INDEX<this.LENGTH;}
   })},
   {withRoom:async id=>room(id)});
 }};
 vm.runInNewContext(controller, {angular:{module:()=>chain}, window:{LupCourseSummary:summary}});
 return scope;
}

test('Equal names remain separate. Counters and order reflect the active filter.', async()=>{
 const s=fixture([1,6,100,2,3,200,3,1,300]);
 await s.loadCourses();
 assert.equal(s.journey.items.length,3);
 assert.equal(s.journey.visibleVisits,10);
 s.selectJourneyFilter('bars');
 assert.equal(s.journey.items.length,2);
 assert.equal(s.journey.visibleVisits,4);
 assert.equal(s.journey.items[0].roomId,2);
 s.selectJourneyOrder('recent');
 assert.equal(s.journey.items[0].roomId,3);
 assert.equal(s.journey.visibleVisits,4);
 s.selectJourneyFilter('all');
 assert.equal(s.journey.visibleVisits,10);
 assert.equal(s.journey.items[0].roomId,3);
});

test('Duplicate aggregates and missing responses are errors, an empty reply is valid.', async()=>{
 for(const rows of [[4,2,100,4,2,100],null,[]]) {
  const s=fixture(rows);
  await s.loadCourses();
  assert.equal(s.data.courseError,rows===null||rows.length>0);
  assert.equal(s.data.courseLoading,false);
  assert.equal(s.journey.visibleVisits,0);
 }
});

test('A mismatched room cannot display another name or open another place.', async()=>{
 const s=fixture([1,2,300],()=>({id:()=>2,category:()=>3,name:()=>'Fremder Ort'}));
 s.gotoRoom=()=>assert.fail('wrong room opened');
 await s.loadCourses();
 assert.equal(s.journey.items[0].room,null);
 assert.equal(s.journey.visibleVisits,2);
 s.openJourneyRoom(s.journey.items[0]);
 s.selectJourneyFilter('bars');
 assert.equal(s.journey.visibleVisits,0);
 assert.equal(s.journey.items.length,0);
});

test('The visible peak follows the selected places, not recency or the featured bar.', async()=>{
 const s=fixture([1,12,100,2,6,300,3,6,400]);
 await s.loadCourses();
 const peaks=()=>s.journey.items.filter(v=>v.visit_count===s.journey.maxVisits).map(v=>v.roomId);
 assert.deepEqual(Array.from(peaks()),[1]);
 s.selectJourneyOrder('recent');
 assert.equal(s.journey.items[0].roomId,3);
 assert.deepEqual(Array.from(peaks()),[1]);
 s.selectJourneyFilter('bars');
 assert.deepEqual(Array.from(peaks()),[3,2]);
 assert.equal(s.journey.visibleVisits,12);
 s.selectJourneyFilter('all');
 assert.equal(s.journey.visibleVisits,24);
 assert.equal(s.journey.maxVisits,12);
});

test('Unavailable rooms keep their counts only in all places, with a safe empty scale.', async()=>{
 const s=fixture([1,1,100,2,12,200],id=>id===2?null:{id:()=>1,category:()=>5});
 await s.loadCourses();
 assert.equal(s.journey.maxVisits,12);
 assert.equal(s.journey.visibleVisits,13);
 s.selectJourneyFilter('bars');
 assert.equal(s.journey.maxVisits,0);
 assert.equal(s.journey.visibleVisits,0);
});
