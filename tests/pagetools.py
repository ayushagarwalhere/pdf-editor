"""Page grid, watermark, page numbers, Protect PDF and searchable OCR, checked in a real browser and read back with PyMuPDF."""
import functools, http.server, io, os, pathlib, tempfile, threading, zipfile
import pymupdf
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
FX = pathlib.Path(tempfile.mkdtemp())
PORT = int(os.environ.get("PORT", "8176"))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 64  # the default of 5 drops some of the browser's parallel requests on Windows
    daemon_threads = True


def make_files():
    doc = pymupdf.open()
    for i in range(5):
        doc.new_page(width=595, height=842).insert_text((72, 100), f"Sheet {i + 1}", fontsize=24)
    doc.save(FX / "five.pdf")
    other = pymupdf.open()
    for i in range(3):
        other.new_page(width=595, height=842).insert_text((72, 100), f"Second {i + 1}", fontsize=24)
    other.save(FX / "second.pdf")
    words = pymupdf.open()
    words.new_page(width=595, height=842).insert_text((60, 200), "Shoshin searchable invoice", fontsize=40)
    scan = pymupdf.open()
    page = scan.new_page(width=595, height=842)
    page.insert_image(page.rect, stream=words[0].get_pixmap(dpi=150).tobytes("png"))
    scan.save(FX / "scan.pdf")


def texts(doc):
    return [p.get_text().strip() for p in doc]


def main():
    make_files()
    server = Server(("127.0.0.1", PORT), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{PORT}/"
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))

        def fresh(tool, *names, viewport=None, **extra):
            context = browser.new_context(service_workers="block", viewport=viewport or {"width": 1440, "height": 900}, **extra)
            page = context.new_page()
            page.set_default_timeout(60000)  # the shared test laptop is slow under load
            page.route("**/ambient.js*", lambda r: r.abort())
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url + "?tool=" + tool)
            page.wait_for_selector(".process", state="attached")
            for name in names:
                page.set_input_files("#file", FX / name)
            return page

        def thumbs(page, count):
            page.wait_for_function(f"document.querySelectorAll('#toolPages .pt-thumb').length === {count}")
            page.wait_for_selector("#toolPages .pt-thumb canvas")
            return page.locator("#toolPages .pt-thumb")

        def labels(page):
            return page.eval_on_selector_all("#toolPages .pt-thumb", "all => all.map(e => e.getAttribute('aria-label'))")

        def drag(page, source, target, side=0.2):
            page.eval_on_selector("#toolPages", "e => e.scrollIntoView({block: 'start'})")
            a, b = source.bounding_box(), target.bounding_box()
            page.mouse.move(a["x"] + a["width"] / 2, a["y"] + a["height"] / 2)
            page.mouse.down()
            page.mouse.move(b["x"] + b["width"] * side, b["y"] + b["height"] / 2, steps=12)
            page.mouse.up()

        def save(page):
            with page.expect_download() as d:
                page.eval_on_selector(".process", "e => e.click()")
            page.wait_for_function("!document.querySelector('.process').disabled")
            return d.value

        def pdf(download):
            return pymupdf.open("pdf", pathlib.Path(download.path()).read_bytes())

        # Organize by mouse: drag page 3 to the front, then rotate what is now third.
        print("Organize: drag and rotate", flush=True)
        page = fresh("organize", "five.pdf")
        t = thumbs(page, 5)
        drag(page, t.nth(2), t.nth(0))
        page.wait_for_function("document.querySelector('#order').value === '3, 1-2, 4-5'")
        # The keyboard acts on the focused page, not on the page the mouse just dragged.
        t.nth(3).focus()
        page.keyboard.press("r")
        assert "rotated 90" in labels(page)[3] and "rotated" not in labels(page)[0], labels(page)
        page.keyboard.press("Shift+R")
        t.nth(2).click()
        page.click(".pt-bar [data-act=right]")
        assert page.input_value("#rotateBy") == "90" and page.input_value("#rotatePages") == "2", (page.input_value("#rotateBy"), page.input_value("#rotatePages"))
        out = pdf(save(page))
        assert texts(out) == ["Sheet 3", "Sheet 1", "Sheet 2", "Sheet 4", "Sheet 5"], texts(out)
        assert [p.rotation for p in out] == [0, 0, 90, 0, 0], [p.rotation for p in out]

        # Organize by keyboard: move page 5 two places left, turn it left, delete page 1, then duplicate a page.
        print("Organize: keyboard", flush=True)
        page = fresh("organize", "five.pdf")
        t = thumbs(page, 5)
        t.nth(4).click()
        page.keyboard.press("Alt+ArrowLeft")
        page.keyboard.press("Alt+ArrowLeft")
        page.keyboard.press("Shift+R")
        page.keyboard.press("Home")
        page.keyboard.press("Delete")
        assert page.input_value("#order") == "2, 5, 3-4", page.input_value("#order")
        assert (page.input_value("#rotateBy"), page.input_value("#rotatePages")) == ("270", "5")
        assert "deleted" in labels(page)[0] and "position 2" in labels(page)[2], labels(page)
        out = pdf(save(page))
        assert texts(out) == ["Sheet 2", "Sheet 5", "Sheet 3", "Sheet 4"], texts(out)
        assert [p.rotation for p in out] == [0, 270, 0, 0], [p.rotation for p in out]
        # Typing an order moves the thumbnails too, and "blank" adds an empty page.
        page.fill("#order", "4, blank, 1")
        assert labels(page)[:3] == ["Page 4, position 1", "Blank page, position 2", "Page 1, position 3"], labels(page)
        page.keyboard.press("Tab")
        t.first.click()
        page.click(".pt-bar [data-act=duplicate]")
        out = pdf(save(page))
        assert texts(out)[:4] == ["Sheet 4", "Sheet 4", "", "Sheet 1"], texts(out)
        assert len(out) == 7 and out[1].rect == out[0].rect

        # Merge: a page dragged from the second file into the first, then the second file moved to the front.
        print("Merge across files", flush=True)
        page = fresh("merge", "five.pdf", "second.pdf", viewport={"width": 1440, "height": 1300})
        t = thumbs(page, 8)
        drag(page, t.nth(5), t.nth(1))
        page.wait_for_function("document.querySelectorAll('.pt-section')[0].querySelectorAll('.pt-thumb').length === 6")
        page.click('[data-file="1"][data-dir="-1"]')
        assert page.eval_on_selector_all("#fileList label", "all => all.map(e => e.firstChild.textContent)") == ["1. second.pdf", "2. five.pdf"]
        out = pdf(save(page))
        assert texts(out) == ["Second 2", "Second 3", "Sheet 1", "Second 1", "Sheet 2", "Sheet 3", "Sheet 4", "Sheet 5"], texts(out)
        page.locator("#fileList select").nth(0).select_option("skip")
        page.wait_for_selector(".pt-section.is-skipped")
        page.eval_on_selector(".process", "e => e.click()")
        page.wait_for_selector("#fileline:has-text('two or more')")

        # Split points make a ZIP with one PDF per part.
        print("Split points", flush=True)
        page = fresh("split", "five.pdf")
        thumbs(page, 5)
        page.select_option("#splitMode", "parts")
        gaps = page.locator(".pt-gap")
        assert gaps.count() == 4
        gaps.nth(1).click()
        gaps.nth(3).click()
        assert page.input_value("#splitAfter") == "2, 4", page.input_value("#splitAfter")
        archive = zipfile.ZipFile(io.BytesIO(pathlib.Path(save(page).path()).read_bytes()))
        names = sorted(archive.namelist())
        assert names == ["five-part-1.pdf", "five-part-2.pdf", "five-part-3.pdf"], names
        assert [texts(pymupdf.open("pdf", archive.read(n))) for n in names] == [["Sheet 1", "Sheet 2"], ["Sheet 3", "Sheet 4"], ["Sheet 5"]]
        # Typed split points move the markers, and ticked pages make one PDF.
        page.fill("#splitAfter", "1")
        assert page.locator(".pt-gap.is-on").count() == 1
        page.select_option("#splitMode", "selected")
        t = page.locator("#toolPages .pt-thumb")
        t.nth(3).click()
        t.nth(1).click(modifiers=["Control"])
        assert page.input_value("#range") == "2, 4"
        assert texts(pdf(save(page))) == ["Sheet 2", "Sheet 4"]

        # Remove: the typed field and the grid agree.
        print("Remove", flush=True)
        page = fresh("remove", "five.pdf")
        t = thumbs(page, 5)
        t.nth(1).click()
        t.nth(3).click(modifiers=["Shift"])
        page.click(".pt-bar [data-act=delete]")
        assert page.input_value("#range") == "2-4"
        assert texts(pdf(save(page))) == ["Sheet 1", "Sheet 5"]

        # Watermark: on the chosen pages only, as real text, centred.
        print("Watermark", flush=True)
        page = fresh("watermark", "five.pdf")
        page.wait_for_selector("#toolPages .pdf-page canvas")
        page.fill("#wmText", "DRAFT COPY")
        page.fill("#wmPages", "2-3")
        page.fill("#wmRotate", "0")
        page.wait_for_function("document.querySelectorAll('#toolPages .pt-stamp-layer text').length === 2")
        out = pdf(save(page))
        assert ["DRAFT COPY" in p.get_text() for p in out] == [False, True, True, False, False], texts(out)
        box = out[1].search_for("DRAFT COPY")[0]
        assert abs((box.x0 + box.x1) / 2 - 297.5) < 6 and abs((box.y0 + box.y1) / 2 - 421) < 12, box
        assert "Sheet 2" in out[1].get_text(), "original text lost"
        # Below the content and tiled.
        page.select_option("#wmLayer", "below")
        page.check("#wmTile")
        out = pdf(save(page))
        assert len(out[1].search_for("DRAFT COPY")) > 4
        first = out[1].read_contents().decode("latin-1")
        assert first.index("DRAFT") < first.index("Sheet") if "Sheet" in first else True
        # Text outside the standard font becomes a picture instead of question marks; accented Latin stays text.
        page.uncheck("#wmTile")
        for text, as_text in (("नमूना", False), ("Образец", False), ("Échantillon", True)):
            page.fill("#wmText", text)
            out = pdf(save(page))
            assert "?" not in out[1].get_text(), (text, out[1].get_text())
            assert (text in out[1].get_text()) == as_text and bool(out[1].get_images()) != as_text, (text, out[1].get_text(), out[1].get_images())

        # Page numbers: "Page n of N" bottom right, first page skipped.
        print("Page numbers", flush=True)
        page = fresh("page-numbers", "five.pdf")
        page.wait_for_selector("#toolPages .pdf-page canvas")
        page.select_option("#pnFormat", "Page {n} of {total}")
        page.select_option("#pnPos", "br")
        page.check("#pnSkip")
        page.wait_for_function("document.querySelectorAll('#toolPages .pt-stamp-layer text').length === 4")
        out = pdf(save(page))
        assert " of " not in out[0].get_text()
        for i in range(1, 5):
            hits = out[i].search_for(f"Page {i} of 4")
            assert len(hits) == 1, (i, out[i].get_text())
            r = hits[0]
            assert r.x1 > 595 - 40 and r.x1 < 595 - 20 and r.y1 > 842 - 40, r
        # A template outside the standard font is refused with a clear message, not written as question marks.
        page.select_option("#pnFormat", "custom")
        page.fill("#pnTemplate", "पृष्ठ {n}")
        page.eval_on_selector(".process", "e => e.click()")
        page.wait_for_function("document.querySelector('#fileline').textContent.includes('Latin')")

        # Protect: needs the password, opens with it, and keeps the chosen permissions.
        print("Protect", flush=True)
        page = fresh("protect", "five.pdf")
        assert not page.locator("#applyDocument").count()
        page.fill("#protUser", "abc")
        assert "weak" in page.inner_text("#protStrength")
        page.fill("#protUser", "Correct horse 77")
        assert "strong" in page.inner_text("#protStrength")
        page.fill("#protUser2", "Correct horse 7")
        page.eval_on_selector(".process", "e => e.click()")
        page.wait_for_selector("#fileline:has-text('different')")
        page.fill("#protUser2", "Correct horse 77")
        page.fill("#protOwner", "Owner 2027!")
        page.uncheck("#permCopy")
        page.uncheck("#permEdit")
        download = save(page)
        assert "AES-256" in page.inner_text("#fileline")
        out = pdf(download)
        assert out.needs_pass and out.is_encrypted
        assert out.authenticate("wrong") == 0
        assert out.authenticate("Correct horse 77") > 0
        assert "256" in (out.metadata.get("encryption") or ""), out.metadata
        assert texts(out) == [f"Sheet {i}" for i in range(1, 6)]
        perms = out.permissions
        assert perms & pymupdf.PDF_PERM_PRINT and not perms & pymupdf.PDF_PERM_COPY and not perms & pymupdf.PDF_PERM_MODIFY, perms
        owner = pdf(download)
        assert owner.authenticate("Owner 2027!") > 0 and owner.permissions & pymupdf.PDF_PERM_COPY

        # Searchable OCR: the scan keeps its image and gains text that can be searched.
        print("Searchable OCR", flush=True)
        page = fresh("ocr", "scan.pdf")
        page.select_option("#ocrOut", "pdf")
        assert page.inner_text(".process") == "Make searchable PDF"
        with page.expect_download(timeout=180000) as d:
            page.eval_on_selector(".process", "e => e.click()")
        out = pdf(d.value)
        assert len(out) == 1 and len(out[0].get_images()) == 1
        assert out[0].search_for("invoice"), out[0].get_text()
        assert "invoice" in page.input_value("#textout")

        # Phone width: the grid fits without sideways scrolling.
        page = fresh("organize", "five.pdf", viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
        t = thumbs(page, 5)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "grid overflows on a phone"
        tops = page.eval_on_selector_all("#toolPages .pt-thumb", "all => all.map(e => Math.round(e.getBoundingClientRect().top))")
        assert tops[0] == tops[1] == tops[2], tops
        assert page.evaluate("(() => { const t = document.querySelector('.pt-thumb'), c = t.querySelector('.pt-check').getBoundingClientRect(), p = t.querySelector('.pt-paper').getBoundingClientRect(); return c.top >= p.bottom - 1 || c.right <= p.left + 1 })()"), "the check circle covers the page"
        # A plain tap selects only that page; the check circle adds to the selection.
        t.nth(0).tap()
        t.nth(1).tap()
        assert page.locator(".pt-thumb.is-selected").count() == 1 and "is-selected" in t.nth(1).get_attribute("class")
        t.nth(2).locator(".pt-check").tap()
        assert page.locator(".pt-thumb.is-selected").count() == 2

        assert not errors, errors
        browser.close()
    server.shutdown()
    print("All page tool checks passed.")


if __name__ == "__main__":
    main()
