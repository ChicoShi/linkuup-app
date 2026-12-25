"use strict";
/**
 * Choose credits before the server checkout. Nothing is charged here.
 * LUP_CONFIG.payments lists the payment methods the server really offers, e.g. ['paypal'].
 * LUP_CONFIG.creditPrice is the price of one credit in euro. Default: the server default of paycreds_rate, 0.01.
 */
angular.module('LUP').service('TopupSrvc', function($mdDialog, $translate) {
	var METHODS = [['paypal', 'account_balance_wallet'], ['card', 'credit_card'], ['apple', 'phone_iphone'], ['google', 'smartphone'], ['bank', 'account_balance']];
	this.open = function(balance) {
		var config = window.LUP_CONFIG || {}, ready = config.payments || [], creditPrice = Number(config.creditPrice) || 0.01, language = $translate.use() || 'de';
		return $mdDialog.show({
			templateUrl: 'js/dialogs/lup-topup-dialog.html?v=' + window.LUP_BUILD,
			parent: angular.element(document.body), clickOutsideToClose: true, escapeToClose: true,
			controller: ['$scope', function($scope) {
				$scope.topup = {
					balance: balance || 0, euro: 20, amounts: [5, 10, 20, 50, 100],
					methods: METHODS.map(function(m) { return {name: 'TOPUP_' + m[0].toUpperCase(), icon: m[1], ready: ready.indexOf(m[0]) >= 0}; }),
					format: function(n) { return Number(n).toLocaleString(language); },
					credits: function(euro) { return Math.round(euro / creditPrice); },
					money: function(euro) { return euro.toLocaleString(language, {style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0}); },
					close: function() { $mdDialog.cancel(); },
					next: function() { $mdDialog.hide({credits: $scope.topup.credits($scope.topup.euro)}); }
				};
			}]
		});
	};
});
