"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/add-room', {
		templateUrl: 'js/pages/add-room/lup-add-room.html?v=' + window.LUP_BUILD,
		controller: 'AddRoomCtrl',
		params: { authCheck: true },
	});
}).controller('AddRoomCtrl', function($scope, $location, $translate, $timeout, $window,
		CategorySrvc, ConfigSrvc, PositionSrvc, RoomSrvc, WebsocketSrvc, ErrorSrvc) {
	$scope.data.title = 'TITLE_ADD_ROOM';
	// Editing uses a draft, never the active LUPRoom read by the location views.
	$scope.data = Object.create($scope.data);
	var navigation = $scope.data.navigationRevision;
	function active() { return !$scope.$$destroyed && navigation === $scope.data.navigationRevision; }
	function report(error) { if (active()) return $scope.catchUnknown(error); }
	$scope.data.categories = [];
	$scope.creatingRoom = false;
	$scope.data.room = { name: '', category: '', info: '', viewRadius: .28, cost: 0 };
	$scope.data.mapStatus = 'INFO_ROOM_AREA_LOADING';
	$scope.data.mapReady = false;
	let map, polygon, marker, viewCircle, position, mapLoader, originChosen = false;
	let pendingOrigin = null;

	function updateCost() {
		$scope.data.room.cost = ConfigSrvc.roomCreationCost($scope.data.room.viewRadius);
	}

	function setOrigin(latLng, movePolygon) {
		const oldPosition = position;
		position = {lat: latLng.lat(), lng: latLng.lng()};
		marker.setPosition(latLng);
		viewCircle.setCenter(latLng);
		if (movePolygon && oldPosition) {
			const latDelta = position.lat - oldPosition.lat;
			const lngDelta = position.lng - oldPosition.lng;
			polygon.getPath().forEach(function(point, index) {
				polygon.getPath().setAt(index, new google.maps.LatLng(point.lat() + latDelta, point.lng() + lngDelta));
			});
		}
	}

	function defaultPolygon(lat, lng, radiusMeters) {
		const points = [];
		const radiusKm = radiusMeters / 1000;
		const latDegrees = radiusKm / 111.32;
		const lngDegrees = radiusKm / (111.32 * Math.max(.01, Math.cos(lat * Math.PI / 180)));
		for (let i = 0; i < 6; i++) {
			const angle = (2 * Math.PI * i) / 6;
			points.push({lat: lat + (latDegrees * Math.cos(angle)), lng: lng + (lngDegrees * Math.sin(angle))});
		}
		return points;
	}

	function geoJSON() {
		if (!polygon) { return null; }
		const coordinates = polygon.getPath().getArray().map(function(point) {
			return [Number(point.lng().toFixed(7)), Number(point.lat().toFixed(7))];
		});
		if (coordinates.length < 3) { return null; }
		coordinates.push(coordinates[0]);
		return {type: 'Polygon', coordinates: [coordinates]};
	}

	function nearestSegment(path, point) {
		let winner = 0, distance = Infinity;
		const scale = Math.cos(point.lat() * Math.PI / 180);
		for (let i = 0; i < path.getLength(); i++) {
			const a = path.getAt(i), b = path.getAt((i + 1) % path.getLength());
			const ax = (a.lng() - point.lng()) * scale, ay = a.lat() - point.lat();
			const bx = (b.lng() - point.lng()) * scale, by = b.lat() - point.lat();
			const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
			const t = length ? Math.max(0, Math.min(1, -((ax * dx) + (ay * dy)) / length)) : 0;
			const candidate = (ax + t * dx) ** 2 + (ay + t * dy) ** 2;
			if (candidate < distance) { winner = i; distance = candidate; }
		}
		return winner;
	}

	function stopMapDoubleClick(event) {
		if (!event) { return; }
		if (typeof event.stop === 'function') { event.stop(); }
		const domEvent = event.domEvent;
		if (domEvent) {
			domEvent.preventDefault();
			if (typeof domEvent.stopImmediatePropagation === 'function') {
				domEvent.stopImmediatePropagation();
			}
			else {
				domEvent.stopPropagation();
			}
		}
	}

	function beginEditing() {
		if (originChosen) { return; }
		originChosen = true;
		pendingOrigin = null;
		polygon.setOptions({clickable: true});
	}

	function applyPendingOrigin() {
		if (!pendingOrigin) { return; }
		const point = pendingOrigin;
		beginEditing();
		setOrigin(point, true);
	}

	function addCorner(event) {
		stopMapDoubleClick(event);
		beginEditing();
		const path = polygon.getPath();
		path.insertAt(nearestSegment(path, event.latLng) + 1, event.latLng);
		return false;
	}

	function loadMapScript() {
		if ($window.google && $window.google.maps) { return Promise.resolve(); }
		if (mapLoader) { return mapLoader; }
		const key = $window.LUP_GOOGLE_MAPS_API_KEY;
		if (!key) { return Promise.reject(new Error('missing-key')); }
		mapLoader = new Promise(function(resolve, reject) {
			const existing = document.getElementById('lup-google-maps');
			if (existing && existing.dataset.loadFailed) { reject(new Error('map-unavailable')); return; }
			const script = existing || document.createElement('script');
			const scriptTimeout = $window.setTimeout(failed, 12000);
			function settled() {
				$window.clearTimeout(scriptTimeout);
				script.removeEventListener('load', loaded);
				script.removeEventListener('error', failed);
			}
			function failed() {
				settled();
				script.dataset.loadFailed = '1';
				reject(new Error('map-unavailable'));
			}
			function loaded() {
				if (!$window.google || !$window.google.maps) { failed(); return; }
				settled();
				resolve();
			}
			script.addEventListener('load', loaded);
			script.addEventListener('error', failed);
			if (existing) { return; }
			script.id = 'lup-google-maps';
			script.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key);
			script.async = true;
			script.defer = true;
			document.head.appendChild(script);
		});
		return mapLoader;
	}

	function initMap() {
		const element = document.getElementById('lup-add-room-map');
		if (!active() || !element || !position || map) { return; }
		const center = {lat: Number(position.lat), lng: Number(position.lng)};
		map = new google.maps.Map(element, {
			center: center, zoom: 17, mapTypeId: google.maps.MapTypeId.HYBRID,
			mapTypeControl: false, streetViewControl: false, disableDoubleClickZoom: true,
		});
		polygon = new google.maps.Polygon({
			paths: defaultPolygon(center.lat, center.lng, 150),
			strokeColor: '#7c63ff', strokeOpacity: 1, strokeWeight: 3,
			fillColor: '#7c63ff', fillOpacity: .30, editable: true, draggable: false,
			clickable: false, map: map,
		});
		marker = new google.maps.Marker({position: center, draggable: true, map: map, title: $translate.instant('LABEL_ROOM_ORIGIN')});
		viewCircle = new google.maps.Circle({
			center: center,
			radius: $scope.data.room.viewRadius * 1000,
			strokeColor: '#aa95ff', strokeOpacity: .95, strokeWeight: 3,
			fillColor: '#826cff', fillOpacity: .14,
			editable: true, draggable: false, clickable: false, zIndex: 0, map: map,
		});
		marker.addListener('dragend', function(event) {
			beginEditing();
			setOrigin(event.latLng, false);
			$scope.$applyAsync();
		});
		// Ein Doppelklick auf den Marker fügt keine Ecke hinzu.
		marker.addListener('dblclick', function(event) {
			stopMapDoubleClick(event);
			return false;
		});
		map.addListener('click', function(event) {
			if (originChosen || pendingOrigin) { return; }
			// Auch der erste Doppelklick kann zuvor ein click-Ereignis auslösen.
			pendingOrigin = event.latLng;
			$timeout(applyPendingOrigin, 300, false);
		});
		map.addListener('dblclick', addCorner);
		polygon.addListener('dblclick', addCorner);
		polygon.addListener('rightclick', function(event) {
			if (event.vertex === undefined) { return; }
			const path = polygon.getPath();
			if (path.getLength() > 3) { path.removeAt(event.vertex); }
		});
		viewCircle.addListener('radius_changed', function() {
			$scope.data.room.viewRadius = viewCircle.getRadius() / 1000;
			updateCost();
			$scope.$applyAsync();
		});
		$scope.data.mapStatus = 'INFO_ROOM_AREA_EDIT';
		$scope.data.mapReady = true;
		$scope.$applyAsync();
	}

	var initialized = false;
	$scope.init = function() {
		if (initialized || !active()) return;
		initialized = true;
		if (!window.GWF_USER.isVIP()) {
			// A route change closes the modal and rejects its dismissal promise.
			ErrorSrvc.showError($translate.instant('ERR_VIP_ONLY'), $translate.instant('TITLE_ADD_ROOM'))
				['catch'](angular.noop);
			return $location.path('/locations');
		}
		updateCost();
		CategorySrvc.withCategories().then(function(response) {
			if (!active()) return;
			var categories = response.data ? response.data.data : response;
			$scope.data.categories = Object.keys(categories).map(function(id) { return categories[id]; });
		})['catch'](report);
		PositionSrvc.probe().then(function() {
			if (!active()) return;
			position = PositionSrvc.CURRENT;
			if (!position) throw new Error('position-unavailable');
			return loadMapScript();
		}).then(function() {
			if (active()) return $timeout(initMap);
		})['catch'](function(error) {
			if (!active()) return;
			if (position || (error && error.message === 'missing-key')) {
				$scope.data.mapStatus = 'ERR_ROOM_MAP_UNAVAILABLE';
				return;
			}
			$scope.data.mapStatus = 'ERR_GPS_REQUIRED';
			return ErrorSrvc.showError($translate.instant('ERR_GPS_REQUIRED'), $translate.instant('TITLE_ADD_ROOM'));
		})['catch'](report);
	};

	$scope.create = function() {
		if ($scope.creatingRoom || !active() || !$scope.data.mapReady ||
			($scope.addRoomForm && $scope.addRoomForm.$invalid)) return;
		var room = $scope.data.room;
		if (!room.name || !room.category) {
			return ErrorSrvc.showError($translate.instant('ERR_ADD_ROOM_REQUIRED'), $translate.instant('TITLE_ADD_ROOM'));
		}
		if (!PositionSrvc.hasPosition(true)) {
			return ErrorSrvc.showError($translate.instant('ERR_GPS_REQUIRED'), $translate.instant('TITLE_ADD_ROOM'));
		}
		applyPendingOrigin();
		var currentPosition = position || PositionSrvc.CURRENT;
		var request = new GWS_Message().cmd(0x1165).sync()
			.writeString(room.name)
			.write32(Number(room.category))
			.writeString(room.info || '')
			.writeFloat(currentPosition.lat)
			.writeFloat(currentPosition.lng)
			/* Kept for older servers; polygon is the actual chat boundary now. */
			.writeFloat(150)
			.writeString(JSON.stringify(geoJSON()))
			.writeFloat(Number(room.viewRadius));
		// One intentional submit. Do not retry a possibly accepted creation.
		$scope.creatingRoom = true;
		return WebsocketSrvc.sendBinary(request).then(function(reply) {
			if (active()) return $location.path('/location/' + reply.read32());
		}, function(error) {
			if (active()) return ErrorSrvc.websocketError(error);
		})['finally'](function() { $scope.creatingRoom = false; });
	};

	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});
