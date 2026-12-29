"use strict";
/**
 * Shared behaviour of all windows, look: css/lup-dialogs.css
 * - A window grows out of the button that was tapped.
 * - A double tap opens it once, also when its template is still on the way.
 * - After closing, the focus goes back to that button.
 * - The browser's back button closes a window instead of leaving it on top of the next page.
 *   That includes windows that are still opening or still waiting for their turn.
 */
angular.module('LUP').run(function($q, $mdDialog, $injector) {
	var page = window.document, style = page.documentElement.style, show = $mdDialog.show, loading = null, steps = 0;

	page.addEventListener('click', function(event) {
		var x = event.clientX, y = event.clientY;
		// A click from the keyboard has no position. Use the middle of the button.
		if (!event.detail && event.target.getBoundingClientRect) {
			var box = event.target.getBoundingClientRect();
			x = box.left + box.width / 2;
			y = box.top + box.height / 2;
		}
		style.setProperty('--lup-tap-x', Math.round(x) + 'px');
		style.setProperty('--lup-tap-y', Math.round(y) + 'px');
	}, true);

	$mdDialog.show = function(options) {
		var template = options && options.templateUrl, opener = page.activeElement, started = steps, closed, complete;
		if (template && template === loading && !page.querySelector('.md-dialog-container')) { return $q.reject(); }
		loading = template;
		if (template) {
			complete = options.onComplete;
			options.onComplete = function(scope, element, config) {
				if (complete) { complete(scope, element, config); }
				// The library can close a window only after it has opened. Meanwhile the person went back.
				if (started !== steps) { window.setTimeout(function() { $mdDialog.cancel(); }); }
			};
		}
		closed = show.call($mdDialog, options);
		function restoreFocus() {
			loading = null;
			// Never focus a text field here: that would open the keyboard on a phone.
			if (opener && opener.isConnected && opener.matches('button,a,[role=button]') &&
				(page.activeElement === page.body || !page.activeElement)) { opener.focus({preventScroll: true}); }
		}
		closed.then(restoreFocus, restoreFocus);
		return closed;
	};

	// Only a step in the history closes windows. A message shown while the app itself changes the page stays readable.
	window.addEventListener('popstate', function() {
		steps++;
		$injector.get('DialogSrvc').dropWaiting();
		page.querySelectorAll('.md-dialog-container').forEach(function() { $mdDialog.cancel(); });
		page.querySelectorAll('dialog[open]').forEach(function(dialog) { dialog.close(); });
	});
});
