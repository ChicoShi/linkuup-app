"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/account', {
		templateUrl: 'js/pages/account/lup-account.html?v='+window.LUP_BUILD,
		controller: 'AccountCtrl',
		params: {
			authCheck: true,
		},
	});
}).controller('AccountCtrl', function($scope, $translate, HelpSrvc) {
	$scope.data.title = 'TITLE_ACCOUNT';
	$scope.data.backendUrl = window.LUP_CONFIG.server + 'account.allsettings.html';
	$scope.data.account = {};
	// Profile edits now open the backend. The summary needs neither the
	// country/timezone catalogues nor a mutable copy of every user field.
	var initialized = false;
	function init() {
		if (!$scope.data.authenticated || initialized) return;
		initialized = true;
		$scope.data.user = window.GWF_USER;
		var user = window.GWF_USER.JSON;
		$scope.data.account = {
			user_name: user.user_name,
			user_guest_name: user.user_guest_name,
			user_email: user.user_email
		};
		HelpSrvc.showHelp('account', $translate.instant('HELP_ACCOUNT'));
	}
	$scope.$on('lup-inited', init);
	$scope.$on('$viewContentLoaded', init);
});
