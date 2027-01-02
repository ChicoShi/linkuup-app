"use strict";
angular.module('LUP').controller('SearchFriendsCtrl', function($scope,
		UserSrvc, FriendSrvc) {
	$scope.FriendSrvc = FriendSrvc;
	
	var searchVersion = 0;
	$scope.$on('$destroy', function() { searchVersion++; });
	$scope.data.friendsearch = '';
	$scope.data.friendsearchusers = [];
	
	$scope.searchFriends = function(query) {
		var version = ++searchVersion;
		$scope.data.friendsearchusers = [];
		if (query) {
			UserSrvc.searchUsers(query).then(function(users) {
				if (version === searchVersion && $scope.data.friendsearch === query) { $scope.gotNewFriends(users); }
			}, function(error) {
				if (version === searchVersion) { $scope.gotNewFriendsError(error); }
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
