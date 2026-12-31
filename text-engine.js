/* Surgical PDF text replacement: only changed text operands are rewritten.
   Unsupported encodings/runs fail explicitly; no page rasterization or font substitution. */
window.ShoshinText = (() => {
  // pdf-lib is read on first use, so a failed vendor load surfaces as the app's Retry message instead of a load-time error.
  let PDFName,PDFArray,PDFDict,PDFRawStream,decodePDFRawStream,parseToUnicode,StandardFontEmbedder,StandardFonts;
  const loadLib=()=>{if(!PDFName)({PDFName,PDFArray,PDFDict,PDFRawStream,decodePDFRawStream,parseToUnicode,StandardFontEmbedder,StandardFonts}=PDFLib)};
  const name=s=>PDFName.of(s), hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  function tokens(data){
    const text=Array.from(data,b=>String.fromCharCode(b)).join(''),out=[];let i=0;
    const white=c=>c===undefined||/[\s\0]/.test(c),delim=c=>white(c)||'()<>[]{}/%'.includes(c);
    function read(){while(i<text.length){if(white(text[i])){i++;continue}if(text[i]==='%'){while(i<text.length&&!/[\r\n]/.test(text[i]))i++;continue}break}const start=i,c=text[i++];if(c===undefined)return null;
      if(c==='('){let depth=1,b=[];while(i<text.length&&depth){let ch=text[i++];if(ch==='\\'){ch=text[i++];if(ch==='\r'){if(text[i]==='\n')i++;continue}if(ch==='\n')continue;const escapes={n:10,r:13,t:9,b:8,f:12};if(ch in escapes)b.push(escapes[ch]);else if(/[0-7]/.test(ch)){let oct=ch;while(oct.length<3&&/[0-7]/.test(text[i]||'x'))oct+=text[i++];b.push(parseInt(oct,8)&255)}else b.push(ch.charCodeAt(0));}else if(ch==='('){depth++;b.push(40)}else if(ch===')'){if(--depth)b.push(41)}else b.push(ch.charCodeAt(0));}if(depth)throw Error('Unclosed PDF string');return {kind:'string',bytes:Uint8Array.from(b),start,end:i}}
      if(c==='<'&&text[i]!=='<'){let raw='';while(i<text.length&&text[i]!=='>')raw+=text[i++];if(text[i++]!=='>')throw Error('Unclosed PDF hex string');raw=raw.replace(/\s/g,'');if(raw.length%2)raw+='0';return {kind:'string',bytes:Uint8Array.from(raw.match(/../g)||[],x=>parseInt(x,16)),start,end:i}}
      if(c==='['){const items=[];while(i<text.length){while(white(text[i])&&i<text.length)i++;if(text[i]===']'){i++;return {kind:'array',items,start,end:i}}const t=read();if(t)items.push(t)}throw Error('Unclosed PDF array')}
      if(c==='/'){let v='';while(i<text.length&&!delim(text[i]))v+=text[i++];return {kind:'name',value:v.replace(/#([a-f\d]{2})/gi,(_,h)=>String.fromCharCode(parseInt(h,16))),start,end:i}}
      if(c==='<'&&text[i]==='<'){i++;let depth=1;while(i<text.length&&depth){if(text.slice(i,i+2)==='>>'){i+=2;depth--}else if(text.slice(i,i+2)==='<<'){i+=2;depth++}else read()}return {kind:'dict',start,end:i}}
      let v=c;while(i<text.length&&!delim(text[i]))v+=text[i++];return {kind:/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(v)?'number':'word',value:v,start,end:i};
    }
    while(i<text.length){const t=read();if(t)out.push(t)}return out;
  }
  function codec(font,context){
    const subtype=font.get(name('Subtype'))?.toString(),unicode=font.lookupMaybe(name('ToUnicode'),PDFRawStream);
    const descendant=font.lookupMaybe(name('DescendantFonts'),PDFArray)?.lookup(0,PDFDict),widthFont=descendant||font;
    const widths=new Map(),arr=widthFont.lookupMaybe(name('W'),PDFArray);
    if(arr)for(let i=0;i<arr.size();){const first=arr.lookup(i++).asNumber(),v=arr.lookup(i++);if(v instanceof PDFArray){for(let k=0;k<v.size();k++)widths.set(first+k,v.lookup(k).asNumber())}else{const last=v.asNumber(),width=arr.lookup(i++).asNumber();for(let n=first;n<=last;n++)widths.set(n,width)}}
    const simple=font.lookupMaybe(name('Widths'),PDFArray),first=font.lookup(name('FirstChar'))?.asNumber?.()||0;
    if(simple)for(let k=0;k<simple.size();k++)widths.set(first+k,simple.lookup(k).asNumber());
    const defaultWidth=widthFont.lookup(name('DW'))?.asNumber?.()||1000;
    if(unicode){const map=parseToUnicode(decodePDFRawStream(unicode).decode()),reverse=new Map();for(const [code,char] of map){const normalized=char.replace(/\u00a0/g,' ');map.set(code,normalized);if(!reverse.has(normalized))reverse.set(normalized,code);}
      const size=subtype==='/Type0'?2:1;if(subtype==='/Type0'&&!['/Identity-H','/Identity-V'].includes(font.get(name('Encoding'))?.toString()))throw Error('This font uses a custom character map that cannot yet be edited safely.');
      if(font.get(name('Encoding'))?.toString()==='/Identity-V')throw Error('Vertical font writing is not supported for replacement.');
      function codes(bytes){if(bytes.length%size)throw Error('Unsupported font character width');const out=[];for(let i=0;i<bytes.length;i+=size)out.push(size===2?bytes[i]*256+bytes[i+1]:bytes[i]);return out}
      return {decode:bytes=>codes(bytes).map(c=>map.get(c)??'\ufffd').join(''),encode:text=>{const bytes=[];for(const char of text){const c=reverse.get(char);if(c===undefined)throw Error('The original font does not contain “'+char+'”. Choose characters available in that font.');if(size===2)bytes.push(c>>8);bytes.push(c&255)}return Uint8Array.from(bytes)},width:bytes=>codes(bytes).reduce((n,c)=>n+(widths.get(c)??defaultWidth),0),count:bytes=>codes(bytes).length,spaces:bytes=>size===1?codes(bytes).filter(c=>c===32).length:0};
    }
    const base=font.get(name('BaseFont'))?.decodeText?.(),encoding=font.get(name('Encoding'))?.toString();
    if(!Object.values(StandardFonts).includes(base)||font.get(name('Encoding')) instanceof PDFDict||encoding&&encoding!=='/WinAnsiEncoding')throw Error('This font has no supported Unicode map. It cannot be replaced without changing the font.');
    if(/Symbol|Zapf/.test(base))throw Error('Symbol fonts need an explicit Unicode map.');
    const embedder=StandardFontEmbedder.for(base),decoder=new TextDecoder('windows-1252');
    return {decode:bytes=>decoder.decode(bytes),encode:text=>{const bytes=embedder.encodeText(text).asBytes();if(decoder.decode(bytes)!==text)throw Error('The original font cannot encode these characters. Your edits have been kept; use characters supported by this font.');return bytes},width:bytes=>Array.from(bytes).reduce((n,c)=>n+(widths.get(c)??embedder.widthOfTextAtSize(decoder.decode(Uint8Array.of(c)),1000)),0),count:bytes=>bytes.length,spaces:bytes=>Array.from(bytes).filter(c=>c===32).length};
  }
  const multiply=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
  const identity=()=>[1,0,0,1,0,0];
  const point=(m,x,y)=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];
  const bounds=points=>({left:Math.min(...points.map(p=>p[0])),right:Math.max(...points.map(p=>p[0])),bottom:Math.min(...points.map(p=>p[1])),top:Math.max(...points.map(p=>p[1]))});
  const overlaps=(a,b)=>a.left<b.right-.1&&a.right>b.left+.1&&a.bottom<b.top-.1&&a.top>b.bottom+.1;
  const normalized=s=>s.replace(/\s+/g,' ').trim();
  function advance(run,bytes){return (run.enc.width(bytes)/1000*run.fontSize+run.enc.count(bytes)*run.charSpace+run.enc.spaces(bytes)*run.wordSpace)*run.hScale;}
  function runBounds(run,width=run.advance,dy=0){const m=multiply(run.ctm,run.matrix),scale=Math.hypot(m[0],m[1]);return bounds([point(m,0,dy-run.fontSize*.25+run.rise),point(m,width,dy-run.fontSize*.25+run.rise),point(m,0,dy+run.fontSize*1.05+run.rise),point(m,width,dy+run.fontSize*1.05+run.rise)]);}
  function matchRuns(runs,original){const target=normalized(original),matches=[];for(let start=0;start<runs.length;start++){let text='',group=[];for(let k=start;k<Math.min(runs.length,start+80);k++){const run=runs[k],previous=group.at(-1);if(previous&&(run.fontKey!==previous.fontKey||run.fontSize!==previous.fontSize||run.color!==previous.color||run.hScale!==previous.hScale||run.charSpace!==previous.charSpace||run.wordSpace!==previous.wordSpace||run.ctm.join()!==previous.ctm.join()||run.matrix.slice(0,4).join()!==previous.matrix.slice(0,4).join()||Math.abs(run.box.bottom-previous.box.bottom)>run.fontSize*.4||run.box.left<previous.box.left-.5))break;
      if(previous&&run.box.left-previous.box.right>run.fontSize*.12&&!/\s$/.test(text)&&!/^\s/.test(run.text))text+=' ';text+=run.text;group.push(run);if(normalized(text)===target){matches.push(group);break}if(normalized(text).length>target.length+2)break;}}
    return matches;
  }
  // A moved block is the same run drawn from a translated text matrix; collision checks then apply at the new place.
  function shifted(run,offset){if(!offset||!offset.dx&&!offset.dy)return run;const m=multiply(run.ctm,run.matrix),det=m[0]*m[3]-m[1]*m[2];if(Math.abs(m[1])>.001||Math.abs(m[2])>.001||!det)throw Error('Moving rotated or skewed text is not supported. Your draft is kept.');const matrix=multiply(run.matrix,[1,0,0,1,(m[3]*offset.dx-m[2]*offset.dy)/det,(-m[1]*offset.dx+m[0]*offset.dy)/det]),moved={...run,matrix};moved.box=runBounds(moved);return moved;}
  function layout(group,edit,allRuns,obstacles,page){const first=shifted(group[0],edit.offset),rawWidth=group.reduce((sum,r)=>sum+r.advance,0),encoded=first.enc.encode(edit.replacement),newWidth=advance(first,encoded);
    const originalBox={left:Math.min(...group.map(r=>r.box.left)),right:Math.max(...group.map(r=>r.box.right)),bottom:Math.min(...group.map(r=>r.box.bottom)),top:Math.max(...group.map(r=>r.box.top))};
    const requested=Number(edit.columnWidth)||0;
    // Never infer across a second column: nearby blocks to the right form a boundary.
    let right=page.getWidth()-Math.max(24,Math.min(originalBox.left,48));
    for(const other of allRuns){if(group.includes(other)||other.box.left<originalBox.right-1)continue;if(other.box.top<originalBox.top+first.fontSize*2&&other.box.bottom>originalBox.bottom-first.fontSize*8)right=Math.min(right,other.box.left-8);}
    if(requested>0)right=Math.min(right,originalBox.left+requested);
    const matrix=multiply(first.ctm,first.matrix),unit=Math.hypot(matrix[0],matrix[1]);
    if(Math.abs(matrix[1])>.001||Math.abs(matrix[2])>.001||matrix[0]<=0||matrix[3]<=0){if(newWidth<=rawWidth&&!/[\r\n]/.test(edit.replacement)&&first===group[0])return {lines:[edit.replacement],leading:first.fontSize*1.4,first};throw Error('Reflow of rotated or skewed text is not yet supported. Your original font and draft are kept.');}
    const maxWidth=(right-first.box.left)/unit;if(maxWidth<first.fontSize)throw Error('There is not enough horizontal space for this text column.');
    const width=text=>advance(first,first.enc.encode(text));const lines=[];
    for(const paragraph of edit.replacement.split(/\r?\n/)){let line='';for(const word of paragraph.trim().split(/\s+/).filter(Boolean)){if(width(word)>maxWidth)throw Error('A word is wider than the available column. Add a space or choose a wider text column.');const next=line?line+' '+word:word;if(line&&width(next)>maxWidth){lines.push(line);line=word}else line=next;}lines.push(line);}
    const leading=first.fontSize*1.4;const occupied=allRuns.filter(r=>!group.includes(r)).map(r=>r.box).concat(obstacles);
    for(let i=0;i<lines.length;i++){const box=runBounds(first,width(lines[i]),-i*leading);if(box.left<0||box.right>page.getWidth()||box.bottom<0||box.top>page.getHeight())throw Error('The replacement does not fit on this page. Shorten it or use a wider column.');for(const object of occupied){if(overlaps(box,object)&&!(i===0&&first===group[0]&&overlaps(originalBox,object)&&box.left>=originalBox.left&&box.right<=originalBox.right))throw Error('The replacement would overlap nearby text, graphics or a form field. Shorten it or use a wider column.');}}
    return {lines,leading,first};
  }
  // New text boxes use the 14 standard PDF fonts, so text stays selectable without embedding a font file.
  const FACES={Helvetica:['Helvetica','HelveticaBold','HelveticaOblique','HelveticaBoldOblique'],Times:['TimesRoman','TimesRomanBold','TimesRomanItalic','TimesRomanBoldItalic'],Courier:['Courier','CourierBold','CourierOblique','CourierBoldOblique']};
  const ASCENT={Helvetica:.947,Times:.938,Courier:.867}; // baseline offset matching a CSS line-height of 1.2 in the on-page editor
  const WIN_ANSI=new Set(new TextDecoder('windows-1252').decode(Uint8Array.from({length:224},(_,i)=>i+32)));
  function wrapText(font,text,size,width){const lines=[];for(const paragraph of text.split(/\r?\n/)){let line='';for(const word of paragraph.split(/ +/)){const next=line?line+' '+word:word;if(line&&font.widthOfTextAtSize(next,size)>width){lines.push(line);line=word}else line=next;
        while(font.widthOfTextAtSize(line,size)>width&&line.length>1){let cut=line.length-1;while(cut>1&&font.widthOfTextAtSize(line.slice(0,cut),size)>width)cut--;lines.push(line.slice(0,cut));line=line.slice(cut)}}lines.push(line);}return lines;}
  async function drawAdditions(pdf,list){
    for(const [page,e] of list)if(e.kind==='whiteout')page.drawRectangle({x:e.x,y:e.y-e.h,width:e.w,height:e.h,color:PDFLib.rgb(1,1,1),borderWidth:0});
    const fonts=new Map();
    for(const [page,e] of list){if(e.kind!=='text'||!e.text.trim())continue;if(page.getRotation().angle%360)throw Error('New text boxes cannot be added to rotated pages yet.');
      const family=FACES[e.font]?e.font:'Helvetica',face=FACES[family][(e.bold?1:0)+(e.italic?2:0)];if(!fonts.has(face))fonts.set(face,await pdf.embedFont(StandardFonts[face]));const font=fonts.get(face);
      for(const char of e.text.replace(/\r?\n/g,''))if(!WIN_ANSI.has(char))throw Error('“'+char+'” is not available in the standard '+family+' font used for new text. Use Latin characters, or Fill PDF form for other scripts.');
      const size=Math.max(1,+e.size||12),hexColor=/^#[\da-f]{6}$/i.test(e.color||'')?e.color:'#000000',color=PDFLib.rgb(...[1,3,5].map(i=>parseInt(hexColor.slice(i,i+2),16)/255));
      wrapText(font,e.text,size,Math.max(size,e.width)).forEach((line,i)=>{const w=font.widthOfTextAtSize(line,size),x=e.x+(e.align==='center'?(e.width-w)/2:e.align==='right'?e.width-w:0);page.drawText(line,{x,y:e.y-size*ASCENT[family]-i*size*1.2,size,font,color});});}
  }
  // Paragraph flow is optional: when a page refuses it, the same edits are retried as bounded replacements in the original font.
  async function replace(file,editsByPage,notes=[]){
    loadLib();
    try{const data=await replaceOnce(file,editsByPage);data.notes=notes;return data}
    catch(error){if(!error.flowPage)throw error;const retry=structuredClone(editsByPage);for(const edit of retry.get(error.flowPage).values())if(!edit.kind)edit.paragraphFlow=false;
      try{return await replace(file,retry,[...notes,'Page '+error.flowPage+' kept its original line layout instead of reflowing ('+error.message.replace(/\s*(This document and |Your )[^.]*kept\.?/g,'').trim().replace(/\.$/,'')+')'])}
      catch(bounded){throw Error(error.message+' Keeping the original lines also failed: '+bounded.message)}}
  }
  async function replaceOnce(file,editsByPage){
    const pdf=await PDFLib.PDFDocument.load(await file.arrayBuffer());
    const originalPages=pdf.getPages(),additions=[];for(const [pageNum,all] of editsByPage){const edits=new Map([...all].filter(([,e])=>!e.kind));for(const e of all.values())if(e.kind)additions.push([originalPages[pageNum-1],e]);if(!edits.size)continue;const page=originalPages[pageNum-1],context=pdf.context,resources=page.node.Resources(),fonts=resources.lookupMaybe(name('Font'),PDFDict),contents=page.node.Contents();
      const refs=contents instanceof PDFArray?contents.asArray():[page.node.get(name('Contents'))],streams=refs.map(ref=>context.lookup(ref)),runs=[];
      let fontKey=null,fontSize=0,charSpace=0,wordSpace=0,hScale=1,rise=0,leading=0,color="",fillCode="0 g",strokeCode="0 G",gsCode="",renderMode=0,clipped=false,ctm=identity(),matrix=identity(),lineMatrix=identity(),pathPoints=[];const stack=[],obstacles=[];
      for(let streamIndex=0;streamIndex<streams.length;streamIndex++){const stream=streams[streamIndex];if(!(stream instanceof PDFRawStream))throw Error('Unsupported PDF content stream.');const data=decodePDFRawStream(stream).decode(),ts=tokens(data);let args=[];
        if(Array.from(data,b=>String.fromCharCode(b)).join('').includes('/ActualText'))throw Error('This page has accessibility text overrides and cannot yet be replaced safely.');
        for(const t of ts){if(t.kind!=='word'){args.push(t);continue}const op=t.value;
          if(op==='BI')throw Error('This page contains an inline image; text editing is not yet supported safely.');
          if(op==='q')stack.push([fontKey,fontSize,charSpace,wordSpace,hScale,rise,leading,color,fillCode,strokeCode,gsCode,renderMode,clipped,[...ctm]]);if(op==='Q'&&stack.length)[fontKey,fontSize,charSpace,wordSpace,hScale,rise,leading,color,fillCode,strokeCode,gsCode,renderMode,clipped,ctm]=stack.pop();
          const nums=args.map(a=>Number(a.value));if(op==='cm')ctm=multiply(ctm,nums);if(op==='BT'){matrix=identity();lineMatrix=identity()}if(op==='Tm'){matrix=[...nums];lineMatrix=[...nums]}if(op==='TL')leading=nums[0];if(op==='Tz')hScale=nums[0]/100;if(op==='Ts')rise=nums[0];
          if(['g','rg','k','cs','sc','scn'].includes(op))color=op+JSON.stringify(args.map(a=>a.value));
          if(['Td','TD'].includes(op)){if(op==='TD')leading=-nums[1];lineMatrix=multiply(lineMatrix,[1,0,0,1,nums[0],nums[1]]);matrix=[...lineMatrix]}
          if(op==='T*'||op==="'"||op==='"'){if(op==='"'){wordSpace=nums[0];charSpace=nums[1]}lineMatrix=multiply(lineMatrix,[1,0,0,1,0,-leading]);matrix=[...lineMatrix]}
          if(['m','l','c','v','y'].includes(op))for(let i=0;i<nums.length;i+=2)pathPoints.push(point(ctm,nums[i],nums[i+1]));if(op==='re'){const [x,y,w,h]=nums;pathPoints.push(point(ctm,x,y),point(ctm,x+w,y),point(ctm,x,y+h),point(ctm,x+w,y+h))}if(['S','s','f','F','f*','B','B*','b','b*','n'].includes(op)){if(pathPoints.length&&op!=='n')obstacles.push(bounds(pathPoints));pathPoints=[];}

          if(['g','rg','k'].includes(op))fillCode=Array.from(data.slice(args[0].start,t.end),b=>String.fromCharCode(b)).join('');if(['G','RG','K'].includes(op))strokeCode=Array.from(data.slice(args[0].start,t.end),b=>String.fromCharCode(b)).join('');if(op==='gs')gsCode+='\n'+Array.from(data.slice(args[0].start,t.end),b=>String.fromCharCode(b)).join('');if(op==='Tr')renderMode=nums[0];if(op==='W'||op==='W*')clipped=true;
          if(op==='Tf'){fontKey=args[0]?.value;fontSize=Number(args[1]?.value)}if(op==='Tc')charSpace=Number(args[0]?.value);if(op==='Tw')wordSpace=Number(args[0]?.value);
          if(op==='Do'){const obj=resources.lookupMaybe(name('XObject'),PDFDict)?.lookup(args[0]&&name(args[0].value));if(obj?.dict?.get(name('Subtype'))?.toString()==='/Image')obstacles.push(bounds([point(ctm,0,0),point(ctm,1,0),point(ctm,0,1),point(ctm,1,1)]));if(obj?.dict?.get(name('Subtype'))?.toString()==='/Form')throw Error('This page uses reusable text objects which cannot yet be replaced safely.');}
          
          if(op==='Tj'||op==='TJ'||op==="'"||op==='"'){const arg=args.at(-1);if(!arg)throw Error('Missing PDF text operand');const f=fonts?.lookupMaybe(name(fontKey),PDFDict);if(!f)throw Error('The text font resource could not be found.');const enc=codec(f,context);const strings=arg.kind==='array'?arg.items.filter(x=>x.kind==='string'):[arg];const bytes=Uint8Array.from(strings.flatMap(x=>Array.from(x.bytes||[]))),text=enc.decode(bytes),spacing=arg.kind==='array'?arg.items.filter(x=>x.kind==='number').reduce((n,x)=>n+Number(x.value),0):0;const run={text,enc,bytes,spacing,fontKey,fontSize,charSpace,wordSpace,hScale,rise,leading,color,fillCode,strokeCode,gsCode,renderMode,clipped,showCode:Array.from(data.slice(arg.start,t.start),b=>String.fromCharCode(b)).join('')+(op==='TJ'?'TJ':'Tj'),ctm:[...ctm],matrix:[...matrix],lineMatrix:[...lineMatrix],streamIndex,data,start:op==='\"'?args[0].start:arg.start,end:t.end,prefix:op==="'"?'T* ':op==='\"'?wordSpace+' Tw '+charSpace+' Tc T* ':''};run.advance=advance(run,bytes)-spacing/1000*fontSize*hScale;run.box=runBounds(run);runs.push(run);matrix=multiply(matrix,[1,0,0,1,run.advance,0]);}
          args=[];
        }
      }
      const annotations=page.node.lookupMaybe(name('Annots'),PDFArray);if(annotations)for(let i=0;i<annotations.size();i++){const a=annotations.lookup(i,PDFDict);if(a.get(name('Subtype'))?.toString()==='/Widget'){const r=a.lookupMaybe(name('Rect'),PDFArray);if(r){const v=r.asArray().map(x=>x.asNumber());obstacles.push({left:v[0],bottom:v[1],right:v[2],top:v[3]});}}}
      if([...edits.values()].some(edit=>edit.paragraphFlow)){try{if([...edits.values()].some(edit=>edit.offset&&(edit.offset.dx||edit.offset.dy)))throw Error('Moved text keeps its own lines.');await ShoshinParagraphFlow.apply({pdf,page,runs,edits,obstacles});}catch(error){error.flowPage=pageNum;throw error}continue;}
      const patches=new Map(),planned=[];for(const edit of edits.values()){const groups=matchRuns(runs,edit.original),group=groups[edit.occurrence||0];if(!group)throw Error('The selected text combines incompatible fonts or styles, or has an unsupported encoding. Select a smaller text span.');if(!group[0].fontSize)throw Error('Invalid original font size');const flow=layout(group,edit,runs,obstacles.concat(planned),page),first=flow.first;
        for(let i=0;i<flow.lines.length;i++)planned.push(runBounds(first,advance(first,first.enc.encode(flow.lines[i])),-i*flow.leading));
        for(let i=0;i<group.length;i++){const run=group[i],list=patches.get(run.streamIndex)||[];if(list.some(x=>x.start===run.start))throw Error('Overlapping PDF text selections');let code=run.prefix;
          if(i===0){if(first!==group[0])code+=first.matrix.join(' ')+' Tm ';for(let line=0;line<flow.lines.length;line++){if(line){const m=multiply(first.matrix,[1,0,0,1,0,-line*flow.leading]);code+=m.join(' ')+' Tm ';}code+='<'+hex(first.enc.encode(flow.lines[line]))+'> Tj ';}const end=multiply(run.matrix,[1,0,0,1,run.advance,0]),m=run.lineMatrix,det=m[0]*m[3]-m[1]*m[2],dx=(m[3]*(end[4]-m[4])-m[2]*(end[5]-m[5]))/det;code+=m.join(' ')+' Tm [<> '+(-dx/run.hScale/run.fontSize*1000).toFixed(5)+'] TJ';}
          else code+='[<> '+(-run.advance/run.hScale/run.fontSize*1000).toFixed(5)+'] TJ';
          list.push({...run,replacement:new TextEncoder().encode(code+' ')});patches.set(run.streamIndex,list);
        }
      }
      const revisedRefs=[...refs];
      for(const [index,list] of patches){const data=list[0].data;list.sort((a,b)=>a.start-b.start);let length=data.length;for(const patch of list)length+=patch.replacement.length-(patch.end-patch.start);const result=new Uint8Array(length);let source=0,target=0;for(const patch of list){result.set(data.slice(source,patch.start),target);target+=patch.start-source;result.set(patch.replacement,target);target+=patch.replacement.length;source=patch.end}result.set(data.slice(source),target);const dict=streams[index].dict.clone(context);dict.delete(name('Filter'));dict.delete(name('DecodeParms'));revisedRefs[index]=context.register(PDFRawStream.of(dict,result));}
      page.node.set(name('Contents'),context.obj(revisedRefs));
    }
    await drawAdditions(pdf,additions);
    const data=await pdf.save();data.sourcePages=originalPages.map(page=>pdf.getPages().indexOf(page)+1);return data;
  }
  return {replace,wrapText,ASCENT};
})();

