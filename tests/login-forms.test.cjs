'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function form(kind) {
  const page = kind === 'register' ? 'register' : 'login';
  const base = 'js/pages/' + page + '/lup-';
  const locale = JSON.parse(read('locale/locale-de.json'));
  const events = {}, data = {passwordVisible: true, tos: true};
  const scope = {data, $on(name, fn) { events[name] = fn; }};
  let Service, controller;
  const module = {
    config() { return this; },
    service(name, fn) { Service = fn; },
    controller(name, fn) { controller = fn; }
  };
  const context = {
    angular: {module: () => module}, console: {log() {}},
    sprintf: (template, text) => template.replace('%s', text)
  };
  vm.runInNewContext(read('js/service/lup-auth-service.js'), context);
  vm.runInNewContext(read(base + page + '.js'), context);
  const translate = {instant: key => locale[key]};
  const auth = new Service({}, {}, translate);
  const deps = {$scope: scope, $translate: translate, AuthSrvc: auth};
  const names = controller.toString().match(/function\(([^)]*)\)/)[1].split(',');
  controller(...names.map(name => deps[name.trim()] || {}));
  events['lup-inited']();
  return {scope, data, auth, locale, events, html: read(base + kind + '-form.html'), page: read(base + kind + '.html')};
}

for (const kind of ['register', 'guest-login']) {
  test(kind + ' keeps the native consent control and legal links keyboard accessible', () => {
    const {html, page, locale, data, events} = form(kind);
    const box = html.match(/<input[^>]+type="checkbox"[^>]*>/)[0];
    assert.doesNotMatch(box, /display:\s*none|tabindex="-1"|\bhidden\b|\bdisabled\b/);
    assert.match(box, /ng-model="data.tos"/);
    assert.equal(Boolean(data.tos), false);
    const id = box.match(/aria-labelledby="([^"]+)"/)[1];
    assert.ok(html.includes('id="' + id + '"'));
    assert.match(html, /<label for="cbx" class="check">/);
    assert.match(page, /<button type="button" ng-click="gotoTOS\(\)"/);
    assert.match(data.tosLine, /<a href="" ng-click="gotoPrivacy\(\);"/);
    assert.match(data.tosLine, /<a href="" ng-click="gotoTOS\(\);"/);
    locale.TOS_LINE = '{link_tos} + {link_privacy}';
    data.tos = true;
    events.$translateChangeSuccess();
    assert.equal(data.tos, true);
    assert.equal((data.tosLine.match(/<a href=""/g) || []).length, 2);
  });
}

test('Login toggles one field without changing its value and masks it on submit', () => {
  const {scope, data, html, auth} = form('login');
  const button = html.match(/<button[^>]*class="login-password-toggle"[^>]*>/)[0];
  assert.match(button, /type="button"/);
  assert.match(button, /aria-label="[^"]+LOGIN_HIDE_PASSWORD[^"]+LOGIN_SHOW_PASSWORD/);
  assert.equal((html.match(/ng-model="data.password"/g) || []).length, 1);
  assert.match(html, /ng-trim="false" autocomplete="current-password"/);
  const type = html.match(/ng-attr-type="{{(.*?)}}"/)[1];
  const click = button.match(/ng-click="([^"]+)"/)[1];
  const value = '  example  ';
  data.password = value;
  const fieldType = () => vm.runInNewContext(type, {data});
  assert.equal(fieldType(), 'password');
  for (const expected of ['text', 'password', 'text']) {
    vm.runInNewContext(click, {data});
    assert.equal(fieldType(), expected);
    assert.equal(data.password, value);
  }
  let submitted;
  auth.login = (name, input) => { submitted = input; return new Promise(() => {}); };
  scope.login();
  assert.equal(submitted, value);
  assert.equal(fieldType(), 'password');
});
