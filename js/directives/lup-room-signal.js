"use strict";
// This ribbon only observes membership. A snapshot refreshes the portraits
// silently. Only a matching live room event may announce a change.
angular.module('LUP').directive('lupRoomSignal', function(RoomSrvc, $timeout) {
	return {
		restrict: 'E',
		scope: {room: '<', compact: '@'},
		templateUrl: 'js/pages/location/html/lup-room-signal.html?v=' + window.LUP_BUILD,
		link: function(scope) {
			var known, observedRoom, timer, destroyed;
			var compact = scope.compact && window.matchMedia && window.matchMedia(
				'(max-width: 720px), (pointer: coarse) and (max-width: 980px) and (orientation: landscape)');
			scope.floating = !!(compact && compact.matches);
			function id(person) { return person.id(); }
			function roster() {
				if (!scope.room) return [];
				return (RoomSrvc.displayUsers ? RoomSrvc.displayUsers(scope.room) : scope.room.USERS) || [];
			}
			function portraits(users) {
				// join() appends to the roster. Keep the last five in source order
				// so an arrival stays put when the short entrance has ended.
				if (scope.floating) return users.slice(-5);
				const latest = scope.signal && scope.signal[0];
				const front = latest && latest.join && users.find(u => id(u) === id(latest.person));
				return front ? [front].concat(users.filter(u => id(u) !== id(front)).slice(0, 4)) : users.slice(0, 5);
			}
			function clear() {
				if (timer) $timeout.cancel(timer);
				timer = null;
				scope.signal = [];
			}
			function syncRoster(users) {
				known = new Set(users.map(id));
				scope.faces = portraits(users);
				scope.count = users.length;
				var signal = scope.signal[0];
				if (signal && known.has(id(signal.person)) !== signal.join) clear();
			}
			function resetPresentation() {
				if (destroyed) return;
				scope.floating = compact.matches;
				clear();
				syncRoster(roster());
				scope.$evalAsync();
			}
			function quiet() {
				return document.hidden || document.documentElement.classList.contains('lup-soft-keyboard-open') ||
					window.innerHeight <= 480;
			}
			var flags;
			if (compact) {
				compact.addEventListener('change', resetPresentation);
				document.addEventListener('visibilitychange', resetPresentation);
				flags = new window.MutationObserver(function() {
					if (scope.floating && scope.signal.length && quiet()) resetPresentation();
				});
				flags.observe(document.documentElement, {attributes:true, attributeFilter:['class']});
			}
			scope.$watch('room', function() {
				clear();
				observedRoom = scope.room;
				// Two rooms may have identical members, so the collection
				// watcher alone need not run again on a room switch.
				syncRoster(roster());
			});
			scope.$watchCollection(roster, syncRoster);
			scope.$on('lup-room-presence', function(event, room, person, type) {
				if (!room || room !== scope.room || room !== observedRoom ||
					!person || person.isSelf() || person.isPreview || (type !== 'join' && type !== 'part')) return;
				var key = id(person), join = type === 'join';
				if (known.has(key) === join || roster().some(function(u) {return id(u) === key;}) !== join) return;
				if (join) known.add(key);
				else known.delete(key);
				clear();
				// Replace the previous signal during a burst. Nothing queues above
				// the composer and a departure never leaves an actionable profile.
				var slot = scope.faces.findIndex(function(face) {return id(face) === key;});
				var slots = scope.faces.length + (scope.count > 5 ? 1 : 0);
				var offset = (slot - (slots - 1) / 2) * 31 - (scope.count > 5 ? 3 : 0);
				var silent = scope.floating && (quiet() || (!join && slot < 0));
				var change = {person: person, join: join, offset:offset};
				if (!silent) scope.signal = [change];
				scope.faces = portraits(roster());
				scope.count = roster().length;
				if (silent) return;
				timer = $timeout(function() {
					if (destroyed || scope.signal[0] !== change) return;
					timer = null;
					scope.signal = [];
					scope.faces = portraits(roster());
				}, scope.floating ? (join ? 590 : 350) : 2700);
			});
			scope.$on('$destroy', function() {
				destroyed = true;
				clear();
				if (compact) {
					compact.removeEventListener('change', resetPresentation);
					document.removeEventListener('visibilitychange', resetPresentation);
					flags.disconnect();
				}
			});
		}
	};
});
