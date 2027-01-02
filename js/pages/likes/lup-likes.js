"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/likes/:id', {
		templateUrl: 'js/pages/likes/lup-likes.html?v='+window.LUP_BUILD,
		controller: 'LikesCtrl',
		params: { authCheck: true }
	});
}).controller('LikesCtrl', function($scope, $routeParams, $q, UserSrvc, LikeSrvc) {
	$scope.data.title = 'TITLE_UPS';
	$scope.data.likeuser = null;
	$scope.data.upConnections = [];
	$scope.data.totalUps = 0;
	$scope.data.upsLoading = false;
	$scope.data.upsError = false;
	$scope.data.isOwnLikeList = false;
	var pending = null, destroyed = false;
	var navigation = $scope.data.navigationRevision, session;
	function active() {
		return !destroyed && navigation === $scope.data.navigationRevision &&
			session === $scope.data.sessionRevision && $scope.data.authenticated;
	}

	$scope.init = function() {
		if (destroyed || navigation !== $scope.data.navigationRevision || !$scope.data.authenticated) return;
		if (pending) return pending;
		session = $scope.data.sessionRevision;
		var requestedId = Number($routeParams.id);
		$scope.data.upConnections = [];
		$scope.data.totalUps = 0;
		$scope.data.likeuser = null;
		$scope.data.isOwnLikeList = false;
		$scope.data.upsError = false;
		$scope.data.upsLoading = true;
		pending = UserSrvc.withUser(requestedId).then(function(user) {
			if (!active()) return;
			if (Number(user.id()) !== requestedId) throw new Error('Ups profile mismatch');
			$scope.data.likeuser = user;
			$scope.data.isOwnLikeList = user.isSelf();
			// The current command returns the complete list, without a pager.
			return LikeSrvc.getLikeList(user, 1);
		}).then(function(message) {
			if (!active()) return;
			if (!message || Number(message.read32()) !== requestedId) throw new Error('Ups profile mismatch');
			var counts = {};
			while (message.hasMore()) {
				var id = message.read32(), count = message.read32();
				if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(count) || count <= 0 || counts[id] || message.TRUNCATED) throw new Error('Invalid Ups record');
				counts[id] = count;
			}
			// IDs alone render blank portraits. Resolve the actual users, keeping
			// per-profile counts out of the globally shared user cache.
			return $q.all(Object.keys(counts).map(function(id) {
				return UserSrvc.withUser(Number(id)).then(function(user) {
					if (Number(user.id()) !== Number(id)) throw new Error('Ups sender mismatch');
					return {user:user, count:counts[id]};
				});
			}));
		}).then(function(connections) {
			if (!active()) return;
			connections.sort(function(a,b) { return b.count-a.count || a.user.id()-b.user.id(); });
			var total = connections.reduce(function(sum, item) { return sum+item.count; }, 0);
			connections.forEach(function(item) {
				item.leader = connections.length > 1 && item.count === connections[0].count;
				item.share = 100 * item.count / total;
			});
			$scope.data.upConnections = connections;
			$scope.data.totalUps = total;
		}).catch(function() {
			if (active()) $scope.data.upsError = true;
		}).finally(function() {
			pending = null;
			if (active()) $scope.data.upsLoading = false;
		});
		return pending;
	};
	$scope.$on('$destroy', function() { destroyed = true; });
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});
