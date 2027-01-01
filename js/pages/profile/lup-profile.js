"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/profile/:id', {
		templateUrl: 'js/pages/profile/lup-profile.html?v='+window.LUP_BUILD,
		controller: 'ProfileCtrl',
		params: {
			authCheck: true,
		},
	});
}).controller('ProfileCtrl', function($scope, $routeParams, $translate, $q, $timeout, $location,
	UserSrvc, LikeSrvc, FriendSrvc, GallerySrvc, CourseSrvc, CountrySrvc, TimezoneSrvc,
	ConfigSrvc, ProfileSrvc, SettingsSrvc, WebsocketSrvc, ErrorSrvc, DialogSrvc, HelpSrvc, RenderSrvc, $injector) {
	
	$scope.data.title = 'TITLE_PROFILE';
	
	$scope.LikeSrvc = LikeSrvc;
	$scope.FriendSrvc = FriendSrvc;
	$scope.CountrySrvc = CountrySrvc;
	$scope.RenderSrvc = RenderSrvc;

	// Ein Direktlink lädt die Galerie erst nach dem zugehörigen Profil.
	$scope.data.selectedTab = $routeParams.tab === 'gallery' ? 1 : 0;
	$scope.selectProfileTab = function(tab) {
		if (!$scope.data.user || $scope.$$destroyed || (tab !== 0 && tab !== 1)) return;
		$scope.data.selectedTab = tab;
		if (tab === 1) return $scope.showGallery();
		if (!$scope.data.profileInfoLoaded && !$scope.data.profileInfoLoading) return $scope.loadInformation();
	};
	$scope.profileTabKey = function(event) {
		var tab;
		switch (event.key) {
		case 'ArrowRight':
		case 'ArrowLeft': tab = 1 - $scope.data.selectedTab; break;
		case 'Home': tab = 0; break;
		case 'End': tab = 1; break;
		default: return;
		}
		event.preventDefault();
		$scope.selectProfileTab(tab);
		event.currentTarget.querySelectorAll('[role="tab"]')[tab].focus();
	};

	$scope.galleryAPI = null; // gallery handle for unitegallery
	
	$scope.data.course = {
		page: 0,
		nPages: 1,
		visits: [],
		working: false,
	};
	
	$scope.data.profile = new GDO_Profile();
	$scope.data.profileGroups = [];
	$scope.data.profileStatus = '';
	$scope.data.profileInfoLoading = false;
	$scope.data.profileInfoLoaded = false;
	$scope.data.profileInfoError = false;
	// Gallery data belongs to one profile. Keeping it while the user switches
	// tabs prevents an empty-grid flash and needless websocket round trips.
	$scope.data.galleryLoadedFor = null;
	$scope.data.galleryImages = [];
	$scope.data.galleryReady = false;
	$scope.data.galleryLoading = false;
	$scope.data.galleryReloadAfterLoad = false;
	$scope.data.galleryError = null;
	$scope.data.gallery = null;
	$scope.data.galleryRequest = null;
	$scope.data.user = null;
	// Both initial events can arrive for the same route. A new controller
	// gets its own guard, so revisiting a profile still fetches fresh data.
	var initialized = false;
	$scope.init = function() {
		if ($scope.data.authenticated && !initialized) {
			initialized = true;
			$scope.data.ownUser = window.GWF_USER;
			// Do not request the optional timezone catalogue on profile entry. The
			// legacy Date endpoint can stall and its global HTTP loader would hide
			// an otherwise fully usable profile.
			return UserSrvc.withUser($routeParams.id, true).then($scope.loadedUser, function(error) {
				if (!$scope.$$destroyed) {
					initialized = false;
					return ErrorSrvc.websocketError(error);
				}
			})['catch']($scope.catchUnknown);
		}
	};
	
	$scope.loadedUser = function(user) {
		if ($scope.$$destroyed || String(user.id()) !== String($routeParams.id)) { return; }
		console.log('ProfileCtrl.loadedUser()', user);
		if ($scope.data.user !== user) {
			$scope.data.galleryRequest = null;
			$scope.data.galleryLoading = false;
			$scope.data.galleryReloadAfterLoad = false;
			$scope.data.galleryError = null;
			$scope.data.gallery = null;
			$scope.data.galleryAction = null;
			$scope.data.galleryLoadedFor = null;
			$scope.data.galleryImages = [];
			$scope.data.galleryReady = false;
		}
		$scope.data.user = user;
		$scope.data.profileGroups = [];
		$scope.data.profileStatus = '';
		$scope.data.profileInfoLoaded = false;
		$scope.data.profile = new GDO_Profile();
		// The legacy help-read websocket command can reject on newer backends and
		// surface an unhelpful "undefined" dialog. Profile loading must not depend
		// on this optional onboarding hint.
		if ($scope.data.selectedTab === 1 && (user.isMember() || user.isSelf())) {
			// Status and visibility belong to the profile response, including
			// on a gallery deep link. A slow profile must not block photos.
			$scope.loadInformation();
			return $scope.showGallery();
		}
		$scope.data.selectedTab = 0;
		return $scope.loadInformation();
	};

	$scope.showHelp = function() {
		console.log('ProfileCtrl.showHelp()');
		if ($scope.data.user.isSelf()) {
			HelpSrvc.showHelp('own_profile', $translate.instant('HELP_OWN_PROFILE'));
		} else {
			HelpSrvc.showHelp('other_profile', $translate.instant('HELP_OTHER_PROFILE'));
		}
	};

	$scope.openQuery = function(user) {
		console.log('ProfileCtrl.openQuery()', user);
		$scope.gotoQuery(user);
	};

	$scope.openProfileSettings = function(event, field) {
		if (event) {
			event.preventDefault();
			event.stopPropagation();
		}
		// Use the local route directly. The generic delayed navigation can be
		// swallowed by the surrounding legacy list item on this profile view.
		SettingsSrvc.focusField = field === 'lup_status' ? field : 'about_me';
		$location.path('/settings');
	};

	// LikeSrvc behandelt auch Fehler intern. Nur ein tatsächlich gestiegener
	// Profilzähler darf den Doppelpuls auslösen, nie die bloße Promise-Auflösung.
	$scope.data.profileUpWorking = false;
	$scope.tapProfileHeart = function() {
		var user = $scope.data.user;
		if (user) { return user.isSelf() ? $scope.profileOpenUps() : $scope.profilePullUp(); }
	};
	$scope.profilePullUp = function() {
		var user = $scope.data.user;
		if (!user || $scope.data.profileUpWorking) {
			return;
		}
		if (user.isSelf()) {
			var selfUpHintKey = 'lup-profile-self-up-hint-v2';
			var seen = false;
			try { seen = window.localStorage.getItem(selfUpHintKey) === '1'; } catch (e) {}
			if (!seen) {
				try { window.localStorage.setItem(selfUpHintKey, '1'); } catch (e) {}
				return DialogSrvc.confirm('js/pages/profile/lup-profile-up-info.html', {})['catch'](angular.noop);
			}
			return;
		}
		$scope.data.profileUpWorking = true;
		var before = Number(user.likes());
		var stop = $scope.$watch(function() { return Number(user.likes()); }, function(total) {
			if (total <= before || !Number.isFinite(total) || $scope.data.user !== user) { return; }
			stop();
			$scope.profileHeartPulse = true;
			$timeout(function() { $scope.profileHeartPulse = false; }, 620);
		});
		return LikeSrvc.likeUser(user).finally(function() {
			// Das Profil wird vom Dienst erst nach der Up-Antwort nachgeladen.
			$timeout(stop, 3000, false);
			$timeout(function() {
				if (!$scope.$$destroyed) { $scope.data.profileUpWorking = false; }
			}, 640);
		})['catch']($scope.catchUnknown);
	};
	$scope.profilePullLocations = function() { return $scope.gotoUserCourse($scope.data.user); };
	$scope.profilePullFriends = function() {
		return $scope.openFriendMenu();
	};
	$scope.profilePullCuddles = function() { return $scope.gotoUserCuddles($scope.data.user); };
	$scope.profilePullMessage = function() { return $scope.openQuery($scope.data.user); };
	$scope.profileFriendActionKey = function() {
		var user = $scope.data.user;
		if (!user || user.isSelf()) {
			return 'TITLE_FRIENDS';
		}
		if (user.isFriend()) {
			return 'PROFILE_ACTION_FRIENDS';
		}
		if (user.JSON.relation_incoming) return 'PROFILE_ACTION_ACCEPT_FRIEND_REQUEST';
		return user.JSON.relation_pending ? 'PROFILE_ACTION_FRIEND_PENDING' : 'PROFILE_ACTION_ADD_FRIEND';
	};
	$scope.profileFriendActionIcon = function() {
		var user = $scope.data.user;
		if (!user || user.isSelf() || user.isFriend()) {
			return 'groups';
		}
		return user.JSON.relation_pending ? 'hourglass_top' : 'person_add_alt_1';
	};
	// A short tap remains navigation. Pulling is the deliberate gesture; it can
	// perform a distinct action (the Up) without hiding any profile overview.
	$scope.profileOpenLocations = function() { return $scope.gotoUserCourse($scope.data.user); };
	$scope.profileOpenUps = function() { return $scope.gotoLikes($scope.data.user); };
	$scope.profileOpenFriends = function() {
		return $scope.openFriendMenu();
	};
	$scope.openFriendMenu = function() {
		var user = $scope.data.user;
		if (!user) { return; }
		// On your own profile the friends statistic has exactly one safe meaning:
		// open your own friend list. Do not put an unnecessary menu in front of it.
		if (user.isSelf()) {
			return $scope.gotoFriends(user);
		}
		var ownUser = $scope.data.ownUser;
		var available = !!(ownUser && ownUser.isAuthed() && !user.isPreview);
		var data = {
			user: user,
			canManage: available && !user.isSelf(),
			isSelf: user.isSelf(),
			isFriend: user.isFriend(),
			outgoing: !user.isFriend() && !user.JSON.relation_incoming && !!user.JSON.relation_pending,
			incoming: !user.isFriend() && !!user.JSON.relation_incoming,
			// The dialog renders this state instead of making the visitor discover
			// a private list through a failing navigation attempt.
			friendsListState: 'checking',
		};
		FriendSrvc.isFriendListAllowed(user).then(function() {
			data.friendsListState = 'available';
		}, function() {
			data.friendsListState = 'private';
		});
		return DialogSrvc.menu('js/pages/profile/lup-profile-friends-dialog.html', data).then(function(action) {
			if (action !== 'view') {
				if (FriendSrvc.busy && FriendSrvc.busy[user.id()]) return;
				if (action === 'remove' && !user.isFriend()) return;
				if (action !== 'remove' && user.isFriend()) return;
				if ((action === 'accept' || action === 'deny') && !user.JSON.relation_incoming) return;
				if (action === 'cancel' && (user.JSON.relation_incoming || !user.JSON.relation_pending)) return;
			}
			switch (action) {
			case 'view': return $scope.gotoUserFriends(user, true);
			case 'request':
				// The dialog can remain open while a relation update arrives. Re-check
				// the live relation so a stale tap can never send a second request or
				// request someone who is already a friend.
				if (user.isFriend() || user.JSON.relation_pending || user.JSON.relation_incoming) {
					return;
				}
				return FriendSrvc.addFriend(user);
			case 'cancel': return FriendSrvc.cancelFriendRequest(user);
			case 'accept': return FriendSrvc.acceptFriendRequest(user);
			case 'deny': return FriendSrvc.denyFriendRequest(user);
			case 'remove': return FriendSrvc.removeFriend(user);
			}
		}, angular.noop)['catch']($scope.catchUnknown);
	};
	$scope.profileOpenCuddles = function() { return $scope.gotoUserCuddles($scope.data.user); };
	$scope.profileOpenMessage = function() { return $scope.openQuery($scope.data.user); };
	
	///////////////////
	// Avatar Upload //
	///////////////////
	$scope.canUploadProfile = function() {
		// The rendered profile, not merely the signed-in account, decides whether
		// an upload control may exist. Otherwise a foreign profile could briefly
		// expose the current user's Flow uploader while the route is changing.
		let profileUser = $scope.data.user;
		let ownUser = $scope.data.ownUser;
		if (!profileUser || !ownUser || !profileUser.isSelf() || profileUser.id() !== ownUser.id()) {
			return false;
		}
		if ( (!ConfigSrvc.guestAvatars()) && (ownUser.isGuest()) ) {
			return false;
		}
		return true;
	};
	
	$scope.clickAvatarError = function() {
		if ($scope.data.user && $scope.data.user.isSelf() && $scope.data.ownUser && $scope.data.ownUser.isGuest()) {
			ErrorSrvc.showMessage($translate.instant('err_no_guest_avatar'), $translate.instant('TITLE_PROFILE'));
		}
	};
	
	$scope.onFileUploaded = function($file, $flow, $msg) {
		console.log('ProfileCtrl.onFileUploaded()', $file, $flow, $msg);
		if (!$scope.canUploadProfile()) {
			$flow.removeFile($file);
			return $q.reject($translate.instant('ERR_OWN_AVATAR_ONLY'));
		}
		return $scope.sendAvatarUploadCommand($file.uniqueIdentifier).then(function(response) {
			$flow.removeFile($file);
			return $scope.avatarUploadSuccess(response);
			}, $scope.avatarUploadFailure)['catch']($scope.catchUnknown);
	};

	$scope.sendAvatarUploadCommand = function(flowIdentifier) {
		console.log('ProfileCtrl.sendAvatarUploadCommand()');
		if (!$scope.canUploadProfile()) {
			return $q.reject($translate.instant('ERR_OWN_AVATAR_ONLY'));
		}
		var gwsMessage = new GWS_Message().cmd(0x0402).sync() // Upload Form
		gwsMessage.writeString(flowIdentifier || '');
		return WebsocketSrvc.sendBinary(gwsMessage);
	};

	$scope.avatarUploadSuccess = function() {
		console.log('ProfileCtrl.avatarUploadSuccess()');
	};

	$scope.avatarUploadFailure = function(response) {
		console.log('ProfileCtrl.avatarUploadFailure()', response);
		return ErrorSrvc.websocketError(response);
	};

	////////////////////
	// --- QRCode --- //
	////////////////////
	$scope.showQRCode = function() {
		// A Cuddle is bound to two users and the UTC day, not to a room. The profile
		// is the deliberate place where its owner chooses to show the short-lived QR.
		var url = LUP_CONFIG.server + 'index.php?_mo=LinkUUp&_me=QRForCuddle';
		return DialogSrvc.confirm('js/pages/profile/lup-profile-cuddles-dialog.html', {url: url});
	}

	/////////////////////////
	// --- Information --- //
	/////////////////////////
	var informationRequest = 0;
	$scope.loadInformation = function() {
		console.log('ProfileCtrl.loadInformation()');
		var owner = $scope.data.user;
		if (!owner || $scope.$$destroyed) { return; }
		// Adjacent routes share data. A late reply must never populate the
		// next portrait, even when the same profile was reopened.
		var request = ++informationRequest;
		function current() {
			return !$scope.$$destroyed && request === informationRequest && $scope.data.user === owner;
		}
		$scope.data.profileInfoLoading = true;
		$scope.data.profileInfoError = false;
		return ProfileSrvc.withProfile(owner).then(function(profile) {
			if (!current()) return;
			if (!profile) { $scope.data.profileInfoError = true; return; }
			$scope.loadedInformation(profile);
			$scope.data.profileInfoLoaded = true;
		}, function() {
			if (current()) $scope.data.profileInfoError = true;
		})['finally'](function() {
			if (current()) $scope.data.profileInfoLoading = false;
		})['catch']($scope.catchUnknown);
	};
	// The settings endpoint and the profile websocket are separate requests.
	// During a backend rollout the websocket can still return an older field
	// frame, even though AjaxSettings already contains the owner's saved story.
	// Use that value only for the signed-in owner's own card; visitors continue
	// to see exactly the server-filtered profile response.
	$scope.ownSettingSnapshot = function(key, setting) {
		var candidate = setting && setting.name === key ? setting : null;
		if (!candidate) {
			var cache = SettingsSrvc.CACHE;
			if (!cache) { return {present: false}; }
			for (var moduleName in cache) {
				if (cache[moduleName] && cache[moduleName][key]) {
					candidate = cache[moduleName][key];
					break;
				}
			}
		}
		if (!candidate) { return {present: false}; }
		var options = candidate.options || {};
		if (Object.prototype.hasOwnProperty.call(options, 'var') && options.var !== undefined && options.var !== null) {
			return {present: true, value: options.var};
		}
		if (Object.prototype.hasOwnProperty.call(options, 'selected') && options.selected !== undefined && options.selected !== null) {
			return {present: true, value: options.selected};
		}
		// Keep an explicitly empty field meaningful: clearing the textarea should
		// bring back the translated placeholder instead of leaving stale text.
		if (Object.prototype.hasOwnProperty.call(options, 'var') || Object.prototype.hasOwnProperty.call(options, 'selected')) {
			return {present: true, value: ''};
		}
		if (Object.prototype.hasOwnProperty.call(candidate, 'value')) {
			return {present: true, value: candidate.value};
		}
		return {present: false};
	};

	$scope.syncOwnProfileAbout = function(profile, setting) {
		if (!profile || !$scope.data.user || !$scope.data.user.isSelf()) {
			return;
		}
		var snapshot = $scope.ownSettingSnapshot('about_me', setting);
		if (!snapshot.present) { return; }
		var value = snapshot.value;
		// A textarea is scalar, but older renderers may wrap a select-like value.
		// Unwrap those shapes without turning a missing value into the string
		// "undefined" (an empty string is intentional and restores the hint).
		if (value && typeof value === 'object') {
			if (typeof value.id === 'function') { value = value.id(); }
			else if (value.id !== undefined) { value = value.id; }
			else if (value.value !== undefined) { value = value.value; }
			else if (value.key !== undefined) { value = value.key; }
		}
		profile.JSON = profile.JSON || {};
		profile.JSON.about_me = value === undefined || value === null ? '' : value;
		if (profile.ERRORS) { delete profile.ERRORS.about_me; }
		if (profile.EMPTY) { delete profile.EMPTY.about_me; }
	};

	$scope.loadedInformation = function(profile) {
		console.log('ProfileCtrl.loadedInformation()', profile);
		if (!profile) {
			return;
		}
		$scope.data.profile = profile;
		$scope.syncOwnProfileAbout(profile);
		// The colour belongs to the profile response because its visibility is
		// user-controlled. Keep a display-only copy on the cached user for the
		// header badge; it grants no privilege and is never sent back to GWS.
		if ($scope.data.user) {
			$scope.data.user.update({profile_color: (profile.JSON || {}).color || ''});
		}
		$scope.rebuildProfileGroups();
		// Profile values and their human labels arrive through two independent
		// endpoints. If the settings catalogue was still loading, the old code
		// rendered anonymous/empty cards and never revisited them.
		if (!SettingsSrvc.CACHE) {
			SettingsSrvc.withConfig().then(function() {
				if ($scope.$$destroyed || $scope.data.profile !== profile) { return; }
				$scope.syncOwnProfileAbout(profile);
				$scope.rebuildProfileGroups();
			}, angular.noop)['catch']($scope.catchUnknown);
		}
	};

	$scope.rebuildProfileGroups = function() {
		$scope.data.profileStatus = $scope.visibleProfileStatus($scope.data.profile);
		$scope.data.profileGroups = $scope.buildProfileGroups($scope.data.profile);
	};

	// Visitors only get server-filtered profile text, never cached account values.
	$scope.visibleProfileStatus = function(profile) {
		var user = $scope.data.user;
		if (!user || !profile || (profile.ERRORS || {}).lup_status) return '';
		var own = user.isSelf();
		var acl = (profile.ACL || {}).lup_status;
		if (!own && (!profile.canGloballySee() || acl === 'acl_noone' || acl === 'acl_hidden')) return '';
		var saved = own && $scope.ownSettingSnapshot('lup_status');
		var value = saved && saved.present ? saved.value :
			((profile.EMPTY || {}).lup_status ? '' : (profile.JSON || {}).lup_status);
		return typeof value === 'string' ? value.trim() : '';
	};

	$scope.profileFieldVisibility = function(field) {
		if (!field || field.private || field.acl === 'acl_noone' || field.acl === 'acl_hidden') {
			return 'private';
		}
		if (field.acl === 'acl_friends' || field.acl === 'acl_friend_friends') {
			return 'friends';
		}
		if (field.acl === 'acl_members') {
			return 'members';
		}
		// Existing installations sometimes have no per-field ACL in old profile
		// frames. Those values are already server-approved, so treat them as the
		// open state rather than showing a false private indicator.
		return 'public';
	};

	$scope.profileFieldVisibilityLabel = function(field) {
		var visibility = field && field.visibility || 'public';
		return {
			public: 'PROFILE_VISIBILITY_PUBLIC',
			members: 'PROFILE_VISIBILITY_MEMBERS',
			friends: 'PROFILE_VISIBILITY_FRIENDS',
			private: 'PROFILE_FIELD_PRIVATE',
		}[visibility] || 'PROFILE_VISIBILITY_PUBLIC';
	};

	$scope.$on('lup-profile-setting-saved', function(event, setting) {
		// Only the signed-in person's profile can be affected by Settings. Reload
		// its server-filtered public data so privacy changes are reflected too.
		if ($scope.data.user && $scope.data.user.isSelf() && setting) {
			$scope.syncOwnProfileAbout($scope.data.profile, setting);
			$scope.rebuildProfileGroups();
			$scope.loadInformation();
		}
	});

	$scope.moduleLabel = function(module) {
		return 'module_' + String(module).toLowerCase();
	};

	$scope.profileRole = function(user) {
		if (!user) { return 'PROFILE_ROLE_MEMBER'; }
		if (user.JSON.lup_role) { return user.JSON.lup_role; }
		if (user.isVIP()) { return 'PROFILE_ROLE_VIP'; }
		return user.isGuest() ? 'PROFILE_ROLE_GUEST' : 'PROFILE_ROLE_MEMBER';
	};

	$scope.profileRoleStyle = function(user) {
		var color = user && user.JSON && user.JSON.profile_color;
		return color ? {backgroundColor: color, borderColor: color} : {};
	};

	$scope.buildProfileGroups = function(profile) {
		if (!profile) {
			return [];
		}
		/* “About me” is a public profile, not a mirror of account settings.
		 * Privacy rules, activity preferences and friendship policies belong in
		 * Settings.  Only voluntary, person-facing facts are useful to a visitor. */
		var profileSections = {
			User: {label: 'PROFILE_SECTION_BASICS', sort: 10, fields: ['gender', 'country_of_origin', 'color']},
			// Status has its own visibility-checked line above the actions.
			LinkUUp: {label: 'PROFILE_SECTION_LOCAL', sort: 20, fields: ['lup_state', 'lup_city']},
			About: {label: 'PROFILE_SECTION_ABOUT', sort: 30, fields: [
				'lup_eyecolor', 'lup_height', 'lup_interest', 'lup_sexo',
				'lup_has_pet', 'lup_drinks', 'lup_smokes', 'lup_sporty', 'lup_religion'
			]},
		};
		var fieldOrder = {};
		Object.keys(profileSections).forEach(function(section) {
			profileSections[section].fields.forEach(function(key, index) {
				fieldOrder[key] = {section: section, sort: index};
			});
		});
		var groups = {};
		var profileLabels = {
			gender: 'SETTING_LABEL_GENDER', country_of_origin: 'country_of_origin', color: 'SETTING_LABEL_PROFILE_COLOUR',
			lup_state: 'SETTING_LABEL_STATE', lup_city: 'SETTING_LABEL_CITY',
			lup_eyecolor: 'SETTING_LABEL_EYE_COLOR', lup_height: 'SETTING_LABEL_HEIGHT',
			lup_interest: 'SETTING_LABEL_INTEREST', lup_sexo: 'SETTING_LABEL_ORIENTATION',
			lup_has_pet: 'SETTING_LABEL_PET', lup_drinks: 'SETTING_LABEL_DRINKS',
			lup_smokes: 'SETTING_LABEL_SMOKES', lup_sporty: 'SETTING_LABEL_SPORT',
			lup_religion: 'SETTING_LABEL_RELIGION'
		};
		var cache = SettingsSrvc.CACHE || {};
		var ownId = window.GWF_USER && window.GWF_USER.id ? window.GWF_USER.id() : null;
		var profileId = $scope.data.user && $scope.data.user.id ? $scope.data.user.id() : null;
		var isOwnProfile = !!($scope.data.user && $scope.data.user.isSelf && $scope.data.user.isSelf());
		isOwnProfile = isOwnProfile || (ownId !== null && profileId !== null && String(ownId) === String(profileId));
		// A fresh profile response is normally a GDO_Profile, but the HTTP
		// settings refresh can briefly hand us its plain transport object first.
		// Missing metadata means "not explicitly empty", not a fatal profile.
		var empty = profile.EMPTY || {};
		var missingFactValue = function(value) {
			return value === undefined || value === null || value === '' || value === '0' || value === 0;
		};
		for (var module in cache) {
			for (var key in cache[module]) {
				var setting = cache[module][key];
				var placement = fieldOrder[key];
				if (!placement || !setting) {
					continue;
				}
				// Keep canonical field positions stable. Empty/denied values are
				// blank and unlit after the final server-visibility check below.
				var value = (profile.JSON || {})[key];
				// Basic account fields are part of the user payload, not the profile
				// payload. Use them for both the owner and permitted visitor views.
				if ((value === undefined || value === null || value === '') && $scope.data.user) {
					if (key === 'gender' && $scope.data.user.gender) {
						value = $scope.data.user.gender();
					}
					if (key === 'country_of_origin' && $scope.data.user.countryId) {
						value = $scope.data.user.countryId();
					}
					if ((value === undefined || value === null || value === '') && $scope.data.user.JSON) {
						value = $scope.data.user.JSON[key];
					}
				}
				// Older profile frames omit some optional facts; ProfileSrvc fills
				// their enums with 0. That placeholder must not mask the owner's
				// saved setting. Visitors never use this private settings fallback.
				if (isOwnProfile && missingFactValue(value) && setting.options) {
					value = setting.options.var !== undefined && setting.options.var !== null ? setting.options.var : setting.options.selected;
					if (value && typeof value === 'object') { value = typeof value.id === 'function' ? value.id() : (value.id !== undefined ? value.id : (value.value !== undefined ? value.value : value.key)); }
				}
				if (isOwnProfile && missingFactValue(value) && setting.value !== undefined && setting.value !== null) {
					value = setting.value;
					if (value && typeof value === 'object') { value = typeof value.id === 'function' ? value.id() : (value.id !== undefined ? value.id : (value.value !== undefined ? value.value : value.key)); }
				}
				// Do not turn an absent optional enum (often represented as 0 by a
				// legacy endpoint) into an empty profile card.
				var hasValue = !missingFactValue(value);
				var error = (profile.ERRORS || {})[key];
				// Denials override every display fallback, including owner settings.
				var isPrivateForOwner = !!error && isOwnProfile;
				var section = profileSections[placement.section];
				groups[placement.section] = groups[placement.section] || {
					module: placement.section,
					label: section.label,
					sort: section.sort,
					fields: [],
				};
				groups[placement.section].fields.push({
					key: key,
					sort: placement.sort,
					setting: setting,
					label: profileLabels[key] || setting.label || key,
					value: value,
					error: error,
					empty: !hasValue && !isPrivateForOwner,
					private: isPrivateForOwner,
					// This is the target user's stored ACL relation from GWS_Profile,
					// not the module default carried by SettingsSrvc.CACHE.
					acl: (profile.ACL || {})[key],
					visibility: $scope.profileFieldVisibility({
						acl: (profile.ACL || {})[key],
						private: isPrivateForOwner,
					}),
				});
			}
		}
		// A rolling backend can temporarily return a reduced settings catalogue.
		// For the owner, keep the insight complete by adding only the already
		// approved profile fields from fieldOrder; visitors never receive this
		// fallback and therefore cannot gain visibility through it.
		if (isOwnProfile) {
			var known = {};
			Object.keys(groups).forEach(function(module) {
				groups[module].fields.forEach(function(field) { known[field.key] = true; });
			});
			Object.keys(fieldOrder).forEach(function(key) {
				if (known[key]) { return; }
				var placement = fieldOrder[key];
				var fallbackSetting = SettingsSrvc.setting(key) || {type: key === 'country_of_origin' ? 'GDO\\Country\\GDT_Country' : 'GDO\\Core\\GDT_String'};
				var value = (profile.JSON || {})[key];
				if ((value === undefined || value === null || value === '') && $scope.data.user) {
					if (key === 'gender' && $scope.data.user.gender) { value = $scope.data.user.gender(); }
					if (key === 'country_of_origin' && $scope.data.user.countryId) { value = $scope.data.user.countryId(); }
					if ((value === undefined || value === null || value === '') && $scope.data.user.JSON) { value = $scope.data.user.JSON[key]; }
				}
				if (missingFactValue(value) && fallbackSetting.options) {
					value = fallbackSetting.options.var !== undefined && fallbackSetting.options.var !== null ? fallbackSetting.options.var : fallbackSetting.options.selected;
					if (value && typeof value === 'object') { value = typeof value.id === 'function' ? value.id() : (value.id !== undefined ? value.id : (value.value !== undefined ? value.value : value.key)); }
				}
				if (missingFactValue(value) && fallbackSetting.value !== undefined && fallbackSetting.value !== null) {
					value = fallbackSetting.value;
					if (value && typeof value === 'object') { value = typeof value.id === 'function' ? value.id() : (value.id !== undefined ? value.id : (value.value !== undefined ? value.value : value.key)); }
				}
				groups[placement.section] = groups[placement.section] || {module: placement.section, label: profileSections[placement.section].label, sort: profileSections[placement.section].sort, fields: []};
				groups[placement.section].fields.push({key: key, sort: placement.sort, setting: fallbackSetting, label: profileLabels[key] || key, value: value, error: null, empty: missingFactValue(value), private: false, acl: null, visibility: 'private'});
			});
		}
		var result = Object.keys(groups).map(function(module) { return groups[module]; }).sort(function(a, b) {
			return a.sort - b.sort || a.module.localeCompare(b.module);
		});
		result.forEach(function(group) {
			group.fields.forEach(function(field) {
				field.acl = (profile.ACL || {})[field.key];
				field.error = (profile.ERRORS || {})[field.key];
				field.empty = field.empty || !!empty[field.key] ||
					(field.key === 'gender' && field.value === 'no_gender') ||
					(field.key === 'country_of_origin' && String(field.value).toLowerCase() === 'zz');
				// The stored ACL restricts visitors, not the owner's own view.
				// Explicit server denials still take precedence for every viewer.
				field.private = !!field.error || (!isOwnProfile &&
					(field.acl === 'acl_noone' || field.acl === 'acl_hidden'));
				field.visible = !field.private && !field.empty;
				// Hidden/absent fields share the same unlit state. Never retain their
				// values in the view model or recover them from account settings.
				if (!field.visible) field.value = undefined;
				if (field.key === 'color' && field.visible && typeof field.value === 'string' && /^#[a-f0-9]{6}$/i.test(field.value)) {
					field.swatch = field.value;
				}
			});
			group.fields.sort(function(a, b) { return a.sort - b.sort; });
		});
		return result;
	};

	$scope.renderProfileSetting = function(field) {
		if (!field || !field.visible) return '';
		var value = field.value;
		// Account basics are transported with GWF_User, while optional profile
		// facts arrive in GDO_Profile. Keep the insight view consistent when the
		// two payloads are delivered separately.
		if ((value === undefined || value === null || value === '') && $scope.data.user) {
			if (field.key === 'gender' && $scope.data.user.gender) {
				value = $scope.data.user.gender();
			}
			if (field.key === 'country_of_origin' && $scope.data.user.countryId) {
				value = $scope.data.user.countryId();
			}
		}
		if (field.key === 'gender' && (value === 'female' || value === 'male')) return window.t(value);
		if (field.key === 'lup_height' && value !== undefined && value !== null && value !== '') {
			var meters = Number(value);
			if (Number.isFinite(meters) && meters > 0) {
				return Math.round(meters * 100) + ' cm';
			}
		}
		if (field.key === 'lup_smokes') {
			var smokeValues = ['lup_smokes_yes', 'lup_smokes_no_care', 'lup_smokes_no', 'lup_smokes_no_way'];
			if (typeof value === 'number') { value = smokeValues[value - 1] || value; }
			if (typeof value === 'string' && value.indexOf('lup_smokes_') === 0) { return window.t(value); }
		}
		if (field.key === 'lup_religion') {
			var religionValues = ['religion_christian', 'religion_muslim', 'religion_jewish', 'religion_egyptian', 'religion_hindi', 'religion_romanian', 'religion_vikings', 'religion_buddhism', 'religion_atheist', 'religion_other'];
			if (typeof value === 'number') { value = religionValues[value - 1] || value; }
			if (typeof value === 'string' && value.indexOf('religion_') === 0) {
				var religionLabel = window.t(value);
				return religionLabel && religionLabel !== value ? religionLabel : value;
			}
		}
		if (field.key === 'lup_eyecolor' && typeof value === 'string' && value.indexOf('lup_eyecolor_') === 0) {
			return window.t(value);
		}
		if (typeof value === 'string' && /^(pet_|religion_|amber$|green$|green_brown$|gray$|blue$|light_brown$|light_blue$|blue_green$)/.test(value)) {
			var translatedValue = window.t(value);
			return translatedValue && translatedValue !== value ? translatedValue : value;
		}
		if (field.key === 'country_of_origin' && value) {
			var countryCode = String(value).toUpperCase();
			var countryTitle = window.t('country_' + countryCode);
			// Do not expose an unresolved translation key or a broken sprite cell.
			return countryTitle && countryTitle.indexOf('country_') !== 0 ? countryTitle : countryCode;
		}
		var rendered = RenderSrvc.renderClass(field.setting, value);
		return rendered === undefined || rendered === null || rendered === '' ? value : rendered;
	};

	$scope.profileFieldIcon = function(key) {
		var icons = {
			gender: 'person_outline',
			country_of_origin: 'public',
			color: 'color_lens',
			lup_state: 'explore',
			lup_city: 'location_city',
			lup_eyecolor: 'visibility',
			lup_height: 'height',
			lup_interest: 'auto_awesome',
			lup_sexo: 'favorite_outline',
			lup_has_pet: 'pets',
			lup_drinks: 'local_bar',
			lup_smokes: 'smoke_free',
			lup_sporty: 'directions_run',
			lup_religion: 'self_improvement'
		};
		return icons[key] || 'tune';
	};

	// A profile fact has one stable visual family wherever it appears. The same
	// tone drives its icon and its quiet underline, so the eye can recognise a
	// kind of information without adding another explanatory badge.
	$scope.profileFieldTone = function(key) {
		var tones = {
			gender: 'sky', country_of_origin: 'teal', color: 'violet',
			lup_state: 'teal', lup_city: 'blue',
			lup_eyecolor: 'ice', lup_height: 'blue', lup_interest: 'violet',
			lup_sexo: 'rose', lup_has_pet: 'amber', lup_drinks: 'gold',
			lup_smokes: 'coral', lup_sporty: 'mint', lup_religion: 'lilac'
		};
		return tones[key] || 'sky';
	};

	$scope.countryURL = function(user) {
		return CountrySrvc.countryURL(user.countryId());
	};

	////////////////////
	// --- Course --- //
	////////////////////
	$scope.showCourse = function() {
		console.log('ProfileCtrl.showCourse()');
		HelpSrvc.showHelp('profile_course', $translate.instant('HELP_COURSE'));
		$scope.data.course.page = 0;
		$scope.data.course.nPages = 1;
		$scope.data.course.visits = [];
		$scope.showNextCoursePage();
	};
	
	$scope.showNextCoursePage = function() {
		console.log('ProfileCtrl.showNextCoursePage()', $scope.data.course.page+1);
		if ( (!$scope.data.course.working) &&
			 ($scope.data.user) &&
			 ($scope.data.course.page < $scope.data.course.nPages) ) {
			$scope.data.course.working = true;
			CourseSrvc.getCourse($scope.data.user).then(
				$scope.gotCourse,
				function(error) {
					$scope.data.course.working = false;
					return ErrorSrvc.websocketMaybeJSONError(error);
				})['catch']($scope.catchUnknown);
		}
	};
	
	$scope.gotCourse = function(gwsMessage) {
		console.log('ProfileCtrl.gotCourse()', gwsMessage);
		var visits = [];
		// 0x1160 returns room id, number of visits and last visit timestamp.
		// The old profile code expected an unrelated paginated HTTP response,
		// so it discarded the persisted websocket data after every reload.
		// 0x1160 can carry an empty legacy tail. A visit always contains three
		// uint32 values, so never begin parsing unless the full record is present.
		while (gwsMessage.LENGTH - gwsMessage.INDEX >= 12) {
			var roomId = gwsMessage.read32();
			var count = gwsMessage.read32();
			var lastVisit = gwsMessage.read32();
			visits.push(new LUPRoomVisit({
				visit_id: 'room-' + roomId,
				visit_user: $scope.data.user.id(),
				visit_room: roomId,
				visit_at: lastVisit,
				visit_count: count,
			}));
		}
		if (gwsMessage.hasMore()) {
			console.warn('Ignoring incomplete profile-course payload tail.');
		}
		$scope.data.course.page = 1;
		$scope.data.course.nPages = 1;
		$scope.data.course.visits = visits;
		$scope.data.course.working = false;
	};
	
	/////////////////////
	// --- Gallery --- //
	/////////////////////
	$scope.data.galleryAction = window.LUP_CONFIG.server + "index.php?_mo=Gallery&_me=Crud&_ajax=1&_fmt=json&_cors=" + encodeURIComponent(window.LUP_CONFIG.cors);
	
	$scope.showGallery = function(forceReload) {
		console.log('GalleryCtrl.showGallery()');
		var owner = $scope.data.user;
		if (!owner || $scope.$$destroyed) { return; }
		function current() { return !$scope.$$destroyed && $scope.data.user === owner; }
		if ($scope.data.galleryLoading) {
			// An upload can finish while the initial gallery request is still in
			// flight. Remember the refresh instead of returning stale image data.
			if (forceReload) {
				$scope.data.galleryReloadAfterLoad = true;
			}
			return $scope.data.galleryRequest;
		}
		if (!forceReload && !$scope.data.galleryError &&
			$scope.data.galleryLoadedFor === $scope.data.user.id()) {
			return $q.when($scope.data.galleryImages);
		}
		$scope.data.galleryLoading = true;
		$scope.data.galleryError = undefined;
		// Keep the last rendered image grid visible until the replacement data is
		// ready. Clearing it here made tab changes visibly stutter on phones.
		$scope.data.galleryRequest = GallerySrvc.withGalleryForUser(owner).
			then(function(gallery) { if (current()) { $scope.withGallery(gallery); } },
				function(error) { if (current()) { $scope.galleryError(error); } }).
			finally(function() {
				if (!current()) { return; }
				$scope.data.galleryLoading = false;
				$scope.data.galleryRequest = null;
				if ($scope.data.galleryReloadAfterLoad) {
					$scope.data.galleryReloadAfterLoad = false;
					// Run this in the next digest turn so the finished request cannot
					// be mistaken for the reload request.
					$timeout(function() {
						if (current()) { $scope.showGallery(true); }
					}, 0, false);
				}
			});
		return $scope.data.galleryRequest;
	};
	
	$scope.galleryError = function(response) {
		console.log('GalleryCtrl.galleryError()', response);
		$scope.data.galleryError = response || true;
	};

	$scope.withGallery = function(gallery) {
		console.log('GalleryCtrl.withGallery()', gallery);
		if (!gallery || typeof gallery.id !== 'function' || !(Number(gallery.id()) > 0) || !Array.isArray(gallery.IMAGES)) {
			$scope.galleryError(true);
			return;
		}
		// Flow uploads must target the persisted gallery, otherwise the file
		// reaches the server without being attached to this user's gallery.
		$scope.data.galleryAction = window.LUP_CONFIG.server + "index.php?_mo=Gallery&_me=Crud&id=" +
			encodeURIComponent(gallery.id()) + "&edit=1&_ajax=1&_fmt=json&_cors=" +
			encodeURIComponent(window.LUP_CONFIG.cors);
		$scope.data.galleryReady = !!gallery.id();
		$scope.data.gallery = gallery;
		// Keep the gallery image objects intact. Besides their display URLs,
		// they carry the file id required by the delete command.
		$scope.data.galleryImages = gallery.IMAGES;
		$scope.data.galleryLoadedFor = $scope.data.user.id();
	};

	$scope.onGalleryUploaded = function($file, $flow, $msg) {
		console.log('GalleryCtrl.onGalleryUploaded()');
		return GallerySrvc.onGalleryUpload($file.uniqueIdentifier, $scope.data.gallery).
			then(function(response) {
				// Allow selecting the very same file again after it was removed
				// from the gallery; otherwise Flow treats it as a duplicate.
				$flow.removeFile($file);
				return $scope.showGallery(true);
			}, ErrorSrvc.websocketFormError);
	};
	
	/**
	 * Initialise the optional tiled gallery.
	 */
	$scope.initGallery = function(nofocus) {
		console.log('LocationsCtrl.initGallery()');
		if (!$scope.data.galleryInitialised) {
			$scope.data.galleryInitialised = true;
			$scope.galleryAPI = $('#gallery-list').unitegallery({
				tiles_type:"nested",
				gallery_theme:"tiles"
			});
			window.jQuery('#gallery-list').on('press', '.ug-tile', function(e) {
				// Find image by source and call delete
				var src = $(this).find('img').attr('src');
				for (var i in $scope.data.galleryImages) {
					var image = $scope.data.galleryImages[i];
					if (image.thumbURL() == src) {
						return $scope.deleteGalleryImage(image);
					}
				}
			});
		}
		// Apply new DOM to angular
		setTimeout($scope.$apply.bind($scope), 1);
	};

	// Nur das aktive Bild lädt Reaktionen. Texte und laufende Änderungen gehören
	// jeweils einem Foto dieses Profils, nicht dem gemeinsam genutzten data-Objekt.
	var social = $injector && $injector.has && $injector.has('GallerySocialSrvc')
		? $injector.get('GallerySocialSrvc') : null;
	$scope.photoSocialEnabled = !!social;
	var photoStates = new Map();
	var errors = {read:'PHOTO_SOCIAL_FAILED', like:'PHOTO_LIKE_FAILED', comment:'PHOTO_COMMENT_FAILED', remove:'PHOTO_REMOVE_FAILED'};
	function selectedPhoto(state) {
		var image = $scope.data.galleryImages[$scope.data.galleryIndex];
		return !!(state && !$scope.$$destroyed && state === $scope.photo && image &&
			$scope.data.user && $scope.data.user.id() === state.owner && image.id() === state.id);
	}
	function afterPaint(state, work) {
		$timeout(function() {
			var viewer = galleryViewer();
			if (selectedPhoto(state) && viewer && viewer.open) { work(viewer); }
		}, 0, false);
	}
	function focusPhotoControl(selector) {
		afterPaint($scope.photo, function(viewer) {
			var target = viewer.querySelector(selector);
			if (target) { target.focus({preventScroll:true}); }
		});
	}
	function validSocial(result) {
		if (!result || typeof result.liked !== 'boolean' || !Number.isSafeInteger(result.likes) ||
			result.likes < 0 || !Array.isArray(result.comments)) { return false; }
		var ids = new Set();
		return result.comments.every(function(row) {
			if (!row || !Number.isSafeInteger(row.id) || ids.has(row.id)) { return false; }
			ids.add(row.id);
			return typeof row.author === 'string' && typeof row.text === 'string' && typeof row.own === 'boolean';
		});
	}
	function photoRequest(state, action, arg) {
		if (!social || !selectedPhoto(state) || state.busy) { return; }
		state.busy = action;
		state.error = state.notice = null;
		state.pulse = false;
		var draft = state.draft;
		function failed() { state.error = errors[action]; }
		var args = [state.owner, state.id];
		if (action !== 'read') { args.push(arg); }
		return $q.when().then(function() {
			return social[action].apply(social, args);
		}).then(function(result) {
			if (!validSocial(result)) { failed(); return; }
			state.content = result;
			if (action === 'like') {
				state.pulse = arg && result.liked;
			}
			if (action === 'comment') {
				if (state.draft === draft) { state.draft = ''; }
				state.notice = 'PHOTO_COMMENT_POSTED';
				afterPaint(state, function(viewer) {
					var list = viewer.querySelector('.photo-discussion-list');
					if (list) { list.scrollTop = list.scrollHeight; }
				});
			}
			if (action === 'remove') {
				state.notice = 'PHOTO_COMMENT_REMOVED';
				state.confirm = null;
				if (selectedPhoto(state)) { focusPhotoControl('.photo-discussion-list'); }
			}
		}, failed).finally(function() { state.busy = null; });
	}
	$scope.loadPhotoSocial = function() {
		var image = $scope.data.galleryImages[$scope.data.galleryIndex];
		if (!social || !image || !$scope.data.user) { return; }
		var owner = $scope.data.user.id(), id = image.id(), key = owner + ':' + id;
		var state = photoStates.get(key);
		if (!state) {
			state = {owner:owner, id:id, draft:''};
			photoStates.set(key, state);
		}
		$scope.photo = state;
		state.confirm = null;
		state.pulse = false;
		afterPaint(state, function(viewer) {
			var list = viewer.querySelector('.photo-discussion-list');
			if (list) { list.scrollTop = 0; }
		});
		if (state.busy) { return; }
		state.content = null;
		return photoRequest(state, 'read');
	};
	$scope.togglePhotoLike = function() {
		var state = $scope.photo;
		if (state && state.content) { return photoRequest(state, 'like', !state.content.liked); }
	};
	$scope.photoInitial = function(name) { return Array.from(name.trim())[0] || ''; };
	$scope.photoLength = function(text) { return Array.from(text || '').length; };
	$scope.sendPhotoComment = function() {
		var state = $scope.photo;
		if (!state || !state.content || !state.draft.trim() || $scope.photoLength(state.draft) > 400) { return; }
		return photoRequest(state, 'comment', state.draft.trim());
	};
	$scope.photoComposerKey = function(event) {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
			event.preventDefault();
			$scope.sendPhotoComment();
		}
	};
	$scope.confirmPhotoRemoval = function(row) {
		var state = $scope.photo;
		if (!selectedPhoto(state) || state.busy || !state.content || !row.own ||
			state.content.comments.indexOf(row) === -1) { return; }
		if (state.confirm === row.id) { return photoRequest(state, 'remove', row.id); }
		state.confirm = row.id;
		focusPhotoControl('.photo-cancel');
	};
	$scope.cancelPhotoRemoval = function() {
		var state = $scope.photo, id = state.confirm;
		state.confirm = null;
		focusPhotoControl('[data-photo-remove="' + id + '"]');
	};
	$scope.togglePhotoComments = function() {
		$scope.commentsOpen = !$scope.commentsOpen;
		$scope.photo.confirm = null;
		focusPhotoControl($scope.commentsOpen ? '.photo-discussion-list' : '.photo-comments-toggle');
	};
	$scope.$on('$destroy', function() {
		if ($scope.releaseGallery) { $scope.releaseGallery(); }
		$scope.photo = null;
		photoStates.clear();
	});

	/** Photo viewer: native scroll snapping gives swiping, the arrows only scroll the same track. */
	$scope.data.galleryIndex = 0;
	function galleryViewer() { return document.getElementById('lup-gallery-viewer'); }
	$scope.openGalleryViewer = function(index, event) {
		var viewer = galleryViewer(), track = viewer && viewer.querySelector('.gallery-track');
		if (!track || !viewer.showModal || !$scope.data.galleryImages[index]) { return; }
		$scope.data.galleryIndex = index;
		if ($scope.photoSocialEnabled) {
			$scope.commentsOpen = window.matchMedia('(min-width: 860px) and (min-height: 480px)').matches;
			$scope.loadPhotoSocial();
		}
		if (!viewer.open) { viewer.showModal(); }
		track.scrollLeft = index * track.clientWidth;
		track.focus();
		if (track.lupViewer) { return; }
		track.lupViewer = true;
		var width = track.clientWidth, opener = event && event.currentTarget;
		function onScroll() {
			// Turning the phone changes the width first. The old offset would then point at another photo.
			if (!viewer.open || !width || track.clientWidth !== width) { return; }
			$scope.$evalAsync(function() {
				if (!viewer.open || track.clientWidth !== width || $scope.$$destroyed) { return; }
				var shown = Math.round(track.scrollLeft / width);
				if ($scope.data.galleryImages[shown] && shown !== $scope.data.galleryIndex) {
					$scope.data.galleryIndex = shown;
					if ($scope.photoSocialEnabled) { $scope.loadPhotoSocial(); }
				}
			});
		}
		var observer = new ResizeObserver(function() {
			if (!track.clientWidth || track.clientWidth === width) { return; }
			width = track.clientWidth;
			track.scrollLeft = $scope.data.galleryIndex * width;
		});
		observer.observe(track);
		// Native Abbruchereignisse funktionieren auch nach dem Deaktivieren
		// eines Pfeils am Rand der Galerie und beim Zurück-Befehl auf dem Handy.
		function cancel(event) {
			if (!$scope.commentsOpen || !$scope.photo) { return; }
			event.preventDefault();
			$scope.$evalAsync(function() {
				if ($scope.photo.confirm != null) { $scope.cancelPhotoRemoval(); }
				else { $scope.togglePhotoComments(); }
			});
		}
		function onKey(event) {
			if (event.defaultPrevented || event.isComposing) { return; }
			if (event.target && /INPUT|TEXTAREA/.test(event.target.tagName)) { return; }
			var step = {ArrowLeft: -1, ArrowRight: 1}[event.key];
			if (step) { event.preventDefault(); $scope.stepGallery(step); }
		}
		var keys = viewer.addEventListener ? viewer : track;
		track.addEventListener('scroll', onScroll, {passive:true});
		keys.addEventListener('keydown', onKey);
		function cleanup() {
			observer.disconnect();
			track.removeEventListener('scroll', onScroll);
			keys.removeEventListener('keydown', onKey);
			viewer.removeEventListener('close', closed);
			viewer.removeEventListener('cancel', cancel);
			track.lupViewer = false;
			$scope.releaseGallery = null;
		}
		function closed() {
			if (viewer.open) { return; }
			cleanup();
			if (opener && opener.isConnected && document.activeElement === document.body) { opener.focus({preventScroll:true}); }
			$scope.$evalAsync(function() {
				if (!viewer.open) { $scope.photo = null; $scope.commentsOpen = false; }
			});
		}
		if (viewer.addEventListener) {
			$scope.releaseGallery = cleanup;
			viewer.addEventListener('close', closed);
			viewer.addEventListener('cancel', cancel);
		}
	};
	$scope.stepGallery = function(step) {
		var viewer = galleryViewer(), track = viewer && viewer.querySelector('.gallery-track');
		if (!track) { return; }
		if (document.activeElement && document.activeElement.matches('.is-prev,.is-next')) {
			track.focus({preventScroll:true});
		}
		track.scrollBy({left: step * track.clientWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
	};
	$scope.closeGalleryViewer = function() { var viewer = galleryViewer(); if (viewer && viewer.open) { viewer.close(); } };
	$scope.deleteShownGalleryImage = function() {
		var image = $scope.data.galleryImages[$scope.data.galleryIndex];
		$scope.closeGalleryViewer();
		return image && $scope.deleteGalleryImage(image);
	};

	/**
	 * Delete gallery image.
	 */
	$scope.deleteGalleryImage = function(image) {
		console.log('GalleryCtrl.deleteGalleryImage()', image);
		var dialogURL = "js/pages/profile/lup-gallery-delete.html";
		var dialogData = {
			image: image,
		};
		return DialogSrvc.confirm(dialogURL, dialogData).then(
				$scope.reallyDeleteGalleryImage.bind($scope, image), angular.noop)['catch']($scope.catchUnknown);
	};
	
	$scope.reallyDeleteGalleryImage = function(image) {
		console.log('GalleryCtrl.deleteGalleryImage()', image);
		return GallerySrvc.deleteImage(image, $scope.data.gallery).then(
				$scope.showGallery.bind($scope, true),
				ErrorSrvc.websocketFormError)['catch']($scope.catchUnknown);
	};
	
	///////////////////////////
	// --- Delete Friend --- //
	///////////////////////////
	
	////////////////////////////////////////
	// --- Goto with permission check --- //
	////////////////////////////////////////
	$scope.gotoUserCourse = function(user) {
		console.log('ProfileCtrl.gotoUserCourse()', user);
		// Your own visit history is always private-to-you and the server's
		// optional ACL preflight can reject an empty legacy response. Go directly
		// to the course view for the signed-in profile; the course endpoint itself
		// remains the authoritative access check for every other profile.
		if (user && user.isSelf()) {
			return $scope.gotoCourse(user);
		}
		CourseSrvc.getCourseAllowed(user).then(
				$scope.gotoCourse.bind($scope, user),
				ErrorSrvc.websocketMaybeJSONError.bind(ErrorSrvc)
			)['catch']($scope.catchUnknown);
	};
	
	$scope.gotoUserFriends = function(user, accessAlreadyChecked) {
		console.log('ProfileCtrl.gotoUserFriends()', user);
		// A user always has access to their own list; keep the websocket ACL
		// preflight for every foreign profile only.
		if (user && user.isSelf()) {
			return $scope.gotoFriends(user);
		}
		if (accessAlreadyChecked) {
			return $scope.gotoFriends(user);
		}
		FriendSrvc.isFriendListAllowed(user).then(
				$scope.gotoFriends.bind($scope, user),
				ErrorSrvc.websocketMaybeJSONError.bind(ErrorSrvc)
			)['catch']($scope.catchUnknown);
	};

	$scope.gotoUserCuddles = function(user) {
		console.log('ProfileCtrl.gotoUserCuddles()', user);
		if (!user) {
			return;
		}
		if (user.isSelf()) {
			return DialogSrvc.menu('js/pages/profile/lup-profile-cuddle-menu-dialog.html', {}).then(function(action) {
				if ($scope.$$destroyed || user !== $scope.data.user) return;
				if (action === 'history') return $scope.gotoCuddles(user);
				if (action === 'qr') return $scope.showQRCode().catch(angular.noop);
			}, angular.noop);
		}
		return $scope.gotoCuddles(user);
	};

	////////////////////
	// --- Events --- //
	////////////////////
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
});

/* A small physical pull interaction for the profile Up marker. Pointer events
 * cover mouse, touch and pen without a second mobile-only event path. */
angular.module('LUP').directive('lupPullAction', function($timeout) {
	return {
		restrict: 'A',
		link: function(scope, element, attrs) {
			var node = element[0];
			var pointerId = null;
			var startY = 0;
			var pull = 0;
			var threshold = 26;
			var maximum = 42;
			var pointerInteraction = false;
			var pullEffect = attrs.lupPullEffect || '';

			var openOverview = function() {
				scope.$applyAsync(function() {
					scope.$eval(attrs.lupPullOpen || attrs.lupPullAction);
				});
			};

			var setPull = function(value) {
				pull = Math.max(0, Math.min(maximum, value));
				element.css('--lup-up-pull', pull + 'px');
				element.css('--pull-distance', String(pull));
				// Consumers may use this optional angle for a true pivot motion. The
				// existing profile levers only read the distance value above.
				element.css('--lup-pull-angle', ((pull / maximum) * 26).toFixed(2) + 'deg');
				element.toggleClass('is-pulling', pull > 2);
			};
			var release = function(event) {
				if (pointerId === null || (event && event.pointerId !== pointerId)) {
					return;
				}
				var accepted = pull >= threshold;
				pointerId = null;
				if (event && event.type === 'pointercancel') {
					setPull(0);
				}
				else if (accepted) {
					// Complete the physical pull before the spring-back animation so the
					// visible cord reaches its latch even if the finger stopped early.
					setPull(maximum);
					element.addClass('is-released');
					if (pullEffect) {
						element.addClass(pullEffect);
					}
					scope.$applyAsync(function() { scope.$eval(attrs.lupPullAction); });
					$timeout(function() {
						setPull(0);
						element.removeClass('is-released ' + pullEffect);
					}, 460, false);
				}
				else {
					setPull(0);
					openOverview();
				}
				$timeout(function() { pointerInteraction = false; }, 0, false);
			};

			element.on('pointerdown', function(event) {
				if (scope.data.profileUpWorking || event.button > 0) {
					return;
				}
				// preventDefault below suppresses normal pointer focus. Restore it
				// before the dialog records which control to return to on Escape.
				if (node.focus) node.focus({preventScroll:true});
				pointerId = event.pointerId;
				pointerInteraction = true;
				startY = event.clientY;
				setPull(0);
				if (node.setPointerCapture) {
					node.setPointerCapture(pointerId);
				}
				event.preventDefault();
			});
			element.on('pointermove', function(event) {
				if (pointerId !== event.pointerId) {
					return;
				}
				setPull(event.clientY - startY);
				event.preventDefault();
			});
			element.on('pointerup pointercancel', release);
			element.on('click', function(event) {
				event.preventDefault();
				event.stopPropagation();
				// Pointer taps already opened their overview on pointerup. Keyboard
				// activation reaches this handler directly and stays accessible.
				if (!pointerInteraction) {
					openOverview();
				}
			});
			scope.$on('$destroy', function() {
				element.off('pointerdown pointermove pointerup pointercancel click');
			});
		},
	};
});
