"use strict";
angular.module('LUP').
directive('lupAvatar', function() {
	return {
		restrict: 'E',
		replace: true,
		templateUrl: 'js/directives/lup-avatar.html?v='+window.LUP_BUILD,
		scope: {
			ngUser: '=',
		},
		link: function(scope, element) {
			var placeholder = element[0].querySelector('.lup-avatar-placeholder');
			var current;

			function clear() {
				if (current) {
					current.onload = current.onerror = null;
					current.remove();
					current = null;
				}
				placeholder.hidden = false;
			}

			// A user object can be reused after login or updated in place after
			// an upload. Observe both identity and the versioned URL.
			scope.$watchGroup([
				function() { return scope.ngUser && scope.ngUser.id && scope.ngUser.id(); },
				function() { return scope.ngUser && scope.ngUser.avatarURI && scope.ngUser.avatarURI(); }
			], function(values) {
				clear();
				if (typeof values[1] !== 'string' || !values[1].trim()) { return; }
				var image = current = new Image();
				image.className = 'img';
				image.alt = '';
				image.draggable = false;
				image.onload = function() {
					if (image !== current) { return; }
					placeholder.hidden = true;
					placeholder.after(image);
				};
				image.onerror = function() { if (image === current) { clear(); } };
				image.src = values[1];
			});
			scope.$on('$destroy', clear);
		},
	};
});

/* A read-only presence strip. It uses the same room.USERS as the Online tab;
 * no polling, synthetic visitors, profile links or membership changes. */
angular.module('LUP').directive('lupPresence', function(RoomSrvc, $timeout) {
	// Discovery only. A changed snapshot or a narrower window is not a room event.
	function linkGuests(scope, root) {
		var media = window.matchMedia('(prefers-reduced-motion: reduce)');
		var doc = root.ownerDocument, room, capacity = null, destroyed = false, inView = true;
		var known = new Set(), signals = new Map(), exits = new Map();
		function roster() { return RoomSrvc.displayUsers(scope.ngRoom) || []; }
		function id(person) { return String(person.id()); }
		function cancel(key) {
			if (exits.has(key)) $timeout.cancel(exits.get(key));
			exits.delete(key);
		}
		function stop() {
			exits.forEach(function(_, key) { cancel(key); });
			signals.clear();
			scope.renderedFaces = scope.renderedFaces.filter(function(face) { return !face.leaving; });
			scope.renderedFaces.forEach(function(face) { face.arriving = face.shifting = false; });
		}
		function animate() { return inView && !doc.hidden && !media.matches; }
		function render(users) {
			var moving = animate() && signals.size > 0;
			var visible = users.slice(0, capacity), rest = users.length - visible.length;
			var start = -(visible.length * 28 + (rest ? 36 : 0)) / 2;
			var previous = new Map();
			scope.renderedFaces.forEach(function(face) { previous.set(face.key, face); });
			scope.count = users.length;
			scope.more = capacity === null ? 0 : Math.min(99, rest);
			scope.moreStyle = {transform: 'translateX(' + (start + visible.length * 28 + 1) + 'px)'};
			var next = visible.map(function(user, i) {
				var key = id(user), face = previous.get(key) || {key:key};
				previous.delete(key);
				cancel(key);
				face.user = user;
				face.shifting = moving && !!face.motion;
				face.arriving = moving && signals.get(key) === 'join';
				face.leaving = false;
				face.motion = {transform:'translateX(' + (start + i * 28 + 1) + 'px)'};
				return face;
			});
			previous.forEach(function(face, key) {
				// Neither overflow nor a silent refresh should look like a departure.
				if (!animate() || known.has(key) || (!face.leaving && signals.get(key) !== 'part')) {
					cancel(key);
					return;
				}
				next.push(face);
				if (face.leaving) return;
				face.arriving = face.shifting = false;
				face.leaving = true;
				exits.set(key, $timeout(function() {
					exits.delete(key);
					scope.renderedFaces = scope.renderedFaces.filter(function(item) { return item !== face; });
				}, 440));
			});
			scope.renderedFaces = next;
			signals.clear();
		}
		function sync(users) {
			known = new Set(users.map(id));
			render(users);
		}
		function resize() {
			if (destroyed || !root.clientWidth) return;
			// Reserve a final slot for the counter so crossing the limit adds just +1.
			var limit = Math.max(0, Math.floor((root.clientWidth - 36) / 28));
			if (capacity === limit) return;
			capacity = limit;
			scope.$evalAsync(function() { if (!destroyed) sync(roster()); });
		}
		function rest() {
			if (!destroyed && !animate()) scope.$evalAsync(function() { if (!destroyed) stop(); });
		}
		scope.renderedFaces = [];
		scope.$watch('ngRoom', function(value) {
			stop();
			room = value;
			scope.renderedFaces = [];
			sync(roster());
		});
		scope.$watchCollection(roster, sync);
		scope.$on('lup-room-presence', function(_, source, person, type) {
			if (!source || room !== source || scope.ngRoom !== room || !person || person.isPreview ||
				(type !== 'join' && type !== 'part') || !animate()) return;
			var key = id(person), join = type === 'join';
			if (roster().some(function(u) { return id(u) === key; }) !== join) return;
			// A join immediately followed by a part (or vice versa) can leave
			// the observed array unchanged. Never reuse that signal on a refresh.
			if (known.has(key) === join) {
				signals.delete(key);
				return;
			}
			if (!signals.size) scope.$$postDigest(function() { signals.clear(); });
			signals.set(key, type);
		});
		var observer = window.ResizeObserver && new window.ResizeObserver(resize);
		if (observer) observer.observe(root);
		else { window.addEventListener('resize', resize); scope.$$postDigest(resize); }
		var visibility = window.IntersectionObserver && new window.IntersectionObserver(function(entries) {
			inView = entries[0].isIntersecting;
			rest();
		});
		if (visibility) visibility.observe(root);
		if (media.addEventListener) media.addEventListener('change', rest);
		doc.addEventListener('visibilitychange', rest);
		scope.$on('$destroy', function() {
			destroyed = true;
			stop();
			if (observer) observer.disconnect();
			else window.removeEventListener('resize', resize);
			if (visibility) visibility.disconnect();
			if (media.removeEventListener) media.removeEventListener('change', rest);
			doc.removeEventListener('visibilitychange', rest);
		});
	}
	return {
		restrict: 'E',
		scope: {ngRoom: '=', compact: '@', guestStrip: '@'},
		template: '<span class="lup-presence" ng-class="{\'is-compact\':compact === \'true\'}">' +
			'<span class="lup-presence-avatars" ng-if="guestStrip || compact !== \'true\' && renderedFaces.length" aria-hidden="true" ng-style="stackStyle">' +
			'<span class="lup-presence-face" ng-repeat="face in renderedFaces track by face.key" data-presence-id="{{face.key}}" ng-class="{\'is-leaving\':face.leaving,\'is-arriving\':face.arriving}" ng-attr-data-shift="{{face.shifting}}" ng-style="face.motion">' +
			'<span class="lup-presence-float"><span class="lup-presence-balloon"><lup-avatar ng-user="face.user"></lup-avatar></span></span></span>' +
			'<span ng-if="guestStrip && more" class="lup-presence-more" ng-style="moreStyle">+{{more}}</span></span>' +
			'<span ng-if="!guestStrip" class="lup-presence-summary" aria-live="polite" aria-atomic="true">' +
			'<span class="lup-presence-number">{{count}}</span> <span>{{\'PRESENCE_ONLINE\'|translate}}</span></span></span>',
		link: function(scope, element) {
			if (scope.guestStrip) return linkGuests(scope, element[0]);
			var initialized = false, animation = null, roomKey, destroyed = false;
			var departures = {}, frame = null, visible = true;
			var root = element[0], doc = root.ownerDocument;
			scope.faces = [];
			scope.renderedFaces = [];
			scope.count = 0;
			var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
			// A fixed rail and transform-only positions let survivors close each gap
			// without animating layout or restarting their independent float cycles.
			function layout() {
				frame = null;
				var rail = root.querySelector('.lup-presence-avatars');
				if (destroyed || !rail || !rail.clientWidth) return;
				var active = scope.renderedFaces.filter(function(face) { return !face.leaving; });
				var n = active.length, overlap = Math.max(0, Math.min(1, (n - 8) / 12)) * .45;
				var gap = 2 * (1 - overlap / .45);
				var size = Math.min(26, Math.max(20, (window.innerWidth || 390) * .065),
					(rail.clientWidth - gap * Math.max(0, n - 1)) / Math.max(1, n - Math.max(0, n - 1) * overlap));
				var step = size * (1 - overlap) + gap, width = n ? size + (n - 1) * step : 0;
				Array.prototype.forEach.call(rail.children, function(node) {
					var index = active.findIndex(function(face) { return face.key === node.getAttribute('data-presence-id'); });
					if (index < 0) return; // Departing bubbles stay at their last position.
					node.style.setProperty('--presence-size', size + 'px');
					node.style.transform = 'translateX(' + ((rail.clientWidth - width) / 2 + index * step) + 'px)';
				});
			}
			function queueLayout() {
				if (!destroyed && window.requestAnimationFrame && frame === null) frame = window.requestAnimationFrame(layout);
			}
			function forgetDeparture(key) {
				if (departures[key]) { $timeout.cancel(departures[key]); delete departures[key]; }
			}
			function stopMotion() {
				if (reduced.matches && animation) animation.cancel();
				if (reduced.matches) {
					Object.keys(departures).forEach(forgetDeparture);
					scope.$evalAsync(function() { scope.renderedFaces = scope.renderedFaces.filter(function(face) { return !face.leaving; }); });
				}
			}
			if (reduced.addEventListener) reduced.addEventListener('change', stopMotion);
			var unwatch = scope.$watchCollection(function() {
				return RoomSrvc && RoomSrvc.displayUsers ? RoomSrvc.displayUsers(scope.ngRoom) : scope.ngRoom && scope.ngRoom.USERS;
			}, function(users) {
				users = users || [];
				var nextRoom = scope.ngRoom && scope.ngRoom.id ? scope.ngRoom.id() : null;
				if (nextRoom !== roomKey) {
					Object.keys(departures).forEach(forgetDeparture);
					scope.renderedFaces = []; initialized = false; roomKey = nextRoom;
				}
				var previous = scope.count;
				scope.count = users.length;
				scope.faces = users.slice(0, 20);
				var nextKeys = {}, stagger = 0;
				scope.faces.forEach(function(user) {
					var key = String(user.id()), seed = Math.abs(Number(key) || 1);
					nextKeys[key] = true;
					var face = scope.renderedFaces.find(function(item) { return item.key === key; });
					if (face) { forgetDeparture(key); face.user = user; face.leaving = false; return; }
					scope.renderedFaces.push({key:key, user:user, leaving:false, motion:{
						'--arrival-delay': Math.min(stagger++ * 60, 480) + 'ms',
						'--float-duration': (3.8 + seed % 9 * .23) + 's',
						'--float-delay': -(seed % 17 * .31) + 's',
						'--float-side': (seed % 2 ? 1 : -1) + 'px'
					}});
				});
				scope.renderedFaces.slice().forEach(function(face) {
					if (nextKeys[face.key] || face.leaving) return;
					if (reduced.matches || !visible) {
						scope.renderedFaces.splice(scope.renderedFaces.indexOf(face), 1); return;
					}
					face.leaving = true;
					departures[face.key] = $timeout(function() {
						scope.renderedFaces = scope.renderedFaces.filter(function(item) { return item !== face; });
						delete departures[face.key];
					}, 440);
				});
				// Eight separate faces, then gradual compression to 45% at twenty.
				var compression = Math.max(0, Math.min(1, (scope.faces.length - 8) / 12));
				scope.stackStyle = {'--presence-count': scope.faces.length, '--presence-overlap': String(compression * .45),
						'--presence-gap': (2 * (1 - compression)) + 'px'};
				if (scope.$$postDigest) scope.$$postDigest(queueLayout);
				if (initialized && scope.count !== previous && !reduced.matches) {
					var number = element[0].querySelector('.lup-presence-number');
					if (number && typeof number.animate === 'function') {
						if (animation) animation.cancel();
						animation = number.animate([
							{transform: 'translateY(' + (scope.count > previous ? 7 : -7) + 'px) scale(.86)', opacity: .3},
							{transform: 'translateY(-1px) scale(1.12)', opacity: 1, offset: .55},
							{transform: 'translateY(0) scale(1)', opacity: 1}
						], {duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)'});
					}
				}
				initialized = true;
			});
			var resize = window.ResizeObserver ? new window.ResizeObserver(queueLayout) : null;
			if (resize) resize.observe(root);
			function rest() { if (root.classList) root.classList.toggle('presence-resting', !visible || (doc && doc.hidden)); }
			var visibility = window.IntersectionObserver ? new window.IntersectionObserver(function(entries) {
				visible = entries[0].isIntersecting; rest(); if (visible) queueLayout();
			}) : null;
			if (visibility) visibility.observe(root);
			if (doc) doc.addEventListener('visibilitychange', rest);
			scope.$on('$destroy', function() {
				destroyed = true;
				unwatch();
				Object.keys(departures).forEach(forgetDeparture);
				if (frame !== null) window.cancelAnimationFrame(frame);
				if (resize) resize.disconnect();
				if (visibility) visibility.disconnect();
				if (doc) doc.removeEventListener('visibilitychange', rest);
				if (reduced.removeEventListener) reduced.removeEventListener('change', stopMotion);
				if (animation) animation.cancel();
			});
		}
	};
});
