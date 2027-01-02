"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.
	when('/notifications', {
		templateUrl: 'js/pages/notifications/lup-notifications.html?v='+window.LUP_BUILD,
		controller: 'NotificationCtrl',
		params: {
			authCheck: true,
		},
	});
}).controller('NotificationCtrl', function($scope, $rootScope, $q, $translate,
		ErrorSrvc, WebsocketSrvc, TypeSrvc, UserSrvc, RoomSrvc,
		ChatSrvc, NotificationSrvc, HelpSrvc, DialogSrvc, FriendSrvc) {
	var swipeInterval = null;
	var destroyed = false;
	var cacheVersion = 0;
	// Hook Service into view
	$scope.UserSrvc = UserSrvc;
	$scope.NotificationSrvc = NotificationSrvc;
	$scope.FriendSrvc = FriendSrvc;
	
	// Hook services into model.
	LUPNotification['$q'] = $q;
	LUPNotification['UserSrvc'] = UserSrvc;
	LUPNotification['RoomSrvc'] = RoomSrvc;
	LUPNotification.prototype.t = $translate.instant;

	// Notifications may have arrived while this route was not active. Resolve
	// those cached raw records now that their user/room services are available.
	angular.forEach(NotificationSrvc.CACHE, function(notification) {
		if (!notification.TYPE) {
			notification.resolveData(true);
		}
	});

	// Override defaults
	$scope.data.title = "TITLE_NOTIFICATIONS";
	
	$scope.data.activeTab3 = $scope.data.activeTab3 === undefined ? 0 : $scope.data.activeTab3;
	$scope.data.loadingChats = $scope.data.loadingChats ? $scope.data.loadingChats : null;

	// Notifications data for virtual repeat
	$scope.data.notifications = $scope.data.notifications ? $scope.data.notifications : {
		items: [],
		reset: function() {
			console.log("NotificationCtrl$notifications.reset()");
			this.items = [];
			NotificationSrvc.OLDEST = null;
			NotificationSrvc.WORKING = false;
		},
		getItemAtIndex: function (index) {
			if (this.items[index]) {
//				console.log("NotificationCtrl$notifications.getItemAtIndex()", index, this.items[index]);
				return this.items[index];
			}
			if ($scope.data.authenticated) {
				if (NotificationSrvc.shouldLoadMore()) {
					NotificationSrvc.loadMore().then(this.loadedMore.bind(this))['catch']($scope.catchUnknown);
				}
			}
		},
		
		getLength: function () {
			return NotificationSrvc.COUNT;
		},
		loadedMore: function(notifications) {
			console.log("NotificationCtrl$notifications.loadedMore()", notifications);
			this.items = notifications;
		},
	};

	///////////////////////////
	// --- Notifications --- //
	///////////////////////////
	$scope.onNotification = function(event, notification) {
		console.log('NotificationCtrl.onNotification()', notification);
		$scope.data.notifications.items = NotificationSrvc.SORTED;
		setTimeout($scope.updateTabHighlights);
		$scope.showNotifications();
	};
	$scope.$on('lup-notification', $scope.onNotification);
	
	
	$scope.onQueryMessage = function(event, message) {
		console.log('NotificationCtrl.onQueryMessage()', message);
		setTimeout($scope.updateTabHighlights);
	};
	$scope.$on('lup-query-message', $scope.onQueryMessage);


	//////////////////////////////
	// --- Private Messages --- //
	//////////////////////////////
	$scope.sortedQueries = function() {
		// Never reorder the shared live array during an Angular digest. A private
		// sorted copy keeps the message view stable while websocket updates arrive.
		var queries = ChatSrvc.QUERIES.slice();
		queries = queries.sort(function(a,b){
			return b.lastDate() - a.lastDate();
		});
		return queries;
	};
	
	$scope.unreadMessages = function() {
		return ChatSrvc.unreadMessages();
	};

	$scope.selectNotificationTab = function(tab) {
		$scope.data.activeTab3 = tab;
		if (tab === 0) {
			return $scope.loadChats();
		}
		return $scope.showNotifications();
	};
	
	/////////////////////
	// --- Actions --- //
	/////////////////////
	$scope.acceptFriendRequest = function(notification, deny) {
  if (!notification || !notification.friend || notification.working) return;
  if (FriendSrvc.busy && FriendSrvc.busy[notification.friend.id()]) return;
  if (notification.friend.JSON && (!notification.friend.JSON.relation_incoming || notification.friend.isFriend())) return;
  notification.working=true;
  var action=deny ? FriendSrvc.denyFriendRequest : FriendSrvc.acceptFriendRequest;
  return action(notification.friend).then(function(){return $scope.deleteNotification(notification);})
   .finally(function(){notification.working=false;}).catch($scope.catchUnknown);
 };

	///////////////////////
	// --- Mark Read --- //
	///////////////////////
	/**
	 * Mark a notification as read via websocket.
	 */
	$scope.markRead = function(lupNotification) {
		console.log('NotificationCtrl.markRead()', lupNotification);
		if ((!lupNotification) || // Bug?
			lupNotification.read() || // already read
			lupNotification.loading ||  // loading
			($scope.data.activeTab3 != 1) ) { // not visible
			return; // is a bailout
		}
		lupNotification.loading = true;
		// Build websocket payload
		var gwsMessage = new GWS_Message().cmd(0x1142).sync().write32(lupNotification.id());
		// Send and set success/failure handlers.
		WebsocketSrvc.sendBinary(gwsMessage).then(
				$scope.markedRead, function(error){lupNotification.loading=false;return $q.reject(error);})['catch']($scope.catchUnknown);
	};
	
	$scope.markedRead = function(gwsMessage) {
		console.log('NotificationCtrl.markedRead()', gwsMessage);
		NotificationSrvc.markedRead(gwsMessage);
		$scope.updateTabHighlights();
	};

	////////////////////////
	// --- Tab Alerts --- //
	////////////////////////
	$scope.hasUnreadQueries = function() {
		var result = !!ChatSrvc.unreadMessages();

		return result;
	};

	$scope.hasNotifications = function() {
		var result = !!NotificationSrvc.unreadNotificationCount();

		return result;
	};
	
	/**
	 * This function updates the tab buttons with highlight dots.
	 */
	$scope.updateTabHighlights = function() {
		console.log('NotificationCtrl.updateTabHighlights()');
		
		var $ = window.jQuery;
		
		// Queries tab
		var htmlText = $translate.instant('TAB_QUERIES');
		if ($scope.hasUnreadQueries()) {
			htmlText = "<span class=\"lup-tab-alerted\"></span>" +
				htmlText;
		}
		$('.lup-queries-tab').html(htmlText);
		
		// Notification tab
		var htmlText = $translate.instant('TAB_NOTIFICATIONS');
		if ($scope.hasNotifications()) {
			htmlText = "<span class=\"lup-tab-alerted\"></span>" +
				htmlText;
		}
		$('.lup-notifications-tab').html(htmlText);
	};

	/////////////////////
	// --- Queries --- //
	/////////////////////
	$scope.loadChats = function() {
		console.log('NotificationCtrl.loadChats()', $scope.data);
		if ($scope.data.authenticated) {
			if ($scope.data.loadingChats === null) {
				$scope.data.loadingChats = true;
				return ChatSrvc.loadChats(window.GWF_USER.id()).
					then($scope.loadedChats)['catch'](function(error) {
						$scope.data.loadingChats = null; // A later tab selection may retry.
						$scope.catchUnknown(error);
					});
			}
		}
	};
	
	$scope.loadedChats = function(chats) {
		console.log('NotificationCtrl.loadedChats()', chats);
		$scope.data.loadingChats = false;
	};
	
	$scope.deleteChat = function(chat) {
		console.log('NotificationCtrl.deleteChat()', chat);
		var dialogURL = "js/pages/notifications/lup-chat-delete.html?v="+window.LUP_BUILD;
		var dialogData = {
			chat: chat,
		};
		var confirmed = $scope.reallyDeleteChat.bind($scope, chat);
		DialogSrvc.confirm(dialogURL, dialogData).then(confirmed, angular.noop)['catch']($scope.catchUnknown);
	};
	
	$scope.reallyDeleteChat = function(chat) {
		console.log('NotificationCtrl.reallyDeleteChat()', chat);
		ChatSrvc.deleteQuery(chat).then($scope.deletedChat.bind($scope, chat))['catch']($scope.catchUnknown);
	};

	$scope.deletedChat = function(chat) {
		console.log('NotificationCtrl.deletedChat()', chat);
		// Deleting an unopened thread can also remove messages absent from the cache.
		return NotificationSrvc.queryUnreadNotificationCount().then($rootScope.updateNotificationCount);
	};
	
	//////////////////////////////////
	// --- Notification Readfix --- //
	//////////////////////////////////
	/*
	 * The readfix is executed when tab is selected or on init when tab is preselected.
	 * It uses the "jquery visible" plugin in "js/3p" folder.
	 * It is executed a while after tab selection, as the virtual-scroll reqiures time to load the notifications.
	 */
	$scope.showNotifications = function() {
		console.log('NotificationCtrl.showNotifications()');
		if (NotificationSrvc.shouldLoadMore()) {
   return NotificationSrvc.loadMore().then(function(items){$scope.data.notifications.items=items;setTimeout($scope.readfix,100);}).catch($scope.catchUnknown);
  }
  setTimeout($scope.readfix,100);
	};
	
	/**
	 * Check every notification list item if it is visible.
	 * If so, mark it read.
	 * Finds notification via virtual-scroll index integer which matches $scope.notifications.items
	 */
	$scope.readfix = function() {
		if (destroyed) { return; }
		var list = $('#lup-notification-list');
		list.find('md-list-item').each(function(index){
			var item = $(this);
			if (item.visible(true)) {
				var lupNotification = $scope.data.notifications.items[Number(item.attr('data-index'))];
				$scope.markRead(lupNotification);
			}
		});
	};
	
	/////////////////////////////////
	// --- Notification delete --- //
	/////////////////////////////////
	$scope.deleteNotification = function(lupNotification) {
		console.log('NotificationCtrl.deleteNotification()', lupNotification);
		return NotificationSrvc.deleteNotification(lupNotification).then(
				$scope.deletedNotification, ErrorSrvc.websocketMaybeJSONError)['catch']($scope.catchUnknown);
	};

	$scope.deletedNotification = function(lupNotification) {
		console.log('NotificationCtrl.deletedNotification()', lupNotification);
		$scope.data.notifications.items=NotificationSrvc.SORTED;
	};
	
	//////////////////
	// --- Init --- //
	//////////////////
	
	$scope.$on('lup-clear-cache', function() {
		console.log('NotificationCtrl.$on-lup-clear-cache()');
		$scope.data.loadingChats = null;
		cacheVersion++;
		cancelSwipe();
		$scope.data.notifications.reset();
	});

	$scope.init = function() {
		console.log('NotificationCtrl.init()');
		if ($scope.data.authenticated) {
			
			$scope.data.user = GWF_USER; // TODO: make it data.me in root controller	
			
//			cacheVersion++;
		cancelSwipe();
		$scope.data.notifications.reset();
			$scope.data.notifications.items = NotificationSrvc.SORTED;
			
			HelpSrvc.showHelp('notifications', $translate.instant('HELP_NOTIFICATIONS'));
			
			// Update tab notification highlights
			setTimeout($scope.updateTabHighlights);
			
			// Init preselected tab
			if ($scope.data.activeTab3 === 0) {
				$scope.loadChats();
			}
			else if ($scope.data.activeTab3 === 1) {
				$scope.showNotifications();
			}

			// Make initSwipeHandlers an interval once.
			if (!swipeInterval) { swipeInterval = setInterval($scope.initSwipeHandlers, 1500); }
			
			setTimeout(function(){
				$('#lup-notification-list .md-virtual-repeat-scroller').
					animate({scrollTop: NotificationSrvc.notificationScrollTop}, 1000, 'swing', function(){
						
					});
			});
			
		}
	};
	$scope.$on('$destroy', function() {
		destroyed = true;
		cancelSwipe();
		clearInterval(swipeInterval);
		$('#lup-notification-list .lup-swipeable, #lup-notification-list .md-virtual-repeat-scroller').off('.placeEvents');
	});
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);

	///////////////////
	// --- Swipe --- //
	///////////////////
	var swipe = null;
	var deleting = new Set();

	// Virtual rows can be reused before the gesture crosses the threshold.
	function rowID(row) {
		var index = $(row).attr('data-index');
		var item = $scope.data.notifications.items[index];
		var id = item && Number(item.id());
		return Number.isSafeInteger(id) && id > 0 &&
			String(id) === $(row).attr('data-notification-id') ? id : null;
	}

	function restore(row) {
		$(row).css('left', 0).css('opacity', '1.0');
	}

	function endSwipe() {
		if (!swipe) { return; }
		if (swipe.document) {
			swipe.document.removeEventListener('touchstart', cancelSwipe, true);
		}
		swipe = null;
	}

	function cancelSwipe() {
		if (swipe) { restore(swipe.row); }
		endSwipe();
	}

	function swipePoint(e) {
		if (!e.changedTouches) { return e.touches ? null : e; }
		if (!e.touches || e.touches.length !== 1 || e.changedTouches.length !== 1) { return null; }
		var point = e.changedTouches[0];
		return point.identifier != null && point.identifier === e.touches[0].identifier ? point : null;
	}

	$scope.initSwipeHandlers = function() {
		if (destroyed) { return; }
		$('#lup-notification-list .md-virtual-repeat-scroller').off('scroll.placeEvents').on('scroll.placeEvents', function(){
			NotificationSrvc.notificationScrollTop = $(this).scrollTop();
		});
		var rows = $('#lup-notification-list .lup-swipeable').off('.placeEvents');
		rows.on('touchstart.placeEvents mousedown.placeEvents', function(evt) {
			cancelSwipe();
			var id = rowID(this);
			if (!id || deleting.has(id) || !$scope.data.authenticated) { return; }
			var e = evt.originalEvent;
			var point = swipePoint(e);
			if (!point || (!e.changedTouches && e.button !== 0)) { return; }
			swipe = {id: id, row: this, x: point.clientX, y: point.clientY,
				finger: e.changedTouches ? point.identifier : null};
			// A second finger can land outside the list and lift before the next move.
			if (e.changedTouches && this.ownerDocument) {
				swipe.document = this.ownerDocument;
				swipe.document.addEventListener('touchstart', cancelSwipe, true);
			}
		});
		rows.on('touchend.placeEvents mouseup.placeEvents touchcancel.placeEvents', cancelSwipe);
		rows.on('touchmove.placeEvents mousemove.placeEvents', function(evt) {
			if (!swipe) { return; }
			var e = evt.originalEvent;
			var point = swipePoint(e);
			if (!point || (e.changedTouches ? point.identifier !== swipe.finger :
				swipe.finger !== null || e.buttons !== 1)) { return cancelSwipe(); }
			var left = point.clientX - swipe.x;
			if (this !== swipe.row || rowID(this) !== swipe.id ||
				Math.abs(point.clientY - swipe.y) > Math.abs(left)) {
				return cancelSwipe();
			}
			if (Math.abs(left) > 5) { $(this).css('left', left); }
			if (Math.abs(left) > 128) {
				var id = swipe.id;
				endSwipe();
				animateDeletion(id, this, left);
			}
		});
	};

	function animateDeletion(id, row, left) {
		var version = cacheVersion;
		deleting.add(id);
		function finish() {
			deleting.delete(id);
			restore(row);
		}
		$(row).animate({left: left > 0 ? 320 : -320, opacity: '0.0'}, 250, 'swing', function() {
			// A new event may now occupy the old index. Never delete by position.
			if (destroyed || cacheVersion !== version || !$scope.data.authenticated ||
				$scope.data.activeTab3 !== 1) { return finish(); }
			var matches = $scope.data.notifications.items.filter(function(item) {
				return item && Number(item.id()) === id;
			});
			if (matches.length !== 1 || matches[0].working ||
				NotificationSrvc.SORTED.indexOf(matches[0]) < 0) {
				return finish();
			}
			$scope.deleteNotification(matches[0]).finally(finish);
		});
	}

	////////////////////////////////////////
	// --- Notification comment popup --- //
	////////////////////////////////////////
	$rootScope.showComment = function(commentText, rating) {
		console.log('NotificationCtrl.showComment()', commentText, rating);
		var templateUrl = 'js/pages/notifications/lup-room-comment-dialog.html?v='+window.LUP_BUILD;
		function DialogController($scope, $mdDialog) {
			$scope.data = {
				commentText: commentText,
				rating: rating,
			};
			$scope.ok = function() {
				$mdDialog.cancel();
			};
		}
		DialogSrvc.show({
			controller: ['$scope', '$mdDialog', DialogController],
			templateUrl: templateUrl,
			parent: angular.element(document.body),
			targetEvent: window.event,
			clickOutsideToClose: false,
		});

	};
	
});
