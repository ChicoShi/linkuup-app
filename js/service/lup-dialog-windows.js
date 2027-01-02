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
	var page = window.document, show = $mdDialog.show, loading = null, steps = 0;

	function position(event) {
		if (!event) return null;
		var x = event.clientX, y = event.clientY, target = event.target;
		if (!event.detail && target && target.getBoundingClientRect) {
			var box = target.getBoundingClientRect();
			x = box.left + box.width / 2;
			y = box.top + box.height / 2;
		}
		if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
		return {x: Math.round(x) + 'px', y: Math.round(y) + 'px'};
	}
	function place(dialog, point) {
		if (!dialog || !point) return;
		dialog.style.setProperty('--lup-tap-x', point.x);
		dialog.style.setProperty('--lup-tap-y', point.y);
	}
	// Only a click inside a dialog can move its exit animation.
	page.addEventListener('click', function(event) {
		var dialog = event.target && event.target.closest && event.target.closest('md-dialog');
		if (dialog) place(dialog, position(event));
	}, true);

	// Material resolves parent after linking and before starting the transition.
	// Keep its default onShowing hook, including its content validation.
	function withOrigin(options) {
		if (!options || options._options) return options;
		var current = window.event;
		var point = position(options.targetEvent || (current && current.type === 'click' ? current : null));
		if (!point) return options;
		var parent = options.parent;
		return Object.assign({}, options, {parent: function(scope, element, config) {
			var root = element && element[0];
			if (root && root.querySelector) place(root.querySelector('md-dialog'), point);
			if (typeof parent === 'function') return parent(scope, element, config);
			if (typeof parent === 'string') return angular.element(page.querySelector(parent));
			return parent ? angular.element(parent) : undefined;
		}});
	}

	$mdDialog.show = function(options) {
		var template = options && options.templateUrl, opener = page.activeElement, started = steps, closed, complete;
		if (template && template === loading && !page.querySelector('.md-dialog-container')) { return $q.reject(); }
		options = withOrigin(options);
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
