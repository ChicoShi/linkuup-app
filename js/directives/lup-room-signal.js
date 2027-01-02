"use strict";
// This ribbon only observes membership. A snapshot refreshes the portraits
// silently. Only a matching live room event may announce a change.
angular.module('LUP').directive('lupRoomSignal', function(RoomSrvc, $timeout) {
	return {
		restrict: 'E',
		scope: {room: '<', compact: '@'},
		templateUrl: 'js/pages/location/html/lup-room-signal.html?v=' + window.LUP_BUILD,
		link: function(scope) {
			var known = new Set(), initialized = false, timer;
			function id(person) { return person.id(); }
			function roster() {
				if (!scope.room) return [];
				return (RoomSrvc.displayUsers ? RoomSrvc.displayUsers(scope.room) : scope.room.USERS) || [];
			}
			function portraits(users) {
				const latest = scope.signal && scope.signal[0];
				const front = latest && latest.join && users.find(u => id(u) === id(latest.person));
				return front ? [front].concat(users.filter(u => id(u) !== id(front)).slice(0, 4)) : users.slice(0, 5);
			}
			function clear() {
				if (timer) $timeout.cancel(timer);
				timer = null;
				scope.signal = [];
			}
			scope.$watch('room', function() {
				clear();
				initialized = false;
				known.clear();
			});
			scope.$watchCollection(roster, function(users) {
				known = new Set(users.map(id));
				initialized = true;
				scope.faces = portraits(users);
				scope.count = users.length;
				var signal = scope.signal[0];
				if (signal && known.has(id(signal.person)) !== signal.join) clear();
			});
			scope.$on('lup-room-presence', function(event, room, person, type) {
				if (!initialized || !scope.room || !room || room.id() !== scope.room.id() ||
					!person || person.isSelf() || person.isPreview || (type !== 'join' && type !== 'part')) return;
				var key = id(person), join = type === 'join';
				if (known.has(key) === join || roster().some(function(u) {return id(u) === key;}) !== join) return;
				if (join) known.add(key);
				else known.delete(key);
				clear();
				// Replace the previous signal during a burst. Nothing queues above
				// the composer and a departure never leaves an actionable profile.
				scope.signal = [{person: person, join: join}];
				scope.faces = portraits(roster());
				timer = $timeout(function() {
					timer = null;
					scope.signal = [];
					scope.faces = portraits(roster());
				}, 2700);
			});
			scope.$on('$destroy', clear);
		}
	};
});
