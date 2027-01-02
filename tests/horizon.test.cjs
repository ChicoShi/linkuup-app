'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const test = require('node:test');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const backend = fs.existsSync(path.join(__dirname, '../thm/lup/UI/tpl/page_html.php'));
const page = read(backend ? 'thm/lup/UI/tpl/page_html.php' : 'index_debug.php');
const initial = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(m => m[1].includes('window.LinkUUpTheme'))[1];
const legacy = backend ? 'linkuup.backend.theme' : 'linkuup.app.theme';
const mode = backend ? 'lupTheme' : 'theme';
function mount({host, blocked, values={}, cookie='', motion=false, fail=false}={}) {
    const changes = [], handlers = {}, attributes = {}, classes = new Set();
    if (backend) classes.add('lup-backend-ui');
    const root = {lang:'de', dataset:{}, style:{setProperty(){},removeProperty(){}},
        classList:{contains:c=>classes.has(c),add:c=>classes.add(c),remove:c=>classes.delete(c)}};
    const control = {setAttribute:(k,v)=>attributes[k]=v, classList:{add(){}},
        animate:()=>({cancel(){}}), querySelector:()=>control, remove(){}};
    const on = (name, fn) => {handlers[name]=fn;};
    const document = {documentElement:root, querySelector(){}, addEventListener:on,
        createElement:()=>control, body:{append(){}},
        get cookie(){if (blocked) throw Error();return cookie;},
        set cookie(value){if (blocked) throw Error();changes.push(value);cookie=value.split(';')[0];}};
    let element;
    const context = {
        location:{protocol:'https:',hostname:host||((backend?'backend':'app')+'.www.linkuup.de')},
        document, innerWidth:400, innerHeight:810, HTMLElement:class{replaceChildren(){}},
        matchMedia:()=>({matches:!motion}), addEventListener:on,
        customElements:{get(){},define(_,cls){element=new cls();}},
        localStorage:{getItem(k){if (blocked) throw Error();return values[k];},
            setItem(k,v){if (blocked) throw Error();values[k]=v;}}
    };
    if (fail) {
        control.getBoundingClientRect=()=>({left:0,top:0,width:56,height:22});
        document.startViewTransition=()=>{throw Error('capture unavailable');};
    }
    context.window = context;
    vm.createContext(context);
    vm.runInContext(initial,context);
    const first = root.dataset[mode];
    vm.runInContext(read('js/lup-horizon.js'),context);
    if (backend) context.LinkUUpSky.mount(control, 'de');
    else element.connectedCallback();
    return {get mode(){return root.dataset[mode];},first,changes,attributes,classes,handlers,
        toggle:()=>control.onclick(), revisit(value){cookie=value;handlers.pageshow({persisted:true});}};
}
test('first paint honours existing preference, ignores invalid data and does not write',()=>{
    const ui=mount({values:{[legacy]:'light'},cookie:'linkuup_theme=darkish'});
    assert.equal(ui.first,'light');
    assert.equal(ui.mode,'light');
    assert.equal(ui.attributes['aria-checked'],'false');
    assert.equal(ui.changes.length,0);
});
test('sibling host preference wins at first paint and again on return without echo',()=>{
    const values={[legacy]:'light'};
    const ui=mount({values,cookie:'other=x; linkuup_theme=dark; a=b'});
    assert.equal(ui.first,'dark');
    ui.toggle();
    assert.equal(ui.mode,'light');
    assert.equal(values['linkuup.theme'],'light');
    assert.match(ui.changes[0],/^linkuup_theme=light; Domain=www\.linkuup\.de; Path=\/; Max-Age=\d+; Secure; SameSite=Lax$/);
    ui.revisit('linkuup_theme=dark');
    assert.equal(ui.mode,'dark');
    assert.equal(ui.changes.length,1);
});
test('custom host keeps its own preference and ignores unrelated origin cookies',()=>{
    const values={};
    const ui=mount({host:'app.www.linkuup.de.example.org',values,cookie:'linkuup_theme=light'});
    assert.equal(ui.mode,'dark');
    ui.toggle();
    assert.deepEqual(ui.changes,[]);
    values['linkuup.theme']='dark';
    ui.handlers.storage({key:'linkuup.theme'});
    assert.equal(ui.mode,'dark');
});
test('blocked storage and a failed snapshot still leave a usable switch',()=>{
    const ui=mount({blocked:true,motion:true,fail:true});
    ui.toggle(); ui.handlers.focus();
    assert.equal(ui.mode,'light');
    assert.equal(ui.attributes['aria-checked'],'false');
    assert.ok(!ui.classes.has('lup-turning'));
    ui.toggle();
    assert.equal(ui.mode,'dark');
});
