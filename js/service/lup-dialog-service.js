"use strict";
angular.module('LUP').
service('DialogSrvc', function($q, $mdDialog, $mdSidenav, RequestSrvc, LoadingSrvc) {
	
	var DialogSrvc = this;
	DialogSrvc.versionedTemplate = function(templateUrl) {
		return templateUrl.indexOf('?') === -1 ? templateUrl + '?v=' + window.LUP_BUILD : templateUrl;
	};
	
	//////////////////
	// --- Base --- //
	//////////////////
	DialogSrvc.lastDialog = [];
	var dialogActive = false;
	var showNextDialog = function() {
		var next = DialogSrvc.lastDialog[0];
		if (dialogActive || !next) return;
		dialogActive = true;
		var finish = function(accepted, value) {
			DialogSrvc.lastDialog.shift();
			dialogActive = false;
			if (accepted) next.q.resolve(value);
			else next.q.reject(value);
			showNextDialog();
		};
		// Handle both outcomes on this promise. An ignored finally() used to
		// create an extra unhandled rejection whenever a queued dialog closed.
		$mdDialog.show(next.config).then(function(value) { finish(true, value); },
			function(reason) { finish(false, reason); });
	};
	// A second tap must not put the same window with the same content in the queue again.
	var isWaiting = function(config) {
		var content = config.content;
		return !!content && DialogSrvc.lastDialog.some(function(entry) {
			var other = entry.config.content;
			return entry.config.templateUrl === config.templateUrl && !!other &&
				Object.keys(content).every(function(key) { return content[key] === other[key]; });
		});
	};
	DialogSrvc.show = function(config) {
		console.log('DialogSrvc.show()', config, DialogSrvc.lastDialog);
		if (isWaiting(config)) return $q.reject();
		var q = $q.defer();
		DialogSrvc.lastDialog.push({config: config, q: q});
		showNextDialog();
		return q.promise;
	};
	// After a step back in the browser: what still waits belongs to the page people have just left.
	// Messages have no template of their own. They matter on every page and stay.
	DialogSrvc.dropWaiting = function() {
		var dropped = [];
		DialogSrvc.lastDialog = DialogSrvc.lastDialog.filter(function(entry, index) {
			var stays = (dialogActive && index === 0) || !entry.config.templateUrl;
			if (!stays) { dropped.push(entry); }
			return stays;
		});
		dropped.forEach(function(entry) { entry.q.reject(); });
	};
	
	/////////////////
	// --- API --- //
	/////////////////
	DialogSrvc.openAjaxDialog = function(module, method, title) {
		console.log('DialogSrvc.openAjaxDialog()', module, method);
		var ErrorSrvc = window.angular.element(window.document.body).injector().get('ErrorSrvc')
		$mdSidenav('left').close();
//		$mdSidenav('right').close();
		var opened = LoadingSrvc.viewRevision;
		return RequestSrvc.gwfPage(module, method).then(function(result) {
			if (opened === LoadingSrvc.viewRevision) return DialogSrvc.loadedPage(title, result);
		}, function(error) {
			if (opened === LoadingSrvc.viewRevision) return ErrorSrvc.showGDOAjaxError(error);
		});
	};

	DialogSrvc.loadedPage = function(title, response) {
		console.log('DialogSrvc.loadedPage()', title, response);
		var html = response.data; // wrap html into DialogController (ugly)
		function DialogController($scope, $mdDialog) {
			$scope.data = {
				html: html,
				title: title,
			};
			$scope.cancel = function() {
				$mdDialog.cancel();
			};
		}
		var config = {
			controller: ['$scope', '$mdDialog', DialogController],
			templateUrl: DialogSrvc.versionedTemplate('js/dialogs/lup-ajax-dialog.html'),
			content: {title: title},
			parent: angular.element(document.body),
			targetEvent: window.event,
			clickOutsideToClose:true,
		};
		// ESC, the backdrop and the close button dismiss a read-only page.
		return DialogSrvc.show(config)['catch'](function(reason) {
			if (reason !== undefined) { return $q.reject(reason); }
		});
	};

	/////////////////////
	// --- Dialogs --- //
	/////////////////////
	DialogSrvc.openImpressum = function() {
		console.log('DialogSrvc.openImpressum()');
		return DialogSrvc.openAjaxDialog('Core', 'Impressum', 'IMPRESSUM');
	};

	DialogSrvc.openTermsOfService = function() {
		console.log('DialogSrvc.openTermsOfService()');
		return DialogSrvc.openAjaxDialog('Register', 'TOS', 'TOS');
	};

	DialogSrvc.openPrivacyInformation = function() {
		console.log('DialogSrvc.openPrivacyInformation()');
		return DialogSrvc.openAjaxDialog('Core', 'Privacy', 'PRIVACY');
	};

	DialogSrvc.openHTMLDialog = function(body, title) {
		console.log('DialogSrvc.openHTMLDialog()');
		let data = { body: body, title: title };
		return DialogSrvc.confirm("js/service/tpl/lup-html-dialog.html", data);
	}

	/////////////////////
	// --- Confirm --- //
	/////////////////////
	DialogSrvc.confirm = function(templateUrl, data) {
		console.log('DialogSrvc.confirm()');
		
		var defer = $q.defer();
		
		function DialogController($scope, $mdDialog) {
			$scope.data = data;
			$scope.ok = function() {
				defer.resolve();
				$mdDialog.cancel();
			};
			$scope.cancel = function() {
				defer.reject();
				$mdDialog.cancel();
			};
		}
		
		DialogSrvc.show({
			controller: ['$scope', '$mdDialog', DialogController],
			templateUrl: DialogSrvc.versionedTemplate(templateUrl),
			content: data || {},
			parent: angular.element(document.body),
			targetEvent: window.event,
			clickOutsideToClose: true,
		})['catch'](function(reason) { defer.reject(reason); });

		return defer.promise;
	};

	// A compact chooser for contextual actions. Unlike confirm(), it returns the
	// chosen action so callers can keep relationship logic out of templates.
	DialogSrvc.menu = function(templateUrl, data) {
		var defer = $q.defer();
		function DialogController($scope, $mdDialog) {
			$scope.data = data;
			$scope.choose = function(action) {
				defer.resolve(action);
				$mdDialog.cancel();
			};
			$scope.cancel = function() {
				defer.reject();
				$mdDialog.cancel();
			};
		}
		DialogSrvc.show({
			controller: ['$scope', '$mdDialog', DialogController],
			templateUrl: DialogSrvc.versionedTemplate(templateUrl),
			content: data || {},
			parent: angular.element(document.body),
			targetEvent: window.event,
			clickOutsideToClose: true,
		})['catch'](function(reason) { defer.reject(reason); });
		return defer.promise;
	};
	
	return DialogSrvc;
});
