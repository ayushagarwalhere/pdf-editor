"""Browser coverage for native text edits and automatic tool-switch retention."""
import functools, http.server, os, pathlib, tempfile, threading
import pymupdf
from playwright.sync_api import sync_playwright

ROOT=pathlib.Path(__file__).resolve().parent.parent
folder=pathlib.Path(tempfile.mkdtemp())
doc=pymupdf.open();page=doc.new_page();page.insert_text((70,100),'Original text',fontsize=22);doc.save(folder/'source.pdf')
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT)))
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'))
        context=browser.new_context(service_workers='block');page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{server.server_port}/?tool=edit-text')
        page.set_input_files('#file',folder/'source.pdf');page.locator('.pdf-text-choice').first.click()
        page.fill('#textReplacement','Changed text')
        page.select_option('#switch','Fill PDF form')
        page.wait_for_selector('#fillPage');page.wait_for_selector('#revisionLabel:has-text("Edit PDF text applied")')
        with page.expect_download() as download: page.click('#downloadCurrent')
        out=pymupdf.open(download.value.path());assert out[0].get_text().strip()=='Changed text';assert not out[0].get_images()
        page.click('#undoDocument')
        with page.expect_download() as download:page.click('#downloadCurrent')
        assert pymupdf.open(download.value.path())[0].get_text().strip()=='Original text'
        page.click('#redoDocument');page.select_option('#switch','Edit PDF text');page.locator('.pdf-text-choice').first.click()
        page.fill('#textReplacement','Unsupported आशा')
        assert 'Unsupported' in page.inner_text('#changeText'),page.inner_text('#changeText')
        page.select_option('#switch','Fill PDF form')
        page.wait_for_function("!document.body.classList.contains('busy') && !document.querySelector('#fileline').textContent.includes('Processing')")
        assert page.input_value('#switch')=='Edit PDF text', (page.input_value('#switch'),page.inner_text('#fileline'))
        assert page.input_value('#textReplacement')=='Unsupported आशा'
        assert 'Done.' not in page.inner_text('#fileline')
        assert not errors,errors
        browser.close()
    print('Text auto-save, selectable output, undo/redo and unsupported-glyph retention passed.')
finally:
    server.shutdown();server.server_close()

