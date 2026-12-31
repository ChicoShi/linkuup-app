'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const quiet = {log() {}, warn() {}};
const ready = () => Promise.resolve();
const tick = () => new Promise(resolve => setImmediate(resolve));

function app() {
  const events = {}, calls = {probe: 0, refresh: 0, errors: []};
  let controller, route = '/login', signedIn = false;
  const scope = {$on: (name, fn) => { events[name] = fn; }, $watch() {}, $broadcast() {}};
  const user = {JSON: {}, id: () => 1, authenticated: () => signedIn};
  const context = {
    console: quiet, document: {cookie: ''}, location: {hash: '', hostname: 'test.invalid'},
    angular: {module: () => ({controller(name, fn) { controller = fn; }}), noop() {}},
    LUP_CONFIG: {}, GWF_User: function() { return user; }, GWF_USER: user, GWFPagination: {},
    LUPRoom: {}, LUPRoomVisit: {}, LUPNotification: {}, LUPComment: {}, LUP_QueryThread: {}, LUP_QueryMessage: {}
  };
  context.window = context;
  vm.runInNewContext(read('js/controller/lup-ctrl.js'), context);
  const position = {
    PROBED: false, hasPosition: () => position.PROBED,
    probe() { calls.probe++; return Promise.reject({code: 1}); },
    refresh() { calls.refresh++; }
  };
  const deps = {
    $scope: scope, $rootScope: {$on() {}}, $location: {path: () => route},
    $translate: {use: ready, instant: k => k},
    $q: {when: Promise.resolve.bind(Promise), all: Promise.all.bind(Promise), reject: Promise.reject.bind(Promise)},
    RequestSrvc: {sendGWF: () => new Promise(() => {})}, WebsocketSrvc: {connect: ready},
    ConfigSrvc: {withConfig: ready, ipp: () => 10}, SettingsSrvc: {withConfig: ready, useLanguage: ready},
    TypeSrvc: {withTypes: ready}, EnumSrvc: {withEnums: ready}, CategorySrvc: {withCategories: ready},
    TimezoneSrvc: {withTimezoneFor: ready}, UserSrvc: {CACHE: {}, withUser: ready},
    LoadingSrvc: {stopTasks() {}}, PositionSrvc: position,
    ErrorSrvc: {showError(text) { calls.errors.push(text); return Promise.resolve(); }}
  };
  const names = controller.toString().match(/function\(([^)]*)\)/)[1].split(',');
  controller(...names.map(name => deps[name.trim()] || {}));
  scope.setCookie = () => {};
  function navigate(url, authCheck) {
    route = url;
    events.$routeChangeStart({}, {$$route: {originalPath: url, params: {authCheck}}});
    events.$locationChangeSuccess({}, url);
  }
  return {scope, position, calls, events, navigate, root: deps.$rootScope, doc: context.document, signIn() { signedIn = true; }};
}

test('Public startup and navigation never request GPS or show a location dialog', async () => {
  const {scope, navigate, calls} = app();
  navigate('/login', false);
  scope.gotCookie({data: {data: {user: {}}}});
  await tick();
  assert.equal(scope.data.inited, true);
  for (const url of ['/signup', '/guest-login', '/recovery', '/login']) {
    navigate(url, false);
    await scope.withPosition();
  }
  assert.deepEqual(calls, {probe: 0, refresh: 0, errors: []});
});

test('Protected startup continues after denial. Acknowledging an explicit error never probes again', async () => {
  const {scope, calls, signIn} = app();
  signIn();
  scope.data.inited = true;
  scope.authCheck();
  await tick();
  assert.deepEqual(calls, {probe: 1, refresh: 0, errors: []});
  await scope.withPosition();
  assert.deepEqual(calls, {probe: 2, refresh: 0, errors: ['err_no_location']});
});

test('A pending failure cannot cover the public page after navigation', async () => {
  const {scope, signIn, position, navigate, calls} = app();
  signIn();
  scope.data.inited = true;
  let deny;
  position.probe = () => new Promise((resolve, reject) => { deny = reject; });
  const pending = scope.withPosition();
  navigate('/login', false);
  deny({code: 1});
  await pending;
  assert.deepEqual(calls.errors, []);
});

test('The first late fix starts the empty locations view just once', () => {
  const {scope, events, position, navigate, signIn} = app();
  navigate('/locations', true);
  signIn();
  scope.data.inited = true;
  let loads = 0, onFix;
  const view = {
    $on(name, fn) { assert.equal(name, 'gwf-position-changed'); onFix = fn; return () => { onFix = null; }; },
    loadFirstPage() { loads++; }
  };
  events.$viewContentLoaded({targetScope: view});
  onFix();
  assert.equal(loads, 0);
  position.PROBED = true;
  onFix();
  assert.equal(loads, 1);
  assert.equal(onFix, null);
});

test('GPS failures stay distinct from actual encounter restrictions', async () => {
  let Service, proximity = 0, errors = 0;
  const angular = {module: () => ({service(name, fn) { Service = fn; }})};
  vm.runInNewContext(read('js/service/lup-error-service.js'), {angular, console: quiet, window: {t: k => k}});
  const alert = {};
  for (const method of ['css', 'multiple', 'title', 'htmlContent', 'ariaLabel', 'clickOutsideToClose', 'ok']) {
    alert[method] = () => alert;
  }
  const service = new Service({}, {alert: () => alert}, {}, {}, {
    show() { errors++; return Promise.resolve(); },
    confirm(template) { assert.match(template, /lup-proximity-dialog/); proximity++; return Promise.resolve(); }
  });
  for (const lang of ['de', 'en', 'ko']) {
    const locale = JSON.parse(read('locale/locale-' + lang + '.json'));
    await service.showError(locale.err_no_location, locale.ERR_TITLE_LOCATION);
  }
  assert.equal(errors, 3);
  for (const message of ['ERR: err_user_not_near', 'Der Nutzer ist nicht in deiner Nähe.', 'User is not near you.']) {
    await service.showError(message);
  }
  assert.equal(proximity, 3);
});

test('Legacy locale cookies and regional tags only load available language files', async () => {
  const {root, doc} = app();
  for (const code of ['fr','es','it']) {
    doc.cookie = 'lup-language=' + code;
    assert.equal(await root.applyLanguage(root.languageCookie()), 'en');
  }
  assert.equal(await root.applyLanguage('ko-KR'), 'ko');
  assert.equal(await root.applyLanguage('de_DE'), 'de');
  doc.cookie = 'lup-language=%';
  assert.equal(root.languageCookie(), null);
});

test('Nähehinweis blockiert weder Anmeldung noch Gastzugang, bleibt im Profil aktiv', async () => {
 let Service,dialogs=0;
 const angular={module:()=>({service(name,ctor){Service=ctor;}})};
 const location={hash:''};
 vm.runInNewContext(read('js/service/lup-error-service.js'),{angular,console:quiet,window:{location}});
 const svc=new Service({resolve:()=>Promise.resolve()}, {}, {}, {}, {
  confirm(){dialogs++;return Promise.resolve();}
 });
 for (const hash of ['#!/login','#!/login?lang=de','#!/guest-login','#/signup','#!/recovery']) {
  location.hash=hash;
  await svc.showError('ERR: err_user_not_near');
 }
 assert.equal(dialogs,0);
 location.hash='#!/profile/2';
 await svc.showError('ERR: err_user_not_near');
 assert.equal(dialogs,1);
});
