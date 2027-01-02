"use strict";
angular.module('LUP').controller('SearchFriendsCtrl', function($scope,
		UserSrvc, FriendSrvc, $timeout) {
	$scope.FriendSrvc = FriendSrvc;
	
	var searchVersion = 0;
	var navigation = $scope.data.navigationRevision, session = $scope.data.sessionRevision;
	function active() {
		return !$scope.$$destroyed && navigation === $scope.data.navigationRevision && session === $scope.data.sessionRevision;
	}
	$scope.$on('$destroy', function() { searchVersion++; });
	$scope.data.friendsearch = '';
	$scope.data.friendsearchusers = [];
	
	$scope.friendLabels = {
		'new': 'PROFILE_ACTION_ADD_FRIEND', pending: 'PLACE_GUEST_FRIEND_pending',
		friend: 'PLACE_GUEST_SHORT_friend', incoming: 'FRIEND_REQUEST_VIEW', unknown: 'FRIEND_UNCONFIRMED'
	};
	$scope.friendStatus = {
		'new':'', pending:'FRIEND_STATE_PENDING', unknown:'FRIEND_STATE_UNKNOWN',
		friend:'PLACE_GUEST_SHORT_friend', incoming:'FRIEND_STATE_INCOMING'
	};
	$scope.friendTaps = {};
	$scope.friendState = function(user) {
		if (FriendSrvc.needsCheck(user)) return 'unknown';
		if (user.isFriend()) return 'friend';
		if (user.JSON.relation_incoming) return 'incoming';
		return user.JSON.relation_pending ? 'pending' : 'new';
	};
	$scope.changeSearchFriend = function(user) {
		if (!active() || user.isPreview || user.isSelf() || !$scope.data.ownUser.isAuthed() ||
			$scope.data.friendsearchusers.indexOf(user) < 0) return;
		var id = user.id(), state = $scope.friendState(user);
		if ($scope.friendTaps[id] || FriendSrvc.busy[id]) return;
		if (state === 'friend' || state === 'incoming') return $scope.gotoProfile(user);
		var started = Date.now(), version = searchVersion;
		$scope.friendTaps[id] = true;
		function release() { delete $scope.friendTaps[id]; }
		var task = state === 'unknown' ? FriendSrvc.checkStatus(user) :
			state === 'pending' ? FriendSrvc.cancelFriendRequest(user) : FriendSrvc.addFriend(user, true);
		function finishTap() {
			// A fast response must not put the opposite action under the next tap.
			var delay = 350 - Math.max(0, Date.now() - started);
			if (active() && delay > 0) $timeout(release, delay);
			else release();
		}
		return task.then(finishTap, function(error) {
			if (error === 'FRIEND_UNCONFIRMED') finishTap();
			else release();
			if (active() && version === searchVersion && error !== 'FRIEND_UNCONFIRMED') return $scope.catchUnknown(error);
		});
	};

	$scope.searchFriends = function(query) {
		if (!active()) return;
		var version = ++searchVersion;
		$scope.data.friendsearchusers = [];
		if (query) {
			UserSrvc.searchUsers(query).then(function(users) {
				if (active() && version === searchVersion && $scope.data.friendsearch === query) { $scope.gotNewFriends(users); }
			}, function(error) {
				if (active() && version === searchVersion) { $scope.gotNewFriendsError(error); }
			})['catch']($scope.catchUnknown);
		}
	};
	
	$scope.gotNewFriends = function(users) {
		console.log('SearchFriendsCtrl.gotNewFriends()', users);
		$scope.data.friendsearchusers = users;
	};
	$scope.gotNewFriendsError = function(gwsMessage) {
		console.log('SearchFriendsCtrl.gotNewFriendsError()', gwsMessage);

	};
});

// Bei einem Bildfehler bleibt das direkte Ziel in beiden QR-Dialogen verfügbar.
angular.module('LUP').directive('lupStudioQr', function() {
	return {
		restrict: 'A',
		link: function(scope, element) {
			function update() {
				scope.$evalAsync(function() {
					scope.qrUnavailable = !element[0].naturalWidth;
				});
			}
			element.on('error load', update);
			if (element[0].src && element[0].complete) { update(); }
			scope.$on('$destroy', function() { element.off('error load', update); });
		}
	};
});
