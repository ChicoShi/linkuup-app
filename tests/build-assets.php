<?php
declare(strict_types=1);
// CLI only. Read the actual shipping templates, without booting a server.
if (PHP_SAPI !== 'cli') exit;
require_once dirname(__DIR__) . '/tools/lup-build-assets.php';

function checkAsset(bool $ok, string $reason): void
{
    if (!$ok) throw new RuntimeException($reason);
}

$root = dirname(__DIR__) . '/';
$source = linkuupTemplateCache($root);
checkAsset(str_contains($source, "'?v=' + window.LUP_BUILD"), 'cache key must carry the current build');
checkAsset(preg_match('/var templates\s*=\s*(\{.*\})\s*;\s*Object\.keys/s', $source, $matches) === 1,
    'missing template table');
$entries = json_decode($matches[1], true, flags: JSON_THROW_ON_ERROR);
foreach (['profile/lup-profile', 'profile/lup-profile-information', 'profile/lup-profile-gallery',
    'login/lup-login-form', 'account/lup-account', 'recovery/lup-recovery-form',
    'register/lup-register-form', 'sidenav/lup-sidenav', 'add-room/lup-add-room'] as $required)
{
    checkAsset(isset($entries["js/pages/$required.html"]), "uncached controller template $required");
}
foreach ($entries as $file => $html)
{
    checkAsset(str_starts_with($file, 'js/pages/') && str_ends_with($file, '.html'), $file);
    checkAsset($html === file_get_contents($root . $file) && trim($html) !== '', "stale or empty template $file");
}
try {
    linkuupAsset($root, 'js/pages/this-template-does-not-exist.html');
    throw new LogicException('missing template was accepted');
} catch (RuntimeException $error) {
    checkAsset(str_contains($error->getMessage(), 'Missing or empty'), 'unexpected build error');
}
echo count($entries)." template matches\n";
