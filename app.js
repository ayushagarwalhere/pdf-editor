/* PDF Editor browser processing. Files are never sent to a server. */
(() => {
  const { PDFDocument, PDFName, PDFHexString, StandardFonts, rgb, degrees } = PDFLib, { newCanvas, inkOnly, padJpeg, findPage, straighten, boostText, makeZip } = PDFEditorImaging, FORMS = PDF_EDITOR_FORMS;
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs-3.11.174/pdf.worker.min.js';
  const definitions = [
    ['ZIP','Form Pack','Check, fix and name every file for an exam form','any','multiple'], ['SCAN','Scan to PDF','Straighten and clean phone photos into an A4 PDF','image','multiple'],
    ['PDF','Merge PDFs','Combine files into one PDF','pdf','multiple'], ['PDF','Split PDF','Save selected pages as one PDF','pdf'],
    ['PDF','Compress PDF','Reduce file size or set a KB target','pdf'], ['PDF','Remove pages','Remove selected page numbers','pdf'], ['PDF','Unlock PDF','Remove a password you know','pdf'], ['PDF','Organize pages','Reorder and rotate pages','pdf'],
    ['IMG','Images to PDF','Turn photos into a PDF','image','multiple'], ['PNG','PDF pages to images','Download PDF pages as PNG images','pdf'],
    ['SIGN','Add a signature','Type, draw or upload a signature and place it on a PDF page','pdf'], ['FORM','Fill PDF form','Type into form fields or anywhere on a page','pdf'], ['EDIT','Edit PDF text','Replace selectable text in a PDF page','pdf'], ['PDF','Redact a PDF','Mark areas to permanently remove from the output','pdf'],
    ['IMG','Resize passport photo','Photos, signatures and thumbprints for exam forms','image'], ['JPG','HEIC to JPG','Convert iPhone photos to JPG','image'],
    ['OCR','Extract PDF text','Recognize English or Hindi text, or make a searchable PDF','pdf'], ['DIFF','Compare documents','Choose two PDFs to compare text','pdf','multiple'], ['NOTE','Annotate PDF','Highlight, comment, draw and add shapes on any page','pdf'],
    ['MARK','Add watermark','Stamp text or a logo on pages','pdf','','stamp confidential draft logo'], ['123','Add page numbers','Number pages in the header or footer','pdf','','paginate footer header bates count'], ['LOCK','Protect PDF','Add a password and set permissions','pdf','','password encrypt lock secure aes'],
    ['DOCX','PDF to Word','Turn a PDF into an editable Word document','pdf','','pdf to word docx doc convert editable'], ['DOCX','Word to PDF','Save a Word document as a PDF','docx','','word to pdf docx doc convert'],
    ['XLSX','PDF to Excel','Pull tables from a PDF into a spreadsheet','pdf','','pdf to excel xlsx xls spreadsheet table convert'], ['XLSX','Excel to PDF','Print spreadsheet sheets to a PDF','xlsx','','excel to pdf xlsx xls spreadsheet convert'],
    ['PPTX','PDF to PowerPoint','Put each PDF page on a slide','pdf','','pdf to powerpoint pptx ppt slides convert'], ['PPTX','PowerPoint to PDF','Save slides as a PDF','pptx','','powerpoint to pdf pptx ppt slides presentation convert']
  ];
  let current = definitions[2], files = [], toolChosen = false;
  const input = document.getElementById('file'), drop = document.getElementById('drop'), controls = document.getElementById('controls');
  const grid = document.getElementById('grid'), status = document.getElementById('fileline'), signHelp=document.querySelector('.sign-help');
  const signWorkspace=document.getElementById('signatureWorkspace'),signCanvas=document.getElementById('signCanvas'),signStage=document.getElementById('signStage'),signatureMarker=document.getElementById('signatureMarker'),signatureTextMarker=document.getElementById('signatureTextMarker');
  const setStatusKind = kind => {
    status.classList.remove('status-success','status-error','status-working');
    if(kind) status.classList.add('status-'+kind);
  };
  let signaturePng=null,signatureUrl='',signaturePageCount=0,photoImage=null,photoImageUrl='',photoPreviewSeq=0,scans=[],packRows=[],leftOut=new Set(),fill=null,textPageCount=0,selectedTextItem=null;const signaturePositions=new Map(),textEdits=new Map();
  const office = ShoshinConvert.types; // Word, Excel and PowerPoint inputs of the Convert tools
  const toolInputAccept = d => office[d[3]] ? office[d[3]].accept : d[3] === 'any' ? '.pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/*' : d[3] === 'pdf' ? '.pdf,application/pdf' : '.jpg,.jpeg,.png,.webp,.heic,image/*';
  const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name), isImage = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|hei[cf])$/i.test(f.name);
  const fitsTool = (f, d) => office[d[3]] ? office[d[3]].fits(f) : d[3] === 'any' ? isPdf(f) || isImage(f) : d[3] === 'pdf' ? isPdf(f) : isImage(f);
  new MutationObserver(()=>status.classList.toggle('selection',status.textContent===status.dataset.selection))
    .observe(status,{childList:true});
  const byId = id => document.getElementById(id);
  const reader = createReader(isPdf, openImage);
  const toolSelect = byId('switch');
  let revisions=[],revisionIndex=-1,revisionReplay=false,applying=false,pendingResult=null;
  let textUndo=[new Map()],textUndoIndex=0;
  let tabs=[],active=null,tabSeq=0,openInNewTab=false,recent=[],lastTool=null; // document tabs and tool switching, wired near the end
  const sameFiles=(a,b)=>a.length===b.length&&a.every((f,i)=>f===b[i]);
  function historyButtons(){
    byId('documentHistory').hidden=!files.length;
    const editing=current[1]==='Edit PDF text'&&toolChosen;
    byId('undoDocument').disabled=busy||!(editing&&textUndoIndex>0||revisionIndex>0);
    byId('redoDocument').disabled=busy||!(editing&&textUndoIndex<textUndo.length-1||revisionIndex<revisions.length-1);
    byId('downloadCurrent').disabled=busy||files.length!==1;
    byId('revisionLabel').textContent=(revisions[revisionIndex]?.label||'Original document')+(dirty?' · Unapplied changes':'');
    markActiveTab();
  }
  function trackSelection(){if(!revisionReplay&&!sameFiles(revisions[revisionIndex]?.files||[],files)){revisions=[{files:[...files],label:'Original document'}];revisionIndex=0}historyButtons()}
  function textCheckpoint(){textUndo=textUndo.slice(0,textUndoIndex+1);textUndo.push(structuredClone(textEdits));if(textUndo.length>80)textUndo.shift();textUndoIndex=textUndo.length-1;historyButtons()}
  function restoreText(index){textUndoIndex=index;textEdits.clear();for(const [page,edits] of structuredClone(textUndo[index]))textEdits.set(page,edits);if(selectedTextItem){const {page,index,item}=selectedTextItem;byId('textReplacement').value=textEdits.get(page)?.get(index)?.replacement??item.str;byId('textColumnWidth').value=textEdits.get(page)?.get(index)?.columnWidth||'';if(textEdits.get(page)?.has(index))byId('flowParagraph').checked=textEdits.get(page).get(index).paragraphFlow!==false}dirty=textUndoIndex>0;previewTextEdits();updateChangeSummary();historyButtons();scheduleNativePreview()}
  function restoreRevision(index){if(busy||!confirmDiscard())return;const revision=revisions[index];if(!revision)return;dirty=false;revisionReplay=true;pick(definitions[2],false,true);revisionIndex=index;setFiles(revision.files);revisionReplay=false;setStatusKind('success');status.textContent=revision.label+' restored. Choose a tool to continue.';historyButtons()}
  byId('undoDocument').onclick=()=>{if(current[1]==='Edit PDF text'&&toolChosen&&textUndoIndex>0)restoreText(textUndoIndex-1);else restoreRevision(revisionIndex-1)};
  byId('redoDocument').onclick=()=>{if(current[1]==='Edit PDF text'&&toolChosen&&textUndoIndex<textUndo.length-1)restoreText(textUndoIndex+1);else restoreRevision(revisionIndex+1)};
  byId('downloadCurrent').onclick=()=>{if(files.length!==1)return;download(files[0],files[0].name);if(active){active.saved=revisionIndex;markActiveTab()}};
  document.addEventListener('keydown',event=>{if(!(event.ctrlKey||event.metaKey)||event.altKey||event.target.closest('input,textarea,select,[contenteditable="true"]'))return;const redo=event.key.toLowerCase()==='y'||event.key.toLowerCase()==='z'&&event.shiftKey,undo=event.key.toLowerCase()==='z'&&!event.shiftKey;if(undo||redo){const button=byId(redo?'redoDocument':'undoDocument');if(!button.disabled){event.preventDefault();button.click()}}});
  const originalTitle = byId('selectedTool').textContent, intro = byId('intro').textContent;
  const actions = {
    'Extract PDF text':'Recognize text', 'Compare documents':'Compare text',
    'Form Pack':'Check files and download ZIP', 'PDF pages to images':'Download PNGs',
    'Resize passport photo':'Download JPG', 'HEIC to JPG':'Download JPG',
    'Merge PDFs':'Merge and download', 'Compress PDF':'Compress and download',
    'Unlock PDF':'Download unlocked PDF', 'Add a signature':'Download signed PDF', 'Protect PDF':'Download protected PDF',
    'Edit PDF text':'Download edited PDF', 'Fill PDF form':'Download filled PDF', 'Annotate PDF':'Download annotated PDF', ...ShoshinConvert.actions
  };
  const reviewNeeded = () => ['Redact a PDF','Compress PDF','Edit PDF text','Add a signature'].includes(current[1]) || !!byId('annotFlatten')?.checked;
  const buttonText = () => reviewNeeded() ? 'Review PDF' : current[1]==='Extract PDF text'&&byId('ocrOut')?.value==='pdf' ? 'Make searchable PDF' : actions[current[1]] || 'Download PDF';
  const canKeep = d => files.every(f => fitsTool(f,d)) &&
    (files.length <= 1 || (d[4] === 'multiple' && (d[1] !== 'Compare documents' || files.length <= 2)));
  let busy = false, dirty = false, exportedDraft = false;
  const markEdited = () => { if(files.length) dirty = true; historyButtons() };
  signWorkspace.addEventListener('input', event => {
    if (!event.target.closest('#reader,#switchLabel') &&
        !['fillPage','textEditPage','signaturePage','scanPage','pdfPassword','redactPage'].includes(event.target.id)) markEdited();
  });
  function confirmDiscard(){
    return !dirty || confirm('Discard unsaved edits and settings? Your original files will stay unchanged.');
  }
  function setBusy(value) {
    busy = value; historyButtons();
    document.body.classList.toggle('busy',value);
    document.getElementById('workspace').setAttribute('aria-busy',String(value));
    for(const el of document.querySelectorAll('#switchLabel,#controls,#tools,#drop,#reset,#packShortcut,.sign-preview')) el.inert=value;
  }
  function refresh() {
    const loaded = !!files.length; historyButtons();
    document.body.classList.toggle('has-file', loaded);
    document.body.classList.toggle('chosen', toolChosen);
    byId('reset').hidden = !loaded && !toolChosen;
    byId('intro').textContent = toolChosen ? current[2] : intro;
    byId('selectedTool').textContent = toolChosen ? current[1] : loaded ? 'File preview' : originalTitle;
    byId('switchLabel').hidden = !loaded;
    byId('changeSummary').hidden = !toolChosen;
    byId('choose').querySelector('span').textContent = loaded ? (input.multiple ? 'Add files' : 'Replace file') : input.multiple ? 'Choose files' : 'Choose file';
    byId('dropTitle').textContent = loaded ? (files.length === 1 ? files[0].name : files.length+' files selected') : input.multiple ? 'Drop your files here' : 'Drop your file here';
    byId('formats').textContent = loaded ? kb(files.reduce((sum,f)=>sum+f.size,0)) :
      !toolChosen || current[3]==='any' ? 'PDF, JPG, PNG, WebP and HEIC' : office[current[3]] ? office[current[3]].label : current[3]==='pdf' ? 'PDF documents' : 'JPG, PNG, WebP and HEIC';
    toolSelect.replaceChildren(new Option('Choose a tool…',''));
    toolSelect.firstChild.disabled = true;
    for(const d of catalogue) if(canKeep(d)) toolSelect.add(new Option(d[1],d[1]));
    toolSelect.value = toolChosen ? current[1] : '';
    document.querySelectorAll('.tool').forEach(el=>el.classList.toggle('active',toolChosen && el.dataset.name===current[1]));
    workspaceChanged();
  }
  const pick = async (d, navigate = true, reset = false) => {
    if (busy) return;
    if(!d) return;
    if(current[1]==='Edit PDF text'&&![...textEdits.values()].some(edits=>edits.size)){dirty=false;exportedDraft=false}
    if(!reset&&toolChosen&&d!==current&&(dirty||exportedDraft)&&canKeep(d)&&byId('applyDocument')){const from=current[1],saved=await process(true);if(!saved){toolSelect.value=current[1];return}toast(from+' changes saved to your document.')}
    if (!reset && toolChosen && d === current) {window.scrollTo(0,0);return}
    if (!reset && !canKeep(d)) {
      if (!confirm('This tool cannot use the current selection. Clear the files and start '+d[1]+'?')) return;
      files = [];
    } else if(!confirmDiscard()){
      toolSelect.value=current[1];
      return;
    }
    dirty = false; exportedDraft=false; textUndo=[new Map()];textUndoIndex=0;
    if(reset&&!revisionReplay){revisions=[];revisionIndex=-1}
    delete status.dataset.selection;
    byId('drop').after(status);
    byId('previewTitle').textContent='Original';
    const waiting = reset ? [] : files;
    toolChosen = !reset;
    boxUndo.length=0;
    reader.close();
    fill?.doc.destroy().catch(()=>{});
    const oldPreview = byId('photoCanvas')?.dataset.url;
    if (oldPreview) URL.revokeObjectURL(oldPreview);
    photoPreviewSeq++;
    current = d; files = []; document.body.classList.remove('has-file'); input.value = ''; input.multiple = d[4] === 'multiple'; input.accept = toolInputAccept(d);photoImage=null;if(photoImageUrl){URL.revokeObjectURL(photoImageUrl);photoImageUrl=''}signaturePng=null;if(signatureUrl){URL.revokeObjectURL(signatureUrl);signatureUrl=''}
    document.querySelectorAll('.tool').forEach(x => x.classList.toggle('active', x.dataset.name === d[1]));
    document.getElementById('selectedTool').textContent = d[1]; status.textContent = '';signWorkspace.classList.toggle('is-signing',['Add a signature','Scan to PDF'].includes(d[1]));scans=[];packRows=[];leftOut=new Set();signCanvas.onclick=signCanvas.onpointerdown=signCanvas.onpointermove=signCanvas.onpointerup=signCanvas.onpointercancel=null;signCanvas.style.touchAction=signCanvas.style.width=signCanvas.style.maxWidth='';signCanvas.width=signCanvas.height=0;signatureMarker.style.display=signatureTextMarker.style.display='none';signStage.classList.remove('native-text-preview','preview-continuation');signStage.querySelectorAll('.pdf-text-choice').forEach(x=>x.remove());textEditor.close();signWorkspace.classList.toggle('is-text-editor',d[1]==='Edit PDF text');signHelp.textContent=d[1]==='Scan to PDF'?'Drag the corners to outline the page.':'Click on the PDF to place your signature. Click again to move it.';signWorkspace.classList.toggle('is-editing',['Edit PDF text','Fill PDF form','Redact a PDF','Annotate PDF'].includes(d[1]));fill?.layer?.remove();closeToolPages();fill=null;signaturePageCount=0;signaturePositions.clear();textPageCount=0;textEdits.clear();selectedTextItem=null;
    controls.replaceChildren();
    if (d[1] === 'Split PDF') controls.innerHTML = '<label>Pages to keep <input id="range" placeholder="1, 3" aria-label="Pages to keep"></label>';
    if (d[1] === 'Remove pages') controls.innerHTML = '<label>Pages to remove <input id="range" placeholder="2-3" aria-label="Pages to remove"></label>';
    if (d[1] === 'Form Pack') controls.innerHTML = '<label>Form <select id="packForm">'+FORMS.map(f=>`<option value="${f.id}">${f.name}</option>`).join('')+'</select></label><small id="packNote"></small><div id="packFiles" style="width:100%;display:grid;gap:9px"></div><div id="packReport" role="status" style="width:100%"></div>';
    if (d[1] === 'Scan to PDF') controls.innerHTML = '<label>Photo <input id="scanPage" type="number" min="1" value="1"></label><label>Edges <select id="scanEdges"><option value="auto">Find the page</option><option value="full">Use the whole photo</option><option value="skip">Leave this photo out</option></select></label><label>Clean up <select id="scanClean"><option value="color">Remove shadows</option><option value="mono">Black and white</option><option value="">Leave as is</option></select></label><label>Max size (KB) <input id="targetKb" type="number" min="1" placeholder="No limit"></label><small>Use Add files to add the next page. A dark surface behind the paper helps find its edges.</small>';
    if (d[1] === 'Unlock PDF') controls.innerHTML = '<label>PDF password <input id="pdfPassword" type="password" autocomplete="off"></label><small>Use this only for files you are allowed to open. For e-Aadhaar, the password is the first four letters of the name in capitals, then the birth year. The password stays in this browser.</small>';
    if (['Merge PDFs','Images to PDF'].includes(d[1])) controls.innerHTML = '<div id="fileList" style="width:100%;display:grid;gap:9px"></div><small>Files are used in the order you add them. Use Add files to add more.</small>';
    if (d[1] === 'Organize pages') controls.innerHTML = '<label>New page order <input id="order" placeholder="3, 1-2" aria-label="New page order"></label><label>Rotate clockwise <select id="rotateBy"><option value="0">No rotation</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></label><label>Pages to rotate <input id="rotatePages" placeholder="All pages" aria-label="Pages to rotate"></label><small>Pages you leave out of the order stay in the PDF, after the ones you list. Rotation uses the original page numbers.</small>';
    if (d[1] === 'Resize passport photo') controls.innerHTML = '<label>Form <select id="preset"><option value="">Custom size</option>'+FORMS.map(f=>`<optgroup label="${f.name}">${f.files.filter(x=>x.kind!=='pdf').map(x=>`<option value="${f.id}/${x.id}">${f.name}: ${x.label}</option>`).join('')}</optgroup>`).join('')+'</select></label><small id="presetNote" hidden></small><label>Width (px) <input id="width" type="number" min="1" max="6000" value="413"></label><label>Height (px) <input id="height" type="number" min="1" max="6000" value="531"></label><label>JPEG quality <input id="quality" type="number" min="0.1" max="1" step="0.05" value="0.9"></label><label>Min size (KB) <input id="minKb" type="number" min="0" placeholder="None"></label><label>Max size (KB) <input id="maxKb" type="number" min="1" placeholder="No limit"></label><label>Fit <select id="photoFit"><option value="center">Crop to center</option><option value="top">Crop, keep top</option><option value="whole">White borders</option></select></label><label>Clean up <select id="photoClean"><option value="">Leave as is</option><option value="ink">Signature or print on white</option></select></label><label>Name on photo <input id="stripName" placeholder="Optional"></label><label>Date on photo <input id="stripDate" type="date"></label><small>Add a name and date only if your notice asks for them.</small><div id="photoPreview" class="photo-preview" hidden><div class="photo-samples"><div><small>Original</small><img id="photoOriginal" alt="Original photo preview"></div><div><small>Preview JPG</small><img id="photoCanvas" alt="Live resized and compressed JPEG preview"></div></div><p id="photoStats" aria-live="polite">Choose a photo to preview the result.</p></div>';
    if (d[1] === 'Fill PDF form') controls.innerHTML = '<label>PDF page <input id="fillPage" type="number" min="1" value="1"></label><label>Added text size <input id="fillSize" type="number" min="5" max="72" value="11"></label><small>Fill the fields in the preview. To write where there is no field, click the page and type. Clear added text to remove it. Totals that a form works out itself are not updated.</small>';
    if (d[1] === 'Edit PDF text') controls.innerHTML = '<label>Selected text <textarea id="textReplacement" rows="3" placeholder="Click text on the page first"></textarea></label><button type="button" id="selectParagraph">Select whole paragraph</button><label class="check"><input id="flowParagraph" type="checkbox" checked> Move following text and allow continuation pages</label><label>Text column width (PDF points)<input id="textColumnWidth" type="number" min="12" max="2000" placeholder="Auto"></label><small class="hint">Click text on the page to edit it in place, or add text boxes and white-out from the toolbar. Original fonts and selectable text are kept; replacements must use characters the original font contains. Longer text wraps at the original size, moves following text in the same column and can add pages. One flowing paragraph per page; other edits on that page keep their lines.</small><details class="hint"><summary>Keyboard shortcuts</summary><p>Ctrl+F find and replace · Ctrl+Z / Ctrl+Y undo and redo · Enter saves text, Shift+Enter adds a line, Esc cancels · Tab to a text block, Delete removes it, Alt+arrows move it · arrows move a selected box or white-out, Alt+arrows resize · Add text or White-out from the keyboard places one on the current page.</p></details>';
    if (d[1] === 'Add a signature') controls.innerHTML = '<label>Signature style <select id="signatureMode"><option value="typed">Type a name</option><option value="draw">Draw</option><option value="image">Upload signature</option></select></label><label id="typedSignatureLabel">Signature text <input id="signature" placeholder="Type your name"></label><label id="imageSignatureLabel" hidden>Signature image <input class="sig-upload" id="signatureImage" type="file" accept="image/png,image/jpeg,image/webp"></label><div id="drawSignatureLabel" class="sig-draw" hidden></div><label>PDF page <input id="signaturePage" type="number" min="1" value="1"></label><small id="signatureHint">Type a name, then click the PDF page to place it.</small>';
    if (d[1] === 'Compress PDF') controls.innerHTML = '<label>Compression <select id="compressLevel"><option value="recommended" selected>Recommended · images at 150 dpi</option><option value="strong">Strong · images at 100 dpi</option><option value="extreme">Extreme · images at 72 dpi</option></select></label><label>Target size (KB) <input id="targetKb" type="number" min="1" placeholder="Optional"></label><small>Text stays selectable. With a target, stronger levels are tried first; pages become images only if the target still cannot be met.</small>';
    if (d[1] === 'Annotate PDF') controls.innerHTML = '<div id="annotPanel" class="an-panel"></div>';
    if (d[1] === 'Redact a PDF') controls.innerHTML = '<p class="hint">Drag across each sensitive area in the preview. On a touch screen, turn on Draw boxes first; turn it off to scroll. Pages you mark are flattened to images, so their original text and objects are not retained; other pages are kept as they are.</p>';
    if (d[1] === 'Extract PDF text') {
      controls.innerHTML = '<label>OCR language <select id="ocrLang"><option value="eng">English</option><option value="hin">Hindi</option><option value="eng+hin">English + Hindi</option></select></label><small>Reads selectable text directly and uses the chosen OCR language for scanned pages.</small><textarea id="textout" rows="8" readonly aria-label="Extracted text" placeholder="Extracted text appears here"></textarea><div id="textActions" hidden><button type="button" id="copyText">Copy text</button> <button type="button" id="saveText">Save as .txt</button></div>';
      document.getElementById('copyText').onclick = async () => {
        const out=document.getElementById('textout');
        try {
          await navigator.clipboard.writeText(out.value);
          setStatusKind('success');
          status.textContent='Text copied.';
        } catch {
          out.focus();out.select();
          setStatusKind('working');
          status.textContent='Text selected. Use your device’s Copy command.';
        }
      };
      document.getElementById('saveText').onclick = () => {
        setStatusKind('success');
        const out=document.getElementById('textout');
        download(new Blob([out.value],{type:'text/plain;charset=utf-8'}),'pdf-editor-text.txt');
        status.textContent='Text file download started.';
      };
    }
    if (d[1] === 'Redact a PDF') {
      const undo = document.createElement('button');
      undo.id = 'undoBox';
      undo.textContent = 'Undo last redaction';
      undo.disabled = true;
      undo.onclick = () => {
        const previous = boxUndo.pop();
        if (previous) { previous(); markEdited() }
        undo.disabled = !boxUndo.length;
      };
      controls.append(undo);
      placementControls(controls,'Add redaction',true,(x,y,w,h)=>{
        const n = +byId('redactPage')?.value;
        if(x+w>1 || y+h>1) { status.textContent='Keep the entire rectangle inside the page.';return }
        addBox(n,{x,y,w,h});
      });
    }
    if(d[1] === 'Add a signature') placementControls(controls,'Place signature',false,(x,y)=>{
      const n = +byId('signaturePage').value;
      if(!toolView?.slot(n))return;
      signaturePositions.set(n,[x,y]);
      toolView.goTo(n);
      markEdited();
      updateSignatureMarker();
    });
    if(d[1] === 'Fill PDF form') placementControls(controls,'Insert text',false,(x,y)=>{
      const n = +byId('fillPage').value, layer = toolView?.slot(n)?.querySelector('.page-layer');
      if(!layer)return;
      toolView.goTo(n);
      const r = layer.getBoundingClientRect();
      layer.dispatchEvent(new MouseEvent('click',{clientX:r.left+x*r.width,clientY:r.top+y*r.height}));
    });
    const go = document.createElement('button'); go.className='choose process'; go.textContent=buttonText(); go.onclick=()=>process(); controls.append(go);if(!['Form Pack','PDF pages to images','Extract PDF text','Compare documents',...ShoshinConvert.tools].includes(d[1])){const apply=document.createElement('button');apply.type='button';apply.id='applyDocument';apply.className='apply-document';apply.textContent='Apply to document';apply.title='Keep this result in the workspace, then choose another tool';apply.onclick=()=>process(true);controls.append(apply)}ShoshinPageTools.controls(d[1],controls);ShoshinConvert.controls(d[1],controls);
    if(d[1]==='Edit PDF text'){document.getElementById('textReplacement').oninput=saveTextReplacement;document.getElementById('textColumnWidth').oninput=saveTextReplacement;document.getElementById('flowParagraph').onchange=saveTextReplacement;document.getElementById('selectParagraph').onclick=selectWholeParagraph;signHelp.textContent='Click text on the page to edit it in place.'}
    if(d[1]==='Add a signature'){const modeSelect=document.getElementById('signatureMode'),upload=document.getElementById('signatureImage'),useSignature=blob=>{signaturePng=blob;if(signatureUrl)URL.revokeObjectURL(signatureUrl);signatureUrl=blob?URL.createObjectURL(blob):'';updateSignatureMarker()},pad=ShoshinSignaturePad(document.getElementById('drawSignatureLabel'),blob=>{if(modeSelect.value==='draw')useSignature(blob)});modeSelect.onchange=()=>{const mode=modeSelect.value;document.getElementById('typedSignatureLabel').hidden=mode!=='typed';document.getElementById('imageSignatureLabel').hidden=mode!=='image';document.getElementById('drawSignatureLabel').hidden=mode!=='draw';document.getElementById('signatureHint').textContent=mode==='image'?'Upload a dark signature on a light background. Click the PDF to place it.':mode==='draw'?'Draw in the box, then click the PDF page to place it.':'Type a name, then click the PDF page to place it.';useSignature(null);if(mode==='draw')pad.emit();else if(mode==='image'&&upload.files[0])upload.onchange({target:upload})};if(pad.remembered){modeSelect.value='draw';modeSelect.onchange()}document.getElementById('signature').oninput=updateSignatureMarker;document.getElementById('signaturePage').onchange=()=>{const n=+document.getElementById('signaturePage').value||1,r=toolView?.slot(n)?.getBoundingClientRect(),v=toolPages.getBoundingClientRect();if(!r||r.bottom<=v.top||r.top>=v.bottom)toolView?.goTo(n);updateSignatureMarker()};document.getElementById('signatureImage').onchange=async e=>{if(e.target.files[0]){try{signaturePng=await removeSignatureBackground(e.target.files[0]);if(signatureUrl)URL.revokeObjectURL(signatureUrl);signatureUrl=URL.createObjectURL(signaturePng);updateSignatureMarker();status.textContent='Signature background removed. Click the PDF to place it.'}catch(err){status.textContent=err.message}}};}
    if (d[1] === 'Compare documents') controls.insertAdjacentHTML('beforeend','<textarea id="textout" rows="5" readonly placeholder="Results appear here"></textarea>');
    if(d[1]==='Fill PDF form'){signHelp.textContent='Choose a PDF to see its fields here.';document.getElementById('fillPage').onchange=renderFillPage}
    if(d[1]==='Form Pack'){document.getElementById('packForm').onchange=()=>{packRows=[];renderPack()};renderPack()}if(d[1]==='Scan to PDF'){document.getElementById('scanPage').onchange=showScan;document.getElementById('scanEdges').onchange=()=>{const scan=currentScan();if(scan){scan.edges=document.getElementById('scanEdges').value;setEdges(scan);showScan()}}}
    updateChangeSummary();
    if(d[1]==='Resize passport photo'){document.getElementById('preset').onchange=applyPreset;['width','height','quality','minKb','maxKb','photoFit','photoClean','stripName','stripDate'].forEach(id=>document.getElementById(id).addEventListener('input',updatePhotoPreview))}if(d[1]==='Split PDF'||d[1]==='Remove pages')document.getElementById('range')?.addEventListener('input',updateChangeSummary);if(d[1]==='Compress PDF')['compressLevel','targetKb'].forEach(id=>document.getElementById(id).addEventListener('input',updateChangeSummary));if(d[1]==='Extract PDF text')document.getElementById('ocrLang').addEventListener('change',updateChangeSummary);
    if (reset) {
      filter='All tools';
      search.value='';
      filterTools();
      controls.replaceChildren();
      input.multiple = true;
      input.accept = toolInputAccept(definitions[0]);
    }
    if (waiting.length) setFiles(waiting);
    else refresh();
    if (navigate) {
      const url = new URL(location.href);
      url.hash = '';
      if (reset) url.searchParams.delete('tool');
      else url.searchParams.set('tool',Object.keys(deepLinks).find(k=>deepLinks[k]===d[1]));
      history.replaceState(null,'',url);
      window.scrollTo(0,0);
      (files.length ? toolSelect : byId('choose')).focus({preventScroll:true});
    }
  };
  byId('reset').onclick = () => active ? closeTab(active) : pick(definitions[2],true,true);
  byId('packShortcut').onclick = () => pick(definitions[0]);
  toolSelect.onchange = () => pick(definitions.find(d=>d[1]===toolSelect.value));
  const info = byId('info');
  function explain(title,text) {
    info.querySelector('h2').textContent = title;
    info.querySelector('p').textContent = text;
    info.showModal();
  }
  byId('privacy').onclick = () => explain('On-device processing','PDF Editor reads files in this tab. The site downloads its tools and OCR language data, but does not upload your documents. Start over to clear the selection. Copies you download stay on your device.');
  byId('help').onclick = () => explain('How it works','Open a PDF or image to preview it, or pick a tool first. Select a tool that fits your files, check its settings and save a copy. Edits save into your document automatically when you switch to a compatible tool. Apply to document saves immediately. Undo and Redo restore applied document versions. Download current saves the version shown; unapplied settings are saved only by the tool’s download action.');

  // Each entry maps to the tool definition above.
  const groups = ['Forms','Convert','Organize','Organize','Optimize','Organize','Protect','Organize','Convert','Convert','Forms','Forms','Edit','Protect','Forms','Convert','Edit','Edit','Edit','Edit','Edit','Protect','Convert','Convert','Convert','Convert','Convert','Convert'];
  const paths = [
    'M4 7h6l2 2h9v11H4z M7 7V3h11v6 M9 14l2 2 4-4',
    'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M2 12h20M8 8h8M8 16h8',
    'M4 4v3c0 6 8 3 8 9v5m8-17v3c0 6-8 3-8 9m-4 1 4 4 4-4',
    'M12 21v-6Q12 9 4 9V3m8 12q0-6 8-6V3M1 6l3-3 3 3m10 0 3-3 3 3',
    'M3 3l6 6m-6 0h6V3m12 0-6 6m0-6v6h6M3 21l6-6m-6 0h6v6m12 0-6-6m0 6v-6h6',
    'M4 3h10l5 5v13H4zM14 3v6h5M8 15h7',
    'M7 10V7a5 5 0 0 1 10 0M4 10h16v11H4zM12 14v3',
    'M3 3h7v8H3zM14 3h7v8h-7zM3 15h7v6H3zM14 18h7m-3-3 3 3-3 3',
    'M3 6h15v15H3zM6 3h15v15M3 18l5-6 4 4 2-2 4 4M13 10h1',
    'M4 3h11l5 5v13H4zM14 3v6h6M4 18l5-5 4 4 2-2 5 5M9 8h1',
    'M4 16l1-5L15 1l4 4L9 15zM13 3l4 4M3 21q7-5 10-2t8-2',
    'M4 2h15v20H4zM8 7h7M8 11h7m-7 5 2 2 5-5',
    'M4 6V3h16v3M12 3v13m-4 0h8M3 21h18',
    'M4 3h16v18H4zM8 7h8M7 11h10v3H7zM8 18h4',
    'M3 2h18v20H3zM9 9a3 3 0 1 1 6 0 3 3 0 1 1-6 0M6 19a6 5 0 0 1 12 0',
    'M3 7h15l-4-4m7 14H6l4 4M3 12h18',
    'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M8 8h8m-4 0v8m-2 0h4',
    'M3 4h7v16H3zM14 4h7v16h-7zM6 9h1m10 0h1M6 13h1', 'M4 4h16v11l-5 5H4zM15 20v-5h5M8 9h8M8 13h4',
    'M4 3h11l5 5v13H4zM14 3v6h6M12 10q-3.5 4-3.5 6.5a3.5 3.5 0 0 0 7 0Q15.5 14 12 10',
    'M4 3h16v18H4zM9 17h6M11 8l1.5-1v6',
    'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM9 11h6v5H9zM10 11V9a2 2 0 0 1 4 0v2',
    'M4 3h9l4 4v5M13 3v4h4M4 3v18h7M14 15l1.5 6 1.5-4 1.5 4 1.5-6', 'M7 3h10v18H7zM10 14l2-5 2 5m-3.2-2h2.4M3 7h3m-1-2 1 2-1 2',
    'M4 3h9l4 4v5M13 3v4h4M4 3v18h7M13 14h8v7h-8zM13 17.5h8M17 14v7', 'M3 4h18v16H3zM3 9h18M3 14h18M9 4v16M15 4v16',
    'M4 3h9l4 4v5M13 3v4h4M4 3v18h7M13 14h8v6h-8zM17 20v2', 'M3 4h18v12H3zM12 16v4m-4 0h8M8 12l3-3 2 2 3-3'
  ];
  const catalogue = [2,3,4,12,18,10,19,20,8,7,5,9,22,23,24,25,26,27,11,0,14,1,13,6,21,16,15,17].map(i=>definitions[i]);
  let filter = 'All tools';
  const search = byId('search');
  function filterTools(){
    const words = search.value.trim().toLowerCase().split(/\s+/);
    for(const el of grid.children) el.hidden = (filter !== 'All tools' && el.dataset.group !== filter) ||
      !words.every(word => el.dataset.search.includes(word));
    byId('empty').hidden = !!grid.querySelector('.tool:not([hidden])');
    for(const el of byId('categories').children) el.setAttribute('aria-pressed', el.textContent === filter);
  }
  for(const group of ['All tools','Organize','Edit','Convert','Optimize','Protect','Forms']){
    const button = document.createElement('button');
    button.textContent = group;
    button.onclick = () => {filter = group;filterTools()};
    byId('categories').append(button);
  }
  for(const d of catalogue){
    const i = definitions.indexOf(d), el = document.createElement('button');
    el.className='tool';
    el.dataset.name=d[1];
    el.dataset.group=groups[i];
    el.dataset.search=[...d,groups[i],i===2?'join combine':i===4?'shrink size reduce':i===14?'photo crop':i===10?'sign PDF draw':i===18?'markup annotation note pen shapes comment':i===16?'searchable':''].join(' ').toLowerCase();
    el.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[i]+'"/></svg><span><b>'+d[1]+'</b><small>'+d[2]+'</small></span>';
    el.onclick=()=>pick(d);
    grid.append(el);
  }
  search.oninput=filterTools;
  document.addEventListener('keydown',e=>{
    if(e.key==='/' && !e.ctrlKey && !e.metaKey && !info.open && !e.target.matches('input,textarea,select,[contenteditable]')){
      e.preventDefault();search.focus();
    }
    if(e.key==='Escape' && document.activeElement===search && search.value){
      filter='All tools';search.value='';filterTools();search.blur();
    }
  });
  byId('clearSearch').onclick=()=>{filter='All tools';search.value='';filterTools();search.focus()};
  filterTools();
  const deepLinks={fill:'Fill PDF form',unlock:'Unlock PDF','form-pack':'Form Pack',scan:'Scan to PDF',organize:'Organize pages',merge:'Merge PDFs',split:'Split PDF',compress:'Compress PDF',remove:'Remove pages','images-to-pdf':'Images to PDF','pdf-to-images':'PDF pages to images',signature:'Add a signature','edit-text':'Edit PDF text',redact:'Redact a PDF','photo-resize':'Resize passport photo','heic-to-jpg':'HEIC to JPG',ocr:'Extract PDF text',compare:'Compare documents',annotate:'Annotate PDF',watermark:'Add watermark','page-numbers':'Add page numbers',protect:'Protect PDF','pdf-to-word':'PDF to Word','word-to-pdf':'Word to PDF','pdf-to-excel':'PDF to Excel','excel-to-pdf':'Excel to PDF','pdf-to-powerpoint':'PDF to PowerPoint','powerpoint-to-pdf':'PowerPoint to PDF'};
  const requested=new URLSearchParams(location.search).get('tool');
  document.getElementById('choose').onclick=()=>input.click(); input.onchange=()=>{const list=[...input.files];input.value='';setFiles(list)};
  function setFiles(list){
    if(busy || !list.length) return;
    setStatusKind();
    const target = toolChosen ? current : definitions[0], officeTool = !toolChosen && ShoshinConvert.toolFor(list);
    if(officeTool){pick(definitions.find(d=>d[1]===officeTool)).then(()=>{if(toolChosen&&current[1]===officeTool)setFiles(list)});return}
    if(list.some(f=>!fitsTool(f,target))){
      status.textContent = office[target[3]] ? office[target[3]].needs : target[3]==='pdf' ? 'This tool needs a PDF file.' : target[3]==='image' ? 'This tool needs an image file.' : 'Choose PDFs or images only.';
      return;
    }
    if(!input.multiple && list.length>1){status.textContent='Choose one file at a time.';return}
    if (input.multiple) {
      list = list.filter(f=>!files.some(x=>x.name===f.name && x.size===f.size && x.lastModified===f.lastModified));
      if(!list.length){status.textContent='Already added. Choose another file.';return}
    }
    const batch = input.multiple ? [...files,...list] : list;
    try { Processing.selection(batch) }
    catch(e){setStatusKind('error');status.textContent=e.message;return}
    if(toolChosen && current[1]==='Compare documents' && batch.length>2){status.textContent='Compare takes two PDFs. Start over to choose a different pair.';return}
    if(!input.multiple && files.length){
      if(!confirmDiscard())return;
      dirty=false;
      fill?.doc.destroy().catch(()=>{});
      signaturePositions.clear();
      signCanvas.width=signCanvas.height=0;closeToolPages();
      signatureMarker.style.display=signatureTextMarker.style.display='none';
      signStage.querySelectorAll('.pdf-text-choice').forEach(el=>el.remove());
      if(byId('photoPreview')) byId('photoPreview').hidden=true;
      if(byId('pdfPassword')) byId('pdfPassword').value='';
    }
    byId('drop').after(status);
    files=batch;
    trackSelection();
    refresh();
    status.classList.add('selection');
    status.textContent=files.length===1 ? files[0].name+' · '+kb(files[0].size) : files.length+' files selected';
    if(!toolChosen) status.textContent+=' · Now choose a tool below.';
    status.dataset.selection=status.textContent;
    const name = toolChosen ? current[1] : '';
    const prepare = {
      'Redact a PDF':prepareRedactionPreview, 'Add a signature':prepareSignaturePreview,
      'Edit PDF text':prepareTextEditPreview, 'Resize passport photo':preparePhotoPreview,
      'Form Pack':renderPack, 'Scan to PDF':prepareScans, 'Fill PDF form':prepareFill, 'Annotate PDF':prepareAnnotate
    };
    if(ShoshinPageTools.prepares(name))prepare[name]=()=>ShoshinPageTools.prepare(name);
    if(ShoshinConvert.prepares(name))prepare[name]=()=>ShoshinConvert.prepare(name);
    if(prepare[name] && name!=='Form Pack') reader.close();
    else reader.open(files,files.length-list.length);
    if(byId('fileList'))renderFileList();
    prepare[name]?.();
  }
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')};drop.ondragleave=()=>drop.classList.remove('drag');drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');setFiles([...e.dataTransfer.files])};
  drop.onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){
      e.preventDefault();
      input.click();
    }
  };
  function renderFileList(){document.getElementById('fileList').replaceChildren(...files.map((file,n)=>{const label=document.createElement('label'),select=document.createElement('select');label.textContent=`${n+1}. ${file.name}`;label.style.cssText='overflow-wrap:anywhere;color:inherit';select.append(new Option('Include','include'),new Option('Leave out','skip'));select.value=leftOut.has(file)?'skip':'include';select.onchange=()=>leftOut[select.value==='skip'?'add':'delete'](file);label.append(select);return label}))}
  const bytes = f => f.arrayBuffer();
  const changeDescriptions={
    'Fill PDF form':'Saves a copy with your answers in its fields, which stay editable. Text you add by clicking becomes part of the page. If the PDF was digitally signed, that signature will no longer verify.',
    'Unlock PDF':'Opens the PDF with its password and saves a copy that needs none. Digital signatures will no longer verify on the copy, and fillable fields may stop working, so keep the original.',
    'Form Pack':'Checks each file against the limits in the official notice, fixes what it can, and downloads one ZIP with every file named. Your originals are not changed.',
    'Scan to PDF':'Crops each photo to the page, straightens it, evens out shadows and places it on an A4 page. The text is an image, so it is not selectable.',
    'Merge PDFs':'Combines the pages of the selected PDF files into one new PDF, in the order and rotation shown in the preview.',
    'Split PDF':'Creates a new PDF of the pages you select, or one PDF per part in a ZIP. Pages are copied, not converted.',
    'Compress PDF':'Re-encodes the images inside the PDF at a lower resolution. Text and drawings stay selectable. Only a KB target that cannot be met otherwise turns pages into images. If the result is not smaller, nothing is downloaded.',
    'Remove pages':'Creates a new PDF without the pages you remove. The other pages keep their order.',
    'Organize pages':'Creates a new PDF with the pages in the order and rotation shown in the preview. Pages you delete there are left out.',
    'Images to PDF':'Places each selected photo on its own PDF page.',
    'PDF pages to images':'Renders each PDF page as a separate PNG image download.',
    'Add a signature':'Adds your typed, drawn or cleaned signature image to the chosen page at the position you click.', 'Annotate PDF':'Adds highlights, notes, text, shapes and drawings as standard PDF annotations that other PDF apps can show, edit or delete. Flatten burns them into the pages instead.',
    'Edit PDF text':'Replaces selectable text you click in the preview. Matching font runs are combined; longer replacements wrap within the text column while preserving font and size. Exports stop when space is insufficient.',
    'Redact a PDF':'Rebuilds only the pages you mark as images, with the marked areas burned in. Other pages keep their text.',
    'Resize passport photo':'Resizes the photo to your pixel dimensions and exports a JPEG at the selected quality.',
    'HEIC to JPG':'Converts the selected image to a JPEG at its original pixel dimensions.',
    'Extract PDF text':'Uses OCR to return recognized text from the PDF pages. Choose Searchable PDF to keep the pages and add hidden, selectable text to scanned ones.',
    'Add watermark':'Adds your text or image to the chosen pages as shown in the preview. Text stays selectable; the original content is kept.',
    'Add page numbers':'Adds a page number to each chosen page at the spot shown in the preview. Numbers are real, selectable text.',
    'Protect PDF':'Saves an AES-256 encrypted copy that needs your password to open. Nobody can recover a forgotten password, so keep it safe.',
    'Compare documents':'Checks whether text extracted from two PDFs matches. It does not compare page layout or images.', ...ShoshinConvert.describe
  };
  function updateChangeSummary(){const p=document.getElementById('changeText');if(!p)return;let text=changeDescriptions[current[1]]||'Choose a tool to see how it changes your file.';if(current[1]==='Split PDF'||current[1]==='Remove pages'){const value=document.getElementById('range')?.value;if(value)text+=(current[1]==='Split PDF'?` Keeping pages ${value}.`:` Removing pages ${value}.`) }if(current[1]==='Compress PDF'){const level=COMPRESS[document.getElementById('compressLevel')?.value];const kb=document.getElementById('targetKb')?.value;if(kb)text=`Makes the PDF ${kb} KB or smaller at the best quality that fits. Text stays selectable only if the PDF fits without converting pages to images.`;else if(level)text+=` Images at up to ${level.dpi} dpi, JPEG quality ${Math.round(level.q*100)}%.`}if(current[1]==='Resize passport photo'){const w=document.getElementById('width')?.value||413,h=document.getElementById('height')?.value||531,q=document.getElementById('quality')?.value||.9;const maxSize=document.getElementById('maxKb')?.value;text=`Resizes to ${w} × ${h} pixels without stretching and exports a JPEG at ${maxSize?`up to ${Math.round(+q*100)}% quality, ${maxSize} KB or smaller`:`${Math.round(+q*100)}% quality`}.`}if(current[1]==='Add a signature'){const page=document.getElementById('signaturePage')?.value||1,mode=({image:'your uploaded signature image',draw:'your drawn signature'})[document.getElementById('signatureMode')?.value]||'your typed signature';text=`Adds ${mode} to page ${page} at the placement shown in the preview.`}if(current[1]==='Edit PDF text'){const count=[...textEdits.values()].reduce((n,m)=>n+m.size,0);text=selectedTextItem?`Page ${selectedTextItem.page}: “${selectedTextItem.item.str}” will be replaced with “${document.getElementById('textReplacement')?.value??selectedTextItem.item.str}”. ${count} text change${count===1?'':'s'} queued.`:count?`${count} change${count===1?'':'s'} queued. Download, or switch tools to keep ${count===1?'it':'them'} in the document.`:'Click text on the page to edit it, or add a text box.'}if(current[1]==='Extract PDF text'){const lang=document.getElementById('ocrLang')?.selectedOptions[0]?.text;if(lang)text+=` Recognition language: ${lang}.`}p.textContent=text}
  // KB means 1000 bytes here, so a result also fits forms that count 1024.
  const kbLimit=id=>{const raw=document.getElementById(id)?.value;if(!raw)return 0;if(!(+raw>0))throw Error('Enter a size in KB above 0.');return +raw*1000};
  const toBlob=(canvas,type,q)=>new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('This file is too large for your browser to process.')),type,q));
  async function openImage(file){const load=async blob=>{const img=new Image();img.src=URL.createObjectURL(blob);try{await img.decode();if(img.naturalWidth*img.naturalHeight>32e6)throw new RangeError('Image exceeds 32 megapixels. Resize it before opening.')}catch(e){URL.revokeObjectURL(img.src);throw e}return img};try{return await load(file)}catch(e){if(e instanceof RangeError)throw e;if(!/hei[cf]/i.test(file.type+file.name))throw Error('Your browser could not open this image.');if(!window.HeicTo)await loadScript('/vendor/heic-to-1.6.7/heic-to.js','the HEIC converter');let jpg;try{jpg=await HeicTo({blob:file,type:'image/jpeg',quality:.95})}catch(err){throw Error('This HEIC photo could not be converted.')}return load(jpg)}}
  function photoToCanvas(img,w,h,fit){const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),iw=img.naturalWidth||img.width,ih=img.naturalHeight||img.height,scale=(fit==='whole'?Math.min:Math.max)(w/iw,h/ih);ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);ctx.imageSmoothingQuality='high';ctx.drawImage(halveTo(img,iw,ih,iw*scale,ih*scale),(w-iw*scale)/2,fit==='top'?0:(h-ih*scale)/2,iw*scale,ih*scale);return c}
  // One big downscale skips pixels, so thin signature lines turn dashed; halving first keeps them solid.
  function halveTo(img,iw,ih,tw,th){let src=img;while(iw/2>=tw&&ih/2>=th){iw=Math.round(iw/2);ih=Math.round(ih/2);const n=document.createElement('canvas');n.width=iw;n.height=ih;const x=n.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(src,0,0,iw,ih);src=n}return src}
  async function jpegWithin(canvas,q,limit,min=0){let blob=await toBlob(canvas,'image/jpeg',q);if(limit&&blob.size>limit){let lo=.1,hi=q;blob=await toBlob(canvas,'image/jpeg',lo);if(blob.size>limit)throw Error(`This image needs at least ${Math.ceil(blob.size/1000)} KB at these dimensions. Use smaller dimensions or a higher limit.`);for(let i=0;i<7;i++){const mid=(lo+hi)/2,next=await toBlob(canvas,'image/jpeg',mid);if(next.size<=limit){lo=mid;blob=next}else hi=mid}q=lo}else if(blob.size<min&&q<1)return jpegWithin(canvas,1,limit,min);return blob.size<min?{blob:await padJpeg(blob,min),q,padded:true}:{blob,q}}
  // Minimums use 1024 bytes per KB and maximums 1000, so results pass whichever way a form counts.
  const kbRange=(min,max)=>{if(max&&min*1024>max*1000)throw Error('The minimum size must be below the maximum size.');return [max*1000,min*1024]};
  function drawStrip(canvas,text){const h=Math.round(canvas.height*.13),ctx=canvas.getContext('2d'),y=canvas.height-h;let size=h*.62;const font=()=>ctx.font=`600 ${size}px Arial,sans-serif`;font();while(size>6&&ctx.measureText(text).width>canvas.width*.94){size-=1;font()}ctx.fillStyle='#fff';ctx.fillRect(0,y,canvas.width,h);ctx.fillStyle='#000';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(text,canvas.width/2,y+h/2)}
  function fitPhoto(img,{w,h,fit,clean,strip}){let source=img;if(clean){source=inkCache.get(img);if(source===undefined)inkCache.set(img,source=inkOnly(img));if(!source)throw Error('No dark ink found. Use dark ink on light paper.');fit='whole'}const photoHeight=strip?h-Math.round(h*.13):h,canvas=photoToCanvas(source,w,photoHeight,fit);if(!strip)return canvas;const out=newCanvas(w,h);out.getContext('2d').drawImage(canvas,0,0);drawStrip(out,strip);return out}
  const inkCache=new WeakMap();
  function makePhoto(img){const val=id=>document.getElementById(id).value,w=+val('width'),h=+val('height'),q=+val('quality');if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>6000||h>6000||w*h>16000000||q<.1||q>1)throw Error('Use dimensions up to 6,000 px and a total of 16 megapixels; JPEG quality must be 0.1–1.');const strip=[val('stripName').trim(),val('stripDate').split('-').reverse().join('-')].filter(Boolean).join('  '),[limit,min]=kbRange(kbLimit('minKb')/1000,kbLimit('maxKb')/1000);return jpegWithin(fitPhoto(img,{w,h,fit:val('photoFit'),clean:val('photoClean'),strip}),q,limit,min)}
  function formNote(host,form,text=''){host.replaceChildren();const link=document.createElement('a');link.href=form.source;link.target='_blank';link.rel='noopener noreferrer';link.style.cssText='color:inherit;text-decoration:underline';host.style.color='inherit';link.textContent='Official notice';const due = Date.now() >= Date.parse(form.reviewBy+'T00:00:00Z');
    host.append(due?'Review overdue. Confirm these settings on the portal first. ':'',text?text+' ':'',link,`, checked ${form.checked}. `, 'Check manually — '+form.manual.join(' '));host.hidden=false}
  function applyPreset(){const [formId,fileId]=document.getElementById('preset').value.split('/'),form=FORMS.find(f=>f.id===formId),spec=form?.files.find(f=>f.id===fileId),note=document.getElementById('presetNote');if(!spec){note.hidden=true;return}const values={width:spec.px[0],height:spec.px[1],minKb:spec.min||'',maxKb:spec.max,photoFit:spec.kind==='photo'?'center':'whole',photoClean:spec.kind==='photo'?'':'ink',stripName:'',stripDate:''};for(const id in values)document.getElementById(id).value=values[id];formNote(note,form,[spec.basis==='derived'?'Pixel values calculated from physical dimensions at 200 DPI. Verify DPI separately.':spec.basis==='suggested'?'Suggested dimensions. The portal may allow other sizes.':'Dimensions from the notice.',spec.note].filter(Boolean).join(' '));updatePhotoPreview()}
  async function preparePhotoPreview(){const file=files[0];photoImage=null;try{const img=await openImage(file);if(files[0]!==file||current[1]!=='Resize passport photo'){URL.revokeObjectURL(img.src);return}if(photoImageUrl)URL.revokeObjectURL(photoImageUrl);photoImageUrl=img.src;photoImage=img;document.getElementById('photoOriginal').src=photoImageUrl;document.getElementById('photoPreview').hidden=false;updatePhotoPreview()}catch(e){if(files[0]===file)status.textContent=e.message}}
  async function updatePhotoPreview(){updateChangeSummary();if(!photoImage)return;const seq=++photoPreviewSeq,stats=document.getElementById('photoStats');try{const {blob,q,padded}=await makePhoto(photoImage);if(seq!==photoPreviewSeq)return;const preview=document.getElementById('photoCanvas');if(preview){if(preview.dataset.url)URL.revokeObjectURL(preview.dataset.url);preview.dataset.url=URL.createObjectURL(blob);preview.src=preview.dataset.url}stats.textContent=`Output preview: ${document.getElementById('width').value} × ${document.getElementById('height').value} px · JPEG quality ${Math.round(q*100)}% · size ${(blob.size/1000).toFixed(1)} KB${padded?' (filled up to the minimum)':''}`}catch(e){if(seq===photoPreviewSeq&&stats)stats.textContent=e.message}}
  async function removeSignatureBackground(file){const img=await openImage(file),ink=inkOnly(img);URL.revokeObjectURL(img.src);if(!ink)throw Error('No dark signature found. Use a dark signature on a light background.');return toBlob(ink,'image/png')}
  function textImage(text,font='italic 100px Georgia,serif'){const c=document.createElement('canvas'),ctx=c.getContext('2d');ctx.font=font;c.width=Math.ceil(ctx.measureText(text).width)+40;c.height=180;ctx.font=font;ctx.fillStyle='#202020';ctx.textBaseline='middle';ctx.fillText(text,20,90);return toBlob(c,'image/png')}
  // Signature, Fill PDF form and Redact draw every page in one scroll through preview.js. Edit PDF text keeps #signStage.
  let toolView=null,toolDoc=null;
  const toolPages=byId('toolPages');
  function closeToolPages(keepBar){toolPages.classList.remove('draw-mode');if(!keepBar)document.querySelector('.page-tools')?.remove();toolView?.destroy();if(toolDoc?.own)toolDoc.doc.destroy().catch(()=>{});toolView=toolDoc=null;toolPages.hidden=true;signStage.hidden=false;signStage.append(signatureMarker,signatureTextMarker)}
  async function openToolPages(doc,{own=false,...options}){closeToolPages(true);toolDoc={doc,own};signStage.hidden=true;toolPages.hidden=false;const view=toolView=(options.mount||mountPdfPages)(toolPages,doc,{label:'PDF page',...options});await view.ready;return view}
  ShoshinConvert.init({files:()=>files,open:openToolPages});
  ShoshinPageTools.init({files:()=>files,leftOut:()=>leftOut,applying:()=>applying,open:openToolPages,moveFile(from,to){files.splice(to,0,...files.splice(from,1));if(byId('fileList'))renderFileList()}});
  function pageLayer(slot,n){const layer=document.createElement('div');layer.className='page-layer';layer.dataset.page=n;slot.append(layer);return layer}
  function updateSignatureMarker(){const page=+(document.getElementById('signaturePage')?.value||1);if(!signaturePositions.has(page))signaturePositions.set(page,[.5,.5]);const pos=signaturePositions.get(page),layer=toolView?.slot(page)?.querySelector('.page-layer'),imageMode=document.getElementById('signatureMode')?.value!=='typed';if(layer)layer.append(signatureMarker,signatureTextMarker);signatureMarker.style.left=signatureTextMarker.style.left=pos[0]*100+'%';signatureMarker.style.top=signatureTextMarker.style.top=pos[1]*100+'%';signatureMarker.style.display=layer&&imageMode&&signatureUrl?'block':'none';if(imageMode&&signatureUrl)signatureMarker.src=signatureUrl;signatureTextMarker.style.display=layer&&!imageMode?'block':'none';signatureTextMarker.textContent=document.getElementById('signature')?.value||'Your signature';updateChangeSummary()}
  async function renderSignaturePage(){if(!files.length)return;const file=files[0];try{const doc=await Processing.pdf({isEvalSupported:false,data:await bytes(file)}).promise;if(files[0]!==file||current[1]!=='Add a signature')return doc.destroy();signaturePageCount=doc.numPages;const control=document.getElementById('signaturePage');control.max=doc.numPages;if(+control.value>doc.numPages)control.value=doc.numPages;await openToolPages(doc,{own:true,decorate:(slot,n,view)=>{const layer=pageLayer(slot,n);let down;layer.onpointerdown=e=>{const r=layer.getBoundingClientRect();down=[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height];control.value=n};/* read at pointerdown: the page field's change (fired by this click's blur) must not scroll first */layer.onpointercancel=()=>{down=null};
      layer.onpointerup=e=>{if(e.pointerType==='touch'&&down)place(e)};
      layer.onclick=e=>{if(down||!e.detail)place(e)};
      const place=e=>{const r=layer.getBoundingClientRect(),[fx,fy]=down||[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height];down=null;markEdited();control.value=n;signaturePositions.set(n,Object.assign([fx,fy],{pdf:view.convertToPdfPoint(fx*view.width,fy*view.height)}));updateSignatureMarker()}}});if(+control.value>1)toolView.goTo(+control.value);updateSignatureMarker()}catch(e){status.textContent='Could not preview this PDF. '+e.message}}
  async function prepareSignaturePreview(){await renderSignaturePage()}
  async function prepareTextEditPreview(){selectedTextItem=null;textEdits.clear();document.getElementById('textReplacement').value='';const pageInput=document.getElementById('textEditPage');try{const doc=await pdfjsLib.getDocument({isEvalSupported:false,data:await bytes(files[0])}).promise;textPageCount=doc.numPages;pageInput.max=doc.numPages;pageInput.value='1';await renderTextEditPage()}catch(e){status.textContent='Could not open this PDF. '+e.message}}
  async function renderTextEditPage(){if(!files.length)return;try{selectedTextItem=null;flowPreviewOffset=0;document.getElementById('textReplacement').value='';signHelp.textContent='Click existing text in the preview to select it for replacement.';signCanvas.onclick=null;signatureMarker.style.display='none';signatureTextMarker.style.display='none';signStage.querySelectorAll('.pdf-text-choice').forEach(x=>x.remove());const pageNum=Math.max(1,Math.min(textPageCount,+document.getElementById('textEditPage').value||1)),doc=await pdfjsLib.getDocument({isEvalSupported:false,data:await bytes(files[0])}).promise,page=await doc.getPage(pageNum),base=page.getViewport({scale:1}),vp=page.getViewport({scale:Math.min(1.15,660/base.width)});signCanvas.width=vp.width;signCanvas.height=vp.height;await page.render({canvasContext:signCanvas.getContext('2d'),viewport:vp}).promise;const content=await page.getTextContent(),sx=signCanvas.clientWidth/signCanvas.width,sy=signCanvas.clientHeight/signCanvas.height;let index=0;const occurrences=new Map();for(const item of content.items){if(!item.str||!item.str.trim())continue;const tx=pdfjsLib.Util.transform(vp.transform,item.transform),height=Math.max(7,Math.hypot(tx[2],tx[3])),x=Math.max(0,tx[4]),y=Math.max(0,tx[5]-height),w=Math.max(height*.4,item.width*vp.scale),box={x:x/vp.width,y:y/vp.height,w:Math.min(w,vp.width-x)/vp.width,h:Math.min(height,vp.height-y)/vp.height},button=document.createElement('button');button.type='button';button.className='pdf-text-choice';button.textContent=item.str;button.title='Replace: '+item.str;button.dataset.box=JSON.stringify({x,y,w,height});button.dataset.page=pageNum;button.dataset.index=index;button.style.left=(signCanvas.offsetLeft+x*sx)+'px';button.style.top=(signCanvas.offsetTop+y*sy)+'px';button.style.width=(Math.max(8,w*sx))+'px';button.style.height=(Math.max(8,height*sy))+'px';const itemIndex=index++,occurrence=occurrences.get(item.str)||0;occurrences.set(item.str,occurrence+1);try{const font=page.commonObjs.get(item.fontName);button.dataset.font=font.loadedName||''}catch{}button.onclick=()=>{selectedTextItem={page:pageNum,index:itemIndex,item,box,occurrence,sourceItems:content.items.filter(x=>x.str?.trim())};const edits=textEdits.get(pageNum),edit=edits?.get(itemIndex);document.getElementById('textReplacement').value=edit?.replacement??item.str;document.getElementById('textColumnWidth').value=edit?.columnWidth||'';document.getElementById('flowParagraph').checked=edit?.paragraphFlow!==false;signStage.querySelectorAll('.pdf-text-choice').forEach(el=>el.classList.remove('is-selected'));button.classList.add('is-selected');updateChangeSummary()};const saved=textEdits.get(pageNum)?.get(itemIndex);if(saved)button.classList.add('is-selected');signStage.append(button)}previewTextEdits();signStage.classList.remove('native-text-preview');scheduleNativePreview();if(!content.items.some(item=>item.str?.trim()))signHelp.textContent='No selectable text was found on this page. Scanned pages need OCR first.';updateChangeSummary()}catch(e){status.textContent='Could not preview this PDF. '+e.message}}
  function positionTextChoices(){const sx=signCanvas.clientWidth/signCanvas.width,sy=signCanvas.clientHeight/signCanvas.height;if(!Number.isFinite(sx)||!Number.isFinite(sy))return;signStage.querySelectorAll('.pdf-text-choice[data-box]').forEach(button=>{const {x,y,w,height}=JSON.parse(button.dataset.box);button.style.left=(signCanvas.offsetLeft+x*sx)+'px';button.style.top=(signCanvas.offsetTop+y*sy)+'px';button.style.width=Math.max(8,w*sx)+'px';button.style.height=Math.max(8,height*sy)+'px'});previewTextEdits()}
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(positionTextChoices).observe(signCanvas);
  else addEventListener('resize',positionTextChoices);
  function previewTextEdits(){signStage.querySelectorAll('.pdf-text-choice[data-box]').forEach(button=>{const edit=textEdits.get(+button.dataset.page)?.get(+button.dataset.index);button.classList.toggle('has-replacement',!!edit);if(edit){button.textContent=edit.replacement;const {height,w}=JSON.parse(button.dataset.box),scale=signCanvas.clientWidth/signCanvas.width;let size=Math.max(7,height*scale*.82);const ctx=document.createElement('canvas').getContext('2d');ctx.font=size+'px Arial';while(ctx.measureText(edit.replacement).width>w*scale&&size>5){size--;ctx.font=size+'px Arial'}button.style.fontSize=size+'px';if(button.dataset.font)button.style.fontFamily='"'+button.dataset.font+'", Arial, sans-serif'}})}
  let textPreviewTimer,textPreviewToken=0,flowPreviewOffset=0;
  function scheduleNativePreview(){clearTimeout(textPreviewTimer);signStage.classList.add('native-text-preview');const token=++textPreviewToken;if(!selectedTextItem&&![...textEdits.values()].some(edits=>edits.size)){signStage.classList.remove('native-text-preview');return}signHelp.textContent='Updating PDF layout…';const sourceFile=files[0],pageNum=+(byId('textEditPage')?.value||1),snapshot=structuredClone(textEdits);textPreviewTimer=setTimeout(async()=>{if(!sourceFile||current[1]!=='Edit PDF text'||!toolChosen)return;let doc;try{const data=await PDFEditorText.replace(sourceFile,snapshot);const sourceOutputPage=data.sourcePages?.[pageNum-1]||pageNum;doc=await pdfjsLib.getDocument({data,isEvalSupported:false}).promise;const previewNumber=Math.max(1,Math.min(doc.numPages,sourceOutputPage+flowPreviewOffset)),page=await doc.getPage(previewNumber),base=page.getViewport({scale:1}),vp=page.getViewport({scale:Math.min(1.15,660/base.width)}),canvas=document.createElement('canvas');canvas.width=vp.width;canvas.height=vp.height;await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;if(token!==textPreviewToken||files[0]!==sourceFile||current[1]!=='Edit PDF text'||+(byId('textEditPage')?.value||1)!==pageNum)return;signCanvas.getContext('2d').clearRect(0,0,signCanvas.width,signCanvas.height);signCanvas.getContext('2d').drawImage(canvas,0,0,signCanvas.width,signCanvas.height);signStage.classList.add('native-text-preview');signStage.classList.toggle('preview-continuation',previewNumber!==sourceOutputPage);byId('flowPreviewPages').hidden=doc.numPages<=1;byId('flowPreviewPosition').textContent='Preview '+previewNumber+' / '+doc.numPages;byId('flowPrev').disabled=previewNumber<=1;byId('flowNext').disabled=previewNumber>=doc.numPages;signHelp.textContent=previewNumber===sourceOutputPage?'Live PDF preview. Original fonts and sizes preserved. Click an original text area to edit.':'Continuation preview. Return to the original preview page to edit this paragraph.';}catch(error){if(token===textPreviewToken&&current[1]==='Edit PDF text'){signHelp.textContent='Preview unchanged: '+error.message+' Your draft is kept.'}}finally{if(doc)await doc.destroy()}},350)}
  function selectWholeParagraph(){if(!selectedTextItem)return;const selected=selectedTextItem,items=selected.sourceItems,at=selected.index,fontsize=item=>Math.hypot(item.transform[2],item.transform[3]);
    function connected(a,b){const ay=a.transform[5],by=b.transform[5],h=Math.max(fontsize(a),fontsize(b));if(Math.abs(ay-by)<h*.55)return b.transform[4]>=a.transform[4]-1;return ay>by&&ay-by<h*2&&Math.abs(a.transform[4]-b.transform[4])<h*2&&Math.max(fontsize(a),fontsize(b))/Math.min(fontsize(a),fontsize(b))<1.3;}
    let first=at,last=at;while(first>0&&connected(items[first-1],items[first]))first--;while(last+1<items.length&&connected(items[last],items[last+1]))last++;
    const original=items.slice(first,last+1).map(x=>x.str).join(' ').replace(/\s+/g,' ').trim(),prior=byId('textReplacement').value,changed=prior!==selected.item.str;let replacement=original;if(changed){const offset=original.indexOf(selected.item.str);if(offset>=0)replacement=original.slice(0,offset)+prior+original.slice(offset+selected.item.str.length);}
    const map=textEdits.get(selected.page);if(map)map.delete(selected.index);selectedTextItem={...selected,index:first,item:{...items[first],str:original},occurrence:0};byId('textReplacement').value=replacement;byId('flowParagraph').checked=true;saveTextReplacement();signHelp.textContent='Whole paragraph selected. Review the text before editing; unchanged words retain their original styles.';
  }
  function saveTextReplacement(){if(!selectedTextItem)return;const {page,index,item,box,occurrence}=selectedTextItem,value=document.getElementById('textReplacement').value;let edits=textEdits.get(page);if(!edits){edits=new Map();textEdits.set(page,edits)}const columnWidth=Number(document.getElementById('textColumnWidth').value)||0;const offset=edits.get(index)?.offset;if(value===item.str&&!columnWidth&&!offset)edits.delete(index);else edits.set(index,{box,original:item.str,replacement:value,occurrence,columnWidth,paragraphFlow:!offset&&byId('flowParagraph').checked,anchor:{x:item.transform[4],y:item.transform[5]},offset});previewTextEdits();updateChangeSummary();textCheckpoint();scheduleNativePreview()}
  const downloadSuffix={'Merge PDFs':'merged','Split PDF':'split','Remove pages':'pages-removed','Fill PDF form':'filled','Resize passport photo':'resized'};
  const outputName=name=>{const origin=(revisions[0]?.files[0]||files[0])?.name;if(!origin||!name.startsWith('shoshin'))return name;const stem=origin.replace(/\.[^.]+$/,'').replace(/-edited$/,'');return name.replace(/^shoshin(-[^.]+)?/,(m,suffix)=>stem+(suffix||(downloadSuffix[current[1]]?'-'+downloadSuffix[current[1]]:'')))};
  const download = (blob,name) => {Processing.check();name=outputName(name);if(applying){pendingResult={blob,name};return}saveBlob(blob,name)};
  const saveBlob = (blob,name)=>{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)};
  async function renderPage(page,scale){const vp=Processing.viewport(page,scale),c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;return c}
  // Builds a PDF from page JPEGs, trying each quality in turn, and returns the first result within the limit.
  // Each page is {width, height, draw(scale)}, where draw returns a canvas.
  async function rasterPdf(sources,scale,qualities,limit){const pages=[];for(const [n,{width,height,draw}] of sources.entries()){await Processing.step('Rendering page',n+1,sources.length);status.textContent=`Working on page ${n+1} of ${sources.length}…`;const canvas=await draw(scale),blobs=[];for(const q of qualities)blobs.push(await toBlob(canvas,'image/jpeg',q));canvas.width=canvas.height=0;pages.push({width,height,blobs})}for(let i=0;i<qualities.length;i++){if(pages.reduce((sum,p)=>sum+p.blobs[i].size,0)>limit)continue;const out=await PDFDocument.create();for(const {width,height,blobs} of pages){const img=await out.embedJpg(await blobs[i].arrayBuffer());out.addPage([width,height]).drawImage(img,{x:0,y:0,width,height})}const data=await out.save();if(data.length<=limit)return data}return null}
  async function pdfPages(blob){const doc=await Processing.pdf({isEvalSupported:false,data:await bytes(blob)},true).promise,pages=[];for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n),{width,height}=page.getViewport({scale:1});pages.push({width,height,draw:scale=>renderPage(page,scale)})}return pages}
  async function fitPages(pages,limit){for(const scale of [2,1.5,1.1,.8]){const data=await rasterPdf(pages,scale,[.85,.7,.55,.4],limit);if(data)return {data,note:scale<1.5?' Quality was reduced a lot to fit, so check that small text is readable.':' Check that small text is readable.'}}throw Error('This PDF cannot reach that size and stay readable. Remove pages, split it, or use a higher target.')}
  async function fitPdf(blob,limit){try{const data=await (await PDFDocument.load(await bytes(blob))).save();if(data.length<=limit)return {data,note:' Text is still selectable.'}}catch(e){/* pdf-lib cannot re-save every PDF; page images still work */}return fitPages(await pdfPages(blob),limit)}
  // Compress: re-encode embedded images at a target resolution and leave text and drawings as vectors.
  const COMPRESS={recommended:{dpi:150,q:.75},strong:{dpi:100,q:.6},extreme:{dpi:72,q:.45}};
  const pdfName=o=>o instanceof PDFLib.PDFName?o.toString():'';
  // Decodes one image XObject to a canvas-ready source, or null when it is a kind we leave alone (masks, CMYK, palettes, predictors).
  async function imageSource(ctx,s){const d=s.dict,get=k=>ctx.lookup(d.get(PDFName.of(k))),f=get('Filter'),filters=f instanceof PDFLib.PDFArray?f.asArray().map(pdfName):f?[pdfName(f)]:[];
    if(filters.length>1||get('ImageMask')?.asBoolean?.()||get('Decode')||get('Mask') instanceof PDFLib.PDFArray||get('BitsPerComponent')?.asNumber()!==8)return null;
    const cs=get('ColorSpace'),csName=cs instanceof PDFLib.PDFArray?pdfName(cs.get(0)):pdfName(cs),comps={'/DeviceRGB':3,'/DeviceGray':1,'/ICCBased':cs instanceof PDFLib.PDFArray&&ctx.lookup(cs.get(1))?.dict?.get(PDFName.of('N'))?.asNumber()}[csName];
    if(comps!==1&&comps!==3)return null;const w=get('Width').asNumber(),h=get('Height').asNumber();
    if(w*h>32e6||w>16384||h>16384)return null;
    if(filters[0]==='/DCTDecode')return createImageBitmap(new Blob([s.contents],{type:'image/jpeg'}));
    if(filters.length&&filters[0]!=='/FlateDecode'||(ctx.lookup(get('DecodeParms')?.get?.(PDFName.of('Predictor')))?.asNumber?.()||1)>1)return null;
    const raw=filters.length?PDFLib.decodePDFRawStream(s).decode():s.contents;if(raw.length<w*h*comps)return null;const px=new ImageData(w,h),out=px.data;
    for(let i=0,j=0;i<w*h;i++,j+=comps){const v=raw[j];out[i*4]=v;out[i*4+1]=comps===3?raw[j+1]:v;out[i*4+2]=comps===3?raw[j+2]:v;out[i*4+3]=255}
    return createImageBitmap(px)}
  async function shrinkImages(data,{dpi,q}){const pdf=await PDFDocument.load(data,{updateMetadata:false}),ctx=pdf.context,need=new Map(),forms=new Set();
    // shortcut: assumes each image is drawn at most as large as its page (aspect kept), so small logos keep more pixels than they need; reading every draw's matrix would be exact.
    const visit=(res,pw,ph)=>{const xo=ctx.lookup(res?.get?.(PDFName.of('XObject')));if(!(xo instanceof PDFLib.PDFDict))return;for(const [,ref] of xo.entries()){const s=ref instanceof PDFLib.PDFRef&&ctx.lookup(ref);if(!(s instanceof PDFLib.PDFRawStream))continue;const sub=pdfName(s.dict.get(PDFName.of('Subtype')));
      if(sub==='/Form'&&!forms.has(ref.tag)){forms.add(ref.tag);visit(ctx.lookup(s.dict.get(PDFName.of('Resources'))),pw,ph)}
      else if(sub==='/Image'){const w=ctx.lookup(s.dict.get(PDFName.of('Width')))?.asNumber(),h=ctx.lookup(s.dict.get(PDFName.of('Height')))?.asNumber();if(!w||!h)continue;const scale=Math.min(1,dpi/72*Math.min(pw/w,ph/h));need.set(ref.tag,{ref,s,w,h,scale:Math.max(scale,need.get(ref.tag)?.scale||0)})}}};
    for(const page of pdf.getPages()){const {width,height}=page.getSize();visit(page.node.Resources(),width,height)}
    let images=0;for(const [i,{ref,s,w,h,scale}] of [...need.values()].entries()){await Processing.step('Compressing image',i+1,need.size);status.textContent=`Re-encoding image ${i+1} of ${need.size}…`;let src;try{src=await imageSource(ctx,s)}catch(e){src=null}if(!src)continue;
      const c=document.createElement('canvas'),nw=c.width=Math.max(1,Math.round(w*scale)),nh=c.height=Math.max(1,Math.round(h*scale));const g=c.getContext('2d');g.imageSmoothingQuality='high';g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(src,0,0,c.width,c.height);src.close?.();
      const jpg=new Uint8Array(await (await toBlob(c,'image/jpeg',q)).arrayBuffer());c.width=c.height=0;if(jpg.length>=s.contents.length*.95)continue;
      const dict={Type:'XObject',Subtype:'Image',Width:nw,Height:nh,ColorSpace:'DeviceRGB',BitsPerComponent:8,Filter:'DCTDecode'},keep=['SMask','Mask','Interpolate','Intent'];
      const next=ctx.stream(jpg,dict);for(const k of keep){const v=s.dict.get(PDFName.of(k));if(v)next.dict.set(PDFName.of(k),v)}ctx.assign(ref,next);images++}
    dropUnreachable(pdf);return {data:await pdf.save({useObjectStreams:true,updateFieldAppearances:false}),images,found:need.size}}
  async function compressPdf(file){const limit=kbLimit('targetKb'),level=document.getElementById('compressLevel')?.value||'recommended',order=Object.keys(COMPRESS),src=await bytes(file);
    if(limit&&file.size<=limit)throw Error(`This PDF is already ${(file.size/1000).toFixed(1)} KB, within your target. Use your original file.`);
    let best=null;for(const key of limit?order.slice(order.indexOf(level)):[level]){let r;try{r=await shrinkImages(src,COMPRESS[key])}catch(e){Processing.check();break /* pdf-lib cannot open it; page images below */}r.key=key;if(!best||r.data.length<best.data.length)best=r;if(!limit||r.data.length<=limit||!r.found)break}
    const said=r=>r.images?` ${r.images} of ${r.found} image${r.found===1?'':'s'} re-encoded at up to ${COMPRESS[r.key].dpi} dpi; text and drawings stay sharp and selectable.`:' No image needed shrinking; the file structure was packed more tightly. Text is still selectable.';
    if(limit){if(best&&best.data.length<=limit)return {data:best.data,note:said(best)};const fit=await fitPages(await pdfPages(file),limit);return {data:fit.data,note:' Re-encoding images alone could not reach your target, so pages were turned into images and text is no longer selectable.'+fit.note}}
    if(!best){const data=await rasterPdf(await pdfPages(file),COMPRESS[level].dpi/72,[COMPRESS[level].q],file.size-1);if(!data)throw Error('This PDF is already smaller than its compressed version, so nothing was downloaded. Use your original file.');return {data,note:' This PDF could not be edited in place, so its pages were rebuilt as images and text is no longer selectable.'}}
    if(best.data.length>=file.size)throw Error(best.found?`This PDF is already smaller than its compressed version (${kb(best.data.length)} against your ${kb(file.size)} original), so nothing was downloaded. Keep your original file, or set a target size.`:`This PDF has no images to shrink and its structure is already compact, so it is already smaller than any compressed version. Nothing was downloaded; keep your original file.`);
    return {data:best.data,note:said(best)}}
  const kb=n=>(n/1000).toFixed(1)+' KB';

  // Redact: only pages with boxes become images; the rest are kept as they are, with their text, links and fields.
  const REDACT_DPI=220;
  // Drops every object the trailer no longer reaches, so a replaced page's text, fonts and field values cannot linger in the file.
  function dropUnreachable(pdf){const ctx=pdf.context,seen=new Set(),stack=[ctx.trailerInfo.Root,ctx.trailerInfo.Info].filter(Boolean);while(stack.length){let o=stack.pop();if(o instanceof PDFLib.PDFRef){if(seen.has(o.tag))continue;seen.add(o.tag);o=ctx.lookup(o)}if(o instanceof PDFLib.PDFStream)o=o.dict;if(o instanceof PDFLib.PDFDict)for(const [,v] of o.entries())stack.push(v);else if(o instanceof PDFLib.PDFArray)stack.push(...o.asArray())}for(const [ref] of ctx.enumerateIndirectObjects())if(!seen.has(ref.tag))ctx.delete(ref)}
  async function burnPage(page,boxes){const c=await renderPage(page,REDACT_DPI/72),ctx=c.getContext('2d');ctx.fillStyle='#000';boxes.forEach(r=>ctx.fillRect(Math.floor(r.x*c.width),Math.floor(r.y*c.height),Math.ceil(r.w*c.width)+1,Math.ceil(r.h*c.height)+1));const [png,jpg]=[await toBlob(c,'image/png'),await toBlob(c,'image/jpeg',.9)];c.width=c.height=0;const blob=png.size<=jpg.size?png:jpg;return {isPng:blob===png,data:new Uint8Array(await blob.arrayBuffer()),...(({width,height})=>({width,height}))(page.getViewport({scale:1}))}}
  async function redactPdf(file){const doc=await Processing.pdf({isEvalSupported:false,data:await bytes(file)}).promise,marked=[...redactions].filter(([n,b])=>b.length&&n<=doc.numPages);let pdf=null;try{pdf=await PDFDocument.load(await bytes(file),{updateMetadata:false})}catch(e){/* encrypted or damaged: rebuild every page as an image below */}
    try{if(!pdf){const out=await PDFDocument.create();for(let n=1;n<=doc.numPages;n++){status.textContent=`Working on page ${n} of ${doc.numPages}…`;const b=await burnPage(await doc.getPage(n),redactions.get(n)||[]),img=b.isPng?await out.embedPng(b.data):await out.embedJpg(b.data);out.addPage([b.width,b.height]).drawImage(img,{x:0,y:0,width:b.width,height:b.height})}return {data:await out.save(),note:'This PDF could not be edited in place, so every page was rebuilt as an image.'}}
      const ctx=pdf.context,catalog=pdf.catalog,form=catalog.has(PDFName.of('AcroForm'))?pdf.getForm():null;
      for(const [i,[n,boxes]] of marked.entries()){await Processing.step('Redacting page',i+1,marked.length);status.textContent=`Redacting page ${n} (${i+1} of ${marked.length})…`;const b=await burnPage(await doc.getPage(n),boxes),node=pdf.getPage(n-1).node,annots=new Set((node.Annots()?.asArray()||[]).map(r=>ctx.lookup(r)));
        // A form field with a widget on this page would keep its value in the file, so it goes too.
        if(form)for(const field of form.getFields())if(field.acroField.getWidgets().some(w=>annots.has(w.dict)))form.removeField(field);
        const img=b.isPng?await pdf.embedPng(b.data):await pdf.embedJpg(b.data);for(const key of node.keys())if(!['/Type','/Parent'].includes(key.toString()))node.delete(key);
        // Explicit boxes and rotation so nothing is inherited from the page tree; the image is already drawn upright.
        node.set(PDFName.of('MediaBox'),ctx.obj([0,0,b.width,b.height]));node.set(PDFName.of('CropBox'),ctx.obj([0,0,b.width,b.height]));node.set(PDFName.of('Rotate'),ctx.obj(0));node.set(PDFName.of('Resources'),ctx.obj({XObject:{Im0:img.ref}}));node.set(PDFName.of('Contents'),ctx.register(ctx.stream(`q ${b.width} 0 0 ${b.height} 0 0 cm /Im0 Do Q`)))}
      // Tagged-PDF structure can repeat page text (ActualText, Alt), so it is removed when anything is redacted.
      if(marked.length){catalog.delete(PDFName.of('StructTreeRoot'));catalog.delete(PDFName.of('MarkInfo'))}
      await pdf.flush();dropUnreachable(pdf);const kept=doc.numPages-marked.length;
      return {data:await pdf.save({updateFieldAppearances:false}),note:!marked.length?'No areas were marked, so every page is unchanged.':`${marked.length} page${marked.length===1?'':'s'} redacted as ${REDACT_DPI} dpi images${kept?`; the other ${kept} kept their text, links and fields`:''}.`}
    }finally{doc.destroy()}}

  // Scan to PDF
  const currentScan=()=>scans[Math.max(0,Math.min(scans.length-1,(+document.getElementById('scanPage')?.value||1)-1))];
  function setEdges(scan){const found=scan.edges==='auto'?findPage(scan.canvas):null;scan.quad=found||[[0,0],[1,0],[1,1],[0,1]];scan.found=!!found}
  async function prepareScans(){const batch=files,list=[],failed=[];status.textContent='Opening photos…';for(const file of batch){let scan=scans.find(x=>x.file===file);if(!scan)try{const img=await openImage(file),k=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight));scan={file,edges:'auto',canvas:photoToCanvas(img,Math.round(img.naturalWidth*k),Math.round(img.naturalHeight*k))};URL.revokeObjectURL(img.src);setEdges(scan)}catch(e){failed.push(`${file.name}: ${e.message}`)}if(files!==batch||current[1]!=='Scan to PDF')return;if(scan)list.push(scan)}const firstNew=list.findIndex(x=>!scans.includes(x));scans=list;files=list.map(x=>x.file);refresh();const page=document.getElementById('scanPage');page.max=Math.max(1,scans.length);if(firstNew>=0)page.value=firstNew+1;status.textContent=[`${scans.length} photo${scans.length===1?'':'s'} ready.`,...failed].join(' ');showScan()}
  function showScan(){const scan=currentScan();if(!scan)return;document.getElementById('scanEdges').value=scan.edges;const k=Math.min(1,760/scan.canvas.width),ctx=signCanvas.getContext('2d');signCanvas.width=Math.round(scan.canvas.width*k);signCanvas.height=Math.round(scan.canvas.height*k);signCanvas.style.touchAction='none';const radius=Math.max(9,signCanvas.width*.02),paint=()=>{ctx.drawImage(scan.canvas,0,0,signCanvas.width,signCanvas.height);const points=scan.quad.map(([x,y])=>[x*signCanvas.width,y*signCanvas.height]);ctx.strokeStyle='#bb7282';ctx.fillStyle='#ffb7c5';ctx.lineWidth=3;ctx.beginPath();points.forEach(([x,y])=>ctx.lineTo(x,y));ctx.closePath();ctx.stroke();for(const [x,y] of points){ctx.beginPath();ctx.arc(x,y,radius,0,7);ctx.fill();ctx.stroke()}};
    signHelp.textContent=`Photo ${scans.indexOf(scan)+1} of ${scans.length}. ${scan.edges==='skip'?'It will be left out of the PDF.':(scan.found?'Page edges found. ':scan.edges==='auto'?'The page edges were not clear, so the whole photo is used. ':'')+'Drag the corners to outline the page.'}`;let held=-1;const at=e=>{const r=signCanvas.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))]};
    signCanvas.onpointerdown=e=>{markEdited();const [x,y]=at(e),far=scan.quad.map(([a,b])=>Math.hypot(a-x,b-y));held=far.indexOf(Math.min(...far));signCanvas.setPointerCapture(e.pointerId);scan.quad[held]=[x,y];paint()};signCanvas.onpointermove=e=>{if(held<0)return;scan.quad[held]=at(e);paint()};signCanvas.onpointerup=signCanvas.onpointercancel=()=>{held=-1};paint()}
  const A4=[595.28,841.89];
  // Places an image on an A4 page, turned to match it. Near-A4 images fill the page; others keep their shape.
  function a4Page(image){const wide=image.width>image.height,[width,height]=wide?[A4[1],A4[0]]:A4,near=Math.abs(image.width/image.height/(width/height)-1)<.08,k=Math.min(width/image.width,height/image.height),w=near?width:image.width*k,h=near?height:image.height*k;return {width,height,draw:async scale=>{const c=newCanvas(Math.round(width*scale),Math.round(height*scale)),ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.imageSmoothingQuality='high';ctx.drawImage(image,(width-w)/2*scale,(height-h)/2*scale,w*scale,h*scale);return c}}}
  function finishScan(scan){const page=straighten(scan.canvas,scan.quad,2340),mode=document.getElementById('scanClean').value;return a4Page(mode?boostText(page,mode==='mono'):page)}

  // Fill PDF form. `values` holds changed fields by name; `notes` holds text added by clicking the page.
  // The built-in PDF fonts only cover Latin text, so anything else is drawn as an image.
  const isLatin=text=>/^[\x20-\x7E\xA0-\xFF\r\n\t]*$/.test(text);
  async function prepareFill(){const file=files[0];fill?.layer?.remove();fill=null;closeToolPages();try{const doc=await Processing.pdf({isEvalSupported:false,data:await bytes(file)}).promise;const perPage=[];for(let n=1;n<=doc.numPages;n++)perPage.push((await (await doc.getPage(n)).getAnnotations()).filter(canFill));if(files[0]!==file||current[1]!=='Fill PDF form')return doc.destroy();const state=fill={doc,count:perPage.flat().length,values:new Map(),notes:[],layer:null};const page=document.getElementById('fillPage');page.max=doc.numPages;page.value=1;
    await openToolPages(doc,{renderOptions:{annotationMode:pdfjsLib.AnnotationMode.ENABLE_FORMS},decorate:(slot,n,base)=>fillLayer(state,pageLayer(slot,n),n,base,perPage[n-1])});
    signHelp.textContent=(doc.numPages>1?`${doc.numPages} pages. `:'')+(state.count?'Fill the fields, or click a page to add text.':'This PDF has no form fields. Click where you want to write, then type.')}catch(e){if(files[0]===file)status.textContent=friendly(e)}}
  const canFill=a=>a.subtype==='Widget'&&a.fieldName&&!a.readOnly&&!a.hidden&&(a.fieldType==='Tx'||a.fieldType==='Ch'||a.fieldType==='Btn'&&(a.checkBox||a.radioButton));
  // The form's own text size, or 0 for automatic. Multi-line boxes often carry an oversized one, so that counts as automatic.
  const fieldSize=a=>{const size=a.defaultAppearanceData?.fontSize||0;return a.multiLine&&size>24?0:size};
  function fieldInput(a,state,unit){const {values}=state,name=a.fieldName,now=values.has(name)?values.get(name).value:a.fieldValue,set=value=>values.set(name,{type:a.fieldType,value,field:a});let el;
    if(a.fieldType==='Btn'){el=document.createElement('input');const on=a.checkBox?a.exportValue:a.buttonValue;el.type=a.checkBox?'checkbox':'radio';el.name='pdf-'+name;el.checked=now===on;el.dataset.on=on;el.onchange=()=>{set(el.checked?on:'Off');if(a.checkBox)toolPages.querySelectorAll('input[type=checkbox]').forEach(x=>{if(x!==el&&x.name===el.name)x.checked=el.checked&&x.dataset.on===on})}}
    else if(a.fieldType==='Ch'){el=document.createElement('select');const chosen=[].concat(now??[]);el.multiple=!a.combo&&a.multiSelect;if(!a.combo)el.size=Math.max(2,a.options.length);if(a.combo&&!a.options.some(o=>chosen.includes(o.exportValue)))el.append(new Option(chosen[0]||'',chosen[0]||'',true,true));for(const o of a.options)el.append(new Option(o.displayValue,o.exportValue,false,chosen.includes(o.exportValue)||chosen.includes(o.displayValue)));el.onchange=()=>set([...el.selectedOptions].map(o=>o.value).filter(Boolean))}
    else{el=document.createElement(a.multiLine?'textarea':'input');if(a.maxLen)el.maxLength=a.maxLen;el.value=[].concat(now??'').join('\n');el.oninput=()=>set(el.value)}
    const height=(a.rect[3]-a.rect[1])*unit,size=fieldSize(a)||Math.min(12,(a.rect[3]-a.rect[1])*.7);el.setAttribute('aria-label',a.alternativeText||name);el.title=a.alternativeText||name;el.style.cssText=`position:absolute;box-sizing:border-box;margin:0;padding:0 2px;border:1px solid #bb7282;border-radius:2px;background:#fff8f9;color:#202020;resize:none;font:max(7px,calc(var(--scale,1)*${Math.min(size,(a.rect[3]-a.rect[1])*.85)}px)) Arial,sans-serif`;if(a.fieldType==='Btn')el.style.accentColor='#173b32';return el}
  function noteInput(note,state,unit){const el=document.createElement('input');el.value=note.text;el.setAttribute('aria-label','Added text');const fit=()=>el.style.width=Math.max(3,el.value.length+1)+'ch';el.style.cssText=`position:absolute;box-sizing:content-box;margin:0;padding:0;border:0;outline:1px dashed #bb7282;background:transparent;color:#202020;max-width:${(1-note.x)*100}%;font:calc(var(--scale,1)*${note.size}px)/1.2 Arial,sans-serif;height:1.2em;left:${note.x*100}%;top:${note.y*100}%`;fit();el.oninput=()=>{note.text=el.value;fit()};el.onblur=()=>{if(!note.text.trim()){state.notes=state.notes.filter(x=>x!==note);el.remove()}};el.onclick=e=>e.stopPropagation();return el}
  function renderFillPage(){const input=document.getElementById('fillPage');if(!fill||!toolView)return;const n=Math.max(1,Math.min(fill.doc.numPages,Math.floor(+input.value)||1));input.value=n;toolView.goTo(n)}
  function fillLayer(state,layer,pageNum,base,fields){layer.style.cursor='text';const unit=()=>layer.getBoundingClientRect().width/base.width;
    for(const a of fields){const r=pdfjsLib.Util.normalizeRect(base.convertToViewportRectangle(a.rect)),el=fieldInput(a,state,1);Object.assign(el.style,{left:r[0]/base.width*100+'%',top:r[1]/base.height*100+'%',width:(r[2]-r[0])/base.width*100+'%',height:(r[3]-r[1])/base.height*100+'%'});layer.append(el)}
    state.notes.filter(n=>n.page===pageNum).forEach(n=>layer.append(noteInput(n,state,1)));
    layer.onclick=e=>{if(e.target!==layer)return;const r=layer.getBoundingClientRect(),size=Math.max(5,Math.min(72,+document.getElementById('fillSize').value||11)),note={page:pageNum,size,text:'',x:(e.clientX-r.left)/r.width,y:Math.max(0,(e.clientY-r.top-size*unit()*.6)/r.height)};state.notes.push(note);const el=noteInput(note,state,1);layer.append(el);el.focus()}}
  // Draws text in any script inside a field's box and returns it as a PNG.
  function fieldImage(text,w,h,size,multiline,border,background){const k=4,c=newCanvas(Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k))),ctx=c.getContext('2d');let px=size*k,lines;const layout=()=>{ctx.font=`${px}px Arial,sans-serif`;lines=[];for(const part of text.split('\n')){let line='';for(const word of part.split(' ')){const next=line?line+' '+word:word;if(multiline&&line&&ctx.measureText(next).width>c.width-4*k){lines.push(line);line=word}else line=next}lines.push(line)}return lines.every(l=>ctx.measureText(l).width<=c.width-4*k)&&lines.length*px*1.25<=c.height};while(!layout()&&px>4*k)px-=1;if(background){ctx.fillStyle=background;ctx.fillRect(0,0,c.width,c.height)}if(border){ctx.strokeStyle=border;ctx.lineWidth=k;ctx.strokeRect(k/2,k/2,c.width-k,c.height-k)}ctx.fillStyle='#000';ctx.textBaseline='middle';lines.forEach((l,i)=>ctx.fillText(l,2*k,multiline?px*1.25*(i+.5)+k:c.height/2));return toBlob(c,'image/png')}
  // pdf-lib neither wraps to fit nor shrinks multi-line text, so long answers would be cut off.
  function sizeThatFits(text,font,{width,height},size){const lines=size=>text.split('\n').reduce((sum,part)=>{let count=1,line='';for(const word of part.split(' ')){const next=line?line+' '+word:word;if(line&&font.widthOfTextAtSize(next,size)>width-8){count++;line=word}else line=next}return sum+count},0);while(size>4&&lines(size)*size*1.2>height-6)size-=.5;return size}
  async function showAsImage(pdf,widget,text,size,multiline){const {width,height}=widget.getRectangle(),look=widget.getAppearanceCharacteristics(),css=c=>c?.length===1?`rgb(${Array(3).fill(c[0]*255)})`:c?.length===3?`rgb(${c.map(v=>v*255)})`:'',img=await pdf.embedPng(await (await fieldImage(text,width,height,size||Math.min(12,height*.65),multiline,css(look?.getBorderColor()),css(look?.getBackgroundColor()))).arrayBuffer()),{pushGraphicsState,concatTransformationMatrix,drawObject,popGraphicsState}=PDFLib;await img.embed();widget.setNormalAppearance(pdf.context.register(pdf.context.formXObject([pushGraphicsState(),concatTransformationMatrix(width,0,0,height,0,0),drawObject('Im'),popGraphicsState()],{BBox:pdf.context.obj([0,0,width,height]),Resources:pdf.context.obj({XObject:{Im:img.ref}})})))}
  async function fillPdf(file){const notes=fill?.notes.filter(n=>n.text.trim())||[];if(!fill)throw Error('The form is not ready yet. Wait a moment or choose the PDF again.');if(!fill.values.size&&!notes.length)throw Error('Fill in a field, or click the page to add text first.');
    const pdf=await PDFDocument.load(await bytes(file)),font=await pdf.embedFont(StandardFonts.Helvetica);
    if(fill.values.size){const form=pdf.getForm(),Off=PDFName.of('Off');for(const [name,{type,value,field:a}] of fill.values){const field=form.getFieldMaybe(name);if(!field)throw Error(`This PDF does not let the field “${name}” be filled. Leave it empty and click the page to add text instead.`);const acro=field.acroField,widgets=acro.getWidgets();
      if(type==='Btn'){const state=PDFName.of(value);acro.dict.set(PDFName.of('V'),state);widgets.forEach(w=>w.setAppearanceState(w.getOnValue()===state?state:Off));continue}
      const text=type==='Tx'?value:value.map(v=>a.options.find(o=>o.exportValue===v)?.displayValue??v).join('\n'),size=fieldSize(a);
      if(type==='Tx'&&isLatin(text)){field.setText(text);if(a.multiLine)field.setFontSize(Math.min(...widgets.map(w=>sizeThatFits(text,font,w.getRectangle(),size||12))));field.updateAppearances(font)}
      else if(type==='Ch'&&isLatin(text+a.options.map(o=>o.displayValue).join(''))){if(text)field.select(text.split('\n'));else field.clear();field.updateAppearances(font)}
      else for(const w of widgets)await showAsImage(pdf,w,text,size,a.multiLine||text.includes('\n'));
      if(type==='Ch'||!isLatin(text)){const saved=(type==='Tx'?[text]:value).map(v=>PDFHexString.fromText(v));if(saved.length)acro.dict.set(PDFName.of('V'),saved.length>1?pdf.context.obj(saved):saved[0]);else acro.dict.delete(PDFName.of('V'))}
      form.markFieldAsClean(field.ref)}}
    for(const {page,x,y,size,text} of notes){const view=(await fill.doc.getPage(page)).getViewport({scale:1}),target=pdf.getPage(page-1),rotate=degrees(view.rotation),at=(left,down)=>{const [px,py]=view.convertToPdfPoint(x*view.width+left*size,y*view.height+down*size);return {x:px,y:py}};if(isLatin(text))target.drawText(text,{...at(0,.95),size,font,rotate,color:rgb(.08,.08,.08)});else{const img=await pdf.embedPng(await (await textImage(text,'100px Arial,sans-serif')).arrayBuffer()),height=size*1.8;target.drawImage(img,{...at(-.2,1.5),width:height*img.width/img.height,height,rotate})}}
    return pdf.save({updateFieldAppearances:false})}

  // Form Pack
  const packForm=()=>FORMS.find(f=>f.id===document.getElementById('packForm').value);
  // Guesses from whole words in the file name. Anything unclear returns '' so the person chooses.
  function guessSlot(file,form){const words=file.name.replace(/\.[^.]*$/,'').replace(/\d{1,4}[-_. ]\d{1,2}[-_. ]\d{2,4}/g,' ').replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/(\d)([a-z])|([a-z])(\d)/g,'$1$3 $2$4').split(/[^a-z0-9]+/),has=(...list)=>list.some(w=>words.includes(w)),
    slot=(...ids)=>{const spec=ids.map(id=>form.files.find(x=>x.id===id)).find(Boolean);return spec&&(spec.kind==='pdf'||!isPdf(file))?spec.id:''};
    if(has('father','mother','parent','parents','guardian','scribe'))return '';
    if(has('declaration'))return slot('declaration');
    if(has('thumb','thumbprint','finger','fingers','fingerprint','fingerprints','impression','impressions','hand')){const left=has('left'),right=has('right');return left&&right?'':left?slot('left-hand-impressions','thumb-impression'):right?slot('right-hand-impressions'):slot('thumb-impression')}
    if(has('sign','signature','signatures'))return slot('signature');
    if(has('caste','category','obc','ews'))return slot('category-certificate');
    if(has('pwd','pwbd','udid','disability'))return slot('disability-certificate');
    const marks=has('marksheet','marksheets','marks'),ten=has('tenth','matric','matriculation','xth','sslc')||has('10','x')&&(marks||has('class','std','standard','grade','th','certificate','board')),other=has('11','12','xi','xii','eleventh','twelfth','intermediate','hsc','graduation','degree','semester','diploma');
    if(marks||ten||other||has('certificate'))return ten&&!other?marks?slot('class-10-marksheet','class-10-certificate'):slot('class-10-certificate'):'';
    if(has('address','aadhaar','aadhar'))return slot('address-proof');
    return has('photo','photograph','selfie','pic')?slot('photo'):''}
  function renderPack(){const form=packForm(),host=document.getElementById('packFiles');formNote(document.getElementById('packNote'),form,'Needs: '+form.files.filter(x=>x.required).map(x=>x.label.toLowerCase()).join(', ')+'. '+form.files.filter(f=>f.basis==='suggested'||f.basis==='derived').map(f=>f.label+' dimensions are '+f.basis+'.').join(' '));document.getElementById('packReport').replaceChildren();packRows=files.map(file=>packRows.find(x=>x.file===file)||{file,slot:guessSlot(file,form)});host.replaceChildren(...packRows.map(row=>{const label=document.createElement('label'),select=document.createElement('select');label.textContent=row.file.name;label.style.cssText='overflow-wrap:anywhere;color:inherit';select.append(new Option('Choose what this is',''),...form.files.map(x=>new Option(x.label,x.id)),new Option('Leave out','skip'));select.value=row.slot;select.onchange=()=>{row.slot=select.value};label.append(select);return label}))}
  async function firstPageImage(file){if(!isPdf(file))return openImage(file);return (await pdfPages(file))[0].draw(3)}
  // True when the top corners of the photo are light. The bottom is usually clothing.
  function whiteBackground(canvas){const w=Math.max(1,Math.round(canvas.width*.12)),h=Math.max(1,Math.round(canvas.height*.15)),ctx=canvas.getContext('2d');return [0,canvas.width-w].every(x=>{const px=ctx.getImageData(x,0,w,h).data;let dark=0;for(let i=0;i<px.length;i+=4)if(Math.min(px[i],px[i+1],px[i+2])<205)dark++;return dark/(px.length/4)<.15})}
  async function packImage(spec,file){const img=await firstPageImage(file),iw=img.naturalWidth||img.width,ih=img.naturalHeight||img.height,[w,h]=spec.px,photo=spec.kind==='photo',notes=[],warnings=[],[limit,min]=kbRange(spec.min,spec.max),isJpg=/jpe?g$/i.test(file.type),goodShape=spec.exact?iw===w&&ih===h:spec.kind==='print'||photo&&ih/iw>1.1&&ih/iw<1.5,fit=ih/iw>h/w?'top':'center';let blob=file;
    if(!isJpg||!goodShape||file.size>limit||file.size<min){const made=await jpegWithin(fitPhoto(img,{w,h,fit,clean:!photo}),.92,limit,min);blob=made.blob;if(isPdf(file))notes.push('converted from PDF');else if(!isJpg)notes.push('converted to JPG');notes.push(`${iw} × ${ih} px, ${kb(file.size)} became ${w} × ${h} px, ${kb(blob.size)}`);if(!photo)notes.push('background cleaned');if(made.padded)notes.push('filled up to the minimum size');if(photo&&Math.abs(iw/ih/(w/h)-1)>.1)warnings.push('It was cropped to fit, so check that the whole face is in the photo.')}
    if(photo){if(iw<w*.8||ih<h*.8)warnings.push('The original is small, so the result may look blurred.');if(!whiteBackground(fitPhoto(img,{w,h,fit})))warnings.push('The background does not look plain white. Retake it against a white wall.')}
    if(img.src)URL.revokeObjectURL(img.src);return {data:new Uint8Array(await blob.arrayBuffer()),name:spec.id+'.jpg',notes,warnings}}
  async function packPdf(spec,list){let blob=list[0];const notes=[],warnings=[];if(list.length>1||!isPdf(blob)){const out=await PDFDocument.create();for(const file of list){if(isPdf(file)){const src=await PDFDocument.load(await bytes(file));(await out.copyPages(src,src.getPageIndices())).forEach(p=>out.addPage(p));continue}const img=await openImage(file),k=Math.min(1,2400/Math.max(img.naturalWidth,img.naturalHeight)),page=a4Page(photoToCanvas(img,Math.round(img.naturalWidth*k),Math.round(img.naturalHeight*k))),jpg=await out.embedJpg(await (await toBlob(await page.draw(2.5),'image/jpeg',.9)).arrayBuffer());URL.revokeObjectURL(img.src);out.addPage([page.width,page.height]).drawImage(jpg,{x:0,y:0,width:page.width,height:page.height})}blob=new Blob([await out.save()],{type:'application/pdf'});notes.push(list.length>1?`${list.length} files combined into one PDF`:'photo converted to an A4 PDF')}
    const pages=(await pdfPages(blob)).length,[limit,min]=kbRange(spec.min,spec.max*(spec.perPage?pages:1));let data=new Uint8Array(await blob.arrayBuffer());if(data.length>limit){const before=data.length,fit=await fitPdf(blob,limit);data=fit.data;notes.push(`reduced from ${kb(before)} to ${kb(data.length)}`);if(!/selectable/.test(fit.note))warnings.push(fit.note.trim())}
    if(data.length<min){const doc=await PDFDocument.load(data);doc.context.register(doc.context.stream(new Uint8Array(min-data.length+1024).fill(32)));data=await doc.save();notes.push('filled up to the minimum size')}return {data,name:spec.id+'.pdf',notes,warnings}}
  async function buildPack(){const form=packForm(),report=document.getElementById('packReport'),ready=[],lines=[];let failed=0;report.replaceChildren();const add=(state,text)=>{lines.push(`${state}: ${text}`);const p=document.createElement('p'),b=document.createElement('b');b.textContent=state+' ';p.style.cssText='margin:0 0 8px;font-size:12px;line-height:1.5;overflow-wrap:anywhere';p.append(b,text);report.append(p);if(state==='FAIL')failed++};
    for(const row of packRows.filter(x=>!x.slot))add('FAIL',`${row.file.name}: choose what this file is, or leave it out.`);
    for(const spec of form.files){const list=packRows.filter(x=>x.slot===spec.id).map(x=>x.file),from=` (from: ${list.map(f=>f.name).join(', ')})`;if(!list.length){if(spec.required)add('FAIL',`${spec.label}: no file added.`);else add('SKIP',`${spec.label}: not added. Only needed if it applies to you.`);continue}
      status.textContent=`Checking ${spec.label.toLowerCase()}…`;try{if(spec.kind!=='pdf'&&list.length>1)throw Error('Two or more files are set to this. Keep one and leave the others out.');const made=spec.kind==='pdf'?await packPdf(spec,list):await packImage(spec,list[0]);ready.push(made);add(made.warnings.length?'CHECK':made.notes.length?'FIXED':'PASS',`${spec.label}${from}: ${made.notes.join('; ')||'already within the limits'}. Saved as ${made.name}.${made.warnings.length?' '+made.warnings.join(' '):''}`)}catch(e){add('FAIL',`${spec.label}${from}: ${friendly(e)}`)}}
    form.manual.forEach(text=>add('CHECK',text));if(!ready.length)throw Error('No file was ready to download. See the checklist.');const text=`${form.name}\nRules from ${form.source}\nLast checked ${form.checked}. Confirm them on your form.\n\n${lines.join('\n')}\n`;download(makeZip([...ready,{name:'checklist.txt',data:new TextEncoder().encode(text)}]),`pdf-editor-${form.id}.zip`);return failed?`Downloaded ${ready.length} ready file${ready.length===1?'':'s'}. Items that still need attention: ${failed}. See the checklist.`:`Done. Files in the ZIP: ${ready.length}. Read the checklist before you upload.`}
  const redactions = new Map();
  async function prepareRedactionPreview(){const host=document.getElementById('redactPreview');if(!host||!files.length)return;const batch=files;host.innerHTML='<small>Rendering pages…</small>';redactions.clear();try{const doc=await pdfjsLib.getDocument({isEvalSupported:false,data:await bytes(files[0])}).promise;if(files!==batch)return doc.destroy();host.replaceChildren();for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n),base=page.getViewport({scale:1}),vp=page.getViewport({scale:Math.min(.7,620/base.width)}),canvas=document.createElement('canvas');canvas.width=vp.width;canvas.height=vp.height;canvas.dataset.page=n;await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;if(files!==batch)return doc.destroy();const wrap=document.createElement('div');wrap.className='redact-page';wrap.append(canvas);host.append(wrap);redactions.set(n,[]);let start=null;canvas.onpointerdown=e=>{const r=canvas.getBoundingClientRect();start=[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height];canvas.setPointerCapture(e.pointerId)};canvas.onpointerup=e=>{if(!start)return;const r=canvas.getBoundingClientRect(),end=[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height],box={x:Math.min(start[0],end[0]),y:Math.min(start[1],end[1]),w:Math.abs(end[0]-start[0]),h:Math.abs(end[1]-start[1])};if(box.w>.006&&box.h>.006){markEdited();redactions.get(n).push(box);const c=canvas.getContext('2d');c.fillStyle='#090909';c.fillRect(box.x*canvas.width,box.y*canvas.height,box.w*canvas.width,box.h*canvas.height)}start=null}}}catch(e){host.textContent='Could not render this PDF. '+e.message}}
  function loadScript(src,what='OCR'){return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=()=>reject(Error('Could not load '+what+'. Check your internet connection and retry.'));document.head.append(s)})}
  const ocrFiles=location.origin+'/vendor/tesseract-5.1.1';
  const friendly=e=>/encrypted|no password given|incorrect password/i.test(e.message)?'This PDF is password-protected. Use Unlock PDF with its password first, then try again.':e.message||'Could not process this file.';
  // Needs the real password, even for files that open without one but restrict printing or copying.
  async function unlockPdf(file,password){const data=await bytes(file);let locked=false;try{await PDFDocument.load(data)}catch(e){if(!/encrypted/i.test(e.message))throw e;locked=true}if(!locked)throw Error('This PDF is not locked, so there is nothing to remove.');if(!password)throw Error('Enter the password for this PDF first.');let src;try{src=await PDFDocument.load(data,{password})}catch(e){throw Error('That did not open the PDF. Check capital letters and try again.')}const out=await PDFDocument.create();(await out.copyPages(src,src.getPageIndices())).forEach(p=>out.addPage(p));return out.save()}
  async function process(applyToDocument=false){if(busy)return;if(!files.length){input.click();return}applying=applyToDocument;pendingResult=null;setBusy(true);controls.after(status);setStatusKind('working');status.textContent="Processing on this device…";const btn=controls.querySelector('.process');btn.disabled=true;btn.textContent='Working…';let done='Done. Your result is ready.';try{const name=current[1],used=files.filter(f=>!leftOut.has(f));if(name==='Images to PDF'&&!used.length)throw Error('Every image is set to be left out. Keep at least one.');if(name==='Merge PDFs'&&used.length<2)throw Error('Choose two or more PDFs to merge.');
    if(name==='Merge PDFs'||name==='Remove pages'||name==='Split PDF'){const src=await PDFDocument.load(await bytes(used[0]));let indices=src.getPageIndices();if(name!=='Merge PDFs'){const selected=pageSet(document.getElementById('range').value,indices.length);indices=name==='Split PDF'?selected:indices.filter(i=>!selected.includes(i));if(!indices.length)throw Error('Choose at least one page to keep.')}const out=await PDFDocument.create();const pages=await out.copyPages(src,indices);pages.forEach(p=>out.addPage(p));if(name==='Merge PDFs'){for(const f of used.slice(1)){const other=await PDFDocument.load(await bytes(f));(await out.copyPages(other,other.getPageIndices())).forEach(p=>out.addPage(p))}}download(new Blob([await out.save()],{type:'application/pdf'}),'pdf-editor.pdf')}
    else if(name==='Form Pack')done=await buildPack();
    else if(name==='Scan to PDF'){if(!scans.length||scans.length!==files.length)throw Error('Your photos are still opening. Wait a moment and try again.');const used=scans.filter(x=>x.edges!=='skip');if(!used.length)throw Error('Every photo is set to be left out. Keep at least one.');const pages=used.map(finishScan),limit=kbLimit('targetKb'),{data,note}=limit?await fitPages(pages,limit):{data:await rasterPdf(pages,2.4,[.82],Infinity),note:''};download(new Blob([data],{type:'application/pdf'}),'pdf-editor-scan.pdf');done=`Done. ${pages.length} page${pages.length===1?'':'s'}, ${kb(data.length)}.${note}`}
    else if(name==='Fill PDF form'){const data=await fillPdf(files[0]);download(new Blob([data],{type:'application/pdf'}),files[0].name.replace(/\.pdf$/i,'')+'-filled.pdf');done='Done. Open the PDF and check every answer before you send it.'}
    else if(name==='Unlock PDF'){const data=await unlockPdf(files[0],document.getElementById('pdfPassword').value),unlocked=new File([data],files[0].name.replace(/\.pdf$/i,'')+'-unlocked.pdf',{type:'application/pdf'});download(unlocked,unlocked.name);reader.open([unlocked]);byId('previewTitle').textContent='Unlocked copy';document.getElementById('pdfPassword').value='';done='Unlocked copy downloaded. Its preview is shown below; store the copy safely.'}
    else if(name==='Organize pages'){const src=await PDFDocument.load(await bytes(files[0])),all=src.getPageIndices(),first=pageList(document.getElementById('order').value,all.length),turn=+document.getElementById('rotateBy').value,only=document.getElementById('rotatePages').value;if(!first.length&&!turn)throw Error('Enter a new page order or choose a rotation.');const rotate=new Set(only.trim()?pageList(only,all.length):all),indices=[...new Set([...first,...all])],out=await PDFDocument.create();(await out.copyPages(src,indices)).forEach((p,i)=>{if(rotate.has(indices[i]))p.setRotation(degrees((p.getRotation().angle+turn)%360));out.addPage(p)});download(new Blob([await out.save()],{type:'application/pdf'}),'pdf-editor-organized.pdf')}
    else if(name==='Images to PDF'){const out=await PDFDocument.create();for(const f of used){let img;if(/png/i.test(f.type)||/\.png$/i.test(f.name))img=await out.embedPng(await bytes(f));else{/* drawing it applies the camera's rotation and accepts WebP and HEIC */const photo=await openImage(f),k=Math.min(1,Math.sqrt(16000000/(photo.naturalWidth*photo.naturalHeight)));img=await out.embedJpg(await (await toBlob(photoToCanvas(photo,Math.floor(photo.naturalWidth*k),Math.floor(photo.naturalHeight*k)),'image/jpeg',.92)).arrayBuffer());URL.revokeObjectURL(photo.src)}const p=out.addPage([img.width,img.height]);p.drawImage(img,{x:0,y:0,width:img.width,height:img.height})}download(new Blob([await out.save()],{type:'application/pdf'}),'pdf-editor-images.pdf')}
    else if(name==='Redact a PDF'){const doc=await pdfjsLib.getDocument({isEvalSupported:false,data:await bytes(files[0])}).promise,out=await PDFDocument.create();for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n),vp=page.getViewport({scale:2}),c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;const ctx=c.getContext('2d');ctx.fillStyle='#000';(redactions.get(n)||[]).forEach(r=>ctx.fillRect(r.x*c.width,r.y*c.height,r.w*c.width,r.h*c.height));const blob=await new Promise(r=>c.toBlob(r,'image/png')),img=await out.embedPng(new Uint8Array(await blob.arrayBuffer())),p=out.addPage([vp.width/2,vp.height/2]);p.drawImage(img,{x:0,y:0,width:p.getWidth(),height:p.getHeight()})}download(new Blob([await out.save()],{type:'application/pdf'}),'pdf-editor-redacted.pdf')}
    else if(name==='Compress PDF'){const {data,note}=await compressPdf(files[0]);download(new Blob([data],{type:'application/pdf'}),'pdf-editor-compressed.pdf');done=`Done. ${(files[0].size/1000).toFixed(1)} KB reduced to ${(data.length/1000).toFixed(1)} KB.${note}`}
    else if(name==='PDF pages to images'||name==='Extract PDF text'){const doc=await pdfjsLib.getDocument({isEvalSupported:false,data:await bytes(files[0])}).promise;let extracted='';if(name==='Extract PDF text'){let worker;try{for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n),content=await page.getTextContent();let pageText=content.items.map(item=>item.str+(item.hasEOL?'\n':' ')).join('').trim();if(!pageText){if(!worker){if(!window.Tesseract)await loadScript('/vendor/tesseract-5.1.1/tesseract.min.js');worker=await Tesseract.createWorker(document.getElementById('ocrLang').value,1,{workerPath:ocrFiles+'/worker.min.js',corePath:ocrFiles,langPath:ocrFiles})}const vp=page.getViewport({scale:2}),c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;pageText=(await worker.recognize(c)).data.text.trim();c.width=c.height=0}extracted+=`--- Page ${n} ---\n${pageText}\n\n`;status.textContent=`Reading page ${n} of ${doc.numPages}…`}document.getElementById('textout').value=extracted.trim()||'No text detected.';document.getElementById('textActions').hidden=false}finally{if(worker)await worker.terminate()}}else{for(let n=1;n<=doc.numPages;n++){const page=await doc.getPage(n),vp=page.getViewport({scale:1.5}),c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;download(await new Promise(r=>c.toBlob(r,'image/png')),'page-'+n+'.png')}}}
    else if(name==='Resize passport photo'||name==='HEIC to JPG'){const resize=name==='Resize passport photo',img=resize&&photoImage||await openImage(files[0]),blob=resize?(await makePhoto(img)).blob:await toBlob(photoToCanvas(img,img.naturalWidth,img.naturalHeight),'image/jpeg',.9);download(blob,'pdf-editor.jpg');done=`Done. Your JPG is ${(blob.size/1000).toFixed(1)} KB.`;if(img!==photoImage)URL.revokeObjectURL(img.src)}
    else if(name==='Edit PDF text'){if(![...textEdits.values()].some(m=>m.size))throw Error('Select some text and enter a replacement first.');const data=await PDFEditorText.replace(files[0],textEdits);download(new Blob([data],{type:'application/pdf'}),'pdf-editor-edited.pdf');done='Done. Original fonts, selectable text, page graphics and form fields are preserved.'}
    else if(name==='Add a signature'){const pdf=await PDFDocument.load(await bytes(files[0])),pageNum=Math.max(1,Math.min(pdf.getPageCount(),+(document.getElementById('signaturePage').value||1))),p=pdf.getPages()[pageNum-1],pos=signaturePositions.get(pageNum)||[.5,.5],imageMode=document.getElementById('signatureMode').value==='image';if(imageMode){if(!signaturePng)throw Error('Upload a signature image first.');const img=await pdf.embedPng(new Uint8Array(await signaturePng.arrayBuffer())),w=p.getWidth()*.28,h=w*img.height/img.width;p.drawImage(img,{x:Math.max(0,Math.min(p.getWidth()-w,pos[0]*p.getWidth()-w/2)),y:Math.max(0,Math.min(p.getHeight()-h,(1-pos[1])*p.getHeight()-h/2)),width:w,height:h})}else{const text=document.getElementById('signature').value.trim();if(!text)throw Error('Type your signature first.');const font=await pdf.embedFont(StandardFonts.TimesRomanItalic),size=22,latin=isLatin(text),tw=latin?font.widthOfTextAtSize(text,size):0;if(!latin){/* the built-in font is Latin only */const img=await pdf.embedPng(await (await textImage(text)).arrayBuffer()),h=size*1.8,w=h*img.width/img.height;p.drawImage(img,{x:Math.max(0,Math.min(p.getWidth()-w,pos[0]*p.getWidth()-w/2)),y:Math.max(0,Math.min(p.getHeight()-h,(1-pos[1])*p.getHeight()-h/2)),width:w,height:h})}else p.drawText(text,{x:Math.max(0,Math.min(p.getWidth()-tw,pos[0]*p.getWidth()-tw/2)),y:Math.max(0,Math.min(p.getHeight()-size,(1-pos[1])*p.getHeight()-size/2)),size,font,color:rgb(.12,.12,.12)})}download(new Blob([await pdf.save()],{type:'application/pdf'}),'pdf-editor-signed.pdf')}
    else if(name==='Compare documents'){if(files.length<2)throw Error('Choose two PDFs to compare.');let strings=[];for(const f of files.slice(0,2)){const d=await pdfjsLib.getDocument({isEvalSupported:false,data:await bytes(f)}).promise;let s='';for(let n=1;n<=d.numPages;n++)s+=(await (await d.getPage(n)).getTextContent()).items.map(x=>x.str).join(' ');strings.push(s)}document.getElementById('textout').value=strings.some(s=>!s.trim())?'No selectable text in one or both files. Try Extract PDF text for scanned pages.':strings[0]===strings[1]?'The extracted text matches.':'The extracted text differs. This compares text only, not layout or images.'}
    dirty=false;
    if(applyToDocument){if(!pendingResult)throw Error('This operation did not produce a document.');const {blob,name}=pendingResult,origin=(revisions[0]?.files[0]||files[0])?.name||name,file=new File([blob],origin.replace(/\.[^.]+$/,'').replace(/-edited$/,'')+'-edited'+(name.match(/\.[^.]+$/)?.[0]||''),{type:blob.type});revisions=revisions.slice(0,revisionIndex+1);revisions.push({files:[file],label:current[1]+' applied'});if(revisions.length>20)revisions.shift();revisionIndex=revisions.length-1;const label=revisions[revisionIndex].label;setBusy(false);revisionReplay=true;pick(definitions[2],false,true);setFiles([file]);revisionReplay=false;setStatusKind('success');status.textContent=label+'. Choose another tool, undo, or download your current document.';historyButtons()}else{setStatusKind('success');status.textContent=done;exportedDraft=!!byId('applyDocument')}return true;
  }catch(e){setStatusKind('error');status.textContent=Processing.cancelled?'Cancelled. Adjust the settings or retry.':friendly(e);return false}finally{Processing.finish();applying=false;pendingResult=null;setBusy(false);btn.disabled=false;btn.textContent=buttonText()}}
  /* Workspace: document tabs, tool palette, recent tools, splitter and page-wide drop.
     A tab keeps its files and version history. Leaving a tab saves pending edits with the same auto-save a tool switch uses. */
  // Tools whose changes live on the page (not in settings). Only these are applied automatically when leaving a tab.
  const startCollapsed=(()=>{try{return localStorage.getItem('shoshin.sideCollapsed')}catch{return null}})();
  const trackedEdits=['Edit PDF text','Fill PDF form','Add a signature','Redact a PDF','Annotate PDF'];
  let toastTimer=0;
  function toast(text){const el=byId('toast');el.textContent=text;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3500)}
  const store=(key,value)=>{try{value==null?localStorage.removeItem(key):localStorage.setItem(key,value)}catch{/* storage can be off; layout still works */}};
  const stored=key=>{try{return localStorage.getItem(key)}catch{return null}};
  const tabName=list=>!list.length?'No file':list.length===1?list[0].name.replace(/-edited(\.[^.]+)$/,' (edited)$1'):list.length+' files';
  const unsaved=t=>t===active?dirty||revisionIndex>t.saved:!!t.draft||t.revisionIndex>t.saved;
  const syncUrl=()=>{const url=new URL(location.href);if(toolChosen)url.searchParams.set('tool',Object.keys(deepLinks).find(k=>deepLinks[k]===current[1]));else url.searchParams.delete('tool');history.replaceState(null,'',url)};
  function markActiveTab(){const el=document.querySelector('.doc-tab.is-active');if(el&&active)el.classList.toggle('is-unsaved',unsaved(active))}
  function renderTabs(){
    if(files.length&&!active){active={id:++tabSeq,saved:0};tabs.push(active)}
    byId('docTabs').hidden=!tabs.length||!files.length&&tabs.length<2;
    if(active)signWorkspace.setAttribute('aria-labelledby','doc-tab-'+active.id);else signWorkspace.removeAttribute('aria-labelledby');
    byId('tabList').replaceChildren(...tabs.map(t=>{
      const on=t===active,name=tabName(on?files:t.files),wrap=document.createElement('div'),tab=document.createElement('button'),close=document.createElement('button');
      wrap.className='doc-tab'+(on?' is-active':'')+(unsaved(t)?' is-unsaved':'');
      tab.type=close.type='button';tab.id='doc-tab-'+t.id;tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(on));tab.setAttribute('aria-controls','signatureWorkspace');tab.tabIndex=on?0:-1;tab.title=name;
      tab.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h9l5 5v13H5zM14 3v5h5"/></svg><span></span><i class="dot" aria-hidden="true"></i>';const keep=name.length-((/( \(edited\))?\.[^.]{1,5}$/.exec(name)?.[0].length||0)+4);tab.querySelector('span').append(...[name.slice(0,Math.max(0,keep)),name.slice(Math.max(0,keep))].map(s=>Object.assign(document.createElement('span'),{textContent:s})));tab.setAttribute('aria-label',name);/* the end of the name and its extension stay visible; the middle gives way */
      tab.onclick=()=>switchTo(t);
      close.className='close-tab';close.setAttribute('aria-label','Close '+name);close.title='Close';close.textContent='×';close.onclick=()=>closeTab(t);
      wrap.append(tab,close);return wrap}));
  }
  byId('tabList').onkeydown=e=>{const all=[...byId('tabList').querySelectorAll('[role=tab]')],i=all.indexOf(document.activeElement);if(i<0)return;const to=e.key==='ArrowRight'?i+1:e.key==='ArrowLeft'?i-1:e.key==='Home'?0:e.key==='End'?all.length-1:null;if(to==null)return;e.preventDefault();all[(to+all.length)%all.length].focus()};
  async function leaveTab(){ // false keeps the user on this tab
    if(busy)return false;
    const tool=toolChosen?current:null;
    if(current[1]==='Edit PDF text'&&![...textEdits.values()].some(edits=>edits.size)){dirty=false;exportedDraft=false}
    let draft=null;
    if(tool&&trackedEdits.includes(tool[1])&&(dirty||exportedDraft)&&byId('applyDocument')){if(!await process(true))return false;toast(tool[1]+' changes saved to '+tabName(files)+'.')}
    else if(dirty)draft=Object.fromEntries([...controls.querySelectorAll('input[id],select[id],textarea[id]')].filter(el=>el.type!=='file').map(el=>[el.id,el.type==='checkbox'||el.type==='radio'?el.checked:el.value]));
    dirty=false;exportedDraft=false;
    if(active)Object.assign(active,{files:[...files],revisions,revisionIndex,tool,draft});
    return true;
  }
  async function enterTab(t){
    active=t;revisionReplay=true;
    try{await pick(definitions[2],false,true);revisions=t.revisions;revisionIndex=t.revisionIndex;if(t.tool)await pick(t.tool,false);if(t.files.length)setFiles(t.files)}
    finally{revisionReplay=false}
    if(t.draft){for(const [id,value] of Object.entries(t.draft)){const el=controls.querySelector('#'+CSS.escape(id));if(!el)continue;if(typeof value==='boolean')el.checked=value;else el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}))}t.draft=null;dirty=true;historyButtons()}
    historyButtons();renderTabs();syncUrl();byId('doc-tab-'+t.id)?.focus({preventScroll:true});
  }
  async function switchTo(t){if(t!==active&&await leaveTab())await enterTab(t)}
  async function openInTab(list){
    if(!list.length||busy)return;
    try { Processing.selection(list) } catch(e) { toast(e.message); return }
    if(!files.length)return setFiles(list);
    const tool=toolChosen?current:null;
    if(!await leaveTab())return;
    active={id:++tabSeq,saved:0};tabs.push(active);
    await pick(definitions[2],false,true);
    if(tool&&list.every(f=>fitsTool(f,tool))&&(list.length===1||tool[4]==='multiple'))await pick(tool,false);
    setFiles(list);renderTabs();syncUrl();
  }
  async function closeTab(t){
    if(busy)return;
    const name=tabName(t===active?files:t.files);
    if(unsaved(t)&&!confirm('Close '+name+'? Changes in this tab have not been downloaded and will be lost.'))return;
    const i=tabs.indexOf(t);
    if(t!==active){tabs.splice(i,1);return renderTabs()}
    dirty=false;exportedDraft=false;
    tabs.splice(i,1);active=null;
    const next=tabs[Math.min(i,tabs.length-1)];
    if(next)return enterTab(next);
    await pick(definitions[2],true,true);tabs=[];renderTabs();
  }
  function restoreInput(){openInNewTab=false;input.multiple=!toolChosen||current[4]==='multiple';input.accept=toolInputAccept(toolChosen?current:definitions[0])}
  function openPicker(){if(busy)return;openInNewTab=!!files.length;if(openInNewTab){input.multiple=true;input.accept=toolInputAccept(definitions[0])}input.click()}
  input.onchange=()=>{const list=[...input.files],fresh=openInNewTab;input.value='';restoreInput();fresh?openInTab(list):setFiles(list)};
  input.addEventListener('cancel',restoreInput);
  byId('choose').onclick=e=>{e.stopPropagation();openInNewTab=false;input.click()};
  byId('newTab').onclick=openPicker;

  // Recent tools sit under the tool selector so a second or third tool on the same document is one click away.
  try{recent=JSON.parse(stored('shoshin.recentTools'))||[]}catch{recent=[]}
  function renderRecent(){
    const items=recent.map(n=>definitions.find(d=>d[1]===n)).filter(d=>d&&!(toolChosen&&d===current)&&canKeep(d)).slice(0,4),box=byId('recentTools');
    box.hidden=!items.length||!files.length;
    box.replaceChildren(...items.map(d=>{const b=document.createElement('button');b.type='button';b.className='chip';b.textContent=d[1];b.onclick=()=>pick(d);return b}));
  }
  function workspaceChanged(){
    if(toolChosen&&current!==lastTool){recent=[current[1],...recent.filter(n=>n!==current[1])].slice(0,6);store('shoshin.recentTools',JSON.stringify(recent));setCollapsed(false)}
    lastTool=toolChosen?current:null;
    renderRecent();renderTabs();setSide(sideWidth);
  }

  // Command palette: every tool, open documents and file actions.
  const palette=byId('palette'),paletteSearch=byId('paletteSearch'),paletteList=byId('paletteList');
  let paletteItems=[],paletteAt=0;
  function paletteEntries(){
    const words=paletteSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean),match=text=>words.every(w=>text.includes(w)),out=[];
    const tools=catalogue.filter(d=>match(grid.querySelector(`.tool[data-name="${d[1]}"]`).dataset.search));
    for(const d of [...tools.filter(d=>canKeep(d)),...tools.filter(d=>!canKeep(d))])out.push({label:d[1],hint:files.length&&!canKeep(d)?'Needs different files':toolChosen&&d===current?'Current tool':d[2],icon:paths[definitions.indexOf(d)],run:()=>pick(d)});
    for(const t of tabs)if(t!==active&&match(('switch document tab '+tabName(t.files)).toLowerCase()))out.push({label:'Switch to '+tabName(t.files),hint:'Open document',icon:'M5 3h9l5 5v13H5zM14 3v5h5',run:()=>switchTo(t)});
    if(match('open file add document new tab upload'))out.push({label:files.length?'Open another document':'Open a file',hint:'Ctrl+O',icon:'M12 5v14M5 12h14',run:openPicker});
    if(files.length===1&&match('download current save'))out.push({label:'Download current',hint:'Save the version shown',icon:'M12 3v13m-5-5 5 5 5-5M4 21h16',run:()=>byId('downloadCurrent').click()});
    return out;
  }
  function renderPalette(){
    paletteItems=paletteEntries();paletteAt=Math.min(paletteAt,Math.max(0,paletteItems.length-1));
    paletteList.replaceChildren(...paletteItems.map((item,i)=>{const li=document.createElement('li');li.id='palette-'+i;li.setAttribute('role','option');li.setAttribute('aria-selected',String(i===paletteAt));li.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+item.icon+'"/></svg><span><b></b><small></small></span>';li.querySelector('b').textContent=item.label;li.querySelector('small').textContent=item.hint;li.onclick=()=>runPalette(i);li.onpointermove=()=>{if(paletteAt!==i){paletteAt=i;markPalette()}};return li}));
    if(!paletteItems.length){const li=document.createElement('li');li.className='palette-empty';li.textContent='No tools match.';paletteList.append(li)}
    markPalette();
  }
  function markPalette(){paletteList.querySelectorAll('[role=option]').forEach((li,i)=>li.setAttribute('aria-selected',String(i===paletteAt)));const on=byId('palette-'+paletteAt);if(on){paletteSearch.setAttribute('aria-activedescendant',on.id);on.scrollIntoView({block:'nearest'})}else paletteSearch.removeAttribute('aria-activedescendant')}
  function runPalette(i){const item=paletteItems[i];if(!item)return;palette.close();item.run()}
  function openPalette(){if(busy||palette.open)return;info.open&&info.close();paletteSearch.value='';paletteAt=0;renderPalette();palette.showModal();paletteSearch.focus()}
  paletteSearch.oninput=()=>{paletteAt=0;renderPalette()};
  paletteSearch.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();palette.close();return}if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const n=paletteItems.length;if(n){paletteAt=(paletteAt+(e.key==='ArrowDown'?1:-1)+n)%n;markPalette()}}else if(e.key==='Enter'){e.preventDefault();runPalette(paletteAt)}};
  palette.onclick=e=>{if(e.target===palette)palette.close()}; // a click on the backdrop
  byId('openPalette').onclick=byId('toolbarFind').onclick=openPalette;
  document.addEventListener('keydown',e=>{
    if(!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey)return;
    const key=e.key.toLowerCase();
    if(key==='k'){e.preventDefault();palette.open?palette.close():openPalette()}
    else if(key==='o'){e.preventDefault();openPicker()}
  });

  // Splitter between the document and the tool panel. Width is remembered; collapse is per visit.
  const splitter=byId('splitter'),SIDE='shoshin.sideWidth';
  let sideWidth=+stored(SIDE)||340;
  function setSide(px,save){
    const room=signWorkspace.clientWidth,max=room?Math.max(260,Math.min(640,room-380)):640; // hidden workspace has no width yet
    sideWidth=Math.round(Math.min(max,Math.max(260,px)));
    signWorkspace.style.setProperty('--side',sideWidth+'px');
    splitter.setAttribute('aria-valuemin','260');splitter.setAttribute('aria-valuemax',String(max));splitter.setAttribute('aria-valuenow',String(sideWidth));splitter.setAttribute('aria-valuetext','Tool panel '+sideWidth+' pixels wide');
    if(save)store(SIDE,sideWidth);
  }
  function setCollapsed(on){
    signWorkspace.classList.toggle('side-collapsed',on);
    const toggle=byId('sideToggle');toggle.setAttribute('aria-expanded',String(!on));toggle.querySelector('span').textContent=on?'Show panel':'Hide panel';store('shoshin.sideCollapsed',on?'1':null);
  }
  byId('sideToggle').onclick=()=>setCollapsed(!signWorkspace.classList.contains('side-collapsed'));
  splitter.onpointerdown=e=>{
    if(e.button)return;
    e.preventDefault();splitter.setPointerCapture(e.pointerId);signWorkspace.classList.add('is-resizing');
    const right=signWorkspace.getBoundingClientRect().right,half=splitter.offsetWidth/2;
    splitter.onpointermove=m=>setSide(right-m.clientX-half);
    splitter.onpointerup=splitter.onpointercancel=()=>{splitter.onpointermove=splitter.onpointerup=null;signWorkspace.classList.remove('is-resizing');setSide(sideWidth,true)};
  };
  splitter.onkeydown=e=>{
    const by=e.shiftKey?80:24,to={ArrowLeft:sideWidth+by,ArrowRight:sideWidth-by,Home:260,End:9999}[e.key];
    if(e.key==='Enter'){e.preventDefault();setCollapsed(true);byId('sideToggle').focus();return}
    if(to==null)return;
    e.preventDefault();setSide(to,true);
  };
  addEventListener('resize',()=>setSide(sideWidth));
  setSide(sideWidth);

  // Files can be dropped anywhere. The file bar keeps its meaning (add to or replace the selection); elsewhere opens a new tab.
  const overlay=byId('dropOverlay'),overlayText=byId('dropOverlayText');
  let dragDepth=0;
  const carriesFiles=e=>[...(e.dataTransfer?.types||[])].includes('Files');
  const ownInput=e=>e.target.closest?.('input[type=file]');
  const dropMeaning=e=>e.target.closest?.('#drop')?(files.length&&input.multiple?'Drop to add to this selection':files.length?'Drop to replace this file':'Drop to open'):files.length?'Drop to open in a new tab':'Drop to open';
  addEventListener('dragenter',e=>{if(!carriesFiles(e)||busy)return;dragDepth++;overlay.hidden=false;overlayText.textContent=dropMeaning(e)});
  addEventListener('dragleave',e=>{if(carriesFiles(e)&&--dragDepth<=0){dragDepth=0;overlay.hidden=true}});
  addEventListener('dragover',e=>{if(!carriesFiles(e)||ownInput(e))return;e.preventDefault();if(!busy)overlayText.textContent=dropMeaning(e)});
  addEventListener('drop',e=>{
    if(!carriesFiles(e))return;
    dragDepth=0;overlay.hidden=true;
    if(ownInput(e))return;
    e.preventDefault();
    if(!busy&&!e.target.closest?.('#drop'))openInTab([...e.dataTransfer.files]);
  });
  if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{/* the site still works online */});
  if(requested&&deepLinks[requested]){const target=definitions.find(d=>d[1]===deepLinks[requested]);if(target)pick(target,false)}
  if(startCollapsed)setCollapsed(true);
})();

