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
		if (!$scope.data.user || !active() || (tab !== 0 && tab !== 1)) return;
		destination++;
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
	var initialized = false, disposed = false, destination = 0;
	var navigation = $scope.data.navigationRevision, session;
	function active() {
		return !disposed && !$scope.$$destroyed && navigation === $scope.data.navigationRevision &&
			(!initialized || session === $scope.data.sessionRevision);
	}
	function report(error) { if (active()) return $scope.catchUnknown(error); }
	function unavailable() {
		if (!active()) return;
		initialized = false;
		$scope.profileUnavailable = true;
	}
	$scope.init = function(event, freshUser) {
		if (active() && $scope.data.authenticated && !initialized) {
			session = $scope.data.sessionRevision;
			initialized = true;
			$scope.profileUnavailable = false;
			$scope.data.ownUser = window.GWF_USER;
			if (event && event.name === 'lup-inited' && freshUser && freshUser === window.GWF_USER &&
				String(freshUser.id()) === String($routeParams.id)) {
				return $scope.loadedUser(freshUser);
			}
			// Do not request the optional timezone catalogue on profile entry. The
			// legacy Date endpoint can stall and its global HTTP loader would hide
			// an otherwise fully usable profile.
			return UserSrvc.withUser($routeParams.id, true).then($scope.loadedUser, unavailable)['catch'](report);
		}
	};
	
	$scope.loadedUser = function(user) {
		if (!active()) return;
		if (!user || String(user.id()) !== String($routeParams.id)) return unavailable();
		console.log('ProfileCtrl.loadedUser()', user);
		if ($scope.data.user !== user) {
			++upRevision;
			upQuietUntil = 0;
			$scope.data.profileUpWorking = false;
			$scope.profileHeartPulse = false;
			$scope.profileUpFeedback = null;
			$scope.data.galleryRequest = null;
			$scope.data.galleryLoading = false;
			$scope.data.galleryReloadAfterLoad = false;
			$scope.data.galleryError = null;
			$scope.data.gallery = null;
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

	$scope.canEditProfileStatus = function() {
		var data = $scope.data;
		var group = SettingsSrvc.CACHE && SettingsSrvc.CACHE.LinkUUp;
		var setting = group && group.lup_status;
		// During a session or route change the previous portrait may still be mounted.
		return !!(data.authenticated && data.user && data.user.isSelf() &&
			data.ownUser && data.ownUser.isMember() && String(data.user.id()) === String(data.ownUser.id()) &&
			setting && setting.type && setting.writeable !== false &&
			data.profileInfoLoaded && !data.profileInfoError && data.profile && !(data.profile.ERRORS || {}).lup_status);
	};

	$scope.openProfileSettings = function(event, field) {
		if (field === 'lup_status' && !$scope.canEditProfileStatus()) return;
		if (event) {
			event.preventDefault();
			event.stopPropagation();
		}
		// Use the local route directly. The generic delayed navigation can be
		// swallowed by the surrounding legacy list item on this profile view.
		SettingsSrvc.focusField = field === 'lup_status' ? field : 'about_me';
		$location.path('/settings');
	};

	// Nur die Bestätigung des eigenen Auftrags füllt das Herz. Eine Änderung
	// des öffentlichen Zählers kann von einem anderen Besucher kommen.
	var upRevision = 0, upQuietUntil = 0;
	$scope.data.profileUpWorking = false;
	$scope.tapProfileHeart = function() {
		var user = $scope.data.user;
		if (user) { return user.isSelf() ? $scope.profileOpenUps() : $scope.profilePullUp(); }
	};
	$scope.profilePullUp = function() {
		var user = $scope.data.user;
		if (!active() || !user || $scope.data.profileUpWorking || Date.now() < upQuietUntil) {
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
		var attempt = ++upRevision, tappedAt = Date.now();
		function currentUp() {
			return active() && attempt === upRevision && $scope.data.user === user;
		}
		$scope.data.profileUpWorking = true;
		$scope.profileUpFeedback = null;
		return LikeSrvc.likeUser(user, currentUp).then(function(confirmed) {
			if (!currentUp()) return;
			$scope.profileUpFeedback = confirmed === true ? 'PROFILE_UP_SENT' : 'PHOTO_LIKE_FAILED';
			if (confirmed === true) {
				upQuietUntil = tappedAt + 350;
				$scope.profileHeartPulse = true;
				$timeout(function() { if (currentUp()) $scope.profileHeartPulse = false; }, 220);
			}
		}, function(error) {
			if (!currentUp()) return;
			$scope.profileUpFeedback = 'PHOTO_LIKE_FAILED';
			return report(error);
		}).finally(function() {
			$timeout(function() {
				if (currentUp()) { $scope.data.profileUpWorking = false; }
			}, 350);
		});
	};
	$scope.profilePullLocations = function() { return $scope.gotoUserCourse($scope.data.user); };
	$scope.profilePullFriends = function() {
		return $scope.openFriendMenu();
	};
	$scope.profilePullCuddles = function() { return $scope.gotoUserCuddles($scope.data.user); };
	$scope.profilePullMessage = function() { return $scope.openQuery($scope.data.user); };
	$scope.profileFriendUnconfirmed = function() {
		var user = $scope.data.user;
		return !!(user && !user.isSelf() && FriendSrvc.needsCheck(user));
	};
	$scope.profileFriendActionKey = function() {
		var user = $scope.data.user;
		if (!user || user.isSelf()) {
			return 'TITLE_FRIENDS';
		}
		if ($scope.profileFriendUnconfirmed()) return 'FRIEND_UNCONFIRMED';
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
		if (user.JSON.relation_incoming) return 'invitation';
		return user.JSON.relation_pending ? 'hourglass_top' : 'person_add_alt_1';
	};
	// Nur beim Herz unterscheidet sich die Bedeutung nach Profil und Ziel.
	// Der Zähler darunter öffnet auch in einem fremden Profil die Übersicht.
	$scope.profileOpenLocations = function() { return $scope.gotoUserCourse($scope.data.user); };
	$scope.profileOpenUps = function() { return $scope.gotoLikes($scope.data.user); };
	$scope.profileOpenFriends = function() {
		return $scope.openFriendMenu();
	};
	$scope.openFriendMenu = function() {
		var user = $scope.data.user;
		if (!active() || !user) { return; }
		var intent = ++destination;
		// On your own profile the friends statistic has exactly one safe meaning:
		// open your own friend list. Do not put an unnecessary menu in front of it.
		if (user.isSelf()) {
			return $scope.gotoFriends(user);
		}
		if ($scope.profileFriendUnconfirmed()) {
			if (FriendSrvc.busy && FriendSrvc.busy[user.id()]) return;
			return FriendSrvc.checkStatus(user)['catch'](friendError);
		}
		function friendError(error) {
			if (error !== 'FRIEND_UNCONFIRMED' && intent === destination && $scope.data.user === user) return report(error);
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
			if (!active() || $scope.data.user !== user || intent !== destination) return;
			if (action !== 'view') {
				if ($scope.profileFriendUnconfirmed()) return;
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
		}, angular.noop)['catch'](friendError);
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
		if (!active() || !profileUser || !ownUser || !profileUser.isSelf() || profileUser.id() !== ownUser.id()) {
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
	
	var galleryRevision = 0, deletingPhoto = false;
	$scope.photoTarget = function(field) {
		var gallery = field === 'gallery_files' && $scope.data.gallery;
		return window.LUP_CONFIG.server + 'index.php?_mo=LinkUUp&_me=PhotoUpload&_ajax=1&_fmt=json&_cors=' +
			encodeURIComponent(window.LUP_CONFIG.cors) + (gallery ? '&gallery=' + encodeURIComponent(gallery.id()) : '');
	};
	$scope.photoIntent = function(field) {
		var avatar = field === 'avatar_file_id', data = $scope.data;
		if (!avatar && field !== 'gallery_files') return;
		var owner = data.ownUser, profile = data.user, gallery = data.gallery;
		var galleryId = gallery && gallery.id(), revision = data.sessionRevision;
		var ownerId = owner && owner.id();
		function current() {
			if (!active() || data.logoutPending || !data.authenticated || revision !== data.sessionRevision ||
				!owner || owner !== window.GWF_USER || owner !== data.ownUser || ownerId !== owner.id() ||
				!profile || profile !== data.user || profile.id() !== ownerId || !profile.isSelf()) return false;
			return avatar ? $scope.canUploadProfile() : !!(owner.isMember() && galleryId &&
				data.galleryReady && data.gallery && galleryId === data.gallery.id());
		}
		if (!current()) return;
		return {target:$scope.photoTarget(field), current:current, finish:function(id) {
			if (!current()) return $q.reject();
			return (avatar ? GallerySrvc.uploadAvatar(id) : GallerySrvc.onGalleryUpload(id, gallery)).then(function() {
				if (!current() || avatar) return;
				// Avatar updates arrive via the authoritative broadcast. A gallery
				// refresh may still be in flight with a pre-upload snapshot.
				galleryRevision++;
				$scope.showGallery(true);
			});
		}};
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
		if (!owner || !active()) { return; }
		// Adjacent routes share data. A late reply must never populate the
		// next portrait, even when the same profile was reopened.
		var request = ++informationRequest;
		function current() {
			return active() && request === informationRequest && $scope.data.user === owner;
		}
		$scope.data.profileInfoLoading = true;
		$scope.data.profileInfoError = false;
		return ProfileSrvc.withProfile(owner).then(function(profile) {
			if (!current()) return;
			if (!profile || (profile.user && String(profile.user.id()) !== String(owner.id()))) {
				$scope.data.profileInfoError = true;
				return;
			}
			$scope.loadedInformation(profile);
			$scope.data.profileInfoLoaded = true;
		}, function() {
			if (current()) $scope.data.profileInfoError = true;
		})['finally'](function() {
			if (current()) $scope.data.profileInfoLoading = false;
		})['catch'](report);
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
				if (!active() || $scope.data.profile !== profile) { return; }
				$scope.syncOwnProfileAbout(profile);
				$scope.rebuildProfileGroups();
			}, angular.noop)['catch'](report);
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
		if (active() && $scope.data.user && $scope.data.user.isSelf() && setting) {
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
		// Keep role text legible even when the member chose a very light or dark colour.
		return /^#[0-9a-f]{6}$/i.test(color) ? {borderColor: color} : {};
	};

	$scope.buildProfileGroups = function(profile) {
		if (!profile) {
			return [];
		}
		/* “About me” is a public profile, not a mirror of account settings.
		 * Privacy rules, activity preferences and friendship policies belong in
		 * Settings.  Only voluntary, person-facing facts are useful to a visitor. */
		var profileSections = {
			User: {label: 'PROFILE_SECTION_BASICS', sort: 10, fields: ['gender', 'country_of_origin']},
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
			gender: 'SETTING_LABEL_GENDER', country_of_origin: 'country_of_origin',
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
			lup_state: 'explore',
			lup_city: 'location_city',
			lup_eyecolor: 'visibility',
			lup_height: 'height',
			lup_interest: 'auto_awesome',
			lup_sexo: 'heart',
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
			gender: 'sky', country_of_origin: 'teal',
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
			var owner = $scope.data.user, course = $scope.data.course;
			function current() { return active() && owner === $scope.data.user && course === $scope.data.course; }
			course.working = true;
			return CourseSrvc.getCourse(owner).then(
				function(message) { if (current()) $scope.gotCourse(message); },
				function(error) {
					if (!current()) return;
					course.working = false;
					return ErrorSrvc.websocketMaybeJSONError(error);
				})['catch'](report);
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
	$scope.showGallery = function(forceReload) {
		var snapshot = galleryRevision;
		var owner = $scope.data.user;
		if (!owner || !active()) { return; }
		function current() { return active() && $scope.data.user === owner; }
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
			then(function(gallery) { if (current() && snapshot === galleryRevision) { $scope.withGallery(gallery); } },
				function(error) { if (current() && snapshot === galleryRevision) { $scope.galleryError(error); } }).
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
		$scope.data.galleryError = response || true;
	};

	$scope.withGallery = function(gallery) {
		if (!gallery || typeof gallery.id !== 'function' || !(Number(gallery.id()) > 0) || !Array.isArray(gallery.IMAGES)) {
			$scope.galleryError(true);
			return;
		}
		$scope.data.galleryReady = !!gallery.id();
		$scope.data.gallery = gallery;
		// Keep the gallery image objects intact. Besides their display URLs,
		// they carry the file id required by the delete command.
		var shown = $scope.data.galleryImages[$scope.data.galleryIndex];
		var viewer = shown && galleryViewer();
		$scope.data.galleryImages = gallery.IMAGES;
		// A new upload can reorder the gallery while its dialog is open.
		if (viewer && viewer.open) {
			var index = gallery.IMAGES.findIndex(function(image) { return photoKey(image) === photoKey(shown); });
			if (index < 0) {
				$scope.closeGalleryViewer();
			} else {
				var layout = ++galleryLayout;
				aligningGallery = true;
				$scope.data.galleryIndex = index;
				$timeout(function() {
					if (layout !== galleryLayout) return;
					aligningGallery = false;
					if (!active() || !viewer.open || gallery !== $scope.data.gallery) return;
					var track = viewer.querySelector('.gallery-track');
					if (track) track.scrollLeft = track.clientWidth * index;
				}, 0, false);
			}
		}
		$scope.data.galleryLoadedFor = $scope.data.user.id();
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
	function photoKey(image) {
		return String(image.id()) + ':' + (typeof image.fileId === 'function' ? image.fileId() : '');
	}
	function selectedPhoto(state) {
		var image = $scope.data.galleryImages[$scope.data.galleryIndex];
		return !!(state && active() && state === $scope.photo && image &&
			$scope.data.user && String($scope.data.user.id()) === String(state.owner) && photoKey(image) === state.key);
	}
	function afterPaint(state, work) {
		$timeout(function() {
			var viewer = galleryViewer();
			if (selectedPhoto(state) && viewer && viewer.open) { work(viewer); }
		}, 0, false);
	}
	function rememberPhotoScroll() {
		var viewer = $scope.photo && galleryViewer();
		var list = viewer && viewer.querySelector('.photo-discussion-list');
		if (list && $scope.photo.content) $scope.photo.scroll = list.scrollTop;
	}
	function restorePhotoScroll(state) {
		afterPaint(state, function(viewer) {
			var list = viewer.querySelector('.photo-discussion-list');
			if (list) list.scrollTop = state.scroll || 0;
		});
	}
	function focusPhotoControl(selector, reveal) {
		afterPaint($scope.photo, function(viewer) {
			var target = viewer.querySelector(selector);
			if (!target) return;
			if (reveal) target.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
			target.focus({preventScroll:true});
		});
	}
	function validSocial(result) {
		if (!result || typeof result.liked !== 'boolean' || !Number.isSafeInteger(result.likes) ||
			result.likes < 0 || !Array.isArray(result.comments)) { return false; }
		var ids = new Set();
		return result.comments.every(function(row) {
			if (!row || !Number.isSafeInteger(row.id) || row.id <= 0 || ids.has(row.id) ||
				(row.replyTo !== undefined && !ids.has(row.replyTo))) { return false; }
			ids.add(row.id);
			return typeof row.author === 'string' && row.author.trim() && typeof row.text === 'string' &&
				row.text.trim() && $scope.photoLength(row.text) <= 400 && typeof row.own === 'boolean';
		});
	}
	// Bounded indentation, even for long exchanges. The exact target stays on the row.
	function showDiscussion(state, result) {
		var threads = [], byId = Object.create(null), group = new Map();
		result.comments.forEach(function(row) {
			var thread = group.get(row.replyTo);
			if (!thread) { thread = []; threads.push(thread); }
			thread.push(row);
			group.set(row.id, thread);
			byId[row.id] = row;
		});
		// Stop the root rail at the last direct reply, even if a subthread continues.
		var rail = Object.create(null);
		threads.forEach(function(thread) {
			var more = false;
			for (var i = thread.length - 1; i >= 0; --i) {
				if (more) rail[thread[i].id] = true;
				if (thread[i].replyTo === thread[0].id) more = true;
			}
		});
		state.rail = rail;
		state.byId = byId;
		state.rows = threads.flat();
		state.content = result;
		if (!byId[state.confirm]) state.confirm = null;
	}
	function visibleRow(state, row) {
		return selectedPhoto(state) && state.content && row && state.byId[row.id] === row;
	}
	$scope.replyToPhoto = function(row) {
		var state = $scope.photo;
		if (!visibleRow(state, row) || state.busy) return;
		state.replyId = row.id;
		state.confirm = state.notice = state.error = null;
		// Focus within the gesture for touch keyboards.
		var field = galleryViewer().querySelector('.photo-entry textarea');
		if (field) field.focus({preventScroll:true});
	};
	$scope.cancelPhotoReply = function() {
		var state = $scope.photo;
		if (!selectedPhoto(state) || state.busy === 'comment') return;
		state.replyId = undefined;
		focusPhotoControl('.photo-entry textarea');
	};
	$scope.locatePhotoParent = function(row) {
		var state = $scope.photo;
		if (!visibleRow(state, row) || !state.byId[row.replyTo]) return;
		var viewer = galleryViewer();
		if (!viewer) return;
		var parent = viewer.querySelector('[data-comment-id="' + row.replyTo + '"]');
		if (!parent) return;
		revealComment(viewer, row.replyTo);
		parent.focus({preventScroll:true});
	};
	function revealComment(viewer, id) {
		var list = viewer.querySelector('.photo-discussion-list');
		var item = viewer.querySelector('[data-comment-id="' + id + '"]');
		if (list && item) {
			var top = item.getBoundingClientRect().top - list.getBoundingClientRect().top;
			list.scrollTop += top;
		} else if (list) { list.scrollTop = list.scrollHeight; }
	}
	function photoRequest(state, action, arg) {
		if (!social || !selectedPhoto(state) || state.busy) { return; }
		state.busy = action;
		var started = Date.now();
		state.error = state.notice = null;
		state.pulse = false;
		var draft = state.draft, replyId = state.replyId;
		function failed() { if (active()) state.error = errors[action]; }
		var args = [state.owner, state.id];
		if (action !== 'read') { args.push(arg); }
		return $q.when().then(function() {
			if (!active()) return;
			// Eine verlorene Bestätigung lässt genau diesen Versuch offen.
			if (action === 'comment' && social.newCommentId) {
				if (!state.pendingComment || state.pendingComment.text !== arg || state.pendingComment.replyId !== replyId) {
					state.pendingComment = {text:arg, replyId:replyId, id:social.newCommentId()};
				}
				args.push(state.pendingComment.id);
			}
			if (action === 'comment' && replyId !== undefined) {
				if (args.length === 3) args.push(undefined);
				args.push(replyId);
			}
			return social[action].apply(social, args);
		}).then(function(result) {
			if (!active()) return;
			if (!validSocial(result) || (action === 'like' && result.liked !== arg)) { failed(); return; }
			// GallerySocialSrvc checks the receipt against this request, not
			// against the current tree. A deleted parent no longer has a row.
			if (action === 'comment' && result.confirmedReplyTo !== replyId) { failed(); return; }
			showDiscussion(state, result);
			if (action === 'read' && selectedPhoto(state)) restorePhotoScroll(state);
			if (action === 'like') {
				// A fast acknowledgement must not turn a double tap into an undo.
				if (selectedPhoto(state)) state.likeQuietUntil = started + 350;
				state.pulse = arg && selectedPhoto(state);
			}
			if (action === 'comment') {
				state.pendingComment = null;
				if (state.draft === draft && state.replyId === replyId) { state.draft = ''; state.replyId = undefined; }
				state.notice = result.commentRemoved ? 'PHOTO_ALREADY_REMOVED' : 'PHOTO_COMMENT_POSTED';
				if (result.commentRemoved) return;
				afterPaint(state, function(viewer) {
					if (state.content === result) revealComment(viewer, result.commentId);
				});
			}
			if (action === 'remove') {
				state.notice = state.replyId === arg ? null : 'PHOTO_COMMENT_REMOVED';
				state.confirm = null;
				if (selectedPhoto(state)) { focusPhotoControl('.photo-discussion-list'); }
			}
		}, failed).finally(function() { state.busy = null; });
	}
	$scope.loadPhotoSocial = function() {
		var image = $scope.data.galleryImages[$scope.data.galleryIndex];
		if (!social || !image || !$scope.data.user) { return; }
		var owner = $scope.data.user.id(), id = image.id(), key = owner + ':' + photoKey(image);
		var state = photoStates.get(key);
		if (!state) {
			state = {owner:owner, id:id, key:photoKey(image), draft:''};
			photoStates.set(key, state);
		}
		rememberPhotoScroll();
		$scope.photo = state;
		state.confirm = null;
		state.pulse = false;
		if (state.busy) { restorePhotoScroll(state); return; }
		state.content = state.byId = state.rows = state.rail = null;
		return photoRequest(state, 'read');
	};
	$scope.togglePhotoLike = function() {
		var state = $scope.photo;
		if (!state || !state.content || Date.now() < state.likeQuietUntil) return;
		return photoRequest(state, 'like', !state.content.liked);
	};
	$scope.photoInitial = function(name) { return Array.from(name.trim())[0] || ''; };
	$scope.photoLength = function(text) { return Array.from(text || '').length; };
	$scope.sendPhotoComment = function() {
		var state = $scope.photo;
		if (!state || !state.content || !state.draft.trim() || $scope.photoLength(state.draft) > 400) { return; }
		if (state.replyId !== undefined && !state.byId[state.replyId]) return;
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
		if (!visibleRow(state, row) || state.busy || !row.own) { return; }
		if (state.confirm === row.id) { return photoRequest(state, 'remove', row.id); }
		state.notice = null;
		state.confirm = row.id;
		afterPaint(state, function(viewer) {
			var cancel = viewer.querySelector('.photo-cancel');
			if (cancel && state.confirm === row.id) {
				cancel.focus({preventScroll:true});
				cancel.parentElement.scrollIntoView({block:'nearest'});
			}
		});
	};
	$scope.cancelPhotoRemoval = function() {
		var state = $scope.photo, id = state.confirm;
		state.confirm = null;
		focusPhotoControl('[data-photo-remove="' + id + '"]', true);
	};
	$scope.togglePhotoComments = function() {
		if (!$scope.photo) return;
		if ($scope.commentsOpen) rememberPhotoScroll();
		else restorePhotoScroll($scope.photo);
		$scope.commentsOpen = !$scope.commentsOpen;
		$scope.photo.confirm = null;
		focusPhotoControl($scope.commentsOpen ? '.photo-discussion-list' : '.photo-comments-toggle');
	};
	$scope.$on('$destroy', function() {
		disposed = true;
		if ($scope.releaseGallery) { $scope.releaseGallery(); }
		$scope.photo = null;
		photoStates.clear();
	});

	/** Photo viewer: native scroll snapping gives swiping, the arrows only scroll the same track. */
	$scope.data.galleryIndex = 0;
	var galleryLayout = 0, aligningGallery = false;
	function galleryViewer() { return document.getElementById('lup-gallery-viewer'); }
	$scope.openGalleryViewer = function(index, event) {
		var viewer = galleryViewer(), track = viewer && viewer.querySelector('.gallery-track');
		if (!track || !viewer.showModal || !$scope.data.galleryImages[index]) { return; }
		++galleryLayout;
		aligningGallery = false;
		$scope.data.galleryIndex = index;
		if ($scope.photoSocialEnabled) {
			$scope.commentsOpen = true;
			$scope.loadPhotoSocial();
		}
		if (!viewer.open) { viewer.showModal(); }
		track.scrollLeft = index * track.clientWidth;
		track.focus();
		if (track.lupViewer) { return; }
		track.lupViewer = true;
		var width = track.clientWidth, opener = event && event.currentTarget;
		var view = $scope.data.navigationRevision, account = $scope.data.sessionRevision;
		function currentViewer() {
			return !$scope.$$destroyed && view === $scope.data.navigationRevision && account === $scope.data.sessionRevision;
		}
		function onScroll() {
			// Turning the phone changes the width first. The old offset would then point at another photo.
			if (!viewer.open || aligningGallery || !width || track.clientWidth !== width) { return; }
			// A queued scroll from the previous order must not select a
			// different photo while ng-repeat moves the existing figures.
			var layout = galleryLayout;
			$scope.$evalAsync(function() {
				if (layout !== galleryLayout || !viewer.open || track.clientWidth !== width || !currentViewer()) return;
				var shown = Math.round(track.scrollLeft / width);
				if ($scope.data.galleryImages[shown] && shown !== $scope.data.galleryIndex) {
					$scope.data.galleryIndex = shown;
					if ($scope.photoSocialEnabled) { $scope.loadPhotoSocial(); }
				}
			});
		}
		var observer = new ResizeObserver(function() {
			if (!currentViewer() || !track.clientWidth || track.clientWidth === width) { return; }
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
				if (!currentViewer() || !$scope.photo) return;
				if ($scope.photo.confirm != null) { $scope.cancelPhotoRemoval(); }
				else if ($scope.photo.replyId !== undefined) { $scope.cancelPhotoReply(); }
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
			rememberPhotoScroll();
			cleanup();
			if (currentViewer() && opener && opener.isConnected) {
				if (document.activeElement === document.body) opener.focus({preventScroll:true});
				if (document.activeElement === opener) opener.scrollIntoView({block:'nearest', behavior:'instant'});
			}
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
		var data = $scope.data;
		if (deletingPhoto || !image || data.galleryImages.indexOf(image) < 0) return;
		var intent = $scope.photoIntent('gallery_files');
		if (!intent) return;
		var gallery = data.gallery, key = photoKey(image);
		deletingPhoto = true;
		return DialogSrvc.confirm('js/pages/profile/lup-gallery-delete.html', {image:image}).then(function() {
			if (!intent.current() || data.galleryImages.indexOf(image) < 0 || photoKey(image) !== key) return;
			return GallerySrvc.deleteImage(image, gallery).then(function() {
				if (!intent.current()) return;
				galleryRevision++;
				photoStates.delete(key);
				data.gallery.IMAGES = data.galleryImages.filter(function(item) { return photoKey(item) !== key; });
				data.galleryImages = data.gallery.IMAGES;
				$scope.showGallery(true);
			}, function() {
				if (intent.current()) ErrorSrvc.showError($translate.instant('PHOTO_DELETE_UNCONFIRMED'));
			});
		}, angular.noop).finally(function() { deletingPhoto = false; })['catch'](report);
	};

	///////////////////////////
	// --- Delete Friend --- //
	///////////////////////////
	
	////////////////////////////////////////
	// --- Goto with permission check --- //
	////////////////////////////////////////
	// Do not let a previous ACL reply navigate away from a new page or a
	// more recent destination selected on this profile.
	function afterPermission(user, request, open) {
		var intent = ++destination;
		function current() { return active() && $scope.data.user === user && intent === destination; }
		return request.then(function() {
			if (current()) return open(user);
		}, function(error) {
			if (current()) return ErrorSrvc.websocketMaybeJSONError(error);
		}).catch(report);
	}
	$scope.gotoUserCourse = function(user) {
		if (!active() || !user || $scope.data.user !== user) return;
		console.log('ProfileCtrl.gotoUserCourse()', user);
		// Your own visit history is always private-to-you and the server's
		// optional ACL preflight can reject an empty legacy response. Go directly
		// to the course view for the signed-in profile; the course endpoint itself
		// remains the authoritative access check for every other profile.
		if (user && user.isSelf()) {
			return $scope.gotoCourse(user);
		}
		return afterPermission(user, CourseSrvc.getCourseAllowed(user), $scope.gotoCourse);
	};
	
	$scope.gotoUserFriends = function(user, accessAlreadyChecked) {
		if (!active() || !user || $scope.data.user !== user) return;
		console.log('ProfileCtrl.gotoUserFriends()', user);
		// A user always has access to their own list; keep the websocket ACL
		// preflight for every foreign profile only.
		if (user && user.isSelf()) {
			return $scope.gotoFriends(user);
		}
		if (accessAlreadyChecked) {
			return $scope.gotoFriends(user);
		}
		return afterPermission(user, FriendSrvc.isFriendListAllowed(user), $scope.gotoFriends);
	};

	$scope.gotoUserCuddles = function(user) {
		console.log('ProfileCtrl.gotoUserCuddles()', user);
		if (!user) {
			return;
		}
		if (user.isSelf()) {
			return DialogSrvc.menu('js/pages/profile/lup-profile-cuddle-menu-dialog.html', {}).then(function(action) {
				if (!active() || user !== $scope.data.user) return;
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

/* Only local drawing commands reach the SVG. Keep the same symbols in
 * the profile, its dialogs and the corresponding lists. */
angular.module('LUP').directive('lupProfileIcon', function() {
	var palm = 'M6 13.6 3.9 11c-1.4-1.7-3.8.1-2.5 2.2l3.8 6C6.7 21.6 9 23 12 23c4.2 0 7.2-2.7 8-6.5l1.6-6.6a1.8 1.8 0 0 0-3.5-.9L17 13.3l1.3-7.9a1.85 1.85 0 0 0-3.65-.6L13.4 12l.9-9a1.9 1.9 0 0 0-3.78-.38l-.95 9-.1-6.4a1.85 1.85 0 0 0-3.7.06Z';
	var paths = {
		place: 'M20 9.5C20 15 12 23 12 23S4 15 4 9.5a8 8 0 1 1 16 0ZM15 9.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
		heart: 'M12 21.3 3.2 12.5C-2 7.3 5.2-.5 10.6 4.6L12 6l1.4-1.4C18.8-.5 26 7.3 20.8 12.5Z',
		palm: palm,
		highfive: palm + 'M18 1l-.25 1.1M22.6 3.5l-1.8 1.4',
		groups: 'M15.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM5.5 20v-1.5a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5V20ZM5.8 6.8a2.3 2.3 0 1 0-.5 4.4M1 18v-1a4 4 0 0 1 4-4M18.2 6.8a2.3 2.3 0 1 1 .5 4.4M23 18v-1a4 4 0 0 0-4-4',
		person_add_alt_1: 'M12.5 7.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM1.5 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1ZM19 7v7m-3.5-3.5h7',
		invitation: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 6l9 7 9-7',
		hourglass_top: 'M5 2h14M5 22h14M6 2v3c0 3 2.5 5 6 7 3.5-2 6-4 6-7V2M6 22v-3c0-3 2.5-5 6-7 3.5 2 6 4 6 7v3M7 7h10',
		chat: 'M20 3H4a2 2 0 0 0-2 2v16l5-4h13a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2ZM7 8h10M7 12h6',
		coffee: 'M2 10h16v3a7 7 0 0 1-7 7H9a7 7 0 0 1-7-7ZM18 11h1.7a2.8 2.8 0 0 1 0 5.6H17M3 23h14M6 7C4 5 7 5 6 3M10 7c-3-3 1-3 0-6M14 6c-1-2 1-2 0-4',
		edit: 'm3 21 1-5L17 3a2.8 2.8 0 0 1 4 4L8 20ZM15 5l4 4M4 16l4 4',
		person_outline: 'M16.5 7.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM3 21v-1.5A5.5 5.5 0 0 1 8.5 14h7a5.5 5.5 0 0 1 5.5 5.5V21Z',
		gallery: 'M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM2 17l5-4 4 3 5-5 6 5M14 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
		public: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 2c-6 3-6 17 0 20 6-3 6-17 0-20ZM3 8h18M3 16h18',
		color_lens: 'M22 11c0-5-4.5-9-10-9a10 10 0 0 0 0 20c4 0-1.5-5 2.5-6H17a5 5 0 0 0 5-5ZM7 12a.8.8 0 1 1-1.6 0 .8.8 0 1 1 1.6 0ZM10 8a.8.8 0 1 1-1.6 0 .8.8 0 1 1 1.6 0ZM15 7a.8.8 0 1 1-1.6 0 .8.8 0 1 1 1.6 0ZM18.5 10a.8.8 0 1 1-1.6 0 .8.8 0 1 1 1.6 0Z',
		location_city: 'M2 22V7h6v15m0-14V2h7v20m0-12h7v12ZM5 11h.2M5 15h.2M5 19h.2M11.5 6h.2m-.2 4h.2m-.2 4h.2m-.2 4h.2m7-4h.2m-.2 4h.2',
		explore: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM7 17l3-7 7-3-3 7ZM10 10l4 4',
		visibility: 'M1 12Q12-4 23 12 12 28 1 12ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
		height: 'M12 2v20M8 6l4-4 4 4M8 18l4 4 4-4M3 3v18m18-18v18',
		auto_awesome: 'M10 4l2.4 6.6L19 13l-6.6 2.4L10 22l-2.4-6.6L1 13l6.6-2.4ZM19 2v6m-3-3h6',
		pets: 'M12 11c-2.8 0-8 6-7 8.5s4.5 1 7 1 6 1.5 7-1S14.8 11 12 11ZM5 10a1.6 2 0 1 1-3.2 0 1.6 2 0 1 1 3.2 0ZM10 5.5a1.6 2.5 0 1 1-3.2 0 1.6 2.5 0 1 1 3.2 0ZM17 5.5a1.6 2.5 0 1 1-3.2 0 1.6 2.5 0 1 1 3.2 0ZM22 10a1.6 2 0 1 1-3.2 0 1.6 2 0 1 1 3.2 0Z',
		local_bar: 'M3 3h18l-9 11ZM7 7h10M12 14v7M7 21h10',
		smoke_free: 'M3 3l18 18M12 4c0 4 6 1 6 7m-2-9c0 3 6 2 6 9M12 16H2v-3h7m8 0h1m4 0v3',
		directions_run: 'M17 4a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM4 11l3-4 6 1 4 4h5M13 8l-3 6 5 3 1 5M10 14l-3 5H2',
		self_improvement: 'M15 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM2 15c5 0 6-5 10-5s5 5 10 5M12 11v7m0 0c-12-5-12 5 0 3 12 2 12-8 0-3Z',
		tune: 'M2 7h3m5 0h12M2 17h12m5 0h3M10 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM19 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z'
	};
	return {
		restrict: 'E',
		template: '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path/></svg>',
		link: function(scope, element, attrs) {
			var path = element[0].querySelector('path');
			attrs.$observe('name', function(name) {
				path.setAttribute('d', Object.prototype.hasOwnProperty.call(paths, name) ? paths[name] : paths.tune);
			});
		}
	};
});

// Keep late text within the reserved two lines until the reader opens it.
// Measure the uncut inner span. Short and empty statuses need no extra control.
angular.module('LUP').directive('lupStatusDisclosure', function() {
	return {
		restrict: 'A',
		scope: true,
		link: function(scope, element) {
			if (!window.ResizeObserver) return;
			var slot = element[0], frame = 0;
			slot.classList.add('can-fold');
			scope.$watch('statusOpen', function(open) {
				slot.classList.toggle('is-expanded', !!open);
			});
			scope.$watchGroup(['data.user', 'data.profileStatus'], function() { scope.statusOpen = false; });
			function measure() {
				frame = 0;
				if (scope.$$destroyed) return;
				var text = slot.querySelector('.profile-status-line:not(.ng-leave) .profile-status-copy > span');
				var long = !!text && text.offsetHeight > 2 * parseFloat(window.getComputedStyle(text).lineHeight) + 1;
				slot.classList.toggle('has-detail', long);
				if (!long && scope.statusOpen) scope.$evalAsync(function() { scope.statusOpen = false; });
			}
			// A new control can change the width of the observed text. Write only
			// outside observer delivery, with no background animation loop.
			var watch = new window.ResizeObserver(function() {
				if (!frame) frame = window.requestAnimationFrame(measure);
			});
			function observeText() {
				watch.disconnect();
				var text = slot.querySelector('.profile-status-line:not(.ng-leave) .profile-status-copy > span');
				if (text) watch.observe(text);
				else slot.classList.remove('has-detail');
			}
			var changes = new MutationObserver(observeText);
			changes.observe(slot, {childList:true});
			observeText();
			scope.$on('$destroy', function() {
				changes.disconnect();
				watch.disconnect();
				if (frame) window.cancelAnimationFrame(frame);
			});
		}
	};
});

/* Reuse only the measured space, never status text or permissions. A fresh
 * response always controls the final layout, including an empty status. */
angular.module('LUP').directive('lupStatusSpace', function() {
	var heights = new WeakMap();
	return {
		restrict: 'A',
		link: function(scope, element) {
			var data = scope.data, owner = data.ownUser, person = data.user;
			var session = data.sessionRevision, view = data.navigationRevision;
			if (!window.ResizeObserver || !owner || !person || !person.isSelf() ||
				session == null || !data.authenticated || String(owner.id()) !== String(person.id())) return;

			var node = element[0], saved = heights.get(owner);
			if (saved && saved.session === session && saved.width === window.innerWidth && data.profileInfoLoading) {
				node.style.minHeight = saved.height + 'px';
			}
			var observer = new window.ResizeObserver(function(entries) {
				if (scope.$$destroyed || data.navigationRevision !== view || data.sessionRevision !== session ||
					data.ownUser !== owner || data.user !== person || !data.authenticated || !data.profileInfoLoaded) return;
				var height = entries[0].contentRect.height;
				if (node.classList && node.classList.contains('is-expanded')) return;
				if (height > 0) heights.set(owner, {height:height, width:window.innerWidth, session:session});
			});
			scope.$watch('data.profileInfoLoading', function(loading) {
				if (loading) return;
				node.style.removeProperty('min-height');
				if (data.profileInfoLoaded) observer.observe(node);
			});
			scope.$on('$destroy', function() { observer.disconnect(); });
		}
	};
});

/* A small physical pull interaction for the profile Up marker. Pointer events
 * cover mouse, touch and pen without a second mobile-only event path. */
angular.module('LUP').directive('lupPullAction', function($timeout) {
	return {
		restrict: 'A',
		link: function(scope, element, attrs) {
			var node = element[0];
			var pointerId = null;
			var startY = 0, startX = 0, moved = false, cancelled = false;
			var tapTolerance = 9;
			var pull = 0;
			var threshold = 26;
			var maximum = 42;
			var pointerInteraction = false;
			var pullEffect = attrs.lupPullEffect || '';
			// Each lever owns its timers. A late reset must not affect a fresh pull.
			var gesture = 0, springTimer = null, clickTimer = null;
			function clearGesture() {
				gesture++;
				if (springTimer !== null) $timeout.cancel(springTimer);
				if (clickTimer !== null) $timeout.cancel(clickTimer);
				springTimer = clickTimer = null;
				pointerId = null;
				pointerInteraction = false;
				element.removeClass('is-relaxing is-released ' + pullEffect);
				setPull(0);
			}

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
			function displacement(event) {
				var dx = Math.abs(event.clientX - startX), dy = event.clientY - startY;
				if (Math.max(dx, Math.abs(dy)) > tapTolerance) moved = true;
				// Ein abgebrochener Zug, ein Wisch nach oben oder zur Seite ist
				// kein Tippen. Das ist besonders wichtig beim fremden Profilherz.
				if (dy < -tapTolerance || (dx > tapTolerance && dx > dy)) cancelled = true;
				setPull(cancelled ? 0 : dy);
			}
			var release = function(event) {
				if (pointerId === null || (event && event.pointerId !== pointerId)) {
					return;
				}
				if (event.type === 'pointerup') displacement(event);
				var accepted = pull >= threshold, owner = gesture;
				pointerId = null;
				if (event.type !== 'pointerup' || cancelled || (moved && !accepted)) {
					// Only a deliberate, short pull glides back. Cancels reset immediately.
					if (event.type === 'pointerup' && !cancelled && pull > 2) {
						element.addClass('is-relaxing');
					}
					setPull(0);
				}
				else if (accepted) {
					// Complete the physical pull before the spring-back animation so the
					// visible cord reaches its latch even if the finger stopped early.
					element.css('--lup-release-distance', String(pull));
					setPull(maximum);
					element.addClass('is-released');
					if (pullEffect) {
						element.addClass(pullEffect);
					}
					scope.$applyAsync(function() { scope.$eval(attrs.lupPullAction); });
					springTimer = $timeout(function() {
						if (gesture !== owner) return;
						springTimer = null;
						setPull(0);
						element.removeClass('is-released ' + pullEffect);
					}, 460, false);
				}
				else {
					setPull(0);
					openOverview();
				}
				clickTimer = $timeout(function() {
					if (gesture !== owner) return;
					clickTimer = null;
					pointerInteraction = false;
				}, 0, false);
			};

			element.on('pointerdown', function(event) {
				if (pointerId !== null || event.isPrimary === false || node.disabled || event.button > 0) {
					return;
				}
				// preventDefault below suppresses normal pointer focus. Restore it
				// before the dialog records which control to return to on Escape.
				if (node.focus) node.focus({preventScroll:true});
				clearGesture();
				pointerId = event.pointerId;
				pointerInteraction = true;
				moved = cancelled = false;
				startX = event.clientX;
				startY = event.clientY;
				if (node.setPointerCapture) {
					node.setPointerCapture(pointerId);
				}
				event.preventDefault();
			});
			element.on('pointermove', function(event) {
				if (pointerId !== event.pointerId) {
					return;
				}
				displacement(event);
				event.preventDefault();
			});
			element.on('pointerup pointercancel lostpointercapture', release);
			element.on('click', function(event) {
				event.preventDefault();
				event.stopPropagation();
				// Pointer taps already opened their overview on pointerup. Keyboard
				// activation reaches this handler directly and stays accessible.
				if (!pointerInteraction && !(event.detail > 0 && window.PointerEvent)) {
					openOverview();
				}
			});
			scope.$on('$destroy', function() {
				clearGesture();
				element.off('pointerdown pointermove pointerup pointercancel lostpointercapture click');
			});
		},
	};
});
