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
    const calls = [], timers = [], events = {}, scroll = {}, listeners = {};
    const module = {config() { return this; }, controller(n, ctor) { Controller = ctor; }, directive() {}};
    const window = {LUP_CONFIG: {}, GWF_USER: {id: () => 1}, matchMedia: () => ({matches: false})};
    function target(handlers) {
        return {
            addEventListener(name, fn) { assert.ok(!handlers[name]); handlers[name] = fn; },
            removeEventListener(name, fn) { assert.equal(handlers[name], fn); delete handlers[name]; }
        };
    }
    const focused = [];
    const list = {scrollTop: 0, scrollHeight: 700, focus(opts) { focused.push(['list',opts.preventScroll]); }};
    const toggle = {focus(opts) { focused.push(['toggle',opts.preventScroll]); }};
    const track = {...target(scroll), clientWidth: 360, scrollLeft: 0, focus() {}};
    const viewer = {
        ...target(listeners),
        querySelector(selector) {
            if (selector === '.photo-discussion-list') return scope.commentsOpen ? list : null;
            if (selector === '.photo-comments-toggle') return toggle;
            return selector === '.gallery-track' ? track : null;
        },
        showModal() { this.open = true; },
        close() { this.open = false; listeners.close(); }
    };
    vm.runInNewContext(source, {
        angular: {module: () => module}, document: {getElementById: () => viewer}, window,
        console: {log() {}}, GDO_Profile: class {}, ResizeObserver: class {observe() {} disconnect() {}}
    });
    const service = {};
    for (const op of ['read', 'like', 'comment', 'remove']) {
        service[op] = (...args) => new Promise((resolve, reject) => calls.push({op, args, resolve, reject}));
    }
    const scope = {
        data: {authenticated: true, navigationRevision: 7, sessionRevision: 1},
        $on(name, fn) { events[name] = fn; }, $evalAsync(fn) { fn(); },
        $watch(read, cb) { watch = () => cb(read()); return () => { watch = null; }; },
        catchUnknown(e) { throw e; }
    };
    const user = {id: () => 2, isMember: () => true, isSelf: () => false, likes: () => count};
    const deps = {
        $scope: scope, $routeParams: {id: '2', tab: 'gallery'}, $q: {when: Promise.resolve.bind(Promise)},
        $timeout: (fn, delay) => timers.push({fn, delay}),
        $injector: {has: name => enabled && name === 'GallerySocialSrvc', get: () => { assert.ok(enabled); return service; }},
        LikeSrvc: {likeUser: () => Promise.resolve(true)},
        UserSrvc: {withUser: () => Promise.resolve(user)},
        ProfileSrvc: {withProfile: () => Promise.reject('profile unavailable')},
        GallerySrvc: {withGalleryForUser: () => Promise.resolve({id: () => 40, IMAGES: [41, 52, 63].map(id => ({id: () => id}))})}
    };
    Controller(...Controller.toString().match(/function\(([^)]*)\)/)[1].split(',').map(name => deps[name.trim()] || {}));
    function swipe(index) { track.scrollLeft = index * 360; scroll.scroll(); }
    function paint() {
        for (const timer of timers.splice(0)) {
            if (timer.delay === 0) timer.fn();
            else timers.push(timer);
        }
    }
    return {service, s: scope, calls, swipe, events, load: () => events.$viewContentLoaded(),
        list, paint, viewer, listeners, scroll, focused,
        update: n => { count = n; if (watch) watch(); }, timers};
}

async function openPhoto() {
    const setupResult = setup();
    const {s, calls, load, paint} = setupResult;
    await load();
    s.openGalleryViewer(0);
    await flush();
    calls[0].resolve(snapshot(3, [other, mine]));
    await flush();
    paint();
    assert.equal(s.commentsOpen, true);
    return setupResult;
}

test('Bildwechsel und erneutes Öffnen trennen Text, Scrollposition und Rückfrage je Foto', async () => {
    const {s, swipe, list, calls, paint} = await openPhoto();
    list.scrollTop = 137;
    s.photo.draft = 'Text für 41';
    s.confirmPhotoRemoval(mine);
    swipe(1);
    await flush();
    calls[1].resolve(snapshot(9));
    await flush();
    paint();
    assert.equal(list.scrollTop, 0);
    assert.equal(s.photo.draft, '');
    list.scrollTop = 62;
    s.photo.draft = 'Text für 52';
    swipe(0);
    await flush();
    calls[2].resolve(snapshot(4, [mine]));
    await flush();
    paint();
    assert.equal(s.photo.confirm, null);
    assert.equal(s.photo.draft, 'Text für 41');
    assert.equal(list.scrollTop, 137);
    s.closeGalleryViewer();
    s.openGalleryViewer(1);
    await flush();
    calls[3].resolve(snapshot(10));
    await flush();
    paint();
    assert.equal(list.scrollTop, 62);
    assert.equal(s.photo.draft, 'Text für 52');
    assert.deepEqual(calls.map(c => c.args), [[2,41],[2,52],[2,41],[2,52]]);
});

test('Nativer Abbruch verwirft zuerst die Löschfrage, dann schließt er Kommentare und zuletzt das Bild', async () => {
    const {s, viewer, listeners, calls, scroll} = await openPhoto();
    function cancel() {
        let prevented = false;
        listeners.cancel({preventDefault() { prevented = true; }});
        if (!prevented) viewer.close();
    }
    s.confirmPhotoRemoval(mine);
    assert.equal(s.photo.confirm, 2);
    cancel();
    assert.equal(s.photo.confirm, null);
    assert.equal(s.commentsOpen, true);
    cancel();
    assert.equal(s.commentsOpen, false);
    assert.equal(viewer.open, true);
    cancel();
    assert.equal(viewer.open, false);
    assert.equal(s.photo, null);
    assert.deepEqual(Object.keys(listeners), []);
    assert.deepEqual(Object.keys(scroll), []);
    assert.deepEqual(calls.map(c => c.op), ['read']);
});

test('Späte Sendebestätigung nach Schließen verschiebt kein anderes Bild und löst keinen zweiten Versand aus', async () => {
    const {s, calls, list, paint} = await openPhoto();
    s.photo.draft = 'Einmal';
    const pending = s.sendPhotoComment();
    await flush();
    s.closeGalleryViewer();
    assert.equal(s.photo, null);
    s.openGalleryViewer(2);
    await flush();
    calls[2].resolve(snapshot(6, [other]));
    await flush();
    paint();
    list.scrollTop = 55;
    calls[1].resolve(snapshot(3, [mine]));
    await pending;
    paint();
    assert.deepEqual(calls.map(c => c.op), ['read','comment','read']);
    assert.equal(s.photo.id, 63);
    assert.equal(s.photo.notice, null);
    assert.deepEqual(s.photo.content.comments, [other]);
    assert.equal(list.scrollTop, 55);
});

test('Sitzungswechsel vor Versand stoppt den Auftrag auch bei gleicher Benutzer-ID', async () => {
    const {s, calls} = await openPhoto();
    s.photo.draft = 'Nicht senden';
    const pending = s.sendPhotoComment();
    s.data.sessionRevision++;
    await pending;
    assert.equal(calls.length, 1);
    assert.equal(s.photo.draft, 'Nicht senden');
    assert.equal(s.photo.notice, null);
});

test('Alte Antworten nach Sitzungswechsel lösen weder Bestätigung noch Fehler im aktiven Profil aus', async () => {
    for (const outcome of ['resolve', 'reject']) {
        const {s, calls, swipe} = await openPhoto();
        const pending = s.togglePhotoLike();
        await flush();
        s.data.sessionRevision++;
        swipe(1);
        calls[1][outcome](outcome === 'resolve' ? snapshot(4, [mine], true) : 'offline');
        await pending;
        assert.equal(s.data.galleryIndex, 0);
        assert.equal(s.photo.content.likes, 3);
        assert.equal(s.photo.error, null);
        assert.equal(s.photo.pulse, false);
        assert.equal(calls.length, 2);
    }
});

test('Timeout beim Kommentieren erhält Eingabe und bisherigen Stand ohne automatischen zweiten Versuch', async () => {
    const {s, calls, paint} = await openPhoto();
    s.photo.draft = 'Noch offen';
    const pending = s.sendPhotoComment();
    s.sendPhotoComment();
    await flush();
    calls[1].reject({xhrStatus: 'timeout', status: -1});
    await pending;
    paint();
    await flush();
    assert.deepEqual(calls.map(c => c.op), ['read','comment']);
    assert.equal(s.photo.busy, null);
    assert.equal(s.photo.notice, null);
    assert.equal(s.photo.error, 'PHOTO_COMMENT_FAILED');
    assert.equal(s.photo.draft, 'Noch offen');
    assert.deepEqual(s.photo.content.comments, [other, mine]);
});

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

test('Nur die eigene Up-Bestätigung füllt das Profilherz, kein fremder Zähleranstieg', async () => {
    const {s, load, update, timers} = setup();
    await load();
    let resolve, attempts = 0;
    s.LikeSrvc.likeUser = () => { attempts++; return new Promise(r => { resolve = r; }); };
    const attempt = s.tapProfileHeart();
    s.profilePullUp();
    assert.equal(attempts, 1);
    update(9);
    assert.ok(!s.profileHeartPulse);
    resolve(true);
    await attempt;
    assert.equal(s.profileUpFeedback, 'PROFILE_UP_SENT');
    assert.equal(s.profileHeartPulse, true);
    s.tapProfileHeart();
    assert.equal(attempts, 1);
    timers.find(t => t.delay === 220).fn();
    assert.equal(s.profileHeartPulse, false);
    assert.equal(s.profileUpFeedback, 'PROFILE_UP_SENT');
});

test('Ablehnung, fehlende Quittung und Sitzungswechsel lösen keinen Erfolg aus', async () => {
    for (const result of [false, undefined, true]) {
        const {s, load, update} = setup();
        await load();
        s.LikeSrvc.likeUser = () => Promise.resolve(result);
        const attempt = s.tapProfileHeart();
        if (result === true) s.data.sessionRevision++;
        await attempt;
        update(9);
        assert.ok(!s.profileHeartPulse);
        assert.equal(s.profileUpFeedback, result === true ? null : 'PHOTO_LIKE_FAILED');
    }
});

test('Widersprüchliche Fotoantwort füllt kein Herz, eine bestätigte Antwort schon', async () => {
    const {s, calls} = await openPhoto();
    const attempt = s.togglePhotoLike();
    await flush();
    calls[1].resolve(snapshot(4, [], false));
    await attempt;
    assert.equal(s.photo.error, 'PHOTO_LIKE_FAILED');
    assert.equal(s.photo.content.liked, false);
    assert.equal(s.photo.pulse, false);
    const confirmed = s.togglePhotoLike();
    await flush();
    calls[2].resolve(snapshot(4, [], true));
    await confirmed;
    assert.equal(s.photo.error, null);
    assert.equal(s.photo.pulse, true);
    assert.equal(s.photo.content.liked, true);
});

test('Kommentaransicht kehrt ohne Scrollsprung mit Entwurf und Fokus zurück', async () => {
    const {s, list, focused, paint} = await openPhoto();
    s.photo.draft = 'Noch nicht gesendet';
    list.scrollTop = 118;
    s.togglePhotoComments();
    paint();
    list.scrollTop = 0;
    s.togglePhotoComments();
    paint();
    assert.deepEqual(focused, [['toggle',true],['list',true]]);
    assert.equal(s.photo.draft, 'Noch nicht gesendet');
    assert.equal(list.scrollTop, 118);
});

test('Neue Reihenfolge behält das Foto, eine Ersatzdatei erhält keinen alten Text', async () => {
    const {s, viewer, calls, paint} = await openPhoto();
    const gallery = ids => ({id: () => 40, IMAGES: ids.map(id => ({id: () => id}))});
    s.photo.draft = 'Nur hier';
    s.withGallery(gallery([52, '41']));
    paint();
    assert.equal(s.data.galleryIndex, 1);
    const read = s.loadPhotoSocial();
    await flush();
    assert.equal(calls.length, 2);
    calls[1].resolve(snapshot(3));
    await read;
    assert.equal(s.photo.draft, 'Nur hier');
    const changed = gallery(['41']);
    changed.IMAGES[0].fileId = () => 910;
    s.withGallery(changed);
    assert.equal(viewer.open, false);
    s.openGalleryViewer(0);
    assert.equal(s.photo.draft, '');
});

test('Alte Scrollereignisse vor und während der Neuordnung wechseln das Foto nicht', async () => {
    const {s, viewer, calls, swipe, scroll, paint} = await openPhoto();
    const track = viewer.querySelector('.gallery-track');
    const gallery = ids => ({id: () => 40, IMAGES: ids.map(id => ({id: () => id}))});
    const queued = [];
    s.photo.draft = 'Nur auf Foto 41';
    s.$evalAsync = fn => queued.push(fn);
    scroll.scroll();
    s.withGallery(gallery([52,41,63]));
    s.$evalAsync = fn => fn();
    queued.shift()();
    scroll.scroll();
    paint();
    await flush();
    assert.equal(s.data.galleryIndex, 1);
    assert.equal(track.scrollLeft, track.clientWidth);
    assert.equal(s.photo.id, 41);
    assert.equal(s.photo.draft, 'Nur auf Foto 41');
    assert.equal(calls.length, 1);
    swipe(2);
    await flush();
    assert.equal(s.photo.id, 63);
    assert.deepEqual(calls[1].args, [2,63]);
});

test('Zweite Neuordnung und erneutes Öffnen verdrängen noch ausstehende Positionierung', async () => {
    const {s, viewer, paint} = await openPhoto();
    const track = viewer.querySelector('.gallery-track');
    const gallery = ids => ({id: () => 40, IMAGES: ids.map(id => ({id: () => id}))});
    s.withGallery(gallery([52,41,63]));
    s.withGallery(gallery([52,63,41]));
    paint();
    assert.equal(track.scrollLeft, 2 * track.clientWidth);
    assert.equal(s.photo.id, 41);
    s.withGallery(gallery([41,52,63]));
    s.closeGalleryViewer();
    s.openGalleryViewer(1);
    paint();
    assert.equal(track.scrollLeft, track.clientWidth);
    assert.equal(s.photo.id, 52);
});

test('Sofortiges Foto-Echo vor dem zweiten Tipp bleibt ein einziges Up', async () => {
    const {s, calls} = await openPhoto();
    const first = s.togglePhotoLike();
    await flush();
    calls[1].resolve(snapshot(1, [], true));
    await first;
    s.togglePhotoLike();
    await flush();
    assert.equal(calls.length, 2);
    assert.equal(s.photo.content.liked, true);
});

test('Antwort auf Antwort bleibt beim Foto, doppelter Tipp oder fehlende Quittung erzeugt keine neue Absicht', async () => {
    const {s, service, calls, swipe} = await openPhoto();
    let n=0;
    service.newCommentId = () => 'intent-' + (++n);
    s.replyToPhoto(other);
    s.photo.draft = 'Hier';
    const sent = s.sendPhotoComment();
    s.sendPhotoComment();
    await flush();
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].args, [2,41,'Hier','intent-1',1]);
    calls[1].reject('timeout');
    await sent;
    assert.equal(s.photo.replyId, 1);
    assert.equal(s.photo.draft, 'Hier');
    const again = s.sendPhotoComment();
    await flush();
    assert.deepEqual(calls[2].args, calls[1].args);
    swipe(1);
    await flush();
    calls[3].resolve(snapshot(0, [mine]));
    const child = {...mine,id:3,replyTo:1,text:'Hier'};
    calls[2].resolve({...snapshot(1,[other,mine,child]),commentId:3});
    await again;
    assert.deepEqual(s.photo.content.comments,[mine]);
    assert.equal(s.photo.replyId, undefined);
    s.replyToPhoto(child);
    assert.equal(s.photo.replyId, undefined);
    swipe(0);
    await flush();
    calls[4].resolve(snapshot(1,[other,mine,child]));
    await flush();
    assert.deepEqual(Array.from(s.photo.rows,r=>r.id),[1,3,2]);
    s.replyToPhoto(child);
    s.photo.draft='Hier';
    const another=s.sendPhotoComment();
    await flush();
    assert.deepEqual(calls[5].args, [2,41,'Hier','intent-2',3]);
    calls[5].resolve({...snapshot(1,[other,mine,child,{...child,id:4,replyTo:1}]),commentId:4});
    await another;
    assert.equal(s.photo.draft,'Hier');
    assert.equal(s.photo.error, 'PHOTO_COMMENT_FAILED');
});

test('Verschwundenes Ziel macht den Text nicht zum öffentlichen Hauptkommentar', async () => {
    const {s, calls, swipe} = await openPhoto();
    s.replyToPhoto(other);
    s.photo.draft='Privatentwurf';
    swipe(1);
    await flush();
    calls[1].resolve(snapshot(0));
    await flush();
    assert.equal(s.photo.draft,'');
    swipe(0);
    await flush();
    calls[2].resolve(snapshot(0,[mine]));
    await flush();
    s.sendPhotoComment();
    await flush();
    assert.equal(calls.length,3);
    assert.equal(s.photo.replyId, 1);
    s.cancelPhotoReply();
    assert.equal(s.photo.draft,'Privatentwurf');
    assert.equal(s.photo.replyId, undefined);
});

test('Selbstbezug, fremdes Ziel, unzulässiger Typ oder Vorwärtsverweis wird verworfen', async () => {
    for (const id of [1,55,'1',2,null]) {
        const {s,calls}=await openPhoto();
        const req=s.loadPhotoSocial();
        await flush();
        calls.at(-1).resolve(snapshot(0,[{...other,replyTo:id},mine]));
        await req;
        assert.equal(s.photo.error,'PHOTO_SOCIAL_FAILED');
        assert.equal(s.photo.content,null);
    }
});

test('Antwort quittiert nach Elternlöschung oder eigener Löschung räumt nur den passenden Text ab', async()=>{
    for (const gone of [false,true]) {
        const {s,calls}=await openPhoto();
        s.replyToPhoto(other);
        s.photo.draft='Schon gesendet';
        const req=s.sendPhotoComment();
        await flush();
        calls.at(-1).resolve({...snapshot(0,gone?[]:[{...mine,text:s.photo.draft}]),commentId:2,confirmedReplyTo:1,commentRemoved:gone});
        await req;
        assert.equal(s.photo.draft,'');
        assert.equal(s.photo.replyId,undefined);
        assert.equal(s.photo.notice,gone?'PHOTO_ALREADY_REMOVED':'PHOTO_COMMENT_POSTED');
        assert.equal(s.photo.rows.length,gone?0:1);
    }
});

test('Während des Neuladens und nach Zugriffsfehlern bleiben frühere Zeilen und Namen verborgen', async()=>{
    const {s,calls}=await openPhoto();
    s.replyToPhoto(mine);
    s.photo.draft='Unfertig';
    const req=s.loadPhotoSocial();
    await flush();
    assert.equal(s.photo.rows,null);
    assert.equal(s.photo.byId,null);
    calls.at(-1).reject('unavailable');
    await req;
    assert.equal(s.photo.rows,null);
    assert.equal(s.photo.content,null);
    assert.equal(s.photo.draft,'Unfertig');
});
