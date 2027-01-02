'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
    const calls = [], errors = [], timers = new Set(), constructors = {}, handlers = {};
    const module = {
        config() { return this; },
        controller(n, ctor) { constructors[n] = ctor; return this; },
        service(n, ctor) { constructors[n] = ctor; return this; }, factory() {}, directive() {}
    };
    const user = {id: () => 5, isSelf: () => true, isMember: () => true, isGuest: () => false};
    const window = {LUP_CONFIG: {server: '/backend/', cors: 'local'}, GWF_USER: user, crypto: require('node:crypto').webcrypto};
    const context = vm.createContext({window, console: {log() {}}, document: {getElementById: () => null},
        angular: {module: () => module, noop() {}}, GDO_Profile: class {}});
    for (const file of ['model/gws-message', 'service/lup-gallery-service', 'pages/profile/lup-profile', 'controller/gwf-upload-ctrl']) {
        vm.runInContext(fs.readFileSync(__dirname + '/../js/' + file + '.js', 'utf8'), context);
    }
    const data = {authenticated: true, navigationRevision: 7, sessionRevision: 4};
    const scope = {data, $on(n, f) { handlers[n] = f; }, $watch() {}, catchUnknown(e) { throw e; }};
    const image = {id: () => 7, fileId: () => 9};
    const gallery = {id: () => 21, IMAGES: [image]};
    const request = (name, value) => new Promise((resolve, reject) => calls.push({name, value, resolve, reject}));
    const deps = {
        $scope: scope, $routeParams: {id: '5'}, $q: {reject: Promise.reject.bind(Promise), when: Promise.resolve.bind(Promise)},
        $timeout: Object.assign(f => {timers.add(f); return f;}, {cancel: f => timers.delete(f)}),
        ErrorSrvc: {showError: key => errors.push(key)}, $translate: {instant: n => n},
        GallerySrvc: {}, ConfigSrvc: {guestAvatars: () => false},
        WebsocketSrvc: {sendBinary: m => request('ws', m)},
        DialogSrvc: {confirm: () => request('confirm')},
    };
    function start(name, target = {}) {
        const fn = constructors[name];
        const names = fn.toString().match(/function\(([^)]*)\)/)[1].split(',');
        fn.apply(target, names.map(n => deps[n.trim()] || {}));
    }
    start('GallerySrvc', deps.GallerySrvc);
    deps.GallerySrvc.withGalleryForUser = () => request('read');
    start('ProfileCtrl');
    Object.assign(data, {user, ownUser: user, gallery, galleryLoadedFor: 5, galleryImages: [image], galleryReady: true});
    const upload = deps.$scope = Object.create(scope);
    upload.$on = (n, f) => { handlers['upload' + n] = f; };
    start('GDOUploadCtrl');
    function flowFor(field = 'gallery_files') {
        const opts = upload.photoOptions(field);
        const file = {uniqueIdentifier: opts.generateUniqueIdentifier(), file: {size: 1048581, type: 'image/png'}, size: 1048581};
        const flow = {opts, upload() { calls.push({name: 'multipart'}); }, removeFile() { calls.push({name: 'clear'}); }};
        const submit = () => { if (upload.acceptPhoto(file, flow)) upload.onFlowSubmitted(flow, [file]); };
        const finish = (changes = {}) => upload.onFlowSuccess(file, JSON.stringify({
            data: {ready: true, chunk: 2, received: file.uniqueIdentifier, ...changes}
        }));
        return {flow, file, submit, finish};
    }
    return {image, scope, data, gallery, flowFor, upload, calls, handlers, errors, timers, window,
        names: () => calls.map(c => c.name), tick: () => { for (const f of [...timers]) { timers.delete(f); f(); } }};
}
const ack = (CMD, id, n = 4) => ({CMD, canRead: b => b <= n, read32: () => id});
const tick = () => new Promise(resolve => setImmediate(resolve));

for (const field of ['gallery_files', 'avatar_file_id']) {
    test(field + ' uses serial, complete 1 MiB chunks and no implicit retries', async () => {
        const x = fixture(), a = x.flowFor(field), b = x.flowFor(field);
        const opts = a.flow.opts;
        assert.match(a.file.uniqueIdentifier, /^[a-f0-9]{32}$/);
        assert.notEqual(a.file.uniqueIdentifier, b.file.uniqueIdentifier);
        assert.deepEqual([opts.chunkSize, opts.forceChunkSize, opts.testChunks, opts.simultaneousUploads,
            opts.maxChunkRetries, opts.query.flowField], [1048576, true, false, 1, 0, field]);
        a.submit(); b.submit(); a.finish(); a.finish();
        assert.deepEqual(x.names(), ['multipart', 'ws']);
        const cmd = field === 'gallery_files' ? 0x1152 : 0x0402;
        assert.equal(x.calls[1].value.CMD, cmd);
        x.calls[1].resolve(ack(cmd, 10)); await tick();
        assert.equal(x.upload.uploading, false);
        assert.equal(x.timers.size, 0);
        assert.equal(x.errors.length, 0);
        assert.equal(x.names().includes('read'), cmd === 0x1152);
    });
}
test('incomplete or mismatched HTTP receipt never reaches a socket', () => {
    for (const changes of [{ready:false}, {chunk:1}, {received:'invalid'}, {error:true}]) {
        const x = fixture(), a = x.flowFor();
        a.submit(); a.finish(changes);
        assert.deepEqual(x.names(), ['multipart','clear']);
        assert.deepEqual(x.errors, ['PHOTO_UPLOAD_UNCONFIRMED']);
    }
});
test('failed or delayed upload cannot affect another gallery, account or visit', () => {
    for (const change of [x => x.data.sessionRevision++, x => x.data.navigationRevision++,
        x => x.window.GWF_USER = {...x.data.user}, x => x.data.gallery = {id: () => 900},
        x => x.data.logoutPending = true, x => x.handlers['upload$destroy']()]) {
        const x = fixture(), a = x.flowFor();
        a.submit(); change(x); a.finish();
        assert.deepEqual(x.names(), ['multipart','clear']);
        assert.equal(x.errors.length, 0);
    }
});
test('no repeat after inactivity, cancellation or a lost confirmation', async () => {
    for (const fail of [(x,a) => x.tick(), (x,a) => x.upload.onFlowError(a.file),
        (x,a) => {a.finish(); x.calls[1].reject();}]) {
        const x = fixture(), a = x.flowFor();
        a.submit(); fail(x,a); await tick(); a.finish(); x.tick();
        assert.equal(x.upload.uploading, false);
        assert.equal(x.names().filter(n => n === 'multipart').length, 1);
        assert.ok(x.names().filter(n => n === 'ws').length <= 1);
        assert.deepEqual(x.errors, ['PHOTO_UPLOAD_UNCONFIRMED']);
    }
});
test('confirmed deletion invalidates a previously requested gallery, including a late error', async () => {
    for (const late of ['resolve','reject']) {
        const x = fixture();
        const read = x.scope.showGallery(true);
        const deletion = x.scope.deleteGalleryImage(x.image);
        x.scope.deleteGalleryImage(x.image);
        assert.deepEqual(x.names(), ['read', 'confirm']);
        x.calls[1].resolve(); await tick();
        const msg = x.calls[2].value;
        assert.equal(msg.CMD, 0x1154);
        assert.deepEqual(Array.from(msg.BUFFER.slice(5)), [0,0,0,9,0,0,0,21,0,0,0,7]);
        x.calls[2].resolve(ack(0x1154, 7)); await deletion;
        x.calls[0][late]({id:()=>21,IMAGES:[x.image]}); await read;
        assert.equal(x.data.galleryImages.length, 0);
        assert.ok(!x.data.galleryError);
        x.tick();
        assert.deepEqual(x.names(), ['read','confirm','ws','read']);
    }
});
test('wrong response ID, command, truncation or rejection cannot remove a photo', async () => {
    for (const answer of [ack(0x1154,5), ack(0x1152,7), ack(0x1154,7,3), ack(0x1154,7,6), null]) {
        const x = fixture(), done = x.scope.deleteGalleryImage(x.image);
        x.calls[0].resolve(); await tick();
        if (answer) x.calls[1].resolve(answer); else x.calls[1].reject();
        await done;
        assert.deepEqual(x.data.galleryImages, [x.image]);
        assert.deepEqual(x.errors, ['PHOTO_DELETE_UNCONFIRMED']);
    }
});
test('closing a confirmation or switching profile does not initiate a delete', async () => {
    for (const action of ['cancel','navigate','switch']) {
        const x = fixture(), done = x.scope.deleteGalleryImage(x.image);
        if (action === 'cancel') x.calls[0].reject();
        else {
            if (action === 'navigate') x.data.navigationRevision++; else x.data.sessionRevision++;
            x.calls[0].resolve();
        }
        await done;
        assert.deepEqual(x.names(), ['confirm']);
        assert.equal(x.data.galleryImages.length, 1);
    }
});
