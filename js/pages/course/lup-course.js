"use strict";
angular.module('LUP').config(function($routeProvider) {
 $routeProvider.when('/course/:id', {
  templateUrl:'js/pages/course/lup-course.html?v='+window.LUP_BUILD,
  controller:'CourseCtrl', params:{authCheck:true}
 });
}).controller('CourseCtrl', function($scope, $routeParams, $q, UserSrvc, CourseSrvc, RoomSrvc) {
 var initialized=false, destroyed=false, requestSerial=0;
 var navigation=$scope.data.navigationRevision;
 $scope.data.title='TITLE_COURSE';
 $scope.data.courseUser=null;
 $scope.data.course=[];
 $scope.data.courseLoading=true;
 $scope.data.courseError=false;
 $scope.journeyFilter='all';
 $scope.journeyOrder='frequent';
 $scope.journey=window.LupCourseSummary([]);

 // The stamp is decorative. Unknown and unavailable places keep a neutral pin.
 var visuals={
  '1':'location_city', '2':'location_city', '3':'local_bar', '4':'sports_bar', '5':'local_cafe',
  '6':'business', '7':'local_grocery_store', '8':'church', '9':'content_cut', '10':'location_city',
  '11':'nightlife', '12':'theater_comedy', '13':'sports_soccer', '14':'restaurant', '15':'park',
  '16':'school', '17':'account_balance', '18':'local_hospital', '19':'hotel', '20':'spa',
  '21':'medical_services', '30':'local_cafe', '31':'nightlife', '32':'theater_comedy',
  '33':'park', '34':'location_city'
 };
 $scope.visitVisual=function(visit) {
  var category=String(visit && visit.room && visit.room.category ? visit.room.category() : '');
  return visuals[category] || 'place';
 };
 $scope.updateJourney=function() {
  $scope.journey=window.LupCourseSummary($scope.data.course,$scope.journeyFilter,$scope.journeyOrder);
 };
 $scope.selectJourneyFilter=function(filter) {$scope.journeyFilter=filter;$scope.updateJourney();};
 $scope.selectJourneyOrder=function(order) {$scope.journeyOrder=order;$scope.updateJourney();};
 $scope.openJourneyRoom=function(visit) {
  if(visit && visit.room && visit.room.name()) $scope.gotoRoom(visit.room);
 };
 $scope.init=function() {
  if(initialized || !$scope.data.authenticated) return;
  initialized=true;
  $scope.loadCourses();
 };
 $scope.loadCourses=function() {
  if(destroyed || !$scope.data.authenticated || navigation!==$scope.data.navigationRevision) return;
  var serial=++requestSerial, session=$scope.data.sessionRevision;
  function current() {
   return !destroyed && serial===requestSerial && navigation===$scope.data.navigationRevision &&
    session===$scope.data.sessionRevision && $scope.data.authenticated;
  }
  $scope.data.courseLoading=true;
  $scope.data.courseError=false;
  $scope.data.course=[];
  $scope.updateJourney();
  return UserSrvc.withUser($routeParams.id).then(function(user) {
   if(!current()) return null;
   $scope.data.courseUser=user;
   return CourseSrvc.getCourse(user);
  }).then(function(message) {
   if(!current()) return null;
   if(!message) throw new Error('Missing visit history');
   // 0x1160 already groups by room. Never add duplicate aggregates together.
   var visits=[], seen=Object.create(null);
   while(message.LENGTH-message.INDEX>=12) {
    var id=message.read32(), count=message.read32(), last=message.read32();
    if(id>0 && count>0) {
     if(seen[id]) throw new Error('Duplicate visit aggregate');
     seen[id]=true;
     visits.push({roomId:id,visit_count:count,visit_last:last});
    }
   }
   if(message.hasMore()) throw new Error('Incomplete visit record');
   return $q.all(visits.map(function(visit) {
    return RoomSrvc.withRoom(visit.roomId,false,current).then(function(room) {
     visit.room=room && (!room.id || Number(room.id())===visit.roomId) ? room : null;
     return visit;
    },function() {
     // An unavailable old place must not hide all other permitted visits.
     visit.room=null;return visit;
    });
   }));
  }).then(function(visits) {
   if(!current()) return;
   $scope.data.course=visits || [];
   $scope.data.courseLoading=false;
   $scope.updateJourney();
  },function() {
   if(!current()) return;
   $scope.data.courseLoading=false;
   $scope.data.courseError=true;
  });
 };
 $scope.$on('$destroy',function(){destroyed=true;requestSerial++;});
 $scope.$on('lup-inited',$scope.init);
 $scope.$on('$viewContentLoaded',$scope.init);
});
