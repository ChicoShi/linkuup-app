<?php
/**
 * You will need:
 * npm install uglify-js -g
 * npm install ng-annotate-patched -g
 * npm install clean-css-cli -g
 */
use GDO\Net\HTTP;
use GDO\LinkUUp\Module_LinkUUp;
use GDO\Core\ModuleLoader;
use GDO\Core\Application;
use GDO\DB\Database;
use GDO\Core\Logger;
use GDO\Util\FileUtil;

if (PHP_SAPI !== 'cli') exit;
require_once __DIR__ . '/tools/lup-build-assets.php';

// The intermediate filenames belong to one staged checkout. Fail before
// cleanup if another invocation is still using that same staging area.
$buildLock = fopen(__FILE__, 'r');
if (!$buildLock || !flock($buildLock, LOCK_EX | LOCK_NB)) {
	throw new RuntimeException('Another build is active or this staging area cannot be locked.');
}

# Path
$srcpath = str_replace("\\", '/', __DIR__.'/');
$destpath = str_replace("\\", '/', __DIR__.'/app/');

if (!is_dir($destpath) && !mkdir($destpath, 0775, true))
{
	throw new RuntimeException('Cannot create build directory.');
}
foreach (['linkuup.temp.css', 'linkuup.merged.js', 'linkuup.annotated.js', 'linkuup.next.css', 'linkuup.next.js', 'index.next.php'] as $temporary)
{
	if (is_file($destpath.$temporary) && !unlink($destpath.$temporary)) {
		throw new RuntimeException('Cannot clear a temporary build file.');
	}
}

# Prepare the new version without changing the last build on a failed compile.
$configPath = $srcpath . 'config/lup-php-config.php';
$originalConfig = linkuupAsset($srcpath, 'config/lup-php-config.php');
$nextConfig = preg_replace_callback('/\\$VERSION\\h*=\\h*(\\d+)(?=\\h*;)/', function($matches) {
	$build = $matches[1] + 1;
	echo "Preparing build $build.\n";
	return '$VERSION = ' . $build;
}, $originalConfig, -1, $changes);
if ($changes !== 1 || $nextConfig === null) throw new RuntimeException('Expected exactly one build version.');

# Include GDO
require 'config/lup-php-config.php';
chdir(LUPConfig::$GDO_PATH);
require 'GDO7.php';
require 'protected/config.php';
$v = '<?=$lupBuild?>';
global $me;
$me = \GDO\Core\Method\Stub::make();

function protect(string $dir)
{
    $content = <<< EOF
<IfModule mod_authz_core.c>
  Require all denied
</IfModule>
<IfModule !mod_authz_core.c>
  Deny from all
</IfModule>
EOF;
    linkuupWrite("$dir/.htaccess", $content);
}

/**
 * The production bundle contains all JavaScript. Angular still loads its
 * page templates from js/pages at runtime, so expose HTML there and deny
 * every other source file after a successful build.
 */
function protectTemplatesOnly(string $dir)
{
	$content = <<< EOF
Options -Indexes
<FilesMatch "^(?!.*\\.html$).*$">
  <IfModule mod_authz_core.c>
    Require all denied
  </IfModule>
  <IfModule !mod_authz_core.c>
    Deny from all
  </IfModule>
</FilesMatch>
EOF;
	linkuupWrite("$dir/.htaccess", $content);
}

# Load GDO
final class Builder extends Application
{
	public function isCLI() : bool { return true; }
}
$app = Builder::init();
Logger::init();
Database::init();
$loader = ModuleLoader::instance();
$loader->loadModulesCache();
$loader->initModules();

# Load the local page template. Building must not depend on the currently
# deployed app or on outbound HTTP being available to the CLI process.
$page = linkuupAsset($srcpath, 'index_debug.php');
$page = str_replace("\r", "", $page);
// The builder reads this template as source, not through PHP. Resolve the
// stylesheet minification placeholder before extracting href values, otherwise
// the parser stops at `?` and drops the framework stylesheets' `.css` suffix.
$page = str_replace('<?=$min?>', LUPConfig::$MIN, $page);
$lines = explode("\n", $page);

# Minify
$output = '';
$javascripts = [];
$css = [];
echo "Parsing index_debug.php\n";
foreach ($lines as $line)
{
	$match = '';
	if (preg_match("/script.*src=\"([^?\"<]+)/", $line, $match))
	{
		$javascripts[] = $match[1];
		continue;
	}
	
	if (preg_match("/stylesheet.*href=\"([^?\"<]+)/", $line, $match))
	{
		if ((strpos($match[1], "bower") === false) &&
			(!str_starts_with($match[1], 'http')) )
		{
			$css[] = $match[1];
			continue;
		}
	}

	if (trim($line))
	{
		$output .= $line . "\n";
	}
}

if (!$css || !$javascripts) throw new RuntimeException('No local assets found.');
$templateCache = linkuupTemplateCache($srcpath);
FileUtil::createDir($destpath);

# Merge CSS
$cssmerge = '';
foreach ($css as $file)
{
	$cssmerge .= linkuupAsset($srcpath, $file) . "\n";
}
linkuupWrite($destpath.'linkuup.temp.css', $cssmerge);
echo "Running clean-css on CSS file...\n";
$status = 0;
system('cleancss -O1 -o ' . escapeshellarg($destpath.'linkuup.next.css') .
	' ' . escapeshellarg($destpath.'linkuup.temp.css'), $status);
if ($status !== 0 || !is_file($destpath.'linkuup.next.css') || !filesize($destpath.'linkuup.next.css'))
{
	throw new RuntimeException('CSS bundling failed; index not replaced.');
}

// # Hook Merged css into index
$output = str_replace("</head>", "  <link rel=\"stylesheet\" href=\"app/linkuup.css?v={$v}\" />\n</head>", $output);

# Merge JS
echo "Merging javascript files\n";
$jsmerge = '';
foreach ($javascripts as $file)
{
	$jsmerge .= linkuupAsset($srcpath, $file);
	$jsmerge .= "\n";
}
linkuupWrite($destpath.'linkuup.merged.js', $jsmerge . $templateCache);

# Minify
chdir($destpath);
$annotate = 'node ' . escapeshellarg($srcpath . 'tools/ng-annotate-wrapper.js') .
	' ' . escapeshellarg($destpath . 'linkuup.merged.js') .
	' ' . escapeshellarg($destpath . 'linkuup.annotated.js');
echo "$annotate\n";
system($annotate, $status);
if ($status !== 0 || !is_file($destpath.'linkuup.annotated.js') || !filesize($destpath.'linkuup.annotated.js'))
{
	throw new RuntimeException('JavaScript annotation failed; index not replaced.');
}

$uglify = "uglifyjs -c drop_console=true --mangle -o linkuup.next.js linkuup.annotated.js";
echo "$uglify\n";
system($uglify, $status);
if ($status !== 0 || !is_file($destpath.'linkuup.next.js') || filesize($destpath.'linkuup.next.js') === 0)
{
	throw new RuntimeException('JavaScript minification failed; index not replaced.');
}

# Hook JS into index
$output = str_replace("</body>", "  <script type=\"text/javascript\" src=\"app/linkuup.js?v={$v}\"></script>\n</body>", $output);

if (substr_count($output, 'app/linkuup.js?v=') !== 1 || substr_count($output, 'app/linkuup.css?v=') !== 1) {
	throw new RuntimeException('Missing or duplicated bundle reference. Index not replaced.');
}
system('node --check linkuup.next.js', $status);
if ($status !== 0) throw new RuntimeException('Invalid JavaScript bundle; index not replaced.');

linkuupWrite($destpath.'index.next.php', $output);
system(escapeshellarg(PHP_BINARY) . ' -l index.next.php', $status);
if ($status !== 0) throw new RuntimeException('Invalid PHP entry point; index not replaced.');

# Commit a complete compile only. Release from an isolated build directory.
if (file_get_contents($configPath) !== $originalConfig ||
    !rename($destpath.'linkuup.next.css', $destpath.'linkuup.css') ||
    !rename($destpath.'linkuup.next.js', $destpath.'linkuup.js') ||
    file_put_contents($configPath, $nextConfig, LOCK_EX) !== strlen($nextConfig) ||
    !rename($destpath.'index.next.php', $srcpath.'index.php'))
{
	throw new RuntimeException('Could not commit all outputs. Discard this staging build.');
}

# Clean and protect against sniffers
unlink('linkuup.temp.css');
unlink('linkuup.merged.js');
unlink('linkuup.annotated.js');
protectTemplatesOnly("{$srcpath}js");
protect("{$srcpath}css");
protect("{$srcpath}config");

echo "==== DONE ====\n";
