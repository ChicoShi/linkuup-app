'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../js/util/lup-chat-tail.js'), 'utf8');

// Synthetic ordered messages with real scroll bounds. Width changes can
// alter each row's height independently, without a browser's scroll anchor.
function conversation(room = false) {
    let active = true, resize, top = 0, writes = 0;
    const window = {ResizeObserver: class {
        constructor(fn) { resize = fn; }
        observe() {}
        disconnect() {}
    }};
    vm.runInNewContext(source, {window});
    const heights = Array(25).fill(100);
    const list = {
        clientHeight: 700, clientWidth: 390, clientTop: 1,
        get scrollHeight() { return heights.reduce((total, h) => total + h, 0); },
        get scrollTop() { return top; },
        set scrollTop(value) {
            writes++;
            top = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight));
        },
        getBoundingClientRect() { return {top: 60}; },
        closest(selector) { return selector === '.location-chat-surface' && room ? {} : null; },
        querySelector() { return {}; },
        querySelectorAll() { return rows; }
    };
    const rows = heights.map((_, i) => ({
        getAttribute() { return String(100 + i); },
        getBoundingClientRect() {
            const start = heights.slice(0, i).reduce((total, h) => total + h, 0);
            const y = 61 + start - list.scrollTop;
            return {top: y, height: heights[i], bottom: y + heights[i]};
        }
    }));
    const tail = window.LupChatTail(list, () => active, () => {});
    tail.sync();
    function scroll(value) { list.scrollTop = value; tail.scrolled(); }
    function first() { return rows.find(row => row.getBoundingClientRect().bottom > 62).getAttribute(); }
    return {tail, list, heights, resize, scroll, first, writes: () => writes,
        hide() { active = false; list.clientHeight = 0; }};
}

test('Umbruch bei Drehung mit Tastatur hält Nachricht und oberen Abstand in beiden Richtungen', () => {
    const {tail, list, heights, resize, scroll, first} = conversation();
    scroll(550);
    assert.deepEqual({...tail.snapshot()}, {id: '105', offset: -50});
    list.clientHeight = 326;
    resize();
    list.clientHeight = 145;
    list.clientWidth = 780;
    heights.fill(70);
    resize();
    assert.equal(first(), '105');
    assert.equal(list.scrollTop, 400);
    tail.scrolled();
    list.clientHeight = 700;
    list.clientWidth = 390;
    heights.fill(100);
    tail.scrolled(); // A browser can emit scroll before ResizeObserver.
    resize();
    assert.equal(first(), '105');
    assert.equal(list.scrollTop, 550);
    scroll(850);
    assert.equal(tail.snapshot().id, '108');
});

test('Wenn die Zeile kürzer wird, bleibt sie sichtbar und erhält später ihren ursprünglichen Abstand', () => {
    const {tail, list, heights, resize, scroll, first} = conversation();
    scroll(587);
    heights.fill(45);
    resize();
    tail.scrolled();
    assert.equal(first(), '105');
    heights.fill(100);
    resize();
    assert.equal(first(), '105');
    assert.equal(list.scrollTop, 587);
});

test('Native Korrektur oder neue Zeilen unterhalb der Lesestelle erzeugen keinen zweiten Scrollbefehl', () => {
    const {list, heights, resize, scroll, writes, first} = conversation();
    scroll(550);
    heights[0] += 37;
    list.scrollTop += 37;
    const before = writes();
    resize();
    heights[22] += 92;
    resize();
    assert.equal(writes(), before);
    assert.equal(first(), '105');
    heights[1] += 13;
    resize();
    assert.equal(list.scrollTop, 600);
    assert.equal(first(), '105');
});

test('A → B → A speichert auch bei versteckter alter Ansicht nur ID und Abstand und wartet auf die History', () => {
    const a = conversation();
    a.scroll(550);
    a.hide();
    a.list.getBoundingClientRect = () => { throw Error('alte Ansicht'); };
    const mark = a.tail.snapshot();
    assert.deepEqual({...mark}, {id: '105', offset: -50});
    a.tail.dispose();
    const b = conversation();
    b.scroll(222);
    const again = conversation();
    const queryRows = again.list.querySelectorAll;
    again.list.querySelectorAll = () => [];
    assert.equal(again.tail.restore(mark), false);
    assert.equal(again.tail.following(), true);
    again.list.querySelectorAll = queryRows;
    again.heights.fill(80);
    assert.equal(again.tail.restore(mark), true);
    again.tail.sync();
    assert.equal(again.first(), '105');
    assert.equal(again.list.scrollTop, 450);
    assert.equal(b.first(), '102');
    mark.id = '100';
    assert.equal(again.tail.snapshot().id, '105');
});

test('Ungültiger Anker lässt die Lesestelle stehen, Sprung ans Ende aktiviert das Mitlaufen', () => {
    const {tail, list, heights, resize, scroll} = conversation();
    assert.equal(tail.snapshot(), null);
    scroll(550);
    for (const mark of [{id: '900', offset: 0}, {id: '101', offset: NaN}, {}, undefined]) {
        assert.equal(tail.restore(mark), false);
        assert.equal(list.scrollTop, 550);
    }
    assert.equal(tail.restore(null), true);
    assert.equal(tail.snapshot(), null);
    assert.equal(tail.following(), true);
    heights[24] += 91;
    resize();
    assert.equal(list.scrollTop, list.scrollHeight - list.clientHeight);
});

test('Ortschat behält beim Nachlesen sein bisheriges Verhalten ohne Suche nach Nachrichten-IDs', () => {
    const {tail, list, scroll, resize} = conversation(true);
    list.querySelectorAll = () => { throw Error('keine Suche im Ortschat'); };
    scroll(350);
    list.clientHeight = 210;
    resize();
    assert.equal(tail.snapshot(), null);
    assert.equal(list.scrollTop, 350);
    tail.jump();
    assert.equal(list.scrollTop, list.scrollHeight - list.clientHeight);
});
