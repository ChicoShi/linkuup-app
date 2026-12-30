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
	$scope.deleteNotificationIndex = function(index) {
		console.log('NotificationCtrl.deleteNotificationIndex()', index, $scope.data.notifications.items);
		var lupNotification = $scope.data.notifications.items[index];
		return $scope.deleteNotification(lupNotification);
	};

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
		$scope.data.notifications.reset();
	});

	$scope.init = function() {
		console.log('NotificationCtrl.init()');
		if ($scope.data.authenticated) {
			
			$scope.data.user = GWF_USER; // TODO: make it data.me in root controller	
			
//			$scope.data.notifications.reset();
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
		clearInterval(swipeInterval);
		$('#lup-notification-list .lup-swipeable, #lup-notification-list .md-virtual-repeat-scroller').off('.placeEvents');
	});
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);

	///////////////////
	// --- Swipe --- //
	///////////////////
	$scope.swipeStart = null;
	$scope.swipeDelete = -1;
	$scope.initSwipeHandlers = function() {
		if (destroyed) { return; }
		
		$('#lup-notification-list .md-virtual-repeat-scroller').off('scroll.placeEvents').on('scroll.placeEvents', function(event){
			NotificationSrvc.notificationScrollTop = $(this).scrollTop();
		});

		$('#lup-notification-list .lup-swipeable').off('.placeEvents').on('touchstart.placeEvents mousedown.placeEvents', function(evt){
//			console.log('NotificationCtrl$touchstart()', evt);
			$(this).css('left', 0);
			var x = evt.originalEvent.changedTouches ? evt.originalEvent.changedTouches[0].clientX : evt.originalEvent.clientX;
			$scope.swipeStart = x;
			$scope.swipeStartY = evt.originalEvent.changedTouches ? evt.originalEvent.changedTouches[0].clientY : evt.originalEvent.clientY;
			var id = $(this).attr('data-index');
			$scope.swipeDelete = id;
		});
		$('#lup-notification-list .lup-swipeable').on('touchend.placeEvents mouseup.placeEvents touchcancel.placeEvents', function(evt){
//			console.log('NotificationCtrl$touchend()', evt);
			$scope.swipeStart = null;
			$scope.swipeDelete = null;
			$('.lup-swipeable').css('left', 0);
		});
		$('#lup-notification-list .lup-swipeable').on('touchmove.placeEvents mousemove.placeEvents', function(evt){
//			console.log('NotificationCtrl$touchmove()', evt);
			if ($scope.swipeStart === null) {
				return;
			}

			var x = evt.originalEvent.changedTouches ? evt.originalEvent.changedTouches[0].clientX : evt.originalEvent.clientX;
			var left = x - $scope.swipeStart;
			var y = evt.originalEvent.changedTouches ? evt.originalEvent.changedTouches[0].clientY : evt.originalEvent.clientY;
			if (Math.abs(y - $scope.swipeStartY) > Math.abs(left)) { $scope.swipeStart = null; return; }
			if (Math.abs(left) > 5) {
				$(this).css('left', left);
			}
			if ($scope.swipeStart !== null) {
				if (Math.abs(left) > 128) {
					$scope.swipeStart = null;
					var id = $(this).attr('data-index');
					if ($scope.swipeDelete === id) {
						$scope.swipeStart = null;
						$scope.swipeDelete = null;
						$('.lup-swipeable').css('left', 0);
						$scope.animateDeletion(id, this, left);
					}
				}
			}
			
			// Changed item.... scrolling
//			var id = $(this).attr('data-index');
//			console.log(id, $scope.swipeDelete);
//			if ($scope.swipeDelete !== id) {
//				$scope.swipeStart = null;
//				$scope.swipeDelete = null;
//				$('.lup-swipeable').css('left', 0);
//			}
		});
	};
	
	$scope.animateDeletion = function(id, listItem, left) {
		console.log('NotificationCtrl.animateDeletion()', id, listItem, left);

		// Animate, then delete
		var completed = function() {
			var that = this;
			$scope.deleteNotificationIndex(id).then(function(){
				$(that).css('left', 0).css('opacity', '1.0');
				$scope.swipeDelete = -1;
			})['catch']($scope.catchUnknown);
		};
		
		// Direction
		var mul = left > 0 ? 1 : -1;
		
		// Animate, then delete
		$(listItem).animate({
			left: mul * 320,
			opacity: '0.0',
		}, 250, 'swing', completed);
	};
	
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
