'use strict';
// ngRoute can keep the previous view alive while a template is in flight.
// Invalidate it at navigation start, even for A -> B -> A and same-URL reloads.
angular.module('LUP').directive('lupRouteState', function($route, $timeout, LoadingSrvc) {
	return {restrict:'A', link:function(scope, element) {
		var data = scope.data, pending, indicator, slow;
		data.navigationRevision = 0;
		function clearTimers() {
			if (indicator) $timeout.cancel(indicator);
			if (slow) $timeout.cancel(slow);
			indicator = slow = null;
			data.routeLoading = data.routeSlow = false;
		}
		function finish(failed) {
			clearTimers();
			pending = null;
			data.routeFailed = failed;
			element.toggleClass('lup-changing-view', failed);
		}
		scope.$on('$routeChangeStart', function(event, next) {
			if (event.defaultPrevented) return;
			clearTimers();
			data.navigationRevision++;
			LoadingSrvc.leaveView();
			pending = next;
			data.routeFailed = false;
			// ngAnimate can attach ng-leave a frame after the next view mounts.
			// Tag the previous element now, before the next template can resolve.
			angular.forEach(element[0].querySelectorAll('ng-view, [ng-view]'), function(view) {
				view.classList.add('lup-previous-view');
			});
			element.addClass('lup-changing-view');
			indicator = $timeout(function() { data.routeLoading = true; }, 120);
			slow = $timeout(function() { data.routeSlow = true; }, 12000);
		});
		scope.$on('$routeChangeSuccess', function(event, route) {
			if (route === pending) finish(false);
		});
		scope.$on('$routeChangeError', function(event, route) {
			if (route === pending) finish(true);
		});
		scope.$on('$includeContentError', function(event, src) {
			// A missing nested page fragment must not strand the user on an
			// empty screen. Dialogs and optional widgets own their errors.
			if (!pending && !event.targetScope.$$destroyed && /^js\/pages\//.test(src) && !data.authRedirectPending) finish(true);
		});
		scope.retryView = function() {
			if (data.routeFailed || data.routeSlow) $route.reload();
		};
		scope.$on('$destroy', clearTimers);
	}};
});
