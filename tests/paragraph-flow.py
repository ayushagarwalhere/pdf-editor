"""Mixed original fonts, downstream text movement, pagination and native annotations."""
import json, pathlib, subprocess, tempfile
import pymupdf
ROOT=pathlib.Path(__file__).resolve().parent.parent
folder=pathlib.Path(tempfile.mkdtemp())
doc=pymupdf.open();page=doc.new_page()
for font in ('helv','hebo','heit'):page.insert_text((60,100),'seed',fontname=font,fontsize=14)
content=b'BT /helv 14 Tf 0 g 1 0 0 1 60 720 Tm (Plain ) Tj /hebo 14 Tf .8 0 0 rg (bold words) Tj /heit 14 Tf 0 .2 .7 rg ( and italic) Tj ET\nBT /helv 12 Tf 0 g 1 0 0 1 60 650 Tm (Following paragraph remains styled.) Tj 0 -20 Td /hebo 12 Tf (Following bold line.) Tj ET'
for i,xref in enumerate(page.get_contents()):doc.update_stream(xref,content if i==0 else b'')
page.draw_rect((400,100,500,250),color=(0,.4,0))
bold=page.search_for('bold words')[0];page.insert_link({'kind':pymupdf.LINK_URI,'from':bold,'uri':'https://example.com/styled'})
widget=pymupdf.Widget();widget.field_name='anchored';widget.field_type=pymupdf.PDF_WIDGET_TYPE_TEXT;widget.rect=pymupdf.Rect(70,350,260,380);widget.field_value='keep field';page.add_widget(widget)
doc.new_page().insert_text((60,100),'Existing next page')
source=folder/'source.pdf';doc.save(source)
SCRIPT=r'''
global.window=global;global.PDFLib=require('./vendor/cantoo-pdf-lib-2.11.1/pdf-lib.min.js');require('./paragraph-flow.js');require('./text-engine.js');const fs=require('fs');(async()=>{const bytes=fs.readFileSync(process.argv[1]),edit=JSON.parse(process.argv[3]);const result=await PDF EditorText.replace({arrayBuffer:async()=>bytes},new Map([[1,new Map([[0,edit]])]]));fs.writeFileSync(process.argv[2],result);fs.writeFileSync(process.argv[2]+'.pages.json',JSON.stringify(result.sourcePages))})().catch(e=>{console.error(e);process.exit(1)});
'''
def run(label,text,original='Plain bold words and italic'):
    target=folder/(label+'.pdf');edit={'original':original,'replacement':text,'columnWidth':240,'paragraphFlow':True}
    r=subprocess.run(['node','-e',SCRIPT,str(source),str(target),json.dumps(edit)],cwd=ROOT,text=True,capture_output=True);assert r.returncode==0,r.stderr
    return pymupdf.open(target)
def spans(result):
    return [(n,s) for n,p in enumerate(result) for b in p.get_text('dict')['blocks'] if 'lines'in b for l in b['lines'] for s in l['spans']]
for label,count in [('shift',20),('pages',170)]:
    text='Plain '+('extra material '*count)+'bold words and italic';out=run(label,text)
    joined=' '.join(' '.join(p.get_text().replace('keep field','') for p in out[:-1]).split())
    assert text in joined,joined
    assert joined.count('Following paragraph remains styled.')==1
    assert joined.count('Following bold line.')==1
    assert out[-1].get_text().strip()=='Existing next page'
    assert json.loads(pathlib.Path(out.name+'.pages.json').read_text())==[1,len(out)]
    got=spans(out)
    assert any('bold' in s['text'] and s['font']=='Helvetica-Bold' and s['size']==14 and s['color']!=0 for _,s in got),got
    assert any('italic' in s['text'] and s['font']=='Helvetica-Oblique' and s['size']==14 for _,s in got)
    assert any('Following bold line.' in s['text'] and s['font']=='Helvetica-Bold' and s['size']==12 for _,s in got)
    assert all(not p.get_images() for p in out)
    assert next(out[0].widgets()).field_value=='keep field'
    assert out[0].get_drawings()[0]['rect']==pymupdf.open(source)[0].get_drawings()[0]['rect']
    assert any(l['uri']=='https://example.com/styled' for p in out for l in p.get_links())
    assert any(n>0 for n,s in got if 'Following paragraph' in s['text']) if label=='pages' else out[0].search_for('Following paragraph')[0].y0>pymupdf.open(source)[0].search_for('Following paragraph')[0].y0
    if label=='pages':assert len(out)>2
    print(label+': mixed fonts/colors/sizes, following text, native links/fields and page order passed; pages='+str(len(out)))
print('Paragraph flow checks passed.')
blocked=pymupdf.open(source);blocked[0].draw_rect((40,90,310,150),fill=(.9,.9,.7));blocked.save(folder/'background.pdf')
target=folder/'blocked-output.pdf';edit={'original':'Plain bold words and italic','replacement':'Plain much longer bold words and italic','paragraphFlow':True,'columnWidth':240}
r=subprocess.run(['node','-e',SCRIPT,str(folder/'background.pdf'),str(target),json.dumps(edit)],cwd=ROOT,text=True,capture_output=True)
assert r.returncode!=0 and 'anchored' in r.stderr and not target.exists(),r.stderr
print('Background artwork guard: unsupported flow fails without producing a changed document')
sized=pymupdf.open(folder/'source.pdf')
for xref in sized[0].get_contents():
    raw=sized.xref_stream(xref)
    if b'/hebo 14 Tf' in raw:sized.update_stream(xref,raw.replace(b'/hebo 14 Tf',b'/hebo 18 Tf'))
sized.save(folder/'sizes-source.pdf');source=folder/'sizes-source.pdf'
out=run('sizes','Plain extra strong words and italic')
assert any('strong' in s['text'] and s['font']=='Helvetica-Bold' and s['size']==18 and s['color']!=0 for _,s in spans(out))
assert any('italic' in s['text'] and s['font']=='Helvetica-Oblique' and s['size']==14 for _,s in spans(out))
print('Replaced styled word retains the bold font, original size and color')
indented=pymupdf.open();p=indented.new_page();p.insert_text((80,100),'seed',fontsize=14)
indented.update_stream(p.get_contents()[0],b'BT /helv 14 Tf 20 TL 1 0 0 1 80 720 Tm (First line) Tj -20 -20 Td (second line) Tj ET')
indented.save(folder/'indent-source.pdf');source=folder/'indent-source.pdf'
out=run('indent','First line '+('additional words '*14)+'second line',original='First line second line')
text_lines=[l for b in out[0].get_text('dict')['blocks'] if 'lines' in b for l in b['lines']]
assert abs(text_lines[0]['bbox'][0]-80)<.1,text_lines
assert abs(text_lines[1]['bbox'][0]-60)<.1,text_lines
assert abs(text_lines[1]['bbox'][1]-text_lines[0]['bbox'][1]-20)<.1,text_lines
print('First-line indentation and original leading preserved')

