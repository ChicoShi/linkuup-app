"use strict";
angular.module('LUP')
.factory('LupAccent', function($window, $document) {
	const key = 'lup.ui.accent.v1';
	const tones = ['auto', 'mint', 'sunset', 'iris'];
	const root = $document[0].documentElement;
	function apply(value) {
		const tone = tones.includes(value) ? value : 'auto';
		if (tone === 'auto') root.removeAttribute('data-lup-accent');
		else root.setAttribute('data-lup-accent', tone);
		return tone;
	}
	let initial;
	try { initial = $window.localStorage.getItem(key); } catch (_) { /* Private browsing. */ }
	const state = {
		tones: tones, current: apply(initial), temporary: false,
		select: function(tone) {
			state.current = apply(tone);
			try {
				$window.localStorage.setItem(key, state.current);
				state.temporary = false;
			} catch (_) { state.temporary = true; }
		}
	};
	return state;
})
.run(function(LupAccent) { /* Apply the device preference before opening settings. */ })
.directive('lupAccentPicker', function(LupAccent) {
	return {
		restrict: 'E', scope: {},
		template: '<div role="group" aria-labelledby="lup-accent-title">' +
			'<strong id="lup-accent-title">{{"UI_ACCENT"|translate}}</strong>' +
			'<small role="status">{{(tone.temporary ? "UI_ACCENT_TEMP" : "UI_ACCENT_DEVICE")|translate}}</small>' +
			'<div class="lup-accent-options"><button type="button" ng-repeat="id in tone.tones" ' +
			'data-tone="{{id}}" ng-click="tone.select(id)" aria-pressed="{{tone.current === id}}">' +
			'<i class="material-icons" aria-hidden="true">{{tone.current === id ? "check" : ""}}</i>' +
			'<span>{{("UI_TONE_" + id)|translate}}</span></button></div></div>',
		link: function(scope) { scope.tone = LupAccent; }
	};
});
