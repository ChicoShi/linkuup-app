angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/signup', {
		templateUrl: 'js/pages/register/lup-register.html?v='+window.LUP_BUILD,
		controller: 'RegisterCtrl',
		params: {
			authCheck: false,
		},
	});
}).controller('RegisterCtrl', function($scope, $rootScope, $location, $translate,
		AuthSrvc, WebsocketSrvc, ConfigSrvc, TypeSrvc, ErrorSrvc) {
	
	$scope.data.title = 'TITLE_SIGNUP';
	var navigation = $scope.data.navigationRevision;
	function active() { return !$scope.$$destroyed && navigation === $scope.data.navigationRevision; }
	$scope.data.registerPending = false;
	$scope.data.tos  = null;
	$scope.data.captcha  = '';
	$scope.data.username  = '';
	$scope.data.password  = '';
	$scope.data.password_retype  = '';
	$scope.data.email  = '';
	
	$scope.data.error = null;
	$scope.data.errors = {};
	
	$scope.ConfigSrvc = ConfigSrvc;
	
	$scope.init = function() {
		$scope.data.tosLine = AuthSrvc.tosLine().replace(/<a /g, '<a href="" ');
	};
	

	$scope.initGoogleAuth = function() {
		var result = AuthSrvc.google(ConfigSrvc.CACHE);
		if (result) result.catch(function(message) { if (active()) ErrorSrvc.showMessage(message, $translate.instant('GOOGLE_SIGNIN_TITLE')); });
	};
	$scope.register = function() {
		if (!active() || $scope.data.registerPending) return;
		var username = $scope.data.username || '';
		if (!/^\p{L}[-_\p{L}0-9]{1,31}$/u.test(username)) {
			$scope.data.error = null;
			$scope.data.errors.user_name = $translate.instant('SIGNUP_USERNAME_HINT');
			return;
		}
		$scope.data.registerPending = true;
		$scope.data.error = null; $scope.data.errors = {};
		var data = $scope.data;
		return AuthSrvc.register({user_name:data.username,user_password:data.password,
			password_retype:data.password_retype,user_email:data.email,tos:data.tos?'1':'0',captcha:data.captcha})
			.then($scope.registerSuccess, $scope.registerFailure)['finally'](function() { if (active()) $scope.data.registerPending = false; });
	};

	$scope.registerSuccess = function(msg) {
		if (!active()) {
			if (!msg.pendingActivation && $scope.checkReturningSession) $scope.checkReturningSession();
			return;
		}
		$scope.data.password = '';
		$scope.data.password_retype = '';
		if (!msg.pendingActivation) window.GWF_USER.update(JSON.parse(msg), true);
		if (!msg.pendingActivation && window.GWF_USER.authenticated(true)) {
			$rootScope.$broadcast('lup-authenticated', window.GWF_USER);
		} else {
			$scope.data.tos  = null;
			$scope.data.captcha  = '';
			$scope.data.username  = '';
			$scope.data.email  = '';
			ErrorSrvc.showMessage(
					$translate.instant('MSG_SIGNUP_SENT'),
					$translate.instant("TITLE_SIGNUP"));
		}
	};

	$scope.registerFailure = function(response) {
		if (active()) ErrorSrvc.populateScope($scope, response);
	};
	
	////////////////////
	// --- Events --- //
	////////////////////
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$translateChangeSuccess', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});
