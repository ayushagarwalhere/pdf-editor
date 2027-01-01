"""Whole mixed-font paragraph selection, continuation preview, export and history."""
import functools,http.server,os,pathlib,tempfile,threading
import pymupdf
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent;folder=pathlib.Path(tempfile.mkdtemp())
doc=pymupdf.open();page=doc.new_page()
for font in ('helv','hebo','heit'):page.insert_text((60,100),'seed',fontname=font,fontsize=14)
code=b'BT /helv 14 Tf 0 g 1 0 0 1 60 720 Tm (Plain ) Tj /hebo 14 Tf .8 0 0 rg (bold words) Tj /heit 14 Tf 0 .2 .7 rg ( and italic) Tj ET BT /helv 12 Tf 0 g 1 0 0 1 60 650 Tm (Following paragraph.) Tj ET'
for i,x in enumerate(page.get_contents()):doc.update_stream(x,code if i==0 else b'')
doc.new_page().insert_text((60,100),'Original second page');doc.save(folder/'source.pdf')
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
text='Plain '+('extra material '*170)+'bold words and italic'
try:
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'));context=browser.new_context(service_workers='block');page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(f'http://127.0.0.1:{server.server_port}/?tool=edit-text');page.set_input_files('#file',folder/'source.pdf');page.locator('.pdf-text-choice').first.click();page.click('#selectParagraph')
        assert page.input_value('#textReplacement')=='Plain bold words and italic',page.input_value('#textReplacement')
        page.fill('#textReplacement',text);page.fill('#textColumnWidth','240');page.wait_for_selector('.sign-help:has-text("Live PDF preview")',timeout=60000)
        # Continuation pages appear in the editor's page scroll, labelled with their source page.
        page.wait_for_selector('.ew-page.is-continuation',state='attached')
        assert page.locator('.ew-page').count()>2 and 'continues page 1' in page.locator('.ew-page.is-continuation').first.inner_text()
        assert page.locator('.ew-page').last.locator('.pdf-text-choice').count()==1  # original page 2 keeps its editable text
        page.select_option('#switch','Extract PDF text');page.wait_for_selector('#textout',timeout=60000)
        with page.expect_download() as download:page.click('#downloadCurrent')
        out=pymupdf.open(download.value.path());assert len(out)>2
        assert out[-1].get_text().strip()=='Original second page'
        joined=' '.join(' '.join(p.get_text() for p in out[:-1]).split());assert text in joined
        spans=[s for p in out for b in p.get_text('dict')['blocks'] if 'lines' in b for l in b['lines'] for s in l['spans']]
        assert any('bold' in s['text'] and s['font']=='Helvetica-Bold' and s['size']==14 for s in spans)
        assert any('italic' in s['text'] and s['font']=='Helvetica-Oblique' and s['size']==14 for s in spans)
        assert all(not p.get_images() for p in out)
        page.click('#undoDocument')
        with page.expect_download() as download:page.click('#downloadCurrent')
        assert len(pymupdf.open(download.value.path()))==2
        page.click('#redoDocument')
        with page.expect_download() as download:page.click('#downloadCurrent')
        assert len(pymupdf.open(download.value.path()))==len(out)
        page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors,errors
        browser.close()
    print('Mixed paragraph selection, continuation previews, native styled export, auto-save, undo/redo and mobile layout passed.')
finally:server.shutdown();server.server_close()

