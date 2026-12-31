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
        page.click('[data-act=fit]')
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
        page.keyboard.press('Alt+Shift+ArrowDown'); page.keyboard.press('Alt+Shift+ArrowDown'); settle(page)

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
        page.click('[data-act=undo]'); settle(page)
        assert 'Quarterly report page 1' in export(page)[0].get_text()
        page.click('[data-act=redo]'); settle(page)
        assert 'Annual report page 1' in export(page)[0].get_text()

        # Delete key removes a selected text box; undo restores it.
        page.keyboard.press('Escape')
        page.locator('.ew-box').focus(); page.keyboard.press('Delete'); settle(page)
        assert page.locator('.ew-box').count() == 0
        page.click('[data-act=undo]'); settle(page)
        assert page.locator('.ew-box').count() == 1

        # Missing glyphs fail explicitly, keep the draft and offer a standard-font text box.
        page.locator('.pdf-text-choice[data-page="2"]', has_text='The total amount').click()
        page.keyboard.press('Control+a'); page.keyboard.type('Total आ'); page.keyboard.press('Enter')
        page.wait_for_selector('.ew-fix:not([hidden]) .ew-primary', timeout=60000)
        assert 'kept' in page.inner_text('.sign-help'), page.inner_text('.sign-help')
        page.click('.ew-fix .ew-primary')
        page.wait_for_selector('.sign-help:has-text("not available in the standard")', timeout=60000)
        page.click('[data-act=undo]'); page.click('[data-act=undo]'); settle(page)
        assert 'The total amount due is 4,200' in export(page)[1].get_text()

        page.set_viewport_size({'width': 390, 'height': 844})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert not errors, errors
        browser.close()
    print('Editor: multi-page render, in-place edit, delete, move, text box, white-out, find & replace all, undo/redo and mobile layout passed.')
finally:
    server.shutdown(); server.server_close()
