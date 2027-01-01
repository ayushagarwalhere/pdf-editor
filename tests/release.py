"""Local fixture, export geometry, keyboard review, privacy and recovery checks."""
import os, json
import pathlib
import threading
import pymupdf
from playwright.sync_api import sync_playwright
from smoke import FX, ROOT, Quiet, Server
from functools import partial


class ProductionHeaders(Quiet):
    def end_headers(self):
        for header in json.loads((ROOT / "vercel.json").read_text())["headers"][0]["headers"]:
            self.send_header(header["key"], header["value"])
        super().end_headers()


def main():
    doc = pymupdf.open()
    page = doc.new_page(width=600, height=800)
    page.insert_text((140, 200), "PRIVATE-739", fontsize=18)
    page.set_cropbox(pymupdf.Rect(50, 100, 550, 700))
    page.set_rotation(90)
    doc.save(FX / "sensitive-739.pdf")
    server = Server(("127.0.0.1", 0), partial(ProductionHeaders, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/"
    with sync_playwright() as pw:
        engine = os.getenv("ENGINE", "chromium")
        browser = getattr(pw, engine).launch(executable_path=os.getenv("CHROMIUM_PATH"))
        ctx = browser.new_context(service_workers="block", viewport={"width": 390, "height": 844})
        page = ctx.new_page()
        page.set_default_timeout(16000)
        errors, unsafe, downloads = [], [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("download", downloads.append)

        def inspect(route):
            req = route.request
            if req.url.startswith("http") and (not req.url.startswith(url) or req.method != "GET" or "739" in req.url):
                unsafe.append(req.url)
                return route.abort()
            route.continue_()
        ctx.route("**/*", inspect)
        page.goto(url)
        page.set_input_files("#file", FX / "sensitive-739.pdf")
        page.click("#pageText summary")
        page.wait_for_selector("#pageText div:has-text('PRIVATE-739')")
        page.select_option("#switch", "Redact a PDF")
        page.wait_for_selector("#toolPages canvas")
        page.click(".positionSettings summary")
        # The source text is horizontal at y=200. After the crop and rotation
        # it runs down the right side at x=500 on a 600 x 500 page.
        for field, value in zip(page.locator(".positionSettings input").all(), (76, 12, 15, 48)):
            field.fill(str(value))
        page.press(".positionSettings button", "Enter")
        page.wait_for_selector(".redact-box")
        page.press("#undoBox", "Enter")
        assert not page.locator(".redact-box").count()
        page.press(".positionSettings button", "Enter")
        page.click(".process")
        page.wait_for_selector("#review canvas")
        page.keyboard.press("Escape")
        page.wait_for_selector("#review", state="hidden")
        assert not downloads
        page.click(".process")
        with page.expect_download() as saved:
            page.click("#saveReview")
        raw = pathlib.Path(saved.value.path()).read_bytes()
        out = pymupdf.open("pdf", raw)
        assert len(out) == 1 and tuple(out[0].rect)[2:] == (600, 500)
        assert not out[0].get_text() and b"PRIVATE-739" not in raw
        assert max(out[0].get_pixmap().pixel(500, 120)) < 12
        print("Redaction passed")
        page.goto(url + "?tool=signature")
        page.set_input_files("#file", FX / "sensitive-739.pdf")
        page.wait_for_selector("#toolPages canvas")
        page.fill("#signature", "Asha")
        page.click(".positionSettings summary")
        page.locator(".positionSettings input").first.fill("30")
        page.press(".positionSettings button", "Enter")
        page.click(".process")
        with page.expect_download() as signed:
            page.click("#saveReview")
        out = pymupdf.open(signed.value.path())
        p = out[0]
        rect = p.search_for("Asha")[0] * p.rotation_matrix
        assert abs((rect.x0 + rect.x1)/2 - 180) < 5 and abs((rect.y0 + rect.y1)/2 - 250) < 12, rect
        page.goto(url)
        page.set_input_files("#file", {"name": "bad-739.pdf", "mimeType": "application/pdf", "buffer": b"malformed"})
        page.wait_for_selector("#previewNote:has-text('unavailable')")
        page.click("#reset")
        page.set_input_files("#file", {"name": "long" * 70 + ".pdf", "mimeType": "application/pdf", "buffer": (FX / "sensitive-739.pdf").read_bytes()})
        page.wait_for_selector("#paper canvas")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        # Request cancellation before any output writes, then retry in this tab.
        page.select_option("#switch", "Extract PDF text")
        page.evaluate("""() => {
            document.querySelector('.process').click()
            document.querySelector('#cancelJob').click()
        }""")
        page.wait_for_selector("#fileline:has-text('Cancelled')")
        assert len(downloads) == 2
        page.click(".process")
        page.wait_for_selector("#textActions:not([hidden])", state="attached")
        assert "PRIVATE-739" in page.input_value("#textout")
        assert not errors and not unsafe, (errors, unsafe)
        browser.close()
    server.shutdown()
    server.server_close()
    print(engine, "review, keyboard placement, document fidelity and recovery passed")


if __name__ == "__main__":
    main()
