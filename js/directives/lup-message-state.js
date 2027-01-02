"use strict";
angular.module('LUP').
directive('lupMsgState', function() {
	return {
		restrict: 'E',
		replace: true,
		templateUrl: 'js/directives/lup-message-state.html?v='+window.LUP_BUILD,
		scope: {
			message: '=',
		},
	};
});

// A late reply changes the notice only. It never releases the send lock,
// resubmits the draft or changes the scroll position of the conversation.
angular.module('LUP').directive('lupSendStatus', function($timeout) {
	return {
		restrict: 'A',
		scope: {pending:'=', failure:'='},
		template: '<span ng-if="pending || failure" class="place-send-note" ng-class="{quiet: pending && !slow}">' +
			"{{(pending ? (slow ? 'CHAT_SEND_UNCLEAR' : 'CHAT_SEND_WAIT') : failure)|translate}}</span>",
		link: function(scope) {
			var timer;
			function clear() {
				if (timer) $timeout.cancel(timer);
				timer = null;
				scope.slow = false;
			}
			scope.$watch('pending', function(pending) {
				clear();
				if (pending) timer = $timeout(function() { scope.slow = true; }, 8000);
			});
			scope.$on('$destroy', clear);
		}
	};
});

// Intersection with the scroll pane only selects candidates. The message text
// itself must still be visible when Angular dispatches the read receipt.
angular.module('LUP').directive('lupQueryVisibility', function() {
	return {restrict: 'A', link: function(scope, element) {
		var list = element[0], doc = list.ownerDocument, viewport = window.visualViewport;
		var data = scope.data, navigation = data.navigationRevision, session, thread;
		var targets = new Map(), near = new Set(), reported = new Set();
		var disposed = false, frame = null, dirty = true;
		var observer = window.IntersectionObserver && new window.IntersectionObserver(function(entries) {
			entries.forEach(function(entry) {
				if (entry.isIntersecting && targets.has(entry.target)) near.add(entry.target);
				else near.delete(entry.target);
			});
			schedule();
		}, {root: list});

		function ready() {
			return !disposed && !scope.$$destroyed && list.isConnected && data.queryViewReady &&
				navigation === data.navigationRevision && session === data.sessionRevision &&
				thread && thread === data.chat && data.authenticated && !data.logoutPending &&
				!data.sessionCheckFailed && !doc.hidden && doc.visibilityState === 'visible' &&
				!list.closest('.lup-previous-view,.ng-leave,.lup-hold-session,.lup-leaving-session');
		}
		function incoming(msg) {
			return window.GWF_USER && !reported.has(String(msg.id())) && !msg.isOwnMessage() && !msg.readMyself() &&
				String(msg.threadId()) === String(thread.id()) && String(msg.toId()) === String(window.GWF_USER.id());
		}
		function refresh() {
			dirty = true;
			schedule();
		}
		function bindRows() {
			dirty = false;
			if (observer) observer.disconnect();
			targets.clear();
			near.clear();
			if (!data.queryViewReady || !data.chat) return;
			if (!thread) session = data.sessionRevision;
			thread = data.chat;
			var unread = new Map();
			thread.messages.forEach(function(msg) {
				if (incoming(msg)) unread.set(String(msg.id()), msg);
			});
			if (!unread.size) return;
			list.querySelectorAll('.place-message[data-message-id]:not(.ng-leave)').forEach(function(row) {
				var msg = unread.get(row.getAttribute('data-message-id'));
				if (!msg) return;
				targets.set(row, msg);
				if (observer) observer.observe(row);
				else near.add(row);
			});
		}
		function visible(row, msg, bounds) {
			if (!msg || msg.pending || !incoming(msg) || !list.contains(row) ||
				row.getAttribute('data-message-id') !== String(msg.id()) || row.classList.contains('ng-leave')) return false;
			var text = row.querySelector('.place-bubble > span:first-child');
			if (!text || (text.checkVisibility && !text.checkVisibility({opacityProperty:true, visibilityProperty:true}))) return false;
			// A tall message need not fit the screen. Require a full line's height
			// and hit-test its centre to exclude a floating button, menu or dialog.
			var lines = text.getClientRects();
			for (var i = 0; i < lines.length; i++) {
				var line = lines[i], x = (line.left + line.right) / 2;
				if (line.width > 0 && line.height > 0 && line.top >= bounds.top && line.bottom <= bounds.bottom &&
					x >= bounds.left && x < bounds.right && doc.elementFromPoint(x, (line.top + line.bottom) / 2) === text) return true;
			}
			return false;
		}
		function check(dispatch) {
			if (!ready() || dirty || !near.size) return;
			var bounds = list.getBoundingClientRect();
			var clip = {
				top: Math.max(bounds.top, viewport ? viewport.offsetTop : 0),
				left: Math.max(bounds.left, viewport ? viewport.offsetLeft : 0),
				bottom: Math.min(bounds.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight),
				right: Math.min(bounds.right, viewport ? viewport.offsetLeft + viewport.width : window.innerWidth)
			};
			var found = false;
			near.forEach(function(row) {
				if (found) return;
				var msg = targets.get(row);
				if (!visible(row, msg, clip) || thread.messages.indexOf(msg) < 0) return;
				if (!dispatch) { found = true; return; }
				var id = String(msg.id());
				reported.add(id);
				near.delete(row);
				targets.delete(row);
				if (observer) observer.unobserve(row);
				var receipt = scope.onMessageRead(msg);
				if (receipt && receipt.then) receipt.then(function(ok) {
					if (ok === false && !disposed) {
						reported.delete(id);
						// Recheck on the next visibility event, never loop on failure.
						dirty = true;
					}
				});
			});
			// A covered or partially visible line must not start a digest on
			// every scroll event. Revalidate before issuing any network request.
			if (found) scope.$evalAsync(function() { check(true); });
		}
		function schedule() {
			if (disposed || frame !== null || (!dirty && !near.size)) return;
			frame = window.requestAnimationFrame(function() {
				frame = null;
				if (disposed) return;
				if (dirty) bindRows();
				check(false);
			});
		}

		var stop = scope.$watchGroup(['data.queryViewReady', 'data.chat', 'data.chat.messages.length'], refresh);
		var changes = new window.MutationObserver(schedule);
		// Returning to a tab can leave the asynchronous session guard up. Its
		// removal and the dismissal of overlaid controls need no scroll gesture.
		changes.observe(doc.documentElement, {attributes:true, attributeFilter:['class']});
		changes.observe(doc.body, {childList:true});
		changes.observe(list.parentNode, {childList:true});
		var page = list.closest('.place-query');
		var sidebar = page && page.querySelector('.left-sidebar');
		if (sidebar) changes.observe(sidebar, {childList:true});
		var rows = new window.MutationObserver(refresh);
		rows.observe(list.querySelector('.place-message-stack'), {childList:true});
		var listeners = [[list,'scroll'], [doc,'visibilitychange'], [window,'resize'], [window,'focus']];
		if (viewport) listeners.push([viewport,'resize'], [viewport,'scroll']);
		listeners.forEach(function(pair) { pair[0].addEventListener(pair[1], schedule, {passive:true}); });
		scope.$on('$destroy', function() {
			disposed = true;
			stop();
			if (frame !== null) window.cancelAnimationFrame(frame);
			if (observer) observer.disconnect();
			changes.disconnect();
			rows.disconnect();
			listeners.forEach(function(pair) { pair[0].removeEventListener(pair[1], schedule); });
			near.clear();
			targets.clear();
			reported.clear();
		});
	}};
});
