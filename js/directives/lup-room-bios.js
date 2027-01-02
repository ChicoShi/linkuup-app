'use strict';

// Private excerpts live only on this instance of the People tab. In a long
// list, batch newly visible rows instead of requesting a profile per person.
angular.module('LUP').directive('lupRoomBios', function(RoomSrvc, WebsocketSrvc, $timeout, SettingsSrvc) {
	return {
		restrict: 'A',
		scope: true,
		link: function(scope, element) {
			var generation = 0, destroyed = false, context, observer, layout, debounce, expiry;
			var visible = new Set(), loaded = new Set(), pending = false;
			var root = element[0];
			scope.visitorBios = Object.create(null);

			// Only the signed-in viewer's own row can use a saved setting. Never
			// copy it to a user/room model, or read the editor's draft (.value).
			function ownText(d) {
				var cache = SettingsSrvc.CACHE, owner = d.user;
				if (!cache || !cache.user || !d.authenticated || !d.roomReady || !owner ||
					owner !== window.GWF_USER || !scope.currentRoom(d.room) ||
					d.sessionRevision !== SettingsSrvc.sessionRevision ||
					String(cache.user.user_id) !== String(owner.id())) return;
				var field = cache.AboutMe && cache.AboutMe.about_me;
				var options = field && field.options;
				if (options && typeof options.var === 'string') return options.var;
			}
			function state() {
				var d = scope.data;
				if (destroyed || document.hidden || d.selectedTab !== 2) return null;
				var batch = scope.visitorActionsAvailable() && scope.roomChatReady();
				var text = ownText(d);
				if (!batch && text === undefined) return null;
				var users = scope.sortedVisitors(), id = text === undefined ? 0 : Number(d.user.id());
				var own = id > 0 && users.some(function(u) {
					return !u.isPreview && Number(u.id()) === id && u.isSelf();
				});
				if (!batch && !own) return null;
				return [d.room, d.user, d.sessionRevision, WebsocketSrvc.SOCKET, users, batch, own ? id : 0, text];
			}
			function current(version) {
				if (destroyed || version !== generation || !context) return false;
				var now = state();
				return now && now.every(function(value, i) {return value === context[i];});
			}
			function clear() {
				generation++;
				context = null;
				if (observer) observer.disconnect();
				observer = null;
				if (layout) $timeout.cancel(layout);
				if (debounce) $timeout.cancel(debounce);
				if (expiry) $timeout.cancel(expiry);
				layout = debounce = expiry = null;
				visible.clear();
				loaded.clear();
				pending = false;
				scope.visitorBios = Object.create(null);
			}
			function queue(version) {
				if (pending || debounce || !current(version)) return;
				debounce = $timeout(function() {
					debounce = null;
					if (!current(version)) return;
					var ids = Array.from(visible).filter(function(id) { return !loaded.has(id); }).slice(0, 24);
					if (!ids.length) return;
					pending = true;
					ids.forEach(function(id) { loaded.add(id); });
					RoomSrvc.readVisitorBios(Number(context[0].id()), ids).then(function(texts) {
						if (!current(version)) return;
						pending = false;
						ids.forEach(function(id) {
							// Keep row height stable when it crosses the viewport edge.
							if (texts[id]) scope.visitorBios[id] = texts[id];
						});
						// Only the visible tab renews its short-lived permission snapshot.
						if (!expiry) expiry = $timeout(restart, 60000);
						if (Array.from(visible).some(function(id) {return !loaded.has(id);})) queue(version);
					}, function() {
						if (current(version)) pending = false;
					});
				}, 55, false);
			}
			function restart() {
				clear();
				context = state();
				if (!context) return;
				var batch = context[5], id = context[6], text = context[7];
				if (id) {
					// An intentionally cleared field must stay empty, even on a late reply.
					loaded.add(id);
					var chars = Array.from(text.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim());
					if (chars.length) scope.visitorBios[id] = chars.length > 144 ?
						chars.slice(0, 143).join('') + '…' : chars.join('');
				}
				if (!batch) return;
				var version = generation;
				layout = $timeout(function() {
					layout = null;
					if (!current(version)) return;
					var rows = root.querySelectorAll('article[data-visitor]');
					if (!window.IntersectionObserver) {
						// Legacy browser. Do not fetch the entire room off screen.
						Array.from(rows).slice(0, 24).forEach(function(row) { visible.add(Number(row.dataset.visitor)); });
						queue(version);
						return;
					}
					observer = new window.IntersectionObserver(function(changes) {
						if (!current(version)) return;
						changes.forEach(function(entry) {
							var id = Number(entry.target.dataset.visitor);
							if (entry.isIntersecting) visible.add(id);
							else visible.delete(id);
						});
						scope.$evalAsync(function() { queue(version); });
					}, {rootMargin:'90px 0px'});
					Array.from(rows).forEach(function(row) { observer.observe(row); });
				}, 0, false);
			}
			function visibility() {
				if (document.hidden) clear();
				if (!destroyed) scope.$evalAsync(restart);
			}
			document.addEventListener('visibilitychange', visibility);
			scope.$watchCollection(state, restart);
			scope.$on('lup-profile-setting-saved', restart);
			scope.$on('lup-clear-cache', clear);
			scope.$on('$destroy', function() {
				destroyed = true;
				document.removeEventListener('visibilitychange', visibility);
				clear();
			});
		}
	};
});
