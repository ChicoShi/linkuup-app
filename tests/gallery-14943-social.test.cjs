const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/../js/pages/profile/lup-profile.js', 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
const snapshot = (likes, comments = [], liked = false) => ({likes, comments, liked});
const mine = {id: 2, own: true, text: 'Hallo', author: 'Ich'};
const other = {id: 1, own: false, text: 'Hi', author: 'Gast'};

function setup(enabled = true) {
    let Controller, watch, count = 8;
    const calls = [], timers = [], events = {}, scroll = {};
    const module = {config() { return this; }, controller(n, ctor) { Controller = ctor; }, directive() {}};
    const window = {LUP_CONFIG: {}, GWF_USER: {id: () => 1}, matchMedia: () => ({matches: false})};
    const track = {clientWidth: 360, scrollLeft: 0, focus() {}, addEventListener(name, fn) { scroll[name] = fn; }};
    const viewer = {querySelector: () => track, showModal() { this.open = true; }, close() { this.open = false; }};
    vm.runInNewContext(source, {
        angular: {module: () => module}, document: {getElementById: () => viewer}, window,
        console: {log() {}}, GDO_Profile: class {}, ResizeObserver: class {observe() {}}
    });
    const service = {};
    for (const op of ['read', 'like', 'comment', 'remove']) {
        service[op] = (...args) => new Promise((resolve, reject) => calls.push({op, args, resolve, reject}));
    }
    const scope = {
        data: {authenticated: true}, $on(name, fn) { events[name] = fn; }, $evalAsync(fn) { fn(); },
        $watch(read, cb) { watch = () => cb(read()); return () => { watch = null; }; },
        catchUnknown(e) { throw e; }
    };
    const user = {id: () => 2, isMember: () => true, isSelf: () => false, likes: () => count};
    const deps = {
        $scope: scope, $routeParams: {id: '2', tab: 'gallery'}, $q: {when: Promise.resolve.bind(Promise)},
        $timeout: (fn, delay) => timers.push({fn, delay}),
        $injector: {has: name => enabled && name === 'GallerySocialSrvc', get: () => { assert.ok(enabled); return service; }},
        LikeSrvc: {likeUser: () => Promise.resolve()},
        ProfileSrvc: {withProfile: () => Promise.reject('profile unavailable')},
        GallerySrvc: {withGalleryForUser: () => Promise.resolve({id: () => 40, IMAGES: [41, 52, 63].map(id => ({id: () => id}))})}
    };
    Controller(...Controller.toString().match(/function\(([^)]*)\)/)[1].split(',').map(name => deps[name.trim()] || {}));
    function swipe(index) { track.scrollLeft = index * 360; scroll.scroll(); }
    return {s: scope, calls, swipe, events, load: () => scope.loadedUser(user),
        update: n => { count = n; if (watch) watch(); }, timers};
}

test('Direkteinstieg und Bildwechsel funktionieren auch ohne Social-Dienst', async () => {
    const {s, load, swipe, calls} = setup(false);
    await load();
    assert.equal(s.data.selectedTab, 1);
    assert.equal(s.photoSocialEnabled, false);
    assert.equal(s.data.profileInfoError, true);
    s.openGalleryViewer(1);
    swipe(2);
    assert.equal(s.data.galleryIndex, 2);
    assert.equal(s.photo, undefined);
    assert.equal(calls.length, 0);
});

test('Schnellwechsel 41 → 52 → 63: umgekehrte Antworten und Fehler bleiben beim jeweiligen Bild', async () => {
    const {s, load, swipe, calls} = setup();
    await load();
    s.openGalleryViewer(0);
    swipe(1);
    swipe(2);
    await flush();
    assert.deepEqual(calls.map(c => c.args), [[2,41],[2,52],[2,63]]);
    calls[2].resolve(snapshot(63, [mine]));
    await flush();
    calls[1].reject('offline');
    calls[0].resolve(snapshot(41, [other]));
    await flush();
    assert.equal(s.photo.id, 63);
    assert.equal(s.photo.content.likes, 63);
    assert.deepEqual(s.photo.content.comments, [mine]);
    assert.equal(s.photo.error, null);
});

test('Like bleibt am Foto, wartet auf Bestätigung, sperrt doppelte Eingaben und erlaubt Rücknahme', async () => {
    const {s, load, calls, swipe} = setup();
    await load();
    s.openGalleryViewer(0);
    await flush();
    calls[0].resolve(snapshot(0));
    await flush();
    const done = s.togglePhotoLike();
    s.togglePhotoLike();
    assert.equal(s.photo.content.liked, false);
    swipe(1);
    await flush();
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[1].args, [2,41,true]);
    calls[2].resolve(snapshot(12));
    calls[1].resolve(snapshot(1, [], true));
    await done;
    assert.equal(s.photo.content.likes, 12);
    swipe(0);
    await flush();
    calls[3].resolve(snapshot(1, [], true));
    await flush();
    const undo = s.togglePhotoLike();
    await flush();
    assert.deepEqual(calls[4].args, [2,41,false]);
    calls[4].reject('offline');
    await undo;
    assert.equal(s.photo.content.liked, true);
    assert.equal(s.photo.content.likes, 1);
    assert.equal(s.photo.error, 'PHOTO_LIKE_FAILED');
    const retry = s.togglePhotoLike();
    await flush();
    calls[5].resolve(snapshot(0));
    await retry;
    assert.equal(s.photo.content.liked, false);
});

test('400 Unicode-Zeichen, Leertext, Fehler und neuer Text während des Sendens', async () => {
    const {s, load, calls} = setup();
    await load();
    s.openGalleryViewer(0);
    await flush();
    calls[0].reject('offline');
    await flush();
    assert.equal(s.photo.error, 'PHOTO_SOCIAL_FAILED');
    const retry = s.loadPhotoSocial();
    await flush();
    calls[1].resolve(snapshot(1));
    await retry;
    for (const invalid of ['  ', '😀'.repeat(401)]) {
        s.photo.draft = invalid;
        s.sendPhotoComment();
    }
    const text = '😀'.repeat(400);
    s.photo.draft = text;
    const send = s.sendPhotoComment();
    await flush();
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2].args, [2,41,text]);
    calls[2].reject('offline');
    await send;
    assert.equal(s.photo.draft, text);
    assert.equal(s.photo.error, 'PHOTO_COMMENT_FAILED');
    const again = s.sendPhotoComment();
    s.photo.draft = 'Neuer Text';
    await flush();
    calls[3].resolve(snapshot(1,[mine]));
    await again;
    assert.equal(s.photo.draft, 'Neuer Text');
    assert.equal(s.photo.notice, 'PHOTO_COMMENT_POSTED');
});

test('Löschen ist nur für eigene Einträge mit Rückfrage verfügbar und bindet sich an die Bild-ID', async () => {
    const {s, load, calls, swipe} = setup();
    await load();
    s.openGalleryViewer(1);
    await flush();
    calls[0].resolve(snapshot(2,[other,mine]));
    await flush();
    s.confirmPhotoRemoval(other);
    s.confirmPhotoRemoval({...other, own:true});
    assert.equal(s.photo.confirm, null);
    s.confirmPhotoRemoval(mine);
    assert.equal(calls.length, 1);
    const remove = s.confirmPhotoRemoval(mine);
    swipe(0);
    await flush();
    assert.deepEqual(calls[1].args, [2,52,2]);
    calls[2].resolve(snapshot(3,[mine]));
    calls[1].resolve(snapshot(2,[other]));
    await remove;
    assert.deepEqual(s.photo.content.comments,[mine]);
});

test('Fehlerhafte Daten und verspätete Antwort nach Verlassen erzeugen keine Erfolgsmeldung', async () => {
    const {s, load, calls, events} = setup();
    await load();
    s.openGalleryViewer(0);
    await flush();
    calls[0].resolve(snapshot(1,[mine,mine]));
    await flush();
    assert.equal(s.photo.error, 'PHOTO_SOCIAL_FAILED');
    const retry = s.loadPhotoSocial();
    await flush();
    events.$destroy();
    calls[1].resolve(snapshot(1));
    await retry;
    assert.equal(s.photo, null);
});

test('Profilherz pulsiert erst bei erhöhtem Zähler, auch wenn der Dienst einen Fehler intern abfängt', async () => {
    const {s, load, update, timers} = setup();
    await load();
    await s.tapProfileHeart();
    update(8);
    assert.ok(!s.profileHeartPulse);
    update(9);
    assert.equal(s.profileHeartPulse, true);
    timers.find(t => t.delay === 620).fn();
    assert.equal(s.profileHeartPulse, false);
});
