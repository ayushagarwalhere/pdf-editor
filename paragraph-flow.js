/* Native styled paragraph flow. No font substitution, page images or text-size reduction. */
window.PDFEditorParagraphFlow = (() => {
  const N=s=>PDFLib.PDFName.of(s), ID=()=>[1,0,0,1,0,0];
  const mul=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
  const matrix=r=>mul(r.ctm,r.matrix), base=r=>matrix(r)[5];
  const size=r=>r.fontSize*Math.abs(matrix(r)[3]);
  const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
  const overlap=(a,b)=>a.left<b.right-.1&&a.right>b.left+.1&&a.bottom<b.top-.1&&a.top>b.bottom+.1;
  const normalize=s=>s.replace(/\s+/g,' ').trim();
  const width=(r,text)=>{const b=r.enc.encode(text),m=matrix(r);return (r.enc.width(b)*r.fontSize/1000+r.enc.count(b)*r.charSpace+r.enc.spaces(b)*r.wordSpace)*r.hScale*m[0]};
  const box=(x,y,w,ascent,descent)=>({left:x,right:x+w,bottom:y-descent,top:y+ascent});
  function supported(r){const m=matrix(r);if(Math.abs(m[1])>.001||Math.abs(m[2])>.001||m[0]<=0||m[3]<=0||r.hScale<=0||r.renderMode!==0||r.clipped||r.color&&!/^(g|rg|k)/.test(r.color))throw Error('Paragraph flow needs upright, visible, unclipped text. This document and your draft have been kept.');}
  function findGroup(runs,edit){
    const matches=[],target=normalize(edit.original);
    for(let i=0;i<runs.length;i++){const group=[];let text='';for(let j=i;j<Math.min(runs.length,i+160);j++){const run=runs[j],prev=group.at(-1);if(prev){const sameLine=Math.abs(base(run)-base(prev))<Math.max(size(run),size(prev))*.55;
        const nextLine=base(run)<base(prev)&&base(prev)-base(run)<Math.max(size(run),size(prev))*2.5&&Math.abs(run.box.left-group[0].box.left)<Math.max(size(run),size(prev))*2;
        if(!sameLine&&!nextLine||sameLine&&run.box.left<prev.box.left-1)break;
        if((!sameLine||run.box.left-prev.box.right>Math.min(size(run),size(prev))*.12)&&!text.endsWith(' ')&&!run.text.startsWith(' '))text+=' ';
      }text+=run.text;group.push(run);if(normalize(text)===target){matches.push(group);break}if(normalize(text).length>target.length+2)break;}}
    if(edit.anchor&&matches.length){const ordered=matches.map(g=>({g,d:Math.hypot(matrix(g[0])[4]-edit.anchor.x,base(g[0])-edit.anchor.y)})).sort((a,b)=>a.d-b.d);if(ordered[0].d<Math.max(8,size(ordered[0].g[0])))return ordered[0].g;}
    return matches[edit.occurrence||0];
  }
  function originalCharacters(group){const chars=[];let last;for(const r of group){if(last&&(Math.abs(base(r)-base(last))>size(r)*.5||r.box.left-last.box.right>size(r)*.12)&&chars.at(-1)?.char!==' '&&!r.text.startsWith(' '))chars.push({char:' ',style:last});for(const char of r.text)chars.push({char,style:r});last=r;}return chars;}
  function wordTokens(chars){const text=chars.map(c=>c.char).join(''),tokens=[];let offset=0;for(const match of text.matchAll(/\s+|[^\s]+/gu)){const count=Array.from(match[0]).length;tokens.push({text:match[0],chars:chars.slice(offset,offset+count)});offset+=count;}return tokens;}
  function styleReplacement(group,text){
    if(text.length>20000)throw Error('Split this edit into paragraphs of at most 20,000 characters.');
    if(/[\u0590-\u0dff\u0e00-\u0eff\u1780-\u17ff]/u.test(text+group.map(r=>r.text).join('')))throw Error('Paragraph flow for scripts requiring contextual shaping is not yet supported. Your original document and draft are kept.');
    const original=wordTokens(originalCharacters(group)),next=wordTokens(Array.from(text,char=>({char,style:null})));
    if(original.length*next.length>1000000)throw Error('This paragraph is too large to map its styles safely. Edit a smaller paragraph.');
    const n=original.length,m=next.length,table=Array.from({length:n+1},()=>new Uint16Array(m+1));
    for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)table[i][j]=original[i].text===next[j].text?table[i+1][j+1]+1:Math.max(table[i+1][j],table[i][j+1]);
    let i=0,j=0;while(i<n&&j<m){if(original[i].text===next[j].text){next[j].chars=original[i].chars.map(c=>({...c}));next[j].origin=i;i++;j++;}else if(table[i+1][j]>=table[i][j+1])i++;else j++;}
    let previous=group[0],previousOrigin=-1;for(let k=0;k<next.length;k++){const token=next[k];if(token.chars.some(c=>c.style)){previous=token.chars.at(-1).style;previousOrigin=token.origin;}else{const after=next.slice(k+1).find(t=>t.origin!==undefined)?.origin??original.length,deleted=original.slice(previousOrigin+1,after).find(t=>t.text.trim()),style=deleted?.chars[0]?.style||previous;token.chars=token.chars.map(c=>({...c,style}));}}
    // Validate every glyph with its assigned original font before modifying any page.
    for(const token of next)for(const char of token.chars)if(!/[\r\n]/.test(char.char))char.style.enc.encode(char.char);
    return next;
  }
  function wrap(tokens,columnWidth,firstWidth=columnWidth){const lines=[];let line=[],used=0;const limit=()=>lines.length?columnWidth:firstWidth;function flush(){lines.push(line);line=[];used=0;}
    for(const token of tokens){if(/[\r\n]/.test(token.text)){for(let i=0;i<(token.text.match(/\n/g)||['']).length;i++)flush();continue;}
      if(/^\s+$/.test(token.text)){if(line.length){const c={char:' ',style:token.chars[0]?.style};const w=width(c.style,c.char);line.push(c);used+=w;}continue;}
      const w=token.chars.reduce((sum,c)=>sum+width(c.style,c.char),0);if(line.length&&used+w>limit()){while(line.at(-1)?.char===' ')line.pop();flush();}
      for(const c of token.chars){const w=width(c.style,c.char);if(w>limit())throw Error('The column is too narrow for the original font size.');if(line.length&&used+w>limit())flush();line.push(c);used+=w;}
    }while(line.at(-1)?.char===' ')line.pop();if(line.length||!lines.length)flush();return lines;
  }
  function fragments(chars){const list=[];for(const char of chars){const last=list.at(-1);if(last?.style===char.style)last.text+=char.char;else list.push({style:char.style,text:char.char});}return list;}
  function emitted(run,x,y,text){const m=matrix(run);m[4]=x;m[5]=y;const show=text===undefined?run.showCode:'<'+hex(run.enc.encode(text))+'> Tj';
    return 'q\n'+(run.gsCode||'')+'\nBT '+N(run.fontKey)+' '+run.fontSize+' Tf '+(run.fillCode||'0 g')+' '+(run.strokeCode||'0 G')+' '+run.charSpace+' Tc '+run.wordSpace+' Tw '+run.hScale*100+' Tz '+run.rise+' Ts '+(run.renderMode||0)+' Tr '+m.join(' ')+' Tm '+show+' ET\nQ\n';
  }
  function patchOriginal(page,runs,context){const contents=page.node.Contents(),refs=contents instanceof PDFLib.PDFArray?contents.asArray():[page.node.get(N('Contents'))],changed=new Map();
    for(const r of runs){const list=changed.get(r.streamIndex)||[];if(list.some(p=>p.start===r.start))continue;list.push({...r,replacement:new TextEncoder().encode(r.prefix+'[<> '+(-r.advance/r.hScale/r.fontSize*1000).toFixed(5)+'] TJ ')});changed.set(r.streamIndex,list);}
    for(const [index,list] of changed){const stream=context.lookup(refs[index]);const bytes=PDFLib.decodePDFRawStream(stream).decode();list.sort((a,b)=>a.start-b.start);const chunks=[];let from=0;for(const p of list){chunks.push(bytes.slice(from,p.start),p.replacement);from=p.end;}chunks.push(bytes.slice(from));const out=new Uint8Array(chunks.reduce((n,c)=>n+c.length,0));let at=0;for(const c of chunks){out.set(c,at);at+=c.length;}const dict=stream.dict.clone(context);dict.delete(N('Filter'));dict.delete(N('DecodeParms'));refs[index]=context.register(PDFLib.PDFRawStream.of(dict,out));}
    page.node.set(N('Contents'),context.obj(refs));
  }
  function append(page,code,context){if(!code)return;const ref=context.register(context.flateStream(code));const old=page.node.Contents(),refs=old instanceof PDFLib.PDFArray?old.asArray():old?[page.node.get(N('Contents'))]:[];page.node.set(N('Contents'),context.obj([...refs,ref]));}
  async function apply({pdf,page,runs,edits,obstacles}){
    if(edits.size!==1)throw Error('Flow one paragraph at a time. Other drafts are kept; apply a paragraph before changing another.');
    const edit=[...edits.values()][0],group=findGroup(runs,edit);if(!group)throw Error('The paragraph could not be matched to its original text runs. Select a smaller paragraph.');group.forEach(supported);
    const first=group[0],left=group.reduce((n,r)=>Math.min(n,r.box.left),Infinity),oldRight=Math.max(...group.map(r=>r.box.right));
    const originalBounds={left,right:oldRight,bottom:Math.min(...group.map(r=>r.box.bottom)),top:Math.max(...group.map(r=>r.box.top))};
    if(obstacles.some(object=>overlap(originalBounds,object)))throw Error('This paragraph overlaps anchored artwork or a form field. Turn off paragraph flow for bounded editing; the draft is kept.');
    const margin=Math.max(24,Math.min(left,48)),bottom=margin,top=page.getHeight()-margin;let right=page.getWidth()-margin;
    for(const r of runs){if(group.includes(r)||r.box.left<oldRight+4)continue;if(r.box.top<=Math.max(...group.map(r=>r.box.top))+size(first)*2&&r.box.bottom>=Math.min(...group.map(r=>r.box.bottom))-size(first)*6)right=Math.min(right,r.box.left-8);}
    if(edit.columnWidth>0)right=Math.min(right,left+edit.columnWidth);const columnWidth=right-left;if(columnWidth<12)throw Error('The selected column is too narrow.');
    const firstX=matrix(first)[4],tokens=styleReplacement(group,edit.replacement),lines=wrap(tokens,columnWidth,right-firstX),lineLeading=(()=>{const gaps=group.slice(1).map((r,i)=>base(group[i])-base(r)).filter(n=>n>2&&n<Math.max(...group.map(size))*2.5).sort((a,b)=>a-b),original=gaps.length?gaps[Math.floor(gaps.length/2)]:(first.leading||0)*Math.abs(matrix(first)[3]);return original>0?original:Math.max(...group.map(size))*1.4;})();
    // Graphics and widgets stay anchored. Body text is flowed around them.
    const selectedBottom=Math.min(...group.map(r=>r.box.bottom));const following=runs.filter(r=>!group.includes(r)&&r.box.top<=selectedBottom+size(first)*.15&&r.box.right>left&&r.box.left<right&&r.box.bottom>=bottom);
    following.forEach(supported);const fixed=runs.filter(r=>!group.includes(r)&&!following.includes(r)).map(r=>r.box).concat(obstacles);
    const placements=[],codes=new Map();let pageIndex=0,y=base(first);
    function place(ascent,descent,x,w,wanted){let baseline=wanted;for(let tries=0;tries<200;tries++){if(baseline+ascent>top)baseline=top-ascent;if(baseline-descent<bottom){pageIndex++;if(pageIndex>50)throw Error('This edit would add more than 50 pages. Split it into smaller paragraphs.');baseline=top-ascent;continue;}const b=box(x,baseline,w,ascent,descent),hit=pageIndex===0?fixed.find(o=>overlap(b,o)):null;if(hit){baseline=hit.bottom-ascent-4;continue;}return baseline;}throw Error('Unable to place this paragraph without overlapping anchored content.');}
    function put(run,x,baseline,text,sourceBox){const w=text===undefined?run.box.right-run.box.left:width(run,text),ascent=size(run)*1.05+Math.max(0,run.rise),descent=size(run)*.25;const b=box(x,baseline,w,ascent,descent);placements.push({run,pageIndex,box:b,sourceBox});codes.set(pageIndex,(codes.get(pageIndex)||'')+emitted(run,x,baseline,text));}
    let lineIndex=0;for(const chars of lines){const active=chars.length?chars:[{char:'',style:first}],ascent=Math.max(...active.map(c=>size(c.style)*1.05+Math.max(0,c.style.rise))),descent=Math.max(...active.map(c=>size(c.style)*.25));const w=active.reduce((n,c)=>n+width(c.style,c.char),0);const lineX=lineIndex++===0?firstX:left;y=place(ascent,descent,lineX,w,y);let x=lineX;for(const fragment of fragments(active)){put(fragment.style,x,y,fragment.text,fragment.style.box);x+=width(fragment.style,fragment.text);}y-=lineLeading;}
    let lastOriginal=base(group.at(-1)),lastNew=y+lineLeading;
    const followingLines=[];for(const run of [...following].sort((a,b)=>base(b)-base(a)||a.box.left-b.box.left)){let line=followingLines.at(-1);if(!line||Math.abs(base(line[0])-base(run))>Math.min(size(run),size(line[0]))*.25){line=[];followingLines.push(line);}line.push(run);}
    for(const line of followingLines){const oldY=base(line[0]),wanted=lastNew-(lastOriginal-oldY),ascent=Math.max(...line.map(r=>size(r)*1.05+Math.max(0,r.rise))),descent=Math.max(...line.map(r=>size(r)*.25)),x=Math.min(...line.map(r=>r.box.left)),w=Math.max(...line.map(r=>r.box.right))-x;const baseline=place(ascent,descent,x,w,wanted);for(const run of line)put(run,matrix(run)[4],baseline+base(run)-oldY,undefined,run.box);lastOriginal=oldY;lastNew=baseline;}
    const context=pdf.context,pages=[page],sourceIndex=pdf.getPages().indexOf(page);
    for(let i=1;i<=pageIndex;i++){const next=pdf.insertPage(sourceIndex+i,[page.getWidth(),page.getHeight()]);next.setRotation(page.getRotation());next.node.set(N('Resources'),page.node.Resources().clone(context));pages.push(next);}
    patchOriginal(page,[...group,...following],context);for(const [index,code] of codes)append(pages[index],code,context);
    // Move native URI/link hit areas with the text they describe; fields stay anchored.
    const annots=page.node.lookupMaybe(N('Annots'),PDFLib.PDFArray);if(annots){const keep=[];for(const ref of annots.asArray()){const a=context.lookup(ref);if(a.get(N('Subtype'))?.toString()!=='/Link'){keep.push(ref);continue;}const rect=a.lookupMaybe(N('Rect'),PDFLib.PDFArray);if(!rect){keep.push(ref);continue;}const v=rect.asArray().map(n=>n.asNumber()),b={left:v[0],bottom:v[1],right:v[2],top:v[3]},matches=placements.filter(p=>overlap(p.sourceBox,b));if(!matches.length){keep.push(ref);continue;}for(const p of matches){const copy=a.clone(context);copy.set(N('Rect'),context.obj([p.box.left,p.box.bottom,p.box.right,p.box.top]));copy.set(N('P'),pages[p.pageIndex].ref);const added=context.register(copy);if(p.pageIndex===0)keep.push(added);else{const old=pages[p.pageIndex].node.lookupMaybe(N('Annots'),PDFLib.PDFArray);pages[p.pageIndex].node.set(N('Annots'),context.obj([...(old?.asArray()||[]),added]));}}}page.node.set(N('Annots'),context.obj(keep));}
  }
  return {apply};
})();

