'use strict';
angular.module('LUP').
service('LoadingSrvc', function($q, $rootScope, $timeout) {
	
	var LoadingSrvc = this;
	// These tasks describe the current screen. GPS and socket lifetimes are
	// independent. An old completion must never decrement a new screen's task.
	LoadingSrvc.viewRevision = 0;
	LoadingSrvc.leaveView = function() {
		LoadingSrvc.viewRevision++;
		['http', 'ws_rooms_page'].forEach(function(key) {
			if (LoadingSrvc.hasTask(key)) LoadingSrvc.stopTask(key);
		});
	};
	$rootScope.$on('lup-clear-cache', LoadingSrvc.leaveView);
	
	LoadingSrvc.TASKS = {};
	LoadingSrvc.WATCHDOGS = {};
	LoadingSrvc.MAX_VISIBLE_MS = 228000;

	// Geolocation and a few WebSocket callbacks originate outside Angular. Queue
	// a digest whenever task state changes so a later addTask() re-shows the
	// overlay immediately, rather than waiting for unrelated UI activity.
	LoadingSrvc.refreshView = function() {
		$rootScope.$evalAsync(angular.noop);
	};

	LoadingSrvc.watchTask = function(task, maxVisibleMs) {
		if (LoadingSrvc.WATCHDOGS[task]) {
			$timeout.cancel(LoadingSrvc.WATCHDOGS[task]);
		}
		if (maxVisibleMs === 0) {
			return;
		}
		// The global spinner is a visual hint, never an application lock. Older
		// optional requests (gallery, third-party widgets, GPS) can stall; they
		// must not cover the entire app forever.
		LoadingSrvc.WATCHDOGS[task] = $timeout(function() {
			console.warn('LoadingSrvc: releasing stalled task', task);
			LoadingSrvc.stopTask(task);
		}, maxVisibleMs || LoadingSrvc.MAX_VISIBLE_MS);
	};

	LoadingSrvc.clearWatchdog = function(task) {
		if (LoadingSrvc.WATCHDOGS[task]) {
			$timeout.cancel(LoadingSrvc.WATCHDOGS[task]);
			delete LoadingSrvc.WATCHDOGS[task];
		}
	};
	
	LoadingSrvc.addTask = function(task, maxVisibleMs) {
		console.log('LoadingSrvc.addTask()', task);
		LoadingSrvc.TASKS[task] = LoadingSrvc.TASKS[task] || 0;
		LoadingSrvc.TASKS[task] += 1;
		LoadingSrvc.watchTask(task, maxVisibleMs);
		LoadingSrvc.refreshView();
		var view = LoadingSrvc.viewRevision, released = false;
		return function() {
			if (!released && view === LoadingSrvc.viewRevision) LoadingSrvc.removeTask(task);
			released = true;
		};
	};

	LoadingSrvc.hasTask = function(task) {
		return !!LoadingSrvc.TASKS[task];
	};

	LoadingSrvc.removeTask = function(task) {
		console.log('LoadingSrvc.removeTask()', task);
		LoadingSrvc.TASKS[task] = LoadingSrvc.TASKS[task] || 0;
		LoadingSrvc.TASKS[task] -= 1;
		if (LoadingSrvc.TASKS[task] < 0) {
			LoadingSrvc.TASKS[task] = 0;
		}
		if (LoadingSrvc.TASKS[task] === 0) {
			LoadingSrvc.clearWatchdog(task);
		}
		LoadingSrvc.refreshView();
	};

	LoadingSrvc.stopTask = function(task) {
		console.log('LoadingSrvc.stopTask()', task);
		LoadingSrvc.TASKS[task] = 0;
		LoadingSrvc.clearWatchdog(task);
		LoadingSrvc.refreshView();
	};
	
	LoadingSrvc.stopTasks = function() {
		LoadingSrvc.viewRevision++;
		for (var task in LoadingSrvc.WATCHDOGS) {
			LoadingSrvc.clearWatchdog(task);
		}
		LoadingSrvc.TASKS = {};
		LoadingSrvc.refreshView();
	};
	
	LoadingSrvc.countTasks = function() {
		var count = 0;
		var tasks = LoadingSrvc.TASKS;
		for (var task in tasks) {
			if (tasks.hasOwnProperty(task)) {
				count += tasks[task];
			}
		}
		return count;
	};

	// Translation keys for the small startup status line. Keep this derived from
	// active tasks, rather than storing UI state separately from the watchdogs.
	LoadingSrvc.activeTaskKeys = function() {
		var keys = [];
		for (var task in LoadingSrvc.TASKS) {
			if (LoadingSrvc.TASKS.hasOwnProperty(task) && LoadingSrvc.TASKS[task] > 0) {
				keys.push('load_' + task);
			}
		}
		return keys.sort();
	};
	
	LoadingSrvc.isLoading = function() {
		// The location rail has its own in-page loading state.
		return LoadingSrvc.countTasks() > (LoadingSrvc.TASKS.ws_rooms_page || 0);
	};

	return LoadingSrvc;
});
