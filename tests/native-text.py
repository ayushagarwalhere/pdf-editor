"""Independent PDF verification for surgical replacement; run after browser smoke tests."""
import json, os, pathlib, subprocess, tempfile
import pymupdf

ROOT = pathlib.Path(__file__).resolve().parent.parent
folder = pathlib.Path(tempfile.mkdtemp())
font_path=os.environ.get('PDF_TEST_FONT') or next((p for p in ['C:/Windows/Fonts/arial.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'] if pathlib.Path(p).exists()), '')
if not font_path:
    raise RuntimeError('Set PDF_TEST_FONT to a TrueType font for the embedded font fixture.')
for label, font, path in [('standard', 'helv', None), ('embedded', 'original', font_path)]:
    if path and not pathlib.Path(path).exists():
        raise RuntimeError('Embedded-font fixture needs a TrueType font: ' + path)
    doc = pymupdf.open()
    page = doc.new_page()
    if path:
        page.insert_font(fontname=font, fontfile=path)
    page.insert_text((70, 90), 'Original font stays selectable', fontname=font, fontsize=18, color=(0.2, 0.4, 0.1))
    page.draw_rect((60, 110, 250, 170), color=(1, 0, 0))
    page.insert_link({'kind': pymupdf.LINK_URI, 'from': pymupdf.Rect(60, 110, 250, 170), 'uri': 'https://example.com'})
    widget = pymupdf.Widget()
    widget.field_name = 'answer'; widget.field_type = pymupdf.PDF_WIDGET_TYPE_TEXT
    widget.rect = pymupdf.Rect(60, 190, 250, 220); widget.field_value = 'keep this field'
    page.add_widget(widget)
    doc.new_page().insert_text((70, 90), 'Untouched page')
    source = folder / (label + '.pdf'); doc.save(source)
    script = r'''
global.window=global;global.PDFLib=require('./vendor/cantoo-pdf-lib-2.11.1/pdf-lib.min.js');require('./text-engine.js');
const fs=require('fs');(async()=>{const bytes=fs.readFileSync(process.argv[1]);const output=await PDF EditorText.replace({arrayBuffer:async()=>bytes},new Map([[1,new Map([[0,{original:'Original font stays selectable',replacement:'selectable font stays Original'}]])]]));fs.writeFileSync(process.argv[2],output)})().catch(e=>{console.error(e);process.exit(1)});
'''
    target = folder / (label + '-edited.pdf')
    subprocess.run(['node', '-e', script, str(source), str(target)], cwd=ROOT, check=True)
    result = pymupdf.open(target); before = pymupdf.open(source)
    assert result[0].get_text().strip().splitlines()[0].replace('\u00a0', ' ') == 'selectable font stays Original', repr(result[0].get_text())
    assert result[1].get_text().strip() == 'Untouched page'
    assert [f[3:6] for f in result[0].get_fonts()] == [f[3:6] for f in before[0].get_fonts()]
    assert result[0].get_images() == []
    assert len(result[0].get_drawings()) == len(before[0].get_drawings())
    assert result[0].get_links()[0]['uri'] == 'https://example.com'
    assert next(result[0].widgets()).field_value == 'keep this field'
    assert next(result[0].widgets()).field_name == 'answer'
    # Render to verify a non-empty native text page, in addition to extraction.
    pix = result[0].get_pixmap(clip=pymupdf.Rect(65, 60, 350, 100), colorspace=pymupdf.csGRAY)
    assert min(pix.samples) < 150
    print(label + ': selectable text, original font, graphics, link and form preserved')
print('Native PDF text checks passed.')

