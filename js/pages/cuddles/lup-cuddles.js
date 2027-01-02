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
		UserSrvc, CuddleSrvc, $q) {

	$scope.data.title = 'TITLE_CUDDLES';
	$scope.data.cuddleUser = null;
	$scope.data.cuddles = [];
	$scope.data.cuddlesError = false;
	$scope.data.cuddlesLoading = false;
	var pending = false, disposed = false;
	var navigation = $scope.data.navigationRevision, session;
	function active() {
		return !disposed && navigation === $scope.data.navigationRevision &&
			session === $scope.data.sessionRevision && $scope.data.authenticated;
	}

	$scope.init = function() {
		if ($scope.data.authenticated && !pending && !disposed && navigation === $scope.data.navigationRevision) {
			session = $scope.data.sessionRevision;
			pending = $scope.data.cuddlesLoading = true;
			$scope.data.cuddlesError = false;
			$scope.data.cuddles = [];
			$scope.data.cuddleUser = null;
			return UserSrvc.withUser($routeParams.id).then($scope.loadedUser)
				.catch($scope.cuddlesUnavailable).finally(function() {
					pending = false;
					if (active()) $scope.data.cuddlesLoading = false;
				});
		}
	};

	$scope.loadedUser = function(user) {
		if (!active()) return;
		if (Number(user.id()) !== Number($routeParams.id)) throw new Error('High Five profile mismatch');
		$scope.data.cuddleUser = user;
		return CuddleSrvc.getUserCuddles(user).then($scope.loadedCuddles);
	};

	/* Older/local websocket backends do not yet expose the encounter-history
	 * command. Keep the High-Five view usable and quiet until the server-side
	 * ledger is present instead of showing a technical protocol popup. */
	$scope.cuddlesUnavailable = function() {
		if (!active()) return;
		$scope.data.cuddlesError = true;
		$scope.data.cuddles = [];
	};

	$scope.loadedCuddles = function(gwsMessage) {
		if (!active()) return;
		if (!gwsMessage || gwsMessage.TRUNCATED) throw new Error('Invalid High Five history');
		var entries = [], partners = Object.create(null), counts = Object.create(null), seen = new Set();
		while (gwsMessage.hasMore()) {
			var id = gwsMessage.read32(), day = gwsMessage.read32();
			if (gwsMessage.TRUNCATED || !Number.isInteger(id) || id <= 0 ||
				id === Number($routeParams.id) || !Number.isInteger(day) || day <= 0) {
				throw new Error('Invalid High Five entry');
			}
			// The server guarantees one encounter per pair and UTC calendar day.
			var pairDay = id + '/' + Math.floor(day / 86400);
			if (seen.has(pairDay)) throw new Error('Duplicate High Five entry');
			seen.add(pairDay);
			counts[id] = (counts[id] || 0) + 1;
			entries.push({partnerId:id, day:day * 1000});
		}
		if (!entries.length) return;
		// The history contains only IDs and UTC calendar days. Resolve each
		// distinct person once and publish only a complete, current list.
		return $q.all(Object.keys(counts).map(function(id) {
			return UserSrvc.withUser(Number(id)).then(function(user) {
				if (Number(user.id()) !== Number(id)) throw new Error('High Five partner mismatch');
				partners[id] = user;
			});
		})).then(function() {
			if (!active()) return;
			entries.forEach(function(entry) {
				entry.partner = partners[entry.partnerId];
				entry.count = counts[entry.partnerId];
			});
			$scope.data.cuddles = entries;
		});
	};

	$scope.$on('$destroy', function() { disposed = true; });
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});
