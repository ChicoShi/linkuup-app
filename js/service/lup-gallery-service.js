"use strict";
angular.module('LUP').

/**
 * Gallery Service.
 * 
 * @author gizmore@wechall.net
 */
service('GallerySrvc', function(WebsocketSrvc, TypeSrvc, $q) {
	
	var GallerySrvc = this;

	/////////////////
	// --- Get --- //
	/////////////////
	
	/**
	 * Request users gallery.
	 */
	GallerySrvc.withGalleryForUser = function(user) {
		var gwsMessage = new GWS_Message().cmd(0x1151).sync().write32(user.id());
		return WebsocketSrvc.sendBinary(gwsMessage).
			then(GallerySrvc.parseGalleryMessage);
	};
	
	/**
	 * Parse response via type service.
	 */
	GallerySrvc.parseGalleryMessage = function(gwsMessage) {

		// Parse gallery object
		var gallery = new LUPGallery({});
		TypeSrvc.parseBinaryGDO(gwsMessage, "GDO\\Gallery\\GDO_Gallery", gallery);

		// Parse all images
		while (gwsMessage.hasMore()) {
			// Parse image
			var image = new LUPGalleryImage({});
			try {
				TypeSrvc.parseBinaryGDO(gwsMessage, "GDO\\Gallery\\GDO_GalleryImage", image);
				if (gwsMessage.TRUNCATED) {
					console.warn('Ignoring truncated gallery image payload.');
					break;
				}
			} catch (error) {
				// Older servers can append an incomplete optional image tail. Keep
				// the valid gallery instead of turning this into a broken profile.
				console.warn('Ignoring incomplete gallery image payload.', error);
				gwsMessage.index(gwsMessage.LENGTH);
				break;
			}
			// Add to gallery
			gallery.addImage(image);
		}
		
		return gallery;
	};
	
	function confirmed(message, expectedId) {
		return WebsocketSrvc.sendBinary(message).then(function(reply) {
			if (!reply || reply.CMD !== message.CMD || reply.TRUNCATED || !reply.canRead(4) || reply.canRead(5)) throw new Error('Unconfirmed photo');
			var id = reply.read32() >>> 0;
			if (!id || (expectedId !== undefined && id !== Number(expectedId))) throw new Error('Wrong photo');
			return id;
		});
	}
	function validId(value) {
		return Number.isInteger(Number(value)) && Number(value) > 0 && Number(value) <= 0xffffffff;
	}
	GallerySrvc.uploadAvatar = function(id) {
		if (!/^[0-9a-f]{32}$/.test(id)) return $q.reject();
		return confirmed(new GWS_Message().cmd(0x0402).sync().writeString(id));
	};
	GallerySrvc.onGalleryUpload = function(id, gallery) {
		if (!gallery || !validId(gallery.id()) || !/^[0-9a-f]{32}$/.test(id)) return $q.reject();
		var msg = new GWS_Message().cmd(0x1152).sync();
		msg.write32(gallery.id());
		msg.writeString('LinkUUp_App');
		msg.writeString('');
		msg.write16(0); // Reserved legacy field. The persisted gallery owns its visibility.
		msg.writeString(id);
		return confirmed(msg);
	};

	GallerySrvc.deleteImage = function(image, gallery) {
		if (!gallery || !image || !validId(gallery.id()) || !validId(image.fileId()) || !validId(image.id())) return $q.reject();
		// A distinct command prevents old servers doing an ambiguous file-only delete.
		var msg = new GWS_Message().cmd(0x1154).sync();
		msg.write32(image.fileId()).write32(gallery.id()).write32(image.id());
		return confirmed(msg, image.id());
	};

	return GallerySrvc;
});

// The local pilot is same-origin only. Never send these requests to an
// unpaired server or use profile Ups as a substitute for image reactions.
angular.module('LUP').factory('GallerySocialSrvc', function($http) {
	if (window.location.origin !== 'http://app.localhost') return null;
	var url = '/backend/index.php?_mo=LinkUUp&_me=GallerySocial&_ajax=1&_fmt=json';
	function newCommentId() {
		var bytes = window.crypto.getRandomValues(new Uint8Array(16));
		return Array.from(bytes, function(n) { return n.toString(16).padStart(2, '0'); }).join('');
	}
	// The receipt binds the original intent. The current thread can legitimately
	// have lost its parent, or even the submitted comment, since that first save.
	function confirmedComment(result, body) {
		if (result.requestId !== body.requestId || result.confirmedReplyTo !== body.replyTo ||
			!Number.isSafeInteger(result.commentId) || result.commentId < 1 || !Array.isArray(result.comments)) return false;
		var row = result.comments.find(function(c) { return c && c.id === result.commentId; });
		if (result.commentRemoved === true) return !row;
		if (!row || row.own !== true || row.text !== body.value) return false;
		if (row.replyTo === body.replyTo) return true;
		return row.replyTo === undefined && !result.comments.some(function(c) { return c && c.id === body.replyTo; });
	}
	function request(op, owner, image, value, requestId, replyTo) {
		var viewer = window.GWF_USER;
		var body = {op:op, viewer:Number(viewer && viewer.id()), owner:Number(owner), image:Number(image)};
		if (![body.viewer, body.owner, body.image].every(function(n) { return Number.isSafeInteger(n) && n > 0; })) {
			throw new Error('Invalid photo context');
		}
		if (op !== 'read') body.value = value;
		if (op === 'comment') {
			body.requestId = requestId || newCommentId();
			if (replyTo !== undefined) {
				if (!Number.isSafeInteger(replyTo) || replyTo < 1) throw new Error('Invalid reply target');
				body.replyTo = replyTo;
			}
		}
		return $http.post(url, body, {timeout:10000, lupLocalError:true, cache:false}).then(function(response) {
			var payload = response.data;
			var result = payload && (payload.data || payload);
			if (!result || result.confirmed !== true || result.op !== op || result.viewer !== body.viewer ||
				result.owner !== body.owner || result.image !== body.image || window.GWF_USER !== viewer ||
				Number(viewer.id()) !== body.viewer || (op === 'like' && result.liked !== value) ||
				(op === 'comment' && !confirmedComment(result, body)) ||
				(op === 'remove' && result.comments.some(function(row) { return row.id === value; }))) {
				throw new Error('Unconfirmed photo response');
			}
			return result;
		});
	}
	return {
		read: function(owner, image) { return request('read', owner, image); },
		like: function(owner, image, liked) { return request('like', owner, image, liked); },
		newCommentId: newCommentId,
		comment: function(owner, image, text, requestId, replyTo) { return request('comment', owner, image, text, requestId, replyTo); },
		remove: function(owner, image, id) { return request('remove', owner, image, id); }
	};
});
