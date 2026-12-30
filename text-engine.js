/* Surgical PDF text replacement: only changed text operands are rewritten.
   Unsupported encodings/runs fail explicitly; no page rasterization or font substitution. */
window.ShoshinText = (() => {
  const {PDFName,PDFArray,PDFDict,PDFRawStream,decodePDFRawStream,parseToUnicode,StandardFontEmbedder,StandardFonts}=PDFLib;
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
      return {decode:bytes=>codes(bytes).map(c=>map.get(c)??'\ufffd').join(''),encode:text=>{const bytes=[];for(const char of text){const c=reverse.get(char);if(c===undefined)throw Error('The original font does not contain “'+char+'”. Choose characters available in that font.');if(size===2)bytes.push(c>>8);bytes.push(c&255)}return Uint8Array.from(bytes)},width:bytes=>codes(bytes).reduce((n,c)=>n+(widths.get(c)??defaultWidth),0),count:bytes=>codes(bytes).length};
    }
    const base=font.get(name('BaseFont'))?.decodeText?.(),encoding=font.get(name('Encoding'))?.toString();
    if(!Object.values(StandardFonts).includes(base)||font.get(name('Encoding')) instanceof PDFDict||encoding&&encoding!=='/WinAnsiEncoding')throw Error('This font has no supported Unicode map. It cannot be replaced without changing the font.');
    if(/Symbol|Zapf/.test(base))throw Error('Symbol fonts need an explicit Unicode map.');
    const embedder=StandardFontEmbedder.for(base),decoder=new TextDecoder('windows-1252');
    return {decode:bytes=>decoder.decode(bytes),encode:text=>{const bytes=embedder.encodeText(text).asBytes();if(decoder.decode(bytes)!==text)throw Error('The original font cannot encode these characters. Your edits have been kept; use characters supported by this font.');return bytes},width:bytes=>Array.from(bytes).reduce((n,c)=>n+(widths.get(c)??embedder.widthOfTextAtSize(decoder.decode(Uint8Array.of(c)),1000)),0),count:bytes=>bytes.length};
  }
  async function replace(file,editsByPage){
    const pdf=await PDFLib.PDFDocument.load(await file.arrayBuffer());
    for(const [pageNum,edits] of editsByPage){if(!edits.size)continue;const page=pdf.getPages()[pageNum-1],context=pdf.context,resources=page.node.Resources(),fonts=resources.lookupMaybe(name('Font'),PDFDict),contents=page.node.Contents();
      const refs=contents instanceof PDFArray?contents.asArray():[page.node.get(name('Contents'))],streams=refs.map(ref=>context.lookup(ref)),runs=[];
      let fontKey=null,fontSize=0,charSpace=0,wordSpace=0;const stack=[];
      for(let streamIndex=0;streamIndex<streams.length;streamIndex++){const stream=streams[streamIndex];if(!(stream instanceof PDFRawStream))throw Error('Unsupported PDF content stream.');const data=decodePDFRawStream(stream).decode(),ts=tokens(data);let args=[];
        if(Array.from(data,b=>String.fromCharCode(b)).join('').includes('/ActualText'))throw Error('This page has accessibility text overrides and cannot yet be replaced safely.');
        for(const t of ts){if(t.kind!=='word'){args.push(t);continue}const op=t.value;
          if(op==='BI')throw Error('This page contains an inline image; text editing is not yet supported safely.');
          if(op==='q')stack.push([fontKey,fontSize,charSpace,wordSpace]);if(op==='Q'&&stack.length)[fontKey,fontSize,charSpace,wordSpace]=stack.pop();
          if(op==='Tf'){fontKey=args[0]?.value;fontSize=Number(args[1]?.value)}if(op==='Tc')charSpace=Number(args[0]?.value);if(op==='Tw')wordSpace=Number(args[0]?.value);
          if(op==='Do'){const obj=resources.lookupMaybe(name('XObject'),PDFDict)?.lookup(args[0]&&name(args[0].value));if(obj?.dict?.get(name('Subtype'))?.toString()==='/Form')throw Error('This page uses reusable text objects which cannot yet be replaced safely.');}
          if(op==="'"||op==='"')throw Error('This page uses unsupported combined text positioning operators.');
          if(op==='Tj'||op==='TJ'){const arg=args[0];if(!arg)throw Error('Missing PDF text operand');const f=fonts?.lookupMaybe(name(fontKey),PDFDict);if(!f)throw Error('The text font resource could not be found.');const enc=codec(f,context);const strings=arg.kind==='array'?arg.items.filter(x=>x.kind==='string'):[arg];const bytes=Uint8Array.from(strings.flatMap(x=>Array.from(x.bytes||[]))),text=enc.decode(bytes),spacing=arg.kind==='array'?arg.items.filter(x=>x.kind==='number').reduce((n,x)=>n+Number(x.value),0):0;runs.push({text,enc,bytes,spacing,fontSize,charSpace,wordSpace,streamIndex,data,start:arg.start,end:t.end})}
          args=[];
        }
      }
      const patches=new Map();for(const edit of edits.values()){const matches=runs.filter(run=>run.text===edit.original),run=matches[edit.occurrence||0];if(!run)throw Error('This selection spans multiple text runs or uses an unsupported font. Select a single supported text run.');if(!run.fontSize)throw Error('Invalid original font size');const encoded=run.enc.encode(edit.replacement),spaces=s=>(s.match(/ /g)||[]).length,delta=run.enc.width(encoded)-run.enc.width(run.bytes)+run.spacing+(run.enc.count(encoded)-run.enc.count(run.bytes))*run.charSpace*1000/run.fontSize+(spaces(edit.replacement)-spaces(edit.original))*run.wordSpace*1000/run.fontSize;
        if(/[\r\n]/.test(edit.replacement))throw Error('Replace one text line at a time.');const key=run.streamIndex,list=patches.get(key)||[];if(list.some(x=>x.start===run.start))throw Error('Overlapping PDF text replacements');list.push({...run,replacement:new TextEncoder().encode('[<'+hex(encoded)+'> '+delta.toFixed(5)+'] TJ')});patches.set(key,list);
      }
      const revisedRefs=[...refs];
      for(const [index,list] of patches){const data=list[0].data;list.sort((a,b)=>a.start-b.start);let length=data.length;for(const patch of list)length+=patch.replacement.length-(patch.end-patch.start);const result=new Uint8Array(length);let source=0,target=0;for(const patch of list){result.set(data.slice(source,patch.start),target);target+=patch.start-source;result.set(patch.replacement,target);target+=patch.replacement.length;source=patch.end}result.set(data.slice(source),target);const dict=streams[index].dict.clone(context);dict.delete(name('Filter'));dict.delete(name('DecodeParms'));revisedRefs[index]=context.register(PDFRawStream.of(dict,result));}
      page.node.set(name('Contents'),context.obj(revisedRefs));
    }
    return pdf.save();
  }
  return {replace};
})();

