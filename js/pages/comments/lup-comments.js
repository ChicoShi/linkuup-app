"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/location/:id/comments', {
		templateUrl: 'js/pages/comments/lup-comments.html?v='+window.LUP_BUILD,
		controller: 'CommentsCtrl',
		params: {
			authCheck: true,
		},
	});
	$routeProvider.when('/location/:id/comments/page/:page', {
		templateUrl: 'js/pages/comments/lup-comments.html?v='+window.LUP_BUILD,
		controller: 'CommentsCtrl',
		params: {
			authCheck: true,
		},
	});
}).controller('CommentsCtrl', function($scope, $controller, $location, $routeParams, $translate,
		RoomSrvc, UserSrvc, CommentSrvc, ErrorSrvc) {

	$controller('LocationCtrl', {$scope: $scope});
	// Page numbers are one-based and sent as a 16-bit value.
	var requestedPage = Number($routeParams.page);
	var firstPage = /^[1-9]\d*$/.test($routeParams.page) && requestedPage <= 65535 ? requestedPage : 1;
	var removed = new Set(), deleting = new Set();
	function key(comment) { return String(comment.id()); }

	// Reviews always have one unambiguous exit: back to the location itself.
	// Browser history can otherwise land on an unrelated page after opening a
	// comment room from a location preview.
	$scope.gotoLocation = function() {
		return $location.path('/location/' + $routeParams.id);
	};
	
	$scope.data.comments = {
		loading: null,
		failed: false,
		pagination: new GWFPagination(),
		items: [],
		getItemAtIndex: function (index) {
//			console.log("CommentsCtrl$comments.getItemAtIndex()", index);
			if (this.items[index]) {
				return this.items[index];
			}
			this.loadNextPage();
		},
		
		loadNextPage: function() {
//			console.log("CommentsCtrl$comments.loadNextPage()");
			if (!this.loading && $scope.currentRoom($scope.data.room)) {
				var page = this.pagination.nextPage();
				if (page) {
					this.loading = true;
					this.failed = false;
					// A save can replace the pagination object while an earlier
					// first page of the very same room is still in flight.
					var list = this, pages = list.pagination, room = $scope.data.room;
					function current() {
						return $scope.currentRoom(room) && list === $scope.data.comments && pages === list.pagination;
					}
					return CommentSrvc.withCommentsPage(room, page).then(function(comments) {
						if (current()) list.loadedComments(comments);
					}, function(error) {
						if (current()) return list.failedComments(error);
					});
				}
			};
		},
		
		getLength: function () {
//			console.log("CommentsCtrl$comments.getLength()", this.pagination.nItems);
			if ( (this.loading === null) && ($scope.data.authenticated) && ($scope.data.room.id()) ) {
				this.loadNextPage();
			}
			return this.pagination.nItems;
		},
		loadedComments: function(comments) {
			console.log("CommentsCtrl$comments.loadedComments()", comments);
			this.loading = false;
			// A page can overlap its predecessor or predate a confirmed deletion.
			// Keep the first instance so pending operations retain their row.
			var items = this.items, seen = new Set(items.map(key)), stale = new Set();
			comments.forEach(function(comment) {
				var id = key(comment);
				if (removed.has(id)) { stale.add(id); return; }
				if (seen.has(id)) return;
				seen.add(id);
				comment.deleting = deleting.has(id);
				items.push(comment);
			});
			this.pagination = comments.pagination;
			if (stale.size) this.pagination.nItems = Math.max(items.length, this.pagination.nItems - stale.size);
		},
		failedComments: function(error) {
			console.log("CommentsCtrl$comments.failedComments()", error);
			this.loading = false;
			this.pagination.page = Math.max(0, this.pagination.page - 1);
			this.failed = error !== undefined && error !== null && error !== 'undefined';
			// An empty response is a normal initial state for locations that have
			// not received a comment yet.  Do not interrupt the voices view with a
			// modal literally displaying "undefined".
			if (error === undefined || error === null || error === 'undefined') {
				return;
			}
			return ErrorSrvc.showError(error, 'LinkUUp');
		},
	};

	$scope.afterLoadedRoom = function() {
		console.log('CommentsCtrl.afterLoadedRoom()', $scope.data.room);
		$scope.loadOwnComment();
		$scope.reloadComments();
	};

	// Reload the requested page, also after a save. nextPage advances before
	// issuing the request and a failed request rolls the cursor back by one.
	$scope.reloadComments = function() {
		if (!$scope.currentRoom($scope.data.room)) return;
		var comments = $scope.data.comments;
		comments.loading = false;
		comments.items = [];
		comments.pagination = new GWFPagination(firstPage - 1);
		comments.loadNextPage();
	};
	
	$scope.savedComment = function() {
		console.log('CommentsCtrl.savedComment()');
		// Reload immediately. Waiting for the thank-you dialog to be closed made a
		// freshly written comment appear missing even though it was saved already.
		$scope.loadOwnComment();
		$scope.reloadComments();
		return ErrorSrvc.showMessage($translate.instant('MSG_THX_VOTE'), $translate.instant('MSGT_THX'));
	};
	
	$scope.deleteComment = function(comment) {
		var room = $scope.data.room, list = $scope.data.comments;
		function current() {
			return $scope.currentRoom(room) && list === $scope.data.comments;
		}
		if (!current() || list.items.indexOf(comment) < 0 || comment.deleting) return;
		var id = key(comment);
		if (deleting.has(id) || removed.has(id)) return;
		deleting.add(id);
		comment.deleting = true;
		return CommentSrvc.deleteComment(comment).then(function() {
			if (!current()) return;
			removed.add(id);
			var index = list.items.findIndex(function(row) { return key(row) === id; });
			if (index >= 0) {
				list.items.splice(index, 1);
				list.pagination.nItems = Math.max(0, list.pagination.nItems - 1);
			}
		}, function(error) {
			if (current()) return ErrorSrvc.websocketError(error);
		}).finally(function() {
			deleting.delete(id);
			comment.deleting = false;
			if (!current()) return;
			var replacement = list.items.find(function(row) { return key(row) === id; });
			if (replacement) replacement.deleting = false;
		});
	};
	
});
