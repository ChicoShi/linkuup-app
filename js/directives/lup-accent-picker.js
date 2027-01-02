"use strict";
angular.module('LUP')
.factory('LupAccent', function($window, $rootScope) {
    const preference = $window.LinkUUpAccent;
    const state = {tones: preference.tones, select: preference.choose};
    preference.subscribe((current, temporary, shared) => {
        state.current = current;
        state.caption = temporary ? "UI_ACCENT_TEMP" : (shared ? "UI_ACCENT_SHARED" : "UI_ACCENT_DEVICE");
        $rootScope.$evalAsync(angular.noop);
    });
    return state;
})
.directive('lupAccentPicker', function(LupAccent) {
	return {
		restrict: 'E', scope: {},
		template: '<div role="group" aria-labelledby="lup-accent-title">' +
			'<strong id="lup-accent-title">{{"UI_ACCENT"|translate}}</strong>' +
			'<small role="status">{{tone.caption|translate}}</small>' +
			'<div class="lup-accent-options"><button type="button" ng-repeat="id in tone.tones" ' +
			'data-tone="{{id}}" ng-click="tone.select(id)" aria-pressed="{{tone.current === id}}">' +
			'<i class="material-icons" aria-hidden="true">{{tone.current === id ? "check" : ""}}</i>' +
			'<span>{{("UI_TONE_" + id)|translate}}</span></button></div></div>',
		link: function(scope) { scope.tone = LupAccent; }
	};
});

// Shared, local artwork that follows the device accent without a second request.
angular.module('LUP').directive('lupWordmark', function() {
    return {restrict: 'E', template: `<svg class="lup-nightword" viewBox="0 0 226 70" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" focusable="false" aria-hidden="true">
        <path d="M7 10v40 M23 24v26 M39 24v26 M39 36a12 12 0 0 1 24 0v14 M79 10v40 M79 40l20-16 M87.5 33.5 101 50"/>
        <circle cx="23" cy="10" r="4.7" fill="currentColor" stroke="none"/>
        <g stroke-width="9">
          <path class="lup-link-a" d="M116 15v20c0 8.5 6.7 15 15 15 11 0 18-9 18-21V15"/>
          <path class="lup-link-b" d="M137 15v14c0 2.2.2 4.3.7 6.2 M151 49.1c1.7.6 3.1.9 5 .9 8.3 0 15-6.5 15-15V15"/>
        </g>
        <path d="M187 24v39 M187 37a14 14 0 1 0 28 0 14 14 0 1 0-28 0"/>
      </svg>`};
});

// The sign-in artwork is separate from the wordmark on other pages.
angular.module('LUP').directive('lupAccessLights', function() {
    return {restrict: 'A', link: function(scope, element) {
        const sky = element[0], doc = sky.ownerDocument;
        let inView = true;
        function sync() {
            sky.classList.toggle('is-visible', inView && !doc.hidden);
        }
        const observer = window.IntersectionObserver && new IntersectionObserver(entries => {
            inView = entries[entries.length - 1].isIntersecting;
            sync();
        });
        if (observer) observer.observe(sky);
        doc.addEventListener('visibilitychange', sync);
        sync();
        scope.$on('$destroy', function() {
            if (observer) observer.disconnect();
            doc.removeEventListener('visibilitychange', sync);
            sky.classList.remove('is-visible');
        });
    }};
});
