'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../preview/gastro/embed-theme.js'), 'utf8');

function fixture(mode) {
    const listeners = {};
    let change;
    const palette = new Map([['--lu-accent', '#602ba7'], ['--unrelated', 'ignore']]);
    const host = {dataset: {theme: mode}, ownerDocument: {defaultView: {
        getComputedStyle: () => ({getPropertyValue: name => palette.get(name) || ''}),
    }}};
    const tokens = new Map();
    const root = {dataset: {}, style: {setProperty: (name, value) => tokens.set(name, value)}};
    class Observer {
        constructor(callback) { this.callback = callback; }
        observe(target, options) {
            assert.equal(target, host);
            assert.deepEqual([...options.attributeFilter], ['data-theme', 'data-lup-accent']);
            change = this.callback;
        }
        disconnect() { change = undefined; }
    }
    const frameElement = mode ? {ownerDocument: {documentElement: host}} : null;
    vm.runInNewContext(source, {
        document: {documentElement: root}, MutationObserver: Observer,
        window: {frameElement, addEventListener: (name, listener) => { listeners[name] = listener; }},
    });
    return {root, tokens, palette, host, listeners, changed: () => change?.()};
}

test('standalone menu keeps the system theme', () => {
    const {root, tokens, listeners} = fixture(null);
    assert.equal(root.dataset.theme, undefined);
    assert.equal(tokens.size, 0);
    assert.deepEqual(listeners, {});
});

test('open menu follows the app mode and only the allowed palette', () => {
    const f = fixture('light');
    assert.equal(f.root.dataset.theme, 'light');
    assert.equal(f.tokens.get('--lu-accent'), '#602ba7');
    assert.equal(f.tokens.has('--unrelated'), false);
    f.host.dataset.theme = 'dark';
    f.host.dataset.lupAccent = 'sunset';
    f.palette.set('--lu-accent', '#ffb397');
    f.changed();
    assert.equal(f.root.dataset.theme, 'dark');
    assert.equal(f.tokens.get('--lu-accent'), '#ffb397');
    assert.equal(f.root.dataset.lupAccent, 'sunset');
    delete f.host.dataset.lupAccent;
    f.changed();
    assert.equal(f.root.dataset.lupAccent, undefined);
    f.host.dataset.theme = 'unsupported';
    f.changed();
    assert.equal(f.root.dataset.theme, undefined);
});

test('restoring the menu after pagehide reads the current parent theme', () => {
    const f = fixture('dark');
    f.listeners.pagehide();
    f.host.dataset.theme = 'light';
    f.changed();
    assert.equal(f.root.dataset.theme, 'dark');
    f.listeners.pageshow({persisted: true});
    assert.equal(f.root.dataset.theme, 'light');
    f.host.dataset.theme = 'dark';
    f.changed();
    assert.equal(f.root.dataset.theme, 'dark');
});

test('embedded menus follow every accent including reset in both themes', () => {
    const f = fixture('light');
    for (const mode of ['light', 'dark']) {
        f.host.dataset.theme = mode;
        for (const id of ['mint', 'sunset', 'iris', 'azure', 'honey', 'berry', 'forest', 'auto', 'invalid']) {
            f.host.dataset.lupAccent = id;
            f.changed();
            assert.equal(f.root.dataset.lupAccent, ['auto', 'invalid'].includes(id) ? undefined : id);
        }
    }
});
