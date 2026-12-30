/* Keep app-sized surfaces aligned with the actually visible mobile viewport.
 * Mobile browser chrome and the software keyboard can change this without a
 * full page reload, so CSS 100% / 100vh alone is not sufficient. */
(function () {
	"use strict";

	var frame;
	var viewport = window.visualViewport;
	var restingHeight = window.innerHeight;
	var restingWidth = window.innerWidth;
	var update = function () {
		frame = null;
		// Pinch zoom must remain a browser operation, not reflow the app.
		if (viewport && viewport.scale && Math.abs(viewport.scale - 1) > .01) return;
		var height = viewport ? viewport.height : window.innerHeight;
		if (!height) return;
		var offsetTop = viewport ? Math.max(0, viewport.offsetTop) : 0;
		var active = document.activeElement;
		var editing = active && (active.matches('input,textarea') || active.isContentEditable);
		if (!editing || Math.abs(window.innerWidth - restingWidth) > 80) {
			restingHeight = window.innerHeight;
			restingWidth = window.innerWidth;
		}
		// Safari pans the visual viewport; Android may resize the layout viewport.
		// Height AND offset must follow the same frame, without a CSS transition.
		// Panning changes the origin, not how much height the keyboard took.
		var keyboardHeight = Math.max(restingHeight, window.innerHeight) - height;
		document.documentElement.style.setProperty('--lup-viewport-height', height + 'px');
		document.documentElement.style.setProperty('--lup-viewport-top', offsetTop + 'px');
		document.documentElement.classList.toggle('lup-soft-keyboard-open', !!editing && keyboardHeight > 110);
		document.documentElement.classList.toggle('lup-short-keyboard', !!editing && keyboardHeight > 110 && height < 340);
	};
	var schedule = function () {
		if (frame === undefined || frame === null) {
			frame = window.requestAnimationFrame(update);
		}
	};

	window.addEventListener('resize', schedule);
	window.addEventListener('orientationchange', schedule);
	window.addEventListener('pageshow', schedule);
	/* A keyboard resize can arrive just after focus on mobile browsers. Queue an
	 * additional frame for the focus transition so page-sized surfaces already
	 * use the visual viewport when the keyboard starts animating. */
	window.addEventListener('focusin', schedule);
	window.addEventListener('focusout', schedule);
	// Sending and catching up must not blur this chat's composer.
	// Click/submit and keyboard activation keep their normal behaviour.
	document.addEventListener('pointerdown', function(event) {
		var button = event.target.closest && event.target.closest('.place-composer button, .place-new-messages');
		var input = document.activeElement;
		if (!button || button.disabled || !input || !input.matches('input,textarea')) return;
		if ((input.form && button.form === input.form) ||
			(!button.form && input.matches('.place-composer input') && input.closest('.place-chat') &&
				input.closest('.place-chat') === button.closest('.place-chat'))) {
			event.preventDefault();
		}
	});
	if (viewport) {
		viewport.addEventListener('resize', schedule);
		viewport.addEventListener('scroll', schedule);
		viewport.addEventListener('scrollend', schedule);
	}
	schedule();
}());
