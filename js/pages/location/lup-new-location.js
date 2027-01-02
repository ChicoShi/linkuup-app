'use strict';
// Preserve old bookmarks. Use the same signed-in editor and validation as
// the navigation menu instead of a second, obsolete room-creation form.
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/new-location', {
		redirectTo: '/add-room',
		params: { authCheck: true }
	});
});
