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
		UserSrvc, ChatSrvc, $location) {
	
	$scope.data.title = 'TITLE_QUERY';
	$scope.data.me = window.GWF_USER;
	$scope.data.message = '';
	
	// The parent keeps data across routes. A response belongs to the controller
	// that requested it, even when the next route uses the same shared object.
	var threadId = $routeParams.thread, contactId = $routeParams.user;
	var generation = 0, destroyed = false, recipient = null, tail, boundList;
	var navigation = $scope.data.navigationRevision, session;
	var opened, restoreAnchor, sentRequest, left = false;
	$scope.data.queryViewReady = false;
	$scope.otherQuery = null;
	$scope.data.queryLoading = false;
	$scope.data.queryError = false;
	$scope.ChatSrvc = ChatSrvc;
	$scope.data.chat = null;
	$scope.data.user = null;
	$scope.data.querySending = false;
	$scope.data.newQueryMessages = false;

	function active() {
		return !destroyed && navigation === $scope.data.navigationRevision &&
			(!generation || session === $scope.data.sessionRevision) && threadId === $routeParams.thread && contactId === $routeParams.user;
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

	// The outgoing ng-view can still be in the DOM during an animation.
	function list() {
		return window.document.querySelector('ng-view:not(.lup-previous-view):not(.ng-leave) .place-private-chat .place-messages');
	}
	function scrollAfterRender(thread) {
		return $timeout(function() {
			if (!active() || $scope.data.chat !== thread) return;
			bindQueryList();
			if (tail) positionMessages();
		}, 0, false);
	}
	function positionMessages() {
		if (restoreAnchor && tail.restore(restoreAnchor)) restoreAnchor = null;
		tail.sync();
		if (!$scope.data.queryLoading) {
			restoreAnchor = null;
			if (!$scope.data.queryViewReady) {
				$scope.$evalAsync(function() {
					if (active() && !$scope.data.queryLoading) $scope.data.queryViewReady = true;
				});
			}
		}
	}
	function saveView() {
		if (left || !opened || opened !== $scope.data.chat || session !== $scope.data.sessionRevision ||
			!$scope.data.authenticated || $scope.data.logoutPending || !ChatSrvc.saveQueryView) return;
		var anchor = restoreAnchor || (tail && tail.snapshot());
		var draft = $scope.data.message || '';
		ChatSrvc.saveQueryView(recipient, opened.id(), draft || anchor ? {draft:draft, anchor:anchor} : null);
	}
	function setThread(thread) {
		var was = opened;
		opened = $scope.data.chat = thread;
		$scope.data.user = thread.user();
		if (!was && ChatSrvc.getQueryView) {
			var saved = ChatSrvc.getQueryView(recipient, thread.id());
			// A contact can get their first permanent thread while another view is open.
			// Never move an older thread's text or overwrite a newer draft.
			if (thread.id() && (!saved || !saved.draft) && ChatSrvc.forUser &&
				ChatSrvc.forUser(thread.user()) === thread) {
				var initial = ChatSrvc.getQueryView(recipient, 0);
				if (initial && initial.draft) {
					saved = {draft:initial.draft, anchor:saved && saved.anchor};
					ChatSrvc.saveQueryView(recipient, 0, null);
					ChatSrvc.saveQueryView(recipient, thread.id(), saved);
				}
			}
			if (saved) {
				$scope.data.message = saved.draft;
				restoreAnchor = saved.anchor;
			}
		}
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
		positionMessages();
	}
	$scope.init = function() {
		if (!active() || !$scope.data.authenticated || (generation && !$scope.data.queryError)) return;
		session = $scope.data.sessionRevision;
		$scope.data.queryLoading = true;
		$scope.data.queryError = false;
		var version = ++generation;
		function current() { return active() && generation === version; }
		function fail() {
			if (!current()) return;
			$scope.data.queryLoading = false;
			$scope.data.queryError = true;
		}
		function loaded(thread) {
			if (!current()) return;
			if (!matches(thread)) return fail();
			var id = String(thread.user().id());
			if (recipient !== null && recipient !== id) return fail();
			recipient = id;
			setThread(thread);
			var pending = ChatSrvc.queryPending && ChatSrvc.queryPending(id);
			if (pending && pending !== sentRequest) watchSend(pending, null);
			$timeout(function() {
				if (!current()) return;
				// A draft may have gained its real thread ID before this callback.
				if ($scope.data.chat !== thread) { $scope.data.queryLoading = false; return; }
				bindQueryList();
				ChatSrvc.loadThreadMessages(thread).then(function() {
					if (!current()) return;
					$scope.data.queryLoading = false;
					scrollAfterRender(thread);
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
				if (!current()) return;
				if (!user || String(user.id()) !== String(contactId)) return fail();
				// A contact can have a history even when the initial inbox is still loading.
				return ChatSrvc.loadChats(window.GWF_USER.id()).then(function() {
					if (current()) loaded(ChatSrvc.forUser(user) || ChatSrvc.draftForUser(user));
				});
			})['catch'](fail);
		}
	};

	function sameContact(thread) {
		return thread && thread.user() && String(thread.user().id()) === recipient;
	}
	function goToThread(thread, replace) {
		if (!active() || !sameContact(thread) || !thread.id()) return;
		var next = $location.path('/query/thread/' + encodeURIComponent(thread.id()));
		if (replace) next.replace();
	}
	$scope.openOtherQuery = function() {
		if ($scope.otherQuery) goToThread($scope.otherQuery.thread, false);
	};

	function watchSend(request, draft) {
		$scope.querySendError = null;
		$scope.data.querySending = true;
		sentRequest = request;
		var resumedDraft = draft === null ? $scope.data.message : null;
		function current() { return sentRequest === request && $scope.canSendQuery(); }
		return request.then(function(sent) {
			if (!current()) return;
			var thread = sent && ChatSrvc.forThreadId(sent.threadId());
			if (!sent || !sent.isOwnMessage() || String(sent.toId()) !== recipient || !sameContact(thread)) {
				$scope.querySendError = 'CHAT_SEND_UNCLEAR';
				return;
			}
			if ($scope.data.message === draft) $scope.data.message = '';
			if (sent && resumedDraft && resumedDraft === $scope.data.message && ChatSrvc.getQueryView) {
				var saved = ChatSrvc.getQueryView(recipient, opened.id());
				if (saved && !saved.draft && resumedDraft.trim() === sent.text()) $scope.data.message = '';
			}
			if (thread && String(thread.id()) !== String(opened.id())) {
				// Only the matching send confirmation can change a pinned conversation.
				if (draft !== null && !$scope.data.message) {
					goToThread(thread, true);
				} else {
					$scope.otherQuery = {thread:thread, mine:true};
				}
			} else {
				if (tail && !tail.following()) $scope.data.newQueryMessages = true;
				scrollAfterRender(opened);
			}
		})['catch'](function(error) {
			if (current()) {
				$scope.querySendError = 'CHAT_SEND_UNCLEAR';
				return $scope.catchUnknown(error);
			}
		})['finally'](function() {
			if (sentRequest === request && active()) {
				sentRequest = null;
				$scope.data.querySending = false;
			}
		});
	}
	$scope.sendMessage = function() {
		var draft = $scope.data.message, text = String(draft || '').trim();
		if (!text || $scope.data.querySending || !$scope.canSendQuery()) return;
		return watchSend(ChatSrvc.sendQuery($scope.data.user, text, opened.id(), draft), draft);
	};

	$scope.onMessageRead = function(message) {
		var thread = $scope.data.chat;
		if (!active() || !$scope.data.authenticated || $scope.data.logoutPending || $scope.data.sessionCheckFailed ||
			window.document.hidden || !matches(thread) || !sameContact(thread) || !thread.messages ||
			thread.messages.indexOf(message) < 0 || (message.isOwnMessage && message.isOwnMessage())) return;
		return ChatSrvc.updateReadState(message)['catch'](function() { return false; });
	};

	function refresh(thread) {
		ChatSrvc.loadThreadMessages(thread).then(function() {
			if (!active() || thread !== opened) return;
			$scope.data.queryLoading = $scope.data.queryError = false;
			scrollAfterRender(thread);
		})['catch'](function() {
			if (active() && thread === opened) {
				$scope.data.queryLoading = false;
				$scope.data.queryError = true;
			}
		});
	}

	$scope.$on('lup-query-message', function(event, message) {
		if (!active() || !message) return;
		var thread = ChatSrvc.forMessage(message);
		thread.addNewMessage(message);
		if (!$scope.canSendQuery() || !sameContact(thread)) return;
		if (String(opened.id()) !== String(thread.id())) {
			if (message.isOwnMessage() && sentRequest) return;
			if (opened.id()) {
				$scope.otherQuery = {thread:thread, mine:message.isOwnMessage()};
				return;
			}
			// A first incoming message converts the empty conversation into a real one.
			ChatSrvc.saveQueryView(recipient, 0, null);
			setThread(thread);
			refresh(thread);
		}
		if (tail && !tail.following()) $scope.data.newQueryMessages = true;
		else scrollAfterRender(thread);
	});

	$scope.$on('lup-session-restored', function() {
		if (!$scope.canSendQuery()) return;
		var current = opened;
		ChatSrvc.loadChats(window.GWF_USER.id(), true).then(function() {
			if (!active() || opened !== current) return;
			var latest = ChatSrvc.forUser($scope.data.user);
			if (latest && !current.id()) {
				ChatSrvc.saveQueryView(recipient, 0, null);
				setThread(latest);
			}
			else if (latest && String(latest.id()) !== String(current.id()) && latest.updated() > current.updated()) {
				$scope.otherQuery = {thread:latest, mine:false};
			}
			refresh(opened);
		})['catch'](function() {
			if (active() && opened === current) $scope.data.queryError = true;
		});
	});

	$scope.$on('$routeChangeStart', function(event) {
		if (event && event.defaultPrevented) return;
		saveView();
		left = true;
	});
	$scope.$on('$destroy', function() {
		saveView();
		destroyed = true;
		if (boundList) window.jQuery(boundList).off('.placeQuery');
		if (tail) tail.dispose();
	});
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});
