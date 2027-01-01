"""Convert tools (PDF to and from Word, Excel and PowerPoint), run in a real browser.
Fixtures are made here with python-docx, openpyxl, python-pptx and PyMuPDF; every output is opened with an independent reader."""
import datetime, functools, http.server, io, os, pathlib, subprocess, sys, tempfile, threading

try:
    import docx, openpyxl, pptx
except ImportError:
    subprocess.check_call([sys.executable, "-m", "pip", "install", "python-docx", "openpyxl", "python-pptx"])
    import docx, openpyxl, pptx
import pymupdf
from docx.enum.text import WD_BREAK
from docx.shared import Inches, Pt, RGBColor
from openpyxl.styles import Font
from PIL import Image
from playwright.sync_api import sync_playwright
from pptx.dml.color import RGBColor as PptColor
from pptx.util import Inches as PInches, Pt as PPt

ROOT = pathlib.Path(__file__).resolve().parent.parent
FX = pathlib.Path(tempfile.mkdtemp())
PORT = int(os.environ.get("PORT", "8177"))
W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 64  # the default of 5 drops some of the browser's parallel requests on Windows
    daemon_threads = True


def png(color, size=(120, 80)):
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "PNG")
    out.seek(0)
    return out


def make_files():
    # Word: heading, bold/italic/underlined colour runs, lists, a bordered table, a picture and a page break.
    d = docx.Document()
    d.add_heading("Quarterly Report", level=1)
    p = d.add_paragraph("Sales this quarter: ")
    p.add_run("Revenue grew strongly").bold = True
    p.add_run(" and costs fell. ")
    r = p.add_run("Margins")
    r.italic = True
    r.underline = True
    r.font.color.rgb = RGBColor(0xC0, 0x20, 0x20)
    d.add_paragraph("First point", style="List Bullet")
    d.add_paragraph("Second point", style="List Bullet")
    d.add_paragraph("Step one", style="List Number")
    t = d.add_table(rows=3, cols=3)
    t.style = "Table Grid"
    for row, values in zip(t.rows, [("Item", "Qty", "Price"), ("Pens", "12", "1,250.50"), ("Paper", "7", "99.00")]):
        for cell, v in zip(row.cells, values):
            cell.text = v
    d.add_picture(png((200, 30, 30)), width=Inches(1.5))
    d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    d.add_paragraph("Second page text")
    d.save(FX / "report.docx")
    h = docx.Document()
    h.add_paragraph("Greeting: नमस्ते दुनिया and more Latin text.")
    h.save(FX / "hindi.docx")

    # A text PDF with a heading, a wrapped paragraph, a bold line, a picture and a second page.
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((72, 90), "Annual Summary", fontsize=24, fontname="hebo")
    body = ["The committee met four times this year and reviewed every", "project that asked for funding from the trust."]
    for i, line in enumerate(body):
        page.insert_text((72, 130 + i * 14), line, fontsize=11, fontname="helv")
    page.insert_text((72, 180), "Key finding", fontsize=11, fontname="hebo")
    page.insert_text((72, 196), "Costs stayed within budget.", fontsize=11, fontname="helv")
    page.insert_image(pymupdf.Rect(72, 220, 272, 340), stream=png((30, 90, 200), (200, 120)).getvalue())
    doc.new_page(width=595, height=842).insert_text((72, 90), "Second page body", fontsize=11, fontname="helv")
    doc.save(FX / "summary.pdf")

    # A PDF table with right-aligned numbers, on two pages.
    tab = pymupdf.open()
    for n, rows in enumerate([[("Item", "Qty", "Price"), ("Pens", "12", "1,250.50"), ("Paper", "7", "99.00"), ("Ink", "(3)", "15%")], [("Town", "Count", ""), ("Pune", "40", "")]]):
        page = tab.new_page(width=595, height=842)
        page.insert_text((72, 80), "Stock list" if not n else "Second table", fontsize=14, fontname="hebo")
        for i, row in enumerate(rows):
            y = 120 + i * 20
            page.insert_text((72, y), row[0], fontsize=11, fontname="hebo" if i == 0 else "helv")
            for text, right in zip(row[1:], (300, 450)):
                if text:
                    page.insert_text((right - pymupdf.get_text_length(text, fontsize=11), y), text, fontsize=11, fontname="hebo" if i == 0 else "helv")
    tab.save(FX / "table.pdf")

    # Scanned page: a picture of text only.
    words = pymupdf.open()
    words.new_page(width=595, height=842).insert_text((60, 200), "Shoshin scanned letter", fontsize=40)
    scan = pymupdf.open()
    page = scan.new_page(width=595, height=842)
    page.insert_image(page.rect, stream=words[0].get_pixmap(dpi=150).tobytes("png"))
    scan.save(FX / "scan.pdf")

    # Excel: merged bold title, number, percent and date formats, a wide sheet and a long one.
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Budget"
    ws["A1"] = "Budget 2026"
    ws["A1"].font = Font(bold=True, size=14)
    ws.merge_cells("A1:C1")
    ws.append(["Item", "Qty", "Price", "Share", "Due"])
    ws.append(["Pens", 12, 1234.5, 0.125, datetime.date(2026, 3, 15)])
    ws["C3"].number_format = "#,##0.00"
    ws["D3"].number_format = "0.0%"
    ws["E3"].number_format = "dd-mm-yyyy"
    ws.column_dimensions["A"].width = 20
    wide = wb.create_sheet("Wide")
    wide.append([f"Column {i}" for i in range(1, 21)])
    for i in range(1, 21):
        wide.column_dimensions[openpyxl.utils.get_column_letter(i)].width = 14
    long = wb.create_sheet("Long")
    for i in range(1, 121):
        long.append([f"Row {i}", i * 10])
    wb.save(FX / "book.xlsx")

    # PowerPoint: title and bullets from the layout, a bold text box, a picture on a coloured background, and a table.
    pr = pptx.Presentation()
    s = pr.slides.add_slide(pr.slide_layouts[1])
    s.shapes.title.text = "Launch Plan"
    body = s.placeholders[1].text_frame
    body.text = "Design review"
    body.add_paragraph().text = "Beta testing"
    s = pr.slides.add_slide(pr.slide_layouts[6])
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = PptColor(0x20, 0x60, 0xA0)
    tb = s.shapes.add_textbox(PInches(1), PInches(1), PInches(6), PInches(1)).text_frame
    run = tb.paragraphs[0].add_run()
    run.text = "Bold claim"
    run.font.bold = True
    run.font.size = PPt(28)
    s.shapes.add_picture(png((250, 200, 20)), PInches(1), PInches(3), PInches(2), PInches(1.3))
    s = pr.slides.add_slide(pr.slide_layouts[6])
    table = s.shapes.add_table(2, 2, PInches(1), PInches(1), PInches(6), PInches(1.5)).table
    for (r, c), v in zip([(0, 0), (0, 1), (1, 0), (1, 1)], ["Region", "Sales", "North", "420"]):
        table.cell(r, c).text = v
    pr.save(FX / "deck.pptx")


def find(page, text):
    hits = page.search_for(text)
    assert hits, (text, page.get_text())
    return hits[0]


def main():
    make_files()
    server = Server(("127.0.0.1", PORT), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{PORT}/"
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))

        def fresh(tool, *names, viewport=None):
            context = browser.new_context(service_workers="block", viewport=viewport or {"width": 1440, "height": 900})
            page = context.new_page()
            page.set_default_timeout(90000)  # the shared test laptop is slow under load
            page.route("**/ambient.js*", lambda r: r.abort())
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(url + ("?tool=" + tool if tool else ""))
            page.wait_for_selector(".process" if tool else ".tool", state="attached")
            for name in names:
                page.set_input_files("#file", FX / name)
            return page

        def save(page):
            with page.expect_download() as d:
                page.eval_on_selector(".process", "e => e.click()")
            page.wait_for_function("!document.querySelector('.process').disabled")
            return pathlib.Path(d.value.path()).read_bytes(), d.value.suggested_filename, page.text_content("#fileline")

        def preview(page, pages):
            page.wait_for_function("document.querySelector('.sign-help').textContent.startsWith('Preview of the PDF')")
            assert page.locator("#toolPages .pdf-page").count() >= pages, page.inner_html("#toolPages")[:400]

        # Word to PDF: the preview, then text, bold, heading size, list bullets, table cells, picture and pages.
        print("Word to PDF", flush=True)
        page = fresh("word-to-pdf", "report.docx")
        assert "Converts well" in page.inner_text("#controls") and "Does not convert" in page.inner_text("#controls")
        preview(page, 2)
        data, name, note = save(page)
        assert name == "report.pdf", name
        pdf = pymupdf.open("pdf", data)
        assert pdf.page_count == 2, pdf.page_count
        p1 = pdf[0]
        text = p1.get_text()
        for s in ["Quarterly Report", "Revenue grew strongly", "Margins", "First point", "Second point", "1.", "Step one", "Item", "1,250.50"]:
            assert s in text, (s, text)
        assert "•" in text, text
        assert "Second page text" in pdf[1].get_text()
        spans = [s for b in p1.get_text("dict")["blocks"] for l in b.get("lines", []) for s in l["spans"]]
        bold = [s for s in spans if "Revenue grew strongly" in s["text"]]
        assert bold and "Bold" in bold[0]["font"], bold
        head = [s for s in spans if "Quarterly Report" in s["text"]][0]
        body = [s for s in spans if "Sales this quarter" in s["text"]][0]
        assert head["size"] > body["size"] * 1.2, (head["size"], body["size"])
        italic = [s for s in spans if "Margins" in s["text"]][0]
        assert ("Oblique" in italic["font"] or "Italic" in italic["font"]) and italic["color"] == 0xC02020, italic
        qty, twelve, price, pens = find(p1, "Qty"), find(p1, "12"), find(p1, "1,250.50"), find(p1, "Pens")
        assert abs(twelve.y0 - pens.y0) < 2 and twelve.x0 >= qty.x0 - 1 and price.x0 > twelve.x1, (qty, twelve, price, pens)
        assert p1.get_images(), "picture missing"
        assert p1.get_drawings(), "table borders missing"
        assert (round(p1.rect.width), round(p1.rect.height)) == (612, 792), p1.rect

        # Other scripts: drawn as pictures with a clear note, never "?"; unticked, the tool stops with a message.
        print("Word to PDF: Hindi", flush=True)
        page = fresh("word-to-pdf", "hindi.docx")
        preview(page, 1)
        data, name, note = save(page)
        pdf = pymupdf.open("pdf", data)
        assert "?" not in pdf[0].get_text() and "Greeting:" in pdf[0].get_text(), pdf[0].get_text()
        assert pdf[0].get_images(), "the Hindi words should be pictures"
        assert "drawn as pictures" in note and "नमस्ते" in note, note
        page.uncheck("#cvPictures")
        page.wait_for_function("document.querySelector('.sign-help').textContent.startsWith('No preview')")
        page.eval_on_selector(".process", "e => e.click()")
        page.wait_for_function("document.querySelector('#fileline').classList.contains('status-error')")
        assert "cannot show" in page.text_content("#fileline") and "question marks" in page.text_content("#fileline"), page.text_content("#fileline")

        # A Word file dropped before picking a tool opens Word to PDF.
        page = fresh("", "report.docx")
        page.wait_for_function("document.getElementById('selectedTool').textContent === 'Word to PDF'")
        preview(page, 2)

        # PDF to Word: heading style, bold run, joined paragraph, picture and one page break.
        print("PDF to Word", flush=True)
        page = fresh("pdf-to-word", "summary.pdf")
        data, name, note = save(page)
        assert name == "summary.docx", name
        d = docx.Document(io.BytesIO(data))
        paras = d.paragraphs
        heads = [x for x in paras if x.style.name.startswith("Heading")]
        assert heads and heads[0].text == "Annual Summary" and heads[0].style.name == "Heading 1", [(x.style.name, x.text) for x in paras]
        joined = [x.text for x in paras if "committee met" in x.text]
        assert joined and "every project that asked" in joined[0], [x.text for x in paras]
        key = [r for x in paras for r in x.runs if r.text.strip() == "Key finding"]
        assert key and key[0].bold, [(r.text, r.bold) for x in paras for r in x.runs]
        assert len(d.inline_shapes) == 1, len(d.inline_shapes)
        breaks = d.element.body.findall(f".//{W_NS}pageBreakBefore")
        assert len(breaks) == 1, len(breaks)
        assert paras[-1].text == "Second page body", paras[-1].text
        assert "2 pages" in note and "1 picture" in note, note

        # Scanned pages: without OCR the note offers it; with OCR the words come back as text.
        print("PDF to Word: scan and OCR", flush=True)
        page = fresh("pdf-to-word", "scan.pdf")
        data, name, note = save(page)
        assert "OCR" in note and "no selectable text" in note, note
        assert len(docx.Document(io.BytesIO(data)).inline_shapes) == 1
        page.check("#cvOcr")
        assert page.is_visible("#cvOcrLang")
        data, name, note = save(page)
        text = " ".join(x.text for x in docx.Document(io.BytesIO(data)).paragraphs)
        assert "scanned" in text.lower() and "Shoshin" in text, text
        assert "read with OCR" in note, note

        # PDF to Excel: one sheet per page, each value in its own cell, numbers stored as numbers.
        print("PDF to Excel", flush=True)
        page = fresh("pdf-to-excel", "table.pdf")
        data, name, note = save(page)
        assert name == "table.xlsx", name
        wb = openpyxl.load_workbook(io.BytesIO(data))
        assert wb.sheetnames == ["Page 1", "Page 2"], wb.sheetnames
        ws = wb["Page 1"]
        rows = [[c.value for c in r] for r in ws.iter_rows()]
        assert rows[0][0] == "Stock list", rows
        assert rows[1][:3] == ["Item", "Qty", "Price"], rows
        assert rows[2][:3] == ["Pens", 12, 1250.5] and isinstance(rows[2][1], (int, float)), rows
        assert rows[3][:3] == ["Paper", 7, 99] and rows[4][:3] == ["Ink", -3, 0.15], rows
        assert ws["B2"].font.b and ws["C3"].number_format == "#,##0.00" and ws["C5"].number_format == "0%", (ws["B2"].font.b, ws["C3"].number_format, ws["C5"].number_format)
        assert [[c.value for c in r][:2] for r in wb["Page 2"].iter_rows()][2] == ["Pune", 40]

        # Excel to PDF: formats, merged bold title, cells in their columns, landscape for the wide sheet, page breaks for the long one.
        print("Excel to PDF", flush=True)
        page = fresh("excel-to-pdf", "book.xlsx")
        preview(page, 3)
        data, name, note = save(page)
        pdf = pymupdf.open("pdf", data)
        p1 = pdf[0]
        text = p1.get_text()
        for s in ["Budget 2026", "1,234.50", "12.5%", "15-03-2026", "Pens"]:
            assert s in text, (s, text)
        spans = [s for b in p1.get_text("dict")["blocks"] for l in b.get("lines", []) for s in l["spans"]]
        assert "Bold" in [s for s in spans if "Budget 2026" in s["text"]][0]["font"]
        pens, twelve, price, qty, share = find(p1, "Pens"), find(p1, "12"), find(p1, "1,234.50"), find(p1, "Qty"), find(p1, "Share")
        assert abs(twelve.y1 - pens.y1) < 2 and abs(price.y1 - pens.y1) < 2 and pens.x1 < twelve.x0 < price.x0 < share.x0, (pens, twelve, price, share)
        assert twelve.x1 <= find(p1, "Price").x0 + 2 and twelve.x1 > qty.x0, (twelve, qty)
        wide = [pg for pg in pdf if "Column 20" in pg.get_text()]
        assert len(wide) == 1 and wide[0].rect.width > wide[0].rect.height and "Column 1" in wide[0].get_text(), [pg.rect for pg in wide]
        long_pages = [pg for pg in pdf if "Row " in pg.get_text()]
        assert len(long_pages) >= 2 and "Row 120" in long_pages[-1].get_text() and "Row 1\n" in long_pages[0].get_text() + "\n", len(long_pages)
        assert pdf.page_count == 2 + len(long_pages), pdf.page_count

        # PDF to PowerPoint: one slide per page at the page size, a picture on each, text boxes when asked.
        print("PDF to PowerPoint", flush=True)
        page = fresh("pdf-to-powerpoint", "summary.pdf")
        data, name, note = save(page)
        assert name == "summary.pptx", name
        deck = pptx.Presentation(io.BytesIO(data))
        assert len(deck.slides) == 2 and (deck.slide_width, deck.slide_height) == (595 * 12700, 842 * 12700), (len(deck.slides), deck.slide_width)
        assert all(any(s.shape_type == 13 for s in slide.shapes) for slide in deck.slides)
        assert not any(s.has_text_frame for slide in deck.slides for s in slide.shapes)
        page.check("#cvText")
        data, name, note = save(page)
        deck = pptx.Presentation(io.BytesIO(data))
        boxes = [s for s in deck.slides[0].shapes if s.has_text_frame]
        texts = [s.text_frame.text for s in boxes]
        assert "Annual Summary" in texts and "Key finding" in texts, texts
        title = boxes[texts.index("Annual Summary")]
        assert title.text_frame.paragraphs[0].runs[0].font.bold and round(title.text_frame.paragraphs[0].runs[0].font.size.pt) == 24
        assert abs(title.left / 12700 - 72) < 2, title.left / 12700

        # PowerPoint to PDF: slide size, layout placeholders with bullets, bold text box, picture, background and table.
        print("PowerPoint to PDF", flush=True)
        page = fresh("powerpoint-to-pdf", "deck.pptx")
        preview(page, 3)
        data, name, note = save(page)
        assert name == "deck.pdf", name
        pdf = pymupdf.open("pdf", data)
        assert pdf.page_count == 3 and (round(pdf[0].rect.width), round(pdf[0].rect.height)) == (720, 540), (pdf.page_count, pdf[0].rect)
        t0 = pdf[0].get_text()
        assert "Launch Plan" in t0 and "Design review" in t0 and "Beta testing" in t0 and "•" in t0, t0
        assert find(pdf[0], "Launch Plan").y0 < find(pdf[0], "Design review").y0
        spans = [s for b in pdf[1].get_text("dict")["blocks"] for l in b.get("lines", []) for s in l["spans"]]
        claim = [s for s in spans if "Bold claim" in s["text"]][0]
        assert "Bold" in claim["font"] and round(claim["size"]) == 28, claim
        assert pdf[1].get_images(), "picture missing"
        pix = pdf[1].get_pixmap(dpi=36)
        assert all(abs(a - b) <= 2 for a, b in zip(pix.pixel(2, 2), (0x20, 0x60, 0xA0))), pix.pixel(2, 2)
        north, sales = find(pdf[2], "North"), find(pdf[2], "420")
        assert abs(north.y0 - sales.y0) < 2 and sales.x0 > north.x1 and find(pdf[2], "Sales").x0 <= sales.x0 + 1, (north, sales)

        # Phone width: the panel and note fit without sideways scrolling.
        print("Mobile", flush=True)
        page = fresh("word-to-pdf", "report.docx", viewport={"width": 390, "height": 844})
        preview(page, 2)
        assert page.evaluate("document.documentElement.scrollWidth") <= 391
        browser.close()
    server.shutdown()
    assert not errors, errors
    print("convert tests passed")


if __name__ == "__main__":
    main()
