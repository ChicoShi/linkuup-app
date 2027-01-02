angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/recovery', {
		templateUrl: 'js/pages/recovery/lup-recovery.html?v='+window.LUP_BUILD,
		controller: 'RecoveryCtrl',
		params: {
			authCheck: false,
		},
	});
}).controller('RecoveryCtrl', function($scope, $location, WebsocketSrvc, ConfigSrvc, ErrorSrvc) {
	
	$scope.data.title = 'TITLE_RECOVERY';
	
	$scope.data.identifier = '';
	$scope.data.captcha = '';

	$scope.data.error = null;
	$scope.data.errors = {};

	$scope.ConfigSrvc = ConfigSrvc;
	
	$scope.init = function() {
		console.log('RecoveryCtrl.init()');
	};
	
	$scope.recoveryAvailable = function() {
		return ConfigSrvc.recoveryLogin() || ConfigSrvc.recoveryEmail();
	};
	$scope.canRecover = function() {
		return $scope.recoveryAvailable() && !$scope.recoverPending &&
			!!String($scope.data.identifier || '').trim() &&
			(!ConfigSrvc.recoveryCaptcha() || !!String($scope.data.captcha || '').trim());
	};
	
	$scope.recover = function() {
		if (!$scope.canRecover()) return;
		$scope.data.error = null;
		$scope.data.errors = {};
		var gwsMessage = new GWS_Message().cmd(0x0106).sync();
		var identifier = String($scope.data.identifier || '').trim();
		var isEmail = identifier.indexOf('@') !== -1;
		if (ConfigSrvc.recoveryLogin()) {
			gwsMessage.writeString(isEmail && ConfigSrvc.recoveryEmail() ? '' : identifier);
		}
		if (ConfigSrvc.recoveryEmail()) {
			gwsMessage.writeString(isEmail || !ConfigSrvc.recoveryLogin() ? identifier : '');
		}
		if (ConfigSrvc.recoveryCaptcha()) {
			gwsMessage.writeString($scope.data.captcha);
		}
		// Confirmed logout intentionally closes the previous user's socket.
		// Reconnect as a guest only on explicit submit; never replay a request.
		var secret = window.LUP_CONFIG.ws_secret;
		var connected = false, view = $scope.data.navigationRevision;
		$scope.recoverPending = true;
		function current() { return !$scope.$$destroyed && view === $scope.data.navigationRevision && window.LUP_CONFIG.ws_secret === secret; }
		return WebsocketSrvc.withConnection().then(function() {
			connected = true;
			if (current()) return WebsocketSrvc.sendBinary(gwsMessage);
		}).then(function(result) {
			if (current()) $scope.recoverySuccess(result);
		}, function(error) {
			if (current()) $scope.recoveryFailure(connected, error);
		})['finally'](function() {
			$scope.recoverPending = false;
		})['catch']($scope.catchUnknown);
	};

	$scope.recoverySuccess = function(data) {
		ErrorSrvc.showMessage(t('MSG_RECOVERY_SENT'), t('TITLE_RECOVERY'));
	};

	$scope.recoveryFailure = function(connected, error) {
		var offline = !connected || !error || error.type === 'error' || error.type === 'close' ||
			error === 'err_websocket_connection' || error === 'err_no_connection';
		ErrorSrvc.populateScope($scope, offline ? 'err_websocket_connection' : 'ERR_RECOVERY_REJECTED');
	};
	
});
