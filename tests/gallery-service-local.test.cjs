const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(__dirname + '/../js/service/lup-gallery-service.js', 'utf8');

// Nur die Angular-Factory und einen lokalen HTTP-Doppelgänger verbinden.
function setup(origin = 'http://app.localhost') {
    const calls = [];
    const window = {crypto: require('node:crypto').webcrypto, location: {origin}, GWF_USER: {id: () => 1}};
    const http = {
        post(url, body, options) {
            return new Promise((resolve, reject) => {
                calls.push({url, body: {...body}, options, resolve, reject});
            });
        }
    };
    let factory;
    const module = {
        service() { return this; },
        factory(name, fn) { if (name === 'GallerySocialSrvc') factory = fn; }
    };
    vm.runInNewContext(source, {angular: {module: () => module}, window});
    return {service: factory(http), calls, window};
}

function response(op, fields = {}) {
    return {op, confirmed: true, viewer: 1, owner: 2, image: 41,
        likes: 0, liked: false, comments: [], ...fields};
}

test('Fotodienst bleibt außerhalb des freigegebenen lokalen Ursprungs abgeschaltet', () => {
    for (const origin of ['http://app.localhost.example', 'http://app.localhost:8080', 'https://example.org']) {
        const {service, calls} = setup(origin);
        assert.equal(service, null);
        assert.equal(calls.length, 0);
    }
});

test('Lesen, Up, Kommentar und Entfernen verwenden dieselbe lokale Bildzuordnung und getrennte Nutzdaten', async () => {
    const {service, calls} = setup();
    const comment = {id: 17, author: 'Ich', text: 'Grüße 🌅', own: true};
    for (const [op, value, fields] of [
        ['read', undefined, {}],
        ['like', true, {liked: true, likes: 1}],
        ['comment', comment.text, {comments: [comment]}],
        ['remove', comment.id, {comments: []}]
    ]) {
        const pending = service[op](2, 41, value);
        const {url, body, options, resolve} = calls.at(-1);
        assert.equal(url, '/backend/index.php?_mo=LinkUUp&_me=GallerySocial&_ajax=1&_fmt=json');
        const expected = {op, viewer: 1, owner: 2, image: 41};
        if (op !== 'read') expected.value = value;
        if (op === 'comment') {
            assert.match(body.requestId, /^[a-f0-9]{32}$/);
            expected.requestId = fields.requestId = body.requestId;
            fields.commentId = comment.id;
        }
        assert.deepEqual(body, expected);
        assert.equal(options.cache, false);
        assert.equal(options.lupLocalError, true);
        assert.equal(options.timeout, 10000);
        const result = response(op, fields);
        resolve({data: op === 'read' ? result : {data: result}});
        assert.deepEqual(await pending, result);
    }
    assert.equal(calls.length, 4);
});

test('Fehlende oder ungültige Zuordnungen verhindern die Anfrage', () => {
    const {service, calls, window} = setup();
    for (const [owner, image] of [[0, 41], [2, -1], [2, 3.5], [2, 2 ** 53], [undefined, 41]]) {
        assert.throws(() => service.read(owner, image), /Invalid photo context/);
    }
    window.GWF_USER = null;
    assert.throws(() => service.comment(2, 41, 'Probe'), /Invalid photo context/);
    assert.equal(calls.length, 0);
});

test('Fremdes Konto, Profil, Bild, falscher Vorgang und fehlende Bestätigung zählen nie als Erfolg', async () => {
    const {service, calls} = setup();
    for (const mismatch of [{viewer: 2}, {owner: 1}, {image: 52}, {op: 'read'},
                            {confirmed: false}, {confirmed: 'true'}, {confirmed: undefined}]) {
        const pending = service.comment(2, 41, 'Probe');
        calls.at(-1).resolve({data: {data: response('comment', mismatch)}});
        await assert.rejects(pending, /Unconfirmed photo response/);
    }
});

test('Widersprüchliche Bestätigung für Up, Rücknahme oder Entfernen wird verworfen', async () => {
    const {service, calls} = setup();
    for (const liked of [true, false]) {
        const pending = service.like(2, 41, liked);
        calls.at(-1).resolve({data: response('like', {liked: !liked})});
        await assert.rejects(pending, /Unconfirmed photo response/);
    }
    const pending = service.remove(2, 41, 17);
    calls.at(-1).resolve({data: response('remove', {comments: [{id: 17}]})});
    await assert.rejects(pending, /Unconfirmed photo response/);
});

test('Abmeldung, neue Sitzung gleicher ID und geänderte Identität entwerten laufende Antworten', async () => {
    for (const change of [
        window => { window.GWF_USER = null; },
        window => { window.GWF_USER = {id: () => 1}; },
        window => { window.GWF_USER.id = () => 3; }
    ]) {
        const {service, calls, window} = setup();
        const pending = service.read(2, 41);
        change(window);
        calls[0].resolve({data: response('read')});
        await assert.rejects(pending, /Unconfirmed photo response/);
        assert.equal(calls.length, 1);
    }
});

test('Timeout und Abbruch bleiben unbestätigt, ohne automatischen zweiten Schreibversuch', async () => {
    for (const xhrStatus of ['timeout', 'abort']) {
        const {service, calls} = setup();
        const pending = service.comment(2, 41, 'Einmal');
        const error = {status: -1, xhrStatus};
        calls[0].reject(error);
        await assert.rejects(pending, reason => reason === error);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(calls.length, 1);
    }
});

test('Antwort bestätigt denselben Auftrag und die eigene neue Kommentar-ID', async () => {
    const {service, calls} = setup();
    const id = service.newCommentId();
    const match = {requestId:id, commentId:4, comments:[{id:4, own:true, author:'A', text:'Test'}]};
    for (const change of [{requestId:service.newCommentId()}, {commentId:3}, {comments:[]},
                          {comments:[{...match.comments[0], own:false}]}, {comments:[{...match.comments[0], text:'B'}]}]) {
        const pending = service.comment(2, 41, 'Test', id);
        calls.at(-1).resolve({data:response('comment', {...match, ...change})});
        await assert.rejects(pending, /Unconfirmed photo response/);
    }
});

test('Direkter Kommentar-Bezug muss in der Quittung exakt übereinstimmen', async () => {
    const {service,calls}=setup();
    const id=service.newCommentId();
    for (const reply of [0,null,'1',-5,1.9,NaN]) {
        assert.throws(()=>service.comment(2,41,'Text',id,reply), /Invalid reply target/);
    }
    assert.equal(calls.length,0);
    for (const target of [undefined,2,1]) {
        const req=service.comment(2,41,'Text',id,1);
        assert.equal(calls.at(-1).body.replyTo,1);
        calls.at(-1).resolve({data:response('comment',{requestId:id,commentId:5,confirmedReplyTo:target,
            comments:[{id:1,own:false,author:'A',text:'Hi'},{id:5,replyTo:target,own:true,author:'B',text:'Text'}]})});
        if(target===1) assert.equal((await req).commentId,5);
        else await assert.rejects(req,/Unconfirmed/);
    }
});

test('Eine echte Antwortquittung bleibt gültig, wenn der Bezug oder der eigene Kommentar inzwischen fehlt', async()=>{
    const {service,calls}=setup();
    const id=service.newCommentId(), row={id:5,own:true,author:'B',text:'Antwort'};
    for (const [valid,extra] of [
        [true,{}],
        [false,{confirmedReplyTo:2}],
        [false,{confirmedReplyTo:undefined}],
        [false,{comments:[{...row,replyTo:2}]}],
        [false,{comments:[{...row,id:1},row]}],
        [false,{comments:[]}],
        [true,{comments:[],commentRemoved:true}],
        [false,{commentRemoved:true}],
    ]) {
        const pending=service.comment(2,41,'Antwort',id,1);
        calls.at(-1).resolve({data:response('comment',{requestId:id,commentId:5,confirmedReplyTo:1,comments:[row],...extra})});
        if(valid) assert.equal((await pending).commentId,5);
        else await assert.rejects(pending,/Unconfirmed/);
    }
});
