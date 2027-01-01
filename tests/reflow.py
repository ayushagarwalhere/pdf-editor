"""Verify original-font reflow and split runs with an independent PDF reader."""
import json, os, pathlib, subprocess, tempfile
import pymupdf

ROOT=pathlib.Path(__file__).resolve().parent.parent
folder=pathlib.Path(tempfile.mkdtemp())
SCRIPT=r'''
global.window=global;global.PDFLib=require('./vendor/cantoo-pdf-lib-2.11.1/pdf-lib.min.js');require('./text-engine.js');
const fs=require('fs');(async()=>{const bytes=fs.readFileSync(process.argv[1]),edit=JSON.parse(process.argv[3]);const output=await PDF EditorText.replace({arrayBuffer:async()=>bytes},new Map([[1,new Map([[0,edit]])]]));fs.writeFileSync(process.argv[2],output)})().catch(e=>{console.error(e.message);process.exit(1)});
'''
def edit(source,original,replacement,width=180,fail=None):
    target=source.with_name(source.stem+'-edited.pdf')
    r=subprocess.run(['node','-e',SCRIPT,str(source),str(target),json.dumps({'original':original,'replacement':replacement,'columnWidth':width})],cwd=ROOT,capture_output=True,text=True)
    if fail:
        assert r.returncode and fail in r.stderr, r.stderr
        assert not target.exists()
        return
    assert r.returncode==0,r.stderr
    return pymupdf.open(target)

doc=pymupdf.open();page=doc.new_page();page.insert_text((60,100),'fixture',fontsize=16)
doc.update_stream(page.get_contents()[0],b'q BT /helv 16 Tf 24 TL 1 0 0 1 60 740 Tm (Complex ) Tj [(text) -60 ( runs)] TJ 0 -180 Td (Neighbor below) Tj T* (Next baseline) Tj ET Q')
page.draw_rect((350,100,500,280),color=(1,0,0));source=folder/'split.pdf';doc.save(source)
replacement='Complex text runs now wrap into several lines while the original font stays exactly the same.'
out=edit(source,'Complex text runs',replacement)
assert ' '.join(out[0].get_text().split()).startswith(replacement),out[0].get_text()
assert out[0].search_for('Neighbor below')[0] == pymupdf.open(source)[0].search_for('Neighbor below')[0]
assert out[0].search_for('Next baseline')[0] == pymupdf.open(source)[0].search_for('Next baseline')[0]
spans=[span for block in out[0].get_text('dict')['blocks'] if 'lines' in block for line in block['lines'] for span in line['spans']]
assert all(span['font']=='Helvetica' and abs(span['size']-16)<.01 for span in spans)
assert len({round(span['bbox'][1],1) for span in spans})>=5
assert not out[0].get_images()
for word in out[0].get_text('words'):
    if word[4] not in ('Neighbor','below','Next','baseline'):
        assert word[2]<=241,word
print('Split Tj/TJ runs: native word wrapping, original size/font and following baselines preserved')

# A vector rectangle beneath the selected line must prevent overlapping reflow.
blocked=pymupdf.open(source);blocked[0].draw_rect((55,125,260,200),color=(0,0,0),fill=(.8,.8,.8));blocked.save(folder/'blocked.pdf')
edit(folder/'blocked.pdf','Complex text runs',replacement,fail='overlap')
print('Graphics collision: overflow rejected without creating an output')
text_blocked=pymupdf.open(source);text_blocked[0].insert_text((60,150),'Nearby text must not move',fontsize=16);text_blocked.save(folder/'text-blocked.pdf')
edit(folder/'text-blocked.pdf','Complex text runs',replacement,fail='overlap')
field_blocked=pymupdf.open(source);widget=pymupdf.Widget();widget.field_type=pymupdf.PDF_WIDGET_TYPE_TEXT;widget.field_name='protected-field';widget.rect=pymupdf.Rect(55,125,260,180);field_blocked[0].add_widget(widget);field_blocked.save(folder/'field-blocked.pdf')
edit(folder/'field-blocked.pdf','Complex text runs',replacement,fail='overlap')
print('Nearby text and form fields: overflow rejected without moving their content')
columns=pymupdf.open();page=columns.new_page();page.insert_text((60,100),'Left column remains here',fontsize=16);page.insert_text((350,100),'Right column',fontsize=16);columns.save(folder/'columns.pdf')
out=edit(folder/'columns.pdf','Right column','Right column now wraps across several lines safely',width=180)
assert out[0].search_for('Left column remains here')[0]==pymupdf.open(folder/'columns.pdf')[0].search_for('Left column remains here')[0]
assert all(word[0]>=349 for word in out[0].get_text('words') if word[4] in ('Right','now','wraps','across','several','lines','safely'))
print('Right-hand column: wrapping stays in its column and preserves its neighbor')

# Quote operators retain their line movement and word/character spacing semantics.
quoted=pymupdf.open();page=quoted.new_page();page.insert_text((60,100),'fixture',fontsize=16)
quoted.update_stream(page.get_contents()[0],b'BT /helv 16 Tf 24 TL 1 0 0 1 60 740 Tm (First line) Tj (Quoted line) \' 0 0 (Third line) " (Last line) \' ET')
quoted.save(folder/'quoted.pdf');out=edit(folder/'quoted.pdf','Quoted line','Quoted line changed',width=260)
assert out[0].search_for('Quoted line changed')
assert out[0].search_for('Third line')[0]==pymupdf.open(folder/'quoted.pdf')[0].search_for('Third line')[0]
assert out[0].search_for('Last line')[0]==pymupdf.open(folder/'quoted.pdf')[0].search_for('Last line')[0]
print('Quote operators: following text keeps its original placement')

font=os.environ.get('PDF_TEST_FONT') or next((p for p in ['C:/Windows/Fonts/arial.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'] if pathlib.Path(p).exists()),None)
assert font,'Set PDF_TEST_FONT for the embedded-font test'
embedded=pymupdf.open();page=embedded.new_page();page.insert_font(fontname='original',fontfile=font);page.insert_text((60,100),'Original font stays selectable',fontname='original',fontsize=16)
embedded.save(folder/'embedded.pdf');out=edit(folder/'embedded.pdf','Original font stays selectable','Original font stays selectable Original font stays selectable Original font stays selectable')
assert ' '.join(out[0].get_text().replace('\u00a0',' ').split())=='Original font stays selectable Original font stays selectable Original font stays selectable'
assert [f[3:6] for f in out[0].get_fonts()]==[f[3:6] for f in embedded[0].get_fonts()]
assert not out[0].get_images()
print('Embedded TrueType font: multi-line replacement stays selectable without new fonts')
print('Reflow checks passed.')

