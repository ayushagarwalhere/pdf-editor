"""On-page editor: multi-page render, in-place edit, delete, new text box, white-out, move, find & replace all, undo/redo."""
import functools, http.server, os, pathlib, tempfile, threading
import pymupdf
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
folder = pathlib.Path(tempfile.mkdtemp())
doc = pymupdf.open()
for i in range(3):
    page = doc.new_page()
    page.insert_text((72, 90), f'Quarterly report page {i + 1}', fontsize=22, fontname='hebo')
    page.insert_text((72, 130), 'The total amount due is 4,200 rupees.', fontsize=12)
    page.insert_text((72, 150), 'Please pay the amount before the due date.', fontsize=12)
    page.insert_text((72, 300), 'Contact: accounts@example.com', fontsize=11, color=(.2, .3, .7))
doc.save(folder / 'source.pdf')


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass


server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=server.serve_forever, daemon=True).start()


def export(page):
    with page.expect_download() as download:
        page.click('.process')
        page.click('#saveReview')
    return pymupdf.open(download.value.path())


def settle(page):
    page.wait_for_function("!document.querySelector('#editSurface').classList.contains('is-pending')", timeout=60000)


def spans(pdf_page):
    return [s for b in pdf_page.get_text('dict')['blocks'] if 'lines' in b for l in b['lines'] for s in l['spans']]


try:
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        context = browser.new_context(service_workers='block', viewport={'width': 1440, 'height': 900}, device_scale_factor=2)
        page = context.new_page(); errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{server.server_port}/?tool=edit-text')
        page.set_input_files('#file', folder / 'source.pdf')
        page.wait_for_selector('.ew-layer .pdf-text-choice')

        # Every page is in one scroll and drawn sharp for the device pixel ratio.
        assert page.locator('.ew-page').count() == 3
        assert page.inner_text('.ew-count') == '/ 3'
        page.wait_for_function("(() => { const c = document.querySelector('.ew-page .ew-canvas'); return c && c.width >= c.clientWidth * 1.9 })()")
        page.click('[data-act=next]'); page.click('[data-act=next]')
        page.wait_for_function("(() => { const c = document.querySelectorAll('.ew-page')[2].querySelector('.ew-canvas'); return c.width > 0 })()")
        assert page.input_value('.ew-pagebox input') == '3'
        before = page.evaluate("document.querySelector('.ew-page').clientWidth")
        page.click('[data-act=zoomin]')
        assert page.evaluate("document.querySelector('.ew-page').clientWidth") > before
        page.fill('.ew-zoomval', '250'); page.press('.ew-zoomval', 'Enter')
        assert abs(page.evaluate("document.querySelector('.ew-page').clientWidth") - 595 * 250 / 75) < 2
        page.click('[data-act=fit]')
        assert page.locator('.ew-page[role=region][aria-label="Page 1"]').count() == 1
        page.fill('.ew-pagebox input', '1'); page.press('.ew-pagebox input', 'Enter')

        # In-place edit of existing text keeps the original font and stays selectable.
        page.locator('.pdf-text-choice[data-page="1"]', has_text='The total amount').click()
        assert page.locator('.ew-inline').is_visible()
        page.keyboard.press('Control+a'); page.keyboard.type('The total amount due is 5,900 rupees.'); page.keyboard.press('Enter')
        page.wait_for_selector('.sign-help:has-text("Live PDF preview")', timeout=60000); settle(page)

        # Delete a block from the properties bar.
        page.locator('.pdf-text-choice[data-page="1"]', has_text='Please pay').click()
        page.click('.ew-props .ew-danger'); settle(page)

        # Move existing text 20 pt down with the keyboard (original font kept).
        page.locator('.pdf-text-choice[data-page="3"]', has_text='Please pay').focus()
        page.keyboard.press('Alt+Shift+ArrowDown'); settle(page); page.wait_for_timeout(300)
        # Focus survives the preview redraw, so the second move is not lost.
        assert page.evaluate("document.activeElement.matches('.pdf-text-choice[data-page=\"3\"]')"), page.evaluate('document.activeElement.outerHTML.slice(0, 120)')
        page.keyboard.press('Alt+Shift+ArrowDown'); settle(page)

        # Add a new text box on page 2 by clicking the page.
        page.click('[data-mode=text]')
        slot = page.locator('.ew-page').nth(1); slot.scroll_into_view_if_needed(); box = slot.bounding_box()
        page.mouse.click(box['x'] + box['width'] * .25, box['y'] + box['height'] * .5)
        page.keyboard.type('Added note');         page.keyboard.press('Escape'); settle(page)
        assert page.locator('.ew-box').count() == 1

        # White-out drawn over page 3's contact line.
        page.click('[data-mode=whiteout]')
        slot = page.locator('.ew-page').nth(2); slot.scroll_into_view_if_needed(); box = slot.bounding_box(); k = box['width'] / 595
        page.mouse.move(box['x'] + 60 * k, box['y'] + 284 * k); page.mouse.down(); page.mouse.move(box['x'] + 300 * k, box['y'] + 306 * k, steps=4); page.mouse.up()
        settle(page)
        assert page.locator('.ew-whiteout').count() == 1

        # Find & replace all across pages.
        page.keyboard.press('Control+f'); page.fill('.ew-q', 'Quarterly')
        assert page.inner_text('.ew-hits') == '1 of 3', page.inner_text('.ew-hits')
        page.click('[data-find=next]'); assert page.inner_text('.ew-hits') == '2 of 3'
        page.fill('.ew-r', 'Annual'); page.click('[data-find=all]')
        page.wait_for_selector('.sign-help:has-text("Replaced 3 matches")', timeout=60000); settle(page)
        assert page.inner_text('.ew-hits') == 'No matches'

        out = export(page)
        original = pymupdf.open(folder / 'source.pdf')
        assert len(out) == 3
        text1 = out[0].get_text()
        assert 'The total amount due is 5,900 rupees.' in text1 and '4,200' not in text1 and 'Please pay' not in text1, text1
        assert all(f'Annual report page {i + 1}' in out[i].get_text() for i in range(3))
        assert [f[3] for f in out[0].get_fonts()] == [f[3] for f in original[0].get_fonts()], out[0].get_fonts()
        edited = [s for s in spans(out[0]) if '5,900' in s['text']][0]
        assert edited['font'] == 'Helvetica' and abs(edited['size'] - 12) < .01
        moved = [s for s in spans(out[2]) if 'Please pay' in s['text']][0]
        assert abs(moved['origin'][1] - (150 + 20)) < .6 and abs(moved['origin'][0] - 72) < .6, moved['origin']
        hit = out[1].search_for('Added note')
        W, H = out[1].rect.width, out[1].rect.height  # PyMuPDF's default page is A4
        assert len(hit) == 1 and abs(hit[0].x0 - W * .25) < 3 and abs(hit[0].y0 - H * .5) < 6, hit
        assert 'Contact' in out[2].get_text()  # white-out covers visually only
        pix = out[2].get_pixmap(clip=pymupdf.Rect(72, 290, 200, 300))
        assert min(pix.samples) > 250, 'white-out did not cover the contact line'
        assert all(not pg.get_images() for pg in out)

        # Undo/redo walk the editor history, including the replace-all step.
        page.click('#undoDocument'); settle(page)
        assert 'Quarterly report page 1' in export(page)[0].get_text()
        page.click('#redoDocument'); settle(page)
        assert 'Annual report page 1' in export(page)[0].get_text()

        # Delete key removes a selected text box; undo restores it.
        page.keyboard.press('Escape')
        page.locator('.ew-box').focus(); page.keyboard.press('Delete'); settle(page)
        assert page.locator('.ew-box').count() == 0
        page.click('#undoDocument'); settle(page)
        assert page.locator('.ew-box').count() == 1

        # Missing glyphs fail explicitly, keep the draft and offer a standard-font text box.
        page.locator('.pdf-text-choice[data-page="2"]', has_text='The total amount').click()
        page.keyboard.press('Control+a'); page.keyboard.type('Total आ'); page.keyboard.press('Enter')
        page.wait_for_selector('.ew-fix:not([hidden]) .ew-primary', timeout=60000)
        assert 'kept' in page.inner_text('.sign-help'), page.inner_text('.sign-help')
        page.click('.ew-fix .ew-primary')
        page.wait_for_selector('.sign-help:has-text("not available in the standard")', timeout=60000)
        page.click('#undoDocument'); page.click('#undoDocument'); settle(page)
        assert 'The total amount due is 4,200' in export(page)[1].get_text()

        # A Chrome "Save as PDF" file (embedded Arial subset): edit one number in a line.
        # Paragraph flow refuses this layout, so the edit must fall back to a bounded replacement in the same font.
        maker = context.new_page()
        maker.set_content('<p style="font:16px Arial;margin:60px">Invoice total: 12,500 rupees</p><p style="font:16px Arial;margin:0 60px">Paid by bank transfer.</p>')
        (folder / 'chrome.pdf').write_bytes(maker.pdf(format='A4')); maker.close()
        page.goto(f'http://127.0.0.1:{server.server_port}/?tool=edit-text')
        page.set_input_files('#file', folder / 'chrome.pdf'); page.wait_for_selector('.ew-layer .pdf-text-choice')
        target = page.locator('.pdf-text-choice', has_text='12,500').first
        original_text = target.inner_text(); target.click()
        page.keyboard.press('Control+a'); page.keyboard.type(original_text.replace('12,500', '15,200')); page.keyboard.press('Enter')
        page.wait_for_selector('.sign-help:has-text("Live PDF preview")', timeout=60000); settle(page)
        assert 'kept its original line layout' in page.inner_text('.sign-help'), page.inner_text('.sign-help')
        chrome_out = export(page); chrome_in = pymupdf.open(folder / 'chrome.pdf')
        assert 'Invoice total: 15,200 rupees' in chrome_out[0].get_text() and '12,500' not in chrome_out[0].get_text(), chrome_out[0].get_text()
        assert [f[3] for f in chrome_out[0].get_fonts()] == [f[3] for f in chrome_in[0].get_fonts()]
        # An unchecked flow choice is respected when another block is clicked.
        page.uncheck('#flowParagraph'); page.locator('.pdf-text-choice', has_text='Paid by').first.click(); page.keyboard.press('Escape')
        assert not page.is_checked('#flowParagraph')

        # Replace all on a Chrome PDF whose Arial subset has no capital S: every block is refused in the original
        # font, the summary must stay visible, and one click finishes the job as standard-font text boxes.
        maker = context.new_page()
        maker.set_content('<p style="font:16px Arial;margin:60px">Northwind Traders, order 4471</p><p style="font:16px Arial;margin:0 60px">Shipped from the Northwind depot.</p>')
        (folder / 'north.pdf').write_bytes(maker.pdf(format='A4')); maker.close()
        page.goto(f'http://127.0.0.1:{server.server_port}/?tool=edit-text')
        page.set_input_files('#file', folder / 'north.pdf'); page.wait_for_selector('.ew-layer .pdf-text-choice')
        page.keyboard.press('Control+f'); page.fill('.ew-q', 'Northwind'); page.fill('.ew-r', 'Southwind')
        assert page.inner_text('.ew-hits') == '1 of 2'
        page.click('[data-find=all]')
        page.wait_for_selector('[data-find=boxes]:not([hidden])', timeout=60000)
        status = page.inner_text('.sign-help')
        assert 'replaced 0 of 2' in status and 'skipped 2 because the original font lacks' in status, status
        page.wait_for_timeout(800); assert 'skipped 2' in page.inner_text('.sign-help')  # not overwritten by the preview
        page.click('[data-find=boxes]')
        page.wait_for_selector('.sign-help:has-text("converted 2 to text boxes")', timeout=60000); settle(page)
        assert 'converted 2' in page.inner_text('.sign-help'), page.inner_text('.sign-help')
        assert page.inner_text('.ew-hits') == 'No matches' and page.is_hidden('[data-find=boxes]')
        north = export(page)[0]
        assert len(north.search_for('Southwind')) == 2, north.get_text()
        assert 'Traders, order 4471' in north.get_text() and 'depot' in north.get_text()
        assert min(north.get_pixmap(clip=north.search_for('Southwind')[0]).samples) < 120  # new text is actually drawn
        page.keyboard.press('Escape')

        # Word-style TrueType WinAnsi font without a Unicode map: the engine cannot touch it, so
        # "Use a text box" and Delete cover the exact block with white-out instead of failing.
        word = pymupdf.open(); wp = word.new_page()
        wp.insert_text((72, 100), 'Word style paragraph that is quite long', fontsize=14)
        wp.insert_text((72, 160), 'Delete this sentence please', fontsize=14)
        xref = wp.get_fonts()[0][0]
        for key, value in (('Subtype', '/TrueType'), ('BaseFont', '/ArialMT'), ('Encoding', '/WinAnsiEncoding')): word.xref_set_key(xref, key, value)
        word.save(folder / 'word.pdf')
        page.goto(f'http://127.0.0.1:{server.server_port}/?tool=edit-text')
        page.set_input_files('#file', folder / 'word.pdf'); page.wait_for_selector('.ew-layer .pdf-text-choice')
        page.locator('.pdf-text-choice', has_text='Word style').click()
        page.keyboard.press('Control+a'); page.keyboard.type('Short')
        page.click('.ew-props button:has-text("Use a text box")')
        page.wait_for_selector('.sign-help:has-text("covered with white-out")', timeout=60000); settle(page)
        page.locator('.pdf-text-choice', has_text='Delete this').focus(); page.keyboard.press('Delete')
        page.wait_for_selector('.sign-help:has-text("covered with white-out")', timeout=60000); settle(page)
        word_out = export(page)[0]
        assert word_out.search_for('Short'), word_out.get_text()
        white = lambda rect: min(word_out.get_pixmap(clip=pymupdf.Rect(*rect)).samples)
        assert white((130, 88, 330, 103)) > 245, 'old text still visible after Use a text box'
        assert white((72, 148, 260, 163)) > 245, 'deleted text still visible'

        page.set_viewport_size({'width': 390, 'height': 844})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not errors, errors
        browser.close()
    print('Editor: multi-page render, in-place edit, delete, move, text box, white-out, find & replace all, undo/redo, Chrome-PDF bounded fallback, unmapped-font cover and mobile layout passed.')
finally:
    server.shutdown(); server.server_close()
