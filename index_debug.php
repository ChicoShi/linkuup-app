<?php
require "config/lup-php-config.php";
// This HTML document carries the asset build number. Never let a browser keep
// an older copy of it, otherwise it can request yesterday's CSS/JS once before
// the user manually refreshes.
header('Cache-Control: no-cache, no-store, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Expires: 0');
/* Keep a deployable cache marker in tracked code.  The local PHP config is
 * intentionally ignored by git, so a view repair must not depend on a local
 * version bump to reach browsers after a pull request is deployed. */
$lupBuild = LUPConfig::$VERSION . '-linkuup-kategorien-tab-pill-glide-15217';
$v = '?v=' . $lupBuild;
$min = LUPConfig::$MIN;
// The normal translation service is not available if the app bundle fails.
$startLang = $_COOKIE['lup-language'] ?? 'de';
if (!in_array($startLang, ['de', 'en', 'ko'], true)) $startLang = 'de';
$startTexts = json_decode(file_get_contents(__DIR__ . "/locale/locale-{$startLang}.json"), true);
$startText = static fn(string $key): string => htmlspecialchars($startTexts[$key] ?? 'LinkUUp', ENT_QUOTES, 'UTF-8');
$publicBase = 'https://app.www.linkuup.de';
$shareImage = "{$publicBase}/images/lup-wapp-icon.png";
/* Browser Maps keys must be referrer-restricted. The app uses the same key as
 * the Maps module, keeping local and deployed editors consistent. */
$mapsKeyFile = rtrim(LUPConfig::$GDO_PATH, '/') . '/GDO/Maps/apikey.php';
$googleMapsApiKey = is_file($mapsKeyFile) ? trim((string)include($mapsKeyFile)) : '';
?>
<!DOCTYPE html>
<html lang="de" translate="no">
<head>
  <meta charset="utf-8" />
	<meta name="google" content="notranslate" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
  <title>LinkUUp – Zusammen unterwegs</title>
  <meta name="description" content="LinkUUp bringt Menschen, Orte und gemeinsame Erlebnisse zusammen." />
  <meta name="application-name" content="LinkUUp" />
  <meta name="theme-color" content="#171a2d" />
  <meta name="color-scheme" content="dark" />
    <script>
    // First paint and subsequent visits use the same choice. No account data.
    (() => {
        const root = document.documentElement;
        const team = root.classList.contains('lup-backend-ui');
        const legacyKey = team ? 'linkuup.backend.theme' : 'linkuup.app.theme';
        const shared = location.protocol === 'https:' &&
            ['app.www.linkuup.de', 'backend.www.linkuup.de'].includes(location.hostname);
        let transientMode;
        function read() {
            if (transientMode) return transientMode;
            if (shared) {
                try {
                    const value = document.cookie.match(/(?:^|;\s*)linkuup_theme=(light|dark)(?:;|$)/);
                    if (value) return value[1];
                } catch {}
            }
            try {
                for (const key of ['linkuup.theme', legacyKey]) {
                    const value = localStorage.getItem(key);
                    if (value === 'light' || value === 'dark') return value;
                }
            } catch {}
            return null;
        }
        function save(value) {
            if (value !== 'light' && value !== 'dark') return;
            if (shared) {
                try {
                    document.cookie = 'linkuup_theme=' + value +
                        '; Domain=www.linkuup.de; Path=/; Max-Age=15552000; Secure; SameSite=Lax';
                } catch {}
            }
            try {
                localStorage.setItem('linkuup.theme', value);
                localStorage.setItem(legacyKey, value);
            } catch {}
            // A cookie may still be readable after the user has disabled writes.
            transientMode = null;
            if (read() !== value) transientMode = value;
        }
        // This preference belongs to the browser. Profile colours are public and independent.
        const tones = ['auto', 'mint', 'sunset', 'iris', 'azure', 'honey', 'berry', 'forest'];
        const accentKey = 'lup.ui.accent.v1';
        const listeners = new Set();
        let temporary = false, synchronized = false;
        function sharedAccent() {
            if (shared) {
                try {
                    const value = document.cookie.match(/(?:^|;\s*)linkuup_accent=([^;]+)(?:;|$)/);
                    if (value && tones.includes(value[1])) return value[1];
                } catch {}
            }
            return null;
        }
        function readAccent() {
            const cookie = sharedAccent();
            if (cookie) return cookie;
            try {
                const value = localStorage.getItem(accentKey);
                if (tones.includes(value)) return value;
            } catch {}
            return 'auto';
        }
        function applyAccent(value) {
            if (value === 'auto') delete root.dataset.lupAccent;
            else root.dataset.lupAccent = value;
            synchronized = sharedAccent() === value;
            listeners.forEach(fn => fn(value, temporary, synchronized));
        }
        function choose(value) {
            if (team || !tones.includes(value)) return;
            let stored = false;
            if (shared) {
                try {
                    document.cookie = 'linkuup_accent=' + value +
                        '; Domain=www.linkuup.de; Path=/; Max-Age=15552000; Secure; SameSite=Lax';
                    stored = sharedAccent() === value;
                } catch {}
            }
            try {
                localStorage.setItem(accentKey, value);
                stored = stored || readAccent() === value;
            } catch {}
            temporary = !stored;
            applyAccent(value);
        }
        function refreshAccent() {
            if (temporary) return;
            const value = readAccent();
            if ((root.dataset.lupAccent || 'auto') !== value || synchronized !== (sharedAccent() === value)) {
                applyAccent(value);
            }
        }
        window.LinkUUpAccent = {
            tones, choose, refresh: refreshAccent,
            subscribe(fn) {
                listeners.add(fn);
                fn(root.dataset.lupAccent || 'auto', temporary, synchronized);
                return () => listeners.delete(fn);
            }
        };
        applyAccent(readAccent());
        window.LinkUUpTheme = {read, save};
        root.dataset[team ? 'lupTheme' : 'theme'] = read() || 'dark';
    })();
    </script>
  <meta name="format-detection" content="telephone=no" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="LinkUUp" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="msapplication-TileColor" content="#171a2d" />
  <meta name="msapplication-TileImage" content="images/icon-192.png" />
  <meta name="msapplication-config" content="browserconfig.xml" />
  <meta itemprop="name" content="LinkUUp – Zusammen unterwegs" />
  <meta itemprop="description" content="Entdecke Orte, triff Menschen und erlebe gemeinsam mehr." />
  <meta itemprop="image" content="<?=$shareImage?>" />

  <link rel="canonical" href="<?=$publicBase?>/" />
  <style>html,body{background:#101b2d}html[data-theme=light],html[data-theme=light] body{background:var(--lu-bg,#f5f9fd)}body[ng-cloak]{visibility:hidden}body[ng-cloak] *{animation:none!important}</style>
  <style>
    #lup-start-help:not([hidden]) {
      position:fixed;inset:0;box-sizing:border-box;overflow:auto;padding:clamp(24px,8vw,60px);
      padding-top:20vh;background:var(--lu-bg,#0d1d35);color:var(--lu-ink,#fff);
      font:16px/1.5 system-ui,sans-serif;
    }
    #lup-start-help>div {max-width:26rem;margin:auto}
    #lup-start-help strong {color:var(--lu-accent,#92eddc);font-size:20px}
    #lup-start-help p {color:inherit;margin:18px 0 24px}
    #lup-start-help button {
      background:var(--lu-fill,#92eddc);color:var(--lu-on-fill,#10243e);border:0;
      border-radius:14px;padding:12px 22px;min-height:48px;cursor:pointer;font:600 16px system-ui;
    }
    #lup-start-help button:focus-visible {outline:3px solid var(--lu-ink,#fff);outline-offset:4px}
  </style>
  <noscript><style>
    html::before {content:<?=json_encode($startTexts['START_JS_REQUIRED'] ?? 'LinkUUp', JSON_UNESCAPED_UNICODE | JSON_HEX_TAG)?>;display:block;padding:18vh 8vw;color:white;background:#101b2d;font:18px/1.5 system-ui}
  </style></noscript>
  <link rel="manifest" href="manifest.webmanifest<?=$v?>" />
  <link rel="shortcut icon" href="favicon.ico<?=$v?>" />
  <link rel="icon" href="favicon.ico<?=$v?>" sizes="any" />
  <link rel="icon" type="image/png" href="images/favicon-16.png<?=$v?>" sizes="16x16" />
  <link rel="icon" type="image/png" href="images/favicon.png<?=$v?>" sizes="32x32" />
  <link rel="apple-touch-icon" href="images/apple-touch-icon.png<?=$v?>" sizes="180x180" />

  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="LinkUUp" />
  <meta property="og:locale" content="de_DE" />
  <meta property="og:url" content="<?=$publicBase?>/" />
  <meta property="og:title" content="LinkUUp – Zusammen unterwegs" />
  <meta property="og:description" content="Entdecke Orte, triff Menschen und erlebe gemeinsam mehr." />
  <meta property="og:image" content="<?=$shareImage?>" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="879" />
  <meta property="og:image:height" content="773" />
  <meta property="og:image:alt" content="LinkUUp App-Icon" />

  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="LinkUUp – Zusammen unterwegs" />
  <meta name="twitter:description" content="Entdecke Orte, triff Menschen und erlebe gemeinsam mehr." />
  <meta name="twitter:image" content="<?=$shareImage?>" />
  <meta name="twitter:image:alt" content="LinkUUp App-Icon" />


  <link rel="stylesheet" href="node_modules/angular-material/angular-material<?=$min?>.css<?=$v?>">
  <link rel="stylesheet" href="node_modules/md-color-picker/dist/mdColorPicker<?=$min?>.css<?=$v?>">
  <link rel="stylesheet" href="node_modules/angular-jk-rating-stars/dist/jk-rating-stars<?=$min?>.css<?=$v?>">
  <link rel="stylesheet" href="node_modules/unitegallery/dist/css/unite-gallery.css<?=$v?>">

  <link rel="stylesheet" href="css/lup3.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-avatar.css<?=$v?>">
  <link rel="stylesheet" href="css/lup.css<?=$v?>">
  <link rel="stylesheet" href="css/header.css<?=$v?>">
  <link rel="stylesheet" href="css/style.css<?=$v?>">
  <link rel="stylesheet" href="js/pages/login/lup-login.css<?=$v?>">
  <link rel="stylesheet" href="js/pages/location/lup-location.css<?=$v?>">
  <link rel="stylesheet" href="js/pages/locations/lup-locations.css<?=$v?>">
  <link rel="stylesheet" href="js/pages/notifications/lup-notifications.css<?=$v?>">
  <link rel="stylesheet" href="js/pages/profile/lup-profile.css<?=$v?>">
  <link rel="stylesheet" href="js/pages/settings/lup-settings.css<?=$v?>">
  <link rel="stylesheet" href="js/pages/add-room/lup-add-room.css<?=$v?>">
  <link rel="stylesheet" href="js/pages/sidenav/lup-sidenav.css<?=$v?>">
  <link rel="stylesheet" href="css/linkuup-design-system.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-gastro-local.css<?=$v?>">
  <link rel="stylesheet" href="css/linkuup-discovery-v2.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-venue-final.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-online-core.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-mira.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-location-tabs.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-location-stage.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-location-voices.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-location-discovery-card.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-location-navigator.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-navigator-sidebar.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-settings-front.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-category-rail.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-profile-insight.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-shared-ambient.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-place-room.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-place-atmosphere.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-location-glass-frame.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-glas.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-view-stability.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-dialog-studio.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-room-presence.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-dialogs.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-controls-151.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-continuity.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-horizon.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-day.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-waterfront.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-visits.css<?=$v?>">
  <link rel="stylesheet" href="css/lup-bonds.css<?=$v?>">
  <script src="js/lup-horizon.js<?=$v?>"></script>

</head>

<body ng-app="LUP" ng-cloak ng-controller="LUPCtrl" lup-route-state ng-class="{'lup-awaiting-session':data.authRedirectPending}">

  <section id="lup-start-help" role="alert" lang="<?=$startLang?>" ng-non-bindable hidden>
    <div><strong>LinkUUp</strong>
      <p><?=$startText('START_FAILED')?></p>
      <button type="button"><?=$startText('START_RETRY')?></button>
    </div>
  </section>
  <script id="lup-start-guard">
  (() => {
    // All entry scripts are blocking. Let Angular finish its deferred ready
    // callbacks before checking the cloak. Never time out network requests.
    window.addEventListener('DOMContentLoaded', () => {
      setTimeout(() => {
        if (!document.body.hasAttribute('ng-cloak')) return;
        const help = document.getElementById('lup-start-help');
        document.body.replaceChildren(help);
        document.body.removeAttribute('ng-cloak');
        help.hidden = false;
        help.querySelector('button').addEventListener('click', () => location.reload(), {once:true});
      }, 1200);
    }, {once:true});
  })();
  </script>

  <div class="lup-route-message" ng-if="!data.authRedirectPending && (data.routeLoading || data.routeFailed)" role="status">
    <span>{{(data.routeFailed ? 'VIEW_FAILED' : 'VIEW_LOADING')|translate}}</span>
    <button type="button" ng-if="data.routeFailed || data.routeSlow" ng-click="retryView()">{{'PLACE_RETRY'|translate}}</button>
  </div>
  <div class="lup-session-stage" ng-if="data.authRedirectPending">
    <?php readfile(__DIR__ . '/js/pages/login/lup-session-status.html'); ?>
  </div>
  <ng-view flex layout-fill layout="row"></ng-view>
  <dialog id="lup-session-guard" aria-labelledby="lup-session-label" closedby="none">
    <div id="lup-session-label" role="status">{{(data.sessionCheckFailed ? 'SESSION_UNCONFIRMED' : 'SESSION_CHECKING')|translate}}</div>
    <div class="lup-session-notice" ng-if="data.sessionCheckFailed">
      <button type="button" ng-click="checkReturningSession()">{{'PLACE_RETRY'|translate}}</button>
    </div>
  </dialog>

  <div ng-if="isLoading()" class="lup-loading" layout="column" layout-align="center center" flex layout-fill>
    <md-progress-circular md-mode="indeterminate"></md-progress-circular>
    <p class="lup-loading-status" role="status" aria-live="polite">
      <span ng-repeat="key in loadingTaskKeys() track by key">{{key|translate}}<span ng-if="!$last"> · </span></span>
    </p>
  </div>

<script type="text/javascript">
window.LUP_BUILD = <?=json_encode(LUPConfig::$VERSION . '-tab-pill-glide13862')?>;
window.LUP_BUILD = <?=json_encode($lupBuild)?>;
window.LUP_GOOGLE_MAPS_API_KEY = <?=json_encode($googleMapsApiKey)?>;
</script>

  <script src="node_modules/jquery/dist/jquery.js<?=$v?>"></script>
  <script src="js/3p/jquery-visible.js<?=$v?>"></script>
  <script src="node_modules/jquery.finger/dist/jquery.finger.js<?=$v?>"></script>

  <script src="node_modules/moment/min/moment-with-locales.min.js<?=$v?>"></script>
  <script src="node_modules/moment-timezone/builds/moment-timezone-with-data.js<?=$v?>"></script>
  <script src="node_modules/angular/angular.js<?=$v?>"></script>
  <script src="node_modules/angular-animate/angular-animate.js<?=$v?>"></script>
  <script src="node_modules/angular-aria/angular-aria.js<?=$v?>"></script>
  <script src="node_modules/angular-messages/angular-messages.js<?=$v?>"></script>
  <script src="node_modules/angular-route/angular-route.js<?=$v?>"></script>
  <script src="node_modules/angular-sanitize/angular-sanitize.js<?=$v?>"></script>
  <script src="node_modules/angular-translate/dist/angular-translate.js<?=$v?>"></script>
  <script src="node_modules/angular-translate-loader-static-files/angular-translate-loader-static-files.js<?=$v?>"></script>
  <script src="node_modules/angular-material/angular-material.js<?=$v?>"></script>
  <script src="node_modules/tinycolor2/tinycolor.js<?=$v?>"></script>
  <script src="node_modules/md-color-picker/dist/mdColorPicker.js<?=$v?>"></script>
  <script src="node_modules/angular-jk-rating-stars/dist/jk-rating-stars.js<?=$v?>"></script>
  <script src="node_modules/angular-inview/angular-inview.js<?=$v?>"></script>

  <script src="node_modules/opening_hours/build/opening_hours.js"></script>

  <script src="node_modules/@flowjs/flow.js/dist/flow.js<?=$v?>"></script>
  <script src="node_modules/ng-flow/dist/ng-flow.js<?=$v?>"></script>

  <script src="node_modules/unitegallery/dist/js/unitegallery.js<?=$v?>"></script>
  <script src="node_modules/unitegallery/dist/themes/tiles/ug-theme-tiles.js<?=$v?>"></script>

  <script src="config/lup-app-config.js<?=$v?>"></script>

  <script src="js/util/gwf-debug.js<?=$v?>"></script>
  <script src="js/util/gwf-string-util.js<?=$v?>"></script>
	<script src="js/util/lup-viewport.js<?=$v?>"></script>
	<script src="js/util/lup-chat-tail.js<?=$v?>"></script>

  <script src="js/model/gdo-profile.js<?=$v?>"></script>
  <script src="js/model/lup-comment.js<?=$v?>"></script>
  <script src="js/model/lup-message.js<?=$v?>"></script>
  <script src="js/model/gwf-user.js<?=$v?>"></script>
  <script src="js/model/gwf-pagination.js<?=$v?>"></script>
  <script src="js/model/gws-message.js<?=$v?>"></script>
  <script src="js/model/lup-room.js<?=$v?>"></script>
  <script src="js/model/lup-room-visit.js<?=$v?>"></script>
  <script src="js/model/lup-course-summary.js<?=$v?>"></script>
  <script src="js/model/lup-query-thread.js<?=$v?>"></script>
  <script src="js/model/lup-query-message.js<?=$v?>"></script>
  <script src="js/model/lup-notification.js<?=$v?>"></script>
  <script src="js/model/lup-gallery.js<?=$v?>"></script>
  <script src="js/model/lup-gallery-image.js<?=$v?>"></script>

  <script src="config/lup-module.js<?=$v?>"></script>
  <script src="config/lup-config.js<?=$v?>"></script>

  <script src="js/effects/lup-effects.js<?=$v?>"></script>
  <script src="js/effects/lup-audio.js<?=$v?>"></script>
  <script src="js/effects/lup-effect.js<?=$v?>"></script>
  <script src="js/directives/compile.js<?=$v?>"></script>
  <script src="js/directives/lup-avatar.js<?=$v?>"></script>
  <script src="js/directives/lup-room-signal.js<?=$v?>"></script>
  <script src="js/directives/lup-room-bios.js<?=$v?>"></script>
  <script src="js/directives/lup-living-location.js<?=$v?>"></script>
  <script src="js/directives/lup-accent-picker.js<?=$v?>"></script>
  <script src="js/directives/lup-security-code.js<?=$v?>"></script>
  <script src="js/directives/lup-message-state.js<?=$v?>"></script>
  <script src="js/directives/ng-enter.js<?=$v?>"></script>
  <script src="js/directives/ng-file-select.js<?=$v?>"></script>
  <script src="js/directives/on-long-press.js<?=$v?>"></script>

  <script src="js/filters/lup-msg-date-filter.js<?=$v?>"></script>
  <script src="js/filters/lup-vote-percent-filter.js<?=$v?>"></script>

  <script src="js/service/lup-auth-service.js<?=$v?>"></script>
  <script src="js/service/lup-category-service.js<?=$v?>"></script>
  <script src="js/service/lup-chat-service.js<?=$v?>"></script>
  <script src="js/service/lup-config-service.js<?=$v?>"></script>
  <script src="js/service/lup-country-service.js<?=$v?>"></script>
  <script src="js/service/lup-course-service.js<?=$v?>"></script>
  <script src="js/service/lup-comment-service.js<?=$v?>"></script>
  <script src="js/service/lup-cuddle-service.js<?=$v?>"></script>
  <script src="js/service/lup-dialog-service.js<?=$v?>"></script>
  <script src="js/service/lup-dialog-windows.js<?=$v?>"></script>
  <script src="js/service/lup-enum-service.js<?=$v?>"></script>
  <script src="js/service/lup-error-service.js<?=$v?>"></script>
  <script src="js/service/lup-exception-service.js<?=$v?>"></script>
  <script src="js/service/lup-friend-service.js<?=$v?>"></script>
  <script src="js/service/lup-fx-service.js<?=$v?>"></script>
	<script src="js/service/lup-gdt-renderer-service.js<?=$v?>"></script>
  <script src="js/service/lup-gallery-service.js<?=$v?>"></script>
  <script src="js/service/lup-help-service.js<?=$v?>"></script>
  <script src="js/service/lup-like-service.js<?=$v?>"></script>
  <script src="js/directives/lup-route-state.js<?=$v?>"></script>
  <script src="js/service/lup-loading-service.js<?=$v?>"></script>
  <script src="js/service/lup-logo-service.js<?=$v?>"></script>
  <script src="js/service/lup-notification-service.js<?=$v?>"></script>
  <script src="js/service/lup-position-service.js<?=$v?>"></script>
  <script src="js/service/lup-profile-service.js<?=$v?>"></script>
  <script src="js/service/lup-render-service.js<?=$v?>"></script>
  <script src="js/service/lup-request-interceptor.js<?=$v?>"></script>
  <script src="js/service/lup-request-service.js<?=$v?>"></script>
  <script src="js/service/lup-room-service.js<?=$v?>"></script>
  <script src="js/service/lup-settings-service.js<?=$v?>"></script>
	<script src="js/service/lup-shout-service.js<?=$v?>"></script>
	<script src="js/service/lup-topup-service.js<?=$v?>"></script>
	<script src="js/service/lup-distance-service.js<?=$v?>"></script>
  <script src="js/service/lup-storage-service.js<?=$v?>"></script>
  <script src="js/service/lup-timezone-service.js<?=$v?>"></script>
  <script src="js/service/lup-type-service.js<?=$v?>"></script>
  <script src="js/service/lup-user-service.js<?=$v?>"></script>
  <script src="js/service/lup-websocket-service.js<?=$v?>"></script>

  <script src="js/controller/lup-ctrl.js<?=$v?>"></script>
  <script src="js/controller/gwf-upload-ctrl.js<?=$v?>"></script>

  <script src="js/pages/account/lup-account.js<?=$v?>"></script>
	<script src="js/pages/add-room/lup-add-room.js<?=$v?>"></script>
  <script src="js/pages/debug/lup-debug.js<?=$v?>"></script>
  <script src="js/pages/login/lup-login.js<?=$v?>"></script>
  <script src="js/pages/register/lup-register.js<?=$v?>"></script>
  <script src="js/pages/recovery/lup-recovery.js<?=$v?>"></script>
  <script src="js/pages/comments/lup-comments.js<?=$v?>"></script>
  <script src="js/pages/course/lup-course.js<?=$v?>"></script>
  <script src="js/pages/cuddles/lup-cuddles.js<?=$v?>"></script>
  <script src="js/pages/location/lup-location.js<?=$v?>"></script>
  <script src="js/pages/location/lup-room-vote-ctrl.js<?=$v?>"></script>
  <script src="js/pages/location/lup-new-location.js<?=$v?>"></script>
  <script src="js/pages/locations/lup-location-gesture.js<?=$v?>"></script>
  <script src="js/pages/locations/lup-locations.js<?=$v?>"></script>
  <script src="js/pages/profile/lup-profile.js<?=$v?>"></script>
  <script src="js/pages/settings/lup-settings.js<?=$v?>"></script>
  <script src="js/pages/query/lup-query.js<?=$v?>"></script>
  <script src="js/pages/notifications/lup-notification.js<?=$v?>"></script>
  <script src="js/pages/friends/lup-friends.js<?=$v?>"></script>
  <script src="js/pages/friends/lup-search-friends.js<?=$v?>"></script>
  <script src="js/pages/likes/lup-likes.js<?=$v?>"></script>

</body>
</html>
