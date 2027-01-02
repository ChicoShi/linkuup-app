const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(__dirname + '/../' + file, 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
const noop = () => {};

// Echte Controller und Nachrichtenformate, Antworten nur per Hand im Test.
function app(...scripts) {
    const constructors = {}, requests = [], errors = [];
    const register = (name, ctor) => { constructors[name] = ctor; };
    const module = {config() { return this; }, service: register, controller: register};
    const window = {GWF_USER: {isVIP: () => true, update: noop}};
    const context = vm.createContext({
        window, document: {body: {}, getElementById: () => ({})}, console: {log: noop},
        angular: {module: () => module, element: el => el}
    });
    for (const script of ['model/gws-message', ...scripts]) {
        vm.runInContext(read('js/' + script + '.js'), context, {filename: script});
    }
    const socket = {
        withConnection: () => Promise.resolve(),
        sendBinary(frame) {
            const body = new context.GWS_Message(frame.binaryBuffer());
            const cmd = body.readCmd();
            body.readMid();
            return new Promise((resolve, reject) => requests.push({cmd, body, resolve, reject}));
        }
    };
    const scope = {data: {}, $on: noop, $watch: noop, $applyAsync: noop, catchUnknown: e => { throw e; }};
    const error = {showError: e => errors.push(e), websocketError: e => errors.push(e)};
    return {constructors, context, socket, requests, errors, scope, error};
}

function distance() {
    const x = app('service/lup-distance-service');
    const dialog = {
        show: options => options.controller(x.scope, dialog),
        hide: result => { x.result = result; }
    };
    new x.constructors.DistanceSrvc(dialog, {toleranceCreditsKM: () => 123}, x.error, x.socket).open();
    return x;
}

test('T06 · Bestätigung verwendet die angefragten Meter und den ursprünglichen Preis', async () => {
    const x = distance();
    const done = x.scope.buy();
    assert.equal(x.requests[0].cmd, 0x1168);
    assert.equal(x.requests[0].body.read16(), 100);
    x.scope.data.meters = 500;
    x.requests[0].resolve({read32: () => 70, readFloat: () => 0.1});
    await done;
    assert.equal(x.result.meters, 100);
    assert.equal(x.result.credits, 13);
});

test('T06 · Während der Anfrage sind beide Eingaben gesperrt, nach Fehler ist ein neuer Versuch möglich', async () => {
    const x = distance();
    const done = x.scope.buy();
    x.scope.buy();
    assert.equal(x.requests.length, 1);
    x.requests[0].reject('offline');
    await done;
    assert.equal(x.scope.data.buying, false);
    assert.deepEqual(x.errors, ['offline']);
    const retry = x.scope.buy();
    assert.equal(x.requests.length, 2);
    x.requests[1].resolve({read32: () => 70, readFloat: () => 0.1});
    await retry;
    const fields = read('js/dialogs/lup-distance-dialog.html').match(/<input\b[^>]*>/g);
    assert.equal(fields.length, 2);
    for (const field of fields) assert.match(field, /ng-disabled="data.buying"/);
});

function settings() {
    const x = app('service/lup-settings-service', 'pages/settings/lup-settings');
    const service = x.service = new x.constructors.SettingsSrvc({$broadcast: noop}, {}, x.socket);
    x.constructors.SettingsCtrl(x.scope, {}, {}, {}, service, {}, {options: () => []}, {}, x.error);
    x.field = {module: 'LinkUUp', name: 'lup_status', value: 'A', initialValue: 'A', acl: null, initialACL: null};
    x.edit = value => { x.field.value = value; x.scope.changeSetting(x.field); };
    return x;
}

test('T07 · A → B → A sendet beide Änderungen nacheinander und bestätigt erst den letzten Stand', async () => {
    const {field, edit, requests} = settings();
    edit('B');
    edit('A');
    await flush();
    assert.equal(requests.length, 1);
    requests[0].resolve();
    await flush();
    assert.equal(field.initialValue, 'B');
    assert.equal(field.saved, false);
    assert.equal(field.saving, true);
    assert.equal(requests.length, 2);
    for (const [index, value] of ['B', 'A'].entries()) {
        const {cmd, body} = requests[index];
        assert.equal(cmd, 0x0107);
        assert.deepEqual([body.readString(), body.readString(), body.readString()], ['LinkUUp', 'lup_status', value]);
    }
    requests[1].resolve();
    await flush();
    assert.equal(field.options.var, 'A');
    assert.equal(field.initialValue, 'A');
    assert.equal(field.saved, true);
    assert.equal(field.saving, false);
    edit('A');
    await flush();
    assert.equal(requests.length, 2);
});

test('T07 · Fehler beim letzten Speichern stellt den zuletzt bestätigten Stand wieder her', async () => {
    const {field, edit, requests, errors} = settings();
    edit('B');
    edit('C');
    edit('D');
    await flush();
    requests[0].resolve();
    await flush();
    assert.equal(requests.length, 2);
    const {body} = requests[1];
    assert.deepEqual([body.readString(), body.readString(), body.readString()], ['LinkUUp', 'lup_status', 'D']);
    requests[1].reject('offline');
    await flush();
    assert.equal(field.value, 'B');
    assert.equal(field.saveFailed, true);
    assert.equal(field.saved, false);
    assert.deepEqual(errors, ['offline']);
});

test('Leaving settings preserves the last submitted value, including a switch back to zero', async () => {
    for (const [initial, first, last] of [['A','Dresden','Bremen'], ['0','1','0']]) {
        const {field, edit, requests, scope} = settings();
        field.initialValue = initial;
        edit(first);
        edit(last);
        field.value = 'unsubmitted';
        await flush();
        scope.data.navigationRevision = 2;
        scope.$$destroyed = true;
        requests[0].resolve();
        await flush();
        assert.equal(requests.length, 2);
        const body = requests[1].body;
        assert.deepEqual([body.readString(), body.readString(), body.readString()], ['LinkUUp','lup_status',last]);
        requests[1].resolve();
        await flush();
        assert.equal(field.options.var, last);
        assert.equal(field.value, 'unsubmitted');
        assert.equal(field.saving, false);
    }
});

test('A quick return to settings reads the catalogue only after both confirmations', async () => {
    const {constructors, service, edit, requests, scope, field, error} = settings();
    edit('Dresden'); edit('Bremen');
    await flush();
    scope.$$destroyed = true;
    const seen = [];
    service.withConfig = async () => {seen.push(field.options.var); return {};};
    const next = {...scope, $$destroyed:false, data:{authenticated:true, navigationRevision:2}};
    let cancelled = false;
    const timer = () => new Promise(()=>{});
    timer.cancel = () => {cancelled = true;};
    constructors.SettingsCtrl(next, {}, Promise, {}, service, {withCountries:async()=>[]},
        {options:()=>[], withTimezones:async()=>[]}, {}, error, timer);
    next.init(); await flush();
    assert.deepEqual(seen, []);
    requests[0].resolve(); await flush();
    assert.deepEqual(seen, []);
    requests[1].resolve(); await flush();
    assert.deepEqual(seen, ['Bremen']);
    assert.equal(next.settingsLoading, false);
    assert.equal(next.data.settingsFailed, false);
    assert.equal(service.pendingEdits.size, 0);
    assert.equal(cancelled, true);
});

test('A rejected background save marks only the affected setting on return, never a later session', async () => {
    for (const reset of [false, true]) {
        const {constructors, service, edit, requests, scope, field, errors, error} = settings();
        field.name = 'lup_city';
        edit('Dresden'); edit('Bremen');
        await flush();
        scope.data.navigationRevision = 1;
        scope.$$destroyed = true;
        requests[0].resolve(); await flush();
        requests[1].reject('offline'); await flush();
        assert.equal(field.options.var, 'Dresden');
        assert.equal(field.saveFailed, true);
        assert.deepEqual(errors, []);
        if (reset) service.cancelReads();
        const city = {type:'string', options:{var:'Dresden'}};
        const state = {type:'string', options:{var:'Sachsen'}};
        service.withConfig = async () => ({LinkUUp:{lup_city:city, lup_state:state}});
        const next = {...scope, $$destroyed:false, data:{authenticated:true, navigationRevision:2}};
        constructors.SettingsCtrl(next, {}, {all:xs=>Promise.all(xs)}, {}, service, {withCountries:async()=>[]},
            {options:()=>[], withTimezones:async()=>[]}, {forSetting:()=>({}),valueForSetting:(s,v)=>v}, error);
        next.init(); await flush();
        assert.equal(next.data.settingsFailed, false);
        assert.equal(city.value, 'Dresden');
        assert.equal(!!city.saveFailed, !reset);
        assert.ok(!state.saveFailed);
        assert.equal(requests.length, 2);
    }
});

test('Uncertain acknowledgements do not replay a queued edit', async () => {
    const {edit, requests, scope} = settings();
    edit('Dresden'); edit('Dresden');
    await flush();
    scope.$$destroyed = true;
    requests[0].reject('offline'); await flush();
    assert.equal(requests.length, 1);
});

test('Logout and account changes cancel a queued edit, including login under the same ID', async () => {
    for (const transition of ['logout', 'same-ID', 'changed', 'reset']) {
        const {field, edit, requests, scope, context, service, errors} = settings();
        const owner = context.window.GWF_USER;
        owner.id = () => '5';
        edit('Dresden'); edit('Bremen');
        await flush();
        if (transition === 'logout') scope.data.logoutPending = true;
        if (transition === 'same-ID') scope.data.sessionRevision = 2;
        if (transition === 'changed') owner.id = () => 6;
        if (transition === 'reset') service.cancelReads();
        requests[0].resolve();
        await flush();
        assert.equal(requests.length, 1, transition);
        assert.equal(field.saving, false);
        assert.ok(!field.pendingSave);
        assert.deepEqual(errors, []);
    }
});

test('An ACL-only receipt cannot confirm or send unsaved text, even when it fails', async () => {
    for (const fail of [false, true]) {
        const {field, scope, requests} = settings();
        Object.assign(field, {initialACL:'acl_members', acl:'acl_friends',
            options:{var:'A',selected:'A'},value:'draft'});
        scope.changeVisibility(field);
        await flush();
        const {cmd, body, resolve, reject} = requests[0];
        assert.equal(cmd, 0x0107);
        assert.deepEqual(Array.from({length:5}, () => body.readString()),
            ['LinkUUp','lup_status','A','acl_friends','visibility-only']);
        if (fail) reject('offline'); else resolve();
        await flush();
        assert.equal(field.initialACL, fail ? 'acl_members' : 'acl_friends');
        assert.equal(field.value, 'draft');
        assert.equal(field.initialValue, 'A');
        assert.deepEqual(field.options, {var:'A', selected:'A'});
    }
});

test('L08 · Jede angebotene Sprache hat eine lokale Datei und jede vorhandene Sprache ist wählbar', () => {
    const files = fs.readdirSync(__dirname + '/../locale').filter(name => /^locale-.*\.json$/.test(name));
    const offered = Array.from(settings().scope.data.languages, item => 'locale-' + item.id + '.json');
    assert.deepEqual(offered.sort(), files.sort());
    for (const file of files) JSON.parse(read('locale/' + file));
});

test('L09 · Beide Profilaktionen sind auf Koreanisch beschriftet', () => {
    const labels = JSON.parse(read('locale/locale-ko.json'));
    for (const key of ['ACCOUNT_PROFILE_PREVIEW', 'ACCOUNT_EDIT_PROFILE']) {
        assert.match(labels[key], /[가-힣]/);
    }
});

async function roomEditor() {
    const {constructors, context, scope, socket, error, requests} = app('pages/add-room/lup-add-room');
    const timers = [];
    const runTimers = () => { while (timers.length) timers.shift()(); };
    class Events {
        addListener(name, fn) { this[name] = fn; }
    }
    class LatLng {
        constructor(lat, lng) { this.lat = () => lat; this.lng = () => lng; }
    }
    let map, polygon, marker, points;
    const path = {
        getArray: () => points, getLength: () => points.length,
        getAt: i => points[i], setAt: (i, p) => { points[i] = p; },
        forEach: fn => points.forEach(fn), insertAt: (i, p) => points.splice(i, 0, p)
    };
    context.window.google = context.google = {maps: {
        LatLng, MapTypeId: {},
        Map: class extends Events { constructor() { super(); map = this; } },
        Polygon: class extends Events {
            constructor(opts) { super(); polygon = this; this.setPath(opts.paths); }
            setPath(coords) { points = Array.from(coords, p => new LatLng(p.lat, p.lng)); }
            getPath() { return path; }
            setOptions() {}
        },
        Marker: class extends Events {
            constructor() { super(); marker = this; }
            setPosition(p) { this.point = p; }
        },
        Circle: class extends Events { setCenter() {} }
    }};
    constructors.AddRoomCtrl(scope, {path: noop}, {instant: key => key}, fn => timers.push(fn), context.window,
        {withCategories: async () => []}, {roomCreationCost: () => 0},
        {CURRENT: {lat: 50, lng: 10}, probe: async () => {}, hasPosition: () => true}, {}, socket, error);
    scope.init();
    await flush();
    runTimers();
    return {map, polygon, marker, path, LatLng, runTimers, scope, requests};
}

test('T08 · Doppelklick neben dem Umriss ergänzt die siebte Ecke um eine achte und erhält den Ursprung', async () => {
    const {map, polygon, marker, path, LatLng, runTimers} = await roomEditor();
    const origin = new LatLng(50.01, 10.01);
    map.click({latLng: origin});
    runTimers();
    polygon.dblclick({latLng: new LatLng(50.0105, 10.0105)});
    const before = path.getArray().slice();
    assert.equal(before.length, 7);
    const outside = new LatLng(50.013, 10.01);
    map.click({latLng: outside});
    map.dblclick({latLng: outside});
    runTimers();
    const points = path.getArray();
    assert.equal(points.length, 8);
    assert.ok(points.includes(outside));
    assert.deepEqual(points.filter(p => p !== outside), before);
    assert.equal(marker.point, origin);
});

test('T08 · Erster Doppelklick mit vorangehenden Klicks und Marker-Doppelklick verschieben keine Ecken', async () => {
    const {map, marker, path, LatLng, runTimers} = await roomEditor();
    const before = path.getArray().slice();
    const outside = new LatLng(50.003, 10);
    map.click({latLng: outside});
    map.click({latLng: outside});
    map.dblclick({latLng: outside});
    runTimers();
    marker.dblclick({latLng: outside});
    assert.equal(path.getLength(), 7);
    assert.deepEqual(path.getArray().filter(p => p !== outside), before);
});

test('T08 · Sofortiges Erstellen verwendet den gerade gewählten Ursprung und den verschobenen Umriss', async () => {
    const {map, LatLng, runTimers, scope, requests} = await roomEditor();
    Object.assign(scope.data.room, {name: 'Test', category: '3'});
    map.click({latLng: new LatLng(51, 11)});
    const done = scope.create();
    const {body, cmd, resolve} = requests[0];
    assert.equal(cmd, 0x1165);
    body.readString();
    body.read32();
    body.readString();
    // Ausgehende Float-Werte schreibt GWS_Message mit write32 in Netzwerkreihenfolge.
    const offset = body.index();
    assert.deepEqual([body.BUFFER.getFloat32(offset), body.BUFFER.getFloat32(offset + 4)], [51, 11]);
    body.moveIndex(12); // Ursprung und Radius
    const ring = JSON.parse(body.readString()).coordinates[0];
    assert.equal(ring.length, 7);
    assert.deepEqual(ring[0], ring[6]);
    assert.ok(ring.every(([lng, lat]) => Math.abs(lat - 51) < 0.01 && Math.abs(lng - 11) < 0.01));
    runTimers();
    resolve({read32: () => 7});
    await done;
});

test('Leere oder ungültige Distanz sendet keinen Kauf und zeigt keinen Ersatzpreis', () => {
    const x = distance();
    for (const n of [undefined, null, '', NaN, 0, -2, 1.5, 1001]) {
        x.scope.data.meters = n;
        x.scope.update();
        assert.equal(x.scope.cost(), null);
        x.scope.buy();
    }
    assert.equal(x.requests.length, 0);
    assert.equal(x.scope.data.buying, false);
    for (const n of [1, 50, 100, 250, 500, 999, 1000]) {
        x.scope.update(n);
        assert.equal(x.scope.rangeMeters, n);
        assert.equal(x.scope.cost(), Math.ceil(123 * n / 1000));
    }
});

test('Room creation locks a pending request and ignores a late reply after leaving the editor', async () => {
    const {scope, requests} = await roomEditor();
    Object.assign(scope.data.room, {name: 'Park', category: '3'});
    const created = scope.create();
    scope.create();
    assert.equal(requests.length, 1);
    assert.equal(scope.creatingRoom, true);
    scope.$$destroyed = true;
    requests[0].resolve({read32() { assert.fail('obsolete dialog must not redirect'); }});
    await created;
    assert.equal(scope.creatingRoom, false);
});

test('Room creation waits for a valid map and permits a manual retry after rejection', async () => {
    const {scope, requests} = await roomEditor();
    Object.assign(scope.data.room, {name: 'Park', category: '3'});
    scope.data.mapReady = false;
    scope.create();
    assert.equal(requests.length, 0);
    scope.data.mapReady = true;
    const created = scope.create();
    requests[0].reject('rejected');
    await created;
    assert.equal(scope.creatingRoom, false);
    assert.equal(requests.length, 1);
    const again = scope.create();
    requests[1].resolve({read32: () => 11});
    await again;
});

test('Missing map provider keeps a translatable status and leaves the previous room model intact', async () => {
    const {constructors, context, scope, socket, error} = app('pages/add-room/lup-add-room');
    const original = scope.data;
    const room = original.room = {name: () => 'Park'};
    constructors.AddRoomCtrl(scope, {path: noop}, {instant: () => 'too early'}, noop, context.window,
        {withCategories: async () => []}, {roomCreationCost: () => 0},
        {CURRENT: {lat: 50, lng: 10}, probe: async () => {}}, {}, socket, error);
    scope.init();
    await flush();
    assert.equal(original.room, room);
    assert.equal(scope.data.mapStatus, 'ERR_ROOM_MAP_UNAVAILABLE');
    assert.match(read('js/pages/add-room/lup-add-room.html'), /data\.mapStatus\s*\|\s*translate/);
});

test('A missing acknowledgement bounds the returning view without resending the edit or reviving stale reads', async () => {
    const {constructors, service, edit, requests, scope, field, error} = settings();
    edit('Dresden');
    await flush();
    scope.$$destroyed = true;
    const seen = [];
    service.withConfig = async () => {seen.push(field.options.var); return {};};
    const next = {...scope, $$destroyed:false, data:{authenticated:true, navigationRevision:2}};
    let expire;
    function timer(fn, ms) {
        assert.equal(ms, 12000);
        return new Promise(resolve => {expire = () => resolve(fn());});
    }
    timer.cancel = noop;
    constructors.SettingsCtrl(next, {}, Promise, {}, service, {withCountries:async()=>[]},
        {options:()=>[], withTimezones:async()=>[]}, {}, error, timer);
    next.init(); await flush();
    assert.equal(next.settingsLoading, true);
    assert.equal(typeof expire, 'function');
    expire(); await flush();
    assert.equal(next.settingsLoading, false);
    assert.equal(next.data.settingsFailed, true);
    assert.deepEqual(seen, []);
    // A reply to the expired wait must not start a detached catalogue read.
    requests[0].resolve(); await flush();
    assert.deepEqual(seen, []);
    next.init(); await flush();
    assert.deepEqual(seen, ['Dresden']);
    assert.equal(next.data.settingsFailed, false);
    assert.equal(requests.length, 1);
});
