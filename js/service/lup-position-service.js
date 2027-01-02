'use strict';
angular.module('LUP').
service('PositionSrvc', function($q, $rootScope, LoadingSrvc, RequestSrvc) {

	var PositionSrvc = this;
	
	PositionSrvc.MAX_TRY = 0;
	PositionSrvc.MAX_TRIES = 5;
	PositionSrvc.MAX_TRY_TIMEOUT = 15 * 1000;
	PositionSrvc.PERMISSION_DENIED = 1;
	PositionSrvc.POSITION_UNAVAILABLE = 2;
	PositionSrvc.TIMEOUT = 3;

	PositionSrvc.PROBED = false;
	PositionSrvc.PROBING = null;
	PositionSrvc.HIGH_PRECISION = true;

	PositionSrvc.OPTIONS = {
			enableHighAccuracy: PositionSrvc.HIGH_PRECISION,
			// A recent position gives the discovery rail an immediate distance after
			// refresh. The watch below still replaces it with a fresh GPS fix.
			maximumAge: 300000,
			timeout: 24000
	};

	PositionSrvc.UNKNOWN = 1;
	PositionSrvc.KNOWN = 2;
	PositionSrvc.PATCHED = 3;
	
	PositionSrvc.WATCH = null;
	PositionSrvc.INTERVAL = null;
	PositionSrvc.REFRESHING = false;
	PositionSrvc.LAST_REFRESH = 0;
	PositionSrvc.REFRESH_INTERVAL = 5000;
	// A small activity signal accompanies the next GPS update. Deliberately
	// retain timestamps only: neither the pressed key nor focused input is kept.
	// Several rapid key presses are one input burst; the value is a rolling
	// one-minute burst count, independent of GPS update cadence.
	PositionSrvc.KEYPRESS_WINDOW_MS = 60 * 1000;
	PositionSrvc.KEYPRESS_BURST_MS = 1500;
	PositionSrvc.KEYPRESS_TIMES = [];
	PositionSrvc.MAX_KEYPRESSES = 65535;
	window.addEventListener('keydown', function() {
		var now = Date.now();
		var previous = PositionSrvc.KEYPRESS_TIMES[PositionSrvc.KEYPRESS_TIMES.length - 1];
		if (previous === undefined || now - previous > PositionSrvc.KEYPRESS_BURST_MS) {
			PositionSrvc.KEYPRESS_TIMES.push(now);
		}
		PositionSrvc.pruneKeypresses(now);
	}, {passive: true});

	PositionSrvc.pruneKeypresses = function(now) {
		var cutoff = now - PositionSrvc.KEYPRESS_WINDOW_MS;
		while (PositionSrvc.KEYPRESS_TIMES.length && PositionSrvc.KEYPRESS_TIMES[0] < cutoff) {
			PositionSrvc.KEYPRESS_TIMES.shift();
		}
	};

	PositionSrvc.keypressCount = function() {
		PositionSrvc.pruneKeypresses(Date.now());
		return Math.min(PositionSrvc.MAX_KEYPRESSES, PositionSrvc.KEYPRESS_TIMES.length);
	};
	
	window.GWF_POSITION = PositionSrvc.CURRENT = {
			latlng: null,   // google maps
			position: { coords: { latitude: null, longitude: null} }, // browser
			patch: { lat: null, lng: null },
			real: { timestamp: 0, lat: null, lng: null },
			state: {
				val: PositionSrvc.UNKNOWN,
				text: 'unknown',
			},
			lat: null,
			lng: null
	};
	
	// One browser watch per account. A late read, retry or watch callback from
	// an earlier session must not publish coordinates into the next one.
	var generation = 0, refreshTimer, expiryTimer, retryTimer, probeOwner;
	PositionSrvc.age = function() {
		var timestamp = PositionSrvc.CURRENT.real.timestamp;
		return timestamp > 0 ? Date.now() - timestamp : Infinity;
	};

	function usableFix() {
		var age = PositionSrvc.age();
		return age >= 0 && age < PositionSrvc.OPTIONS.maximumAge;
	}

	function clearFix() {
		clearTimeout(refreshTimer);
		clearTimeout(expiryTimer);
		var c = PositionSrvc.CURRENT;
		c.real = {timestamp:0, lat:null, lng:null};
		if (!PositionSrvc.patching()) {
			c.lat = c.lng = null;
			c.position = {coords:{latitude:null, longitude:null}};
			PositionSrvc.setState(PositionSrvc.UNKNOWN);
			PositionSrvc.LAST = null;
		}
	}

	function forgetPosition() {
		++generation;
		PositionSrvc.stop();
		clearTimeout(retryTimer);
		clearFix();
		PositionSrvc.REFRESHING = false;
		PositionSrvc.LAST_REFRESH = 0;
		PositionSrvc.PROBED = PositionSrvc.patching();
		PositionSrvc.POSITIONS_RECORDED = 0;
		if (probeOwner) {
			LoadingSrvc.stopTask('positioning');
			probeOwner.reject({code:PositionSrvc.PERMISSION_DENIED});
			PositionSrvc.PROBING = probeOwner = null;
		}
		if (PositionSrvc.patching()) PositionSrvc.startInterval();
	}

	$rootScope.$on('lup-clear-cache', function() {
		forgetPosition();
		PositionSrvc.KEYPRESS_TIMES = [];
	});

	function onBrowserError(error, owner) {
		if (error && error.code === PositionSrvc.PERMISSION_DENIED) {
			$rootScope.$evalAsync(function() {
				if (owner !== generation) return;
				forgetPosition();
				PositionSrvc.unavailable = true;
				PositionSrvc.permissionDenied = true;
				$rootScope.$broadcast('lup-position-revoked');
			});
		}
	}

	PositionSrvc.togglePrecision = function() {
		console.log('PositionSrvc.togglePrecision()');
		PositionSrvc.OPTIONS.enableHighAccuracy = !PositionSrvc.OPTIONS.enableHighAccuracy;
	};
	
	////////////
	// Getter //
	////////////
	PositionSrvc.unknown = function() { return PositionSrvc.CURRENT.state.val === PositionSrvc.UNKNOWN; };
	
	///////////
	// Probe //
	///////////
	PositionSrvc.probe = function() {
		console.log('PositionSrvc.probe()', PositionSrvc.PROBED);
		var defer = $q.defer();
		if (PositionSrvc.PROBED && PositionSrvc.hasPosition(true)) {
			defer.resolve(PositionSrvc.CURRENT);
		}
		else if (PositionSrvc.PROBING) {
			// Several controllers can ask for GPS while the app connects. Reuse
			// the same browser request; never create a stack of permission prompts.
			return PositionSrvc.PROBING;
		}
		else if (!navigator.geolocation) {
			PositionSrvc.unavailable = true;
			defer.reject('Browser has no geolocation');
		}
		else {
			probeOwner = defer;
			PositionSrvc.PROBING = defer.promise;
			var clearProbe = function() {
				if (probeOwner === defer) PositionSrvc.PROBING = probeOwner = null;
			};
		// Keep the original probe promise for callers. This bookkeeping branch
		// must resolve on both outcomes, otherwise a rejected GPS probe creates
		// an unrelated unhandled Angular rejection.
			defer.promise.then(clearProbe, clearProbe);
			PositionSrvc.MAX_TRY = 0;
			PositionSrvc.sendProbe(defer);
		}
		return defer.promise;
	};

	// Refresh after navigation or interaction without another permission prompt.
	// It is throttled so quick taps and swipes cannot queue GPS requests.
	PositionSrvc.refresh = function(force) {
		if (!navigator.geolocation || !PositionSrvc.PROBED || PositionSrvc.PROBING) {
			return PositionSrvc.probe();
		}
		var now = Date.now();
		if (PositionSrvc.REFRESHING || (!force && now - PositionSrvc.LAST_REFRESH < PositionSrvc.REFRESH_INTERVAL)) {
			return;
		}
		var owner = generation;
		PositionSrvc.REFRESHING = true;
		PositionSrvc.LAST_REFRESH = now;
		navigator.geolocation.getCurrentPosition(function(position) {
			$rootScope.$evalAsync(function() {
				if (owner !== generation) return;
				PositionSrvc.REFRESHING = false;
				PositionSrvc.setReal(position.coords.latitude, position.coords.longitude, position.timestamp);
			});
		}, function(error) {
			if (owner !== generation) return;
			PositionSrvc.REFRESHING = false;
			onBrowserError(error, owner);
		}, {
			enableHighAccuracy: true,
			maximumAge: 0,
			timeout: 6000
		});
	};
	
	PositionSrvc.sendProbe = function(defer) {
		console.log('PositionSrvc.sendProbe()');
		// Browser geolocation is allowed to take longer than the generic loading
		// watchdog. Its own success/failure callbacks always release this task.
		LoadingSrvc.addTask('positioning', 0);
		navigator.geolocation.getCurrentPosition(
				PositionSrvc.probeSuccess.bind(PositionSrvc, defer), 
				PositionSrvc.probeFailure.bind(PositionSrvc, defer),
				PositionSrvc.OPTIONS);
	};
	
	PositionSrvc.probeSuccess = function(defer, position) {
		if (probeOwner !== defer) return;
		$rootScope.$evalAsync(function() {
			if (probeOwner !== defer) return;
			var p = position.coords;
			if (!PositionSrvc.setReal(p.latitude, p.longitude, position.timestamp) && !PositionSrvc.hasPosition(true)) {
				return PositionSrvc.probeFailure(defer, {code:PositionSrvc.POSITION_UNAVAILABLE});
			}
			LoadingSrvc.stopTask('positioning');
			PositionSrvc.PROBED = true;
			PositionSrvc.start();
			defer.resolve(PositionSrvc.CURRENT);
		});
	};

	PositionSrvc.probeFailure = function(defer, error) {
		if (probeOwner !== defer) return;
		if (error && error.code === PositionSrvc.PERMISSION_DENIED) {
			// forgetPosition releases the task and rejects the owning probe.
			return onBrowserError(error, generation);
		}
		LoadingSrvc.stopTask('positioning');
		PositionSrvc.MAX_TRY++;
		if (PositionSrvc.MAX_TRY >= PositionSrvc.MAX_TRIES) {
			PositionSrvc.unavailable = true;
			defer.reject(error);
		}
		else {
			PositionSrvc.togglePrecision();
			// On desktop and on phones waking from standby, high precision can time
			// out despite a usable network position being available. Try that normal
			// fallback immediately once instead of leaving distances blank for 15s.
			var retryDelay = PositionSrvc.MAX_TRY === 1 ? 0 : PositionSrvc.MAX_TRY_TIMEOUT;
			retryTimer = setTimeout(function() { if (probeOwner === defer) PositionSrvc.sendProbe(defer); }, retryDelay);
		}
	};
	
	///////////
	// Watch //
	///////////
	PositionSrvc.start = function() {
		console.log('PositionSrvc.start()');
		if (PositionSrvc.WATCH === null) {
			var owner = generation;
			PositionSrvc.WATCH = navigator.geolocation.watchPosition(
				function(fix) { PositionSrvc.watchSuccess(fix, owner); },
				function(error) { if (owner === generation) PositionSrvc.watchFailure(error); }, PositionSrvc.OPTIONS);
		}
		PositionSrvc.startInterval();
	};

	PositionSrvc.startInterval = function() {
		var seconds = Number(window.LUP_CONFIG.positionInterval);
		if (seconds > 0 && PositionSrvc.INTERVAL === null) {
			PositionSrvc.INTERVAL = setInterval(PositionSrvc.intervalCalled, seconds * 1000);
		}
	};

	// A stationary device does not necessarily trigger watchPosition again.
	// Keep the server-side presence fresh at the explicitly configured cadence,
	// but only after the user has already granted a real GPS position.
	PositionSrvc.intervalCalled = function() {
		if (PositionSrvc.PROBED && PositionSrvc.hasPosition(true)) {
			console.log('PositionSrvc.intervalCalled()');
			$rootScope.$broadcast('gwf-position-changed', PositionSrvc.CURRENT);
		}
	};
	
	PositionSrvc.stop = function() {
		console.log('PositionSrvc.stop()');
		if (PositionSrvc.WATCH !== null) {
			navigator.geolocation.clearWatch(PositionSrvc.WATCH);
			PositionSrvc.WATCH = null;
		}
		if (PositionSrvc.INTERVAL !== null) {
			clearInterval(PositionSrvc.INTERVAL);
			PositionSrvc.INTERVAL = null;
		}
	};
	
	PositionSrvc.watchFailure = function(error) {
		onBrowserError(error, generation);
	};

	PositionSrvc.watchSuccess = function(position, owner) {
		$rootScope.$evalAsync(function() {
			if (owner !== generation) return;
			var p = position.coords;
			PositionSrvc.setReal(p.latitude, p.longitude, position.timestamp);
		});
	};

	//////////////
	// Patching //
	//////////////
	PositionSrvc.patching = function() {
		return PositionSrvc.CURRENT.state.val === PositionSrvc.PATCHED;
	};
	
	PositionSrvc.startPatching = function(lat, lng) {
		console.log('PositionSrvc.startPatching()', lat, lng);
		var c = PositionSrvc.CURRENT;
		c.patch.lat = lat;
		c.patch.lng = lng;
		PositionSrvc.setCurrent(lat, lng, PositionSrvc.PATCHED);
		PositionSrvc.PROBED = true;
		PositionSrvc.startInterval();
	};

	PositionSrvc.stopPatching = function() {
		console.log('PositionSrvc.stopPatching()');
		var c = PositionSrvc.CURRENT;
		c.patch.lat = null;
		c.patch.lng = null;
		PositionSrvc.setState(c.real.lat === null ? PositionSrvc.UNKNOWN : PositionSrvc.KNOWN);
		if (c.real.lat !== null) {
			PositionSrvc.setCurrent(c.real.lat, c.real.lng, PositionSrvc.KNOWN);
		}
		else {
			PositionSrvc.probe();
		}
	};
	
	/////////
	// Set //
	/////////
	PositionSrvc.setReal = function(lat, lng, timestamp) {
		var c = PositionSrvc.CURRENT, now = Date.now();
		if (timestamp === undefined) timestamp = now;
		var remaining = PositionSrvc.OPTIONS.maximumAge - (now - timestamp);
		if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180 ||
			!Number.isFinite(timestamp) || timestamp > now + 1000 || timestamp < c.real.timestamp || remaining <= 0) return false;
		// A provider can return the very same cached fix even on a fresh read.
		// Keep the original expiry timer and avoid rearming an immediate read.
		if (timestamp === c.real.timestamp && lat === c.real.lat && lng === c.real.lng) return true;
		c.real.timestamp = Math.min(now, timestamp);
		c.real.lat = lat;
		c.real.lng = lng;
		PositionSrvc.unavailable = PositionSrvc.permissionDenied = false;
		// Watch callbacks may stop on a stationary device. Allow a fresh read
		// shortly before expiry, without extending the life of a cached sample.
		clearTimeout(refreshTimer);
		clearTimeout(expiryTimer);
		var owner = generation;
		refreshTimer = setTimeout(function() {
			if (owner === generation && PositionSrvc.PROBED && !document.hidden &&
				!PositionSrvc.patching() && !PositionSrvc.PROBING) PositionSrvc.refresh(true);
		}, Math.max(0, remaining - 30000, PositionSrvc.LAST_REFRESH + PositionSrvc.REFRESH_INTERVAL - now));
		expiryTimer = setTimeout(function() {
			$rootScope.$evalAsync(function() {
				if (generation !== owner || usableFix()) return;
				clearFix();
				if (!PositionSrvc.patching()) PositionSrvc.unavailable = true;
			});
		}, remaining);
		PositionSrvc.setCurrent(lat, lng, PositionSrvc.patching() ? PositionSrvc.PATCHED : PositionSrvc.KNOWN);
		return true;
	};

	PositionSrvc.setCurrent = function(lat, lng, state) {
		var c = PositionSrvc.CURRENT;
		PositionSrvc.setState(state);
		switch (c.state.val) {
		case PositionSrvc.PATCHED:
			PositionSrvc.setCoordinates(c.patch.lat, c.patch.lng);
			break;
		case PositionSrvc.KNOWN:
			PositionSrvc.setCoordinates(lat, lng);
			break;
		case PositionSrvc.UNKNOWN:
			break;
		default:
			console.error('Invalid state: '+state);
		}
	};
	
	// No coordinate has been sent yet. The first valid position must always
	// refresh rooms, including an explicitly configured debug patch.
	PositionSrvc.LAST = null;
	PositionSrvc.POSITIONS_RECORDED = 0;
	PositionSrvc.EVENT_TOLERANCE_KM = 0.025;
	PositionSrvc.setCoordinates = function(lat, lng) {
		var c = PositionSrvc.CURRENT;
		c.lat = lat;
		c.lng = lng;
//		c.latlng = new google.maps.LatLng({lat:lat, lng:lng});
		c.position = {coords:{latitude: lat, longitude:lng}};
		if (PositionSrvc.hasPositionChangedSignificantly(c)) {
			$rootScope.$broadcast('gwf-position-changed', PositionSrvc.CURRENT);
		}
	};

	PositionSrvc.hasPositionChangedSignificantly = function(current) {
		
		// Seed the server with five positions. GPS may deliver the same position
		// repeatedly after a fresh watch starts, but the server needs enough
		// samples for its movement history before the normal movement threshold
		// becomes useful.
		var last = PositionSrvc.LAST;
		if (last === null || PositionSrvc.POSITIONS_RECORDED < 5) {
			PositionSrvc.LAST = { lat: current.lat, lng: current.lng };
			PositionSrvc.POSITIONS_RECORDED++;
			console.log('PositionSrvc.hasPositionChangedSignificantly() SEED', PositionSrvc.POSITIONS_RECORDED);
			return true;
		}

		// Only notify the server after moving at least 25 metres.
		var distance = PositionSrvc.distanceBetween(current.lat, current.lng, last.lat, last.lng);
		if (distance >= PositionSrvc.EVENT_TOLERANCE_KM) {
			console.log('PositionSrvc.hasPositionChangedSignificantly()', distance);
			last.lat = current.lat;
			last.lng = current.lng;
			return true;
		}
		console.log('PositionSrvc.hasPositionChangedSignificantly() NO', distance);
		return false;
	};
	
	PositionSrvc.setState = function(state) {
		console.log('PositionSrvc.setState()', state);
		var c = PositionSrvc.CURRENT;
		c.state.val = state;
		switch (state) {
		case PositionSrvc.UNKNOWN: c.state.text = 'unknown'; break;
		case PositionSrvc.KNOWN: c.state.text = 'known'; break;
		case PositionSrvc.PATCHED: c.state.text = 'patched'; break;
		default:
			c.state.text = 'errorneous'; break;
			console.error('Invalid state: '+state);
		}
	};
	
	///////////////////
	// With Position //
	///////////////////
	PositionSrvc.hasPosition = function(allowPatched) {
		var c = PositionSrvc.CURRENT;
		return PositionSrvc.patching() ? !!allowPatched && c.patch.lat !== null : usableFix();
	};
	
	PositionSrvc.withPosition = function(allowPatched) {
		var c = PositionSrvc.CURRENT;
		if (PositionSrvc.hasPosition(allowPatched)) {
			var defer = $q.defer();
			defer.resolve(c);
			return defer.promise;
		}
		return PositionSrvc.probe();
	};

	PositionSrvc.distanceTo = function(lat, lng) {
		var p = PositionSrvc.CURRENT;
		return PositionSrvc.distanceBetween(p.lat, p.lng, lat, lng);
	};

	/**
	 * Distance in km.
	 */
	PositionSrvc.distanceBetween = function(lat1, lng1, lat2, lng2) {
		// Haversine is stable at zero distance. Keep the existing km per degree.
		var rad = Math.PI / 180;
		var a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
			Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lng2 - lng1) * rad / 2) ** 2;
		return (2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))))) / rad * 111.13384;
	};
	
	//////////////
	// City API //
	//////////////
	PositionSrvc.withGeocoding = function() {
		console.log('PositionSrvc.withGeocoding()');
		var defer = $q.defer();
		PositionSrvc.withPosition().then(function(p){
			var url = "https://maps.googleapis.com/maps/api/geocode/json?latlng="+p.lat+","+p.lng+"&sensor=false";
			RequestSrvc.get(url).then(function(result) {
				defer.resolve(result.data.results[1].formatted_address);
			}, defer.reject);
		}, defer.reject);
		return defer.promise;
	};

	// index_debug.php may supply a clearly local-only test position. This is
	// deliberately a patch (never a browser/GPS position) and is absent from
	// the production entry point. It must run after every service method exists.
	var debugPosition = window.LUP_DEBUG_POSITION;
	if (Array.isArray(debugPosition) && debugPosition.length === 2 &&
		Number.isFinite(Number(debugPosition[0])) && Number.isFinite(Number(debugPosition[1]))) {
		PositionSrvc.startPatching(Number(debugPosition[0]), Number(debugPosition[1]));
	}
});
