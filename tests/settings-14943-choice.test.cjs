const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const flush = () => new Promise(resolve => setImmediate(resolve));
const noop = () => {};
const choices = ['acl_all', 'acl_guests', 'acl_members', 'acl_friend_friends', 'acl_friends', 'acl_noone'];

function setup() {
    const calls = [], errors = [], events = {}, controllers = {};
    const field = {name:'lup_city', module:'LinkUUp', value:'A', initialValue:'A',
        acl:'acl_members', initialACL:'acl_members', options:{}};
    const profile = {name:'profile_visibility', module:'User', value:'acl_members',
        initialValue:'acl_members', acl:null, initialACL:null,
        options:{var:'acl_members', enumValues:[...choices, 'acl_hidden']}};
    const scope = {data:{profileVisibility:profile}, $watch:noop, $on:(name, fn) => events[name] = fn,
        $evalAsync:fn => fn(), catchUnknown:error => { throw error; }};
    const dialog = {isConnected:true, showModal() { this.open = true; }, close() { this.open = false; }, querySelector:() => null};
    const trigger = {isConnected:true, focus() { this.focused = true; }};
    const settings = {
        setting:() => profile,
        changeSetting(setting, value, acl, only) {
            return new Promise((resolve, reject) => calls.push({setting, value, acl, only, resolve, reject}));
        }
    };
    const module = {config() { return this; }, controller(name, ctor) { controllers[name] = ctor; }};
    vm.runInNewContext(fs.readFileSync(__dirname + '/../js/pages/settings/lup-settings.js', 'utf8'),
        {angular:{module:() => module}, document:{getElementById:() => dialog}});
    controllers.SettingsCtrl(scope, {}, {}, {}, settings, {}, {options:() => []}, {},
        {showError:error => errors.push(error)}, fn => fn());
    const open = (item=field, kind='field') => scope.openChoice(item, kind, {currentTarget:trigger});
    const choose = value => scope.chooseOption(scope.choice.options.find(o => o.value === value));
    return {scope, calls, errors, profile, field, dialog, trigger, events, open, choose};
}

test('Feldsichtbarkeit hält Profilgrenzen ein, prüft sie vor dem Speichern erneut und sendet nur die ACL', async () => {
    const {scope, field, profile, calls, open, choose} = setup();
    open();
    assert.deepEqual(Array.from(scope.choice.options.filter(o => o.locked), o => o.value), choices.slice(0, 2));
    choose('acl_all');
    profile.options.var = 'acl_friends';
    choose('acl_friend_friends');
    scope.chooseOption({value:'acl_hidden'});
    assert.equal(calls.length, 0);
    choose('acl_friends');
    assert.equal(calls[0].setting, field);
    assert.deepEqual([calls[0].only, calls[0].value, calls[0].acl], [true, 'A', 'acl_friends']);
    calls[0].resolve();
    await flush();
    assert.equal(field.initialACL, 'acl_friends');
    assert.equal(field.initialValue, 'A');
});

test('Profil verwendet die angebotenen Werte ohne internen Marker und speichert als Feldwert', async () => {
    const {scope, profile, calls, open, choose} = setup();
    open(profile, 'profile');
    assert.deepEqual(Array.from(scope.choice.options, o => o.value), choices);
    assert.equal(scope.choice.limited, false);
    choose('acl_noone');
    assert.equal(calls[0].value, 'acl_noone');
    assert.equal(calls[0].acl, null);
    assert.ok(!calls[0].only);
    calls[0].resolve();
    await flush();
    assert.equal(profile.saved, true);
});

test('Galerie, Anfragen, Freundesliste und Altersanzeige sind eigene Werte, keine Feld-ACL', () => {
    for (const name of ['gallery_acl','friend_who','friends_show','age_visible']) {
        const {scope, field, calls, open, choose} = setup();
        Object.assign(field, {name, acl:null, initialACL:null, value:'acl_members', initialValue:'acl_members',
            options:{enumValues:['acl_members','acl_friends','acl_hidden'],notNull:true}});
        open();
        assert.ok(!scope.choice);
        open(field, 'enum');
        assert.deepEqual(Array.from(scope.choice.options, o => o.value), ['acl_members','acl_friends']);
        choose('acl_friends');
        assert.equal(calls[0].value, 'acl_friends');
        assert.equal(calls[0].acl, null);
        assert.ok(!calls[0].only);
        calls[0].resolve();
    }
});

test('Abbruch, identische Auswahl und Seitenwechsel schließen ohne Anfrage und geben den Fokus zurück', () => {
    const {dialog, trigger, calls, events, open, choose} = setup();
    open();
    dialog.oncancel({preventDefault:noop});
    assert.ok(!dialog.open && trigger.focused);
    open();
    choose('acl_members');
    assert.ok(!dialog.open);
    open();
    events.$destroy();
    assert.ok(!dialog.open);
    assert.equal(calls.length, 0);
});

test('Schneller Wechsel vom Text zur Sichtbarkeit überholt keinen laufenden Speichervorgang', async () => {
    const {scope, field, calls, open, choose} = setup();
    field.value = 'B';
    scope.blurSetting(field);
    open();
    choose('acl_friends');
    assert.equal(calls.length, 1);
    assert.equal(field.acl, 'acl_members');
    calls[0].resolve();
    await flush();
    choose('acl_friends');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].only, true);
    assert.equal(calls[1].value, 'B');
    calls[1].resolve();
    await flush();
    assert.equal(field.saved, true);
});

test('Fehler stellt die bestätigte Sichtbarkeit wieder her und lässt erneute Auswahl zu', async () => {
    const {field, calls, errors, open, choose} = setup();
    open();
    choose('acl_friends');
    calls[0].reject('offline');
    await flush();
    assert.equal(field.acl, field.initialACL);
    assert.ok(field.saveFailed && !field.saved && !field.saving);
    assert.deepEqual(errors, ['offline']);
    open();
    choose('acl_noone');
    calls[1].resolve();
    await flush();
    assert.ok(field.saved && !field.saveFailed);
});

test('Schnelle Schalterfolge 0 → 1 → 0 speichert in Reihenfolge und bestätigt erst den letzten Wert', async () => {
    const {field, scope, calls} = setup();
    Object.assign(field, {initialValue:'0', value:'1', acl:null, initialACL:null});
    scope.changeSetting(field);
    field.value = '0';
    scope.changeSetting(field);
    assert.equal(calls.length, 1);
    calls[0].resolve();
    await flush();
    assert.deepEqual(calls.map(c => c.value), ['1','0']);
    assert.ok(!field.saved && field.saving);
    calls[1].resolve();
    await flush();
    assert.ok(field.saved && !field.saving);
});

test('Engeres Profil erklärt die zusätzliche Grenze, ohne gespeicherte Feldregel zu ändern', () => {
    const {scope, field, profile, calls} = setup();
    assert.equal(scope.profileLimit(field.acl), null);
    profile.options.var = 'acl_friends';
    assert.equal(scope.profileLimit(field.acl), 'acl_friends');
    assert.equal(scope.profileLimit('acl_noone'), null);
    profile.options.var = 'acl_all';
    assert.equal(scope.profileLimit(field.acl), null);
    assert.equal(field.acl, 'acl_members');
    assert.equal(calls.length, 0);
});
