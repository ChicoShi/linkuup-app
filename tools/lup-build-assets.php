<?php
declare(strict_types=1);

/** Build inputs are project files from the tracked index, never remote URLs. */
function linkuupAsset(string $root, string $relative): string
{
    $file = $root . $relative;
    if (!is_file($file) || !is_readable($file) || ($contents = file_get_contents($file)) === false ||
        trim($contents) === '') {
        throw new RuntimeException("Missing or empty build input: $relative");
    }
    return $contents;
}

function linkuupWrite(string $path, string $contents): void
{
    if (file_put_contents($path, $contents, LOCK_EX) !== strlen($contents)) {
        throw new RuntimeException('Incomplete build output: ' . basename($path));
    }
}

/** Keep the identity-sensitive view templates in the same version as their controllers. */
function linkuupTemplateCache(string $root): string
{
    $templates = [];
    foreach ([
        'profile/lup-profile', 'profile/lup-profile-information', 'profile/lup-profile-gallery',
        'sidenav/lup-sidenav', 'account/lup-account', 'account/lup-account-form',
        'account/lup-account-header-bar', 'login/lup-login', 'login/lup-login-form',
        'login/lup-guest-login', 'login/lup-guest-login-form',
        'register/lup-register', 'register/lup-register-form',
        'recovery/lup-recovery', 'recovery/lup-recovery-form', 'add-room/lup-add-room',
    ] as $name) {
        $path = "js/pages/$name.html";
        $templates[$path] = linkuupAsset($root, $path);
    }
    $json = json_encode($templates, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return <<<'JS'

;angular.module('LUP').run(['$templateCache', function($templateCache) {
    var templates =
JS
        . $json . <<<'JS'
;
    Object.keys(templates).forEach(function(path) {
        $templateCache.put(path + '?v=' + window.LUP_BUILD, templates[path]);
    });
}]);
JS;
}
