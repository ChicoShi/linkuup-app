'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const page = read('index_debug.php');

function boot(started = false) {
  const handlers = {}, events = [];
  const help = {hidden:true, querySelector() {return {addEventListener(k,fn) {handlers[k]=fn;}};}};
  const document = {getElementById:()=>help, body:{
    hasAttribute:()=>!started,
    replaceChildren(node) {assert.equal(node,help);events.push('isolated');},
    removeAttribute(k) {events.push(k);}
  }};
  const window = {addEventListener(k,fn){handlers[k]=fn;}};
  const source = page.match(/<script id="lup-start-guard">([\s\S]*?)<\/script>/);
  assert.ok(source);
  vm.runInNewContext(source[1], {document,window,setTimeout:fn=>fn(),location:{reload(){events.push('reload');}}});
  return {handlers,events,help};
}
test('failure isolates the start notice before lifting the cloak, reload only on click',()=>{
  const {handlers,events,help} = boot();
  handlers.DOMContentLoaded();
  assert.equal(help.hidden,false);
  assert.deepEqual(events,['isolated','ng-cloak']);
  handlers.click();
  assert.equal(events.at(-1),'reload');
});
test('successful boot never exposes or activates the retry control',()=>{
  const {handlers,events,help}=boot(true);
  handlers.DOMContentLoaded();
  assert.equal(help.hidden,true);
  assert.deepEqual(events,[]);
  assert.equal(handlers.click,undefined);
});
test('startup texts are available without the translation service',()=>{
  for (const lang of ['de','en','ko']) {
    const locale=JSON.parse(read('locale/locale-'+lang+'.json'));
    for (const key of ['START_FAILED','START_RETRY','START_JS_REQUIRED']) assert.ok(locale[key]);
  }
});
