"use strict";
angular.module('LUP').
service('UserSrvc', function($q, $rootScope, WebsocketSrvc, EnumSrvc, RequestSrvc, AuthSrvc) {
	var UserSrvc = this, pendingUsers = Object.create(null);

	UserSrvc.CACHE = {};

	////////////
	// Logout //
	////////////
	UserSrvc.loggedIn = function(user) {
		console.log('UserSrvc.loggedIn()');
		UserSrvc.CACHE[user.id()] = user;
	};

	UserSrvc.logout = function() {
		console.log('UserSrvc.logout()');
		return AuthSrvc.logout().then(UserSrvc.loggedOut);
	};

	UserSrvc.loggedOut = function(gwsMessage) {
		window.GWF_USER.update(JSON.parse(gwsMessage), true);
		UserSrvc.CACHE = {};
	};

	///////////////////////////
	// --- Binary Parser --- //
	///////////////////////////
	UserSrvc.parseUserMessage = function(gwsMessage) {
		console.log('UserSrvc.parseUserMessage()', gwsMessage);
		if (gwsMessage.hasMore()) {
			return {
				user_id: gwsMessage.read32(),
				user_type: EnumSrvc.userTypeToEnum(gwsMessage.read16()),
				user_level: gwsMessage.read32(),
				user_name: gwsMessage.readString(),
				user_guest_name: gwsMessage.readString(),
				avatar_version: gwsMessage.read32(),
				user_gender: EnumSrvc.genderToEnum(gwsMessage.read16()),
				lup_sexo: EnumSrvc.sexoToEnum(gwsMessage.read16()),
				lup_interest: EnumSrvc.interestToEnum(gwsMessage.read16()),
				relationship: EnumSrvc.relationshipToEnum(gwsMessage.read16()),
				relation_pending: gwsMessage.read8(),
				relation_incoming: gwsMessage.read8(),
				user_country: gwsMessage.readString(),
				lup_friends: gwsMessage.read32(),
				lup_status: gwsMessage.readString(),
				lup_vip: gwsMessage.read8(),
				lup_likes: gwsMessage.read32(),
				lup_chat_sent: gwsMessage.read32(),
				lup_query_sent: gwsMessage.read32(),
				lup_query_received: gwsMessage.read32(),
				lup_visits: gwsMessage.read32(),
				lup_cuddles: gwsMessage.read32(),
				user_credits: gwsMessage.read32(),
				// The title is purely decorative, so retain a safe local fallback.
				lup_role: gwsMessage.hasMore() ? gwsMessage.readString() : '',
				user_bot: gwsMessage.hasMore() ? gwsMessage.read8() : 0,
			};
		}
	};

	UserSrvc.parseGWFUserMessage = function(gwsMessage) {
		console.log('UserSrvc.parseGWFUserMessage()', gwsMessage);
		if (gwsMessage.hasMore()) {
			return {
				user_id: gwsMessage.read32(),
				user_type: EnumSrvc.userTypeToEnum(gwsMessage.read16()),
				user_name: gwsMessage.readString(),
				user_guest_name: gwsMessage.readString(),
				user_real_name: gwsMessage.readString(),
				user_email: gwsMessage.readString(),
				user_level: gwsMessage.read32(),
				user_credits: gwsMessage.read32(),
				user_email_fmt: EnumSrvc.emailFormatToEnum(gwsMessage.read16()),
				user_gender: EnumSrvc.genderToEnum(gwsMessage.read16()),
				user_birthdate: gwsMessage.read32(),
				user_country: gwsMessage.readString(),
				user_language: gwsMessage.readString(),
				user_deleted_at: gwsMessage.read32(),
				user_last_activity: gwsMessage.read32(),
				user_register_time: gwsMessage.read32(),
			};
		}
	};

	UserSrvc.parseGender = function(byte) {
		console.log('UserSrvc.parseGender()', byte);
		switch (byte) {
		case 109: return 'male';
		case 102: return 'female';
		case 120: return 'no_gender';
		}
	};

	////////////////////////
	// --- User query --- //
	////////////////////////
	UserSrvc.refresh = function() {
		console.log('UserSrvc.refresh()');
		var session = window.LUP_CONFIG.ws_secret;
		return RequestSrvc.sendGWF('Websocket', 'GetSecret').then(function(response) {
			if (session === window.LUP_CONFIG.ws_secret) UserSrvc.parseRefreshMessage(response);
		});
	};

	UserSrvc.parseRefreshMessage = function(response) {
		var data = response.data.data;
		if (data.secret === window.LUP_CONFIG.ws_secret && String(data.user.user_id) === String(window.GWF_USER.id())) {
			window.GWF_USER.update(data.user);
		}
	};

	UserSrvc.withUser = function(userId, refresh) {
		console.log('UserSrvc.withUser() ID='+userId+' refresh='+refresh);
		var deferred = $q.defer();

		if (userId == 0) {
			deferred.resolve(window.GWF_USER);
		}
		else if ((UserSrvc.CACHE[userId]) && (!refresh) && UserSrvc.CACHE[userId].loaded()) {
			deferred.resolve(UserSrvc.CACHE[userId]);
		}
		else {
			if (!UserSrvc.CACHE[userId]) {
				UserSrvc.CACHE[userId] = GWF_User.ghost(userId);
			}
			UserSrvc.withRequestUser(userId, deferred, refresh);
		}
		return deferred.promise;
	};

	UserSrvc.withRequestUser = function(userId, deferred, refresh) {
		console.log('UserSrvc.withRequestUser()', userId);
		var gwsMessage = new GWS_Message().cmd(0x1106).sync().write32(userId);
		var cache = UserSrvc.CACHE;
		var previous = pendingUsers[userId];
		if (previous && previous.cache === cache) {
			if (!refresh) return deferred.resolve(previous.deferred.promise);
			// Earlier waiters also need the newest copy, even on reversed arrival.
			previous.deferred.resolve(deferred.promise);
		}
		var ticket = pendingUsers[userId] = {cache:cache, deferred:deferred};
		return WebsocketSrvc.sendBinary(gwsMessage).then(function(message) {
			if (cache !== UserSrvc.CACHE) return deferred.reject('err_authentication_required');
			if (pendingUsers[userId] !== ticket) return;
			delete pendingUsers[userId];
			try { UserSrvc.gotUser(deferred, message); }
			catch (error) { deferred.reject(error); }
		}, function(error) {
			if (pendingUsers[userId] === ticket) delete pendingUsers[userId];
			deferred.reject(error);
		});
	};

	UserSrvc.gotUser = function(deferred, gwsMessage) {
		var user = UserSrvc.gotUserMessage(gwsMessage);
		console.log('UserSrvc.gotUser()', gwsMessage, user);
//		$rootScope.$broadcast('lup-got-user', user);
		deferred.resolve(user);
	};

	UserSrvc.gotUserMessage = function(gwsMessage) {
		console.log('UserSrvc.gotUserMessage()', gwsMessage);
		var json = UserSrvc.parseUserMessage(gwsMessage);
		var user = UserSrvc.getOrCreate(json.user_id);
		user.update(json);
		return user;
	};

	UserSrvc.getOrCreate = function(userId) {
		if (!UserSrvc.CACHE[userId]) {
			console.log('UserSrvc.getOrCreate()', userId);
			UserSrvc.CACHE[userId] = GWF_User.ghost(userId);
			UserSrvc.withUser(userId, true)['catch'](angular.noop);
		}
		return UserSrvc.CACHE[userId];
	};

	UserSrvc.getUser = function(userId) {
		return UserSrvc.CACHE[userId];
	};

	/** User Search **/
	UserSrvc.searchUsers = function(query) {
		console.log('UserSrvc.searchUsers()', query);
		var gwsMessage = new GWS_Message().cmd(0x1161).sync().writeString(query);
		return WebsocketSrvc.sendBinary(gwsMessage).then(UserSrvc.searchedUsers);

	};

	UserSrvc.searchedUsers = function(gwsMessage) {
		console.log('UserSrvc.searchedUsers()', gwsMessage);
		var users = [];
		while (gwsMessage.hasMore()) {
			var user = UserSrvc.gotUserMessage(gwsMessage);
			users.push(user);
		}
		return users;
	};

	///////////////////////////////////////
	// --- Sort based on match score --- //
	///////////////////////////////////////
	UserSrvc.sortedUsers = function(users) {
		users.sort(function(a,b){
			return UserSrvc.sortScore(b) -
				UserSrvc.sortScore(a);
		});
		return users;
	};

	UserSrvc.likeScore = [1, 10, 20, 50, 100, 1000, 5000, 10000];

	UserSrvc.sortScore = function(user) {
		if (user.isSelf()) {
			return 10000;
		}
		var score = 0;
		if (user.isMember()) {
			return score += 5;
		}

		var likes = user.likes();
		for (var i in UserSrvc.likeScore) {
			var need = UserSrvc.likeScore[i];
			if (likes >= need) {
				score++;
			}
		}

		return score;
	};


	return UserSrvc;
});
