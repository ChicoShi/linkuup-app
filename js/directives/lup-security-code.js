/* Use a single challenge per form. The server owns validation and rotation. */
angular.module('LUP').directive('lupSecurityCode', function() {
    return {
        restrict: 'A',
        scope: true,
        templateUrl: 'js/pages/login/lup-security-code.html?v=' + window.LUP_BUILD,
        link: function(scope, element) {
            var image = element[0].querySelector('img');
            var url = window.LUP_CONFIG.server.replace(/\/?$/, '/') + 'index.php?_mo=Captcha&_me=Image&_ajax=1';
            var active = true;
            var revision = 0;
            function finish(event) {
                if (!active) return;
                scope.$evalAsync(function() {
                    if (!active) return;
                    scope.codeLoading = false;
                    scope.codeFailed = event.type === 'error';
                });
            }
            scope.newCode = function() {
                if (scope.codeLoading || scope.recoverPending || scope.data.registerPending) return;
                scope.data.captcha = '';
                if (scope.data.errors) delete scope.data.errors.captcha;
                scope.codeFailed = false;
                scope.codeLoading = true;
                revision++;
                image.src = url + '&new=1&v=' + revision;
            };
            image.addEventListener('load', finish);
            image.addEventListener('error', finish);
            scope.codeLoading = true;
            image.src = url;
            scope.$on('$destroy', function() {
                active = false;
                image.removeEventListener('load', finish);
                image.removeEventListener('error', finish);
            });
        }
    };
});
