<<<<<<< HEAD
"""Runs the tools in a real browser and checks the downloaded files. See README for setup."""
import base64, functools, http.server, io, os, pathlib, tempfile, threading, urllib.request, zipfile
import pymupdf
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
FX = pathlib.Path(tempfile.mkdtemp())


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def make_files():
    doc = pymupdf.open()
    for i in range(3):
        doc.new_page(width=595, height=842).insert_text((72, 100), f"Page {i + 1}", fontsize=24)
    doc.save(FX / "text.pdf")
    scanned = pymupdf.open()
    scanned_page = scanned.new_page(width=595, height=842)
    scanned_page.insert_image(scanned_page.rect, stream=doc[0].get_pixmap(matrix=pymupdf.Matrix(2, 2)).tobytes("png"))
    scanned.save(FX / "scanned-text.pdf")
    single = pymupdf.open()
    single.new_page().insert_text((72, 100), "Single")
    single.save(FX / "form1.pdf")
    for name, method in (("locked", pymupdf.PDF_ENCRYPT_AES_256), ("aes128", pymupdf.PDF_ENCRYPT_AES_128), ("rc4", pymupdf.PDF_ENCRYPT_RC4_128)):
        doc.save(FX / f"{name}.pdf", encryption=method, owner_pw="owner", user_pw="TEST1990")
    doc.save(FX / "restricted.pdf", encryption=pymupdf.PDF_ENCRYPT_AES_128, owner_pw="owner", user_pw="", permissions=0)
    noise = Image.effect_noise((620, 877), 60).convert("RGB").resize((1240, 1754))
    buf = io.BytesIO()
    noise.save(buf, "JPEG", quality=95)
    doc = pymupdf.open()
    for _ in range(3):
        page = doc.new_page(width=595, height=842)
        page.insert_image(page.rect, stream=buf.getvalue(), xref=0)
    doc.save(FX / "scan.pdf")
    photo = Image.new("RGB", (1200, 800), "white")
    ImageDraw.Draw(photo).ellipse((400, 200, 800, 600), fill="black")
    photo.save(FX / "photo.webp")
    exif = Image.Exif()
    exif[0x0112] = 6  # the camera was held sideways
    photo.save(FX / "photo.jpg", quality=95, exif=exif)
    noise.save(FX / "noisy.jpg", quality=95)
    # A signature photographed on grey paper with a shadow across it.
    sign = Image.linear_gradient("L").rotate(90).resize((1600, 900)).point(lambda v: 110 + v * 110 // 255).convert("RGB")
    ImageDraw.Draw(sign).line([(500, 500), (650, 350), (760, 560), (900, 380), (1100, 480)], fill=(25, 25, 60), width=14)
    sign.save(FX / "my_sign.jpg", quality=90)
    # A tilted page on a dark desk, darker towards one side. The page has a black bar near its top.
    desk = Image.new("RGB", (1500, 2000), (60, 45, 40))
    ImageDraw.Draw(desk).polygon([(260, 220), (1250, 330), (1180, 1760), (180, 1640)], fill=(235, 232, 225))
    ImageDraw.Draw(desk).polygon([(400, 420), (1100, 498), (1096, 560), (396, 482)], fill=(20, 20, 20))
    shade = Image.linear_gradient("L").rotate(90).resize(desk.size).point(lambda v: 130 + v * 125 // 255)
    Image.composite(desk, Image.new("RGB", desk.size), shade).save(FX / "page.jpg", quality=92)
    noise.save(FX / "class 10 marksheet.png")
    urllib.request.urlretrieve("https://raw.githubusercontent.com/strukturag/libheif/master/examples/example.heic", FX / "a.heic")


def main():
    make_files()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/"
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        page = browser.new_context(service_workers="block").new_page()
        page.route("**/ambient.js*", lambda r: r.abort())  # decoration only, and slow without a GPU
        errors = []
        offline = False
        page.on("pageerror", lambda e: errors.append(str(e)))

        def run(tool, files, fields=None, wait=None):
            """Returns the downloads (as bytes) and the status line."""
            nonlocal page
            print("Checking", tool, files, ascii(fields or {}), flush=True)
            # Release workers and decoded image buffers between independent cases.
            if not offline:
                page.context.close()
                page = browser.new_context(service_workers="block").new_page()
                page.route("**/ambient.js*", lambda r: r.abort())
                page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url + "?tool=" + tool)
            page.wait_for_selector(".process", state="attached")
            page.set_input_files("#file", [FX / f.replace("|", " ") for f in files.split()])
            if wait:
                page.wait_for_selector(wait, state="attached")
            for key, value in (fields or {}).items():
                tag = page.eval_on_selector("#" + key, "e => e.tagName")
                (page.select_option if tag == "SELECT" else page.fill)("#" + key, value)
            got = []
            keep = lambda d: got.append(d)
            page.on("download", keep)
            page.eval_on_selector(".process", "e => e.click()")
            page.wait_for_function("!document.querySelector('.process').disabled", timeout=120000)
            page.wait_for_timeout(300)
            page.remove_listener("download", keep)
            return [pathlib.Path(d.path()).read_bytes() for d in got], page.inner_text("#fileline")

        def pdf(result):
            assert len(result[0]) == 1, result[1]
            return pymupdf.open("pdf", result[0][0])

        def jpg(result):
            assert len(result[0]) == 1, result[1]
            return Image.open(io.BytesIO(result[0][0]))

        # Compress: meets the target, keeps page size, never hands back a bigger file.
        for kb in (900, 300):
            result = run("compress", "scan.pdf", {"targetKb": str(kb)})
            out = pdf(result)
            assert len(result[0][0]) <= kb * 1000, result[1]
            assert len(out) == 3 and tuple(out[0].rect)[2:] == (595, 842), out[0].rect
            print(" ", kb, "KB target:", result[1])
        result = run("compress", "scan.pdf", {"targetKb": "5"})
        assert not result[0] and "cannot reach" in result[1], result[1]
        result = run("compress", "text.pdf")
        assert not result[0] and "already smaller" in result[1], result[1]
        assert len(pdf(run("compress", "scan.pdf"))) == 3

        # Organize: order, rotation, and no lost pages.
        out = pdf(run("organize", "text.pdf", {"order": "3", "rotateBy": "90", "rotatePages": "1"}))
        assert [p.get_text().strip() for p in out] == ["Page 3", "Page 1", "Page 2"]
        assert [p.rotation for p in out] == [0, 90, 0]
        assert not run("organize", "text.pdf", {"order": "9"})[0]

        # Photo: exact size, under the limit, circle stays a circle.
        for fit in ("center", "top", "whole"):
            photo = jpg(run("photo-resize", "photo.jpg", {"photoFit": fit}))
            assert photo.size == (413, 531)
            x0, y0, x1, y1 = photo.convert("L").point(lambda v: 255 * (v < 128)).getbbox()
            assert abs((x1 - x0) - (y1 - y0)) <= 2, (fit, x0, y0, x1, y1)
        result = run("photo-resize", "noisy.jpg", {"maxKb": "30"})
        assert jpg(result).size == (413, 531) and len(result[0][0]) <= 30000, result[1]
        result = run("photo-resize", "noisy.jpg", {"maxKb": "1"})
        assert not result[0] and "at least" in result[1], result[1]

        # Every form preset lands on its own pixel size and KB range.
        page.goto(url)
        page.wait_for_function("window.PDF_EDITOR_FORMS")
        for form in page.evaluate("PDF_EDITOR_FORMS"):
            assert form["source"].startswith("https://") and form["checked"], form["id"]
            for spec in form["files"]:
                if spec["kind"] == "pdf":
                    continue
                key = form["id"] + "/" + spec["id"]
                source = "noisy.jpg" if spec["kind"] == "photo" else "my_sign.jpg"
                result = run("photo-resize", source, {"preset": key})
                image = jpg(result)
                assert list(image.size) == spec["px"], key
                assert spec["min"] * 1024 <= len(result[0][0]) <= spec["max"] * 1000, (key, len(result[0][0]))
                if spec["kind"] != "photo":
                    grey = image.convert("L")
                    assert grey.getpixel((2, 2)) > 245 and grey.getextrema()[0] < 110, (key, "background not cleaned")
        assert "Official notice" in page.inner_text("#presetNote")
        strip = jpg(run("photo-resize", "noisy.jpg", {"stripName": "Asha", "stripDate": "2026-12-19"}))
        assert strip.size == (413, 531) and strip.convert("L").getpixel((3, 525)) > 245

        # Scan: finds the tilted page, straightens it and lifts the shadow.
        result = run("scan", "page.jpg", {"targetKb": "200"}, wait="#fileline:has-text('ready')")
        assert "edges found" in page.inner_text(".sign-help"), page.inner_text(".sign-help")
        out = pdf(result)
        assert len(out) == 1 and [round(v) for v in out[0].rect][2:] == [595, 842] and len(result[0][0]) <= 200000
        pix = out[0].get_pixmap()
        for x, y in ((20, 300), (575, 300), (20, 820), (575, 820), (300, 600)):
            assert min(pix.pixel(x, y)) > 225, ("desk or shadow left in scan", x, y, pix.pixel(x, y))
        assert max(pix.pixel(300, 130)) < 90, ("text lost", pix.pixel(300, 130))
        assert len(pdf(run("scan", "page.jpg photo.jpg", {"scanClean": "mono"}, wait="#fileline:has-text('2 photos ready')"))) == 2

        # Phone cameras return one shot at a time: each photo adds a page, and one can be left out.
        def add_photo(name, count):
            page.set_input_files("#file", FX / name)
            page.wait_for_selector(f"#fileline:has-text('{count} photo')", state="attached")

        def scan_pages():
            with page.expect_download() as download:
                page.eval_on_selector(".process", "e => e.click()")
            return len(pymupdf.open("pdf", pathlib.Path(download.value.path()).read_bytes()))

        page.goto(url + "?tool=scan")
        page.wait_for_selector(".process", state="attached")
        add_photo("page.jpg", 1)
        add_photo("photo.jpg", 2)
        add_photo("my_sign.jpg", 3)
        assert page.input_value("#scanPage") == "3" and scan_pages() == 3
        page.select_option("#scanEdges", "skip")
        assert "left out" in page.inner_text(".sign-help") and scan_pages() == 2

        # Merge and Images to PDF add up in the same way, in the order the files were added.
        for tool, names, left in (("merge", ["text.pdf", "scan.pdf", "form1.pdf"], "scan.pdf"), ("images-to-pdf", ["page.jpg", "photo.webp", "my_sign.jpg"], "photo.webp")):
            page.goto(url + "?tool=" + tool)
            page.wait_for_selector(".process", state="attached")
            for name in names + names[:1]:  # choosing a file twice does not add it twice
                page.set_input_files("#file", FX / name)
            labels = page.eval_on_selector_all("#fileList label", "all => all.map(e => e.firstChild.textContent)")
            assert labels == [f"{n}. {name}" for n, name in enumerate(names, 1)], labels
            everything = scan_pages()
            page.locator("#fileList select").nth(1).select_option("skip")
            assert (everything, scan_pages()) == ((7, 4) if tool == "merge" else (3, 2)), tool
            page.set_input_files("#file", FX / names[0])
            assert page.locator("#fileList select").nth(1).input_value() == "skip", "choice lost when adding files"
        page.locator("#fileList select").nth(0).select_option("skip")
        page.locator("#fileList select").nth(2).select_option("skip")
        page.eval_on_selector(".process", "e => e.click()")
        page.wait_for_selector("#fileline:has-text('Keep at least one')", state="attached")

        # Form Pack guesses from whole words and the class number, and leaves unclear names to the person.
        page.goto(url + "?tool=form-pack")
        page.wait_for_selector(".process", state="attached")
        page.select_option("#packForm", "neet")
        names = {
            "class 12 marksheet.jpg": "", "XII marksheet.pdf": "", "12th_certificate.pdf": "", "marksheet.pdf": "", "marksheet 10-03-2024.pdf": "",
            "class 10 marksheet.jpg": "class-10-marksheet", "10th_marksheet.pdf": "class-10-marksheet", "Class-X-Certificate.pdf": "class-10-certificate", "class10 and class12 marksheet.pdf": "",
            "bright_photo.jpg": "photo", "copyright.jpg": "", "designer.jpg": "", "leftover.jpg": "", "my_sign.jpg": "signature", "father signature.jpg": "",
            "left_thumb.jpg": "left-hand-impressions", "right hand fingers.jpg": "right-hand-impressions", "aadhaar.pdf": "address-proof", "photo.pdf": "", "IMG_20241012.jpg": ""}
        page.set_input_files("#file", [{"name": n, "mimeType": "application/pdf" if n.endswith("pdf") else "image/jpeg", "buffer": n.encode()} for n in names])
        guesses = dict(zip(names, page.eval_on_selector_all("#packFiles select", "all => all.map(e => e.value)")))
        assert guesses == names, {n: (guesses[n], names[n]) for n in names if guesses[n] != names[n]}

        # Form Pack: fixes files, names them, and says what is missing.
        def pack(files, form):
            data, status = run("form-pack", files, {"packForm": form})
            report = page.inner_text("#packReport")
            assert len(data) == 1, (status, report)
            archive = zipfile.ZipFile(io.BytesIO(data[0]))
            assert archive.testzip() is None
            return archive, status, report

        archive, status, report = pack("photo.webp my_sign.jpg page.jpg", "neet")
        assert {"photo.jpg", "signature.jpg", "checklist.txt"} == set(archive.namelist()), archive.namelist()
        assert "FAIL page.jpg" in report and "FAIL Address proof: no file added" in report and "need attention" in status, report
        assert 10240 <= len(archive.read("signature.jpg")) <= 100000
        assert "(from: photo.webp)" in report and "(from: my_sign.jpg)" in archive.read("checklist.txt").decode(), report
        archive, status, report = pack("photo.webp my_sign.jpg", "upsc")
        assert status.startswith("Done."), (status, report)
        print(report)
        archive, status, report = pack("class|10|marksheet.png text.pdf", "neet")
        assert 51200 <= len(archive.read("class-10-marksheet.pdf")) <= 300000, report
        assert len(pymupdf.open("pdf", archive.read("class-10-marksheet.pdf"))) == 1

        # Image formats.
        assert jpg(run("heic-to-jpg", "a.heic")).format == "JPEG"
        out = pdf(run("images-to-pdf", "photo.webp photo.jpg a.heic"))
        assert len(out) == 3 and out[1].rect.height > out[1].rect.width, "camera rotation ignored"

        # Earlier tools still work.
        assert len(pdf(run("merge", "text.pdf scan.pdf"))) == 6
        assert not run("merge", "text.pdf")[0]
        assert [p.get_text().strip() for p in pdf(run("split", "text.pdf", {"range": "3, 1"}))] == ["Page 1", "Page 3"]
        assert len(pdf(run("remove", "text.pdf", {"range": "2"}))) == 2
        assert tuple(pdf(run("redact", "text.pdf"))[0].rect)[2:] == (595, 842)
        assert "Asha" in pdf(run("signature", "text.pdf", {"signature": "Asha"}))[0].get_text()
        assert pdf(run("signature", "text.pdf", {"signature": "आशा"}))[0].get_images()
        assert len(run("pdf-to-images", "text.pdf")[0]) == 3
        run("compare", "text.pdf text.pdf")
        assert "matches" in page.input_value("#textout")
        assert "password-protected" in run("split", "locked.pdf", {"range": "1"})[1]
        assert "needs a PDF" in run("split", "photo.webp")[1]

        # Unlock: works with the right password for each common lock, and never without it.
        for name in ("locked", "aes128", "rc4"):
            out = pdf(run("unlock", name + ".pdf", {"pdfPassword": "TEST1990"}))
            assert not out.needs_pass and [p.get_text().strip() for p in out] == ["Page 1", "Page 2", "Page 3"], name
            page.wait_for_selector("#reader:not([hidden]) #paper canvas")
            assert page.inner_text("#previewTitle") == "Unlocked copy"
            result = run("unlock", name + ".pdf", {"pdfPassword": "test1990"})
            assert not result[0] and "did not open" in result[1], (name, result[1])
            result = run("unlock", name + ".pdf")
            assert not result[0] and "Enter the password" in result[1], (name, result[1])
        assert not run("unlock", "restricted.pdf")[0]
        assert not run("unlock", "restricted.pdf", {"pdfPassword": "wrong"})[0]
        assert "not locked" in run("unlock", "text.pdf", {"pdfPassword": "x"})[1]

        # Fill a form. The sample is built here and the results are read back with a different PDF library.
        (FX / "form.pdf").write_bytes(base64.b64decode(page.evaluate("""async () => {
            const doc = await PDFLib.PDFDocument.create(), first = doc.addPage([400, 500]), second = doc.addPage([400, 500]), form = doc.getForm();
            const put = (field, x, y, width, height, on = first) => { field.addToPage(on, { x, y, width, height }); return field };
            put(form.createTextField("name"), 50, 430, 200, 20); put(form.createTextField("hindi"), 50, 400, 200, 20);
            const address = form.createTextField("address"); address.enableMultiline(); put(address, 50, 330, 200, 60);
            put(form.createTextField("untouched"), 50, 300, 200, 20).setText("keep me");
            put(form.createCheckBox("agree"), 50, 270, 15, 15); put(form.createCheckBox("clear"), 80, 270, 15, 15).check();
            const group = form.createRadioGroup("gender"); ["F", "M", "X"].forEach((v, i) => group.addOptionToPage(v, first, { x: 50 + i * 30, y: 240, width: 15, height: 15 }));
            const state = form.createDropdown("state"); state.addOptions(["Delhi", "Himachal Pradesh"]); put(state, 50, 200, 200, 20);
            put(form.createTextField("page2"), 50, 400, 200, 20, second);
            return doc.saveAsBase64()
        }""")))

        def open_form(name):
            page.goto(url + "?tool=fill")
            page.wait_for_selector(".process", state="attached")
            page.evaluate("document.querySelector('#preloader')?.remove()")  # ambient.js normally hides it
            page.set_input_files("#file", FX / name)
            page.wait_for_function("/fields|write/.test(document.querySelector('.sign-help').textContent) && document.querySelector('#signCanvas').width > 0 && document.querySelector('#signStage > div')")

        def finish():
            with page.expect_download() as download:
                page.eval_on_selector(".process", "e => e.click()")
            return pymupdf.open("pdf", pathlib.Path(download.value.path()).read_bytes())

        def dark(doc, number, box):
            pix = doc[number].get_pixmap(dpi=144, clip=pymupdf.Rect(box), colorspace=pymupdf.csGRAY)
            return sum(v < 120 for v in pix.samples)

        open_form("form.pdf")
        field = lambda name: f"#signStage [title='{name}']"
        page.focus(field("name"))
        page.set_viewport_size({"width": 1280, "height": 400})  # like a phone keyboard opening
        page.wait_for_timeout(500)
        assert page.evaluate("document.activeElement.title") == "name"
        page.fill(field("name"), "Asha K")
        page.fill(field("hindi"), "आशा")
        page.fill(field("address"), "Hall 4\nHamirpur a long address that has to wrap over several lines in this small box to the LASTWORD")
        page.check(field("agree"))
        page.uncheck(field("clear"))
        page.locator(field("gender")).nth(1).check()
        page.select_option(field("state"), "Himachal Pradesh")
        page.fill("#fillPage", "2")
        page.locator("#fillPage").blur()
        page.fill(field("page2"), "second")
        page.fill("#fillPage", "1")
        page.locator("#fillPage").blur()
        page.wait_for_selector(field("name"))
        assert page.input_value(field("name")) == "Asha K" and page.locator(field("gender")).nth(1).is_checked()
        out = finish()
        got = {w.field_name: w.field_value for w in out[0].widgets() if w.field_name != "gender"}
        assert got == {"name": "Asha K", "hindi": "आशा", "address": got["address"], "untouched": "keep me", "agree": got["agree"], "clear": "Off", "state": "Himachal Pradesh"}, got
        assert got["address"].split()[:3] == ["Hall", "4", "Hamirpur"] and got["agree"] not in ("Off", False, None), got
        assert next(out[1].widgets()).field_value == "second"
        text = out[0].get_text()
        assert "Asha K" in text and "LASTWORD" in text and "Himachal" in text, text
        assert dark(out, 0, (52, 82, 248, 98)) > 20, "Hindi answer is not visible"
        marks = [dark(out, 0, (52 + i * 30, 247, 63 + i * 30, 258)) for i in range(3)]
        assert marks[1] > marks[0] + 20 and marks[1] > marks[2] + 20, marks

        # Typing on a page without fields, upright and rotated.
        turned = pymupdf.open(FX / "text.pdf")
        turned[0].set_rotation(90)
        turned.save(FX / "turned.pdf")
        for name in ("text.pdf", "turned.pdf"):
            open_form(name)
            assert "no form fields" in page.inner_text(".sign-help")
            box = page.locator("#signStage > div").bounding_box()
            page.locator("#signStage > div").click(position={"x": box["width"] * .5, "y": 150})
            page.keyboard.type("Typed here")
            page.locator("#signStage > div").click(position={"x": box["width"] * .5, "y": 220})
            page.keyboard.type("₹ आशा")
            out = finish()
            hit = out[0].search_for("Typed here")
            assert len(hit) == 1, (name, out[0].get_text())
            spot = hit[0] * out[0].rotation_matrix
            unit = out[0].rect.width / box["width"]
            assert abs(spot.x0 - out[0].rect.width / 2) < 3 and abs((spot.y0 + spot.y1) / 2 - 150 * unit) < 5 and spot.width > spot.height, (name, spot, 150 * unit)
            assert len(out[0].get_images()) == 1
        assert "click the page" in run("fill", "text.pdf", wait="#signStage > div")[1]
        page.goto(url + "?tool=fill")
        page.wait_for_selector(".process", state="attached")
        page.set_input_files("#file", FX / "locked.pdf")
        page.wait_for_selector("#fileline:has-text('password-protected')")

        # Edit text.
        page.goto(url + "?tool=edit-text")
        page.set_input_files("#file", FX / "text.pdf")
        page.wait_for_selector(".pdf-text-choice", state="attached")
        page.eval_on_selector(".pdf-text-choice", "e => e.click()")
        page.fill("#textReplacement", "Changed")
        assert page.locator(".has-replacement").first.inner_text() == "Changed"
        page.click("#undoDocument")
        assert page.input_value("#textReplacement") == "Page 1"
        page.click("#redoDocument")
        assert page.input_value("#textReplacement") == "Changed"
        with page.expect_download() as download:
            page.eval_on_selector(".process", "e => e.click()")
        edited = pymupdf.open("pdf", pathlib.Path(download.value.path()).read_bytes())
        assert len(edited) == 3
        assert edited[1].get_text().strip() == "Page 2"
        assert edited[2].get_text().strip() == "Page 3"
        assert "Page 1" not in edited[0].get_text()
        assert edited[0].get_text().strip() == "Changed", "Replacement is not selectable"
        original_pdf = pymupdf.open(FX / "text.pdf")
        assert [f[3:6] for f in edited[0].get_fonts()] == [f[3:6] for f in original_pdf[0].get_fonts()]
        assert len(edited[0].get_images()) == len(original_pdf[0].get_images()), "Text edit rasterized the page"
        edited.save(FX / "edited.pdf")
        run("ocr", "edited.pdf")
        assert "Changed" in page.input_value("#textout"), page.input_value("#textout")
        run("ocr", "scanned-text.pdf")
        assert "Page 1" in page.input_value("#textout"), page.input_value("#textout")
        with page.expect_download() as text_download:
            page.click("#saveText")
        assert "Page 1" in pathlib.Path(text_download.value.path()).read_text(encoding="utf-8")

        # Apply changes, continue with a second tool, and undo/redo document versions.
        page.goto(url + "?tool=split")
        page.set_input_files("#file", FX / "text.pdf")
        page.fill("#range", "1-2")
        page.select_option("#switch", "Add a signature")
        page.wait_for_selector("#revisionLabel:has-text('Split PDF applied')")
        with page.expect_download() as current_download:
            page.click("#downloadCurrent")
        assert len(pymupdf.open("pdf", pathlib.Path(current_download.value.path()).read_bytes())) == 2
        page.wait_for_selector("#signCanvas")
        page.fill("#signature", "Workspace signature")
        page.select_option("#switch", "Extract PDF text")
        page.wait_for_selector("#revisionLabel:has-text('Add a signature applied')")
        with page.expect_download() as signed_download:
            page.click("#downloadCurrent")
        signed = pymupdf.open("pdf", pathlib.Path(signed_download.value.path()).read_bytes())
        assert len(signed) == 2 and "Workspace signature" in signed[0].get_text()
        page.click("#undoDocument")
        page.wait_for_selector("#revisionLabel:has-text('Split PDF applied')")
        page.click("#undoDocument")
        with page.expect_download() as original_download:
            page.click("#downloadCurrent")
        assert len(pymupdf.open("pdf", pathlib.Path(original_download.value.path()).read_bytes())) == 3
        page.click("#redoDocument")
        page.wait_for_selector("#revisionLabel:has-text('Split PDF applied')")
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Workspace overflows on a phone"
        page.set_viewport_size({"width": 1280, "height": 720})

        # A file chosen before the tool is carried into the tool.
        page.goto(url)
        page.wait_for_selector(".tool", state="attached")
        page.set_input_files("#file", FX / "text.pdf")
        assert "choose a tool" in page.inner_text("#fileline")
        page.wait_for_selector("#paper canvas")
        assert page.inner_text("#position") == "1 / 3"
        page.click("#next")
        page.wait_for_selector('#paper canvas[aria-label="Original PDF page 2"]')
        page.click("#zoom")
        assert page.inner_text("#zoom") == "Fit width"
        page.select_option("#switch", "Split PDF")
        page.wait_for_selector("#paper canvas")
        assert page.inner_text("#dropTitle") == "text.pdf"
        page.fill("#search", "compress")
        assert page.locator(".tool:visible").count() == 1
        page.eval_on_selector(".tool[data-name='Compress PDF']", "e => e.click()")
        assert page.inner_text("#fileline").startswith("text.pdf")
        assert page.locator(".process").count() == 1
        page.click("#reset")
        assert page.locator("#reader").is_hidden()
        assert not page.locator("#paper canvas").count()
        page.set_input_files("#file", FX / "photo.webp")
        page.wait_for_selector("#paper img")
        page.goto(url + "?tool=ocr")
        page.wait_for_selector(".process", state="attached")
        assert page.locator("#textout").count() == 1

        # OCR, with every file served from this site.
        outside = []
        page.on("request", lambda q: outside.append(q.url) if q.url.startswith("http") and not q.url.startswith(url) else None)
        run("ocr", "text.pdf")
        assert "Page 2" in page.input_value("#textout").replace("--- Page 2 ---", ""), page.input_value("#textout")
        assert not outside, outside

        # Offline: after one visit the tools work with the network off.
        context = browser.new_context()
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url)
        page.evaluate("navigator.serviceWorker.ready")
        page.wait_for_function("caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('pdf-editor-')).map(k => caches.open(k).then(c => c.match('/vendor/heic-to-1.6.7/heic-to.js'))))).then(hits => hits.some(Boolean))")
        context.set_offline(True)
        offline = True
        server.shutdown()
        server.server_close()
        assert len(pdf(run("merge", "text.pdf scan.pdf"))) == 6
        assert len(run("pdf-to-images", "text.pdf")[0]) == 3
        assert jpg(run("heic-to-jpg", "a.heic")).format == "JPEG"
        assert run("form-pack", "photo.webp my_sign.jpg", {"packForm": "upsc"})[1].startswith("Done.")

        assert not errors, errors
        browser.close()
    print("All checks passed.")


if __name__ == "__main__":
    main()
=======
"""Runs the tools in a real browser and checks the downloaded files. See README for setup."""
import base64, functools, http.server, io, os, pathlib, tempfile, threading, zipfile
import pymupdf
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
FX = pathlib.Path(tempfile.mkdtemp())


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 64  # the default of 5 drops some of the browser's parallel requests on Windows
    daemon_threads = True


def make_files():
    doc = pymupdf.open()
    for i in range(3):
        doc.new_page(width=595, height=842).insert_text((72, 100), f"Page {i + 1}", fontsize=24)
    doc.save(FX / "text.pdf")
    scanned = pymupdf.open()
    scanned_page = scanned.new_page(width=595, height=842)
    scanned_page.insert_image(scanned_page.rect, stream=doc[0].get_pixmap(matrix=pymupdf.Matrix(2, 2)).tobytes("png"))
    scanned.save(FX / "scanned-text.pdf")
    single = pymupdf.open()
    single.new_page().insert_text((72, 100), "Single")
    single.save(FX / "form1.pdf")
    for name, method in (("locked", pymupdf.PDF_ENCRYPT_AES_256), ("aes128", pymupdf.PDF_ENCRYPT_AES_128), ("rc4", pymupdf.PDF_ENCRYPT_RC4_128)):
        doc.save(FX / f"{name}.pdf", encryption=method, owner_pw="owner", user_pw="TEST1990")
    doc.save(FX / "restricted.pdf", encryption=pymupdf.PDF_ENCRYPT_AES_128, owner_pw="owner", user_pw="", permissions=0)
    noise = Image.effect_noise((620, 877), 60).convert("RGB").resize((1240, 1754))
    buf = io.BytesIO()
    noise.save(buf, "JPEG", quality=95)
    doc = pymupdf.open()
    for _ in range(3):
        page = doc.new_page(width=595, height=842)
        page.insert_image(page.rect, stream=buf.getvalue(), xref=0)
    doc.save(FX / "scan.pdf")
    photo_buf = io.BytesIO()
    Image.effect_noise((500, 500), 40).convert("RGB").resize((2000, 2000)).save(photo_buf, "JPEG", quality=95)
    mixed = pymupdf.open()
    page = mixed.new_page(width=595, height=842)
    page.insert_text((72, 80), "Invoice 2048", fontsize=18)
    page.insert_image(pymupdf.Rect(72, 120, 372, 420), stream=photo_buf.getvalue())
    mixed.save(FX / "mixed.pdf")
    photo = Image.new("RGB", (1200, 800), "white")
    ImageDraw.Draw(photo).ellipse((400, 200, 800, 600), fill="black")
    photo.save(FX / "photo.webp")
    exif = Image.Exif()
    exif[0x0112] = 6  # the camera was held sideways
    photo.save(FX / "photo.jpg", quality=95, exif=exif)
    noise.save(FX / "noisy.jpg", quality=95)
    # A signature photographed on grey paper with a shadow across it.
    sign = Image.linear_gradient("L").rotate(90).resize((1600, 900)).point(lambda v: 110 + v * 110 // 255).convert("RGB")
    ImageDraw.Draw(sign).line([(500, 500), (650, 350), (760, 560), (900, 380), (1100, 480)], fill=(25, 25, 60), width=14)
    sign.save(FX / "my_sign.jpg", quality=90)
    # A tilted page on a dark desk, darker towards one side. The page has a black bar near its top.
    desk = Image.new("RGB", (1500, 2000), (60, 45, 40))
    ImageDraw.Draw(desk).polygon([(260, 220), (1250, 330), (1180, 1760), (180, 1640)], fill=(235, 232, 225))
    ImageDraw.Draw(desk).polygon([(400, 420), (1100, 498), (1096, 560), (396, 482)], fill=(20, 20, 20))
    shade = Image.linear_gradient("L").rotate(90).resize(desk.size).point(lambda v: 130 + v * 125 // 255)
    Image.composite(desk, Image.new("RGB", desk.size), shade).save(FX / "page.jpg", quality=92)
    noise.save(FX / "class 10 marksheet.png")
    (FX / "a.heic").write_bytes((ROOT / "tests" / "sample.heic").read_bytes())


def main():
    make_files()
    server = Server(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/"
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        page = browser.new_context(service_workers="block").new_page()
        page.route("**/ambient.js*", lambda r: r.abort())  # decoration only, and slow without a GPU
        errors = []
        offline = False
        page.on("pageerror", lambda e: errors.append(str(e)))

        def run(tool, files, fields=None, wait=None):
            """Returns the downloads (as bytes) and the status line."""
            nonlocal page
            print("Checking", tool, flush=True)
            # Release workers and decoded image buffers between independent cases.
            if not offline:
                page.context.close()
                page = browser.new_context(service_workers="block").new_page()
                page.route("**/ambient.js*", lambda r: r.abort())
                page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url + "?tool=" + tool)
            page.wait_for_selector(".process", state="attached")
            page.set_input_files("#file", [FX / f.replace("|", " ") for f in files.split()])
            if wait:
                page.wait_for_selector(wait, state="attached")
            for key, value in (fields or {}).items():
                tag = page.eval_on_selector("#" + key, "e => e.tagName")
                (page.select_option if tag == "SELECT" else page.fill)("#" + key, value)
            got = []
            keep = lambda d: got.append(d)
            page.on("download", keep)
            page.eval_on_selector(".process", "e => e.click()")
            page.wait_for_function("document.querySelector('#review').open || !document.querySelector('.process').disabled", timeout=120000)
            if page.locator("#review").is_visible():
                page.click("#saveReview")
            page.wait_for_function("!document.querySelector('.process').disabled", timeout=120000)
            page.wait_for_timeout(300)
            page.remove_listener("download", keep)
            return [pathlib.Path(d.path()).read_bytes() for d in got], page.inner_text("#fileline")

        def pdf(result):
            assert len(result[0]) == 1, result[1]
            return pymupdf.open("pdf", result[0][0])

        def jpg(result):
            assert len(result[0]) == 1, result[1]
            return Image.open(io.BytesIO(result[0][0]))

        # Compress: meets the target, keeps page size, never hands back a bigger file.
        for kb in (900, 300):
            result = run("compress", "scan.pdf", {"targetKb": str(kb)})
            out = pdf(result)
            assert len(result[0][0]) <= kb * 1000, result[1]
            assert len(out) == 3 and tuple(out[0].rect)[2:] == (595, 842), out[0].rect
            print(" ", kb, "KB target:", result[1])
        result = run("compress", "scan.pdf", {"targetKb": "5"})
        assert not result[0] and "cannot reach" in result[1], result[1]
        # A text-only PDF: only a structural repack can help, and once packed there is nothing left to save.
        result = run("compress", "text.pdf")
        assert "packed more tightly" in result[1] and pdf(result)[0].get_text().strip() == "Page 1", result[1]
        (FX / "packed.pdf").write_bytes(result[0][0])
        result = run("compress", "packed.pdf")
        assert not result[0] and "already compact" in result[1], result[1]
        assert len(pdf(run("compress", "scan.pdf"))) == 3
        # Compress keeps text as text and re-encodes images at the chosen resolution.
        result = run("compress", "mixed.pdf", {"compressLevel": "strong"})
        out = pdf(result)
        assert "Invoice 2048" in out[0].get_text(), result[1]
        info = out.extract_image(out[0].get_images()[0][0])
        assert info["ext"] == "jpeg" and info["width"] <= 595 * 100 / 72 + 2, info["width"]
        assert len(result[0][0]) < (FX / "mixed.pdf").stat().st_size * .5 and "% smaller" in result[1], result[1]
        print("  mixed.pdf strong:", result[1])

        # Organize: order, rotation, and no lost pages.
        out = pdf(run("organize", "text.pdf", {"order": "3", "rotateBy": "90", "rotatePages": "1"}))
        assert [p.get_text().strip() for p in out] == ["Page 3", "Page 1", "Page 2"]
        assert [p.rotation for p in out] == [0, 90, 0]
        assert not run("organize", "text.pdf", {"order": "9"})[0]

        # Photo: exact size, under the limit, circle stays a circle.
        for fit in ("center", "top", "whole"):
            photo = jpg(run("photo-resize", "photo.jpg", {"photoFit": fit}))
            assert photo.size == (413, 531)
            x0, y0, x1, y1 = photo.convert("L").point(lambda v: 255 * (v < 128)).getbbox()
            assert abs((x1 - x0) - (y1 - y0)) <= 2, (fit, x0, y0, x1, y1)
        result = run("photo-resize", "noisy.jpg", {"maxKb": "30"})
        assert jpg(result).size == (413, 531) and len(result[0][0]) <= 30000, result[1]
        result = run("photo-resize", "noisy.jpg", {"maxKb": "1"})
        assert not result[0] and "at least" in result[1], result[1]

        # Every form preset lands on its own pixel size and KB range.
        page.goto(url)
        page.wait_for_function("window.SHOSHIN_FORMS")
        for form in page.evaluate("SHOSHIN_FORMS"):
            assert form["source"].startswith("https://") and form["checked"], form["id"]
            for spec in form["files"]:
                if spec["kind"] == "pdf":
                    continue
                key = form["id"] + "/" + spec["id"]
                source = "noisy.jpg" if spec["kind"] == "photo" else "my_sign.jpg"
                result = run("photo-resize", source, {"preset": key})
                image = jpg(result)
                assert list(image.size) == spec["px"], key
                assert spec["min"] * 1024 <= len(result[0][0]) <= spec["max"] * 1000, (key, len(result[0][0]))
                if spec["kind"] != "photo":
                    grey = image.convert("L")
                    assert grey.getpixel((2, 2)) > 245 and grey.getextrema()[0] < 110, (key, "background not cleaned")
        assert "Official notice" in page.inner_text("#presetNote")
        strip = jpg(run("photo-resize", "noisy.jpg", {"stripName": "Asha", "stripDate": "2026-12-19"}))
        assert strip.size == (413, 531) and strip.convert("L").getpixel((3, 525)) > 245

        # Scan: finds the tilted page, straightens it and lifts the shadow.
        result = run("scan", "page.jpg", {"targetKb": "200"}, wait="#fileline:has-text('ready')")
        assert "edges found" in page.inner_text(".sign-help"), page.inner_text(".sign-help")
        out = pdf(result)
        assert len(out) == 1 and [round(v) for v in out[0].rect][2:] == [595, 842] and len(result[0][0]) <= 200000
        pix = out[0].get_pixmap()
        for x, y in ((20, 300), (575, 300), (20, 820), (575, 820), (300, 600)):
            assert min(pix.pixel(x, y)) > 225, ("desk or shadow left in scan", x, y, pix.pixel(x, y))
        assert max(pix.pixel(300, 130)) < 90, ("text lost", pix.pixel(300, 130))
        assert len(pdf(run("scan", "page.jpg photo.jpg", {"scanClean": "mono"}, wait="#fileline:has-text('2 photos ready')"))) == 2

        # Phone cameras return one shot at a time: each photo adds a page, and one can be left out.
        def add_photo(name, count):
            page.set_input_files("#file", FX / name)
            page.wait_for_selector(f"#fileline:has-text('{count} photo')", state="attached")

        def scan_pages():
            with page.expect_download() as download:
                page.eval_on_selector(".process", "e => e.click()")
            return len(pymupdf.open("pdf", pathlib.Path(download.value.path()).read_bytes()))

        page.goto(url + "?tool=scan")
        page.wait_for_selector(".process", state="attached")
        add_photo("page.jpg", 1)
        add_photo("photo.jpg", 2)
        add_photo("my_sign.jpg", 3)
        assert page.input_value("#scanPage") == "3" and scan_pages() == 3
        page.select_option("#scanEdges", "skip")
        assert "left out" in page.inner_text(".sign-help") and scan_pages() == 2

        # Merge and Images to PDF add up in the same way, in the order the files were added.
        for tool, names, left in (("merge", ["text.pdf", "scan.pdf", "form1.pdf"], "scan.pdf"), ("images-to-pdf", ["page.jpg", "photo.webp", "my_sign.jpg"], "photo.webp")):
            page.goto(url + "?tool=" + tool)
            page.wait_for_selector(".process", state="attached")
            for name in names + names[:1]:  # choosing a file twice does not add it twice
                page.set_input_files("#file", FX / name)
            labels = page.eval_on_selector_all("#fileList label", "all => all.map(e => e.firstChild.textContent)")
            assert labels == [f"{n}. {name}" for n, name in enumerate(names, 1)], labels
            everything = scan_pages()
            page.locator("#fileList select").nth(1).select_option("skip")
            assert (everything, scan_pages()) == ((7, 4) if tool == "merge" else (3, 2)), tool
            page.set_input_files("#file", FX / names[0])
            assert page.locator("#fileList select").nth(1).input_value() == "skip", "choice lost when adding files"
        page.locator("#fileList select").nth(0).select_option("skip")
        page.locator("#fileList select").nth(2).select_option("skip")
        page.eval_on_selector(".process", "e => e.click()")
        page.wait_for_selector("#fileline:has-text('Keep at least one')", state="attached")

        # Form Pack guesses from whole words and the class number, and leaves unclear names to the person.
        page.goto(url + "?tool=form-pack")
        page.wait_for_selector(".process", state="attached")
        page.select_option("#packForm", "jee")
        names = {
            "class 12 marksheet.jpg": "", "XII marksheet.pdf": "", "12th_certificate.pdf": "", "marksheet.pdf": "", "marksheet 10-03-2024.pdf": "",
            "class 10 marksheet.jpg": "class-10-certificate", "10th_marksheet.pdf": "class-10-certificate", "Class-X-Certificate.pdf": "class-10-certificate", "class10 and class12 marksheet.pdf": "",
            "bright_photo.jpg": "photo", "copyright.jpg": "", "designer.jpg": "", "leftover.jpg": "", "my_sign.jpg": "signature", "father signature.jpg": "",
            "left_thumb.jpg": "", "right hand fingers.jpg": "", "aadhaar.pdf": "", "photo.pdf": "", "IMG_20241012.jpg": ""}
        page.set_input_files("#file", [{"name": n, "mimeType": "application/pdf" if n.endswith("pdf") else "image/jpeg", "buffer": n.encode()} for n in names])
        guesses = dict(zip(names, page.eval_on_selector_all("#packFiles select", "all => all.map(e => e.value)")))
        assert guesses == names, {n: (guesses[n], names[n]) for n in names if guesses[n] != names[n]}

        # Form Pack: fixes files, names them, and says what is missing.
        def pack(files, form):
            data, status = run("form-pack", files, {"packForm": form})
            report = page.inner_text("#packReport")
            assert len(data) == 1, (status, report)
            archive = zipfile.ZipFile(io.BytesIO(data[0]))
            assert archive.testzip() is None
            return archive, status, report

        archive, status, report = pack("photo.webp my_sign.jpg page.jpg", "jee")
        assert {"photo.jpg", "signature.jpg", "checklist.txt"} == set(archive.namelist()), archive.namelist()
        assert "FAIL page.jpg" in report and "FAIL Class 10 certificate or marksheet: no file added" in report and "need attention" in status, report
        assert 10240 <= len(archive.read("signature.jpg")) <= 100000
        assert "(from: photo.webp)" in report and "(from: my_sign.jpg)" in archive.read("checklist.txt").decode(), report
        archive, status, report = pack("photo.webp my_sign.jpg", "upsc")
        assert status.startswith("Done."), (status, report)
        print(report)
        archive, status, report = pack("class|10|marksheet.png text.pdf", "jee")
        assert 51200 <= len(archive.read("class-10-certificate.pdf")) <= 300000, report
        assert len(pymupdf.open("pdf", archive.read("class-10-certificate.pdf"))) == 1

        # Image formats.
        assert jpg(run("heic-to-jpg", "a.heic")).format == "JPEG"
        out = pdf(run("images-to-pdf", "photo.webp photo.jpg a.heic"))
        assert len(out) == 3 and out[1].rect.height > out[1].rect.width, "camera rotation ignored"

        # Earlier tools still work.
        assert len(pdf(run("merge", "text.pdf scan.pdf"))) == 6
        assert not run("merge", "text.pdf")[0]
        assert [p.get_text().strip() for p in pdf(run("split", "text.pdf", {"range": "3, 1"}))] == ["Page 1", "Page 3"]
        assert len(pdf(run("remove", "text.pdf", {"range": "2"}))) == 2
        assert "Mark at least one" in run("redact", "text.pdf")[1]
        assert "Asha" in pdf(run("signature", "text.pdf", {"signature": "Asha"}))[0].get_text()
        assert pdf(run("signature", "text.pdf", {"signature": "आशा"}))[0].get_images()
        assert len(run("pdf-to-images", "text.pdf")[0]) == 3
        run("compare", "text.pdf text.pdf")
        assert "matches" in page.input_value("#textout")
        assert "password-protected" in run("split", "locked.pdf", {"range": "1"})[1]
        assert "needs a PDF" in run("split", "photo.webp")[1]

        # Unlock: works with the right password for each common lock, and never without it.
        for name in ("locked", "aes128", "rc4"):
            out = pdf(run("unlock", name + ".pdf", {"pdfPassword": "TEST1990"}))
            assert not out.needs_pass and [p.get_text().strip() for p in out] == ["Page 1", "Page 2", "Page 3"], name
            page.wait_for_selector("#reader:not([hidden]) #paper canvas")
            assert page.inner_text("#previewTitle") == "Unlocked copy"
            result = run("unlock", name + ".pdf", {"pdfPassword": "test1990"})
            assert not result[0] and "did not open" in result[1], (name, result[1])
            result = run("unlock", name + ".pdf")
            assert not result[0] and "Enter the password" in result[1], (name, result[1])
        assert not run("unlock", "restricted.pdf")[0]
        assert not run("unlock", "restricted.pdf", {"pdfPassword": "wrong"})[0]
        assert "not locked" in run("unlock", "text.pdf", {"pdfPassword": "x"})[1]

        # Fill a form. The sample is built here and the results are read back with a different PDF library.
        (FX / "form.pdf").write_bytes(base64.b64decode(page.evaluate("""async () => {
            const doc = await PDFLib.PDFDocument.create(), first = doc.addPage([400, 500]), second = doc.addPage([400, 500]), form = doc.getForm();
            const put = (field, x, y, width, height, on = first) => { field.addToPage(on, { x, y, width, height }); return field };
            put(form.createTextField("name"), 50, 430, 200, 20); put(form.createTextField("hindi"), 50, 400, 200, 20);
            const address = form.createTextField("address"); address.enableMultiline(); put(address, 50, 330, 200, 60);
            put(form.createTextField("untouched"), 50, 300, 200, 20).setText("keep me");
            put(form.createCheckBox("agree"), 50, 270, 15, 15); put(form.createCheckBox("clear"), 80, 270, 15, 15).check();
            const group = form.createRadioGroup("gender"); ["F", "M", "X"].forEach((v, i) => group.addOptionToPage(v, first, { x: 50 + i * 30, y: 240, width: 15, height: 15 }));
            const state = form.createDropdown("state"); state.addOptions(["Delhi", "Himachal Pradesh"]); put(state, 50, 200, 200, 20);
            put(form.createTextField("page2"), 50, 400, 200, 20, second);
            return doc.saveAsBase64()
        }""")))

        def open_form(name):
            page.goto(url + "?tool=fill")
            page.wait_for_selector(".process", state="attached")
            page.evaluate("document.querySelector('#preloader')?.remove()")  # ambient.js normally hides it
            page.set_input_files("#file", FX / name)
            page.wait_for_function("/fields|write/.test(document.querySelector('.sign-help').textContent) && document.querySelector('#toolPages canvas') && document.querySelector('#toolPages .page-layer')")

        def finish():
            with page.expect_download() as download:
                page.eval_on_selector(".process", "e => e.click()")
            return pymupdf.open("pdf", pathlib.Path(download.value.path()).read_bytes())

        def dark(doc, number, box):
            pix = doc[number].get_pixmap(dpi=144, clip=pymupdf.Rect(box), colorspace=pymupdf.csGRAY)
            return sum(v < 120 for v in pix.samples)

        open_form("form.pdf")
        field = lambda name: f"#toolPages [title='{name}']"
        page.focus(field("name"))
        page.set_viewport_size({"width": 1280, "height": 400})  # like a phone keyboard opening
        page.wait_for_timeout(500)
        assert page.evaluate("document.activeElement.title") == "name"
        page.fill(field("name"), "Asha K")
        page.fill(field("hindi"), "आशा")
        page.fill(field("address"), "Hall 4\nHamirpur a long address that has to wrap over several lines in this small box to the LASTWORD")
        page.check(field("agree"))
        page.uncheck(field("clear"))
        page.locator(field("gender")).nth(1).check()
        page.select_option(field("state"), "Himachal Pradesh")
        page.fill("#fillPage", "2")
        page.locator("#fillPage").blur()
        page.fill(field("page2"), "second")
        page.fill("#fillPage", "1")
        page.locator("#fillPage").blur()
        page.wait_for_selector(field("name"))
        assert page.input_value(field("name")) == "Asha K" and page.locator(field("gender")).nth(1).is_checked()
        out = finish()
        got = {w.field_name: w.field_value for w in out[0].widgets() if w.field_name != "gender"}
        assert got == {"name": "Asha K", "hindi": "आशा", "address": got["address"], "untouched": "keep me", "agree": got["agree"], "clear": "Off", "state": "Himachal Pradesh"}, got
        assert got["address"].split()[:3] == ["Hall", "4", "Hamirpur"] and got["agree"] not in ("Off", False, None), got
        assert next(out[1].widgets()).field_value == "second"
        text = out[0].get_text()
        assert "Asha K" in text and "LASTWORD" in text and "Himachal" in text, text
        assert dark(out, 0, (52, 82, 248, 98)) > 20, "Hindi answer is not visible"
        marks = [dark(out, 0, (52 + i * 30, 247, 63 + i * 30, 258)) for i in range(3)]
        assert marks[1] > marks[0] + 20 and marks[1] > marks[2] + 20, marks

        # Typing on a page without fields, upright and rotated.
        turned = pymupdf.open(FX / "text.pdf")
        turned[0].set_rotation(90)
        turned.save(FX / "turned.pdf")
        for name in ("text.pdf", "turned.pdf"):
            open_form(name)
            assert "no form fields" in page.inner_text(".sign-help")
            box = page.locator("#toolPages .page-layer[data-page='1']").bounding_box()
            page.locator("#toolPages .page-layer[data-page='1']").click(position={"x": box["width"] * .5, "y": 150})
            page.keyboard.type("Typed here")
            page.locator("#toolPages .page-layer[data-page='1']").click(position={"x": box["width"] * .5, "y": 220})
            page.keyboard.type("₹ आशा")
            out = finish()
            hit = out[0].search_for("Typed here")
            assert len(hit) == 1, (name, out[0].get_text())
            spot = hit[0] * out[0].rotation_matrix
            unit = out[0].rect.width / box["width"]
            assert abs(spot.x0 - out[0].rect.width / 2) < 3 and abs((spot.y0 + spot.y1) / 2 - 150 * unit) < 5 and spot.width > spot.height, (name, spot, 150 * unit)
            assert len(out[0].get_images()) == 1
        assert "click the page" in run("fill", "text.pdf", wait="#toolPages .page-layer")[1]
        page.goto(url + "?tool=fill")
        page.wait_for_selector(".process", state="attached")
        page.set_input_files("#file", FX / "locked.pdf")
        page.wait_for_selector("#fileline:has-text('password-protected')")

        # Edit text.
        page.goto(url + "?tool=edit-text")
        page.set_input_files("#file", FX / "text.pdf")
        page.wait_for_selector(".pdf-text-choice", state="attached")
        page.eval_on_selector(".pdf-text-choice", "e => e.click()")
        page.fill("#textReplacement", "Changed")
        assert page.locator(".has-replacement").first.inner_text() == "Changed"
        page.click("#undoDocument")
        assert page.input_value("#textReplacement") == "Page 1"
        page.click("#redoDocument")
        assert page.input_value("#textReplacement") == "Changed"
        with page.expect_download() as download:
            page.eval_on_selector(".process", "e => e.click()")
            page.click("#saveReview")
        edited = pymupdf.open("pdf", pathlib.Path(download.value.path()).read_bytes())
        assert len(edited) == 3
        assert edited[1].get_text().strip() == "Page 2"
        assert edited[2].get_text().strip() == "Page 3"
        assert "Page 1" not in edited[0].get_text()
        assert edited[0].get_text().strip() == "Changed", "Replacement is not selectable"
        original_pdf = pymupdf.open(FX / "text.pdf")
        assert [f[3:6] for f in edited[0].get_fonts()] == [f[3:6] for f in original_pdf[0].get_fonts()]
        assert len(edited[0].get_images()) == len(original_pdf[0].get_images()), "Text edit rasterized the page"
        edited.save(FX / "edited.pdf")
        run("ocr", "edited.pdf")
        assert "Changed" in page.input_value("#textout"), page.input_value("#textout")
        run("ocr", "scanned-text.pdf")
        assert "Page 1" in page.input_value("#textout"), page.input_value("#textout")
        with page.expect_download() as text_download:
            page.click("#saveText")
        assert "Page 1" in pathlib.Path(text_download.value.path()).read_text(encoding="utf-8")

        # Apply changes, continue with a second tool, and undo/redo document versions.
        page.goto(url + "?tool=split")
        page.set_input_files("#file", FX / "text.pdf")
        page.fill("#range", "1-2")
        page.select_option("#switch", "Add a signature")
        page.wait_for_selector("#revisionLabel:has-text('Split PDF applied')")
        with page.expect_download() as current_download:
            page.click("#downloadCurrent")
        assert len(pymupdf.open("pdf", pathlib.Path(current_download.value.path()).read_bytes())) == 2
        page.wait_for_selector("#toolPages canvas")
        page.fill("#signature", "Workspace signature")
        page.select_option("#switch", "Extract PDF text")
        page.wait_for_selector("#revisionLabel:has-text('Add a signature applied')")
        with page.expect_download() as signed_download:
            page.click("#downloadCurrent")
        signed = pymupdf.open("pdf", pathlib.Path(signed_download.value.path()).read_bytes())
        assert len(signed) == 2 and "Workspace signature" in signed[0].get_text()
        page.click("#undoDocument")
        page.wait_for_selector("#revisionLabel:has-text('Split PDF applied')")
        page.click("#undoDocument")
        with page.expect_download() as original_download:
            page.click("#downloadCurrent")
        assert len(pymupdf.open("pdf", pathlib.Path(original_download.value.path()).read_bytes())) == 3
        page.click("#redoDocument")
        page.wait_for_selector("#revisionLabel:has-text('Split PDF applied')")
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Workspace overflows on a phone"
        page.set_viewport_size({"width": 1280, "height": 720})

        # A file chosen before the tool is carried into the tool.
        page.goto(url)
        page.wait_for_selector(".tool", state="attached")
        page.set_input_files("#file", FX / "text.pdf")
        assert "choose a tool" in page.inner_text("#fileline")
        page.wait_for_selector("#paper canvas")
        assert page.input_value("#pageJump") == "1" and page.inner_text("#pageCount") == "/ 3"
        page.click("#next")
        page.wait_for_selector('#paper canvas[aria-label="Original PDF page 2"]')
        page.wait_for_function("document.querySelector('#pageJump').value === '2'")
        page.click("#zoomIn")
        assert page.get_attribute("#zoom", "aria-pressed") == "false"
        page.click("#zoom")
        assert page.get_attribute("#zoom", "aria-pressed") == "true"
        page.select_option("#switch", "Split PDF")
        page.wait_for_selector("#toolPages .pt-thumb canvas")
        assert page.inner_text("#dropTitle") == "text.pdf"
        page.fill("#search", "compress")
        assert page.locator(".tool:visible").count() == 1
        page.eval_on_selector(".tool[data-name='Compress PDF']", "e => e.click()")
        assert page.inner_text("#fileline").startswith("text.pdf")
        assert page.locator(".process").count() == 1
        page.click("#reset")
        assert page.locator("#reader").is_hidden()
        assert not page.locator("#paper canvas").count()
        page.set_input_files("#file", FX / "photo.webp")
        page.wait_for_selector("#paper img")
        page.goto(url + "?tool=ocr")
        page.wait_for_selector(".process", state="attached")
        assert page.locator("#textout").count() == 1

        # OCR, with every file served from this site.
        outside = []
        page.on("request", lambda q: outside.append(q.url) if q.url.startswith("http") and not q.url.startswith(url) else None)
        run("ocr", "text.pdf")
        assert "Page 2" in page.input_value("#textout").replace("--- Page 2 ---", ""), page.input_value("#textout")
        assert not outside, outside

        # Offline: after one visit the tools work with the network off.
        context = browser.new_context()
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url)
        page.evaluate("navigator.serviceWorker.ready")
        cached = page.evaluate("""async () => {
            const keys = (await caches.keys()).filter(k => k.startsWith('shoshin-'))
            const entries = await (await caches.open(keys[0])).keys()
            return entries.map(e=>new URL(e.url).pathname)
        }""")
        assert {"/processing.js", "/review.js", "/archive-worker.js"}.issubset(cached)
        assert not any(path.endswith((".pdf", ".docx", ".heic")) for path in cached)
        page.wait_for_function("caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shoshin-')).map(k => caches.open(k).then(c => c.match('/vendor/heic-to-1.6.7/heic-to.js'))))).then(hits => hits.some(Boolean))")
        context.set_offline(True)
        offline = True
        server.shutdown()
        server.server_close()
        assert len(pdf(run("merge", "text.pdf scan.pdf"))) == 6
        assert len(run("pdf-to-images", "text.pdf")[0]) == 3
        assert jpg(run("heic-to-jpg", "a.heic")).format == "JPEG"
        assert run("form-pack", "photo.webp my_sign.jpg", {"packForm": "upsc"})[1].startswith("Done.")

        assert not errors, errors
        browser.close()
    print("All checks passed.")


if __name__ == "__main__":
    main()
>>>>>>> 744ec3b55c18a70a75d25b2c92f0ce0e2be8be2d

