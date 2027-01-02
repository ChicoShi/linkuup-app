"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/locations', {
		templateUrl: 'js/pages/locations/lup-locations.html?v='+window.LUP_BUILD,
		controller: 'LocationsCtrl',
		params: {
			authCheck: true,
		},
	});
}).controller('LocationsCtrl', function($scope, $location, $translate, $timeout, $mdDialog, $q,
		LoadingSrvc, WebsocketSrvc, PositionSrvc, RoomSrvc, AuthSrvc, HelpSrvc, UserSrvc, ErrorSrvc, DialogSrvc, CategorySrvc) {
	
	$scope.data.title = "Entdecken";
	var navigation = $scope.data.navigationRevision, disposed = false, session;
	function current() {
		return !disposed && !$scope.$$destroyed && navigation === $scope.data.navigationRevision &&
			(session === undefined || session === $scope.data.sessionRevision);
	}
	// Retain the selection, but restart a search interrupted by navigation.
	var resumeSearch = $scope.data.searching || $scope.data.searchError;
	$scope.data.pageFailed = $scope.data.loadingFirstPage = false;
	$scope.data.rooms = $scope.data.rooms || [];
	$scope.data.filteredRooms = $scope.data.filteredRooms || [];
	$scope.data.categoryIds = Array.isArray($scope.data.categoryIds) ? $scope.data.categoryIds : [];
	$scope.data.navigatorCategories = $scope.data.navigatorCategories || [];
	$scope.data.page = $scope.data.page || 1;
	$scope.data.per_page = $scope.data.per_page || 10;
	$scope.data.roomsTotal = $scope.data.roomsTotal || 0;
	$scope.data.currentRoomIndex = $scope.data.currentRoomIndex || 0;
	$scope.data.hasMoreLocations = $scope.data.hasMoreLocations !== false;
	$scope.data.loadingNextPage = false;
	$scope.data.pullDistance = 0;
	$scope.data.refreshing = false;
	var firstPageRequested = !!$scope.data.locationsInitialized;
	var categoriesRequested = false;
	var roomsPosition = $scope.data.roomsPosition || null;
	var pageOwner = null;
	$scope.locationAccess = PositionSrvc;
	$scope.requestLocation = function() {
		if (!current() || PositionSrvc.PROBING) return;
		return PositionSrvc.probe().then(function() {
			if (!current() || $scope.data.searchActive) return;
			if (!roomsPosition) {
				firstPageRequested = false;
				$scope.loadFirstPage();
			}
		}, function() { if (current()) $scope.failedPosition(); });
	};
	$scope.$on('lup-position-revoked', function() {
		if (!current()) return;
		roomsPosition = $scope.data.roomsPosition = null;
		firstPageRequested = false;
		if (pageOwner) {
			pageOwner.finish();
			pageOwner = null;
			$scope.data.loadingFirstPage = $scope.data.loadingNextPage = $scope.data.refreshing = false;
		}
	});
	var railElement = null;
	var railScrollFrame = null;
	var discoveryGlass = null;
	var resetAnimations = [];
	var restoringRail = false;
	var railSelectionRevision = 0;
	var swipeStart = null;
	var suppressRailClickUntil = 0;
	var settleFrame = null;
	var searchGeneration = 0;
	var searchRooms = $scope.data.locationSearchRooms || [];
	$scope.data.locationQuery = $scope.data.locationQuery || "";
	$scope.data.searchActive = !!$scope.data.locationQuery.trim();
	$scope.data.searching = false;
	$scope.data.searchError = false;
	var pullStart = null;
	var pullThreshold = 72;
	var stopRailGesture = function() {
		window.removeEventListener('pointermove', onRailPointerMove, true);
		window.removeEventListener('pointerup', onRailPointerUp, true);
		window.removeEventListener('pointercancel', onRailPointerCancel, true);
	};

	var cardScrollLeft = function(index) {
		var card = railElement.children[index];
		var left = card.offsetLeft - (railElement.clientWidth - card.offsetWidth) / 2;
		return Math.max(0, Math.min(railElement.scrollWidth - railElement.clientWidth, left));
	};

	var nearestCardIndex = function() {
		var best = 0, distance = Infinity;
		for (var i = 0; i < railElement.children.length; i++) {
			var delta = Math.abs(railElement.scrollLeft - cardScrollLeft(i));
			if (delta < distance) { best = i; distance = delta; }
		}
		return best;
	};

	var syncRailSelection = function() {
		railScrollFrame = null;
		var rooms = $scope.data.filteredRooms || [];
		if (restoringRail || !railElement || !railElement.clientWidth || !rooms.length) {
			return;
		}
		if (discoveryGlass) discoveryGlass.paint();
		var index = nearestCardIndex();
		index = Math.max(0, Math.min(rooms.length - 1, index));
		if ($scope.data.currentRoomIndex !== index) {
			var revision = railSelectionRevision;
			$scope.$evalAsync(function() {
				if (!current() || revision !== railSelectionRevision) return;
				$scope.data.currentRoomIndex = index;
				$scope.data.selectedRoomId = String(rooms[index].id());
			});
		}
		if (index === rooms.length - 1) {
			$scope.loadNextPage();
		}
	};

	var onRailScroll = function() {
		if (railScrollFrame === null) {
			railScrollFrame = window.requestAnimationFrame(syncRailSelection);
		}
	};

	var settleRail = function(index) {
		if (!railElement || !railElement.children.length) return;
		if (settleFrame !== null) window.cancelAnimationFrame(settleFrame);
		index = Math.max(0, Math.min(railElement.children.length - 1, index));
		var start = railElement.scrollLeft;
		var target = cardScrollLeft(index);
		var started = null;
		railElement.classList.add('location-rail-dragging');
		var duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 320;
		var tick = function(time) {
			if (started === null) started = time;
			var progress = duration ? Math.min(1, (time - started) / duration) : 1;
			railElement.scrollLeft = start + (target - start) * (1 - Math.pow(1 - progress, 3));
			if (progress < 1) settleFrame = window.requestAnimationFrame(tick);
			else {
				settleFrame = null;
				railElement.classList.remove('location-rail-dragging');
				syncRailSelection();
			}
		};
		settleFrame = window.requestAnimationFrame(tick);
	};

	var onRailKeyDown = function(event) {
		if (event.target !== railElement || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
		event.preventDefault();
		stepRail(event.key === 'ArrowRight' ? 1 : -1);
	};

	var stepRail = function(direction) {
		if (!railElement || !railElement.children.length) {
			return;
		}
		if (direction > 0 && $scope.data.currentRoomIndex === railElement.children.length - 1) {
			$scope.loadNextPage();
			return;
		}
		var index = Math.max(0, Math.min(
			railElement.children.length - 1,
			$scope.data.currentRoomIndex + direction,
		));
		settleRail(index);
	};

	var restoreRailSelection = function(attempt) {
		if (!current()) return;
		var revision = railSelectionRevision;
		bindRail();
		if (!railElement || railElement.closest('.ng-leave') || !railElement.children.length) {
			if ((attempt || 0) < 4) {
				window.requestAnimationFrame(function() { restoreRailSelection((attempt || 0) + 1); });
			} else {
				restoringRail = false;
			}
			return;
		}
		var index = $scope.data.filteredRooms.findIndex(function(room) {
			return String(room.id()) === String($scope.data.selectedRoomId);
		});
		index = index < 0 ? $scope.data.currentRoomIndex : index;
		index = Math.max(0, Math.min(railElement.children.length - 1, index));
		var card = railElement.children[index];
		// A returning route paints at scrollLeft=0 first. Do not let its initial
		// scroll event replace the saved room with card zero; wait until the card
		// has its real layout before restoring the offset.
		if (!railElement.clientWidth || !card || !card.offsetWidth) {
			if ((attempt || 0) < 12) {
				window.requestAnimationFrame(function() { restoreRailSelection((attempt || 0) + 1); });
			} else {
				restoringRail = false;
			}
			return;
		}
		restoringRail = true;
		$scope.data.currentRoomIndex = index;
		$scope.data.selectedRoomId = String($scope.data.filteredRooms[index].id());
		var left = card.offsetLeft - (railElement.clientWidth - card.offsetWidth) / 2;
		railElement.scrollLeft = Math.max(0, left);
		window.requestAnimationFrame(function() {
			if (!current() || revision !== railSelectionRevision) return;
			if (railElement === getActiveRail()) {
				railElement.scrollLeft = Math.max(0, left);
			}
			restoringRail = false;
		});
	};

	var onRailClick = function(event) {
		// Preserve keyboard/assistive activation (detail=0), block only the
		// synthetic click following a dragged pointer, before Angular handles it.
		if (event.detail !== 0 && Date.now() < suppressRailClickUntil) {
			event.preventDefault();
			event.stopImmediatePropagation();
			suppressRailClickUntil = 0;
		}
	};

	var onRailPointerDown = function(event) {
		if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) {
			return;
		}
		// Buttons and links support both taps and swipes. Only editing controls
		// keep exclusive pointer handling. A fresh touch always permits a new tap.
		suppressRailClickUntil = 0;
		if (event.target.closest('input, select, textarea, label, [contenteditable="true"]')) {
			swipeStart = null;
			pullStart = null;
			return;
		}
		stopRailGesture();
		if (settleFrame !== null) window.cancelAnimationFrame(settleFrame);
		settleFrame = null;
		swipeStart = {x: event.clientX, y: event.clientY, left: railElement.scrollLeft,
			index: nearestCardIndex(), axis: null};
		pullStart = {x: event.clientX, y: event.clientY};
		// The finger may be released outside the horizontally scrolling rail.
		// Observe that one gesture globally, then remove these listeners again.
		window.addEventListener('pointermove', onRailPointerMove, {capture: true, passive: false});
		window.addEventListener('pointerup', onRailPointerUp, {capture: true, passive: false});
		window.addEventListener('pointercancel', onRailPointerCancel, {capture: true, passive: false});
	};

	var onRailPointerMove = function(event) {
		if (!pullStart || !event.isPrimary || $scope.data.refreshing) {
			return;
		}
		var dx = event.clientX - pullStart.x;
		var dy = event.clientY - pullStart.y;
		if (!swipeStart.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 8) {
			swipeStart.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
		}
		if (swipeStart.axis === 'x') {
			event.preventDefault();
			railElement.classList.add('location-rail-dragging');
			railElement.scrollLeft = swipeStart.left - dx;
			return;
		}
		if (swipeStart.axis === 'y' && dy > 8) {
			event.preventDefault();
			$scope.$evalAsync(function() {
				$scope.data.pullDistance = Math.min(96, dy);
			});
		}
	};

	var onRailPointerUp = function(event) {
		if (!swipeStart || !event.isPrimary) {
			return;
		}
		var dx = event.clientX - swipeStart.x;
		var dy = event.clientY - swipeStart.y;
		var gesture = swipeStart;
		if (gesture.axis) suppressRailClickUntil = Date.now() + 700;
		swipeStart = null;
		var shouldRefresh = pullStart && dy >= pullThreshold && dy > Math.abs(dx);
		pullStart = null;
		$scope.data.pullDistance = 0;
		stopRailGesture();
		if (shouldRefresh) {
			railElement.classList.remove("location-rail-dragging");
			$scope.refreshRooms();
		} else if (gesture.axis === 'x') {
			var target = gesture.index + (Math.abs(dx) >= 24 ? (dx < 0 ? 1 : -1) : 0);
			settleRail(target);
		} else {
			settleRail(nearestCardIndex());
		}
	};

	var onRailPointerCancel = function() {
		if (swipeStart && swipeStart.axis === "x") settleRail(swipeStart.index);
		swipeStart = null;
		pullStart = null;
		$scope.data.pullDistance = 0;
		stopRailGesture();
	};

	var getActiveRail = function() {
		// Angular keeps the leaving view around for the transition. Selecting the
		// first matching rail would then restore the old DOM instead of the view
		// the visitor just returned to.
		var rails = Array.prototype.filter.call(document.querySelectorAll('.location-rail'), function(rail) {
			return !rail.closest('.ng-leave');
		});
		return rails.find(function(rail) { return rail.children.length; }) || rails[0] || null;
	};

	var bindRail = function() {
		var rail = getActiveRail();
		if (!rail || rail === railElement) {
			return;
		}
		if (railElement) {
			railElement.removeEventListener('keydown', onRailKeyDown);
			railElement.removeEventListener('scroll', onRailScroll);
			railElement.removeEventListener('pointerdown', onRailPointerDown, true);
			railElement.removeEventListener('click', onRailClick, true);
		}
		railElement = rail;
		railElement.addEventListener('keydown', onRailKeyDown);
		railElement.addEventListener('scroll', onRailScroll, {passive: true});
		railElement.addEventListener('pointerdown', onRailPointerDown, {capture: true, passive: true});
		railElement.addEventListener('click', onRailClick, true);
		if (discoveryGlass) discoveryGlass.destroy();
		if (window.LupDiscoveryGlass) discoveryGlass = new window.LupDiscoveryGlass(rail);
	};

	$scope.init = function(event) {
		console.log('LocationsCtrl.init()', event);
		if (!current() || !$scope.data.authenticated || $scope.data.authRedirectPending) {
			return;
		}
		session = $scope.data.sessionRevision;
		$scope.loadCategories();
		if (resumeSearch && $scope.data.searchActive) {
			resumeSearch = false;
			return $scope.searchLocations();
		}
		if ($scope.data.locationsInitialized) {
			restoringRail = true;
			$timeout(function() {
				if (!current()) return;
				bindRail();
				restoreRailSelection();
			}, 0);
			return;
		}
		if (!PositionSrvc.hasPosition(true)) {
			return;
		}
		$scope.loadFirstPage();
	};
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
	$scope.$on('lup-rooms-ready', function(event, rooms) {
	});
	$scope.$on('lup-rooms-resorted', function(event, roomId) {
	});
	$scope.$on('gwf-position-changed', function() {
		// Browsing must never jump because GPS produced another sample. A visitor
		// explicitly refreshes the nearby page when they want this position used.
	});
	$scope.$on('$destroy', function() {
		disposed = true;
		if (glassMove) glassMove.cancel();
		searchGeneration++;
		if (settleFrame !== null) window.cancelAnimationFrame(settleFrame);
		resetAnimations.forEach(function(animation) { animation.cancel(); });
		if (discoveryGlass) discoveryGlass.destroy();
		if (railScrollFrame !== null) {
			window.cancelAnimationFrame(railScrollFrame);
		}
		if (railElement) {
			railElement.removeEventListener('keydown', onRailKeyDown);
			railElement.removeEventListener('scroll', onRailScroll);
			railElement.removeEventListener('pointerdown', onRailPointerDown, true);
			railElement.removeEventListener('click', onRailClick, true);
		}
		stopRailGesture();
	});

	////////////////
	// Load Rooms //
	////////////////

	$scope.loadCategories = function() {
		if (categoriesRequested) {
			return;
		}
		categoriesRequested = true;
		CategorySrvc.withCategories().then(function() {
			if (!current()) return;
			$scope.data.navigatorCategories = CategorySrvc.locationGroups().filter(function(category) {
				return category.ids.length > 0;
			});
		}, function(error) {
			console.warn('LinkUUp: loading location categories failed.', error);
			categoriesRequested = false;
		});
	};

	var sameIds = function(left, right) {
		return left.length === right.length && left.every(function(id, index) { return id === right[index]; });
	};

	var categoryKey = function() {
		return $scope.data.categoryIds.join(',');
	};

	var applyCategoryFilter = function(resetRail) {
		var ids = $scope.data.categoryIds;
		var source = $scope.data.searchActive ? searchRooms : $scope.data.rooms;
		$scope.data.filteredRooms = !ids.length ? source.slice() : source.filter(function(room) {
			return ids.indexOf(String(room.category())) !== -1;
		});
		if (resetRail) {
			if (settleFrame !== null) window.cancelAnimationFrame(settleFrame);
			settleFrame = null;
			if (railElement) railElement.classList.remove("location-rail-dragging");
            // A filter/reset supersedes queued scroll selection and route restoration.
            railSelectionRevision++;
            restoringRail = true;
            if (railScrollFrame !== null) {
                window.cancelAnimationFrame(railScrollFrame);
                railScrollFrame = null;
            }
			$scope.data.currentRoomIndex = 0;
			$scope.data.selectedRoomId = $scope.data.filteredRooms.length ? String($scope.data.filteredRooms[0].id()) : null;
		}
		var revision = railSelectionRevision;
		$timeout(function() {
			if (!current() || revision !== railSelectionRevision) return;
			bindRail();
			if (resetRail && railElement) {
				railElement.scrollLeft = 0;
			}
			if (resetRail) restoringRail = false;
		}, 0);
	};

	$scope.searchLocations = function() {
		if (!current()) return;
		var query = String($scope.data.locationQuery || '').trim();
		var generation = ++searchGeneration;
		$scope.data.searchActive = !!query;
		$scope.data.searchError = false;
		$scope.data.searching = !!query;
		searchRooms = [];
		$scope.data.locationSearchRooms = searchRooms;
		applyCategoryFilter(true);
		if (!query) {
			if (!firstPageRequested && PositionSrvc.hasPosition(true)) $scope.loadFirstPage();
			return;
		}
		function active() { return current() && generation === searchGeneration; }
		RoomSrvc.searchRooms(query, active).then(function(rooms) {
			if (!active()) return;
			searchRooms = Array.isArray(rooms) ? rooms : [];
			$scope.data.locationSearchRooms = searchRooms;
			applyCategoryFilter(true);
		}, function() {
			if (active()) $scope.data.searchError = true;
		})['finally'](function() {
			if (active()) $scope.data.searching = false;
		});
	};
	$scope.clearLocationSearch = function() {
		$scope.data.locationQuery = '';
		$scope.searchLocations();
	};

	$scope.isCategoryActive = function(ids) {
		return sameIds($scope.data.categoryIds, ids.map(String));
	};

	// A transient highlight only. Filtering and aria-pressed never wait for it.
	var glassMove;
	function glideCategory(event) {
		if (glassMove) glassMove.cancel();
		var target = event && event.currentTarget;
		if (!target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		var rail = target.parentElement;
		var glass = rail.querySelector('.category-glass');
		if (!glass || !glass.animate) return;
		var from = rail.querySelector('button.active') || target;
		if (from === target && target.classList.contains('active')) return;
		var dx = from.offsetLeft - target.offsetLeft;
		var dy = from.offsetTop - target.offsetTop;
		glass.style.left = target.offsetLeft + 'px';
		glass.style.top = target.offsetTop + 'px';
		glass.style.width = target.offsetWidth + 'px';
		glass.style.height = target.offsetHeight + 'px';
		glassMove = glass.animate([
			{transform:'translate('+dx+'px,'+dy+'px) scale(.83)', opacity:.6},
			{transform:'translate(0,0) scale(1)', opacity:1, offset:.74},
			{transform:'translate(0,0) scale(.97)', opacity:0}
		], {duration:220, easing:'cubic-bezier(.25,.68,.26,1)'});
	}

	$scope.selectCategory = function(ids, event) {
		glideCategory(event);
		ids = ids.map(String);
		$scope.data.categoryIds = $scope.isCategoryActive(ids) ? [] : ids;
		applyCategoryFilter(true);
		// A category may have no hit on Page 1. Keep the same small paged
		// request until a complete visible page is filled or this nearby list ends.
		if ($scope.data.categoryIds.length && $scope.data.filteredRooms.length < $scope.data.per_page) {
			$scope.loadNextPage($scope.data.per_page);
		}
	};

	$scope.resetCategories = function(event) {
		if (glassMove) glassMove.cancel();
		$scope.data.categoryIds = [];
		applyCategoryFilter(true);
        resetAnimations.forEach(function(animation) { animation.cancel(); });
        resetAnimations = [];
        if (!event || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var button = event.currentTarget;
        var animate = function(element, frames, duration, delay, easing) {
            if (element && element.animate) resetAnimations.push(element.animate(frames, {
                duration:duration, delay:delay || 0, easing:easing || 'ease-in-out'
            }));
        };
        // A compact inward spin and a crisp, soft-edged pop.
        animate(button.querySelector('.nav-reset-pins'), [
            {transform:'rotate(0deg) scale(1)',opacity:1,easing:'cubic-bezier(.55,0,.8,.5)'},
            {transform:'rotate(180deg) scale(.04)',opacity:0,offset:.4,easing:'linear'},
            {transform:'rotate(205deg) scale(.04)',opacity:0,offset:.46,easing:'cubic-bezier(.16,1,.3,1)'},
            {transform:'rotate(365deg) scale(1.13)',opacity:1,offset:.8,easing:'ease-out'},
            {transform:'rotate(360deg) scale(1)',opacity:1}
        ], 480, 0, 'linear');
        animate(button.querySelector('.nav-reset-burst'), [
            {transform:'scale(.25)',opacity:0},
            {transform:'scale(.8)',opacity:.85,offset:.3},
            {transform:'scale(1.2)',opacity:0}
        ], 300, 200);
        button.closest('.nav-categories').querySelectorAll('.nav-category-glint').forEach(function(light, index) {
            animate(light, [{opacity:0},{opacity:1,offset:.3},{opacity:0}], 360, 260 + index * 75);
        });
	};

	$scope.openRoom = function(room) {
		var index = $scope.data.filteredRooms.indexOf(room);
		if (index >= 0) {
			$scope.data.currentRoomIndex = index;
		}
		$scope.data.selectedRoomId = String(room.id());
		return $scope.gotoRoom(room);
	};

	var loadPage = function(page, replace, minimumMatches) {
		if (!current() || $scope.data.searchActive || LoadingSrvc.hasTask('ws_rooms_page') || (!replace && !$scope.data.hasMoreLocations)) {
			return;
		}
		if (!PositionSrvc.hasPosition(true) || (!replace && !roomsPosition)) {
			if (replace) firstPageRequested = false;
			return;
		}
		$scope.data.pageFailed = false;
		if (replace) {
			$scope.data.loadingFirstPage = true;
			// The server pages a distance-sorted result. Movement should update
			// the action on screen, not silently change the ordering between pages.
			roomsPosition = { lat: PositionSrvc.CURRENT.lat, lng: PositionSrvc.CURRENT.lng };
		} else {
			$scope.data.loadingNextPage = true;
		}
		var release = LoadingSrvc.addTask('ws_rooms_page');
		var requestedCategory = categoryKey();
		var loadFurtherForFilter = false;
		var owner = pageOwner = {
			finish: release || function() { LoadingSrvc.removeTask('ws_rooms_page'); }
		};
		function activePage() { return pageOwner === owner && current(); }
		RoomSrvc.loadRoomsPage(roomsPosition, page, $scope.data.per_page, activePage).then(function(rooms) {
			if (!activePage()) return;
			rooms = Array.isArray(rooms) ? rooms : [];
			var previousCount = replace ? 0 : $scope.data.rooms.length;
			var uniqueRooms = new Map();
			(replace ? rooms : $scope.data.rooms.concat(rooms)).forEach(function(room) {
				uniqueRooms.set(String(room.id()), room);
			});
			$scope.data.rooms = Array.from(uniqueRooms.values());
			if (replace) $scope.data.currentRoomIndex = 0;
			$scope.data.page = page;
			$scope.data.roomsTotal = RoomSrvc.NUM_ROOMS;
			$scope.data.hasMoreLocations = $scope.data.rooms.length > previousCount && $scope.data.rooms.length < $scope.data.roomsTotal;
			$scope.data.roomsPosition = roomsPosition;
			$scope.data.locationsInitialized = true;
			if (!$scope.data.searchActive) applyCategoryFilter(replace);
			minimumMatches = minimumMatches || (replace ? $scope.data.per_page : $scope.data.filteredRooms.length + 1);
			loadFurtherForFilter = requestedCategory !== '' && requestedCategory === categoryKey() &&
				$scope.data.filteredRooms.length < minimumMatches && $scope.data.hasMoreLocations;
		}, function(error) {
			if (!activePage()) return;
			$scope.data.pageFailed = true;
			if (replace) {
				firstPageRequested = false;
			}
			console.warn('LinkUUp: loading location page failed.', error);
		})['finally'](function() {
			if (pageOwner !== owner) return;
			pageOwner = null;
			owner.finish();
			if (!current()) return;
			$scope.data.loadingFirstPage = false;
			$scope.data.loadingNextPage = false;
			if (loadFurtherForFilter) {
				$scope.loadNextPage(minimumMatches);
			} else {
				$scope.data.refreshing = false;
			}
		});
	};

	$scope.loadFirstPage = function() {
		if (!current() || firstPageRequested || $scope.data.searchActive) {
			return;
		}
		firstPageRequested = true;
		loadPage(1, true);
	};

	$scope.retryLocations = function() {
		if (!current() || !$scope.data.pageFailed) return;
		$scope.data.pageFailed = false;
		if (firstPageRequested) $scope.loadNextPage();
		else $scope.loadFirstPage();
	};

	$scope.refreshRooms = function() {
		if ($scope.data.refreshing) {
			return;
		}
		$scope.data.refreshing = true;
		WebsocketSrvc.expectPageUnload();
		window.location.reload();
	};

	$scope.loadNextPage = function(minimumMatches) {
		if (!current() || !firstPageRequested || $scope.data.pageFailed) {
			return;
		}
		minimumMatches = minimumMatches || $scope.data.filteredRooms.length + 1;
		loadPage($scope.data.page + 1, false, minimumMatches);
	};

	///////////
	// Votes //
	///////////

	$scope.openRoomVote = function(room, event) {
		function VoteDialogController($scope, $mdDialog) {
			$scope.room = room;
			$scope.data = {rating: Math.max(1, Math.round(Number(room.rating()) || 0))};
			$scope.cancel = function() { $mdDialog.cancel(); };
			$scope.save = function() {
				if ($scope.working || $scope.$$destroyed || !current()) return;
				$scope.working = true;
				WebsocketSrvc.sendBinary(new GWS_Message().cmd(0x1120).sync().write32(room.id()).write8($scope.data.rating)).
					then(function(message) {
						if ($scope.$$destroyed || !current()) return;
						RoomSrvc.parseRoomsMessage(message);
						$mdDialog.hide();
					}, function(error) {
						if ($scope.$$destroyed || !current()) return;
						$scope.working = false;
						ErrorSrvc.websocketJSONError(error);
					});
			};
		}

		return $mdDialog.show({
			controller: VoteDialogController,
			templateUrl: 'js/dialogs/lup-room-quick-vote-dialog.html?v=' + window.LUP_BUILD,
			parent: angular.element(document.body),
			targetEvent: event,
			clickOutsideToClose: true,
		});
	};

	////////////////
	// Categories //
	////////////////

	$scope.categoryVisual = function(room) {
		var visuals = {
			'1': {icon: 'public', class: 'lup-discovery--country'},
			'2': {icon: 'location_city', class: 'lup-discovery--city'},
			'3': {icon: 'local_bar', class: 'lup-discovery--bar'},
			'4': {icon: 'sports_bar', class: 'lup-discovery--pub'},
			'5': {icon: 'local_cafe', class: 'lup-discovery--cafe'},
			'6': {icon: 'business', class: 'lup-discovery--business'},
			'7': {icon: 'shopping_cart', class: 'lup-discovery--shop'},
			'8': {icon: 'account_balance', class: 'lup-discovery--religion'},
			'9': {icon: 'content_cut', class: 'lup-discovery--salon'},
			'10': {icon: 'map', class: 'lup-discovery--town'},
			'11': {icon: 'nightlife', class: 'lup-discovery--club'},
			'12': {icon: 'theater_comedy', class: 'lup-discovery--culture'},
			'13': {icon: 'sports_soccer', class: 'lup-discovery--sport'},
			'14': {icon: 'restaurant', class: 'lup-discovery--food'},
			'15': {icon: 'park', class: 'lup-discovery--outdoors'},
			'16': {icon: 'school', class: 'lup-discovery--education'},
			'17': {icon: 'account_balance', class: 'lup-discovery--university'},
			'18': {icon: 'local_hospital', class: 'lup-discovery--health'},
			'19': {icon: 'hotel', class: 'lup-discovery--hotel'},
		};
		return visuals[String(room.category())] || {icon: 'place', class: 'lup-discovery--default'};
	};

	//////////
	// Maps //
	//////////
	/**
	 * @see https://developers.google.com/maps/documentation/urls/guide
	 */
	$scope.mapsHref = function(room) {
//		console.log("LocationsCtrl.mapsHref()", room);
		var destination = $scope.mapsDestination(room);
		if (!destination) return undefined;
		return "https://www.google.com/maps/dir/?api=1&dir_action=navigate&travelmode=walking&destination=" + encodeURIComponent(destination);
	};
	
	$scope.mapsDestination = function(room) {
//		console.log("LocationsCtrl.mapsDestination()", room);
		if (!room) return null;
		var rawLat = room.lat(), rawLng = room.lng();
		var lat = Number(rawLat), lng = Number(rawLng);
		var supplied = function(value) { return value !== null && value !== undefined && String(value).trim() !== ''; };
		// 0,0 is an unset-coordinate sentinel in current LinkUUp imports/test venues.
		if (supplied(rawLat) && supplied(rawLng) && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
			return lat + "," + lng;
		}
		var street = String(room.street() || '').trim(), zip = String(room.zip() || '').trim(), city = String(room.city() || '').trim();
		return street && (zip || city) ? [street, zip, city].filter(Boolean).join(', ') : null;
	};

	////////
	// QR //
	////////
	$scope.showRoomQRCode = function(room, event) {
		if (event) {
			event.preventDefault();
			event.stopPropagation();
		}
		var roomId = room.id();
		var url = LUP_CONFIG.server + 'linkuup.qrforroom.room_id.' + roomId + '.html?_lang=en';
		var target = window.location.href.split('#')[0] + '#!/location/' + roomId + '/chat';
		return DialogSrvc.confirm('js/pages/location/html/lup-room-qr-dialog.html', {url: url, target: target, room: room});
	};


});
