"use strict";
angular.module('LUP').
service('FriendSrvc', function($q, WebsocketSrvc, ErrorSrvc, DialogSrvc, UserSrvc, $timeout, $rootScope) {
	
	var FriendSrvc = this;
	FriendSrvc.busy = {};
	FriendSrvc.unconfirmed = {};
	if ($rootScope) $rootScope.$on('lup-clear-cache', function() {
		FriendSrvc.busy = {};
		FriendSrvc.unconfirmed = {};
	});

	FriendSrvc.needsCheck = function(user) {
		return !!(FriendSrvc.unconfirmed[user.id()] || (user.relationshipUnknown && user.relationshipUnknown()));
	};

	// A missing write acknowledgment is not a rejection by the server.
	// Keep writes locked until the user explicitly asks for a fresh read.
	FriendSrvc.checkStatus = function(user) {
		var id = user.id(), busy = FriendSrvc.busy;
		if (busy[id]) return busy[id];
		if (!FriendSrvc.needsCheck(user) || user.isPreview) return $q.reject();
		var read = UserSrvc.withUser(id, true).then(function(current) {
			if (busy !== FriendSrvc.busy || !current || current.id() !== id) return $q.reject();
			if (current.relationshipUnknown && current.relationshipUnknown()) return $q.reject('FRIEND_UNCONFIRMED');
			delete FriendSrvc.unconfirmed[id];
			return current;
		}).finally(function() { delete busy[id]; });
		return busy[id] = read;
	};

	FriendSrvc.perform = function(user, message, success, request) {
		if (user.isPreview) return $q.reject();
		var id = user.id(), busy = FriendSrvc.busy;
		if (FriendSrvc.needsCheck(user)) return $q.reject('FRIEND_UNCONFIRMED');
		if (busy[id]) return busy[id];
		var sent = WebsocketSrvc.sendBinary(message);
		if ($timeout && request) {
			var receipt = $q.defer();
			var timer = $timeout(function() {
				receipt.reject('FRIEND_UNCONFIRMED');
			}, 10000);
			sent.then(receipt.resolve, receipt.reject);
			sent = receipt.promise;
		}
		var operation = sent.then(function(response) {
			if (busy !== FriendSrvc.busy) return $q.reject();
			return success(response);
		}, function(error) {
			if (busy !== FriendSrvc.busy) return $q.reject();
			// A disconnect can arrive after the write was accepted. A server
			// rejection, in contrast, leaves the original action available.
			if (request && (error === 'err_websocket_connection' || error === 'FRIEND_UNCONFIRMED')) {
				FriendSrvc.unconfirmed[id] = true;
				return $q.reject('FRIEND_UNCONFIRMED');
			}
			throw error;
		}).finally(function() {
			if (timer) $timeout.cancel(timer);
			delete busy[id];
		});
		return busy[id] = operation;
	};

	FriendSrvc.addFriend = function(user, inlineFeedback) {
		console.log('FriendSrvc.addFriend()', user);
		// Request::createForm() expects frq_friend, frq_message and
		// frq_relation in that order. GDT_FriendRelation is a 16-bit enum.
		var gwsMessage = new GWS_Message().cmd(0x1131).sync()
			.write32(user.id())
			.writeString('')
			.write16(1); // friend
		return FriendSrvc.perform(user, gwsMessage, FriendSrvc.sentRequest.bind(FriendSrvc, user, inlineFeedback), true);
	};
	
	FriendSrvc.sentRequest = function(user, inlineFeedback) {
		console.log('FriendSrvc.sentRequest()', user);
		user.JSON.relation_pending = 1;
		UserSrvc.withUser(user.id(), true).catch(angular.noop);
		if (inlineFeedback === true) return;
		ErrorSrvc.showMessage(
				window.t('MSGP_SENT_FRIEND_REQUEST'),
				window.t('MSGT_SENT_FRIEND_REQUEST'));
	};

	// A request belongs to its sender. While it is still unanswered, the
	// location presence card lets that sender revoke it without treating it
	// like an existing friendship.
	FriendSrvc.cancelFriendRequest = function(user) {
		console.log('FriendSrvc.cancelFriendRequest()', user);
		var gwsMessage = new GWS_Message().cmd(0x1136).sync().write32(user.id());
		return FriendSrvc.perform(user,gwsMessage,function(response) {
			user.JSON.relation_pending = 0;
			UserSrvc.withUser(user.id(), true).catch(angular.noop);
			return response;
		}, true);
	};

	FriendSrvc.acceptFriendRequest = function(user) {
		console.log('FriendSrvc.acceptFriendRequest()', user);
		var gwsMessage = new GWS_Message().cmd(0x1132).sync()
			.write32(user.id()).write32(window.GWF_USER.id());
		return FriendSrvc.perform(user,gwsMessage,function(response) {
			UserSrvc.gotUserMessage(response);
			user.JSON.relation_incoming = 0;
			return response;
		}, true);
	};

	FriendSrvc.denyFriendRequest = function(user) {
		console.log('FriendSrvc.denyFriendRequest()', user);
		var gwsMessage = new GWS_Message().cmd(0x1137).sync().write32(user.id());
		return FriendSrvc.perform(user,gwsMessage,function(response) {
			UserSrvc.gotUserMessage(response);
			user.JSON.relation_incoming = 0;
			return response;
		}, true);
	};
	
	FriendSrvc.cannnotAddFriend = function(response) {
		console.log('FriendSrvc.cannnotAddFriend()', response);
		ErrorSrvc.showErrorsForWSFields(null, response);
	};
	
	FriendSrvc.getFriendList = function(user, page) {
		console.log('FriendSrvc.getFriendList()', user, page);
		var gwsMessage = new GWS_Message().cmd(0x0603).sync().write32(user.id()).write16(page);
		return WebsocketSrvc.sendBinary(gwsMessage);
	};
	
	// --- Delete with Confirm --- //
	FriendSrvc.removeFriend = function(friend, canProceed) {
		console.log("FriendSrvc.removeFriend()", friend);
		var defer = $q.defer();
		var dialogURL = "js/pages/friends/lup-friend-delete.html";
		var dialogData = {
			friend: friend,
		};
		DialogSrvc.confirm(dialogURL, dialogData).then(
				function() {
					// A second confirmation must settle its own promise, even while
					// another operation already owns this user's websocket request.
					if (FriendSrvc.busy[friend.id()] || (canProceed && !canProceed()) ||
						(friend.isFriend && !friend.isFriend())) {
						return defer.resolve(null);
					}
					return FriendSrvc.reallyRemoveFriend(friend, defer);
				},
				defer.reject.bind(defer));
		return defer.promise;
	};
	
	FriendSrvc.reallyRemoveFriend = function(friend, defer) {
		console.log("FriendSrvc.reallyRemoveFriend()", friend, defer);
		var gwsMessage = new GWS_Message().cmd(0x1134).sync().write32(friend.id());
		return FriendSrvc.perform(friend,gwsMessage,FriendSrvc.removedFriend.bind(FriendSrvc,friend,defer)).catch(defer.reject);
	};
	
	FriendSrvc.removedFriend = function(friend, defer, gwsMessage) {
		console.log('FriendSrvc.removedFriend()', friend, gwsMessage);
		friend.JSON.relationship = null; // unfriended
		friend.JSON.relation_pending = 0;
		return defer.resolve(gwsMessage);
	};
	
	//////////////////////////////
	// --- Check permission --- //
	//////////////////////////////
	FriendSrvc.isFriendListAllowed = function(user) {
		console.log("FriendSrvc.isFriendListAllowed()", user);
		var gwsMessage = new GWS_Message().cmd(0x1135).sync().write32(user.id());
		return WebsocketSrvc.sendBinary(gwsMessage);
	};
	
	return FriendSrvc;
});
