"use strict";
angular.module('LUP').
service('LikeSrvc', function(WebsocketSrvc, UserSrvc, ErrorSrvc) {
	
	var LikeSrvc = this;
	
	//////////////////////////
	// --- Like someone --- //
	//////////////////////////
	LikeSrvc.likeUser = function(user, isCurrent) {
		var id = user.id();
		var gwsMessage = new GWS_Message().cmd(0x1130).sync().write32(id);
		return WebsocketSrvc.sendBinary(gwsMessage).then(function(response) {
			if (isCurrent && !isCurrent()) return false;
			return LikeSrvc.likedUser(id, response);
		}, function(error) {
			if (isCurrent && !isCurrent()) return false;
			return LikeSrvc.likeError(error);
		});
	};
	
	LikeSrvc.likedUser = function(userId, gwsMessage) {
		if (!gwsMessage || gwsMessage.TRUNCATED || !gwsMessage.readCmd ||
			gwsMessage.readCmd() !== 0x1130) return false;
		// The write was acknowledged. A failed count refresh cannot undo it.
		UserSrvc.withUser(userId, true).catch(angular.noop);
		return true;
	};
	
	LikeSrvc.likeError = function(response) {
		ErrorSrvc.websocketMaybeJSONError(response);
		return false;
	};
	
	///////////////////////
	// --- Like list --- //
	///////////////////////
	LikeSrvc.getLikeList = function(user, page) {
		console.log('LikeSrvc.getLikeList()', user, page);
		var gwsMessage = new GWS_Message().cmd(0x1133).sync().write32(user.id()).write16(page);
		return WebsocketSrvc.sendBinary(gwsMessage);
	};
	
	return LikeSrvc;
});
