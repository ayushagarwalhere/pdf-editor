"""Browser coverage for Annotate PDF and drawn signatures: real PDF annotations, flatten, undo/redo, keyboard and touch."""
import functools, http.server, os, pathlib, tempfile, threading
import pymupdf
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
FX = pathlib.Path(tempfile.mkdtemp())
PORT = int(os.environ.get("PORT", "8175"))
W, H = 595, 842
LINES = {"highlight": (100, "Highlight this sentence for the review."), "underline": (140, "Underline this important line please."), "strike": (180, "Strike this outdated sentence out.")}


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def fixtures():
    doc = pymupdf.open()
    for i in range(3):
        page = doc.new_page(width=W, height=H)
        page.insert_text((72, 60), f"Annotate page {i + 1}", fontsize=12)
        if i == 0:
            for y, text in LINES.values():
                page.insert_text((72, y), text, fontsize=14)
    doc.save(FX / "doc.pdf")
    doc[0].set_rotation(90)
    doc.save(FX / "rotated.pdf")


def near(a, b, tol=2):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


def download(page, selector=".process"):
    with page.expect_download() as d:
        page.eval_on_selector(selector, "e => e.click()")
        if selector == ".process" and page.evaluate("""['Redact a PDF','Add a signature','Edit PDF text','Compress PDF'].includes(document.querySelector('#selectedTool').textContent) || !!document.querySelector('#annotFlatten')?.checked"""):
            page.click("#saveReview")
    return pymupdf.open("pdf", pathlib.Path(d.value.path()).read_bytes())


def new_page(browser, url, tool, name="doc.pdf", errors=None, **ctx):
    context = browser.new_context(**{"viewport": {"width": 1440, "height": 900}, "service_workers": "block", **ctx})
    t = context.new_page()
    t.route("**/ambient.js*", lambda r: r.abort())
    t.on("pageerror", lambda e: errors.append(str(e)))
    t.on("dialog", lambda d: d.accept())
    t.goto(url + "?tool=" + tool)
    t.wait_for_selector(".process", state="attached")
    t.set_input_files("#file", FX / name)
    t.wait_for_selector("#toolPages .page-layer[data-page='3']", state="attached")
    t.wait_for_selector("#toolPages canvas")
    return t


TO_SCREEN = """([n, pts, scroll]) => {
  const tp = document.querySelector('#toolPages'), l = tp.querySelector(`.page-layer[data-page="${n}"]`);
  if (scroll) {
    let v = tp.getBoundingClientRect();
    if (v.top < 0 || v.top > innerHeight / 3) { tp.scrollIntoView({block: 'start'}); v = tp.getBoundingClientRect() }
    const r = l.getBoundingClientRect(), k = r.width / (r.height > r.width ? 595 : 842), ys = pts.map(p => r.top + p[1] * k);
    const lo = Math.max(v.top, 0) + 30, hi = Math.min(v.bottom, innerHeight) - 30, mid = (Math.min(...ys) + Math.max(...ys)) / 2;
    if (Math.min(...ys) < lo || Math.max(...ys) > hi) tp.scrollTop += mid - (lo + hi) / 2;
  }
  const r = l.getBoundingClientRect(), k = r.width / (r.height > r.width ? 595 : 842);
  return pts.map(([x, y]) => [r.left + x * k, r.top + y * k]);
}"""


def to_screen(t, n, pts):
    """Page points (display space, y down, so a rotated A4 page is 842 wide) to screen pixels, scrolling them into view."""
    t.evaluate(TO_SCREEN, [n, pts, True])
    t.wait_for_timeout(120)
    return t.evaluate(TO_SCREEN, [n, pts, False])


def screen(t, n, x, y):
    return to_screen(t, n, [(x, y)])[0]


def drag(t, n, pts, steps=6):
    screen_pts = to_screen(t, n, pts)
    t.mouse.move(*screen_pts[0])
    t.mouse.down()
    for p in screen_pts[1:]:
        t.mouse.move(*p, steps=steps)
    t.mouse.up()


def tool(t, name):
    t.click(f".an-bar [data-tool={name}]")


def items(t):
    return t.locator("#toolPages .an-item[data-an]").count()


def rendered(page, rect):
    """True when the annotation's appearance changes the pixels inside its rectangle."""
    clip = pymupdf.Rect(rect) + (-1, -1, 1, 1)
    on, off = page.get_pixmap(clip=clip, annots=True), page.get_pixmap(clip=clip, annots=False)
    return on.samples != off.samples


def main():
    fixtures()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{PORT}/"
    errors = []
    source = pymupdf.open(FX / "doc.pdf")
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        t = new_page(browser, url, "annotate", errors=errors)
        assert t.inner_text("#selectedTool") == "Annotate PDF"
        assert t.locator(".an-bar [data-tool]").count() == 12
        assert all(t.locator(".an-bar [data-tool]").nth(i).get_attribute("aria-label") for i in range(12))

        # Text markup snaps to the text line boxes.
        for kind, (y, text) in LINES.items():
            tool(t, kind)
            drag(t, 1, [(60, y - 4), (540, y - 3)])
        tool(t, "note")
        t.mouse.click(*screen(t, 1, 400, 300))
        t.wait_for_selector(".an-edit")
        t.keyboard.type("Check this")
        t.keyboard.press("Enter")
        tool(t, "text")
        t.mouse.click(*screen(t, 1, 72, 400))
        t.wait_for_selector(".an-edit")
        t.keyboard.type("Free text here")
        t.keyboard.press("Enter")
        tool(t, "rect")
        t.click(".an-swatch[aria-label=Green]")
        drag(t, 1, [(72, 500), (250, 600)])
        tool(t, "ellipse")
        t.eval_on_selector(".an-opacity", "e => { e.value = 50; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')) }")
        drag(t, 1, [(300, 500), (500, 600)])
        tool(t, "line")
        drag(t, 1, [(72, 650), (250, 650)])
        tool(t, "arrow")
        drag(t, 1, [(300, 650), (500, 700)])
        tool(t, "pen")
        drag(t, 2, [(100, 200), (150, 240), (200, 210), (260, 260)], steps=8)
        assert items(t) == 10, items(t)
        assert t.locator("#annotList li").count() == 10
        assert "(10)" in t.inner_text("#annotListTitle")

        # Undo and redo, by button and by keyboard; the document history is left alone.
        t.click(".an-bar [data-act=undo]")
        assert items(t) == 9
        t.click(".an-bar [data-act=redo]")
        assert items(t) == 10
        t.focus("#toolPages")
        t.keyboard.press("Control+z")
        assert items(t) == 9
        t.keyboard.press("Control+y")
        assert items(t) == 10
        assert "Original document" in t.inner_text("#revisionLabel")

        # Eraser deletes a mark; undo brings it back.
        tool(t, "rect")
        drag(t, 3, [(100, 100), (200, 200)])
        assert items(t) == 11
        tool(t, "eraser")
        t.mouse.click(*screen(t, 3, 100, 150))
        assert items(t) == 10
        t.keyboard.press("Control+z")
        assert items(t) == 11
        t.keyboard.press("Control+y")
        assert items(t) == 10

        # Keyboard route: choosing Rectangle with the keyboard places one; arrows nudge it, Delete removes it.
        t.focus(".an-bar [data-tool=rect]")
        t.keyboard.press("Enter")
        t.wait_for_function("document.activeElement?.closest('[data-an]')")
        assert items(t) == 11
        left = lambda: float(t.eval_on_selector(".an-selbox", "e => parseFloat(e.style.left)"))
        before = left()
        t.keyboard.press("Shift+ArrowRight")
        assert abs(left() - before - 10 / W * 100) < .05, (before, left())
        # Mouse move with the select tool.
        tool(t, "select")
        t.eval_on_selector(".an-selbox", "e => e.scrollIntoView({block: 'center'})")
        box = t.locator(".an-selbox").bounding_box()
        t.mouse.move(box["x"] + 2, box["y"] + box["height"] / 2)
        t.mouse.down()
        t.mouse.move(box["x"] + 42, box["y"] + box["height"] / 2, steps=4)
        t.mouse.up()
        assert left() > before + 10 / W * 100 + 2, "drag did not move the mark"
        t.keyboard.press("Delete")
        assert items(t) == 10
        # Comment from the side panel.
        t.locator("#annotList button", has_text="Rectangle").click()
        t.fill(".an-comment input", "Green box")
        t.press(".an-comment input", "Enter")
        assert "Green box" in t.inner_text("#annotList")

        out = download(t)
        annots = {}
        for n, page in enumerate(out):
            for a in page.annots():
                annots.setdefault(a.type[1], []).append((n, a, page))
        assert sorted(annots) == ["Circle", "FreeText", "Highlight", "Ink", "Line", "Square", "StrikeOut", "Text", "Underline"], sorted(annots)
        assert len(annots["Line"]) == 2
        for name, found in annots.items():
            for n, a, page in found:
                assert a.info["title"] == "You", (name, a.info)
                assert out.xref_get_key(a.xref, "AP")[0] == "dict" and out.xref_get_key(a.xref, "M")[1].startswith("D:"), name
                assert rendered(page, a.rect), f"{name} has an empty appearance"
        expect = {"Highlight": "highlight", "Underline": "underline", "StrikeOut": "strike"}
        for name, kind in expect.items():
            (n, a, page), = annots[name]
            y, text = LINES[kind]
            hit = source[0].search_for(text)[0]
            assert n == 0 and abs(a.rect.x0 - hit.x0) < 2 and abs(a.rect.x1 - hit.x1) < 2, (name, a.rect, hit)
            # vertically the line box runs from Helvetica's ascender (718) to its descender (-207)
            assert abs(a.rect.y0 - (y - .718 * 14)) < 2 and abs(a.rect.y1 - (y + .207 * 14)) < 2, (name, a.rect)
            assert len(a.vertices) == 4, a.vertices
        assert near(annots["Highlight"][0][1].colors["stroke"], (1, .831, 0), .01)
        (n, note, _), = annots["Text"]
        assert n == 0 and near(note.rect[:2], (400, 300)) and note.info["content"] == "Check this"
        (n, free, page), = annots["FreeText"]
        assert n == 0 and near(free.rect[:2], (72, 400)) and free.info["content"] == "Free text here", free.rect
        assert "Free text here" in page.get_text(clip=free.rect + (-2, -2, 2, 2)) or rendered(page, free.rect)
        (n, square, _), = annots["Square"]
        assert n == 0 and near(square.rect, (71, 499, 251, 601)), square.rect
        assert near(square.colors["stroke"], (.184, .749, .443), .01) and square.info["content"] == "Green box"
        (n, circle, _), = annots["Circle"]
        assert near(circle.rect, (299, 499, 501, 601)) and abs(circle.opacity - .5) < .01, (circle.rect, circle.opacity)
        lines = sorted(annots["Line"], key=lambda f: f[1].rect.x0)
        assert near(lines[0][1].vertices[0], (72, 650)) and near(lines[0][1].vertices[1], (250, 650)), lines[0][1].vertices
        assert near(lines[1][1].vertices[0], (300, 650)) and near(lines[1][1].vertices[1], (500, 700)), lines[1][1].vertices
        assert "OpenArrow" in out.xref_get_key(lines[1][1].xref, "LE")[1] and "OpenArrow" not in out.xref_get_key(lines[0][1].xref, "LE")[1]
        (n, ink, _), = annots["Ink"]
        xs = [v[0] for v in ink.vertices[0]]
        ys = [v[1] for v in ink.vertices[0]]
        assert n == 1 and near((min(xs), min(ys), max(xs), max(ys)), (100, 200, 260, 260)), (min(xs), min(ys), max(xs), max(ys))

        # Flatten burns the marks into the page: no annotations left, same pixels.
        t.check("#annotFlatten")
        flat = download(t)
        assert not any(list(pg.annots()) for pg in flat)
        for n in range(2):
            a, b = out[n].get_pixmap(dpi=50, annots=True), flat[n].get_pixmap(dpi=50)
            diff = sum(abs(x - y) for x, y in zip(a.samples, b.samples)) / len(a.samples)
            assert diff < 1.5, (n, diff)
            assert b.samples != source[n].get_pixmap(dpi=50).samples, "flatten lost the marks"
        t.uncheck("#annotFlatten")

        # Apply to document keeps the marks as a version; switching tools saves new marks automatically.
        t.click("#applyDocument")
        t.wait_for_selector("#revisionLabel:has-text('Annotate PDF applied')")
        t.select_option("#switch", "Annotate PDF")
        t.wait_for_selector("#toolPages .an-layer[data-page='3']", state="attached")
        tool(t, "rect")
        drag(t, 2, [(100, 500), (200, 560)])
        t.select_option("#switch", "Split PDF")
        t.wait_for_selector("#range")
        assert "Annotate PDF applied" in t.inner_text("#revisionLabel")
        with t.expect_download() as d:
            t.click("#downloadCurrent")
        current = pymupdf.open("pdf", pathlib.Path(d.value.path()).read_bytes())
        assert sum(len(list(pg.annots())) for pg in current) == 11

        # Coming back, the marks Annotate wrote are editable again, and they are written once.
        t.select_option("#switch", "Annotate PDF")
        t.wait_for_selector("#toolPages .an-layer[data-page='3']", state="attached")
        t.wait_for_function("document.querySelectorAll('#annotList li').length === 11")
        assert items(t) == 11 and not t.is_visible(".an-empty")
        tool(t, "eraser")
        t.mouse.click(*screen(t, 2, 100, 530))
        assert items(t) == 10
        t.locator("#annotList button", has_text="Green box").click()
        assert t.locator(".an-selbox").count() == 1
        out = download(t)
        names = [out.xref_get_key(a.xref, "NM")[1] for pg in out for a in pg.annots()]
        assert len(names) == 10 and len(set(names)) == 10, names
        t.context.close()

        # Rotated page: a rectangle lands where it was drawn on screen.
        t = new_page(browser, url, "annotate", "rotated.pdf", errors)
        tool(t, "rect")
        drag(t, 1, [(60, 80), (200, 160)])  # page 1 shows as 842 × 595
        out = download(t)
        first = out[0]  # keep the page alive while its annotation is read
        rect = next(first.annots()).rect * first.rotation_matrix
        assert near(rect, (59, 79, 201, 161)), rect
        t.context.close()

        # Drawn signature, by mouse: on page 3 at 30% across, 40% down.
        for touch in (False, True):
            if touch:
                t = new_page(browser, url, "signature", errors=errors, viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
            else:
                t = new_page(browser, url, "signature", errors=errors)
            t.select_option("#signatureMode", "draw")
            pad = t.locator(".sig-pad")
            pad.scroll_into_view_if_needed()
            b = pad.bounding_box()
            stroke = [(b["x"] + b["width"] * (.15 + i * .07), b["y"] + b["height"] * (.5 + (.2 if i % 2 else -.2))) for i in range(10)]
            if touch:
                cdp = t.context.new_cdp_session(t)
                send = lambda kind, pts: cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y} for x, y in pts]})
                scroll_y = t.evaluate("scrollY")
                send("touchStart", stroke[:1])
                for pnt in stroke[1:]:
                    send("touchMove", [pnt])
                send("touchEnd", [])
                assert t.evaluate("scrollY") == scroll_y, "drawing scrolled the page"
            else:
                t.mouse.move(*stroke[0])
                t.mouse.down()
                for pnt in stroke[1:]:
                    t.mouse.move(*pnt, steps=3)
                t.mouse.up()
            t.wait_for_function("getComputedStyle(document.getElementById('signatureMarker')).display === 'block'")  # the drawing is ready
            third = t.locator("#toolPages .page-layer[data-page='3']")
            third.evaluate("e => e.scrollIntoView({block: 'start'})")
            t.wait_for_timeout(800)  # headless Chrome drops a synthetic tap that comes straight after a synthetic drag
            box = third.bounding_box()
            spot = {"x": box["width"] * .3, "y": box["height"] * .4}
            third.tap(position=spot) if touch else third.click(position=spot)
            t.wait_for_function("document.getElementById('signaturePage').value === '3' && document.querySelector('#signatureMarker').closest('.page-layer')?.dataset.page === '3'")
            out = download(t)
            info = out[2].get_image_info()
            assert len(info) == 1 and not out[0].get_image_info() and not out[1].get_image_info(), info
            r = pymupdf.Rect(info[0]["bbox"])
            assert abs((r.x0 + r.x1) / 2 - W * .3) < 4 and abs((r.y0 + r.y1) / 2 - H * .4) < 4, (touch, r)
            assert r.width > r.height * 1.5, r
            if not touch:
                # Remembered only when asked, and only for this session.
                assert t.evaluate("sessionStorage.getItem('shoshin.drawnSignature')") is None
                t.check(".sp-remember")
                assert t.evaluate("sessionStorage.getItem('shoshin.drawnSignature')")
                t.reload()
                t.wait_for_selector(".process", state="attached")
                assert t.input_value("#signatureMode") == "draw" and t.is_checked(".sp-remember")
            t.context.close()

        # A typed page number that is only committed by the click on a page must not scroll before the click is read.
        t = new_page(browser, url, "signature", errors=errors)
        t.fill("#signature", "Ada Lovelace")
        t.focus("#signaturePage")
        t.keyboard.press("Control+a")
        t.keyboard.type("2")
        second = t.locator("#toolPages .page-layer[data-page='2']")
        second.evaluate("e => { const tp = document.querySelector('#toolPages'); tp.scrollIntoView({block: 'start'}); tp.scrollTop = e.parentElement.offsetTop + e.offsetHeight - tp.clientHeight + 20 }")
        t.wait_for_timeout(200)
        box = second.bounding_box()
        assert box["y"] < t.locator("#toolPages").bounding_box()["y"], "page 2 top should be scrolled out of view"
        t.mouse.click(box["x"] + box["width"] * .5, box["y"] + box["height"] * .8)
        t.wait_for_function("document.querySelector('#signatureTextMarker').closest('.page-layer')?.dataset.page === '2'")
        top = float(t.eval_on_selector("#signatureTextMarker", "e => parseFloat(e.style.top)"))
        assert abs(top - 80) < 1.5, top
        out = download(t)
        hit = out[1].search_for("Ada Lovelace")
        assert hit and abs((hit[0].y0 + hit[0].y1) / 2 - H * .8) < 12, hit
        t.context.close()

        # Phone with touch: a swipe scrolls even with the pen chosen; Draw turns drawing on. The toolbar fits.
        t = new_page(browser, url, "annotate", errors=errors, viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True, device_scale_factor=2)
        assert t.evaluate("document.documentElement.scrollWidth <= innerWidth"), "annotate overflows on a phone"
        assert t.evaluate("(() => { const b = document.querySelector('.an-bar'); return b.scrollWidth <= b.clientWidth + 1 && [...b.querySelectorAll('button')].every(x => x.getBoundingClientRect().right <= innerWidth) })()"), "toolbar does not fit"
        cdp = t.context.new_cdp_session(t)
        touch = lambda pts: [cdp.send("Input.dispatchTouchEvent", {"type": k, "touchPoints": [{"x": x, "y": y}] if k != "touchEnd" else []}) for k, (x, y) in [("touchStart", pts[0])] + [("touchMove", q) for q in pts[1:]] + [("touchEnd", pts[-1])]]
        t.tap(".an-bar [data-tool=pen]")
        t.eval_on_selector("#toolPages", "e => e.scrollIntoView({block: 'start'})")
        t.wait_for_timeout(300)
        touch([(200, 480 - i * 40) for i in range(11)])
        t.wait_for_function("document.querySelector('#toolPages').scrollTop > 100")
        assert items(t) == 0, "a swipe drew a mark"
        t.eval_on_selector(".an-draw", "e => e.click()")
        t.eval_on_selector("#toolPages", "e => e.scrollIntoView({block: 'start'})")
        settle = "new Promise(done => { const tp = document.querySelector('#toolPages'); let last = -1, same = 0; const id = setInterval(() => { same = tp.scrollTop === last ? same + 1 : 0; last = tp.scrollTop; if (same > 5) { clearInterval(id); done(true) } }, 60) })"
        t.evaluate(settle)  # let the swipe's fling finish
        top = t.evaluate("document.querySelector('#toolPages').scrollTop")
        box = t.locator("#toolPages").bounding_box()
        touch([(box["x"] + 60 + i * 20, box["y"] + 120 + (i % 3) * 10) for i in range(8)])
        assert items(t) == 1 and t.evaluate("document.querySelector('#toolPages').scrollTop") == top, (items(t), top, t.evaluate("document.querySelector('#toolPages').scrollTop"), t.evaluate("(([x,y]) => document.elementFromPoint(x,y)?.className)", [box["x"] + 60, box["y"] + 120]))
        t.context.close()

        assert not errors, errors
        browser.close()
    server.shutdown()
    print("Annotate checks passed.")


if __name__ == "__main__":
    main()
