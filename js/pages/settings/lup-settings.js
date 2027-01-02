"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/settings', {
		templateUrl: 'js/pages/settings/lup-settings.html?v='+window.LUP_BUILD,
		controller: 'SettingsCtrl',
		params: {
			authCheck: true,
		},
	});
;
}).controller('SettingsCtrl', function($scope, $rootScope, $q, $translate, SettingsSrvc, CountrySrvc, TimezoneSrvc, GDTRendererSrvc, ErrorSrvc, $timeout, $document) {

	$scope.data.title = 'TITLE_SETTINGS';
	var navigation = $scope.data.navigationRevision, session;
	var edits = SettingsSrvc.pendingEdits || new Set();
	var failures = SettingsSrvc.failedEdits || new Set();
	function fieldKey(setting) { return setting.module + '.' + setting.name; }
	function restoreError(setting) {
		if (failures.delete(fieldKey(setting))) setting.saveFailed = true;
	}
	function currentView() {
		return !$scope.$$destroyed && navigation === $scope.data.navigationRevision &&
			(session === undefined || session === $scope.data.sessionRevision);
	}
	var focusField = SettingsSrvc.focusField;
	SettingsSrvc.focusField = null;
	$scope.focusProfileSetting = function(setting) {
		var key = setting.name;
		if ((key !== 'lup_status' && key !== 'about_me') || focusField !== key) return;
		focusField = null;
		$timeout(function() {
			if (!currentView() || $scope.data.settingsSection !== 'identity') return;
			var field = $document[0].querySelector('.place-settings [data-setting="' + key + '"] :is(input,textarea)');
			if (field) {
				field.focus({preventScroll:true});
				field.scrollIntoView({block:'center'});
			}
		}, 0, false);
	};
	$scope.data.groups = [];
	$scope.data.settingsSection = 'identity';
	const ACLS = ['acl_all', 'acl_guests', 'acl_members', 'acl_friend_friends', 'acl_friends', 'acl_noone'];
	const HIDDEN_SETTINGS = {
		Date: {activity_accuracy: true},
		// These values are internal moderation/progression data, not choices a
		// LinkUUp member can make. Showing a naked number made the profile page
		// both confusing and misleading.
		Friends: {friends_level: true},
		// The location-bound profile visibility policy is not implemented yet.
		// Keep the stored setting out of the generic renderer until it is.
		LinkUUp: {lup_profile_outside_visible: true, lup_cuddles: true},
	};
	// Newer backend responses no longer add a `writeable: true` flag to every
	// regular setting. Only keeping explicit false values hidden is important:
	// otherwise the old `!setting.writeable` condition hides the entire table.
	// These are genuine system counters/timestamps and are not member choices.
	const READ_ONLY_SETTINGS = {
		User: {last_activity: true, profile_views: true, level_spent: true},
		Votes: {likes: true},
		Friends: {friends_level: true},
		Register: {register_date: true},
	};
	const SETTING_SECTIONS = {
		User: 'identity',
		AboutMe: 'identity',
		LinkUUp: 'identity',
		Language: 'local',
		Date: 'local',
		Country: 'local',
		Birthday: 'privacy',
		Friends: 'privacy',
		Gallery: 'privacy',
		Contact: 'contact',
	};
	function profileOrder(field) {
		return field.name === 'lup_status' ? 0 : field.name === 'about_me' ? 1 : 2;
	}
	const SECTION_ORDER = {identity: 10, local: 20, privacy: 30, contact: 40};
	/* The settings endpoint is intentionally generic and a few older modules
	 * return no display label at all.  A blank title turns a real setting into a
	 * confusing anonymous control.  Keep the user-facing profile vocabulary in
	 * one place and fall back to a readable name for future backend settings. */
	const SETTING_LABELS = {
		language: 'language',
		gender: 'SETTING_LABEL_GENDER',
		color: 'SETTING_LABEL_PROFILE_COLOUR',
		timezone: 'SETTING_LABEL_TIMEZONE',
		country_of_living: 'country_of_living',
		country_of_origin: 'country_of_origin',
		friend_who: 'friend_who',
		friends_show: 'friends_show',
		birthday: 'SETTING_LABEL_BIRTHDAY',
		age_visible: 'age_visible',
		announce_my_birthday: 'announce_my_birthday',
		announce_me_birthdays: 'announce_me_birthdays',
		whatsapp_number: 'whatsapp_number',
		gallery_acl: 'SETTING_LABEL_GALLERY_VISIBILITY',
		about_me: 'SETTING_LABEL_ABOUT_ME',
		lup_status: 'SETTING_LABEL_STATUS',
		lup_state: 'SETTING_LABEL_STATE',
		lup_city: 'SETTING_LABEL_CITY',
		lup_eyecolor: 'SETTING_LABEL_EYE_COLOR',
		lup_height: 'SETTING_LABEL_HEIGHT',
		lup_interest: 'SETTING_LABEL_INTEREST',
		lup_sexo: 'SETTING_LABEL_ORIENTATION',
		lup_has_pet: 'SETTING_LABEL_PET',
		lup_drinks: 'SETTING_LABEL_DRINKS',
		lup_smokes: 'SETTING_LABEL_SMOKES',
		lup_sporty: 'SETTING_LABEL_SPORT',
		lup_religion: 'SETTING_LABEL_RELIGION'
	};

	$scope.settingDisplayLabel = function(setting) {
		if (!setting) { return ''; }
		if (SETTING_LABELS[setting.name]) { return SETTING_LABELS[setting.name]; }
		if (setting.label && setting.label !== setting.name) { return setting.label; }
		return String(setting.name || '').replace(/^lup_/, '').replace(/_/g, ' ').replace(/\b\w/g, function(letter) {
			return letter.toUpperCase();
		});
	};

	$scope.moduleLabel = function(module) {
		return 'module_' + module.toLowerCase();
	};

	$scope.sectionTitle = function(section) {
		return 'SETTINGS_SECTION_' + section.toUpperCase();
	};

	$scope.sectionIcon = function(section) {
		return {identity:'person_outline', local:'language', privacy:'shield', contact:'alternate_email'}[section] || 'tune';
	};
	$scope.selectSection = function(section) {
		$scope.data.settingsSection = section;
		var scroll = document.querySelector('.place-settings-scroll');
		if (scroll) { scroll.scrollTop = 0; }
	};

	$scope.sectionHint = function(section) {
		return 'SETTINGS_SECTION_' + section.toUpperCase() + '_HINT';
	};

	$scope.settingIcon = function(setting) {
		var icons = {
			about_me: 'edit_note', gender: 'person_outline', color: 'palette',
			lup_status: 'chat_bubble_outline', lup_city: 'location_city', lup_state: 'map',
			lup_eyecolor: 'visibility', lup_height: 'height', lup_interest: 'auto_awesome',
			lup_sexo: 'favorite_outline', lup_has_pet: 'pets', lup_drinks: 'local_bar',
			lup_smokes: 'smoke_free', lup_sporty: 'directions_run', lup_religion: 'self_improvement',
			language: 'translate', timezone: 'schedule', country_of_living: 'home',
			country_of_origin: 'public', birthday: 'cake', age_visible: 'visibility',
			announce_my_birthday: 'celebration', announce_me_birthdays: 'campaign',
			friend_who: 'person_add', friends_show: 'group', gallery_acl: 'photo_library',
			whatsapp_number: 'chat'
		};
		return icons[setting && setting.name] || 'tune';
	};

	// ngModel requires a Date even for a time without a calendar date.
	function inputValue(setting, value) {
		var result = GDTRendererSrvc.valueForSetting(setting, value);
		if ($scope.inputType(setting) === 'time' && typeof result === 'string') {
			var time = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(result);
			if (time) { return new Date(1970, 0, 1, +time[1], +time[2], +(time[3] || 0)); }
		}
		return result;
	}

	$scope.data.countries = CountrySrvc.CACHE || [];
	$scope.data.timezones = TimezoneSrvc.options();
	// Nur Sprachen mit eigener Datei in locale/ anbieten.
	$scope.data.languages = [
		{id: 'en', text: 'English', flag: 'gb'},
		{id: 'de', text: 'Deutsch', flag: 'de'},
		{id: 'ko', text: '한국어', flag: 'kr'},
	];

	$scope.controlIs = function(setting, control) {
		return setting.renderer.control === control;
	};

	$scope.isCountry = function(setting) {
		return $scope.controlIs(setting, 'select') && setting.renderer.source === 'countries';
	};

	$scope.isTimezone = function(setting) {
		return $scope.controlIs(setting, 'select') && setting.renderer.source === 'timezones';
	};

	$scope.isLanguage = function(setting) {
		return $scope.controlIs(setting, 'select') && setting.renderer.source === 'languages';
	};

	$scope.displayTimezone = function(timezone) {
		return TimezoneSrvc.renderTimezone(timezone.tz_id);
	};

	$scope.inputType = function(setting) {
		return setting.renderer && setting.renderer.input_type || 'text';
	};

	// Keep emojis intentional: they enrich the personal text fields without
	// turning every practical account setting into a decorative control.
	$scope.hasEmojiPicker = function(setting) {
		return !!setting && ['about_me', 'lup_status'].indexOf(setting.name) >= 0;
	};

	$scope.emojiChoices = function(setting) {
		return setting && setting.name === 'lup_status'
			? ['✨', '📍', '☕', '🎵', '🌙', '💬']
			: ['✨', '😊', '📍', '🎵', '☕', '🌙', '💬', '🌿'];
	};

	$scope.appendEmoji = function(setting, emoji, event) {
		if (event) { event.preventDefault(); event.stopPropagation(); }
		if (!setting || !emoji) { return; }
		var value = String(setting.value || '');
		setting.value = value + (value && !/\s$/.test(value) ? ' ' : '') + emoji;
		// A blur-save may already be in flight when a mobile tap reaches this
		// handler. changeSetting queues this exact new value instead of losing it.
		$scope.changeSetting(setting);
	};

	$scope.countryStyle = function(country) {
		return CountrySrvc.flagStyle(country.id);
	};

	$scope.languageStyle = function(language) {
		return CountrySrvc.flagStyle(language.flag);
	};

	$scope.aclChoices = function(setting) {
		// profile_visibility is itself an ACL enum. It has no *separate*
		// field-visibility relation, so its own enum values are the choices.
		if (setting.name === 'profile_visibility') {
			// acl_hidden is an internal backend marker, not a user-facing
			// visibility choice. acl_noone is the explicit "nobody" option.
			return (setting.options.enumValues || ACLS).filter(function(relation) {
				return relation !== 'acl_hidden';
			});
		}
		return setting.acl === null ? [] : ACLS;
	};

	$scope.profileLimit = function(relation) {
		var profile = SettingsSrvc.setting('profile_visibility');
		var limit = profile && profile.options && (profile.options.var || profile.options.selected);
		var profileRank = ACLS.indexOf(limit);
		var relationRank = ACLS.indexOf(relation);
		return relationRank >= 0 && profileRank > relationRank ? limit : null;
	};
	$scope.aclAllowed = function(setting, relation) {
		return !$scope.profileLimit(relation) || setting.acl === relation;
	};

	$scope.settingsLoading = false;
	$scope.canLoadSettings = function() {
		// A route change briefly resets data.authenticated while the root
		// controller checks the already logged-in session again. The settings
		// controller used to miss that short window and consequently rendered an
		// empty page when it was opened from "Über mich ergänzen".
		return !!($scope.data.authenticated ||
			(window.GWF_USER && window.GWF_USER.authenticated && window.GWF_USER.authenticated(true)));
	};
	var initialized = false;
	$scope.init = function() {
		// Rebuild the setting groups whenever this route is opened. A previous
		// controller could leave an inherited "initialized" flag behind, which
		// made the settings view look empty after using “Über mich ergänzen”.
		if (currentView() && !$scope.data.authRedirectPending && $scope.canLoadSettings() && !$scope.settingsLoading && !initialized) {
			console.log('SettingsCtrl.init()');
			session = $scope.data.sessionRevision;
			$scope.data.user = window.GWF_USER;
			$scope.settingsLoading = true;
			$scope.data.settingsFailed = false;
			$scope.data.groups = [];
			$scope.data.profileVisibility = null;
			// A quick return must not replace a queued edit with an older HTTP value.
			var catalogue;
			if (edits.size) {
				// Bound this view's wait only. A timeout is not a failed write.
				// Retry rechecks the same edits and never submits them again.
				var deadline = $timeout(function() { return null; }, 12000);
				catalogue = $q.race([$q.all(Array.from(edits)), deadline])
					.finally(function() { $timeout.cancel(deadline); })
					.then(function(result) {
						if (!currentView()) return;
						if (result === null) throw new Error('SETTINGS_CONFIRMATION_PENDING');
						return SettingsSrvc.withConfig();
					});
			} else {
				catalogue = SettingsSrvc.withConfig();
			}
			catalogue.then(function(cache) {
				if (!currentView()) return;
				var groups = {};
				$scope.data.profileVisibility = cache.User && cache.User.profile_visibility;
				if ($scope.data.profileVisibility) {
					var profile = $scope.data.profileVisibility;
					profile.module = 'User';
					profile.name = 'profile_visibility';
					profile.options = profile.options || {};
					profile.renderer = GDTRendererSrvc.forSetting(profile);
					var profileValue = profile.options.var !== undefined && profile.options.var !== null ? profile.options.var : profile.options.selected;
					profile.value = GDTRendererSrvc.valueForSetting(profile, profileValue);
					profile.initialValue = profile.value;
					profile.initialACL = profile.acl;
					restoreError(profile);
				}
				for (var module in cache) {
					if (module === 'user') { continue; }
					for (var key in cache[module]) {
						var setting = cache[module][key];
						if (module === 'User' && key === 'profile_visibility') { continue; }
						if (!setting || !setting.type || setting.writeable === false ||
							(HIDDEN_SETTINGS[module] && HIDDEN_SETTINGS[module][key]) ||
							(READ_ONLY_SETTINGS[module] && READ_ONLY_SETTINGS[module][key])) { continue; }
						setting.module = setting.module || module;
						setting.name = setting.name || key;
						setting.displayLabel = $scope.settingDisplayLabel(setting);
						setting.options = setting.options || {};
						setting.renderer = GDTRendererSrvc.forSetting(setting);
						var selected = setting.options.var !== undefined && setting.options.var !== null ? setting.options.var : setting.options.selected;
						setting.value = selected && typeof selected === 'object' ? (typeof selected.id === 'function' ? selected.id() : (selected.id !== undefined ? selected.id : (selected.value !== undefined ? selected.value : selected))) : selected;
						setting.value = inputValue(setting, setting.value);
						if (setting.renderer.source === 'enum' && !setting.options.notNull && (setting.value === null || setting.value === '')) {
							setting.value = '0';
						}
						if (setting.renderer.source === 'timezones' && (setting.value === null || setting.value === '')) {
							setting.value = '0';
						}
						setting.initialValue = setting.value;
						setting.initialACL = setting.acl;
						restoreError(setting);
						var section = SETTING_SECTIONS[module] || 'identity';
						groups[section] = groups[section] || {
							section: section,
							sort: SECTION_ORDER[section] || 1000,
							settings: [],
						};
						groups[section].settings.push(setting);
					}
				}
				if ($scope.data.profileVisibility && !groups.privacy) { groups.privacy = {section:'privacy', sort:30, settings:[]}; }
				$scope.data.groups = Object.keys(groups).map(function(section) { return groups[section]; });
				$scope.data.groups.sort(function(a, b) {
					return a.sort - b.sort || a.section.localeCompare(b.section);
				});
				$scope.data.groups.forEach(function(group) {
					group.settings.sort(function(a, b) {
						if (group.section === 'identity') {
							var difference = profileOrder(a) - profileOrder(b);
							if (difference) return difference;
						}
						return a.module.localeCompare(b.module) || a.name.localeCompare(b.name);
					});
				});
				if (!$scope.data.groups.some(function(group) { return group.section === $scope.data.settingsSection; })) { $scope.data.settingsSection = $scope.data.groups.length ? $scope.data.groups[0].section : 'identity'; }
				return $q.all([CountrySrvc.withCountries(), TimezoneSrvc.withTimezones()]);
			}).then(function(results) {
				if (!currentView()) return;
				initialized = true;
				$scope.data.countries = results[0];
				$scope.data.timezones = TimezoneSrvc.options();
			})['catch'](function(error) {
				if (!currentView()) return;
				initialized = false;
				$scope.data.settingsFailed = true;
				// The current view owns the retry action. No duplicate global alert.
			})['finally'](function() {
				$scope.settingsLoading = false;
			})['catch']($scope.catchUnknown);
		}
	};
	
	$scope.changeSetting = function(setting, visibilityOnly) {
		if (!currentView() || !setting) return;
		var data = $scope.data, revision = data.sessionRevision;
		var valid = SettingsSrvc.captureSession && SettingsSrvc.captureSession();
		function sameSession() {
			return revision === data.sessionRevision && !data.logoutPending && !data.sessionCheckFailed &&
				(!valid || valid());
		}
		if (!sameSession()) return;
		var edit = {value:setting.value, acl:setting.acl, visibilityOnly:!!visibilityOnly};
		if (setting.saving) {
			// Retain the last submitted value, never text typed after the blur.
			if (visibilityOnly && setting.pendingSave) {
				edit.value = setting.pendingSave.value;
				edit.visibilityOnly = setting.pendingSave.visibilityOnly;
			}
			setting.pendingSave = edit;
			return;
		}
		var operation = saveEdit(setting, edit, sameSession);
		if (!operation) return;
		edits.add(operation);
		function release() { edits.delete(operation); }
		operation.then(release, release);
		return operation;
	};

	function saveEdit(setting, edit, sameSession) {
		var visibilityOnly = edit.visibilityOnly, savedValue = edit.value, savedACL = edit.acl;
		// Leaving a text field to open its visibility menu also fires blur. That
		// used to submit an unchanged value first and show a false error after the
		// actual visibility update had already succeeded.
		var inputType = setting.renderer && setting.renderer.input_type;
		if (!visibilityOnly && inputType !== 'date' && inputType !== 'time' && inputType !== 'datetime-local' &&
			String(savedValue == null ? '' : savedValue) === String(setting.initialValue == null ? '' : setting.initialValue) &&
			savedACL === setting.initialACL) {
			return;
		}
		setting.saved = false;
		setting.saveFailed = false;
		setting.saving = true;
		return SettingsSrvc.changeSetting(setting, savedValue, savedACL, visibilityOnly).then(function() {
			if (!sameSession()) return;
			// Bei A → B → A ist B nach der ersten Antwort der bestätigte Stand.
			// Die wartende Änderung muss sich mit diesem Stand vergleichen.
			if (!visibilityOnly) { setting.initialValue = savedValue; }
			setting.initialACL = savedACL;
			failures.delete(fieldKey(setting));
			if (!currentView()) return;
			setting.saved = setting.value === setting.initialValue && setting.acl === setting.initialACL;
			if (!visibilityOnly && setting.module === 'Language' && setting.name === 'language') {
				return SettingsSrvc.useLanguage(savedValue).then(function() {
					if (sameSession() && currentView()) return $rootScope.applyLanguage(savedValue, true);
				});
			}
		}, function(gwsMessage) {
			if (!sameSession()) return;
			setting.saveFailed = true;
			if (!currentView()) {
				// No dialog over another view. Retain the field key only, so the
				// next visit can show the error beside the server-confirmed value.
				failures.add(fieldKey(setting));
				return;
			}
			if ($scope.choice && $scope.choice.setting === setting) { $scope.dismissChoice(); }
			// Do not overwrite text that was entered after this request started.
			if (!visibilityOnly && setting.value === savedValue) { setting.value = setting.initialValue; }
			if (setting.acl === savedACL) { setting.acl = setting.initialACL; }
			ErrorSrvc.showError(gwsMessage);
		})['finally'](function() {
			setting.saving = false;
			if (setting.pendingSave) {
				var pending = setting.pendingSave;
				setting.pendingSave = null;
				if (!setting.saveFailed && sameSession()) return saveEdit(setting, pending, sameSession);
			}
		})['catch'](function(error) {
			if (sameSession() && currentView()) return $scope.catchUnknown(error);
		});
	}

	$scope.changeVisibility = function(setting) {
		// Keep visibility as a deliberate, field-bound action. It must never be
		// interpreted as the next row's value control on compact mobile layouts.
		if (setting.acl === setting.initialACL) {
			return;
		}
		$scope.changeSetting(setting, true);
	};

	$scope.visibilityLabel = function(setting) {
		return setting && (setting.acl || setting.initialACL) || 'acl_all';
	};

	const AUDIENCE_ICONS = {
		acl_all:'public', acl_guests:'person_outline', acl_members:'badge',
		acl_friend_friends:'groups', acl_friends:'people_outline', acl_noone:'lock_outline', acl_hidden:'lock_outline'
	};
	$scope.choiceIcon = function(value) {
		return AUDIENCE_ICONS[value] || 'radio_button_unchecked';
	};
	$scope.isAudienceValue = function(value) {
		return !!AUDIENCE_ICONS[value];
	};
	$scope.choiceLabel = function(value) {
		if (value === 'acl_hidden') { return 'SETTINGS_AUDIENCE_HIDDEN'; }
		return value == null || value === '' || value === '0' ? 'PLEASE_SELECT' : value;
	};

	// A field ACL, the profile setting and ordinary enum values have different
	// permission rules and wire formats, even when they use identical labels.
	function valuesFor(setting, kind) {
		if (kind === 'field' || kind === 'profile') { return $scope.aclChoices(setting); }
		var options = setting.options;
		var values = Object.values(options.enumValues).map(String).filter(function(value) {
			return value !== 'acl_hidden';
		});
		if (!options.notNull && values.indexOf('0') < 0) { values.unshift('0'); }
		return values;
	}

	var dialog, opener;
	$scope.openChoice = function(setting, kind, event) {
		if (!setting || $scope.choice || (kind === 'field' && setting.acl == null)) { return; }
		dialog = document.getElementById('lup-settings-choice');
		opener = event.currentTarget;
		var current = kind === 'field' ? $scope.visibilityLabel(setting) : setting.value;
		var options = valuesFor(setting, kind).map(function(value) {
			return {value:value, selected:String(current) === value,
				locked:kind === 'field' && !$scope.aclAllowed(setting, value)};
		});
		var choice = $scope.choice = {
			setting:setting, kind:kind, options:options,
			title:kind === 'profile' ? 'SETTINGS_PROFILE_AUDIENCE' : setting.displayLabel,
			limited:options.some(function(option) { return option.locked; })
		};
		// Let ng-repeat render first. The native modal keeps the rest of the
		// page inert, including keyboard navigation and the desktop sidebar.
		$timeout(function() {
			if (!currentView() || $scope.choice !== choice || !dialog.isConnected) { return; }
			dialog.oncancel = function(e) {
				e.preventDefault();
				$scope.$evalAsync($scope.dismissChoice);
			};
			dialog.showModal();
			var selected = dialog.querySelector('[aria-pressed="true"]:enabled');
			if (selected) { selected.focus(); }
		}, 0, false);
	};

	$scope.dismissChoice = function() {
		if (!dialog) { return; }
		dialog.oncancel = null;
		if (dialog.open) { dialog.close(); }
		if (opener.isConnected) { opener.focus({preventScroll:true}); }
		$scope.choice = dialog = opener = null;
	};
	$scope.$on('$destroy', $scope.dismissChoice);

	$scope.moveChoiceFocus = function(event) {
		var buttons = event.currentTarget.querySelectorAll('button:enabled');
		if (!buttons.length) { return; }
		var current = Array.prototype.indexOf.call(buttons, event.target);
		var next;
		switch (event.key) {
			case 'ArrowDown': next = (current + 1) % buttons.length; break;
			case 'ArrowUp': next = (current + buttons.length - 1) % buttons.length; break;
			case 'Home': next = 0; break;
			case 'End': next = buttons.length - 1; break;
			default: return;
		}
		event.preventDefault();
		buttons[next].focus();
	};

	$scope.chooseOption = function(option) {
		var choice = $scope.choice;
		if (!choice || choice.setting.saving || choice.options.indexOf(option) < 0 || option.locked) { return; }
		var setting = choice.setting;
		var value = option.value;
		if (choice.kind === 'field' && !$scope.aclAllowed(setting, value)) { return; }
		$scope.dismissChoice();
		if (option.selected) { return; }
		if (choice.kind === 'field') {
			setting.acl = value;
			$scope.changeVisibility(setting);
		} else {
			setting.value = value;
			$scope.changeSetting(setting);
		}
	};

	/* Native date/time controls do not consistently emit a useful blur event on
	 * mobile browsers. Save their completed value from ng-change instead. */
	$scope.changeDateSetting = function(setting) {
		var inputType = setting.renderer && setting.renderer.input_type;
		if (inputType === 'date' || inputType === 'time' || inputType === 'datetime-local') {
			$scope.changeSetting(setting);
		}
	};

	$scope.blurSetting = function(setting) {
		var inputType = setting.renderer && setting.renderer.input_type;
		if (inputType !== 'date' && inputType !== 'time' && inputType !== 'datetime-local') {
			$scope.changeSetting(setting);
		}
	};
	
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
	// Also react to the authentication result itself. This covers direct route
	// navigation after the one-time "lup-inited" broadcast has already run.
	$scope.$watch('data.authenticated', function(authenticated) {
		if (authenticated) {
			$scope.init();
		}
	});
});
