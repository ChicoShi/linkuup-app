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
function mount({host, blocked, readOnly, values={}, cookie='', motion=false, fail=false}={}) {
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
        set cookie(value){if (blocked) throw Error();if(readOnly) return;changes.push(value);cookie=value.split(';')[0];}};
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
    const tone = root.dataset.lupAccent;
    vm.runInContext(read('js/lup-horizon.js'),context);
    if (backend) context.LinkUUpSky.mount(control, 'de');
    else element.connectedCallback();
    return {get mode(){return root.dataset[mode];},first,tone,accent:context.LinkUUpAccent,
        get current(){return root.dataset.lupAccent;},changes,attributes,classes,handlers,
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

test('explicit device colour is independent of mode and may be reset to Mix',()=>{
    const values={'lup.ui.accent.v1':'sunset'};
    const ui=mount({values,cookie:'x=y; linkuup_accent=iris; linkuup_theme=light'});
    assert.equal(ui.tone,'iris');
    const seen=[];
    const off=ui.accent.subscribe((value,temporary)=>seen.push([value,temporary]));
    ui.revisit('linkuup_theme=light; linkuup_accent=mint');
    assert.equal(ui.current,'mint');
    ui.handlers.focus();
    off();
    ui.revisit('linkuup_accent=auto');
    assert.equal(ui.current,undefined);
    assert.deepEqual(seen,[['iris',false],['mint',false]]);
    assert.equal(ui.mode,'light');
    assert.deepEqual(ui.changes,[]);
    ui.accent.choose('iris');
    assert.equal(ui.changes.length,backend?0:1);
    if (!backend) {
        assert.match(ui.changes[0],/^linkuup_accent=iris; Domain=www\.linkuup\.de; Path=\/; Max-Age=15552000; Secure; SameSite=Lax$/);
        assert.equal(values['lup.ui.accent.v1'],'iris');
        ui.accent.choose('auto');
        assert.equal(ui.current,undefined);
        assert.match(ui.changes[1],/^linkuup_accent=auto;/);
    }
});
test('unknown tones, lookalike domains and storage failures are isolated',()=>{
    const values={'lup.ui.accent.v1':'mint'};
    const ui=mount({values,host:'app.www.linkuup.de.invalid',cookie:'linkuup_accent=sunset'});
    assert.equal(ui.tone,'mint');
    values['lup.ui.accent.v1']='iris';
    ui.handlers.storage({key:'lup.ui.accent.v1'});
    assert.equal(ui.current,'iris');
    ui.accent.choose('iris; Domain=invalid');
    ui.accent.choose('sunset');
    assert.deepEqual(ui.changes,[]);
    assert.equal(ui.current,backend?'iris':'sunset');
    const blocked=mount({blocked:true});
    blocked.accent.choose('iris');
    blocked.handlers.focus();
    assert.equal(blocked.current,backend?undefined:'iris');
    assert.equal(mount({cookie:'linkuup_accent=sunsetX'}).tone,undefined);
});

test('read-only cookies cannot undo a choice on focus or claim a cross-host update',()=>{
    const ui=mount({readOnly:true,cookie:'linkuup_theme=dark; linkuup_accent=iris'});
    ui.toggle();
    ui.handlers.focus();
    assert.equal(ui.mode,'light');
    if (!backend) {
        const flags=[];
        ui.accent.subscribe((tone,temp,shared)=>flags.push([tone,temp,shared]));
        ui.accent.choose('mint');
        ui.handlers.focus();
        assert.equal(ui.current,'mint');
        assert.deepEqual(flags,[['iris',false,true],['mint',true,false]]);
        const local=mount({readOnly:true});
        local.accent.subscribe((tone,temp,shared)=>flags.push([tone,temp,shared]));
        local.accent.choose('sunset');
        assert.deepEqual(flags.pop(),['sunset',false,false]);
    }
});

if (!backend) test('all device accents survive the next first paint, independent of the public profile', () => {
    const values = {};
    const host = 'app.localhost';
    const ui = mount({values, host});
    const tones = ['auto', 'mint', 'sunset', 'iris', 'azure', 'honey', 'berry', 'forest'];
    assert.deepEqual([...ui.accent.tones], tones);
    for (const id of [...tones.slice(1), 'auto']) {
        const attr = id === 'auto' ? undefined : id;
        ui.accent.choose(id);
        assert.equal(ui.current, attr);
        assert.equal(mount({values, host}).tone, attr);
        assert.equal(mount({cookie:'linkuup_accent=' + id}).tone, attr);
    }
    assert.equal(mount({cookie:'linkuup_accent=forest2'}).tone, undefined);
    for (const lang of ['de', 'en', 'ko']) {
        const strings = JSON.parse(read('locale/locale-' + lang + '.json'));
        const labels = tones.map(id => strings['UI_TONE_' + id]);
        assert.ok(labels.every(label => label?.trim()));
        assert.equal(new Set(labels).size, tones.length);
    }
});
