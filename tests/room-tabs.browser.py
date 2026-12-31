"""Use Python Playwright with the local room fixture and the current app CSS.

    python3 tests/room-tabs.browser.py http://127.0.0.1:18463
"""
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def check_room(browser, origin, motion):
    page = browser.new_page(viewport={"width": 390, "height": 845},
                            reduced_motion=motion, has_touch=True)
    page.route("**/*", lambda route: route.continue_()
               if route.request.url.startswith(origin + "/") else route.abort())
    page.set_default_timeout(5000)
    page.goto(origin + "/#!/location/4")
    assert page.evaluate("!!window.fixture"), "Use the isolated preview with test data"
    rail = page.locator("md-tabs.place-tabs md-pagination-wrapper")
    tabs = rail.locator("md-tab-item")
    panels = page.locator("md-tabs.place-tabs md-tab-content")
    expect(tabs.nth(0)).to_have_attribute("aria-selected", "true")
    page.wait_for_timeout(450)
    for dest in [1, 2, 1, 0, 2, 0]:
        # A correct final position alone also passes when Angular destroys and
        # recreates the slider between deselection and selection. Sample frames.
        rail.evaluate("""el => {
            const x = () => new DOMMatrix(getComputedStyle(el, '::before').transform).m41;
            el.positions = [x()];
            const tick = () => {
                el.positions.push(x());
                el.frame = requestAnimationFrame(tick);
            };
            tick();
        }""")
        await_tab = tabs.nth(dest)
        await_tab.tap()
        expect(await_tab).to_have_attribute("aria-selected", "true")
        expect(panels.nth(dest)).to_be_visible()
        expect(page.locator("md-tabs.place-tabs md-tab-content:visible")).to_have_count(1)
        page.wait_for_timeout(450)
        xs, target = rail.evaluate("""(el, i) => {
            cancelAnimationFrame(el.frame);
            return [el.positions, el.querySelectorAll('md-tab-item')[i].getBoundingClientRect().x
                    - el.getBoundingClientRect().x];
        }""", dest)
        assert abs(xs[-1] - target) < 1.5, (dest, xs)
        mid = [x for x in xs if min(xs[0], target) + 2 < x < max(xs[0], target) - 2]
        assert (len(mid) >= 3 if motion == "no-preference" else not mid), (motion, dest, xs)
    page.close()


if __name__ == "__main__":
    url = urlsplit(sys.argv[1])
    if url.scheme != "http" or url.hostname != "127.0.0.1" or not url.port:
        raise SystemExit("Local test fixture required")
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(channel="chrome")
        for preference in ["no-preference", "reduce"]:
            check_room(chrome, "http://127.0.0.1:" + str(url.port), preference)
        chrome.close()
