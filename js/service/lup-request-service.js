'use strict';
angular.module('LUP').
service('RequestSrvc', function($http, LoadingSrvc) {
	
	var RequestSrvc = this;

	//////////////////
	// Send request //
	//////////////////
	/**
	 * Request a gdo page as ajax html. (impressum, tos, privacy, etc.)
	 */
	RequestSrvc.gwfPage = function(module, method, data) {
		var cors = encodeURIComponent(LUP_CONFIG.cors);
		var url = sprintf('%sindex.php?_mo=%s&_me=%s&_ajax=1&_cors=%s',
				LUP_CONFIG.server, module, method, cors);
		return RequestSrvc.send(url, data, 'GET');
	};
	
	/**
	 * Send a GET or POST request to a gdo method.
	 */
	RequestSrvc.sendGWF = function(module, method, data, httpMethod, backgroundTimeout) {
		var cors = encodeURIComponent(window.LUP_CONFIG.cors);
		var url = sprintf('%sindex.php?_mo=%s&_me=%s&_ajax=1&_cors=%s&_fmt=json',
				window.LUP_CONFIG.server, module, method, cors);
		return RequestSrvc.send(url, data, httpMethod, backgroundTimeout);
	};

	RequestSrvc.get = function(url, data) {
		return RequestSrvc.send(url, data, 'GET');
	};

	RequestSrvc.send = function(url, data, method, backgroundTimeout) {
		// Request bodies may contain credentials; never log them.
		method = method || (data ? 'POST' : 'GET');
		let headers = {
			'Accept': 'application/json',
			'Content-Type': 'application/json',
		};
		if (LUP_CONFIG.basic_auth) {
			headers['Authorization'] = LUP_CONFIG.basic_auth;
		}
		var finish = !backgroundTimeout && LoadingSrvc.addTask('http');
		return $http({
			method: method,
			lupView: LoadingSrvc.viewRevision,
			lupLocalError: !!backgroundTimeout,
			url: url,
			data: data,
			withCredentials: true,
			timeout: backgroundTimeout,
			headers: headers,
			transformRequest: RequestSrvc.transformPostData
		})['finally'](function() {
			if (finish) finish();
		});
	};
	
	RequestSrvc.transformPostData = function(obj) {
		return JSON.stringify(obj);
	};
	
});
