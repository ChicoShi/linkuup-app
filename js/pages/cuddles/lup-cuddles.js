"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/cuddles/:id', {
		templateUrl: 'js/pages/cuddles/lup-cuddles.html?v='+window.LUP_BUILD,
		controller: 'CuddlesCtrl',
		params: {
			authCheck: true,
		},
	});
}).controller('CuddlesCtrl', function($scope, $routeParams,
		UserSrvc, CuddleSrvc, ErrorSrvc) {

	$scope.data.title = 'TITLE_CUDDLES';
	$scope.data.cuddleUser = GWF_User.ghost();
	$scope.data.cuddles = [];
	$scope.data.cuddlesError = false;
	$scope.data.cuddlesLoading = false;
	var pending = false, disposed = false;

	$scope.init = function() {
		console.log('CuddlesCtrl.init()', $routeParams.id);
		if ($scope.data.authenticated && !pending && !disposed) {
			pending = $scope.data.cuddlesLoading = true;
			$scope.data.cuddlesError = false;
			$scope.data.cuddles = [];
			return UserSrvc.withUser($routeParams.id).then($scope.loadedUser)
				.catch($scope.cuddlesUnavailable).finally(function() {
					if (!disposed) pending = $scope.data.cuddlesLoading = false;
				});
		}
	};

	$scope.loadedUser = function(user) {
		if (disposed) return;
		$scope.data.cuddleUser = user;
		return CuddleSrvc.getUserCuddles(user).then($scope.loadedCuddles);
	};

	/* Older/local websocket backends do not yet expose the encounter-history
	 * command. Keep the High-Five view usable and quiet until the server-side
	 * ledger is present instead of showing a technical protocol popup. */
	$scope.cuddlesUnavailable = function(gwsMessage) {
		if (disposed) return;
		$scope.data.cuddlesError = true;
		console.warn('CuddlesCtrl: encounter history is not available on this server yet.', gwsMessage);
		$scope.data.cuddles = [];
	};

	$scope.loadedCuddles = function(gwsMessage) {
		if (disposed) return;
		while (gwsMessage.hasMore()) {
			$scope.data.cuddles.push({
				partner: UserSrvc.getOrCreate(gwsMessage.read32()),
				day: gwsMessage.read32() * 1000,
			});
		}
	};

	$scope.$on('$destroy', function() { disposed = true; });
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});
