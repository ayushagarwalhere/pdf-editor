"""Checks that shrinking a cleaned signature keeps a thin underline solid (it used to come out dashed)."""
import os, re
from playwright.sync_api import sync_playwright

halve = re.search(r'function halveTo\(.*?return src\}', open(os.path.join(os.path.dirname(__file__), '..', 'app.js'), encoding='utf-8').read()).group(0)
JS = "(() => {" + halve + r"""
const big=document.createElement('canvas');big.width=2000;big.height=400;const b=big.getContext('2d');
b.fillStyle='#fff';b.fillRect(0,0,2000,400);b.fillStyle='#000';b.fillRect(100,300,1800,2);
const c=document.createElement('canvas');c.width=140;c.height=60;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,140,60);
const s=Math.min(140/2000,60/400),w=2000*s,h=400*s;x.imageSmoothingQuality='high';x.drawImage(halveTo(big,2000,400,w,h),(140-w)/2,(60-h)/2,w,h);
const d=x.getImageData(0,0,140,60).data;let best=0;
for(let y=0;y<60;y++){let n=0;for(let X=12;X<128;X++)if(d[(y*140+X)*4]<250)n++;best=Math.max(best,n)}return best})()"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None)
    page = browser.new_page(); page.set_content('<body></body>')
    solid = page.evaluate(JS)
    browser.close()
assert solid == 116, f'underline has gaps: {solid}/116 pixels marked'
print('Thin signature lines stay solid when shrunk.')
