/* Keep the end of one conversation in view. Measure the viewport and the
 * message stack separately: opening the keyboard shrinks the first, while
 * async history, incoming text and late font loads can grow the second. */
(function () {
	'use strict';

	window.LupChatTail = function (list, active, onBottom) {
		var following = true, observer, disposed = false;
		var anchor = null, width, height, adjustedTop = null;
		var roomChat = list.closest && list.closest('.location-chat-surface');
		function visible() {
			return !disposed && active() && list.clientHeight > 0;
		}
		// Only the private conversation has stable message IDs. Keep this
		// bookmark independent of DOM nodes, text and the absolute scrollTop.
		function rows() {
			return !roomChat && list.querySelectorAll && list.querySelectorAll('.place-message[data-message-id]:not(.ng-leave)');
		}
		function capture() {
			var items = rows();
			if (!items || !items.length) return null;
			var top = list.getBoundingClientRect().top + list.clientTop;
			// A conversation can span hundreds of rows. Only measure the
			// bounding boxes needed to find the first visible one.
			var low = 0, high = items.length;
			while (low < high) {
				var mid = (low + high) >>> 1;
				if (items[mid].getBoundingClientRect().bottom > top + 1) high = mid;
				else low = mid + 1;
			}
			var row = items[low];
			if (!row) return null;
			var offset = row.getBoundingClientRect().top - top;
			var id = row.getAttribute('data-message-id');
			return id && offset < list.clientHeight - 1 ? {id:id, offset:offset} : null;
		}
		function position(mark) {
			var items = rows();
			if (!items) return false;
			for (var i = 0; i < items.length; ++i) {
				if (items[i].getAttribute('data-message-id') !== mark.id) continue;
				var rect = items[i].getBoundingClientRect();
				if (!rect.height) return false;
				// If a tall row wraps onto fewer lines, keep some of it visible.
				var offset = Math.max(mark.offset, 4 - rect.height);
				var drift = rect.top - list.getBoundingClientRect().top - list.clientTop - offset;
				// Native scroll anchoring may already have corrected the layout.
				if (Math.abs(drift) >= 1) list.scrollTop += drift;
				adjustedTop = list.scrollTop;
				width = list.clientWidth;
				height = list.clientHeight;
				return true;
			}
			return false;
		}
		function restore(mark) {
			if (!visible()) return false;
			if (mark === null) { jump(); return true; }
			if (!mark || typeof mark.id !== 'string' || !mark.id || !Number.isFinite(mark.offset) ||
				!position(mark)) return false;
			anchor = {id:mark.id, offset:mark.offset};
			following = false;
			return true;
		}
		function sync() {
			if (!visible()) return;
			if (!following) {
				if (anchor) position(anchor);
				return;
			}
			list.scrollTop = list.scrollHeight;
			onBottom();
		}
		function jump() {
			anchor = adjustedTop = null;
			following = true;
			sync();
		}
		function scrolled() {
			if (!visible()) return;
			// A resize can emit scroll before ResizeObserver. Preserve the
			// pre-wrap bookmark and don't record our own correction as a drag.
			if (anchor && (width !== list.clientWidth || height !== list.clientHeight) && position(anchor)) return;
			if (adjustedTop === list.scrollTop) { adjustedTop = null; return; }
			adjustedTop = null;
			following = list.scrollHeight - list.clientHeight - list.scrollTop <= 24;
			anchor = following ? null : capture();
			width = list.clientWidth;
			height = list.clientHeight;
			if (following) onBottom();
		}
		if (window.ResizeObserver) {
			observer = new window.ResizeObserver(sync);
			observer.observe(list);
			var stack = list.querySelector('.place-message-stack');
			if (stack) observer.observe(stack);
		} else {
			window.addEventListener('resize', sync);
			if (window.visualViewport) window.visualViewport.addEventListener('resize', sync);
		}
		return {
			following: function () { return following; },
			scrolled: scrolled,
			sync: sync,
			jump: jump,
			snapshot: function () { return anchor && {id:anchor.id, offset:anchor.offset}; },
			restore: restore,
			dispose: function () {
				disposed = true;
				anchor = null;
				if (observer) observer.disconnect();
				else {
					window.removeEventListener('resize', sync);
					if (window.visualViewport) window.visualViewport.removeEventListener('resize', sync);
				}
			}
		};
	};
}());
