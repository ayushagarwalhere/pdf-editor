"""Browser coverage for the continuous viewer, splitter, document tabs and tool palette."""
import functools, http.server, os, pathlib, tempfile, threading
import pymupdf
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
FX = pathlib.Path(tempfile.mkdtemp())


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def make(name, pages):
    doc = pymupdf.open()
    for i in range(pages):
        doc.new_page(width=595, height=842).insert_text((72, 100), f"{name} page {i + 1}", fontsize=12)
    doc.save(FX / name)


def main():
    make("long.pdf", 12)
    make("short.pdf", 2)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/"
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        page = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2, service_workers="block").new_page()
        page.route("**/ambient.js*", lambda r: r.abort())
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("dialog", lambda d: d.accept())
        page.goto(url)
        page.wait_for_selector(".tool", state="attached")
        page.set_input_files("#file", FX / "long.pdf")
        page.wait_for_selector("#paper canvas")

        # Every page has a slot; only pages near the view hold a canvas.
        assert page.locator("#paper .pdf-page").count() == 12
        assert page.inner_text("#pageCount") == "/ 12"
        assert 0 < page.locator("#paper canvas").count() < 12

        # Sharp: backing pixels match CSS size × devicePixelRatio, at fit width and after zooming.
        sharp = "(() => { const c = document.querySelector('#paper canvas'); const w = c.getBoundingClientRect().width; return Math.abs(c.width - w * devicePixelRatio) <= 2 })()"
        assert page.evaluate(sharp), "canvas is not drawn at devicePixelRatio"
        page.click("#zoomIn")
        page.wait_for_function(sharp)
        page.click("#zoom")
        page.wait_for_function(sharp)

        # Scrolling and page jump keep the indicator in sync and render late pages on demand.
        page.fill("#pageJump", "9")
        page.press("#pageJump", "Enter")
        page.wait_for_selector('#paper canvas[aria-label="Original PDF page 9"]')
        assert page.input_value("#pageJump") == "9"
        page.eval_on_selector("#paper", "e => e.scrollTop = 0")
        page.wait_for_function("document.querySelector('#pageJump').value === '1'")
        page.click("#next")
        page.wait_for_function("document.querySelector('#pageJump').value === '2'")

        # The splitter changes the document width; the viewer re-fits and remembers it.
        before = page.evaluate("document.querySelector('#paper').clientWidth")
        box = page.locator("#splitter").bounding_box()
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + 100)
        page.mouse.down()
        page.mouse.move(box["x"] + box["width"] / 2 - 200, box["y"] + 100, steps=5)
        page.mouse.up()
        after = page.evaluate("document.querySelector('#paper').clientWidth")
        assert after < before - 150, (before, after)
        page.wait_for_function("Math.abs(document.querySelector('.pdf-page').getBoundingClientRect().width - (document.querySelector('#paper').clientWidth - 32)) < 2")
        page.wait_for_function(sharp)
        assert page.evaluate("+localStorage.getItem('shoshin.sideWidth')") > 500
        page.focus("#splitter")
        page.keyboard.press("Home")
        assert page.evaluate("document.querySelector('#paper').clientWidth") > after + 200
        page.click("#sideToggle")
        assert page.locator("#sidePanel").is_hidden()
        page.click("#sideToggle")
        assert page.locator("#sidePanel").is_visible()

        # Command palette opens a tool on the current document.
        page.keyboard.press("Control+k")
        page.wait_for_selector("#palette[open]")
        page.fill("#paletteSearch", "split")
        page.keyboard.press("Enter")
        page.wait_for_selector("#range")
        assert page.inner_text("#selectedTool") == "Split PDF"
        assert "tool=split" in page.url

        # Apply a split in the first tab, then open a second document in a new tab.
        page.fill("#range", "1-3")
        page.click("#applyDocument")
        page.wait_for_selector("#revisionLabel:has-text('Split PDF applied')")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 3'")
        with page.expect_file_chooser() as chooser:
            page.click("#newTab")
        chooser.value.set_files(FX / "short.pdf")
        page.wait_for_function("document.querySelectorAll('.doc-tab').length === 2")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 2'")
        assert page.inner_text(".doc-tab.is-active") .startswith("short.pdf")
        assert page.inner_text("#revisionLabel") == "Original document"
        assert page.locator("#undoDocument").is_disabled()

        # Back to the first tab: its applied version and history are still there.
        page.click(".doc-tab:not(.is-active) [role=tab]")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 3'")
        assert "Split PDF applied" in page.inner_text("#revisionLabel")
        assert not page.locator("#undoDocument").is_disabled()
        page.click("#undoDocument")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 12'")
        page.click(".doc-tab:not(.is-active) [role=tab]")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 2'")
        page.click(".doc-tab.is-active .close-tab")
        page.wait_for_function("document.querySelectorAll('.doc-tab').length === 1")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 12'")

        # Phone: no splitter, no horizontal overflow, pages still fit the screen.
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.locator("#splitter").is_hidden()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Workspace overflows on a phone"
        page.wait_for_function(sharp)

        assert not errors, errors
        browser.close()
    print("Viewer checks passed.")


if __name__ == "__main__":
    main()
