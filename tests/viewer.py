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


SHARP = """(sel => { const sc = document.querySelector(sel), v = sc.getBoundingClientRect(), mid = v.top + Math.min(v.height, innerHeight - v.top) / 2;
  const slot = [...sc.querySelectorAll('.pdf-page')].find(s => { const r = s.getBoundingClientRect(); return r.top <= mid && r.bottom >= mid });
  if (!slot) return 'no page in view';
  const detail = slot.querySelector('.page-detail'), c = detail || slot.querySelector('.page-bitmap');
  if (!c) return 'no canvas';
  const r = c.getBoundingClientRect(), s = slot.getBoundingClientRect();
  if (Math.abs(c.width - r.width * devicePixelRatio) > 3) return [c.width, r.width * devicePixelRatio];
  if (detail && (r.left > Math.max(v.left, s.left) + 1 || r.top > Math.max(v.top, s.top) + 1 || r.right < Math.min(v.right, s.right) - 1 || r.bottom < Math.min(v.bottom, s.bottom) - 1)) return 'detail misses the view';
  return true })"""


def wait_sharp(page, sel="#paper"):
    page.wait_for_function(f"{SHARP}('{sel}') === true", timeout=15000)


def download(page, selector):
    with page.expect_download() as d:
        page.eval_on_selector(selector, "e => e.click()")
        if selector == ".process" and page.evaluate("""['Redact a PDF','Add a signature','Edit PDF text','Compress PDF'].includes(document.querySelector('#selectedTool').textContent) || !!document.querySelector('#annotFlatten')?.checked"""):
            page.click("#saveReview")
    return d.value


def dark_pixels(doc, n):
    return sum(v < 60 for v in doc[n].get_pixmap(dpi=36, colorspace=pymupdf.csGRAY).samples)


def main():
    make("long.pdf", 12)
    make("short.pdf", 2)
    rotated = pymupdf.open(FX / "long.pdf")
    rotated[2].set_rotation(90)
    rotated.save(FX / "rotated.pdf")
    form = pymupdf.open(FX / "long.pdf")
    widget = pymupdf.Widget()
    widget.field_type, widget.field_name, widget.rect = pymupdf.PDF_WIDGET_TYPE_TEXT, "third", pymupdf.Rect(72, 200, 300, 222)
    form[2].add_widget(widget)
    form.save(FX / "form3.pdf")
    make("twenty.pdf", 20)
    twenty = pymupdf.open("pdf", (FX / "twenty.pdf").read_bytes())
    twenty[0].insert_link({"kind": pymupdf.LINK_URI, "from": pymupdf.Rect(72, 120, 200, 140), "uri": "https://example.com/"})
    for n, value in ((0, "keep me"), (4, "secret five")):
        widget = pymupdf.Widget()
        widget.field_type, widget.field_name, widget.rect, widget.field_value = pymupdf.PDF_WIDGET_TYPE_TEXT, f"f{n}", pymupdf.Rect(72, 200, 300, 222), value
        twenty[n].add_widget(widget)
    twenty.save(FX / "twenty.pdf", deflate=False); twenty.close()
    from PIL import Image
    Image.new("RGB", (300, 200), "white").save(FX / "photo.png")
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
        assert page.text_content(".doc-tab.is-active [role=tab]") == "long (edited).pdf" == page.get_attribute(".doc-tab.is-active [role=tab]", "aria-label")
        # A narrow tab cuts the middle of the name and keeps its end.
        cut = page.eval_on_selector(".doc-tab.is-active", "e => { e.style.maxWidth = '110px'; const [a, b] = e.querySelectorAll('[role=tab] > span > span'), was = a.textContent; a.textContent = 'a-much-longer-statement-name-'; const r = [a.scrollWidth > a.clientWidth, b.textContent, b.scrollWidth <= b.clientWidth]; a.textContent = was; e.style.maxWidth = ''; return r }")
        assert cut == [True, "long (edited).pdf", True], cut
        assert download(page, "#downloadCurrent").suggested_filename == "long-edited.pdf"
        # Settings typed but not applied stay a draft in this tab instead of being applied on leaving.
        page.keyboard.press("Control+k")
        page.fill("#paletteSearch", "remove")
        page.keyboard.press("Enter")
        page.wait_for_selector("#range")
        page.fill("#range", "1")
        with page.expect_file_chooser() as chooser:
            page.click("#newTab")
        chooser.value.set_files(FX / "short.pdf")
        page.wait_for_function("document.querySelectorAll('.doc-tab').length === 2")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 2' || document.querySelectorAll('#toolPages .pt-thumb').length === 2")
        assert page.text_content(".doc-tab.is-active").startswith("short.pdf")
        assert page.inner_text("#revisionLabel") == "Original document"
        assert page.locator("#undoDocument").is_disabled()

        # Back to the first tab: its applied version and history are still there.
        page.click(".doc-tab:not(.is-active) [role=tab]")
        page.wait_for_selector("#range")
        assert page.input_value("#range") == "1" and page.inner_text("#selectedTool") == "Remove pages"
        assert "Split PDF applied" in page.inner_text("#revisionLabel") and "Unapplied" in page.inner_text("#revisionLabel")
        assert not page.locator("#undoDocument").is_disabled()
        page.click("#undoDocument")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 12'")
        page.keyboard.press("Control+k")
        page.fill("#paletteSearch", "xyz")
        page.keyboard.press("Escape")
        assert not page.locator("#palette[open]").count()
        page.click(".doc-tab:not(.is-active) [role=tab]")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 2' || document.querySelectorAll('#toolPages .pt-thumb').length === 2")
        page.click(".doc-tab.is-active .close-tab")
        page.wait_for_function("document.querySelectorAll('.doc-tab').length === 1")
        page.wait_for_function("document.querySelector('#pageCount')?.textContent === '/ 12'")

        # Deep zoom stays sharp: the visible part is redrawn at full resolution once a page passes the canvas cap.
        for dpr in (2, 3):
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=dpr, service_workers="block")
            z = ctx.new_page()
            z.route("**/ambient.js*", lambda r: r.abort())
            z.on("pageerror", lambda e: errors.append(str(e)))
            z.goto(url)
            z.wait_for_selector(".tool", state="attached")
            z.set_input_files("#file", FX / "long.pdf")
            z.wait_for_selector("#paper canvas")
            wait_sharp(z)
            seen = []
            while z.is_enabled("#zoomIn") and (not seen or seen[-1] < 420):
                z.click("#zoomIn")
                z.wait_for_timeout(50)
                seen.append(int(z.inner_text("#zoomLevel").rstrip("%")))
                wait_sharp(z)
                z.eval_on_selector("#paper", "e => e.scrollBy(e.clientWidth / 3, 400)")
                wait_sharp(z)
            assert seen and seen[-1] >= 400, seen
            assert all(v in (50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500) for v in seen), seen  # clean steps, 300% included
            ctx.close()

        # Phone: no splitter, no horizontal overflow, pages still fit the screen.
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.locator("#splitter").is_hidden()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Workspace overflows on a phone"
        page.wait_for_function(sharp)

        # Signature, Fill PDF form and Redact: every page in one scroll, sharp, placed on page 3.
        def tool_page(tool, name, dpr=2, pages=12):
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=dpr, service_workers="block")
            t = ctx.new_page()
            t.route("**/ambient.js*", lambda r: r.abort())
            t.on("pageerror", lambda e: errors.append(str(e)))
            t.goto(url + "?tool=" + tool)
            t.wait_for_selector(".process", state="attached")
            t.set_input_files("#file", FX / name)
            t.wait_for_selector("#toolPages .page-layer[data-page='3']", state="attached")
            assert t.locator("#toolPages .pdf-page").count() == pages
            wait_sharp(t, "#toolPages")
            return t

        for name in ("long.pdf", "rotated.pdf"):
            t = tool_page("signature", name)
            t.fill("#signature", "Asha Third")
            layer = t.locator("#toolPages .page-layer[data-page='3']")
            layer.evaluate("e => e.scrollIntoView({block: 'start'})")
            box = layer.bounding_box()
            layer.click(position={"x": box["width"] * .3, "y": box["height"] * .4})
            assert t.input_value("#signaturePage") == "3"
            assert t.eval_on_selector("#signatureTextMarker", "e => e.closest('.pdf-page').dataset.page") == "3"
            out = pymupdf.open("pdf", pathlib.Path(download(t, ".process").path()).read_bytes())
            hit = out[2].search_for("Asha Third")
            assert len(hit) == 1 and not out[0].search_for("Asha Third"), (name, out[2].get_text())
            spot = hit[0] * out[2].rotation_matrix
            shown = out[2].rect  # the page as displayed, after rotation
            assert abs((spot.x0 + spot.x1) / 2 - shown.width * .3) < 4 and abs((spot.y0 + spot.y1) / 2 - shown.height * .4) < 4, (name, spot, shown)
            assert spot.width > spot.height, (name, "signature is not upright", spot)
            t.context.close()

        t = tool_page("fill", "form3.pdf")
        t.locator("#toolPages .page-layer[data-page='3'] [title='third']").fill("on page three")
        out = pymupdf.open("pdf", pathlib.Path(download(t, ".process").path()).read_bytes())
        assert {w.field_name: w.field_value for w in out[2].widgets()}["third"] == "on page three"
        t.context.close()

        t = tool_page("redact", "long.pdf")
        layer = t.locator("#toolPages .page-layer[data-page='3']")
        layer.evaluate("e => e.scrollIntoView({block: 'start'})")
        box = layer.bounding_box()
        t.mouse.move(box["x"] + box["width"] * .1, box["y"] + box["height"] * .1)
        t.mouse.down()
        t.mouse.move(box["x"] + box["width"] * .5, box["y"] + box["height"] * .2, steps=4)
        t.mouse.up()
        assert t.locator("#toolPages .page-layer[data-page='3'] .redact-box").count() == 1
        out = pymupdf.open("pdf", pathlib.Path(download(t, ".process").path()).read_bytes())
        assert dark_pixels(out, 2) > 200 and dark_pixels(out, 0) < 50
        t.context.close()

        # Redacting page 5 of 20 rebuilds only page 5; every other page keeps its text, link and field.
        t = tool_page("redact", "twenty.pdf", pages=20)
        layer = t.locator("#toolPages .page-layer[data-page='5']")
        layer.evaluate("e => e.scrollIntoView({block: 'start'})")
        box = layer.bounding_box()
        t.mouse.move(box["x"] + box["width"] * .08, box["y"] + box["height"] * .09)
        t.mouse.down()
        t.mouse.move(box["x"] + box["width"] * .6, box["y"] + box["height"] * .15, steps=4)
        t.mouse.up()
        raw = pathlib.Path(download(t, ".process").path()).read_bytes()
        out = pymupdf.open("pdf", raw)
        assert len(out) == 20 and "twenty.pdf page 1" in out[0].get_text() and "twenty.pdf page 20" in out[19].get_text()
        assert out[0].get_links() and [w.field_value for w in out[0].widgets()] == ["keep me"]
        assert not out[0].get_images() and len(out[4].get_images()) == 1
        assert out[4].get_text() == "" and out[4].get_text(clip=pymupdf.Rect(40, 70, 360, 130)) == "" and not list(out[4].widgets())
        assert all("page 5" not in pg.get_text() and "secret five" not in pg.get_text() for pg in out)
        assert b"secret five" not in raw
        assert dark_pixels(out, 4) > 200 and dark_pixels(out, 3) < 50
        img = out.extract_image(out[4].get_images()[0][0])
        assert img["width"] >= 595 * 200 / 72, img["width"]  # about 220 dpi
        assert len(raw) < 400_000, len(raw)
        t.context.close()

        # Phone with touch: a swipe scrolls the pages, the page box jumps, and Draw boxes turns on drawing.
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True, is_mobile=True, service_workers="block")
        t = ctx.new_page()
        t.route("**/ambient.js*", lambda r: r.abort())
        t.on("pageerror", lambda e: errors.append(str(e)))
        t.goto(url + "?tool=redact")
        t.wait_for_selector(".process", state="attached")
        t.set_input_files("#file", FX / "long.pdf")
        t.wait_for_selector("#toolPages .page-layer[data-page='3']", state="attached")
        t.wait_for_selector("#toolPages canvas")
        cdp = ctx.new_cdp_session(t)

        def touch(points):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": points[0][0], "y": points[0][1]}]})
            for x, y in points[1:]:
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

        t.eval_on_selector("#toolPages", "e => e.scrollIntoView({block: 'start'})")
        t.wait_for_timeout(300)
        touch([(200, 480 - i * 40) for i in range(11)])
        t.wait_for_function("document.querySelector('#toolPages').scrollTop > 100")
        assert t.locator("#toolPages .redact-box").count() == 0, "a swipe drew a box"
        # Let the native fling finish before the next gesture.
        t.evaluate("""new Promise(resolve => {
            const scroll = document.querySelector('#toolPages')
            let last = -1, stationary = 0
            const timer = setInterval(() => {
                stationary = last === scroll.scrollTop ? stationary+1 : 0
                last = scroll.scrollTop
                if (stationary >= 6) { clearInterval(timer); resolve(true) }
            }, 60)
        })""")
        t.fill("#redactPage", "3")
        t.dispatch_event("#redactPage", "change")
        t.eval_on_selector("#toolPages", "e => e.scrollIntoView({block: 'start'})")
        t.wait_for_timeout(300)
        t.eval_on_selector("#redactDraw", "e => e.click()")
        box = t.locator("#toolPages .page-layer[data-page='3']").bounding_box()
        assert box["y"] < 300, box
        x, y = box["x"] + box["width"] * .2, max(box["y"], 0) + 60
        touch([(x + i * 20, y + i * 6) for i in range(8)])
        t.wait_for_selector("#toolPages .page-layer[data-page='3'] .redact-box", timeout=4000)
        out = pymupdf.open("pdf", pathlib.Path(download(t, ".process").path()).read_bytes())
        assert dark_pixels(out, 2) > 50 and dark_pixels(out, 0) < 50
        assert download(t, ".process").suggested_filename == "long-redacted.pdf"
        ctx.close()

        # If the PDF engine cannot load, the page says so and image tools still work.
        ctx = browser.new_context(service_workers="block")
        t = ctx.new_page()
        t.route("**/ambient.js*", lambda r: r.abort())
        t.route("**/pdf-lib.min.js", lambda r: r.abort())
        t.route("**/pdf.min.js", lambda r: r.abort())
        engine_errors = []
        t.on("pageerror", lambda e: engine_errors.append(str(e)))
        for tool in ("scan", "form-pack", "heic-to-jpg"):
            t.goto(url + "?tool=" + tool)
            t.wait_for_selector(".process", state="attached")
            assert "PDF engine" in t.inner_text(".engine-error")
        t.set_input_files("#file", FX / "photo.png")
        jpg = download(t, ".process")
        assert jpg.suggested_filename == "photo.jpg" and pathlib.Path(jpg.path()).read_bytes()[:2] == b"\xff\xd8"
        # text-engine.js reads PDFLib when it loads (owned by the text editor work); nothing else may fail.
        assert all(e == 'PDFLib is not defined' for e in engine_errors), engine_errors
        ctx.close()

        assert not errors, errors
        browser.close()
    print("Viewer checks passed.")


if __name__ == "__main__":
    main()
