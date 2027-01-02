"use strict";
angular.module('LUP').
service('SettingsSrvc', function($rootScope, RequestSrvc, WebsocketSrvc) {
	
	var SettingsSrvc = this;
	SettingsSrvc.CACHE = null;
	
	// GWF_USER can be updated in place. Identity alone cannot distinguish
	// logout followed by login to the same account, or an A → B → A switch.
	var epoch = 0, latestRead = null;
	SettingsSrvc.pendingEdits = new Set();
	SettingsSrvc.failedEdits = new Set();
	SettingsSrvc.cancelReads = function() {
		++epoch;
		latestRead = null;
		SettingsSrvc.pendingEdits.clear();
		SettingsSrvc.failedEdits.clear();
	};

	SettingsSrvc.captureSession = function() {
		var owner = window.GWF_USER, rev = SettingsSrvc.sessionRevision, generation = epoch;
		var id = owner && owner.id && String(owner.id());
		var type = owner && owner.JSON && owner.JSON.user_type;
		var token = window.LUP_CONFIG && window.LUP_CONFIG.ws_secret;
		return function() {
			return generation === epoch && rev === SettingsSrvc.sessionRevision && owner === window.GWF_USER &&
				token === (window.LUP_CONFIG && window.LUP_CONFIG.ws_secret) &&
				(id === undefined || String(owner.id()) === id) &&
				(type === undefined || owner.JSON.user_type === type);
		};
	};

	function sessionGuard() {
		var current = SettingsSrvc.captureSession();
		return function() {
			if (!current()) throw new Error('SESSION_UNCONFIRMED');
		};
	}

	SettingsSrvc.withConfig = function() {
		var check = sessionGuard();
		// If another view has already requested a fresher catalogue, even an
		// earlier rejection must yield to the new request in this session.
		var request = RequestSrvc.sendGWF('Account', 'AjaxSettings', null, 'GET', 12000).then(function(response) {
			check();
			if (latestRead !== request) return latestRead;
			var cache = response && response.data && response.data.data;
			if (!cache || typeof cache !== 'object' || Array.isArray(cache)) throw new Error('LOGIN_SETTINGS_FAILED');
			// Older backends omit the user. Never use a supplied foreign identity.
			if (cache.user && (String(cache.user.user_id) !== String(window.GWF_USER.id()) ||
				(cache.user.user_type && cache.user.user_type !== window.GWF_USER.JSON.user_type))) {
				throw new Error('SESSION_UNCONFIRMED');
			}
			SettingsSrvc.CACHE = cache;
			return cache;
		}, function(error) {
			check();
			if (latestRead !== request) return latestRead;
			throw error;
		});
		latestRead = request;
		return request;
	};

	SettingsSrvc.settingVar = function(setting) {
		const config = SettingsSrvc.setting(setting);
		if (!config || !config.options) return;
		const val = config.options.var !== undefined && config.options.var !== null ? config.options.var : config.options.selected;
		// console.log('SettingsSrvc.settingVar()', setting, val);
		return val;
	}
	
	SettingsSrvc.setting = function(setting) {
		var cache = SettingsSrvc.CACHE;
		if (!cache) {
			console.warn("SettingsSrvc.setting() before settings were loaded", setting);
			return null;
		}
		for (var module in cache) {
			var settings = cache[module];
			if (settings[setting]) {
				// console.log("SettingsSrvc.setting()", setting, settings[setting]);
				settings[setting].module = module;
				return settings[setting];
			}
		}
		console.error("SettingsSrvc.setting() yields null", setting);
	};

	/** Convert browser date controls to the compact wire format PHP expects. */
	SettingsSrvc.valueForTransport = function(setting, value) {
		var inputType = setting.renderer && setting.renderer.input_type;
		if (!inputType || !(value instanceof Date) || isNaN(value.getTime())) {
			return value;
		}
		var twoDigits = function(number) { return String(number).padStart(2, '0'); };
		var date = value.getFullYear() + '-' + twoDigits(value.getMonth() + 1) + '-' + twoDigits(value.getDate());
		var time = twoDigits(value.getHours()) + ':' + twoDigits(value.getMinutes());
		if (inputType === 'date') {
			return date;
		}
		if (inputType === 'time') {
			return time;
		}
		if (inputType === 'datetime-local') {
			return date + 'T' + time;
		}
		return value;
	};
	
	SettingsSrvc.changeSetting = function(setting, value, relation, visibilityOnly) {
		var config = typeof setting === 'string' ? SettingsSrvc.setting(setting) : setting;
		// 0x0107 retains a value slot even when only the ACL may change.
		// Never send the text being edited or publish it as a confirmed value.
		if (visibilityOnly) {
			var options = config.options || {};
			value = config.initialValue !== undefined ? config.initialValue :
				(options.var !== undefined ? options.var : options.selected);
		}
		value = SettingsSrvc.valueForTransport(config, value);
		// Select controls can return a GDO object on older Angular Material builds.
		// The websocket protocol expects only its scalar id, never the object.
		if (value && typeof value === 'object') {
			if (typeof value.id === 'function') { value = value.id(); }
			else if (value.id !== undefined) { value = value.id; }
			else if (value.value !== undefined) { value = value.value; }
			else if (value.key !== undefined) { value = value.key; }
		}
		// A value change must not be rejected just because its unchanged ACL is
		// currently stricter than the profile default. Only put ACL data on the
		// wire when the user actually changed it.
		if (relation === config.initialACL) {
			relation = null;
		}
		var gwsMessage = new GWS_Message().cmd(0x0107).sync();
		var module = config.module;
		var key = config.name || setting;
		gwsMessage.writeString(module);
		gwsMessage.writeString(key);
		gwsMessage.writeString(value);
		if (relation !== undefined && relation !== null) {
			gwsMessage.writeString(relation);
		}
		if (visibilityOnly) {
			gwsMessage.writeString('visibility-only');
		}
		// Settings are loaded through HTTP and can outlive a reconnect.  Ensure
		// the binary write has a live socket instead of silently rejecting it.
		var check = sessionGuard();
		return WebsocketSrvc.withConnection().then(function() {
			check();
			return WebsocketSrvc.sendBinary(gwsMessage);
		}).then(function(){
			check();
			if (!visibilityOnly) {
				config.options = config.options || {};
				config.options.var = value;
				config.options.selected = value;
			}
			if (relation !== undefined && relation !== null) {
				config.acl = relation;
			}
			// A profile can remain open behind the settings route on mobile. Tell
			// that view immediately that a saved public value is available instead
			// of leaving the old cards on screen until a full browser reload.
			$rootScope.$broadcast('lup-profile-setting-saved', Object.assign({}, config, {value: value}));
		});
	};

	/** Set the language of the active Dog/WebSocket session as well as the
	 * persisted user setting. GWS_Language keeps this in lang_iso for replies
	 * produced during the current app connection. */
	SettingsSrvc.useLanguage = function(iso) {
		var gwsMessage = new GWS_Message().cmd(0x0109).sync();
		gwsMessage.writeString(String(iso || 'de').toLowerCase());
		var check = sessionGuard();
		return WebsocketSrvc.withConnection().then(function() {
			check();
			return WebsocketSrvc.sendBinary(gwsMessage);
		});
	};

	return SettingsSrvc;
});
