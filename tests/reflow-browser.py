"""Live PDF preview and automatic retention of wrapped text."""
import functools, http.server, os, pathlib, tempfile, threading
import pymupdf
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
folder=pathlib.Path(tempfile.mkdtemp());doc=pymupdf.open();page=doc.new_page();page.insert_text((60,100),'Complex text runs',fontsize=16)
doc.update_stream(page.get_contents()[0],b'BT /helv 16 Tf 1 0 0 1 60 740 Tm (Complex ) Tj [(text) -60 ( runs)] TJ ET')
doc.save(folder/'source.pdf')
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
replacement='Complex text runs now wrap into several lines while the original font stays exactly the same.'
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'));context=browser.new_context(service_workers='block');page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{server.server_port}/?tool=edit-text');page.set_input_files('#file',folder/'source.pdf');page.locator('.pdf-text-choice').first.click()
        page.fill('#textReplacement',replacement);page.fill('#textColumnWidth','180');page.wait_for_selector('.sign-help:has-text("Live PDF preview")')
        assert page.locator('#editSurface').evaluate("e=>e.classList.contains('native-text-preview')")
        with page.expect_download() as download:page.click('.process');page.click('#saveReview')
        out=pymupdf.open(download.value.path());assert ' '.join(out[0].get_text().split())==replacement
        lines=[line for block in out[0].get_text('dict')['blocks'] if 'lines' in block for line in block['lines']]
        assert len(lines)>2
        assert all(abs(span['size']-16)<.01 and span['font']=='Helvetica' for line in lines for span in line['spans'])
        page.select_option('#switch','Extract PDF text');page.wait_for_selector('#textout')
        with page.expect_download() as current:page.click('#downloadCurrent')
        assert ' '.join(pymupdf.open(current.value.path())[0].get_text().split())==replacement
        page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors,errors
        browser.close()
    print('Live multi-run reflow, original font/size, automatic retention and mobile layout passed.')
finally:server.shutdown();server.server_close()

