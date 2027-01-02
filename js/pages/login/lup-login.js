"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.
	when('/login', {
		templateUrl: 'js/pages/login/lup-login.html?v='+window.LUP_BUILD,
		controller: 'LoginCtrl',
		params: {
			authCheck: false,
		},
	}).
	when('/guest-login', {
		templateUrl: 'js/pages/login/lup-guest-login.html?v='+window.LUP_BUILD,
		controller: 'LoginCtrl',
		params: {
			authCheck: false,
		},
	});
}).controller('LoginCtrl', function($rootScope, $scope, $location, $mdDialog,
		$translate, AuthSrvc, WebsocketSrvc, UserSrvc, ErrorSrvc, ConfigSrvc, LoadingSrvc) {

	$scope.data.title = 'LOGIN';

	$scope.ConfigSrvc = ConfigSrvc;

	$scope.data.error = null;
	$scope.data.errors = {};
	$scope.data.loginPending = false;

	function refreshTerms() {
		// Native link semantics allow Tab and Enter on the compiled dialog links.
		$scope.data.tosLine = AuthSrvc.tosLine().replace(/<a /g, '<a href="" ');
	}
	$scope.$on('lup-inited', refreshTerms);
	$scope.$on('$translateChangeSuccess', refreshTerms);
	// A rejected form belongs only to its originating view. A confirmed login
	// can already have rotated the HTTP cookie after that view was destroyed:
	// let the shell reconcile it, without applying the old form or redirect.
	function handleLogin(promise) {
		var data = $scope.data, session = data.sessionRevision, navigation = data.navigationRevision;
		var checkSession = $scope.checkReturningSession;
		function current() {
			return !$scope.$$destroyed && !data.logoutPending &&
				session === data.sessionRevision && navigation === data.navigationRevision;
		}
		return promise.then(function(response) {
			if (current()) return $scope.loginSuccess(response);
			if (checkSession) return checkSession();
		}, function(error) {
			if (current()) return $scope.loginFailure(error);
		})['catch'](function(error) {
			if (current()) return $scope.catchUnknown(error);
		});
	}

	////////////////
	/// Register ///
	///////////////
	$scope.switchToSignUp = function() {
		console.log('LoginCtrl.switchToSignUp()');
		$location.path('/signup');
	};

	$scope.login = function() {
		var data = $scope.data;
		if (data.loginPending || data.authRedirectPending || AuthSrvc.isChanging()) return;
		data.loginPending = true;
		data.passwordVisible = false;
		data.error = null;
		data.errors = {};
		// Some local keyboard layouts emit æ for AltGr+Q.
		data.email = String(data.email || '').trim().replace(/[æÆ]/g, '@');
		return handleLogin(AuthSrvc.login(data.email, data.password));
	};

	$scope.loginSuccess = function(response) {
		$scope.data.loginPending = false;
		$scope.data.password = '';
		$scope.data.passwordVisible = false;
		window.GWF_USER.update(JSON.parse(response), true);
		LoadingSrvc.stopTask('oauth');
		$rootScope.$broadcast('lup-authenticated', window.GWF_USER);
	};
	$scope.loginFailure = function(response) {
		$scope.data.loginPending = false;
		LoadingSrvc.stopTask('oauth');
		// A native WebSocket failure rejects with an Event object. It is not a
		// form response, so never feed it into populateScope() (which would turn
		// it into the unhelpful "[object Event]" modal).
		if (response === undefined || response === null || response === 'err_websocket_connection' ||
			(response && typeof response === 'object' &&
				(typeof Event === 'undefined' || response instanceof Event || response.type === 'error'))) {
			ErrorSrvc.showError(t('err_websocket_connection'), t('ERR_TITLE_CONNECTION'));
		} else {
			ErrorSrvc.populateScope($scope, response);
		}
	};

	$scope.setCookie = function(name, value, days) {
		var expires = "";
		if (days) {
			var date = new Date();
			date.setTime(date.getTime() + (days*24*60*60*1000));
			expires = "; expires=" + date.toUTCString();
		}
		window.document.cookie = name + "=" + value + expires + "; path=/";
	}

	/////////////////////////
	// --- Guest login --- //
	/////////////////////////
	$scope.switchToGuestLogin = function() {
		$scope.data.error = null;
		$scope.data.errors = {};
		$location.path('/guest-login');
	};
	$scope.loginAsGuest = function() {
		if ($scope.data.loginPending || $scope.data.authRedirectPending || AuthSrvc.isChanging()) return;
		$scope.data.loginPending = true;
		$scope.data.error = null; $scope.data.errors = {};
		return handleLogin(AuthSrvc.guest({user_guest_name:$scope.data.nickname,tos:$scope.data.tos?'1':'0',captcha:$scope.data.captcha || ''}));
	};

	//////////////////////////
	// --- Google sign-in --- //
	//////////////////////////
	$scope.initGoogleAuth = function() {
		var result = AuthSrvc.google(ConfigSrvc.CACHE);
		if (result) result.catch(function(message) { ErrorSrvc.showMessage(message, t('GOOGLE_SIGNIN_TITLE')); });
	};

	//////////////////
	// --- Init --- //
	//////////////////
	$scope.init = function() {
		console.log('LoginCtrl.init()');
		$scope.data.email = '';
		$scope.data.password = '';
		$scope.data.passwordVisible = false;
		$scope.data.nickname = '';
		$scope.data.tos = false;
		$scope.data.loginPending = false;
		refreshTerms();
	};
	// The root data object is shared between routes. Always clear stale guest
	// values when this controller is created after a logout.
	$scope.init();
});
