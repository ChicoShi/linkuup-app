/**
 * Base controller that catches some nav/auth/connection events.
 */
angular.module('LUP').
controller('LUPCtrl', function($scope, $rootScope, $q, $timeout, $interval, $location, $mdMedia, $mdSidenav, $mdToast, $mdDialog, $translate,
		WebsocketSrvc, RequestSrvc, LoadingSrvc, PositionSrvc, ErrorSrvc,
		UserSrvc, RoomSrvc, ChatSrvc, EnumSrvc, TypeSrvc,
		SettingsSrvc, ConfigSrvc, FXSrvc, DialogSrvc, TopupSrvc, ShoutSrvc, DistanceSrvc,
		CategorySrvc, NotificationSrvc, CountrySrvc, TimezoneSrvc, AuthSrvc) {
	
	// Hook Services into model globals;
	LUPRoom.ConfigSrvc = ConfigSrvc;
	LUPRoom.PositionSrvc = PositionSrvc;
	LUPRoomVisit.RoomSrvc = RoomSrvc;
	LUPRoomVisit.UserSrvc = UserSrvc;
	LUPNotification['$q'] = $q;
	LUPNotification.RoomSrvc = RoomSrvc;
	LUPNotification.UserSrvc = UserSrvc;
	LUPComment.t = window.t = $translate.instant;
	LUP_QueryThread.UserSrvc = UserSrvc;
	LUP_QueryMessage.UserSrvc = UserSrvc;
	
	window.LUPSERVICE = {
		CountrySrvc: CountrySrvc,
		RoomSrvc: RoomSrvc,
		UserSrvc: UserSrvc,
	};
	
	$scope.V = window.LUP_BUILD;
	$scope.LUP_CONFIG = window.LUP_CONFIG;
	$scope.ConfigSrvc = ConfigSrvc;

	/* The backend persists user_language, but angular-translate does not watch
	 * that setting by itself. Keep the current UI language in a cookie as well:
	 * it is available before login and survives a normal browser restart. */
	$rootScope.languageCookie = function() {
		var match = document.cookie.match(/(?:^|;\s*)lup-language=([^;]+)/);
		if (!match) { return null; }
		try { return decodeURIComponent(match[1]).toLowerCase(); }
		catch (error) { return null; }
	};
	$rootScope.applyLanguage = function(iso, persist) {
		iso = String(iso || 'de').toLowerCase().split(/[-_]/)[0];
		// Existing profile and cookie values can predate the available files.
		if (['de', 'en', 'ko'].indexOf(iso) === -1) { iso = 'en'; }
		if (persist) {
			document.cookie = 'lup-language=' + encodeURIComponent(iso) +
				'; path=/; max-age=31536000; SameSite=Lax' +
				(location.protocol === 'https:' ? '; Secure' : '');
		}
		return $translate.use(iso).then(function() {
			if (window.moment) { window.moment.locale(iso); }
			return iso;
		}, function(error) {
			console.warn('LinkUUp: could not load locale ' + iso + '; using English.', error);
			return $translate.use('en').then(function() {
				if (window.moment) { window.moment.locale('en'); }
				return 'en';
			});
		});
	};
	$rootScope.applyLanguage($rootScope.languageCookie() || 'de')['catch']($scope.catchUnknown);

	// Hook DialogSrvc in main scope
	$scope.DialogSrvc = DialogSrvc;

	/** Last-resort handler for asynchronous UI work without a specific recovery. */
	$rootScope.catchUnknown = $scope.catchUnknown = function(error) {
		if (error === undefined || error === null || error === '') {
			console.warn('LinkUUp: ignored empty asynchronous rejection.');
			return $q.resolve();
		}
		console.error('LinkUUp: unhandled asynchronous rejection.', error);
		var text = error && error.data ? error.data : error;
		return ErrorSrvc.websocketMaybeJSONError(text)['catch'](angular.noop);
	};
	LUPNotification.catchUnknown = $scope.catchUnknown;
	
	// Hook media queries into main scope
	$scope.$mdMedia = $mdMedia;

	// Remember if init was called once.
	$scope.initedOnce = false;
	
	//
	// Warning. Never override $scope.data completely in your controllers.
	// ALWAYS just append, because scope.data is inherited a lot. 
	$scope.data = {
		title: 'LOADING',
		authCheck: true,
		authenticated: false,
		inited: false,
		notificationcount: 0,
		pmCount: 0,
		friendsCount: 0,
		navstack: [],
		initialUrl: null,
	};
	// Friend totals belong to the application state, not to a repeated sidebar
	// expression.  That makes the label cheap to render and lets a pushed
	// friendship event update it immediately.
	$scope.friendCountNotifications = {};
	$rootScope.updateFriendsCount = function() {
		$scope.data.friendsCount = Number(window.GWF_USER.friends()) || 0;
		return $scope.data.friendsCount;
	};
	$scope.applyFriendCountNotification = function(notification) {
		if (!notification || $scope.friendCountNotifications[notification.id()]) {
			return;
		}
		var data = notification.data();
		var ownId = Number(window.GWF_USER.id());
		if (!data || (Number(data.user) !== ownId && Number(data.friend) !== ownId)) {
			return;
		}
		var delta = notification.type() === 'friends' ? 1 :
			notification.type() === 'nofriends' ? -1 : 0;
		if (!delta) {
			return;
		}
		$scope.friendCountNotifications[notification.id()] = true;
		// Events may be replayed or delivered after a newer relationship change.
		// Read the authoritative total instead of adding a stale +1/-1 again.
		UserSrvc.withUser(ownId, true).then($rootScope.updateFriendsCount)['catch']($scope.catchUnknown);
	};
	// A notification id is unique. Remembering it prevents duplicate arrival
	// pop-ups if the WebSocket reconnects while the same payload is replayed.
	$scope.friendArrivalShown = {};
	$scope.showFriendArrival = function(notification) {
		if (!notification || notification.type() !== 'join' ||
			$scope.friendArrivalShown[notification.id()]) {
			return;
		}
		var friend = notification.friend;
		var room = notification.room;
		if (!friend || !room || friend.isSelf()) {
			return;
		}
		$scope.friendArrivalShown[notification.id()] = true;
		var toast = $mdToast.simple()
			.toastClass('lup-friend-arrival-toast')
			// This is plain text, so "&" in a name must not become "&amp;".
			.textContent(window.t('FRIEND_ARRIVED', {friend: friend.displayName(), place: room.name()}, undefined, undefined, null))
			.action(window.t('FRIEND_ARRIVED_SHOW'))
			.dismissHint(window.t('FRIEND_ARRIVED_HINT'))
			.highlightAction(true)
			.hideDelay(6500)
			.position('top right');
		$mdToast.show(toast).then(function(response) {
			if (response === 'ok') {
				$scope.gotoRoom(room);
			}
		})['catch']($scope.catchUnknown);
	};
	
	/////////////////
	// Alert Badge //
	/////////////////
	/**
	 * Update the topnav/notifications icon by setting notificatincount > 0
	 */
	$rootScope.updateNotificationCount = function() {
		let count = 0;
		
		count += NotificationSrvc.unreadNotificationCount(); // Add Notifications
		
		$scope.data.pmCount = ChatSrvc.unreadMessages();
		count += $scope.data.pmCount; // Add PM/Query Messages
		
		$scope.data.notificationcount = count;
	
		console.log('$rootScope.updateNotificationCount()', count);
	};
	
	////////////////////////
	// --- Init chain --- //
	////////////////////////
	/**
	 * 1. Check server for cookie.
	 */
	var sessionRevision = 0, authCheckRevision = 0;
	$scope.initConnection = function(count, attempt) {
		var revision = ++sessionRevision;
		console.log('LUPCtrl.initConnection()');
		// Preserve the very first protected route (for example a room QR target).
		// Startup retries and the required login redirect must not replace it with
		// /login before the user has authenticated.
		var requestedPath = window.location.hash.replace(/^#!?/, '').split('?')[0];
		if (!$scope.data.initialUrl && requestedPath && !/^\/(?:login|signup|recovery|guest-login)(?:\/|$)/.test(requestedPath)) {
			$scope.data.initialUrl = requestedPath;
			// A browser may open a gallery QR while signed out. Only restore
			// the known tab, never copy arbitrary parameters into a path.
			$scope.data.initialGallery = /^\/profile\/\d+$/.test(requestedPath) &&
				/(?:\?|&)tab=gallery(?:&|$)/.test(window.location.hash);
		}
		$scope.data.inited = false;
		console.log('LUPCtrl.initConnection()', count, $scope.data.initialUrl);
		attempt = attempt || 0;
		return RequestSrvc.sendGWF('Websocket', 'GetSecret&count='+(count||0)).then(
			function(response) {
				if (revision !== sessionRevision || $scope.$$destroyed || reloading || $scope.data.logoutPending) return;
				// Reconnecting can race a change of identity in the backend.
				// Never attach a new socket to another person's partial view.
				if ($scope.data.ownUser && AuthSrvc.compareSession(response) !== 'same') return freshPage();
				return $scope.gotCookie(response);
			},
			function(error) {
				if (revision !== sessionRevision) return;
				// A fresh page can briefly race Apache/session setup or a just restarted
				// WebSocket service. Do not strand the user on failure.html for that.
				if (attempt < 2) {
					console.warn('LinkUUp: startup request failed, retrying.', error);
					return $timeout(function() {
						if (revision === sessionRevision) return $scope.initConnection(count, attempt + 1);
					}, 700 * (attempt + 1));
				}
				return $scope.fatalError();
			});
	};
	
	$scope.fatalError = function() {
		console.log('LUPCtrl.fatalError()');
		console.trace();
		/* A momentary service or session race must never strand somebody on the
		 * static failure page. The next normal screen is the login route, where
		 * the connection can be established again without losing the application
		 * shell or requiring a browser restart. */
		$scope.gotoLogin();
		return $q.resolve();
	};
	
	/**
	 * 2. Connect without asking for a position on public pages.
	 */
	$scope.gotCookie = function(response) {
		var revision = sessionRevision;
		function current() { return revision === sessionRevision && !$scope.$$destroyed && !reloading; }
		if (!response || !response.data || !response.data.data || !response.data.data.user) return $scope.fatalError();
		// Set user values
		LUP_CONFIG.cookie = response.data.data.secret;
		LUP_CONFIG.ws_secret = response.data.data.secret;
		$scope.setCookie(LUP_CONFIG.ws_secret, response.data.data.cookie);
		if (window.LUP_CONFIG.ws_secret === 'GDO_like_16_byte') {
			console.log('GOT resend. Trying again to get a cookie');
			if (response.data.data.count === 0) {
				$scope.initConnection(1);
			}
			else {
				ErrorSrvc.showError($translate.instant('err_no_cookie'));
				$scope.fatalError();
			} 
		}
		else {
			GWF_USER = new GWF_User(response.data.data.user);
			$scope.data.user = GWF_USER;
			$scope.data.ownUser = GWF_USER;
			$scope.data.authenticated = GWF_USER.authenticated(true);
			console.log('Got user', GWF_USER);
			UserSrvc.CACHE[GWF_USER.id()] = GWF_USER;
			$rootScope.applyLanguage($rootScope.languageCookie() || GWF_USER.JSON.user_language || 'de')['catch']($scope.catchUnknown);
			
			// Init
			$scope.setupGPSFaker();

			// Connect chain
			var timezone = TimezoneSrvc.withTimezoneFor(window.GWF_USER);
			// Timezone is supplementary profile data. It must never block the whole
			// app from opening when the browser or a background request stalls.
			timezone['catch'](function(error) {
				console.warn('Timezone unavailable; continuing application startup.', error);
			});
			var connection = WebsocketSrvc.connect();
			connection['catch']($scope.failedConnection);
			var types = TypeSrvc.withTypes();
			types['catch']($scope.failedTypes);
			var enums = EnumSrvc.withEnums();
			enums['catch']($scope.failedTypes);
			var config = ConfigSrvc.withConfig();
			config['catch']($scope.failedTypes);
			var settings = SettingsSrvc.withConfig();
			settings['catch']($scope.failedTypes);
			var categories = CategorySrvc.withCategories();
			categories['catch']($scope.failedCategories);
			// All at once
			return $q.all([connection, types, enums, config, settings, categories]).then(
				function() { if (current()) return $scope.initedConnection(); },
				function() { if (current()) return $scope.fatalError(); }
			)['catch']($scope.catchUnknown);
		}
	};

	$scope.setCookie = function(cookie, name) {
		// Same-origin HTTP owns the HttpOnly session cookie and its rotation.
		// Remove only the legacy JS domain cookie: keeping both makes PHP read
		// the stale value after login and creates a new anonymous session.
		if (new URL(LUP_CONFIG.server, window.location.href).origin === window.location.origin) {
			document.cookie = name + "=; Max-Age=0; path=/; domain=" + LUP_CONFIG.server_domain;
			return;
		}
		cookie = name + "=" + cookie + "; path=/; domain=" + LUP_CONFIG.server_domain;
		document.cookie = cookie;
	};
	
	$scope.setupGPSFaker = function() {
		console.log('LUPCtrl.setupGPSFaker()', window.LUP_CONFIG.positionPatch);
		if (window.LUP_CONFIG.positionPatch) {
			var p = window.LUP_CONFIG.positionPatch;
			PositionSrvc.startPatching(p.lat, p.lng);
		}
	};
	
	$scope.failedConnection = function(error) {
		console.log('LUPCtrl.failedConnection()', error);
		return ErrorSrvc.showError($translate.instant('err_websocket_connection'), $translate.instant('ERR_TITLE_CONNECTION')).then(function() {
			return $scope.fatalError().then($scope.gotoLogin);
		})['catch']($scope.catchUnknown);
	};
	
	$scope.failedTimezone = function(error) {
		console.log('LUPCtrl.failedTimezone()', error);
		return ErrorSrvc.showError($translate.instant('ERR_TIMEZONE')).
			then(function(){
				$scope.gotoLogin();
			});
	};
	
	function canRequestPosition() {
		return $scope.data.inited && $scope.data.authCheck && $scope.authenticated();
	}

	$scope.failedPosition = function() {
		// A late rejection can arrive after logout. Dismissing a notice is
		// never a request to ask the browser for permission again.
		if (!canRequestPosition()) return $q.when();
		return ErrorSrvc.showError($translate.instant('err_no_location'),
			$translate.instant('ERR_TITLE_LOCATION')).catch(angular.noop);
	};
	
	$scope.failedTypes = function(error) {
		$scope.fatalError();
	};

	$scope.failedCategories = function(error) {
		$scope.fatalError();
	};

	/**
	 * 4. Redirect to page depending on user state.
	 */
	$scope.initedConnection = function() {
		console.log('LUPCtrl.initedConnection()', window.GWF_USER);
		var revision = sessionRevision;
		var finished = false;
		var finish = function() {
			if (finished || revision !== sessionRevision || $scope.$$destroyed || reloading) {
				return;
			}
			finished = true;
			$scope.data.inited = true;
			// The HTTP/API user setting chooses the browser locale; mirror it into
			// the active WebSocket session after its connection is ready as well.
			SettingsSrvc.useLanguage(window.GWF_USER.JSON.user_language)['catch'](function(error) {
				console.warn('LinkUUp: could not set WebSocket language.', error);
			});
			// Location discovery is deliberately started by the first real
			// gwf-position-changed event below.  WebSocket connection alone has no
			// coordinates yet, so preloading here only produced a noisy rejected
			// promise and could race the native location rail.
			// The app is usable once the authenticated user is available. A stale
			// optional background task must never keep the whole interface covered
			// by the loading screen after a data reinstall.
			LoadingSrvc.stopTasks();
			GWFPagination.IPP = ConfigSrvc.ipp();
			$scope.doAuthCheck();
		};
		return UserSrvc.withUser(window.GWF_USER.id(), true).then(finish, function(error) {
			console.warn('LUP: Could not refresh the current user; continuing with the authenticated session.', error);
			finish();
		})['catch']($scope.catchUnknown);
	};
	
	/////////////////
	// --- GPS --- //
	/////////////////
	$scope.withPosition = function(silent) {
		if (!canRequestPosition()) return $q.when();
		return PositionSrvc.probe().then(function(pos){
			if (canRequestPosition()) return $scope.updatePosition(pos);
		}, silent ? function(error) { return $q.reject(error); } : $scope.failedPosition);
	};
	
	$scope.updatePosition = function(pos) {
		console.log('LUPCtrl.updatePosition()', pos);
		if ($scope.authenticated()) {
			var keypresses = PositionSrvc.keypressCount();
			var gwsMessage = new GWS_Message().cmd(0x1112).writeFloat(pos.lat).writeFloat(pos.lng).write16(keypresses);
			return WebsocketSrvc.sendBinary(gwsMessage);
		}
	};
	
	////////////////////////////
	// --- Event handlers --- //
	////////////////////////////
	/**
	 * Websocket close shows error.
	 */
	$scope.$on('gws-ws-close', function(event) {
		console.log('LUPCtrl.$on-gws-ws-close', event);
		if (WebsocketSrvc.isPageUnloading() || $scope.data.logoutPending) return;
		var revision = sessionRevision;
		$scope.data.inited = false;
		ErrorSrvc.showError($translate.instant('ERR_CONNECTION_LOST'), $translate.instant('ERR_TITLE_CONNECTION')).then(function() {
//			$scope.gotoLogin();
			$timeout(function() {
				if (revision === sessionRevision && !$scope.data.logoutPending) $scope.initConnection();
			}, 500);
		})['catch']($scope.catchUnknown);
	});
	
	/**
	 * When authenticated, show locations.
	 */
	$rootScope.$on('lup-authenticated', function(event) {
		console.log('LUPCtrl.$on-lup-authenticated');
		$scope.onAuthenticated();
	});
	
	$scope.onAuthenticated = function() {
		var revision = ++sessionRevision;
		function current() { return revision === sessionRevision && !$scope.$$destroyed; }
		$scope.clearCache();
		$scope.data.user = window.GWF_USER;
		$scope.data.ownUser = window.GWF_USER;
		$scope.data.authenticated = window.GWF_USER.authenticated(true);
		UserSrvc.loggedIn(window.GWF_USER);
		var path = $scope.data.initialUrl || '/locations';
		var openGallery = $scope.data.initialGallery;
		$scope.data.initialGallery = false;
		$scope.data.initialUrl = undefined;
		$scope.data.authRedirectPending = true;
		// The login reply only contains the generic core user JSON. Refresh the
		// LinkUUp user payload as well, otherwise trophy fields such as lup_vip
		// stay at their pre-login value until the next page reload.
		return UserSrvc.withUser(window.GWF_USER.id(), true).then(function(user) {
			if (!current()) return;
			$scope.data.user = user;
			$scope.data.ownUser = user;
			$rootScope.applyLanguage($rootScope.languageCookie() || user.JSON.user_language || 'de')['catch']($scope.catchUnknown);
			return SettingsSrvc.withConfig();
		}, function(error) {
			if (!current()) return;
			console.warn('LUP: Could not refresh the authenticated user.', error);
			return SettingsSrvc.withConfig();
		}).then(function(){
			if (!current()) return;
			$rootScope.$broadcast('lup-menu-refresh', window.GWF_USER);
			console.log('redirects to ' + path);
			$location.path(path);
			if ($location.search) $location.search(openGallery ? {tab:'gallery'} : {});
		})['finally'](function() {
			if (current()) $scope.data.authRedirectPending = false;
		})['catch'](function(error) { if (current()) $scope.catchUnknown(error); });
	};
	
	//////////////////////
	// --- Sidebars --- //
	//////////////////////
	$scope.openLeft = function() { $mdSidenav('left').open(); };
	$scope.closeLeft = function() {
		// Public login and recovery pages have no registered drawer.
		if (document.querySelector && !document.querySelector('[md-component-id="left"]')) return $q.when();
		return $mdSidenav('left').close();
	};
    $scope.gastroNav = null;
    $scope.gastroVenues = [];
    $scope.gastroVenuesState = 'idle';
    $scope.gastroCanReview = false;
    var gastroRequest = 0, gastroPending = null;
    $scope.refreshGastroVenues = function() {
        var request = ++gastroRequest;
        $scope.gastroCanReview = false;
        if (!$scope.data.authenticated || !['app.localhost','localhost','127.0.0.1'].includes(location.hostname)) {
            $scope.gastroVenues = []; $scope.gastroVenuesState = 'unavailable'; return $q.when([]);
        }
        $scope.gastroVenuesState = 'loading';
        return $q.when(fetch('/backend/index.php?_mo=LinkUUp&_me=GastroVenues&_fmt=json&_ajax=1', {credentials:'same-origin'}).then(function(r) {
            if(!r.ok) throw new Error('Betriebe konnten nicht geladen werden'); return r.json();
        })).then(function(raw) {
            var data=raw.data||raw;
            if(!Array.isArray(data.venues)) throw new Error('Betriebe konnten nicht geladen werden');
            if(request!==gastroRequest)return [];
            $scope.gastroVenues=data.venues; $scope.gastroCanReview=data.canReviewMenus===true; $scope.gastroVenuesState='ready'; return data.venues;
        })['catch'](function(error){if(request===gastroRequest){$scope.gastroVenues=[];$scope.gastroVenuesState='error';}throw error;});
    };
    $scope.$watch('data.authenticated', function(current, previous) {
        if (current !== previous || current) $scope.refreshGastroVenues()['catch'](angular.noop);
    });
    $scope.$on('lup-gastro-context', function(event, context) {
        $scope.gastroNav = context;
        if(!context || !context.canManage)gastroPending=null;
        if(context && context.canManage && gastroPending && gastroPending.id===context.id && gastroPending.path===$location.path()){
            gastroPending=null; $scope.$broadcast('lup-open-gastro',context.id);
        }
    });
    $scope.gotoOperatorApplication = function() {
        return $scope.closeLeft().then(function() { $scope.gotoExternal(window.LUP_CONFIG.server + 'linkuup.operatorapply.html'); });
    };
    $scope.openGastroEntry = function() {
        if ($scope.gastroVenuesState === 'loading' || $scope.gastroVenuesState === 'unavailable') return;
        if ($scope.gastroVenuesState !== 'ready') {
            return $scope.refreshGastroVenues()['catch'](angular.noop);
        }
        return $scope.gastroVenues.length ? $scope.openLocationGastro() : $scope.gotoOperatorApplication();
    };
    $scope.openLocationGastro = function() {
        var routeAtOpen=$location.path();
        return $scope.refreshGastroVenues().then(function(venues) {
            var requestAtOpen=gastroRequest;
            if(!venues.length)return;
            var choice=venues.length===1?$q.when(venues[0].id):$mdDialog.show({
                templateUrl:'js/dialogs/lup-venue-dialog.html?v='+window.LUP_BUILD,parent:angular.element(document.body),clickOutsideToClose:true,
                locals:{venues:venues},controller:['$scope','$mdDialog','venues',function($scope,$mdDialog,venues){$scope.venues=venues;$scope.choose=function(id){$mdDialog.hide(id)};$scope.cancel=function(){$mdDialog.cancel()};}]
            });
            return choice.then(function(id){return $scope.closeLeft().then(function(){
                if(!$scope.data.authenticated || gastroRequest!==requestAtOpen || $location.path()!==routeAtOpen || !$scope.gastroVenues.some(function(v){return v.id===id}))return;
                if($scope.gastroNav && $scope.gastroNav.id===id && $scope.gastroNav.canManage){$scope.$broadcast('lup-open-gastro',id);}
                else {gastroPending={id:id,path:'/location/'+id};$location.path(gastroPending.path);}
            });});
        })['catch'](function(error){if(error)$scope.catchUnknown(error)});
    };

	/////////////////////
	// --- Routing --- //
	/////////////////////
	$scope.isLoading = function() {
		return LoadingSrvc.isLoading();
	};

	$scope.loadingTaskKeys = function() {
		return LoadingSrvc.activeTaskKeys();
	};

	/** These 3 are subject to be removed soon **/
	$scope.gotoHome = function() { $scope.goto('/home'); };
	$scope.gotoDebug = function() { $scope.goto('/debug'); };
	$scope.gotoExternal = function(url) {
		WebsocketSrvc.expectPageUnload();
		window.location.href = url;
	};
	$scope.gotoBackend = function() {
		var page = $scope.hasPermission('staff') ? 'linkuup.main.html' : 'account.allsettings.html';
		$scope.gotoExternal(window.LUP_CONFIG.server + page);
	};
	$scope.gotoBuyCredits = function() {
		return $scope.closeLeft().then(function() { return TopupSrvc.open($scope.data.ownUser.credits()); }).then(function(choice) {
			$scope.gotoExternal(window.LUP_CONFIG.server + 'paymentcredits.ordercredits.html?co_credits=' + encodeURIComponent(choice.credits));
		})['catch'](angular.noop);
	};
	$scope.openShout = function() {
		return $scope.closeLeft().then(function() { return ShoutSrvc.open(); }).then(ShoutSrvc.showSent)['catch'](angular.noop);
	};
	$scope.openBuyDistance = function() {
		return $scope.closeLeft().then(function() { return DistanceSrvc.open(); }).then(function(result) {
			return ErrorSrvc.showMessage($translate.instant('DISTANCE_PURCHASED', {
				meters: result.meters, credits: result.credits
			}), $translate.instant('TITLE_BUY_DISTANCE'));
		})['catch'](angular.noop);
	};
	$scope.gotoAddRoom = function() {
		if (!window.GWF_USER.isVIP()) {
			return ErrorSrvc.showError($translate.instant('ERR_VIP_ONLY'), $translate.instant('TITLE_ADD_ROOM'));
		}
		return $scope.goto('/add-room');
	};
	$scope.gotoNavpage = function() { $scope.goto('/navigate'); };
	$scope.gotoCityMap = function() { $scope.goto("/citymap"); };

	$scope.gotoTOS = function() { return DialogSrvc.openTermsOfService(); };
	$scope.gotoPrivacy = function() { return DialogSrvc.openPrivacyInformation(); };
	$scope.gotoImpressum = function() { return DialogSrvc.openImpressum(); };

	$scope.gotoLogin = function() { return $scope.goto('/login'); };
	$scope.gotoRegister = function() { return $scope.goto('/signup'); };
	$scope.gotoRecovery = function() { return $scope.goto('/recovery'); };
	$scope.gotoRooms = function() { return $scope.goto('locations'); };
	$scope.gotoNearbyRooms = function() { return $scope.goto('locations'); };
	$scope.gotoRoom = function(room) { return $scope.goto("/location/"+room.id()); };
	$scope.gotoRoomId = function(roomId) { return $scope.goto("/location/"+roomId); };
	$scope.gotoChat = function(room) { return $scope.goto("/location/"+room.id()+'/chat'); };
	$scope.gotoVisitors = function(room) { return $scope.goto("/location/"+room.id()+'/visitors'); };
	$scope.gotoRoomComments = function(room) { return $scope.goto('/location/'+room.id()+'/comments'); };
	$scope.gotoAccount = function() { return $scope.goto("/account"); };
	$scope.gotoQuery = function(user) { return $scope.goto("/query/user/"+user.id()); };
	$scope.gotoQueryThread = function(thread) { return $scope.goto("/query/thread/"+thread.id()); };
	$scope.gotoProfile = function(user) { return $scope.goto("/profile/"+user.id()); };
	$scope.gotoProfileId = function(userId) { return $scope.goto("/profile/"+userId); };
	$scope.gotoFriends = function(user) { return $scope.goto("/friends/"+user.id()); };
	$scope.gotoLikes = function(user) { return $scope.goto("/likes/"+user.id()); };
	$scope.gotoOwnProfile = function() { return $scope.gotoProfile(window.GWF_USER); };
	$scope.gotoProfileSettings = function() { return $scope.goto('/settings'); };
	$scope.gotoSettings = function() { return $scope.goto('/settings'); };
	$scope.gotoSearch = function() { return $scope.goto('/search'); };
	$scope.gotoNotification = function() { $scope.data.activeTab3 = 1; return $scope.goto('/notifications'); };
	$scope.gotoMessages = function() {
		$scope.data.activeTab3 = 0;
		return $scope.goto('/notifications');
	};
	$scope.gotoCourse = function(user) { return $scope.goto('/course/'+user.id()); };
	$scope.gotoCuddles = function(user) { return $scope.goto('/cuddles/'+user.id()); };
	$scope.goto = function(url) {
		console.log('LUPCtrl.goto()', url);
		$scope.closeLeft();
		var defer = $q.defer();
		setTimeout(function(){
			$location.path(url);
			defer.resolve();
			$scope.$apply();
		}, 1);
		return defer.promise;
	};

	$scope.gotoReferrer = function() {
		console.log('LUPCtrl.gotoReferrer()', $scope.data.navstack);
		if ($scope.data.navstack.length <= 1) {
			$scope.gotoRooms();
		}
		else {
			var url = $scope.data.navstack.pop();
			url = $scope.data.navstack.pop();
			window.history.back();
//			$scope.goto(url);
		}
	};
	
	$scope.logout = function() {
		if ($scope.data.logoutPending) return;
		$scope.data.logoutPending = true;
		return UserSrvc.logout().then(function() {
			++sessionRevision;
			$scope.data.authRedirectPending = false;
			$scope.data.authenticated = false;
			$scope.data.ownUser = $scope.data.user = window.GWF_USER;
			$scope.data.initialUrl = null;
			$scope.data.initialGallery = false;
			$scope.data.password = $scope.data.password_retype = '';
			$scope.clearCache();
			$scope.closeLeft();
			$location.path('/login').replace();
			if ($location.search) $location.search({});
		})['catch'](function(error) {
			// A lost verification response is not a confirmed logout.
			holdSession();
			$scope.data.sessionCheckFailed = true;
			$scope.catchUnknown(error);
		})['finally'](function() { $scope.data.logoutPending = false; });
	};
	
	$scope.clearCache = function() {
		console.log('LUPCtrl.clearCache()');
		releaseSession();
		UserSrvc.CACHE = {};
		RoomSrvc.CACHE = {};
		$scope.data.sessionCheckFailed = false;
		$scope.data.navstack = [];
		// Detail controllers share the shell's data object across route changes.
		$scope.data.account = $scope.data.profile = $scope.data.gallery = null;
		$scope.data.profileGroups = [];
		$scope.data.galleryImages = [];
		$scope.data.galleryRequest = $scope.data.galleryLoadedFor = null;
		$scope.data.profileStatus = '';
		$scope.data.captcha = $scope.data.identifier = $scope.data.email = '';
		$scope.data.username = $scope.data.password = $scope.data.password_retype = '';
		$scope.data.passwordVisible = false;
		$scope.data.friendsCount = 0;
		$scope.friendCountNotifications = {};
		++gastroRequest;
		gastroPending = $scope.gastroNav = null;
		$scope.gastroVenues = [];
		$scope.gastroCanReview = false;
		$scope.gastroVenuesState = 'idle';
		$scope.data.fullCatalogue = null;
		SettingsSrvc.CACHE = null;
		ChatSrvc.reset();
		$scope.data.pmCount = 0;
		$scope.data.notificationcount = 0;
		$rootScope.$broadcast('lup-clear-cache');
	};

	// The backend may have logged out or switched users in another tab.
	// Keep one in-flight check and coalesce additional returns into one check.
	var checking = false, checkAgain = false, reloading = false;
	// A top-layer dialog also covers photos and makes controls behind it inert.
	// Keep it open across network errors, including unconfirmed sign-outs.
	var guard = document.getElementById && document.getElementById('lup-session-guard');
	function preventDismiss(event) { event.preventDefault(); }
	if (guard && guard.addEventListener) guard.addEventListener('cancel', preventDismiss);
	function holdSession() {
		if (!guard || guard.open) return;
		document.documentElement.classList.add('lup-hold-session');
		if (guard.showModal) guard.showModal();
		else guard.setAttribute('open', '');
	}
	function releaseSession() {
		if (!guard || !guard.open) return;
		document.documentElement.classList.remove('lup-hold-session');
		if (guard.close) guard.close();
		else guard.removeAttribute('open');
	}
	function privateSession() {
		return $scope.data.ownUser && $scope.data.ownUser.authenticated(true);
	}
	function freshPage() {
		if (reloading) return;
		reloading = true;
		++sessionRevision;
		WebsocketSrvc.expectPageUnload();
		document.documentElement.classList.add('lup-leaving-session');
		// A different account must not inherit a protected route or draft.
		window.history.replaceState(null, '', '#!/login');
		window.location.reload();
	}
	$scope.checkReturningSession = function() {
		if (reloading || $scope.$$destroyed || (!$scope.data.inited && !$scope.data.ownUser) || AuthSrvc.isChanging() ||
			$scope.data.logoutPending || WebsocketSrvc.isPageUnloading()) return;
		if (checking) { checkAgain = true; return; }
		checking = true;
		if (privateSession()) holdSession();
		var revision = sessionRevision;
		return AuthSrvc.checkSession().then(function(result) {
			if ($scope.$$destroyed || revision !== sessionRevision || result === 'superseded') return;
			if (result === 'changed') return freshPage();
			$scope.data.sessionCheckFailed = result === 'unknown';
			if ($scope.data.sessionCheckFailed) holdSession();
			else if (!checkAgain && !document.hidden) releaseSession();
		})['finally'](function() {
			checking = false;
			// A reconnect may invalidate the GET without delivering a new
			// answer to this view. Leave a retry instead of a permanent cover.
			if (guard && guard.open && !document.hidden && !reloading &&
				!$scope.$$destroyed && !checkAgain) $scope.data.sessionCheckFailed = true;
			if (checkAgain) {
				checkAgain = false;
				if (!document.hidden) $scope.checkReturningSession();
			}
		});
	};
	function visibility() {
		if (!document.hidden) $scope.checkReturningSession();
		else if (!reloading && !AuthSrvc.isChanging() && privateSession()) holdSession();
	}
	function pageHide(event) {
		if (event.persisted) document.documentElement.classList.add('lup-leaving-session');
	}
	function pageShow(event) {
		// A frozen heap can contain a signed-out user's entire view. Bootstrap
		// again from HTTP, with no form submission or stale WebSocket state.
		if (event.persisted && !reloading) {
			reloading = true;
			window.location.reload();
		}
	}
	if (document.addEventListener && window.addEventListener) {
		document.addEventListener('visibilitychange', visibility);
		window.addEventListener('pagehide', pageHide);
		window.addEventListener('pageshow', pageShow);
		$scope.$on('$destroy', function() {
			if (guard && guard.removeEventListener) guard.removeEventListener('cancel', preventDismiss);
			releaseSession();
			document.removeEventListener('visibilitychange', visibility);
			window.removeEventListener('pagehide', pageHide);
			window.removeEventListener('pageshow', pageShow);
		});
	}

	$scope.scrollToTop = function() {
		console.log('LUPCtrl.scrollToTop()');
		var body = $(".user-profile-page");
		body.animate({scrollTop:0}, '500');
	};	
	
	////////////////////////
	// --- Start init --- //
	////////////////////////
	$scope.initConnection();

	////////////////////
	// --- Events --- //
	////////////////////
	$scope.$on('$routeChangeStart', function(event, route) {
        $scope.gastroNav = null;
        if(gastroPending && gastroPending.path!==$location.path())gastroPending=null;
        $scope.refreshGastroVenues()['catch'](angular.noop);
		if (route && route.$$route && route.$$route.params) {
			console.log('LUPCtrl.$on-$routeChangeStart()', route.$$route.originalPath, event, route);
			++authCheckRevision;
			$scope.data.authCheck = route.$$route.params.authCheck;
			if ($scope.data.inited) {
				$scope.doAuthCheck();
			}
		}
	});
	$scope.$on('$locationChangeSuccess', function(event, url) {
		$scope.data.navstack.push(url);
	});

	
	$scope.$on('$viewContentLoaded', function(event) {
		// The first fix can now arrive after the locations view has rendered.
		// Only start the empty rail once. Later updates must keep its selection.
		var view = event.targetScope;
		if ($location.path() !== '/locations' || !view.loadFirstPage ||
			$scope.data.locationsInitialized || PositionSrvc.hasPosition(true)) return;
		var stop = view.$on('gwf-position-changed', function() {
			if (!canRequestPosition() || !PositionSrvc.hasPosition(true)) return;
			stop();
			if (!$scope.data.locationsInitialized && $location.path() === '/locations') view.loadFirstPage();
		});
	});
	// // Refresh browser GPS periodically. A position change triggers a fresh,
	// // database-distance-sorted room query; do not reorder cached results here.
	// var roomResortInterval = $interval(function() {
	// 	if (!$scope.data.inited || !Array.isArray($scope.data.rooms)) {
	// 		return;
	// 	}
	// 	PositionSrvc.refresh();
	// }, 5 * 60 * 1000);
	// $scope.$on('$destroy', function() {
	// 	$interval.cancel(roomResortInterval);
	// });
	//
	// var roomRefreshTimer = null;
	// $scope.refreshRoomsForPosition = function() {
	// 	if (!$scope.data.inited) {
	// 		return;
	// 	}
	// 	if (roomRefreshTimer) {
	// 		$timeout.cancel(roomRefreshTimer);
	// 	}
	// 	roomRefreshTimer = $timeout(function() {
	// 		roomRefreshTimer = null;
	// 		RoomSrvc.withRooms().then(function(rooms) {
	// 			$scope.data.rooms = rooms;
	// 			$rootScope.$broadcast('lup-rooms-ready', rooms);
	// 		}, function(error) {
	// 			console.warn('LinkUUp: nearby location refresh failed.', error);
	// 		})['catch']($scope.catchUnknown);
	// 	}, 250);
	// };
	
	$scope.$on('gwf-position-changed', function(event, pos) {
		console.log('LUPCtrl.$on-gwf-position-changed()', pos);
		var update = $scope.updatePosition(pos);
		if (update) {
			update['catch'](function(error) {
				console.warn('LinkUUp: background position update failed.', error);
			});
		}
		// $scope.refreshRoomsForPosition();
	});
	
	////////////////////////
	// --- Auth Check --- //
	////////////////////////
	$scope.doAuthCheck = function() {
		console.log('LUPCtrl.doAuthCheck()', $scope.data);
		if ($scope.data.inited) {
			if ($scope.data.authCheck) {
				// Fast local bootstrap can finish before ngRoute selects the
				// public recovery / sign-up form. Discard the old guard as
				// soon as either the route or the authentication generation moves.
				var check = ++authCheckRevision, revision = sessionRevision;
				setTimeout(function() {
					if (!$scope.$$destroyed && revision === sessionRevision &&
						check === authCheckRevision && $scope.data.inited && $scope.data.authCheck) {
						$scope.authCheck();
					}
				}, 1);
			}
			else if (window.GWF_USER.authenticated(true) &&
				!($location.path() === '/signup' && !window.GWF_USER.authenticated(false))) {
				$scope.passedAuthCheck();
				// onAuthenticated() is restoring a deep link after login. Do not let
				// the public login route race it back to the locations overview.
				if (!$scope.data.authRedirectPending) {
					$location.path('/locations');
				}
			}
			else if (!$scope.data.authCheck) {
				// Login, Signup, etc do not authenticate. they are inited here.
				if (!$scope.initedOnce) {
					$scope.initedOnce = true;
					$scope.$broadcast('lup-inited');
				}
			}
		}
	};
	
	$scope.passesAuthCheck = function() {
		var perm = $scope.data.authCheck;
		var result = false;
		if (perm === true) {
			result = window.GWF_USER.authenticated(true);
		}
		else if (perm === 'debug') {
			result = !!window.LUP_CONFIG.debug;
		}
		else if (perm === 'member') {
			result = window.GWF_USER.authenticated(false);
		}
		else {
			result = window.GWF_USER.hasPermission(perm);
		}
		console.log('$scope.passesAuthCheck()', window.GWF_USER, perm, result);
		return result;
	};
	
	$scope.passedAuthCheck = function() {
		console.log('LUPCtrl.passedAuthCheck()');
		$scope.data.authenticated = true;
		var initialize = function() {
			if (!$scope.initedOnce) {
				console.log('LUPCtrl.passedAuthCheck() broadcasts init...');
				$scope.initedOnce = true;
				$scope.$broadcast('lup-inited');
			}
		};
		// Opening the app must not wait for the browser's GPS retry cycle (which
		// can take minutes if permission is undecided). GPS continues in the
		// background; discovery starts immediately and can use its safe fallback.
		initialize();
		if (!canRequestPosition()) return;
		// refresh() itself starts a probe without a previous fix. Keep that
		// first request on the handled promise below, after authentication.
		if (PositionSrvc.PROBED) PositionSrvc.refresh();
		$scope.withPosition(true)['catch'](function(error) {
			console.warn('LinkUUp: GPS unavailable during startup.', error);
		});
	};
	
	$scope.authCheck = function() {
		console.log('LUPCtrl.authCheck()', window.GWF_USER);
		$scope.data.authenticated = false;
		if ($scope.passesAuthCheck()) {
			$scope.passedAuthCheck();
		}
		else {
			$scope.gotoLogin();
		}
	};
	
	/**
	 * Check if a user is already authenticated.
	 * It also returns true for guestusers who chose a nick already.
	 * @return boolean
	 */
	$scope.authenticated = function() {
		var result = window.GWF_USER && window.GWF_USER.authenticated(true);
		console.log('LUPCtrl.authenticated()', result, window.GWF_USER);
		return result;
	};
	
	$scope.hasPermission = function(permission) {
		var result = window.GWF_USER && window.GWF_USER.hasPermission(permission);
//		console.log('LUPCtrl.hasPermission()', permission, result);
		return result;
	};
	
	$scope.isGuest = function() {
		var result = window.GWF_USER.isGuest();
		console.log('LUPCtrl.isGuest()', result);
		return result;
	};
	
	//
	$scope.$on('lup-inited', function(event) {
		console.log('LUPCtrl$lup-inited()', event);
		NotificationSrvc.queryUnreadNotificationCount().then(
				$scope.updateNotificationCount)['catch']($scope.catchUnknown);
		if (window.GWF_USER.isAuthed()) {
			$rootScope.updateFriendsCount();
			ChatSrvc.loadChats(window.GWF_USER.id()).then(
					$scope.updateNotificationCount)['catch']($scope.catchUnknown);
		}
	});
	
	/////////////////////////////
	// --- Async WS Events --- //
	/////////////////////////////
	$scope.$on('gws-ws-message', function(event, gwsMessage) {
		var cmd = sprintf('cmd_%04X', gwsMessage.readCmd());
		console.log('LUPCtrl.$on-gws-ws-message()', cmd, gwsMessage);
		if ($scope[cmd]) {
			$scope[cmd](gwsMessage);
			// WebsocketSrvc already enters Angular through $evalAsync(). Calling
			// $apply() here re-enters the active digest and aborts live events.
		}
		else {
			console.error('Missing command: '+cmd);
		}
	});

	$scope.cmd_0601 = function friendRequest(gwsMessage) {
		// The styled event inbox handles the message; no second native alert.
		UserSrvc.withUser(gwsMessage.read32(), true)['catch']($scope.catchUnknown);
	};
	$scope.cmd_0602 = function relationshipChanged(gwsMessage) {
		// Core Friends uses this frame for both acceptance and removal.
		var first = gwsMessage.read32(), second = gwsMessage.read32();
		[first, second].forEach(function(id) {
			UserSrvc.withUser(id, true).then(function(user) {
				if (user.isSelf()) $rootScope.updateFriendsCount();
			})['catch']($scope.catchUnknown);
		});
	};

	
	$scope.cmd_1103 = function userJoined(gwsMessage) {
		console.log('LUPCtrl.userJoined()', gwsMessage.dump());
		const time = gwsMessage.readTS();
		const room = RoomSrvc.getRoom(gwsMessage.read32());
		if (room) {
			const user = UserSrvc.getOrCreate(gwsMessage.read32());
			room.addUser(user);
			ChatSrvc.noteEvent('join', room, user, '', time);
			$rootScope.$broadcast('lup-room-presence', room, user, 'join', time);
			if (!user.isSelf()) {
				FXSrvc.play('event');
			}
		}
	};
	
	$scope.cmd_1104 = function userLeft(gwsMessage) {
		console.log('LUPCtrl.userLeft()', gwsMessage.dump());
		const time = gwsMessage.readTS();
		const room = RoomSrvc.getRoom(gwsMessage.read32());
		if (room) {
			const user = UserSrvc.getOrCreate(gwsMessage.read32());
			room.removeUser(user);
			ChatSrvc.leftRoom(room, user);
			$rootScope.$broadcast('lup-room-presence', room, user, 'part', time);
			if (!user.isSelf()) {
				FXSrvc.play('event');
			}
		}
	};
	
	$scope.cmd_1105 = function userList(gwsMessage) {
		console.log('LUPCtrl.userList()', gwsMessage.dump());
		var room = RoomSrvc.getOrCreate(gwsMessage.read32());
		// This is a complete snapshot from the server, not a delta.
		room.USERS = [];
		while (gwsMessage.hasMore()) {
			var user = UserSrvc.getOrCreate(gwsMessage.read32());
			room.addUser(user);
		}
		// A snapshot is authoritative too; it covers reconnects where the
		// individual leave frame was missed.
		if (ChatSrvc.CHATROOM && ChatSrvc.CHATROOM.id() === room.id() && !room.isSelfInRoom()) {
			ChatSrvc.leftRoom(room, window.GWF_USER);
		}
	};
	
	$scope.cmd_1106 = function userData(gwsMessage) {
		console.log('LUPCtrl.userData()', gwsMessage.dump());
		UserSrvc.gotUserMessage(gwsMessage);
	};

	$scope.cmd_1165 = function roomAdded(gwsMessage) {
		var room = RoomSrvc.parseRoomMessage(gwsMessage);
		var addRoom = function(rooms) {
			if (!Array.isArray(rooms)) {
				return;
			}
			if (!rooms.some(function(candidate) { return candidate.id() === room.id(); })) {
				rooms.push(room);
				rooms.sort(RoomSrvc.sortDistance);
			}
		};
		// Update the currently loaded nearby list. The rail itself owns following
		// pages, categories and selection.
		addRoom($scope.data.rooms);
		$rootScope.$broadcast('lup-rooms-ready', $scope.data.rooms);
	};
	
	$scope.cmd_1107 = function chatMessage(gwsMessage) {
		console.log('LUPCtrl.chatMessage()', gwsMessage.dump());
		var time = gwsMessage.read32();
		var user = UserSrvc.getOrCreate(gwsMessage.read32());
		var room = RoomSrvc.getOrCreate(gwsMessage.read32());
		room.addUser(user);
		var message = room.addMessage(time, user, room, gwsMessage.readString());
		message.effect = 'blubble';
		FXSrvc.onChat(user, room);
		$rootScope.$broadcast('lup-room-message', room, message);
	};

	$scope.cmd_1167 = function shoutMessage(gwsMessage) {
		console.log('LUPCtrl.shoutMessage()', gwsMessage.dump());
		var time = gwsMessage.read32();
		var user = UserSrvc.getOrCreate(gwsMessage.read32());
		var room = RoomSrvc.getOrCreate(gwsMessage.read32());
		var message = room.addMessage(time, user, room, gwsMessage.readString());
		message.shout = true;
		ChatSrvc.noteEvent('shout', room, user, message.text, time);
		message.effect = 'blubble';
		FXSrvc.onChat(user, room);
		$rootScope.$broadcast('lup-room-message', room, message);
	};

	$scope.cmd_1108 = function queryMessage(gwsMessage) {
		console.log('LUPCtrl.queryMessage()', gwsMessage);
		var message = ChatSrvc.loadMessage(gwsMessage);
		message.effect = 'blubble';
		ChatSrvc.receiveQuery(message);
		$rootScope.updateNotificationCount();
		FXSrvc.onQuery(message);
		$rootScope.$broadcast('lup-query-message', message);
	};
	
	$scope.cmd_1109 = function queryMessageRead(gwsMessage) {
		console.log('LUPCtrl.queryMessageRead()', gwsMessage);
		var message = ChatSrvc.parseQueryMessageRead(gwsMessage);
		$rootScope.updateNotificationCount();
	};

	$scope.cmd_1110 = function userStatusChanged(gwsMessage) {
		console.log('LUPCtrl.userStatusChanged()', gwsMessage.dump());
		var user = UserSrvc.getOrCreate(gwsMessage.read32());
		user.JSON.lup_status = gwsMessage.readString();
	};
	
	/**
	 * A single notification arrived.
	 */
	$scope.cmd_1141 = function notificationArrived(gwsMessage) {
		console.log('LUPCtrl.notificationArrived()', gwsMessage.dump());
		// Get parsed instance
		var notification = NotificationSrvc.parseNotification(gwsMessage, true);
		$scope.applyFriendCountNotification(notification);
		if (notification && notification.type() === 'join') {
			var ready = notification.resolved;
			if (ready && angular.isFunction(ready.then)) {
				ready.then($scope.showFriendArrival)['catch']($scope.catchUnknown);
			}
		}
		// Update cache
		NotificationSrvc.resort();
		// Announce via FX module
		FXSrvc.onNotification(notification);
		// Broadcast as event?
		$scope.$broadcast('lup-notification', notification);
		// Update Pöppel
		$rootScope.updateNotificationCount();
	};

	/**
	 * A user has changed their avatar.
	 */
	$scope.cmd_0401 = function avatarSet(gwsMessage) {
		console.log('LUPCtrl.avatarSet()', gwsMessage.dump());
		$scope.cmd_0402(gwsMessage);
	};

	/**
	 * A user has changed their avatar.
	 */
	$scope.cmd_0402 = function avatarUpdate(gwsMessage) {
		console.log('LUPCtrl.avatarUpdate()', gwsMessage.dump());
		// only update known users
		var user = UserSrvc.getUser(gwsMessage.read32());
		console.log('LUPCtrl.avatarUpdate()', user);
		if (user) {
			var avatarFileId = gwsMessage.read32();
			console.log('LUPCtrl.avatarUpdate()', avatarFileId);
			user.JSON.avatar_version = avatarFileId;
		}
	};
	
	/**
	 * Avatar upload
	 * XXX: Move to profile
	 */
	// LUP_CONFIG.server already ends in a slash. A second slash sends Flow to a
	// different backend URL on the local reverse proxy, so the websocket cannot
	// find the completed upload afterwards.
	$scope.data.avatarAction = window.LUP_CONFIG.server + "index.php?_mo=Avatar&_me=Upload&_ajax=1&_fmt=json&_cors=" + encodeURIComponent(window.LUP_CONFIG.cors);

	/**
	 * Hook main ctrl into window.
	 */
	window.scope = $scope;
	window.rootScope = $rootScope;
});
