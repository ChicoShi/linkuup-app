"use strict";
/** Purchase personal GPS tolerance in precise one-metre steps. */
angular.module('LUP').service('DistanceSrvc', function($mdDialog, ConfigSrvc, ErrorSrvc, WebsocketSrvc) {
	var DistanceSrvc = this;

	DistanceSrvc.open = function() {
		return $mdDialog.show({
			controller: DistanceDialogController,
			templateUrl: 'js/dialogs/lup-distance-dialog.html?v=' + window.LUP_BUILD,
			parent: angular.element(document.body),
			clickOutsideToClose: false,
		});
	};

	DistanceDialogController.$inject = ['$scope', '$mdDialog'];
	function DistanceDialogController($scope, $mdDialog) {
		$scope.data = {meters: 100, creditsPerKM: ConfigSrvc.toleranceCreditsKM(), buying: false};
		$scope.rangeMeters = $scope.data.meters;
		$scope.cancel = function() { if (!$scope.data.buying) $mdDialog.cancel(); };
		$scope.validMeters = function() {
			return Number.isInteger($scope.data.meters) && $scope.data.meters >= 1 && $scope.data.meters <= 1000;
		};
		$scope.cost = function() {
			if (!$scope.validMeters()) return null;
			var meters = $scope.data.meters;
			// Match the server rule exactly: no fractional Credits and never undercharge.
			return Math.ceil(meters * $scope.data.creditsPerKM / 1000);
		};
		$scope.update = function(meters) {
			if ($scope.data.buying) return;
			if (meters !== undefined) $scope.data.meters = meters;
			if ($scope.validMeters()) $scope.rangeMeters = $scope.data.meters;
		};
		$scope.buy = function() {
			if ($scope.data.buying || !$scope.validMeters()) { return; }
			var meters = $scope.data.meters;
			var cost = $scope.cost();
			$scope.data.buying = true;
			var request = new GWS_Message().cmd(0x1168).sync().write16(meters);
			return WebsocketSrvc.sendBinary(request).then(function(reply) {
				var credits = reply.read32(), boost = reply.readFloat();
				window.GWF_USER.update({user_credits: credits});
				$mdDialog.hide({meters: meters, credits: cost, boost: boost});
			}, function(error) {
				$scope.data.buying = false;
				return ErrorSrvc.websocketError(error);
			});
		};
	}

	return DistanceSrvc;
});
