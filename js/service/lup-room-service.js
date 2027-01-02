"use strict";
/**
 * Rooms cache.
 */
angular.module('LUP').
service('RoomSrvc', function($q, UserSrvc, LogoSrvc, CategorySrvc, PositionSrvc, WebsocketSrvc, TypeSrvc) {
	var RoomSrvc = this;
	// Presence always reflects the server roster, including on local hosts.
	RoomSrvc.displayUsers = function(room) { return room && room.USERS || []; };


	// One addressed response, never part of the shared roster or room cache.
	RoomSrvc.readVisitorBios = function(roomId, ids) {
		var wanted = new Set(ids);
		if (!roomId || !ids.length || ids.length > 24 || ids.length !== wanted.size ||
			ids.some(function(id) { return !Number.isInteger(id) || id < 1 || id > 0xFFFFFFFF; })) {
			return $q.reject('Invalid visitor list');
		}
		var msg = new GWS_Message().cmd(0x1128).sync().write32(roomId).write8(ids.length);
		ids.forEach(function(id) { msg.write32(id); });
		return WebsocketSrvc.sendBinary(msg).then(function(reply) {
			var texts = Object.create(null);
			if (reply.CMD !== 0x1128 || !reply.canRead(5) || (reply.read32() >>> 0) !== roomId) throw new Error('Unexpected room');
			var n = reply.read8();
			if (n > wanted.size) throw new Error('Unexpected count');
			for (var i = 0; i < n; i++) {
				if (!reply.canRead(5)) throw new Error('Incomplete guest');
				var id = reply.read32() >>> 0;
				if (!wanted.delete(id)) throw new Error('Unexpected guest');
				texts[id] = reply.readString();
			}
			if (reply.TRUNCATED || reply.hasMore()) throw new Error('Incomplete guest list');
			return texts;
		});
	};

	// Assign services to LUPRoom model.
	LUPRoom.LogoSrvc = LogoSrvc;
	LUPRoom.UserSrvc = UserSrvc;
	LUPRoom.CategorySrvc = CategorySrvc;
	
	////////////////////
	// --- Static --- //
	////////////////////
	RoomSrvc.NEW_BLANK_ROOM = function(roomId) {
		return new LUPRoom({
			room_id: roomId,
			room_creator_id: 0,
			room_name: '',
			room_info: '',
			room_hours: '',
			room_phone: '',
			room_www: '',
			room_pos_lat: null,
			room_pos_lng: null,
			room_color: '000000',
			room_category: null,
			address_zip: '',
			address_street: '',
			address_city: '',
		});
	};

	RoomSrvc.CACHE = {};
	RoomSrvc.NUM_ROOMS = -1;
	RoomSrvc.BLANK_ROOM = RoomSrvc.NEW_BLANK_ROOM(0);

	///////////////////////////
	// --- Binary Parser --- //
	///////////////////////////
	RoomSrvc.parseRoomsMessage = function(gwsMessage) {
		var rooms = [];
		while (gwsMessage.hasMore()) {
			var room = RoomSrvc.parseRoomMessage(gwsMessage);
			RoomSrvc.CACHE[room.id()] = room;
			rooms.push(room);
		}
		return rooms;
	};
	
	RoomSrvc.parseRoomMessage = function(gwsMessage) {
		var roomid = gwsMessage.read32();
		gwsMessage.moveIndex(-4);
		var room = RoomSrvc.CACHE[roomid] ? RoomSrvc.CACHE[roomid] : new LUPRoom({room_id: roomid});
		TypeSrvc.parseBinaryGDO(gwsMessage, "GDO\\LinkUUp\\LUP_Room", room);
		TypeSrvc.parseBinaryGDO(gwsMessage, "GDO\\Address\\GDO_Address", room);
		RoomSrvc.parseRoomMessageUsers(room, gwsMessage);
		return room;
	};
	
	RoomSrvc.parseRoomMessageUsers = function(room, gwsMessage) {
		// A room-list response is authoritative. Rebuild its visitor list rather
		// than appending to a stale one left over from a previous screen or socket.
		room.USERS = [];
		var uid = 0;
		while (uid = gwsMessage.read32()) {
			var user = UserSrvc.getOrCreate(uid);
			room.addUser(user);
		}
	};
	
	////////////////////////
	// --- Room query --- //
	////////////////////////
	// Direct deep links can receive binary rooms before Core.GetTypes finishes.
	// Keep the response intact until metadata is ready; missing metadata rejects
	// the request so callers can retry rather than cache an incomplete room.
	function withRoomTypes(parse) {
		return TypeSrvc.withTypes().then(function() {
			var fields = TypeSrvc.FIELDS;
			if (!TypeSrvc.TYPES || !fields || !fields['GDO\\LinkUUp\\LUP_Room'] || !fields['GDO\\Address\\GDO_Address']) {
				return $q.reject('Room metadata unavailable. Please retry.');
			}
			return parse();
		});
	}
	RoomSrvc.ROOM_LOADING = {};
	RoomSrvc.withRoom = function(roomId, refresh, shouldApply) {
		var loading = RoomSrvc.ROOM_LOADING, cache = RoomSrvc.CACHE;
		var pending = loading[roomId];
		// Share a request only while its owning view is still active.
		if (pending && (!pending.currentView || pending.currentView())) return pending;
		var cached = RoomSrvc.CACHE[roomId];
		// getOrCreate installs a blank immediately for legacy model references.
		// That placeholder is not a completed room and must not mask a retry.
		if (!refresh && cached && cached.name()) return $q.when(cached);
		if (!cached) RoomSrvc.CACHE[roomId] = RoomSrvc.NEW_BLANK_ROOM(roomId);
		var message = new GWS_Message().cmd(0x1102).sync().write32(roomId);
		var request = WebsocketSrvc.sendBinary(message).then(function(response) {
			return withRoomTypes(function() {
				if (cache !== RoomSrvc.CACHE || loading[roomId] !== request ||
					(shouldApply && !shouldApply())) return;
				var room = RoomSrvc.parseRoomMessage(response);
				RoomSrvc.CACHE[room.id()] = room;
				return room;
			});
		});
		request.currentView = shouldApply;
		loading[roomId] = request;
		function finished() { if (loading[roomId] === request) delete loading[roomId]; }
		request.then(finished, finished);
		return request;
	};

	RoomSrvc.getRoom = function(roomId) {
		const room = RoomSrvc.CACHE[roomId] ? RoomSrvc.CACHE[roomId] : null;
		console.log('RoomSrvc.getRoom()', roomId, room);
		return room;
	};

	RoomSrvc.getOrCreate = function(roomId) {
		if (RoomSrvc.CACHE[roomId]) {
			return RoomSrvc.CACHE[roomId];
		}
		else {
			RoomSrvc.withRoom(roomId).then(null, function() { /* Background placeholder; explicit loads can retry. */ });
			return RoomSrvc.CACHE[roomId];
		}
	};
	
	RoomSrvc.withUsers = function(room) {
		console.log('RoomSrvc.withUsers()', room);
		var defer = $q.defer();
		var gwsMessage = new GWS_Message().cmd(0x1125).sync().write32(room.id());
		var success = RoomSrvc.gotRoomUsers.bind(RoomSrvc, defer);
		return WebsocketSrvc.sendBinary(gwsMessage).then(success, defer.reject);
	};
	
	RoomSrvc.gotRoomUsers = function(defer, gwsMessage) {
		console.log('RoomSrvc.gotRoomUsers()', gwsMessage.dump());
		var roomId = gwsMessage.read32();
		var room = RoomSrvc.CACHE[roomId];
		if (!room) {
			return defer.reject("no such room");
		}
		room.USERS = [];
		while (gwsMessage.hasMore()) {
			var user = UserSrvc.getOrCreate(gwsMessage.read32());
			room.addUser(user);
		}
		defer.resolve(room);
	};
	
	RoomSrvc.getRoomsForUser = function(user) {
		var rooms = [];
		for (var roomId in RoomSrvc.CACHE) {
			var room = RoomSrvc.CACHE[roomId];
			if (room.isUserInRoom(user)) {
				rooms.push(room);
			}
		}
		console.log('RoomSrvc.getRoomsForUser()', user, rooms);
		return rooms;
	};
	
	
	RoomSrvc.sortDistance = function(a, b) {
		// Keep live RoomAdded events in exactly the same predictable order as a
		// freshly fetched room list: chat-range first, then nearest distance. A
		// missing GPS position must not turn the comparator into NaN/undefined,
		// because browsers are then free to leave the newly appended room anywhere.
		var aInRange = a.inChatRange();
		var bInRange = b.inChatRange();
		if (aInRange !== bInRange) {
			return aInRange ? -1 : 1;
		}
		var aDistance = a.distance();
		var bDistance = b.distance();
		aDistance = Number.isFinite(aDistance) ? aDistance : Number.POSITIVE_INFINITY;
		bDistance = Number.isFinite(bDistance) ? bDistance : Number.POSITIVE_INFINITY;
		if (aDistance !== bDistance) {
			return aDistance - bDistance;
		}
		var nameOrder = String(a.name() || '').localeCompare(String(b.name() || ''));
		return nameOrder || (a.id() - b.id());
	};
	
	RoomSrvc.loadRoomsPage = function(position, page, per_page, current) {
		var cache = RoomSrvc.CACHE;
		var gwsMessage = new GWS_Message().cmd(0x1101).sync()
			.writeFloat(position.lat).writeFloat(position.lng).write32(page).write32(per_page);
		return WebsocketSrvc.sendBinary(gwsMessage).then(function(msg) {
			return withRoomTypes(function() {
				if (cache !== RoomSrvc.CACHE || (current && !current())) return [];
				RoomSrvc.NUM_ROOMS = msg.read32();
				return RoomSrvc.parseRoomsMessage(msg);
			});
		});
	};
	// Convenience for the few non-rail screens which only need nearby markers.
	// The rail itself owns pagination. A missing position never falls back to a
	// public 0,0 catalogue request.
	RoomSrvc.withRooms = function() {
		if (!PositionSrvc.hasPosition(true)) {
			return $q.reject('GPS position required for locations.');
		}
		if (RoomSrvc.ROOMS_LOADING) {
			return RoomSrvc.ROOMS_LOADING;
		}
		var position = PositionSrvc.CURRENT;
		var request = RoomSrvc.loadRoomsPage(position, 1, 10);
		var busy = request['finally'](function() {
			if (RoomSrvc.ROOMS_LOADING === busy) RoomSrvc.ROOMS_LOADING = null;
		});
		RoomSrvc.ROOMS_LOADING = busy;
		return RoomSrvc.ROOMS_LOADING;
	};

	RoomSrvc.searchRooms = function(query, current) {
		var cache = RoomSrvc.CACHE;
		var gwsMessage = new GWS_Message().cmd(0x1163).sync().writeString(query);
		return WebsocketSrvc.sendBinary(gwsMessage).then(function(msg) {
			return withRoomTypes(function() {
				if (cache !== RoomSrvc.CACHE || (current && !current())) return [];
				return RoomSrvc.parseRoomsMessage(msg);
			});
		});
	};
	
	RoomSrvc.part = function(room) {
		console.log('RoomSrvc.part()', room);
		var gwsMessage = new GWS_Message().cmd(0x1104).write32(room.id());
		return WebsocketSrvc.sendBinary(gwsMessage);
	};

	
	return RoomSrvc;
});
