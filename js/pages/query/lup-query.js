"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/query/thread/:thread', {
		templateUrl: 'js/pages/query/lup-query.html?v='+window.LUP_BUILD,
		controller: 'QueryCtrl',
		params: { authCheck: true },
	}).when('/query/user/:user', {
		templateUrl: 'js/pages/query/lup-query.html?v='+window.LUP_BUILD,
		controller: 'QueryCtrl',
		params: {
			authCheck: true,
		},
	});
}).controller('QueryCtrl', function($scope, $rootScope, $routeParams, $timeout,
		UserSrvc, ChatSrvc, WebsocketSrvc) {
	
	$scope.data.title = 'TITLE_QUERY';
	$scope.data.me = window.GWF_USER;
	$scope.data.message = '';
	
	// The parent keeps data across routes. A response belongs to the controller
	// that requested it, even when the next route uses the same shared object.
	var threadId = $routeParams.thread, contactId = $routeParams.user;
	var generation = 0, destroyed = false, recipient = null, tail, boundList;
	$scope.ChatSrvc = ChatSrvc;
	$scope.data.chat = null;
	$scope.data.user = null;
	$scope.data.querySending = false;
	$scope.data.newQueryMessages = false;

	function active() {
		return !destroyed && threadId === $routeParams.thread && contactId === $routeParams.user;
	}
	function matches(thread) {
		if (!thread || !thread.user()) { return false; }
		return threadId ? String(thread.id()) === String(threadId) :
			String(thread.user().id()) === String(contactId);
	}
	$scope.canSendQuery = function() {
		var d = $scope.data;
		return active() && d.authenticated && recipient !== null && d.user &&
			String(d.user.id()) === recipient && matches(d.chat) && String(d.chat.user().id()) === recipient;
	};

	function list() {
		return window.document.getElementById('lup-query-list-' + $scope.data.chat.id());
	}
	function scrollAfterRender(thread) {
		return $timeout(function() {
			if (!active() || $scope.data.chat !== thread) { return; }
			bindQueryList();
			if (tail) { tail.sync(); }
		}, 0, false);
	}
	$scope.latestQueryMessages = function() {
		if (tail) { tail.jump(); }
	};
	// ng-include can finish before Angular has interpolated the thread ID.
	$scope.bindQueryList = function() {
		$timeout(bindQueryList, 0, false);
	};
	function bindQueryList() {
		if (!active() || !$scope.data.chat) { return; }
		var el = list();
		if (!el || el === boundList) { return; }
		if (boundList) {
			window.jQuery(boundList).off('.placeQuery');
			tail.dispose();
		}
		boundList = el;
		tail = window.LupChatTail(el, active, function() {
			if (!$scope.data.newQueryMessages) { return; }
			$scope.$evalAsync(function() {
				if (active() && tail.following()) { $scope.data.newQueryMessages = false; }
			});
		});
		window.jQuery(el).on('scroll.placeQuery', tail.scrolled);
		tail.sync();
	}
	$scope.init = function() {
		if (!active() || !$scope.data.authenticated) { return; }
		var version = ++generation;
		function current() { return active() && generation === version; }
		function fail(error) { if (current()) { return $scope.catchUnknown(error); } }
		function loaded(thread) {
			if (!current() || !matches(thread)) { return; }
			var id = String(thread.user().id());
			if (recipient !== null && recipient !== id) { return; }
			recipient = id;
			$scope.data.chat = thread;
			$scope.data.user = thread.user();
			$timeout(function() {
				if (!current() || $scope.data.chat !== thread) { return; }
				bindQueryList();
				ChatSrvc.loadThreadMessages(thread).then(function() {
					if (current()) { scrollAfterRender(thread); }
				})['catch'](fail);
			}, 0, false);
		}
		if (threadId) {
			var cached = ChatSrvc.forThreadId(threadId);
			if (cached) { loaded(cached); }
			else {
				ChatSrvc.loadChats(window.GWF_USER.id()).then(function() {
					if (current()) { loaded(ChatSrvc.forThreadId(threadId)); }
				})['catch'](fail);
			}
		} else if (contactId) {
			UserSrvc.withUser(contactId).then(function(user) {
				if (current() && user && String(user.id()) === String(contactId)) {
					loaded(ChatSrvc.forUser(user) || ChatSrvc.draftForUser(user));
				}
			})['catch'](fail);
		}
	};

	$scope.sendMessage = function() {
		var draft = $scope.data.message, text = String(draft || '').trim();
		if (!text || $scope.data.querySending || !$scope.canSendQuery()) { return; }
		$scope.data.querySending = true;
		return ChatSrvc.sendQuery($scope.data.user, text).then(function() {
			if (!$scope.canSendQuery()) { return; }
			if ($scope.data.message === draft) { $scope.data.message = ''; }
			scrollAfterRender($scope.data.chat);
		})['catch'](function(error) {
			if (active()) { return $scope.catchUnknown(error); }
		})['finally'](function() {
			if (active()) { $scope.data.querySending = false; }
		});
	};

	$scope.onMessageRead = function(lupMessage) {
		var thread = $scope.data.chat;
		if (!active() || !matches(thread) || !thread.messages || thread.messages.indexOf(lupMessage) < 0) { return; }
		ChatSrvc.updateReadState(lupMessage)['catch'](function(error) {
			if (active() && $scope.data.chat === thread) { $scope.catchUnknown(error); }
		});
	};
	
	////////////////////
	// --- Events --- //
	////////////////////
	$scope.$on('lup-query-message', function(event, message){
		if (!active() || !message) { return; }
		var thread = ChatSrvc.forMessage(message);
		thread.addNewMessage(message);
		if (!$scope.canSendQuery() || !matches(thread) || String(thread.user().id()) !== recipient) { return; }
		// A contact can have multiple threads. Only promote an unsaved draft
		// when its first server message arrives, never replace a different thread.
		if ($scope.data.chat.id() && String($scope.data.chat.id()) !== String(thread.id())) { return; }
		$scope.data.chat = thread;
		if (!message.isOwnMessage() && tail && !tail.following()) {
			$scope.data.newQueryMessages = true;
		} else {
			scrollAfterRender(thread);
		}
	});

	$scope.$on('$destroy', function() {
		destroyed = true;
		if (boundList) { window.jQuery(boundList).off('.placeQuery'); }
		if (tail) { tail.dispose(); }
	});
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});
