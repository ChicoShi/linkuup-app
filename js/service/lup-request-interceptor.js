'use strict';
angular.module('LUP').
factory('RequestInterceptor', function($q, $injector, LoadingSrvc) {
	function handled(rejection) {
		var config = rejection && rejection.config;
		return config && (config.lupLocalError ||
			(config.lupView !== undefined && config.lupView !== LoadingSrvc.viewRevision) ||
			/(^|\/)js\/pages\/[^?]+\.html(?:\?|$)/.test(config.url));
	}
	var ErrorSrvc;
	var errorText = function(rejection) {
		var data = rejection && rejection.data;
		var message = data && (data.error || (data.topResponse && data.topResponse.error));
		return typeof message === 'string' ? message : null;
	};
	return {
		'request': function(config) {
			if (config.lupView === undefined) config.lupView = LoadingSrvc.viewRevision;
			return config;
		},
		'requestError': function(rejection) {
	        if (!ErrorSrvc) { ErrorSrvc = $injector.get('ErrorSrvc'); }
	        if (handled(rejection)) return $q.reject(rejection);
			ErrorSrvc.showNetworkError(errorText(rejection) || t('err_no_connection'));
			return $q.reject(rejection);
		},
		'response': function(response) {
			return response;
		},
		'responseError': function(rejection) {
	        if (!ErrorSrvc) { ErrorSrvc = $injector.get('ErrorSrvc'); }
	        if (handled(rejection)) return $q.reject(rejection);
			// Cancelled requests and non-JSON responses must preserve the original
			// rejection, not throw a second TypeError while reading its payload.
			if (rejection && rejection.xhrStatus === 'abort') return $q.reject(rejection);
			let code = rejection && rejection.status;
			let msg = errorText(rejection);
			if (!msg && (code == 404)) {
				ErrorSrvc.show404Error(t('ERR_HTTP', {code: 404}));
			}
			else if (msg) {
				ErrorSrvc.showServerError(msg);
			}
			else if (code > 0) {
				ErrorSrvc.showServerError(t('ERR_HTTP', {code: code}));
			}
			else {
				ErrorSrvc.showNetworkError(t('err_no_connection'));
			}
			return $q.reject(rejection);
		}
	};
}).
config(function($httpProvider) {  
	$httpProvider.interceptors.push('RequestInterceptor');
});
