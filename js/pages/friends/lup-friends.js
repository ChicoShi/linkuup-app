"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/friends/:id', {
		templateUrl: 'js/pages/friends/lup-friends.html?v='+window.LUP_BUILD,
		controller: 'FriendsCtrl',
		params: {
			authCheck: true,
		},
	});
}).controller('FriendsCtrl', function($scope, $routeParams, $translate,
		HelpSrvc, UserSrvc, WebsocketSrvc, FriendSrvc, LikeSrvc, ErrorSrvc, DialogSrvc) {
	
	// Main
	$scope.data.title = 'TITLE_FRIENDS';

	// Hook services into template
	$scope.LikeSrvc = LikeSrvc;
	$scope.FriendSrvc = FriendSrvc;
	
	// Data to work on
	$scope.data.frienduser = null;
	var destroyed = false;
	var loadingPage = false;
	var seen = new Set();
	resetList();

	// A new list invalidates pending owner, page and profile callbacks.
	function resetList() {
		loadingPage = false;
		seen.clear();
		$scope.data.pagemenu = new GWFPagination();
		$scope.data.friends = [];
		$scope.data.friendsLoading = true;
	}

	function current(list) {
		return !destroyed && list === $scope.data.friends;
	}

	$scope.$on('$destroy', function() { destroyed = true; });
	$scope.init = function() {
		if (!$scope.data.authenticated || destroyed) { return; }
		$scope.data.user = window.GWF_USER;
		$scope.data.frienduser = null;
		resetList();
		var list = $scope.data.friends;
		UserSrvc.withUser($routeParams.id).then(function(user) {
			if (!current(list)) { return; }
			$scope.data.frienduser = user;
			$scope.translationData = { username: user.displayName(), friends: 0 };
			$scope.loadFriends();
		}).catch(function(error) {
			if (current(list)) { $scope.catchUnknown(error); }
		});
		HelpSrvc.showHelp('friends', $translate.instant('HELP_FRIENDS'));
	};

	$scope.loadFriends = function() {
		if (destroyed || loadingPage || !$scope.data.frienduser) { return; }
		var page = $scope.data.pagemenu.nextPage();
		if (!page) { return; }
		var list = $scope.data.friends;
		loadingPage = $scope.data.friendsLoading = true;
		return FriendSrvc.getFriendList($scope.data.frienduser, page).then(function(message) {
			if (!current(list)) { return; }
			loadingPage = $scope.data.friendsLoading = false;
			$scope.data.pagemenu = GWFPagination.fromGWSMessage(message);
			$scope.translationData.friends = $scope.data.pagemenu.nItems;
			while (message.hasMore()) {
				var id = message.read32();
				if (seen.has(id)) { continue; }
				seen.add(id);
				UserSrvc.withUser(id).then(function(friend) {
					if (current(list)) { list.push(friend); }
				}).catch(function(error) {
					if (current(list)) { $scope.catchUnknown(error); }
				});
			}
		}, function(response) {
			if (!current(list)) { return; }
			loadingPage = $scope.data.friendsLoading = false;
			ErrorSrvc.websocketError(response).then(function() {
				if (current(list)) { $scope.gotoReferrer(); }
			}).catch($scope.catchUnknown);
		});
	};

	$scope.sortedFriends = function() {
		return UserSrvc.sortedUsers($scope.data.friends);
	};
	
	////////////////////
	// --- Delete --- //
	////////////////////
	$scope.deleteFriend = function(friend) {
		var owner = $scope.data.frienduser;
		var list = $scope.data.friends;
		return FriendSrvc.removeFriend(friend, function() {
			return current(list) && list.indexOf(friend) !== -1;
		}).then(function(receipt) {
			if (receipt === null || destroyed || owner !== $scope.data.frienduser) { return; }
			if (owner) {
				// Deleting shifts all subsequent page offsets. Start a fresh snapshot.
				resetList();
				return $scope.loadFriends();
			}
			var index = list.indexOf(friend);
			if (current(list) && index >= 0) {
				list.splice(index, 1);
				$scope.data.pagemenu.nItems--;
			}
		}).catch($scope.catchUnknown);
	};

	////////////////////
	// --- QRCode --- //
	////////////////////
	$scope.showQRCode = function() {
		const user = $scope.data.ownUser;
		const url = LUP_CONFIG.server + 'linkuup.qrforprofile.user_id.' + user.id() + '.html?lang=en';
		const target = window.location.href.split('#')[0] + '#!/profile/' + user.id();
		return DialogSrvc.confirm('js/pages/friends/lup-friends-qr-dialog.html', {
			url: url, target: target, user: user
		}).catch(angular.noop);
	}

	////////////////////
	// --- Events --- //
	////////////////////
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});
