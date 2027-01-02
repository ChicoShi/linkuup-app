'use strict';
angular.module('LUP')
.service('ErrorSrvc', function($q, $mdDialog, ExceptionSrvc, LoadingSrvc, DialogSrvc, $translate) {
	
	var ErrorSrvc = this;
	ErrorSrvc.isProximityError = function(text) {
		// A missing GPS fix can mention nearby places in a second sentence.
		// Only a negated proximity statement belongs in the encounter dialog.
		return /\berr_user_not_near\b|\bnicht\s+(?:mehr\s+)?(?:in\s+(?:\w+\s+){0,3}n[äa]he|nah(?:e)?(?:\s+genug)?)\b|\bnot\s+(?:close\s+enough|near(?:by)?)\b/i.test(String(text || ''));
	};
	ErrorSrvc.showProximityError = function() {
		// A late encounter error must not cover sign-in. The server still
		// validates every encounter. GPS and credential errors stay visible.
		if (/^#!?\/(?:login|guest-login|signup|recovery)(?:[?/#]|$)/.test(window.location && window.location.hash)) {
			return $q.resolve();
		}
		return DialogSrvc.confirm('js/dialogs/lup-proximity-dialog.html', {}).catch(function() {});
	};

	/**
	 * Errors arrive as text, as exceptions, as HTTP answers or as nested JSON.
	 * People always get a sentence. Everything else stays in the console.
	 */
	ErrorSrvc.readable = function(error) {
		var steps = 0;
		function find(value) {
			if (typeof value === 'string') {
				value = value.replace(/^\s*ERR:\s*/, '').trim();
				if (value.charAt(0) === '{') {
					try { return find(JSON.parse(value)); } catch (ignored) { return ''; }
				}
				return /^(?:undefined|null|\[object [^\]]*\]|<!doctype[\s\S]*|<html[\s\S]*)$/i.test(value) ? '' : value;
			}
			if (!value || typeof value !== 'object' || ++steps > 12 ||
				Object.prototype.toString.call(value) === '[object Error]') { return ''; }
			return find(value.error) || find(value.message) || find(value.form_error) ||
				find(value.json) || find(value.topResponse) || find(value.data);
		}
		return find(error) || window.t('ERR_GENERIC');
	};

	// The connection layer reports with short technical names. People read a normal title.
	function readableTitle(title) {
		if (/^Websocket/.test(title)) { return window.t('ERR_TITLE_CONNECTION'); }
		return !title || typeof title !== 'string' || title === 'Protocol error' ? window.t('ERR_TITLE') : title;
	}

	// --- Dialogs --- //
	/** A message lies on top of an open window, so nobody loses what they were typing there. */
	function alertWindow(kind, text, title) {
		return $mdDialog.alert()
			.css('place-dialog is-message')
			.multiple(true)
			.title(title)
			.htmlContent('<div class="' + kind + '">' + text + '</div>')
			.ariaLabel(title);
	}

	ErrorSrvc.showMessage = function(text, title) {
		return DialogSrvc.show(alertWindow('lup-message', text, title || window.t('MSGT_DONE'))
			.clickOutsideToClose(true)
			.ok(window.t('BTN_OK'))
		);
	};
	
	ErrorSrvc.showError = function(text, title) {
		console.log(title, text);
		if (ErrorSrvc.isProximityError(text)) {
			return ErrorSrvc.showProximityError();
		}
		if (title === 'Protocol error' && (text === undefined || text === null || text === 'undefined' || text === 'ERR: undefined')) {
			console.warn('Ignoring empty legacy protocol error.');
			return $q.resolve();
		}
		function display() {
			var message = text === 'Room metadata unavailable. Please retry.' ?
				window.t('ERR_PLACE_DATA') : ErrorSrvc.readable(text);
			// Some callers ran instant() before a translation was available.
			if (/^ERR_[A-Z0-9_]+$/.test(message) || message === 'SESSION_UNCONFIRMED') message = window.t(message);
			var heading = /^TITLE_[A-Z0-9_]+$/.test(title) ? window.t(title) : readableTitle(title);
			return DialogSrvc.show(alertWindow('lup-error', message, heading)
				.clickOutsideToClose(false)
				.ok(window.t('BTN_AWW'))
			);
		}
		// Early failures can beat the language file. Wait only for this dialog,
		// without blocking startup or repeating the original room request.
		if ($translate && $translate.onReady && window.t('BTN_AWW') === 'BTN_AWW') {
			return $translate.onReady().then(display, display);
		}
		return display();
	};
	
	// --- Titles --- //
	ErrorSrvc.show404Error = ErrorSrvc.showServerError = ErrorSrvc.showUserError = function(error) {
		return ErrorSrvc.showError(error);
	};
	ErrorSrvc.showNetworkError = function(error) {
		return ErrorSrvc.showError(error, window.t('ERR_TITLE_CONNECTION'));
	};
	
	// --- Exceptions --- //

	/**
	 * Populates $scope.data with field errors from Websocket error.
	 */
	ErrorSrvc.populateScope = function($scope, response) {
		// Sign-in and recovery only pass local codes. Keep server text, markup
		// and account-specific details out of both the form and the dialog.
		if (response === 'ERR_LOGIN_REJECTED' || response === 'ERR_RECOVERY_REJECTED' || response === 'SESSION_UNCONFIRMED') {
			$scope.data.error = t(response);
			return ErrorSrvc.showError($scope.data.error);
		}
		if (response === 'err_websocket_connection') {
			return ErrorSrvc.showError(t(response), t('ERR_TITLE_CONNECTION'));
		}
		let text = '';
		let title = t('form_error_title');
		let data = null;
		try {
			data = JSON.parse(response);
		} catch (e) {
			text = response;
		}
		try {
			if (data['global']) {
				text = data['global'];
			}
			let form = data.form;
			text += $scope.data.error = form.form_error;
			for (let field in form.errors) {
				let error = form.errors[field];
				if (error) {
					$scope.data.errors[field] = error; 
				}
			}
			title = form.form_title;
		} catch (e) {
		}
		if (data && data.form && data.form.top) {
			text += data.form.top;
		}
		return ErrorSrvc.showError(text, title);
	};
	
	// --- GDO Ajax errors --- //
	ErrorSrvc.showGDOAjaxError = function(response, title) {
		console.log("ErrorSrvc.showGDOAjaxError()", response);
		return ErrorSrvc.websocketJSONError(response, title);
	};

	// --- Websocket error default --- //
	ErrorSrvc.websocketError = function(gwsMessage) {
		console.log('ErrorSrvc.websocketError()', gwsMessage);
		// Older optional websocket calls sometimes reject without a payload. Do not
		// turn that empty value into a modal literally saying "undefined".
		if (gwsMessage === undefined || gwsMessage === null || gwsMessage === 'undefined') {
			return $q.resolve();
		}
		return ErrorSrvc.showError(gwsMessage);
	};
	
	ErrorSrvc.websocketFormError = function(json) {
		console.log('ErrorSrvc.websocketFormError()', json);
		return ErrorSrvc.showError(json);
	};
	
	ErrorSrvc.showErrorsForWSFields = function(fields, response, title) {
		console.log('ErrorSrvc.showErrorsForWSFields()', fields, response);
		var errors = [];
		try {
			response = JSON.parse(response);
			ErrorSrvc.showErrorsForWSFieldsRec(fields, response.data.data, errors);
			return ErrorSrvc.showError(errors.join("\n"), title);
		} catch (ex) {
			return ErrorSrvc.showError(response, title);
		}
	};
	
	ErrorSrvc.showErrorsForWSFieldsRec = function(fields, response, errors) {
		for (var key in response) {
			// Key found!
			if ( (fields === null) || (fields.indexOf(key)>=0) ) {
				if ( (response[key]) && (response[key].error) ) {
					errors.push(response[key].error);
				}
			}
			// More recursion
			else if ( (Array.isArray(response[key])) ||
				 ((typeof response[key] === 'object') && (response[key] !== null)) ) {
				ErrorSrvc.showErrorsForWSFieldsRec(fields, response[key], errors);
			}
		}
	};
	
	ErrorSrvc.websocketJSONError = function(response, title) {
		console.log("ErrorSrvc.websocketJSONError()", response);
		title = title || t('LUP');
		if (response === undefined) {
			return ErrorSrvc.showError(t('err_no_connection'), title);
		}
		try {
			response = JSON.parse(response);
			return ErrorSrvc.showError(response.json.error, title);
		}
		catch (error) {
			// A legacy server can still return plain text even when the caller
			// expected JSON. Preserve that useful message instead of throwing a
			// second client-side exception on top of it.
			return ErrorSrvc.websocketError(response);
		}
	};
	
	ErrorSrvc.websocketFormError = function(response, title) {
		console.log("ErrorSrvc.websocketFormError()", response, title);
		ErrorSrvc.showErrorsForWSFields(null, response, title);
	};
	
	ErrorSrvc.websocketMaybeJSONError = function(response, title) {
		console.log("ErrorSrvc.websocketMaybeJSONError()", response);
		if (response === undefined || response === null) {
			return ErrorSrvc.websocketError(response);
		}
		if (String(response)[0]=='{') {
			return ErrorSrvc.websocketJSONError(response, title);
		} else {
			return ErrorSrvc.websocketError(response, title);
		}
	};

	ErrorSrvc.ajaxError = function(response) {
		console.log('ErrorSrvc.ajaxError()', response);
		return ErrorSrvc.showError(response);
	};
	
	return ErrorSrvc;
});
