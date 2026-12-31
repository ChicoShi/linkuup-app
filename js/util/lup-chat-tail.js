/* Keep the end of one conversation in view. Measure the viewport and the
 * message stack separately: opening the keyboard shrinks the first, while
 * async history, incoming text and late font loads can grow the second. */
(function () {
	'use strict';

	window.LupChatTail = function (list, active, onBottom) {
		var following = true, observer, disposed = false;
		function visible() {
			return !disposed && active() && list.clientHeight > 0;
		}
		function sync() {
			if (!following || !visible()) return;
			list.scrollTop = list.scrollHeight;
			onBottom();
		}
		function scrolled() {
			if (!visible()) return;
			following = list.scrollHeight - list.clientHeight - list.scrollTop <= 24;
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
			jump: function () { following = true; sync(); },
			dispose: function () {
				disposed = true;
				if (observer) observer.disconnect();
				else {
					window.removeEventListener('resize', sync);
					if (window.visualViewport) window.visualViewport.removeEventListener('resize', sync);
				}
			}
		};
	};
}());
