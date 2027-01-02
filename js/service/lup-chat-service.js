'use strict';
angular.module('LUP').service('ChatSrvc', function($rootScope, $q,
		UserSrvc, WebsocketSrvc, StorageSrvc, TypeSrvc, ErrorSrvc) {
	
	var ChatSrvc = this;
	var session = 0, membership = 0, removedDuringList = null;
	
	ChatSrvc.MESSAGES = {};
	ChatSrvc.QUERIES = [];
	ChatSrvc.CHATROOM = null;
	// CHATROOM means we sent JOIN. Only a fresh presence frame on that
	// connection may unlock the composer, never an old avatar in the room.
	var joinSocket, confirmedRoom;
	function requested(room) {
		return room && ChatSrvc.CHATROOM && String(room.id()) === String(ChatSrvc.CHATROOM.id());
	}
	ChatSrvc.roomConfirmed = function(room) {
		return !!(requested(room) && confirmedRoom === ChatSrvc.CHATROOM &&
			joinSocket === WebsocketSrvc.SOCKET && room.isSelfInRoom());
	};
	ChatSrvc.confirmRoom = function(room) {
		if (!requested(room) || !joinSocket || joinSocket !== WebsocketSrvc.SOCKET ||
			!room.isSelfInRoom() || confirmedRoom === ChatSrvc.CHATROOM) return;
		confirmedRoom = ChatSrvc.CHATROOM;
		$rootScope.$broadcast('lup-room-confirmed', room);
	};
	$rootScope.$on('gws-ws-disconnect', function() {
		membership++;
		joinSocket = confirmedRoom = null;
		if (ChatSrvc.CHATROOM) ChatSrvc.interruptedRoom = ChatSrvc.CHATROOM;
		ChatSrvc.CHATROOM = null;
	});
	// Small, live event summary shown above a room conversation. Keep only the
	// newest relevant event of each type; full history remains in the chat.
	ChatSrvc.EVENTS = {shout: null, join: null};
	// Null until the first server count. Unopened threads only have metadata.
	ChatSrvc.UNREAD = null;
	ChatSrvc.CHATS_LOADED = false;
	ChatSrvc.CHATS_LOADING = null;

	ChatSrvc.noteEvent = function(type, room, user, text, time) {
		ChatSrvc.EVENTS[type] = {room: room, user: user, text: text || '', time: time};
		if (type === 'join' || type === 'shout') {
			$rootScope.$broadcast('lup-room-activity', room);
		}
	};

	ChatSrvc.eventForRoom = function(type, room) {
		var event = ChatSrvc.EVENTS[type];
		return event && room && event.room && event.room.id() === room.id() ? event : null;
	};
	
	/**
	 * Join a channel
	 */
	ChatSrvc.join = function(room, password, retry) {
		if (!room.id()) {
			return $q.reject("Cannot join blank dummy Room");
		}
		var ticket = ++membership;
		return WebsocketSrvc.withConnection().then(function() {
		if (ticket !== membership) return $q.reject('err_websocket_connection');
		if (room.inChatRange && !room.inChatRange()) return $q.reject('err_room_not_near');
		// Routes and websocket refreshes can recreate the Room object. Presence is
		// keyed by room id, not by that transient JavaScript object identity.
		if (requested(room) && (!retry || ChatSrvc.roomConfirmed(room))) {
			console.log('ChatSrvc.join() nothing todo');
			var defer = $q.defer();
			defer.resolve();
			return defer.promise;
		} else {
			var previousRoom = requested(room) ? null : ChatSrvc.CHATROOM;
			var sendJoin = function() {
			if (ticket !== membership) return $q.reject('err_websocket_connection');
			// A connection (or the previous PART) can settle after leaving the venue.
			var pos = window.GWF_POSITION, socket = WebsocketSrvc.SOCKET;
			if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lng) ||
				(room.inChatRange && !room.inChatRange())) return $q.reject('err_room_not_near');
			joinSocket = confirmedRoom = null;
			var gwsMessage = new GWS_Message().cmd(0x1103);
			gwsMessage.write32(room.id());
			gwsMessage.writeFloat(pos.lat).writeFloat(pos.lng);
			gwsMessage.writeString(password||"");
			return WebsocketSrvc.sendBinary(gwsMessage).then(function(){
				if (ticket !== membership || socket !== WebsocketSrvc.SOCKET) return $q.reject('err_websocket_connection');
				joinSocket = socket;
				ChatSrvc.interruptedRoom = null;
				ChatSrvc.CHATROOM = room;
			}, function(error) {
				if (ticket === membership) ChatSrvc.CHATROOM = null;
				// Do not turn a rejected GPS/server join into a false success. The
				// caller must keep the composer closed until membership is confirmed.
				return $q.reject(error);
			});
			};
			// Presence is exclusive: moving to another venue always parts the old
			// room first, so a person cannot remain shown as online in both cards.
			if (previousRoom) {
				return ChatSrvc.part(previousRoom, true).then(sendJoin, sendJoin);
			}
			return sendJoin();
		}
		});
	};
	
	ChatSrvc.part = function(room, switching) {
		if (!switching) ++membership;
		joinSocket = confirmedRoom = null;
		ChatSrvc.interruptedRoom = null;
		console.log('ChatSrvc.part()', room);
		ChatSrvc.CHATROOM = null; // Clear active chate beforehand... can't hurt, or might even fix out of sync?
		var gwsMessage = new GWS_Message().cmd(0x1104).write32(room.id()); // Send PART command
		return WebsocketSrvc.sendBinary(gwsMessage);
	};

	/* Server-side radius enforcement can part us without a local button click.
	 * Keep the client-side active-room marker in the same state as presence, or
	 * a later Join button would incorrectly resolve as "already joined". */
	ChatSrvc.leftRoom = function(room, user) {
		if (user && user.isSelf && user.isSelf() && requested(room)) {
			joinSocket = confirmedRoom = null;
			ChatSrvc.CHATROOM = null;
		}
	};
	
	ChatSrvc.sendMessage = function(room, message, receipt) {
		var joinRevision = membership;
		receipt = receipt || {};
		var owner = session, from = window.GWF_USER.id(), target = room.id();
		// The server replies to the sender separately from the room broadcast.
		// Hold the draft until that reply arrives and render the echo exactly once.
		var gwsMessage = new GWS_Message().cmd(0x1107).sync();
		gwsMessage.write32(target);
		gwsMessage.writeString(message);
		return WebsocketSrvc.sendBinary(gwsMessage, receipt).then(function(reply) {
			if (owner !== session || !same(from, window.GWF_USER.id()) || !validFrame(reply, 0x1107) ||
				!reply.canRead(13)) return $q.reject('err_websocket_connection');
			// The sync id alone cannot establish who sent what to which room.
			// Restore the cursor for the normal room-message handler.
			var start = reply.index();
			reply.read32(); // creation time
			var sender = reply.read32(), destination = reply.read32(), text = reply.readString();
			if (reply.TRUNCATED || reply.hasMore() || !same(from, sender) ||
				!same(target, destination) || text !== message) return $q.reject('err_websocket_connection');
			reply.index(start);
			$rootScope.$broadcast('gws-ws-message', reply);
		}, function(error) {
			// PHP localizes error text. Require fresh membership proof after
			// a rejection without guessing why or automatically joining again.
			if (receipt.rejected && owner === session && joinRevision === membership && requested(room)) {
				confirmedRoom = null;
			}
			return $q.reject(error);
		});
	};

	/** Send a paid broadcast without pretending the sender joined every room. */
	ChatSrvc.sendShout = function(radius, message, center) {
		var radiusKM = Math.max(0.001, Number(radius) || 0);
		/* The leading integer is the legacy whole-kilometre radius. */
		var gwsMessage = new GWS_Message().cmd(0x1166).sync().write32(Math.ceil(radiusKM)).writeString(message);
		/* Optional centre follows the legacy payload, keeping older clients valid. */
		if (center && Number.isFinite(Number(center.lat)) && Number.isFinite(Number(center.lng))) {
			gwsMessage.writeFloat(Number(center.lat)).writeFloat(Number(center.lng));
			gwsMessage.write32(Math.round(radiusKM * 1000));
		}
		return WebsocketSrvc.sendBinary(gwsMessage).then(function(reply) {
			var result = {
				credits: reply.read32(),
				radius: reply.read32() / 1000,
				locations: reply.read32(),
				recipients: reply.read32()
			};
			window.GWF_USER.JSON.user_credits = result.credits;
			$rootScope.$broadcast('lup-credits-changed', result.credits);
			return result;
		});
	};

	///////////
	// Query //
	///////////
	// Drafts and reading positions live only in this tab, never in storage.
	var queryViews = new Map(), pendingSends = new Map(), removedIds = new Set();
	function viewKey(userId, threadId) {
		return GWF_USER.id() + '/' + userId + '/' + (threadId || 0);
	}
	function copyView(state) {
		return {draft: state.draft || '', anchor: state.anchor ? Object.assign({}, state.anchor) : null};
	}
	ChatSrvc.getQueryView = function(userId, threadId) {
		var key = viewKey(userId, threadId), state = queryViews.get(key);
		if (!state) return null;
		queryViews.delete(key);
		queryViews.set(key, state);
		return copyView(state);
	};
	ChatSrvc.saveQueryView = function(userId, threadId, state) {
		var key = viewKey(userId, threadId);
		queryViews.delete(key);
		if (!state) return;
		queryViews.set(key, copyView(state));
		if (queryViews.size > 24) queryViews.delete(queryViews.keys().next().value);
	};

	function same(a, b) { return String(a) === String(b); }
	function validId(id) { return /^[1-9][0-9]*$/.test(String(id)) && Number(id) <= 0xffffffff; }
	function pairMatches(thread, a, b) {
		return (same(thread.userAId(), a) && same(thread.userBId(), b)) ||
			(same(thread.userAId(), b) && same(thread.userBId(), a));
	}
	function validFrame(response, cmd) {
		return response && !response.TRUNCATED && (!response.readCmd || response.readCmd() === cmd);
	}

	ChatSrvc.forMessage = function(message) {
		var thread = ChatSrvc.forThreadId(message.threadId());
		if (!thread) {
			thread = new LUP_QueryThread({
				lupqt_id: message.threadId(),
				lupqt_user_a: message.fromId(),
				lupqt_user_b: message.toId(),
				lupqt_updated: message.sent(),
				lupqt_last_text: message.text()
			});
			ChatSrvc.QUERIES.push(thread);
		}
		return thread;
	};

	ChatSrvc.forThreadId = function(threadId) {
		for (var i in ChatSrvc.QUERIES) {
			if (String(ChatSrvc.QUERIES[i].id()) === String(threadId)) {
				return ChatSrvc.QUERIES[i];
			}
		}
		return null;
	};

	ChatSrvc.forUser = function(user) {
		var thread = null;
		for (var i in ChatSrvc.QUERIES) {
			var candidate = ChatSrvc.QUERIES[i];
			if (pairMatches(candidate, GWF_USER.id(), user.id()) &&
				(!thread || candidate.updated() > thread.updated() ||
				(candidate.updated() === thread.updated() && Number(candidate.id()) > Number(thread.id())))) {
				thread = candidate;
			}
		}
		return thread;
	};

	ChatSrvc.draftForUser = function(user) {
		var ownId = Number(window.GWF_USER.id());
		var otherId = Number(user.id());
		return new LUP_QueryThread({
			lupqt_id: 0,
			lupqt_user_a: Math.min(ownId, otherId),
			lupqt_user_b: Math.max(ownId, otherId),
			lupqt_updated: 0,
			lupqt_last_text: ''
		});
	};
	ChatSrvc.queryPending = function(userId) {
		var pending = pendingSends.get(String(userId));
		return pending ? pending.promise : null;
	};
	ChatSrvc.sendQuery = function(user, message, threadId, draft) {
		var owner = session, from = GWF_USER.id(), to = user.id();
		var source = ChatSrvc.forThreadId(threadId);
		if (!validId(from) || !validId(to) || (source && !pairMatches(source, from, to))) {
			return $q.reject('err_websocket_connection');
		}
		var key = String(to), active = pendingSends.get(key);
		if (active) return active.text === message ? active.promise : $q.reject('err_websocket_connection');
		if (draft === undefined) draft = message;
		var gwsMessage = new GWS_Message().cmd(0x1108).sync();
		gwsMessage.write32(to);
		gwsMessage.writeString(message);
		var pending = WebsocketSrvc.sendBinary(gwsMessage).then(function(response) {
			if (session !== owner || !same(from, GWF_USER.id())) return;
			var sent = ChatSrvc.loadMessage(response, {from: from, to: to, text: message});
			if (!sent) return $q.reject('err_websocket_connection');
			// A user can have left this thread and started a different draft.
			var saved = queryViews.get(viewKey(to, threadId));
			if (saved && saved.draft === draft) saved.draft = '';
			if (!ChatSrvc.receiveQuery(sent)) return sent;
			sent.effect = 'blubble';
			$rootScope.updateNotificationCount();
			$rootScope.$broadcast('lup-query-message', sent);
			return sent;
		});
		pendingSends.set(key, {text: message, promise: pending});
		function release() { if (ChatSrvc.queryPending(to) === pending) pendingSends.delete(key); }
		pending.then(release, release);
		return pending;
	};
	
	ChatSrvc.reset = function() {
		++session;
		++membership;
		joinSocket = confirmedRoom = null;
		queryViews.clear();
		pendingSends.clear();
		removedIds.clear();
		removedDuringList = null;
		ChatSrvc.interruptedRoom = null;
		ChatSrvc.CHATROOM = null;
		ChatSrvc.EVENTS = {shout:null, join:null};
		console.log('ChatSrvc.reset()');
		ChatSrvc.QUERIES = [];
		ChatSrvc.MESSAGES = {};
		ChatSrvc.UNREAD = null;
		ChatSrvc.loadingState = null;
		ChatSrvc.CHATS_LOADED = false;
		ChatSrvc.CHATS_LOADING = null;
	};
	
	ChatSrvc.receiveQuery = function(message) {
		if (!message) return false;
		var thread = ChatSrvc.forMessage(message);
		if (!thread.addNewMessage(message)) return false;
		if (ChatSrvc.UNREAD !== null && !message.readMyself()) {
			ChatSrvc.UNREAD++;
		}
		return true;
	};

	ChatSrvc.unreadMessages = function() {
		if (ChatSrvc.UNREAD !== null) return ChatSrvc.UNREAD;
		var count = 0;
		for (var i in ChatSrvc.QUERIES) {
			var query = ChatSrvc.QUERIES[i];
			count += query.unreadCount();
		}
		console.log('ChatSrvc.unreadMessages()', count);
		return count;
	};
	
	// A delayed snapshot, direct delivery and receipt can all describe one row.
	function mergeStatus(message, delivered, read, ack) {
		var wasUnread = !message.readMyself();
		message.JSON.lupqm_delivered = Math.max(message.delivered() || 0, delivered || 0);
		message.JSON.lupqm_read = Math.max(message.read() || 0, read || 0);
		message.JSON.lupqm_ack = Math.max(message.JSON.lupqm_ack || 0, ack || 0);
		if (ChatSrvc.UNREAD !== null && wasUnread && message.isRead() && ChatSrvc.forThreadId(message.threadId())) {
			ChatSrvc.UNREAD = Math.max(0, ChatSrvc.UNREAD - 1);
		}
		return message;
	}

	ChatSrvc.parseQueryMessageRead = function(gwsMessage, expectedId) {
		if (!validFrame(gwsMessage, 0x1109)) return null;
		var msgId = gwsMessage.read32(), message = ChatSrvc.MESSAGES[msgId];
		if (!message || (expectedId !== undefined && !same(expectedId, msgId))) return null;
		// payloadStatus() uses whole seconds. TypeSrvc decodes GDO times in ms.
		var delivered = gwsMessage.read32() * 1000, read = gwsMessage.read32() * 1000, ack = gwsMessage.read8();
		if (gwsMessage.TRUNCATED || (gwsMessage.hasMore && gwsMessage.hasMore())) return null;
		return mergeStatus(message, delivered, read, ack);
	};
	
	ChatSrvc.updateReadState = function(queryMessage) {
		if ( (queryMessage.pending) || (queryMessage.isRead()) ) {
			return $q.resolve(queryMessage);
		}
		queryMessage.pending = true;
		var owner = session;
		var gwsMessage = new GWS_Message().cmd(0x1109).sync().write32(queryMessage.id());
		return WebsocketSrvc.sendBinary(gwsMessage).then(
				function(gwsMessage) {
					if (session !== owner) return;
					var message = ChatSrvc.parseQueryMessageRead(gwsMessage, queryMessage.id());
					if (!message) return $q.reject('err_websocket_connection');
					$rootScope.updateNotificationCount();
					return message;
				})['finally'](function() {
					queryMessage.pending = false;
				});
	};
	
	ChatSrvc.markRead = function(lupMessage) {
		lupMessage.read = true;
	};
	
	////////////////////////////
	// --- new DB queries --- //
	////////////////////////////
	ChatSrvc.loadChats = function(userId, refresh) {
		if (!validId(userId) || !same(userId, GWF_USER.id())) return $q.reject('err_websocket_connection');
		if (ChatSrvc.CHATS_LOADING) {
			return ChatSrvc.CHATS_LOADING;
		}
		if (ChatSrvc.CHATS_LOADED && !refresh) return $q.when(ChatSrvc.QUERIES);
		var gwsMessage = new GWS_Message().cmd(0x110A).sync();
		// Exclude only confirmations that postdate this exact list request.
		var excluded = removedDuringList = new Set();
		var request = WebsocketSrvc.sendBinary(gwsMessage).then(function(response) {
			if (request !== ChatSrvc.CHATS_LOADING || !same(userId, GWF_USER.id())) return [];
			var chats = ChatSrvc.loadedChats(response, excluded);
			if (!chats) return $q.reject('err_websocket_connection');
			ChatSrvc.CHATS_LOADED = true;
			return chats;
		});
		ChatSrvc.CHATS_LOADING = request;
		function release() {
			if (request === ChatSrvc.CHATS_LOADING) {
				ChatSrvc.CHATS_LOADING = null;
				removedDuringList = null;
			}
		}
		request.then(release, release);
		return request;
	};
	
	ChatSrvc.loadedChats = function(response, excluded) {
		if (!validFrame(response, 0x110A)) return null;
		var rows = [], own = GWF_USER.id();
		while(response.hasMore()) {
			var thread = ChatSrvc.loadThread(response);
			if (response.TRUNCATED || !validId(thread.id()) || !validId(thread.userAId()) || !validId(thread.userBId()) ||
				(!same(thread.userAId(), own) && !same(thread.userBId(), own))) return null;
			if (excluded && excluded.has(String(thread.id()))) continue;
			var current = ChatSrvc.forThreadId(thread.id());
			if (current && !pairMatches(current, thread.userAId(), thread.userBId())) return null;
			rows.push(thread);
		}
		rows.forEach(function(row) {
			var current = ChatSrvc.forThreadId(row.id());
			if (!current) ChatSrvc.QUERIES.push(row);
			else if (row.updated() > current.updated()) {
				// Preserve the bound thread, loaded messages and any pending history.
				current.JSON.lupqt_updated = row.updated();
				current.JSON.lupqt_last_text = row.lastText();
			}
		});
		return ChatSrvc.QUERIES;
	};

	ChatSrvc.loadThread = function(response) {
		var thread = new LUP_QueryThread();
		TypeSrvc.parseBinaryGDO(response, "GDO\\LinkUUp\\LUP_QueryThread", thread);
		return thread;
	};
	
	ChatSrvc.getMessage = function(messageId) {
		if (ChatSrvc.MESSAGES[messageId]) {
			return ChatSrvc.MESSAGES[messageId];
		}
		var message = LUP_QueryMessage.blank();
		message.JSON.lupqm_id = messageId;
		ChatSrvc.MESSAGES[messageId] = message;
		return message;
	};
	
	function storeMessage(row) {
		var current = ChatSrvc.MESSAGES[row.id()];
		if (!current || !current.threadId()) {
			ChatSrvc.MESSAGES[row.id()] = row;
			return row;
		}
		return mergeStatus(current, row.delivered(), row.read(), row.JSON.lupqm_ack);
	}

	ChatSrvc.loadMessage = function(response, expected) {
		// Decode away from the cache. Verify the frame and participants before
		// touching a message already bound to another view.
		var history = expected && expected.thread;
		if (!validFrame(response, history ? 0x110B : 0x1108)) return null;
		var row = new LUP_QueryMessage();
		TypeSrvc.parseBinaryGDO(response, "GDO\\LinkUUp\\LUP_QueryMessage", row);
		if (response.TRUNCATED || (!history && response.hasMore()) ||
			!validId(row.id()) || !validId(row.threadId()) || !validId(row.fromId()) || !validId(row.toId()) ||
			typeof row.text() !== 'string') return null;
		if (!history && removedIds.has(String(row.id()))) return null;
		var own = GWF_USER.id(), thread = history || ChatSrvc.forThreadId(row.threadId());
		if (!same(row.fromId(), own) && !same(row.toId(), own)) return null;
		if (thread && (!same(row.threadId(), thread.id()) || !pairMatches(thread, row.fromId(), row.toId()))) return null;
		if (!history && (expected ?
			!same(row.fromId(), expected.from) || !same(row.toId(), expected.to) || row.text() !== expected.text :
			!same(row.toId(), own))) return null;
		var current = ChatSrvc.MESSAGES[row.id()];
		if (current && current.threadId() && (!same(current.threadId(), row.threadId()) ||
			!same(current.fromId(), row.fromId()) || !same(current.toId(), row.toId()) || current.text() !== row.text())) return null;
		return history ? row : storeMessage(row);
	};
	
	ChatSrvc.loadThreadMessages = function(thread) {
		if (!thread || !thread.id()) {
			return $q.resolve(thread);
		}
		if (thread.loading) {
			return thread.loading;
		}
		var gwsMessage = new GWS_Message().cmd(0x110B).sync();
		gwsMessage.write32(thread.id());
		var owner = session, own = GWF_USER.id();
		var pending = WebsocketSrvc.sendBinary(gwsMessage).then(function(response) {
			if (owner !== session || !same(own, GWF_USER.id()) || ChatSrvc.forThreadId(thread.id()) !== thread) return;
			if (!validFrame(response, 0x110B)) return $q.reject('err_websocket_connection');
			var rows = [];
			while (response.hasMore()) {
				var row = ChatSrvc.loadMessage(response, {thread: thread});
				if (!row) return $q.reject('err_websocket_connection');
				rows.push(row);
			}
			rows.forEach(function(message) { thread.addMessage(storeMessage(message)); });
			$rootScope.updateNotificationCount();
			return thread;
		});
		thread.loading = pending;
		function release() { if (thread.loading === pending) thread.loading = null; }
		pending.then(release, release);
		return pending;
	};
	
	ChatSrvc.deleteQuery = function(chat) {
		var gwsMessage = new GWS_Message().cmd(0x110C).sync();
		gwsMessage.write32(chat.id());
		var owner = session;
		function success(reply) { if (session === owner) return ChatSrvc.deletedQuery(chat, reply); }
		return WebsocketSrvc.sendBinary(gwsMessage).then(success);
	};
	
	ChatSrvc.deletedQuery = function(chat, gwsMessage) {
		if (!validFrame(gwsMessage, 0x110C)) return $q.reject('err_websocket_connection');
		var numDeleted = gwsMessage.read32();
		if (gwsMessage.TRUNCATED || !Number.isInteger(numDeleted) || numDeleted < 1) return $q.reject('err_websocket_connection');
		if (removedDuringList) removedDuringList.add(String(chat.id()));
		var index = ChatSrvc.QUERIES.indexOf(chat);
		if (index > -1) {
			if (ChatSrvc.UNREAD !== null) {
				ChatSrvc.UNREAD = Math.max(0, ChatSrvc.UNREAD - chat.unreadCount());
			}
			// A repeated delivery must not revive the deleted thread. Only retain
			// its IDs for this session; the server decides what a later history shows.
			chat.messages.forEach(function(message) {
				removedIds.add(String(message.id()));
				delete ChatSrvc.MESSAGES[message.id()];
			});
			ChatSrvc.saveQueryView(same(chat.userAId(), GWF_USER.id()) ? chat.userBId() : chat.userAId(), chat.id(), null);
			ChatSrvc.QUERIES.splice(index, 1);
			$rootScope.updateNotificationCount();
		}
		ErrorSrvc.showMessage(t('MSG_CHAT_DELETED', {amount:numDeleted}));
		return gwsMessage;
	};
	
	return ChatSrvc;
});
