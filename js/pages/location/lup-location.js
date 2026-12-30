"use strict";
angular.module('LUP').config(function($routeProvider) {
	$routeProvider.when('/location/:id', {
		templateUrl: 'js/pages/location/html/lup-location.html?v='+window.LUP_BUILD,
		controller: 'LocationCtrl',
		params: {
			authCheck: true,
			gotoTab: 0,
		}
	});
	$routeProvider.when('/location/:id/chat', {
		templateUrl: 'js/pages/location/html/lup-location.html?v='+window.LUP_BUILD,
		controller: 'LocationCtrl',
		params: {
			authCheck: true,
			gotoTab: 1,
		},
	});
	$routeProvider.when('/location/:id/visitors', {
		templateUrl: 'js/pages/location/html/lup-location.html?v='+window.LUP_BUILD,
		controller: 'LocationCtrl',
		params: {
			authCheck: true,
			gotoTab: 2,
		},
	});
}).controller('LocationCtrl', function($scope, $location, $route, $routeParams, $mdDialog, $translate, $timeout,
		RoomSrvc, CommentSrvc, ChatSrvc, UserSrvc, AuthSrvc, LikeSrvc, FriendSrvc,
		WebsocketSrvc, ErrorSrvc, DialogSrvc, HelpSrvc, PositionSrvc, ConfigSrvc, ShoutSrvc) {
	
	$scope.LikeSrvc = LikeSrvc;
	$scope.FriendSrvc = FriendSrvc;
	$scope.ChatSrvc = ChatSrvc;
	
	$scope.data.room = $scope.data.room||RoomSrvc.BLANK_ROOM;
	$scope.data.message = '';
	$scope.data.roomReady = false;
	$scope.data.roomLoadFailed = false;
	$scope.data.newRoomMessages = false;
	$scope.data.topComments = $scope.data.topComments || [];
	// Each room starts fresh. Visited panels keep their DOM and scroll position
	// while Material disconnects their watchers until they become visible again.
	$scope.data.selectedTab = 0;
	$scope.data.chatOpened = false;
	$scope.data.visitorsOpened = false;
	$scope.data.manualLocationTab = false;
	$scope.data.rating = 0;
	$scope.data.commentText = '';
	$scope.data.commentInput = '';
	$scope.data.showInput = true;
	var visitorCache = {source: null, signature: '', users: []};
	var chatScrollElement = null, tail;

	function getChatScrollElement() {
		return document.querySelector('.location-chat-surface .chat-msgs');
	}

	function clearNewMessages() {
		if (!$scope.data.newRoomMessages) { return; }
		$scope.$evalAsync(function() {
			if (!disposed && $scope.data.selectedTab === 1 && tail.following()) {
				$scope.data.newRoomMessages = false;
			}
		});
	}

	var disposed = false, moved = false, initialScrollPending = false;
	$scope.data.chatJoining = false;
	$scope.data.roomSending = false;
	// Bind on actual template load, including late arrivals and re-created tabs.
	$scope.bindChatScroll = function() {
		$timeout(function() {
			if (disposed) { return; }
			var element = getChatScrollElement();
			if (!element || element === chatScrollElement) { return; }
			if (chatScrollElement) {
				window.jQuery(chatScrollElement).off('.lupRoomMessages');
				tail.dispose();
			}
			chatScrollElement = element;
			tail = window.LupChatTail(element, function() {
				return !disposed && $scope.data.selectedTab === 1;
			}, clearNewMessages);
			window.jQuery(element).on('wheel.lupRoomMessages touchstart.lupRoomMessages', function() {
				moved = true;
				tail.scrolled();
			}).on('scroll.lupRoomMessages', function() {
				tail.scrolled();
				if (!tail.following()) { moved = true; }
			});
			// A fast join can finish before ng-include has mounted the list.
			if (initialScrollPending) { $scope.scrollChatToBottom(true); }
		}, 0, false);
	};

	$scope.init = function() {
		console.log('LocationCtrl.init()', $routeParams.id);
		$scope.bindChatScroll();
		if ($scope.data.authenticated) {
			$scope.data.user = GWF_USER;
			$scope.data.roomLoadFailed = false;
			RoomSrvc.withRoom($routeParams.id).then($scope.loadedRoom)['catch'](function(error) {
				if (disposed) { return; }
				$scope.data.roomLoadFailed = true;
				$scope.catchUnknown(error);
			});
			$scope.data.topComments = $scope.data.topComments || [CommentSrvc.BLANK_COMMENT()];
			HelpSrvc.showHelp('help_location', $translate.instant('HELP_LOCATION'));
		}
	};
	
    var gastroDestroyed = false;
    $scope.data.gastroAvailable = false;
    $scope.data.gastroState = 'idle';
    var gastroSequence = 0;
    $scope.refreshGastro = function() {
        var sequence = ++gastroSequence, room = $scope.data.room, rid = String(room.id());
        $scope.data.gastroAvailable = false;
        $scope.data.gastroOrdering = false;
        if (!['app.localhost','localhost','127.0.0.1'].includes(location.hostname)) {
            $scope.data.gastroState = 'unavailable'; return Promise.resolve();
        }
        $scope.data.gastroState = 'loading';
        var abort = new AbortController(), timer = setTimeout(function(){abort.abort();},10000);
        function current(){return !gastroDestroyed && sequence===gastroSequence && String($scope.data.room.id())===rid;}
        // "unavailable" is the local pilot gate above, "forbidden" is the answer of the server.
        // Ordering is for members. Guests get "forbidden" there, which is no outage: show them the public card instead.
        function load(method) {
            return fetch('/backend/index.php?_mo=LinkUUp&_me='+method+'&_fmt=json&_ajax=1&room='+encodeURIComponent(rid),{credentials:'same-origin',signal:abort.signal}).then(function(r){
                if(r.status===403 && method==='GastroLocal')return load('GastroMenu');
                if(!r.ok){var failure=new Error('Gastro request failed');failure.gastroState=r.status===403?'forbidden':'service';throw failure;}
                return r.json();
            });
        }
        return load($scope.data.authenticated===false?'GastroMenu':'GastroLocal')
            .then(function(raw){var g=raw && (raw.data||raw);if(!g || typeof g.canManage!=='boolean')throw new Error('Invalid Gastro response');
                $scope.$evalAsync(function(){if(!current())return;
                    $scope.data.gastroAvailable=!!(g.canManage||g.menuPublished||g.orderingEnabled||(Array.isArray(g.orders)&&g.orders.length));
                    $scope.data.gastroOrdering=!!g.orderingEnabled;
                    $scope.data.gastroState='ready';
                    $scope.$emit('lup-gastro-context',$scope.data.gastroAvailable?{id:rid,name:room.name(),canManage:g.canManage}:null);
                });
            }).catch(function(failure){$scope.$evalAsync(function(){if(current())$scope.data.gastroState=(failure && failure.gastroState)||'error';});})
            .finally(function(){clearTimeout(timer);});
    };
    function notifyGastro(frame, message) {
        if (!gastroDestroyed && frame && frame.contentWindow) frame.contentWindow.postMessage(message, location.origin);
    }
    $scope.openGastro = function(review, operator) {
        review=review===true;
        if (gastroDestroyed) return;
        if (!review && ($scope.data.gastroState !== 'ready' || !$scope.data.gastroAvailable)) return $mdDialog.show({
            locals: {cardData:$scope.data, retryCard:function(){return $scope.refreshGastro();}, showCard:function(){$scope.openGastro();}},
            // The build renames the injected services after the parameters, so both must carry the same name.
            controller: ['$scope', '$mdDialog', 'cardData', 'retryCard', 'showCard', function($scope, $mdDialog, cardData, retryCard, showCard) {
                $scope.cardData=cardData;
                $scope.close=function(){$mdDialog.hide();};
                $scope.retry=function(){return retryCard();};
                $scope.openCard=function(){$mdDialog.hide();showCard();};
            }],
            templateUrl: 'js/dialogs/lup-no-menu-dialog.html?v='+window.LUP_BUILD,
            parent: angular.element(document.body),
            clickOutsideToClose: true,
            escapeToClose: true
        });
        if (!['app.localhost','localhost','127.0.0.1'].includes(location.hostname)) return;
        var id = String($scope.data.room.id());
        var d = document.getElementById('lup-gastro-sheet');
        if (!d) {
            d = document.createElement('dialog');d.id='lup-gastro-sheet';
            var close=document.createElement('button');close.type='button';close.innerHTML='<i class="material-icons" aria-hidden="true">close</i>';close.className='place-dialog-close';close.setAttribute('aria-label',$translate.instant('GASTRO_CLOSE'));close.onclick=function(){d.close()};
            var frame=document.createElement('iframe');frame.title=$translate.instant('GASTRO_CARD');frame.addEventListener('load',function(){d.classList.remove('has-dialog');notifyGastro(frame,{type:'gastro-visibility',visible:d.open});if(d.open)notifyGastro(frame,{type:'gastro-refresh'})});d.addEventListener('close',function(){notifyGastro(frame,{type:'gastro-visibility',visible:false})});d.appendChild(close);d.appendChild(frame);document.body.appendChild(d);
        }
        var mode=review?'review':operator===true?'operator':'public';
        if(d.dataset.room!==id || d.dataset.mode!==mode){d.dataset.room=id;d.dataset.mode=mode;d.querySelector('iframe').src='preview/gastro/embed.html?room='+encodeURIComponent(id)+'&mode='+mode+'&v='+encodeURIComponent(window.LUP_BUILD||'gastro-equal-tabs424');}
        d.showModal();
        notifyGastro(d.querySelector('iframe'),{type:'gastro-refresh',visible:true});
    };
    $scope.$on('$routeChangeStart',function(){gastroDestroyed=true;});
    $scope.$on('lup-open-gastro',function(event,id){if($scope.data.room && String($scope.data.room.id())===String(id))$scope.openGastro(false,true);});
    function closeGastroFromFrame(event) {
        var d=document.getElementById('lup-gastro-sheet');
        var frame=d && d.querySelector('iframe');
        if(gastroDestroyed || event.origin!==location.origin || !frame || event.source!==frame.contentWindow || !event.data) return;
        if(event.data.type==='gastro-close') d.close();
        if(event.data.type==='gastro-dialog') d.classList.toggle('has-dialog',event.data.open===true);
    }
    window.addEventListener('message',closeGastroFromFrame);
    $scope.$on('$destroy',function(){gastroDestroyed=true;window.removeEventListener('message',closeGastroFromFrame);var d=document.getElementById('lup-gastro-sheet');if(d)d.remove();});
	$scope.loadedRoom = function(room) {
		if (disposed) { return; }
		console.log('LocationCtrl.loadedRoom()', room);
		$scope.data.room = room;
		$scope.data.roomReady = true;
        $scope.refreshGastro();
		$scope.afterLoadedRoom();
	};
	
	$scope.inChatRange = function() {
		return !!($scope.data.room && $scope.data.room.inChatRange && $scope.data.room.inChatRange());
	};

	$scope.headerRoomName = function() {
		var name = $scope.data.room && $scope.data.room.name ? $scope.data.room.name() : '';
		if (!name) {
			return '';
		}
		// Test rooms such as "Braunschweig Chat" are named for the chat, but
		// an out-of-range visitor is only viewing the place and its comments.
		return $scope.inChatRange() ? name : name.replace(/\s+Chat$/i, '');
	};

	// A room without an individually supplied photo must not inherit the generic
	// Braunschweig artwork. The detail hero uses the room's own category instead.
	$scope.locationVisual = function(room) {
		var visuals = {
			'1': {icon:'public', class:'location-category-country'},
			'2': {icon:'location_city', class:'location-category-city'},
			'3': {icon:'local_bar', class:'location-category-bar'},
			'4': {icon:'sports_bar', class:'location-category-bar'},
			'5': {icon:'local_cafe', class:'location-category-cafe'},
			'11': {icon:'nightlife', class:'location-category-club'},
			'12': {icon:'theater_comedy', class:'location-category-culture'},
			'13': {icon:'sports_soccer', class:'location-category-sport'},
			'14': {icon:'restaurant', class:'location-category-food'},
			'15': {icon:'park', class:'location-category-outdoors'},
			'16': {icon:'school', class:'location-category-education'},
			'17': {icon:'account_balance', class:'location-category-education'},
			'18': {icon:'local_hospital', class:'location-category-health'},
		};
		var category = room && room.category ? room.category() : null;
		return visuals[String(category)] || {icon:'place', class:'location-category-default'};
	};

	// City and country rooms are regional conversations, not a single physical
	// doorstep. Venue-only QR Cuddles and directions stay reserved for places.
	$scope.isRegionalRoom = function(room) {
		var category = Number(room && room.category && room.category());
		return category === 1 || category === 2;
	};

	$scope.showNearbyLocations = function() {
		return $location.path('/locations');
	};
	
	$scope.afterLoadedRoom = function() {
		console.log('LocationCtrl.afterLoadedRoom()', $scope.data.room.id());
		/* Do not read the tab from Angular's internal route object.  That object
		 * is rebuilt while a room payload arrives and can lose our custom
		 * `gotoTab` value.  Reading the actual route keeps Chat/Online selected
		 * after the asynchronous room request has completed. */
		var currentPath = $location.path();
		var requestedTab = /\/chat$/.test(currentPath) ? 1 :
			(/\/visitors$/.test(currentPath) ? 2 : 0);
		var applyTab = function() {
			if (disposed) { return; }
			// A delayed position or room response must never undo a newer selection.
			if ($scope.data.manualLocationTab) { return; }
			var tab = requestedTab;
			/* Reading who is visibly present is an information view. Only Chat is
			 * access-controlled by the physical radius; otherwise Online visibly
			 * opens and then gets reset to Location after the room payload arrives. */
			if (tab === 1 && !$scope.inChatRange()) {
				tab = 0;
			}
			$scope.data.selectedTab = tab;
		};

		// Only a requested chat needs a position before it can be selected.
		if (requestedTab === 1 && !PositionSrvc.hasPosition(true)) {
			PositionSrvc.probe().then(applyTab, applyTab)['catch']($scope.catchUnknown);
		}
		else {
			applyTab();
		}

		$scope.loadTopComments();
		CommentSrvc.withOwnComment($scope.data.room).
			then($scope.loadedOwnComment)['catch']($scope.catchUnknown);
	};
	
	$scope.loadTopComments = function() {
		return CommentSrvc.withTopComments($scope.data.room).then($scope.loadedTopComments)['catch']($scope.catchUnknown);
	};
	
	$scope.loadedOwnComment = function(gwsMessage) {
		console.log('LocationCtrl.loadedOwnComment()', gwsMessage.dump());
		var ownComment = CommentSrvc.parseOwnCommentMessage(gwsMessage);
		if (!ownComment) {
			return;
		}
		$scope.data.rating = ownComment.rating;
		$scope.data.commentText = ownComment.commentText;
		$scope.data.commentInput = ownComment.commentInput;
		$scope.data.likes = ownComment.likes;
	};
	
	$scope.saveComment = function() {
		console.log('LocationCtrl.saveComment()');
		CommentSrvc.saveComment($scope.data.room, $scope.data.commentInput).
			then($scope.savedComment, ErrorSrvc.websocketFormError)['catch']($scope.catchUnknown);
	};
	
	$scope.savedComment = function() {
		console.log('LocationCtrl.savedComment()');
		$scope.data.showInput = false;
		// Refresh comments and the aggregate rating immediately after saving.
		// The vote response updates the server immediately. Force a fresh room
		// payload here instead of reusing the previous card from the local cache,
		// otherwise the visible vote counter can remain at its old value.
		return RoomSrvc.withRoom($scope.data.room.id(), true).then(function(room) {
			$scope.data.room = room;
			return $scope.loadTopComments();
		}).then(function() {
			return CommentSrvc.withOwnComment($scope.data.room);
		}).then($scope.loadedOwnComment).then(function() {
			return ErrorSrvc.showMessage($translate.instant('MSG_VOTE_SAVED'), $translate.instant('MSGT_THX'));
		})['catch']($scope.catchUnknown);
	};

	$scope.loadedTopComments = function(topComments) {
		console.log('LocationCtrl.loadedTopComments()', topComments);
		$scope.data.topComments = topComments.length ? topComments : [CommentSrvc.BLANK_COMMENT()];
	};
	
	$scope.gotoComments = function(room) {
		console.log('LocationCtrl.gotoComments()', room);
		$location.path("/location/"+room.id()+"/comments");
	};

	/* A location cuddle is intentionally verified at the physical place.  The
	 * dialog explains the QR step; it does not pretend that a local click has
	 * already produced a counted cuddle. */
	$scope.showLocationCuddle = function(event) {
		if (event) {
			event.stopPropagation();
		}
		return DialogSrvc.confirm('js/pages/locations/lup-location-cuddle-dialog.html', {
			room: $scope.data.room,
		});
	};

	/* The field is optional until QR-confirmed venue cuddles are stored by the
	 * backend. Returning zero is intentional: a missing server value must never
	 * be replaced with visitor counts or a decorative number. */
	$scope.roomCuddles = function(room) {
		return Math.max(0, Number(room && room.JSON && room.JSON.room_cuddles) || 0);
	};

	$scope.ratingTier = function(rating) {
		rating = Number(rating) || 0;
		if (rating >= 10) { return 'crystal'; }
		if (rating >= 8) { return 'azure'; }
		if (rating >= 5) { return 'gold'; }
		if (rating >= 3) { return 'amber'; }
		return 'ember';
	};

	//////////////////
	// --- Vote --- //
	//////////////////
	$scope.onVoteDialog = function(event) {
		console.log('LocationCtrl.onVoteDialog()');
		var room = $scope.data.room;
		var oldRating = Number($scope.data.rating);
		if (!Number.isInteger(oldRating) || oldRating < 1 || oldRating > 10) { oldRating = 0; }
		var oldComment = $scope.data.commentInput;
		var scope = $scope;
		
		var DialogController = ['$scope', '$mdDialog', function($scope, $mdDialog) {
			$scope.room = room;
			$scope.data = {};
			$scope.data.rating = oldRating;
			$scope.data.comment = oldComment;
			$scope.scope = scope;
			$scope.cancel = function() {
				$mdDialog.cancel();
			};
			$scope.vote = function() {
				// The rating component has an isolate scope. Keep the selected value
				// explicitly on this dialog scope before it is destroyed.
				$scope.data.rating = Number($scope.data.rating) || 0;
				if (!Number.isInteger($scope.data.rating) || $scope.data.rating < 1 || $scope.data.rating > 10) {
					return;
				}
				$mdDialog.cancel();
				scope.onRoomVoteComment($scope.data.rating, $scope.data.comment);
			};
			$scope.setRating = function(rating) {
				$scope.data.rating = Number(rating) || 0;
			};
		}];
		
		// Return promise
		return $mdDialog.show({
			controller: DialogController,
			templateUrl: 'js/dialogs/lup-room-vote-dialog.html?v='+window.LUP_BUILD,
			parent: angular.element(document.body),
			targetEvent: event,
			clickOutsideToClose:true,
//			fullscreen: true, //$scope.customFullscreen // Only for -xs, -sm breakpoints.
		}).catch(function(reason) {
			// Angular Material resolves a normal close with an undefined reason.
			// Do not turn that into a false console error.
			if (reason) {
				console.error('Location vote dialog could not open', reason);
			}
		});

	};

	$scope.onRoomVoteComment = function(rating, commentText) {
		commentText = (commentText || '').trim();
		$scope.data.rating = rating;
		$scope.data.commentInput = commentText;
		return $scope.onVoteRoom(rating).then(function() {
			// A rating is useful on its own. Only create/update a comment when the
			// visitor actually wrote one; an empty review must not block voting.
			return commentText ? CommentSrvc.saveComment($scope.data.room, commentText) : null;
		}).then($scope.savedComment)['catch'](ErrorSrvc.websocketError);
	};
	

	$scope.onVoteRoom = function(rating) {
		console.log('LocationCtrl.onVoteRoom()', rating);
		var roomId = $scope.data.room.id();
		var gwsMessage = new GWS_Message().cmd(0x1120).sync().write32(roomId).write8(rating);
		return WebsocketSrvc.sendBinary(gwsMessage).then($scope.onVoted);
	};
	
	$scope.onVoted = function(gwsMessage) {
		console.log('LocationCtrl.onVoted()', gwsMessage);
		RoomSrvc.parseRoomsMessage(gwsMessage);
	};

	//////////////////
	// --- Chat --- //
	//////////////////
	/** 350 m or 1,2 km */
	function distanceText(km) {
		km = Number(km) || 0;
		return km < 1 ? Math.round(km * 1000) + ' m' :
			km.toLocaleString($translate.use() || 'de', {maximumFractionDigits: 1}) + ' km';
	}
	// Any newer tab choice supersedes an outstanding GPS request, even if
	// the user leaves Online and returns to Location before the reply.
	var chatIntent = 0;
	$scope.chooseLocationTab = function() {
		++chatIntent;
		$scope.data.manualLocationTab = true;
	};
	$scope.joinChat = function(event, selectTab) {
		var room = $scope.data.room, tab = $scope.data.selectedTab, intent = ++chatIntent;
		function current() {
			return !disposed && intent === chatIntent && room === $scope.data.room && tab === $scope.data.selectedTab;
		}
		function finish() {
			if (!current()) { return; }
			if ($scope.inChatRange()) {
				if (selectTab) {
					$scope.chooseLocationTab();
					$scope.data.selectedTab = 1;
					// md-on-select performs the single server join.
					return;
				}
				return $scope.chatVisible();
			}
			var msg = $translate.instant('MSG_JOIN_TOO_FAR', {
				current_distance: distanceText(room.distance()),
				needed_distance: distanceText(room.radius()),
				room_name: room.name(),
			});
			return DialogSrvc.openHTMLDialog(`<p>${msg}</p>`, room.name());
		}
		// A location check only makes sense with a real browser position. Ask at
		// the moment the person actually enters the chat; this is a user gesture,
		// so Chromium can show a fresh permission prompt after an F5 reload.
		if (!PositionSrvc.hasPosition(true)) {
			return PositionSrvc.probe().then(function(position) {
				if (current()) { return $scope.updatePosition(position); }
			}).then(finish, function(error) {
				if (!current()) { return; }
				return DialogSrvc.openHTMLDialog(
					'<p>' + $translate.instant('LOCATION_PERMISSION_COPY') + '</p>',
					$translate.instant('LOCATION_PERMISSION_TITLE'));
			})['catch']($scope.catchUnknown);
		}
		return finish();
	};

	$scope.chatVisible = function() {
		console.log('LocationCtrl.chatVisible()', $scope.data.room);
		// The room payload can briefly still show the own avatar after a route or
		// websocket transition.  That visual state is not proof of a live server
		// membership. Re-join idempotently so the server remains authoritative and
		// a visible composer can never point at a room that was already parted.
		if (disposed || !$scope.inChatRange() || $scope.data.chatJoining) {
			return;
		}
		var room = $scope.data.room;
		$scope.bindChatScroll();
		$scope.data.chatJoining = true;
		return ChatSrvc.join(room).then(function() {
			if (disposed || room !== $scope.data.room) { return; }
			if ($scope.data.selectedTab !== 1) { return; }
			$scope.joinedRoom();
			if (!moved) {
				initialScrollPending = true;
				$scope.scrollChatToBottom(true);
			}
		}).finally(function() {
			if (!disposed) { $scope.data.chatJoining = false; }
		})['catch'](function(error) {
			if (!disposed) { return $scope.catchUnknown(error); }
		});
	};

	// The top "Chat" control is always a valid way to inspect a location's
	// conversation. Joining remains protected by the same GPS radius check as
	// the primary "Chat betreten" action.
	// Use the existing location check and server membership flow for the new CTA.
	$scope.primaryLocationAction = function(event) {
		if ($scope.inChatRange() || $scope.isRegionalRoom($scope.data.room)) {
			event.preventDefault();
			return $scope.openPlaceChat(event);
		}
		// Outside a venue this remains an ordinary directions link. Chat's
		// separate GPS and server membership checks are unchanged.
	};

	$scope.openPlaceChat = function(event) {
		$scope.chooseLocationTab();
		if ($scope.inChatRange()) { $scope.data.selectedTab = 1; return; }
		return $scope.joinChat(event, true);
	};

	$scope.openChatTab = function() {
		if ($scope.inChatRange()) {
			$scope.chooseLocationTab();
			$scope.data.chatOpened = true;
			return $scope.chatVisible();
		}
	};
	
	$scope.joinedRoom = function() {
		console.log('LocationCtrl.joinedRoom()');
		HelpSrvc.showHelp('help_chat', $translate.instant('HELP_CHAT'));
	};

	$scope.scrollChatToBottom = function(initial) {
		// Joining is asynchronous. Never steal the keyboard or interrupt reading.
		var room = $scope.data.room;
		return $timeout(function() {
			if (disposed || room !== $scope.data.room || $scope.data.selectedTab !== 1) { return; }
			if (initial && (moved || !initialScrollPending)) { return; }
			var el = getChatScrollElement();
			if (!el || !el.clientHeight || (initial && el.scrollTop)) { return; }
			initialScrollPending = false;
			if (tail && el === chatScrollElement) { tail.jump(); }
			else { el.scrollTop = el.scrollHeight; }
			$scope.data.newRoomMessages = false;
		}, 0);
	};

	$scope.sendMessage = function() {
		var draft = $scope.data.message, message = (draft || '').trim(), room = $scope.data.room;
		if (disposed || !message || $scope.data.roomSending || !$scope.inChatRange()) { return; }
		$scope.data.roomSending = true;
		function failed(error) {
			if (!disposed && room === $scope.data.room) {
				return $scope.catchUnknown(error || $translate.instant('err_no_connection'));
			}
		}
		var send;
		try { send = ChatSrvc.sendMessage(room, message); }
		catch (error) {
			$scope.data.roomSending = false;
			return failed(error);
		}
		return send.then(function() {
			if (disposed || room !== $scope.data.room || $scope.data.message !== draft) { return; }
			$scope.data.message = '';
			// A send acknowledgement may arrive well after the reader scrolled up.
			if (tail) { $timeout(tail.sync, 0, false); }
		}, failed).finally(function() {
			if (!disposed) { $scope.data.roomSending = false; }
		});
	};

	$scope.leaveChat = function() {
		var room = $scope.data.room;
		if (!room || !room.id() || !ChatSrvc.CHATROOM || ChatSrvc.CHATROOM.id() !== room.id()) {
			return $location.path('/locations');
		}
		return ChatSrvc.part(room).then(function() {
			$location.path('/locations');
		})['catch']($scope.catchUnknown);
	};

	$scope.sendShout = function() {
		var message = ($scope.data.message || '').trim();
		if (!message) {
			return;
		}
		return ShoutSrvc.open(message).then(function(result) {
			$scope.data.message = '';
			return ShoutSrvc.showSent(result);
		})['catch'](angular.noop);
	};

	$scope.onMessageRead = function(lupMessage) {
		if (disposed || $scope.data.selectedTab !== 1 || !$scope.inChatRange()) { return; }
		console.log('LocationCtrl.onMessageRead()', lupMessage);
		ChatSrvc.markRead(lupMessage);
	};
	
	////////////////////
	// --- Events --- //
	////////////////////
	$scope.$on('lup-inited', $scope.init);
	$scope.$on('$viewContentLoaded', $scope.init);
	$scope.$on('gwf-position-changed', function(event, position){
		console.log('LocationCtrl.$on-gwf-position-changed', position);
	});
	var roomActivitySequence = 0;
	$scope.data.roomActivityPulse = [];
	$scope.$on('lup-room-activity', function(event, room) {
		if (room && room.id() === $scope.data.room.id()) {
			$scope.data.roomActivityPulse = [++roomActivitySequence];
		}
	});
	$scope.$on('lup-room-message', function(event, room, message) {
		if (!room || room.id() !== $scope.data.room.id()) {
			return;
		}
		if ($scope.data.selectedTab === 1 && tail && tail.following()) {
			$timeout(tail.sync, 0, false);
		} else if (!(message && message.isOwnMessage())) {
			$scope.data.newRoomMessages = true;
		}
	});
	$scope.$on('$destroy', function() {
		disposed = true;
		if (chatScrollElement) {
			window.jQuery(chatScrollElement).off('.lupRoomMessages');
			tail.dispose();
		}
	});
	//////////
	// Maps //
	//////////
	/**
	 * @see https://developers.google.com/maps/documentation/urls/guide
	 */
	$scope.mapsHref = function(room) {
//		console.log("LocationCtrl.mapsHref()", room);
		var destination = $scope.mapsDestination(room);
		if (!destination) return undefined;
		return "https://www.google.com/maps/dir/?api=1&dir_action=navigate&travelmode=walking&destination=" + encodeURIComponent(destination);
	};
	
	$scope.mapsDestination = function(room) {
//		console.log("LocationCtrl.mapsDestination()", room);
		if (!room) return null;
		var rawLat = room.lat(), rawLng = room.lng();
		var lat = Number(rawLat), lng = Number(rawLng);
		var supplied = function(value) { return value !== null && value !== undefined && String(value).trim() !== ''; };
		// 0,0 is an unset-coordinate sentinel in current LinkUUp imports/test venues.
		if (supplied(rawLat) && supplied(rawLng) && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
			return lat + "," + lng;
		}
		var street = String(room.street() || '').trim(), zip = String(room.zip() || '').trim(), city = String(room.city() || '').trim();
		return street && (zip || city) ? [street, zip, city].filter(Boolean).join(', ') : null;
	};

	/////////////////////
	// --- QR-Code --- //
	/////////////////////
	$scope.onShowQRCode = function() {
		var roomId = $scope.data.room.id();
		var url = LUP_CONFIG.server + 'linkuup.qrforroom.room_id.' + roomId + '.html?_lang=en';
		var target = window.location.href.split('#')[0] + '#!/location/' + roomId + '/chat';
		return DialogSrvc.confirm('js/pages/location/html/lup-room-qr-dialog.html', {url: url, target: target, room: $scope.data.room});
	}

	///////////////////////
	// --- OpenTimes --- //
	///////////////////////
	$scope.showOpenTimes = function(event) {
		console.log("LocationCtrl.showOpenTimes()", event);

		// Ugly wrap.
		var room = $scope.data.room;

		function DialogController($scope, $mdDialog) {
			$scope.room = room;
			$scope.cancel = function() {
				$mdDialog.cancel();
			};
		};

		// Return promise
		return $mdDialog.show({
			controller: DialogController,
			templateUrl: 'js/dialogs/lup-open-times-dialog.html?v='+window.LUP_BUILD,
			parent: angular.element(document.body),
			targetEvent: event,
			clickOutsideToClose:true,
//			fullscreen: true, //$scope.customFullscreen // Only for -xs, -sm breakpoints.
		});
	};

	$scope.onOpenPhone = function(event) {
		console.log("LocationCtrl.showPhone()", event);

		// Ugly wrap.
		var room = $scope.data.room;

		function DialogController($scope, $mdDialog) {
			$scope.room = room;
			$scope.cancel = function() {
				$mdDialog.cancel();
			};
		};

		// Return promise
		return $mdDialog.show({
			controller: DialogController,
			templateUrl: 'js/dialogs/lup-location-phone-dialog.html?v='+window.LUP_BUILD,
			parent: angular.element(document.body),
			targetEvent: event,
			clickOutsideToClose: true,
		});
	};

	//////////////////////
	// --- Visitors --- //
	//////////////////////
	$scope.visitorsVisible = function() {
		$scope.chooseLocationTab();
		$scope.data.visitorsOpened = true;
		console.log('LocationCtrl.visitorsVisible()');
		HelpSrvc.showHelp('help_visitors', $translate.instant('HELP_VISITORS'));
	};

	$scope.openVisitorsTab = function() {
		$scope.chooseLocationTab();
		$scope.data.selectedTab = 2;
	};
	
	$scope.sortedVisitors = function() {
		/* The server refreshes the room object in place. Returning an empty list
		 * during that very short hand-over avoids a render error.  More
		 * importantly, do not sort the same live array during every Angular digest:
		 * with a busy room that caused visibly jerky visitor cards. */
		var users = RoomSrvc.displayUsers ? RoomSrvc.displayUsers($scope.data.room) : ($scope.data.room && $scope.data.room.USERS) || [];
		var signature = users.map(function(user) {
			return user.id() + ':' + user.likes() + ':' + (user.isFriend() ? '1' : '0');
		}).join('|');
		if (visitorCache.source === users && visitorCache.signature === signature) {
			return visitorCache.users;
		}
		visitorCache = {
			source: users,
			signature: signature,
			users: UserSrvc.sortedUsers(users.slice()),
		};
		return visitorCache.users;
	};

	$scope.visitorCount = function() {
		var users = RoomSrvc.displayUsers ? RoomSrvc.displayUsers($scope.data.room) : ($scope.data.room && $scope.data.room.USERS) || [];
		return users.length;
	};

	// Listing visible visitors is read-only until both people share this room.
	// Recheck at the time of the action as well as when rendering its control:
	// GPS and the server's room membership can change while the tab stays open.
	$scope.visitorActionsAvailable = function() {
		var room = $scope.data.room;
		return !!($scope.data.authenticated && $scope.data.roomReady && room &&
			PositionSrvc.hasPosition(true) && $scope.inChatRange() && room.isSelfInRoom());
	};
	$scope.canContactVisitor = function(user) {
		return !!(user && !user.isPreview && !user.isSelf() && $scope.visitorActionsAvailable() &&
			$scope.data.room.USERS.some(function(present) {return present.id() === user.id();}));
	};
	$scope.openVisitorProfile = function(user) {
		if ($scope.canContactVisitor(user)) return $scope.gotoProfile(user);
	};
	$scope.openVisitorChat = function(user) {
		if ($scope.canContactVisitor(user)) return $scope.gotoQuery(user);
	};
	$scope.visitorFriendState = function(user) {
		if (user.isFriend()) return 'friend';
		if (user.JSON.relation_incoming) return 'incoming';
		return user.JSON.relation_pending ? 'pending' : 'new';
	};
	var visitorTapWindow = 350;
	$scope.visitorActionPending = {};
	$scope.changeVisitorFriend = function(user, action) {
		if (!$scope.canContactVisitor(user) || !user.isMember() ||
			!$scope.data.user.isMember() || $scope.visitorActionPending[user.id()]) return;
		var state = $scope.visitorFriendState(user);
		var methods = {new:'addFriend', pending:'cancelFriendRequest', incoming:'acceptFriendRequest', friend:'removeFriend'};
		if (action === 'decline' && state !== 'incoming') return;
		var method = action === 'decline' ? 'denyFriendRequest' : methods[state];
		var id = user.id(), started = Date.now();
		$scope.visitorActionPending[id] = true;
		function release() { delete $scope.visitorActionPending[id]; }
		return FriendSrvc[method](user, function() {return $scope.canContactVisitor(user);})
			.finally(function() {
				// A fast reply can put the inverse action under the second tap.
				var remaining = visitorTapWindow - Math.max(0, Date.now() - started);
				if (!disposed && remaining > 0 &&
					((state === 'new' && user.JSON.relation_pending) ||
					 (state === 'pending' && !user.JSON.relation_pending))) {
					$timeout(release, remaining);
				} else {
					release();
				}
			})
			['catch']($scope.catchUnknown);
	};

});
