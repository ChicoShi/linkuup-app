/* Only the same-origin, embedded menu follows the surrounding app. */
(() => {
    const host = window.frameElement?.ownerDocument.documentElement;
    if (!host) return;
    const root = document.documentElement;
    function sync() {
        const mode = host.dataset.theme;
        if (mode === 'light' || mode === 'dark') root.dataset.theme = mode;
        else delete root.dataset.theme;
        const accent = host.dataset.lupAccent;
        if (['mint', 'sunset', 'iris', 'azure', 'honey', 'berry', 'forest'].includes(accent)) root.dataset.lupAccent = accent;
        else delete root.dataset.lupAccent;
        const palette = host.ownerDocument.defaultView.getComputedStyle(host);
        for (const token of ['--lu-accent', '--lu-bg', '--lu-ink', '--lu-muted', '--lu-line', '--lu-soft']) {
            root.style.setProperty(token, palette.getPropertyValue(token));
        }
    }
    const observer = new MutationObserver(sync);
    function start() {
        sync();
        observer.observe(host, {attributes: true, attributeFilter: ['data-theme', 'data-lup-accent']});
    }
    start();
    window.addEventListener('pagehide', () => observer.disconnect());
    window.addEventListener('pageshow', event => { if (event.persisted) start(); });
})();
