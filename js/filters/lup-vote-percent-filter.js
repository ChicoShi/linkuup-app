"use strict";
angular.module('LUP').filter('votePercent', function() {
	return function(input) {
		return sprintf('%d%%', (input - 0) / 5 * 100);
	};
});

angular.module('LUP').filter('roomScore', function($translate) {
	var language, format;
	function roomScore(input) {
		if (input == null || !Number.isFinite(Number(input))) return '—';
		var next = ($translate.use() || 'de').split(/[-_]/)[0];
		if (next !== 'en' && next !== 'ko') next = 'de';
		if (language !== next) {
			format = new Intl.NumberFormat(next, {minimumFractionDigits: 1, maximumFractionDigits: 1});
			language = next;
		}
		return format.format(Number(input));
	}
	roomScore.$stateful = true; // React when a language switch leaves the score unchanged.
	return roomScore;
});
