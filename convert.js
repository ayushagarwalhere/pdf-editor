/* Convert tools: PDF to and from Word (.docx), Excel (.xlsx) and PowerPoint (.pptx).
   Office files are ZIP folders of XML. They are read with the browser's own DecompressionStream and written,
   uncompressed, with makeZip from imaging.js. PDFs are read with PDF.js and written with pdf-lib.
   app.js keeps the panel, history and downloads; this file builds the settings, the preview and the output bytes.
   Everything runs in this tab. */
const ShoshinConvert = (() => {
  const byId = id => document.getElementById(id);
  const say = text => { const s = byId('fileline'); if (s) s.textContent = text };
  const help = text => { const h = document.querySelector('.sign-help'); if (h) h.textContent = text };
  let host = null, previewTurn = 0;

  const MIME = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  };
  const KIND = {docx: ['Word document', 'Word documents (.docx)'], xlsx: ['Excel workbook', 'Excel workbooks (.xlsx)'], pptx: ['PowerPoint file', 'PowerPoint files (.pptx)']};
  // What app.js needs to accept, check and describe each Office file type.
  const types = Object.fromEntries(Object.keys(MIME).map(k => [k, {
    accept: '.' + k + ',' + MIME[k], label: KIND[k][1],
    fits: f => f.name.toLowerCase().endsWith('.' + k) || f.type === MIME[k], needs: `This tool needs a ${KIND[k][0]} (.${k}).`
  }]));
  const TO_PDF = {'Word to PDF': 'docx', 'Excel to PDF': 'xlsx', 'PowerPoint to PDF': 'pptx'};
  const FROM_PDF = ['PDF to Word', 'PDF to Excel', 'PDF to PowerPoint'];
  const tools = [...FROM_PDF, ...Object.keys(TO_PDF)];
  const NOTES = {
    'PDF to Word': ['Text, paragraphs, headings, bold and italic, font sizes, pictures and page breaks.', 'Exact positions, columns, tables, text colour, form fields and drawn shapes. Text is rebuilt as flowing paragraphs, so check the layout in Word. Scanned pages need OCR.'],
    'Word to PDF': ['Paragraphs, headings, bold, italic, underline, colour, sizes, lists, tables with borders, pictures, page breaks, page size and margins.', 'Headers, footers, footnotes, comments, text boxes, shapes, charts, columns and the exact fonts. Text uses the standard PDF fonts (Helvetica, Times, Courier), so lines can break in other places.'],
    'PDF to Excel': ['Tables made of text, one sheet per page. Numbers become real numbers and bold stays bold.', 'Merged cells, colours, borders and scanned tables. Text that wraps inside a cell becomes several rows.'],
    'Excel to PDF': ['Cell values as last saved, number and date formats, column widths, row heights, merged cells, bold, colours, fills and borders. Wide sheets turn landscape and shrink to fit.', 'Charts, pictures, conditional formatting, comments and print areas. Formulas show their last saved result; nothing is recalculated.'],
    'PDF to PowerPoint': ['Every page as a sharp picture on its own slide, at the page size. Optional editable text boxes over each page.', 'The pictures themselves are not editable. Text boxes use the nearest common font, so spacing can differ.'],
    'PowerPoint to PDF': ['Text boxes with position, size, bold, italic, colour and bullets, pictures, solid backgrounds and simple tables, one page per slide at the slide size.', 'Themes, gradients and effects are approximated. Charts, SmartArt, video, animations, rotation and speaker notes are skipped.']
  };
  const actions = {'PDF to Word': 'Download Word file', 'PDF to Excel': 'Download Excel file', 'PDF to PowerPoint': 'Download PowerPoint file'};
  const describe = {
    'PDF to Word': 'Rebuilds the text of each page as editable Word paragraphs, with headings, bold, italic, sizes, pictures and a page break between pages. Your PDF is not changed.',
    'Word to PDF': 'Lays the Word document out again on PDF pages of the same size, with selectable text in the standard PDF fonts. The preview shows the result.',
    'PDF to Excel': 'Finds rows and columns in the text of each page and puts each page on its own sheet. Numbers are stored as numbers.',
    'Excel to PDF': 'Prints every visible sheet as a table, turning wide sheets landscape and shrinking them to fit. The preview shows the result.',
    'PDF to PowerPoint': 'Puts each page on its own slide as a sharp picture, optionally with editable text boxes on top.',
    'PowerPoint to PDF': 'Draws each slide on its own PDF page at the slide size. The preview shows the result.'
  };

  /* ---------- ZIP and XML ---------- */

  const enc = new TextEncoder(), dec = new TextDecoder();
  function notOffice(kind) { return Error(`This file could not be opened as a ${kind} file. If it is an old .doc, .xls or .ppt file or has a password, save it again from Office as ${kind === 'Word' ? '.docx' : kind === 'Excel' ? '.xlsx' : '.pptx'} without a password.`) }
  async function unzip(buffer, kind) {
    const b = new Uint8Array(buffer), v = new DataView(b.buffer, b.byteOffset, b.byteLength), list = new Map();
    let e = b.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw notOffice(kind);
    let p = v.getUint32(e + 16, true), expanded = 0;
    const tooLarge = () => Error('This Office document is too large when unpacked. Try a smaller file.');
    if (v.getUint16(e + 10, true) > 4096) throw tooLarge();
    for (let i = 0, n = v.getUint16(e + 10, true); i < n; i++) {
      if (p + 46 > b.length || v.getUint32(p, true) !== 0x02014b50) throw notOffice(kind);
      const len = v.getUint16(p + 28, true);
      list.set(dec.decode(b.subarray(p + 46, p + 46 + len)), {method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true)});
      p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    const zip = {
      has: name => list.has(name),
      async bytes(name) {
        const f = name && list.get(name);
        if (!f) return null;
        const start = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = b.subarray(start, start + f.size);
        if (raw.length !== f.size) throw notOffice(kind);
        if (f.method === 0) {
          expanded += raw.length;
          if (expanded > 96e6) throw tooLarge();
          return raw;
        }
        if (f.method !== 8) throw notOffice(kind);
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        const bounded = stream.pipeThrough(new TransformStream({transform(chunk, controller) {
          expanded += chunk.length;
          if (expanded > 96e6) throw tooLarge();
          controller.enqueue(chunk);
        }}));
        return new Uint8Array(await new Response(bounded).arrayBuffer());
      },
      async xml(name) {
        const data = await zip.bytes(name);
        if (!data) return null;
        const doc = new DOMParser().parseFromString(dec.decode(data), 'application/xml');
        if (doc.getElementsByTagName('parsererror').length) throw Error(`Part of this ${kind} file is damaged (${name}), so it could not be read.`);
        return doc;
      }
    };
    return zip;
  }
  const all = (el, name) => el ? [...el.getElementsByTagNameNS('*', name)] : [];
  const one = (el, name) => el ? el.getElementsByTagNameNS('*', name)[0] || null : null;
  const kids = (el, name) => el ? [...el.children].filter(c => !name || c.localName === name) : [];
  const kid = (el, name) => el ? [...el.children].find(c => c.localName === name) || null : null;
  const attr = (el, name) => el ? el.getAttribute(name) : null;
  const val = (el, name) => attr(kid(el, name), 'w:val');
  function resolve(from, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = from.split('/').slice(0, -1);
    for (const s of target.split('/')) s === '..' ? parts.pop() : s && s !== '.' && parts.push(s);
    return parts.join('/');
  }
  async function relList(zip, part) {
    const doc = await zip.xml(part ? part.replace(/([^/]*)$/, '_rels/$1.rels') : '_rels/.rels');
    return all(doc, 'Relationship').filter(r => attr(r, 'TargetMode') !== 'External')
      .map(r => ({id: attr(r, 'Id'), type: attr(r, 'Type') || '', target: resolve(part, decodeURI(attr(r, 'Target') || ''))}));
  }
  const relOf = (list, type) => list.find(r => r.type.endsWith('/' + type))?.target;
  async function openZip(file, kind) {
    const data = await file.arrayBuffer(), head = new Uint8Array(data, 0, Math.min(8, data.byteLength));
    if (head[0] === 0xd0 && head[1] === 0xcf) throw notOffice(kind); // an old binary file, or an encrypted one
    const zip = await unzip(data, kind), main = relOf(await relList(zip, ''), 'officeDocument');
    if (!main || !zip.has(main)) throw notOffice(kind);
    return {zip, main};
  }
  // Characters XML cannot hold are dropped rather than breaking the file.
  const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const NS = {
    r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
    p: 'http://schemas.openxmlformats.org/presentationml/2006/main', rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
    ct: 'http://schemas.openxmlformats.org/package/2006/content-types', doc: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
  };
  const relsXml = list => XML + `<Relationships xmlns="${NS.rel}">` + list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${NS.doc}${type}" Target="${esc(target)}"/>`).join('') + '</Relationships>';
  const typesXml = overrides => XML + `<Types xmlns="${NS.ct}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>` +
    overrides.map(([part, type]) => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/>`).join('') + '</Types>';
  const pack = async (parts, type) => new Blob([await Processing.archive(parts.map(([name, data]) => ({name, data: typeof data === 'string' ? enc.encode(data) : data})))], {type});
  const colName = n => { let s = ''; for (n++; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  function loadScript(src) {
    return new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(Error('Could not load OCR. Check your internet connection and retry.')); document.head.append(s) });
  }

  /* ---------- reading PDF pages ---------- */

  async function openPdf(file) { return Processing.pdf({data: await file.arrayBuffer(), isEvalSupported: false}).promise }
  function fontOf(page, id, style) {
    let name = '', obj = null;
    try { if (page.commonObjs.has(id)) { obj = page.commonObjs.get(id); name = obj.name || '' } } catch { /* the font is not loaded; use the generic family */ }
    const base = name.replace(/^[A-Z]{6}\+/, '').split(/[-,]/)[0].replace(/(PS)?MT$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    const generic = /mono/i.test(style?.fontFamily) || /courier|mono/i.test(base) ? 'Courier New' : /serif/.test(style?.fontFamily || '') && !/sans/.test(style?.fontFamily || '') || /times/i.test(base) ? 'Times New Roman' : 'Arial';
    const known = {Helvetica: 'Arial', Times: 'Times New Roman', 'Times Roman': 'Times New Roman', Courier: 'Courier New', Symbol: 'Symbol'};
    return {
      font: known[base] || (base && !/^g_/.test(base) && base.length > 2 ? base : generic),
      bold: !!obj?.bold || !!obj?.black || /bold|black|heavy|semibold|demi/i.test(name),
      italic: !!obj?.italic || /italic|oblique/i.test(name)
    };
  }
  // Text items in page space (origin top-left, y down, points), plus pictures when asked. Baseline y per item.
  async function readPage(page, {images = false} = {}) {
    const view = page.getViewport({scale: 1}), content = await page.getTextContent(), ops = await page.getOperatorList(), {Util, OPS} = pdfjsLib;
    const items = [];
    for (const it of content.items) {
      if (!it.str || !it.str.trim()) continue;
      const t = Util.transform(view.transform, it.transform), size = Math.hypot(t[2], t[3]);
      if (size < 1) continue;
      items.push({str: it.str, x: t[4], y: t[5], w: it.width || size * it.str.length * .5, size, ...fontOf(page, it.fontName, content.styles[it.fontName])});
    }
    const pictures = [];
    if (images) {
      let ctm = [1, 0, 0, 1, 0, 0];
      const stack = [];
      for (let i = 0; i < ops.fnArray.length && pictures.length < 60; i++) {
        const fn = ops.fnArray[i], args = ops.argsArray[i];
        if (fn === OPS.save) stack.push(ctm);
        else if (fn === OPS.restore) ctm = stack.pop() || ctm;
        else if (fn === OPS.transform) ctm = Util.transform(ctm, args);
        else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (args[0]) ctm = Util.transform(ctm, args[0]) }
        else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
        else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
          const m = Util.transform(view.transform, ctm), xs = [0, m[0], m[2], m[0] + m[2]].map(d => m[4] + d), ys = [0, m[1], m[3], m[1] + m[3]].map(d => m[5] + d);
          const box = {x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys)};
          if (box.w < 12 || box.h < 12) continue;
          const data = fn === OPS.paintInlineImageXObject ? args[0] : await imageObject(page, args[0]);
          const png = data && await imagePng(data);
          if (png) pictures.push({...box, png});
        }
      }
    }
    return {items, pictures, W: view.width, H: view.height};
  }
  function imageObject(page, id) {
    const objs = id.startsWith('g_') ? page.commonObjs : page.objs;
    return Promise.race([new Promise(r => objs.get(id, r)), new Promise(r => setTimeout(() => r(null), 4000))]);
  }
  // shortcut: every picture is saved as PNG, which is larger than JPEG for photos; switch photos to JPEG if files get big.
  async function imagePng(img) {
    const {width: w, height: h} = img;
    if (!w || !h || w * h > 25e6) return null;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (img.bitmap) ctx.drawImage(img.bitmap, 0, 0);
    else if (img.data) {
      const out = ctx.createImageData(w, h), d = out.data, s = img.data, n = w * h;
      if (img.kind === 3) d.set(s.subarray(0, n * 4));
      else if (img.kind === 2) for (let i = 0; i < n; i++) { d[i * 4] = s[i * 3]; d[i * 4 + 1] = s[i * 3 + 1]; d[i * 4 + 2] = s[i * 3 + 2]; d[i * 4 + 3] = 255 }
      else if (img.kind === 1) { const row = (w + 7) >> 3; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const on = s[y * row + (x >> 3)] >> (7 - (x & 7)) & 1, i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = on ? 255 : 0; d[i + 3] = 255 } }
      else return null;
      ctx.putImageData(out, 0, 0);
    } else return null;
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    c.width = c.height = 0;
    return blob && new Uint8Array(await blob.arrayBuffer());
  }
  // Items on one baseline make a line, left to right. Columns side by side read across the page.
  function toLines(items) {
    const out = [];
    for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
      const last = out.at(-1);
      if (last && Math.abs(it.y - last.y) < Math.min(last.size, it.size) * .5) { last.items.push(it); last.size = Math.max(last.size, it.size) }
      else out.push({y: it.y, size: it.size, items: [it]});
    }
    for (const l of out) {
      l.items.sort((a, b) => a.x - b.x);
      l.x0 = l.items[0].x; l.x1 = Math.max(...l.items.map(i => i.x + i.w));
      l.bold = l.items.every(i => i.bold);
      l.text = l.items.map(i => i.str).join(' ');
    }
    return out;
  }
  // Splits a line where the gap is wider than `gap` em: table cells, or separate boxes.
  function cellsOf(line, gap) {
    const cells = [];
    for (const it of line.items) {
      const c = cells.at(-1);
      if (c && it.x - c.x1 < Math.max(it.size, c.size) * gap) { c.items.push(it); c.x1 = Math.max(c.x1, it.x + it.w); c.size = Math.max(c.size, it.size) }
      else cells.push({x0: it.x, x1: it.x + it.w, size: it.size, items: [it]});
    }
    for (const c of cells) { c.text = joinItems(c.items); c.bold = c.items.every(i => i.bold) }
    return cells;
  }
  const needsSpace = (prev, it) => it.x - (prev.x + prev.w) > Math.min(prev.size, it.size) * .15 && !/\s$/.test(prev.str) && !/^\s/.test(it.str);
  const joinItems = list => list.map((it, i) => (i && needsSpace(list[i - 1], it) ? ' ' : '') + it.str).join('').trim();

  /* ---------- PDF to Word ---------- */

  async function pdfToWord(file) {
    const doc = await openPdf(file), useOcr = byId('cvOcr')?.checked, media = [], body = [];
    let worker = null, paragraphs = 0, headings = 0, scanned = 0, ocred = 0, first = null;
    try {
      const pages = [];
      for (let n = 1; n <= doc.numPages; n++) {
        await Processing.step('Converting page', n, doc.numPages);
        say(`Reading page ${n} of ${doc.numPages}…`);
        const page = await doc.getPage(n), read = await readPage(page, {images: byId('cvImages')?.checked !== false});
        if (!read.items.length) {
          scanned++;
          if (useOcr) {
            if (!worker) worker = await ocrWorker(byId('cvOcrLang')?.value || 'eng', n, doc.numPages);
            const vp = page.getViewport({scale: 2}), c = document.createElement('canvas');
            c.width = vp.width; c.height = vp.height;
            await page.render({canvasContext: c.getContext('2d'), viewport: vp}).promise;
            read.ocr = (await worker.recognize(c)).data.text;
            c.width = c.height = 0;
            read.pictures = [];
            ocred++;
          }
        }
        pages.push(read);
        page.cleanup();
      }
      // The body text size is the one most characters use; bigger text becomes headings.
      const counts = new Map();
      for (const p of pages) for (const it of p.items) { const k = Math.round(it.size * 2) / 2; counts.set(k, (counts.get(k) || 0) + it.str.length) }
      const bodySize = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || 11;
      first = pages[0];
      const left = Math.max(18, Math.min(144, Math.min(...pages.flatMap(p => p.items.map(i => i.x)), 72)));
      pages.forEach((p, i) => {
        const blocks = [];
        if (p.ocr) for (const text of p.ocr.split(/\n\s*\n/).map(t => t.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean)) blocks.push({top: 0, xml: pXml({runs: [{text, st: {font: 'Arial', size: bodySize, bold: false, italic: false}}]})});
        for (const para of toParagraphs(toLines(p.items), p.W)) {
          const size = para.size, level = para.text.length < 200 ? size >= bodySize * 1.6 ? 1 : size >= bodySize * 1.3 ? 2 : size >= bodySize * 1.12 && para.bold ? 3 : 0 : 0;
          if (level) headings++;
          paragraphs++;
          blocks.push({top: para.top, xml: pXml({...para, level, indent: para.align ? 0 : Math.max(0, para.x0 - left)})});
        }
        for (const pic of p.pictures) {
          media.push(pic.png);
          const k = Math.min(1, (p.W - 2 * left) / pic.w, (p.H - 144) / pic.h);
          blocks.push({top: pic.y, xml: picXml(media.length, pic.w * k, pic.h * k)});
        }
        blocks.sort((a, b) => a.top - b.top);
        if (i) { if (blocks.length) blocks[0].xml = blocks[0].xml.replace(/<w:pPr>(<w:pStyle [^>]*\/>)?/, '$&<w:pageBreakBefore/>'); else blocks.push({xml: '<w:p><w:pPr><w:pageBreakBefore/></w:pPr></w:p>'}) }
        body.push(...blocks.map(b => b.xml));
      });
      if (!paragraphs && !ocred && !media.length) throw Error(scanned ? 'This PDF has no selectable text: its pages are scans or pictures. Tick "Read scanned pages with OCR" and convert again.' : 'This PDF has no text or pictures to convert.');
      const blob = await docxPackage(body, first, left, media);
      const notes = [`${plural(doc.numPages, 'page')} became ${plural(paragraphs, 'paragraph')}`];
      if (headings) notes.push(plural(headings, 'heading'));
      if (media.length) notes.push(plural(media.length, 'picture'));
      let done = `Done. ${notes.join(', ')}.`;
      if (ocred) done += ` Text on ${plural(ocred, 'scanned page')} was read with OCR; check names and numbers.`;
      else if (scanned) done += ` ${plural(scanned, 'page')} had no selectable text (scans). Tick "Read scanned pages with OCR" to turn them into text.`;
      return {blob, name: 'shoshin.docx', done: done + ' Open it in Word to check the layout.'};
    } finally {
      if (worker) await worker.terminate();
      doc.destroy();
    }
  }
  async function ocrWorker(lang, n, total) {
    const files = location.origin + '/vendor/tesseract-5.1.1';
    if (!window.Tesseract) await loadScript(files + '/tesseract.min.js');
    return Tesseract.createWorker(lang, 1, {workerPath: files + '/worker.min.js', corePath: files, langPath: files,
      logger: m => { if (m.status === 'recognizing text') say(`Reading scanned page with OCR… ${Math.round(m.progress * 100)}%`) }});
  }
  // Lines join into a paragraph while the spacing, size and style stay the same.
  function toParagraphs(lines, pageW) {
    const out = [];
    let cur = null;
    const right = Math.max(...lines.map(l => l.x1), 0);
    for (const l of lines) {
      const last = cur?.lines.at(-1), gap = last ? l.y - last.y : 0;
      const joins = last && gap > 0 && gap < last.size * 1.75 && Math.abs(l.size - last.size) < last.size * .15 && l.bold === last.bold &&
        l.x0 - last.x0 < l.size && !(/[.!?:]$/.test(last.text.trim()) && last.x1 < right - l.size * 4);
      if (joins) cur.lines.push(l);
      else { cur = {lines: [l], gapBefore: last ? gap - last.size * 1.2 : 0}; out.push(cur) }
    }
    return out.map(p => {
      const runs = [];
      p.lines.forEach((l, i) => l.items.forEach((it, j) => {
        const st = {font: it.font, size: it.size, bold: it.bold, italic: it.italic}, prev = runs.at(-1);
        let text = it.str;
        if (j && needsSpace(l.items[j - 1], it)) text = ' ' + text;
        if (!j && i && !/-$/.test(prev.text)) text = ' ' + text;
        if (prev && prev.st.font === st.font && Math.abs(prev.st.size - st.size) < .3 && prev.st.bold === st.bold && prev.st.italic === st.italic) prev.text += text;
        else runs.push({text, st});
      }));
      const size = Math.max(...p.lines.map(l => l.size)), x0 = Math.min(...p.lines.map(l => l.x0)), x1 = Math.max(...p.lines.map(l => l.x1));
      const centered = p.lines.length <= 3 && Math.abs((x0 + x1) / 2 - pageW / 2) < size && x0 > pageW * .15;
      return {runs, size, x0, top: p.lines[0].y - size, bold: p.lines.every(l => l.bold), text: p.lines.map(l => l.text).join(' '),
        before: Math.max(0, Math.min(48, p.gapBefore)), first: p.lines.length > 1 ? Math.max(0, p.lines[0].x0 - x0) : 0, align: centered ? 'center' : ''};
    });
  }
  const tw = pt => Math.round(pt * 20), emu = pt => Math.round(pt * 12700);
  function pXml(p) {
    const ppr = (p.level ? `<w:pStyle w:val="Heading${p.level}"/>` : '') + `<w:spacing w:before="${tw(p.before || 0)}" w:after="0"/>` +
      (p.indent > 1 || p.first > 1 ? `<w:ind w:left="${tw(p.indent || 0)}" w:firstLine="${tw(p.first || 0)}"/>` : '') + (p.align ? `<w:jc w:val="${p.align}"/>` : '');
    return `<w:p><w:pPr>${ppr}</w:pPr>` + p.runs.map(({text, st}) => {
      const f = esc(st.font), hp = Math.max(2, Math.round(st.size * 2));
      return `<w:r><w:rPr><w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}" w:eastAsia="${f}"/>${st.bold ? '<w:b/><w:bCs/>' : ''}${st.italic ? '<w:i/><w:iCs/>' : ''}<w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/></w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
    }).join('') + '</w:p>';
  }
  const picXml = (n, w, h) => `<w:p><w:pPr><w:spacing w:before="120" w:after="120"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(w)}" cy="${emu(h)}"/><wp:docPr id="${n}" name="Picture ${n}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  function docxPackage(body, first, left, media) {
    const W = first?.W || 595.28, H = first?.H || 841.89, m = tw(left);
    const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const document = XML + `<w:document xmlns:w="${w}" xmlns:r="${NS.r}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="${NS.a}" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>` +
      body.join('') + `<w:sectPr><w:pgSz w:w="${tw(W)}" w:h="${tw(H)}"${W > H ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1080" w:right="${m}" w:bottom="1080" w:left="${m}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const heading = (n, size) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
    const styles = XML + `<w:styles xmlns:w="${w}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-IN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
      `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 32)}${heading(2, 26)}${heading(3, 24)}</w:styles>`;
    return pack([
      ['[Content_Types].xml', typesXml([['word/document.xml', 'wordprocessingml.document.main+xml'], ['word/styles.xml', 'wordprocessingml.styles+xml']])],
      ['_rels/.rels', relsXml([['rId1', 'officeDocument', 'word/document.xml']])],
      ['word/_rels/document.xml.rels', relsXml([['rId1', 'styles', 'styles.xml'], ...media.map((_, i) => [`rIdImg${i + 1}`, 'image', `media/image${i + 1}.png`])])],
      ['word/document.xml', document], ['word/styles.xml', styles],
      ...media.map((data, i) => [`word/media/image${i + 1}.png`, data])
    ], MIME.docx);
  }

  /* ---------- PDF to Excel ---------- */

  // "1,234.50", "(12)", "-7%", "₹ 99" -> a number and a display format. Codes like "007" stay text.
  function parseNumber(text) {
    let s = text.trim().replace(/\u2212/g, '-'), neg = false, pct = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim() }
    if (s.startsWith('-')) { neg = !neg; s = s.slice(1).trim() }
    s = s.replace(/^[$€£₹¥]\s?/, '');
    if (s.endsWith('%')) { pct = true; s = s.slice(0, -1).trim() }
    if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(s) || /^0\d/.test(s) || s.replace(/\D/g, '').length > 15) return null;
    const v = +s.replace(/,/g, '') * (neg ? -1 : 1), decimals = (s.split('.')[1] || '').length;
    return {v: pct ? v / 100 : v, fmt: pct ? (decimals ? 4 : 3) : s.includes(',') ? (decimals ? 2 : 1) : 0};
  }
  async function pdfToExcel(file) {
    const doc = await openPdf(file), sheets = [];
    let numbers = 0, filled = 0;
    try {
      for (let n = 1; n <= doc.numPages; n++) {
        await Processing.step('Converting page', n, doc.numPages);
        say(`Reading page ${n} of ${doc.numPages}…`);
        const page = await doc.getPage(n), {items} = await readPage(page), lines = toLines(items).map(l => cellsOf(l, .8));
        page.cleanup();
        // Columns are the x ranges that cells of table-like lines (two or more cells) overlap on.
        let spans = lines.filter(cells => cells.length > 1).flat().map(c => [c.x0, c.x1]).sort((a, b) => a[0] - b[0]);
        const cols = [];
        for (const [a, b] of spans) { const last = cols.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else cols.push([a, b]) }
        const colOf = c => { let best = 0, d = Infinity; cols.forEach(([a, b], i) => { const o = Math.min(b, c.x1) - Math.max(a, c.x0), dist = o > 0 ? -o : Math.min(Math.abs(c.x0 - a), Math.abs(c.x0 - b)); if (dist < d) { d = dist; best = i } }); return best };
        const rows = lines.map(cells => {
          const row = [];
          for (const c of cells) { let i = cols.length ? colOf(c) : 0; while (row[i]) i++; row[i] = c }
          return row;
        });
        const widths = cols.map(([a, b]) => Math.max(8, Math.min(60, (b - a) / 5.5 + 2)));
        for (const row of rows) for (const c of row) if (c) { c.num = parseNumber(c.text); if (c.num) numbers++; filled++ }
        sheets.push({name: `Page ${n}`, rows, widths});
      }
      if (!filled) throw Error('This PDF has no selectable text, so there is no table to find. Scanned pages need OCR first: use Extract PDF text with Searchable PDF, then convert that file.');
      return {blob: await xlsxPackage(sheets), name: 'shoshin.xlsx', done: `Done. ${plural(sheets.length, 'sheet')}, one per page, with ${plural(filled, 'cell')}; ${plural(numbers, 'number')} stored as numbers. Check column breaks and merged headings in Excel.`};
    } finally { doc.destroy() }
  }
  function xlsxPackage(sheets) {
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const sheetXml = s => XML + `<worksheet xmlns="${main}">` + (s.widths.length ? '<cols>' + s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(1)}" customWidth="1"/>`).join('') + '</cols>' : '') + '<sheetData>' +
      s.rows.map((row, r) => `<row r="${r + 1}">` + [...row].map((c, i) => {
        if (!c) return '';
        const ref = colName(i) + (r + 1), style = (c.num ? c.num.fmt : 0) + (c.bold ? 5 : 0);
        return c.num ? `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${c.num.v}</v></c>` : `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${esc(c.text)}</t></is></c>`;
      }).join('') + '</row>').join('') + '</sheetData></worksheet>';
    const xf = (fmt, font) => `<xf numFmtId="${fmt}" fontId="${font}" fillId="0" borderId="0" xfId="0"${fmt ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}/>`;
    const formats = [0, 3, 4, 9, 10];
    const styles = XML + `<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="10">${formats.map(f => xf(f, 0)).join('')}${formats.map(f => xf(f, 1)).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    const workbook = XML + `<workbook xmlns="${main}" xmlns:r="${NS.r}"><sheets>` + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>';
    return pack([
      ['[Content_Types].xml', typesXml([['xl/workbook.xml', 'spreadsheetml.sheet.main+xml'], ['xl/styles.xml', 'spreadsheetml.styles+xml'], ...sheets.map((_, i) => [`xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet+xml'])])],
      ['_rels/.rels', relsXml([['rId1', 'officeDocument', 'xl/workbook.xml']])],
      ['xl/_rels/workbook.xml.rels', relsXml([...sheets.map((_, i) => [`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]), [`rId${sheets.length + 1}`, 'styles', 'styles.xml']])],
      ['xl/workbook.xml', workbook], ['xl/styles.xml', styles],
      ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])
    ], MIME.xlsx);
  }

  /* ---------- PDF to PowerPoint ---------- */

  async function pdfToPowerPoint(file) {
    const doc = await openPdf(file), withText = !!byId('cvText')?.checked, slides = [];
    let boxes = 0;
    try {
      const first = (await doc.getPage(1)).getViewport({scale: 1});
      // PowerPoint slides must be 1 to 56 inches on each side.
      const k = Math.min(1, 4032 / first.width, 4032 / first.height);
      const SW = first.width * k, SH = first.height * k;
      for (let n = 1; n <= doc.numPages; n++) {
        await Processing.step('Converting page', n, doc.numPages);
        say(`Drawing slide ${n} of ${doc.numPages}…`);
        const page = await doc.getPage(n), vp1 = page.getViewport({scale: 1}), scale = Math.min(200 / 72, Math.sqrt(14e6 / (vp1.width * vp1.height))), vp = page.getViewport({scale});
        const c = document.createElement('canvas'), ctx = c.getContext('2d', {alpha: false});
        c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        if (withText) ctx.fillText = ctx.strokeText = () => {}; // the text goes in editable boxes instead
        await page.render({canvasContext: ctx, viewport: vp}).promise;
        const jpg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', .92))).arrayBuffer());
        c.width = c.height = 0;
        // Pages of another shape are fitted inside the slide.
        const f = Math.min(SW / vp1.width, SH / vp1.height), ox = (SW - vp1.width * f) / 2, oy = (SH - vp1.height * f) / 2;
        const texts = [];
        if (withText) {
          const {items} = await readPage(page);
          for (const line of toLines(items)) for (const cell of cellsOf(line, 1.5)) {
            texts.push({x: ox + cell.x0 * f, y: oy + (line.y - cell.size * .95) * f, w: (cell.x1 - cell.x0 + cell.size) * f, h: cell.size * 1.3 * f, runs: cell.items.map((it, i) => ({text: (i && needsSpace(cell.items[i - 1], it) ? ' ' : '') + it.str, size: it.size * f, bold: it.bold, italic: it.italic, font: it.font}))});
            boxes++;
          }
        }
        slides.push({jpg, pic: {x: ox, y: oy, w: vp1.width * f, h: vp1.height * f}, texts});
        page.cleanup();
      }
      let done = `Done. ${plural(slides.length, 'slide')}, one per page, each with the page as a picture.`;
      if (withText) done += ` ${plural(boxes, 'editable text box')} placed over them; the pictures have their text removed.`;
      return {blob: await pptxPackage(slides, SW, SH), name: 'shoshin.pptx', done};
    } finally { doc.destroy() }
  }
  const NS_PML = `xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"`;
  const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  const xfrm = b => `<a:xfrm><a:off x="${emu(b.x)}" y="${emu(b.y)}"/><a:ext cx="${Math.max(1, emu(b.w))}" cy="${Math.max(1, emu(b.h))}"/></a:xfrm>`;
  function pptxPackage(slides, SW, SH) {
    const slideXml = (s, n) => XML + `<p:sld ${NS_PML}><p:cSld><p:spTree>${GROUP}` +
      `<p:pic><p:nvPicPr><p:cNvPr id="2" name="Page ${n}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(s.pic)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>` +
      s.texts.map((t, i) => `<p:sp><p:nvSpPr><p:cNvPr id="${i + 3}" name="Text ${i + 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(t)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p>` +
        t.runs.map(r => `<a:r><a:rPr lang="en-IN" sz="${Math.max(100, Math.min(400000, Math.round(r.size * 100)))}"${r.bold ? ' b="1"' : ''}${r.italic ? ' i="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:latin typeface="${esc(r.font)}"/></a:rPr><a:t>${esc(r.text)}</a:t></a:r>`).join('') + '</a:p></p:txBody></p:sp>').join('') +
      '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>';
    const clr = (n, v) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`;
    const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', line = w => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>`;
    const theme = XML + `<a:theme xmlns:a="${NS.a}" name="Shoshin"><a:themeElements><a:clrScheme name="Shoshin"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>${clr('dk2', '141E3E')}${clr('lt2', 'F3F5FF')}${clr('accent1', '4353DB')}${clr('accent2', 'ED7D31')}${clr('accent3', 'A5A5A5')}${clr('accent4', 'FFC000')}${clr('accent5', '5B9BD5')}${clr('accent6', '70AD47')}${clr('hlink', '0563C1')}${clr('folHlink', '954F72')}</a:clrScheme>` +
      '<a:fontScheme name="Shoshin"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
      `<a:fmtScheme name="Shoshin"><a:fillStyleLst>${fill}${fill}${fill}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill}${fill}${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
    const master = XML + `<p:sldMaster ${NS_PML}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
    const layout = XML + `<p:sldLayout ${NS_PML} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
    const presentation = XML + `<p:presentation ${NS_PML}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>` + slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('') +
      `</p:sldIdLst><p:sldSz cx="${emu(SW)}" cy="${emu(SH)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
    return pack([
      ['[Content_Types].xml', typesXml([['ppt/presentation.xml', 'presentationml.presentation.main+xml'], ['ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster+xml'], ['ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout+xml'], ['ppt/theme/theme1.xml', 'theme+xml'], ...slides.map((_, i) => [`ppt/slides/slide${i + 1}.xml`, 'presentationml.slide+xml'])])],
      ['_rels/.rels', relsXml([['rId1', 'officeDocument', 'ppt/presentation.xml']])],
      ['ppt/_rels/presentation.xml.rels', relsXml([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ...slides.map((_, i) => [`rId${i + 3}`, 'slide', `slides/slide${i + 1}.xml`])])],
      ['ppt/presentation.xml', presentation], ['ppt/theme/theme1.xml', theme],
      ['ppt/slideMasters/slideMaster1.xml', master], ['ppt/slideMasters/_rels/slideMaster1.xml.rels', relsXml([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']])],
      ['ppt/slideLayouts/slideLayout1.xml', layout], ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', relsXml([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])],
      ...slides.flatMap((s, i) => [[`ppt/slides/slide${i + 1}.xml`, slideXml(s, i + 1)], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, relsXml([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'image', `../media/page${i + 1}.jpeg`]])], [`ppt/media/page${i + 1}.jpeg`, s.jpg]])
    ], MIME.pptx);
  }

  /* ---------- writing PDFs: fonts, text runs and line layout shared by the three "to PDF" tools ---------- */

  const FAMILY = name => /courier|mono|consol|menlo|typewriter/i.test(name || '') ? 'mono' : /times|georgia|garamond|cambria|serif|book|palatino|minion|baskerville|century/i.test(name || '') && !/sans/i.test(name) ? 'serif' : 'sans';
  const CSS = {sans: 'Arial, "Nirmala UI", "Noto Sans", sans-serif', serif: '"Times New Roman", "Noto Serif", serif', mono: '"Courier New", monospace'};
  const hexRgb = hex => /^[0-9a-f]{6}$/i.test(hex || '') ? [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)) : null;
  async function writer() {
    const {PDFDocument, StandardFonts, rgb} = PDFLib, pdf = await PDFDocument.create(), fonts = {}, pictures = new Map(), images = new Map();
    const names = {sans: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'], serif: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'], mono: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique']};
    for (const fam in names) fonts[fam] = await Promise.all(names[fam].map(n => pdf.embedFont(StandardFonts[n])));
    const measurer = document.createElement('canvas').getContext('2d'), latin = new Set(fonts.sans[0].getCharacterSet());
    const W = {
      pdf, picturesAllowed: byId('cvPictures')?.checked !== false, pictureText: [], skipped: {},
      font: st => fonts[st.fam || 'sans'][(st.bold ? 1 : 0) + (st.italic ? 2 : 0)],
      color: st => { const c = st.color || [0, 0, 0]; return rgb(c[0] / 255, c[1] / 255, c[2] / 255) },
      // The standard PDF fonts hold Latin text only (WinAnsi); pdf-lib would write "?" for the rest, so it is drawn as a picture.
      canEncode: ch => latin.has(ch.codePointAt(0)),
      cssFont: (st, k = 1) => `${st.italic ? 'italic ' : ''}${st.bold ? 'bold ' : ''}${st.size * k}px ${CSS[st.fam || 'sans']}`,
      measure(text, st, pic) { if (pic) { measurer.font = W.cssFont(st); return measurer.measureText(text).width } return W.font(st).widthOfTextAtSize(text, st.size) },
      skip(what) { W.skipped[what] = (W.skipped[what] || 0) + 1 },
      async picture(text, st) {
        const key = text + '|' + W.cssFont(st) + (st.color || '');
        if (!pictures.has(key)) {
          const k = 4, c = document.createElement('canvas'), ctx = c.getContext('2d');
          ctx.font = W.cssFont(st, k);
          c.width = Math.ceil(ctx.measureText(text).width) + 2; c.height = Math.ceil(st.size * k * 1.4);
          ctx.font = W.cssFont(st, k);
          ctx.fillStyle = `rgb(${(st.color || [0, 0, 0]).join(',')})`;
          ctx.fillText(text, 1, st.size * k * 1.1);
          const png = await new Promise(r => c.toBlob(r, 'image/png'));
          pictures.set(key, {img: await pdf.embedPng(await png.arrayBuffer()), w: c.width / k, h: c.height / k});
          c.width = c.height = 0;
        }
        return pictures.get(key);
      },
      // PNG and JPEG are embedded as they are; GIF, BMP and WebP go through a canvas. EMF and WMF drawings are skipped.
      async image(bytes, key = bytes) {
        if (!images.has(key)) {
          let img = null;
          try {
            if (bytes[0] === 0x89 && bytes[1] === 0x50) img = await pdf.embedPng(bytes);
            else if (bytes[0] === 0xff && bytes[1] === 0xd8) img = await pdf.embedJpg(bytes);
            else {
              const bmp = await createImageBitmap(new Blob([bytes])), c = document.createElement('canvas');
              c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0);
              img = await pdf.embedPng(await (await new Promise(r => c.toBlob(r, 'image/png'))).arrayBuffer());
              c.width = c.height = 0;
            }
          } catch { W.skip('picture') }
          images.set(key, img);
        }
        return images.get(key);
      }
    };
    return W;
  }
  // Text becomes atoms: words, spaces and pieces in other scripts that must be drawn as pictures.
  function textAtoms(W, text, st) {
    const out = [];
    if (st.caps) text = text.toUpperCase();
    for (const [token] of text.matchAll(/\t|[^\S\t]+|\S+/g)) {
      if (token === '\t') { out.push({t: 'tab', st}); continue }
      if (!token.trim()) { out.push({t: 'space', text: ' ', st, w: W.measure(' ', st)}); continue }
      let piece = '', pic = null;
      for (const ch of token) {
        const p = !W.canEncode(ch);
        if (pic !== null && p !== pic) { out.push(word(W, piece, st, pic)); piece = '' }
        piece += ch; pic = p;
      }
      if (piece) out.push(word(W, piece, st, pic));
    }
    return out;
  }
  function word(W, text, st, pic) {
    if (pic) {
      if (!W.picturesAllowed) throw Error(`This file has text the built-in PDF fonts cannot show ("${text.slice(0, 24)}"). Shoshin will not swap it for question marks. Tick "Draw other scripts as pictures" to keep it as a picture.`);
      if (W.pictureText.length < 3 && !W.pictureText.includes(text)) W.pictureText.push(text);
      W.pictureCount = (W.pictureCount || 0) + 1;
    }
    return {t: 'text', text, st, pic, w: W.measure(text, st, pic)};
  }
  // Greedy line breaking at spaces. A word longer than the line is split between characters.
  function wrap(W, atoms, width, firstWidth = width) {
    const lines = [];
    let line = {atoms: [], w: 0};
    const room = () => (lines.length ? width : firstWidth) + .01;
    const end = brk => { while (line.atoms.at(-1)?.t === 'space') line.w -= line.atoms.pop().w; line.brk = brk; lines.push(line); line = {atoms: [], w: 0} };
    for (let i = 0; i < atoms.length;) {
      const a = atoms[i];
      if (a.t === 'br' || a.t === 'page') { end(a.t); i++; continue }
      if (a.t === 'space') { if (line.atoms.length || !lines.length || lines.at(-1).brk !== 'wrap') { line.atoms.push(a); line.w += a.w } i++; continue }
      if (a.t === 'tab') { const w = 36 - line.w % 36 || 36; line.atoms.push({...a, w}); line.w += w; i++; continue }
      let j = i, w = 0;
      while (j < atoms.length && (atoms[j].t === 'text' || atoms[j].t === 'img')) w += atoms[j++].w;
      let group = atoms.slice(i, j);
      i = j;
      if (line.w + w > room() && line.atoms.some(x => x.t !== 'space')) end('wrap');
      while (w > room() && group.length === 1 && group[0].t === 'text' && [...group[0].text].length > 1) {
        const g = group[0], chars = [...g.text];
        let k = 1;
        while (k < chars.length && line.w + W.measure(chars.slice(0, k + 1).join(''), g.st, g.pic) <= room()) k++;
        const head = chars.slice(0, k).join(''), tail = chars.slice(k).join(''), hw = W.measure(head, g.st, g.pic);
        line.atoms.push({...g, text: head, w: hw}); line.w += hw; end('wrap');
        group = [{...g, text: tail, w: W.measure(tail, g.st, g.pic)}]; w = group[0].w;
      }
      line.atoms.push(...group); line.w += w;
    }
    if (line.atoms.length || !lines.length) end('end');
    return lines;
  }
  // Line height from the tallest atom; `spacing` is {mult} or {exact} or {atLeast} in points.
  function measureLines(lines, markSize, spacing = {mult: 1}) {
    for (const l of lines) {
      let asc = 0, desc = 0;
      for (const a of l.atoms) { if (a.t === 'img') asc = Math.max(asc, a.h); else if (a.st) { asc = Math.max(asc, a.st.size * .92); desc = Math.max(desc, a.st.size * .26) } }
      if (!asc) { asc = markSize * .92; desc = markSize * .26 }
      const natural = asc + desc;
      l.h = spacing.exact ? spacing.exact : spacing.atLeast ? Math.max(natural, spacing.atLeast) : natural * (spacing.mult || 1);
      l.base = spacing.exact ? Math.min(l.h, asc + (l.h - natural) / 2) : l.h - desc;
    }
    return lines;
  }
  async function drawLine(W, page, line, x, top, avail, align) {
    const extra = avail - line.w, spaces = line.atoms.filter(a => a.t === 'space').length;
    let gap = 0;
    if (align === 'center') x += extra / 2;
    else if (align === 'right') x += extra;
    else if (align === 'both' && line.brk === 'wrap' && spaces && extra > 0) gap = extra / spaces;
    const base = top - line.base;
    let seg = null;
    const flush = () => { if (seg) page.drawText(seg.text, {x: seg.x, y: base, size: seg.st.size, font: W.font(seg.st), color: W.color(seg.st)}); seg = null };
    for (const a of line.atoms) {
      const w = a.w + (a.t === 'space' ? gap : 0);
      if (a.t === 'text' && !a.pic) { if (seg && seg.st === a.st && !gap) seg.text += a.text; else { flush(); seg = {x, text: a.text, st: a.st} } }
      else if (a.t === 'space' && seg && seg.st === a.st && !gap) seg.text += a.text;
      else {
        flush();
        if (a.t === 'img' && a.img) page.drawImage(a.img, {x, y: base, width: a.w, height: a.h});
        if (a.t === 'text' && a.pic) { const p = await W.picture(a.text, a.st); page.drawImage(p.img, {x, y: base - a.st.size * .3, width: p.w, height: p.h}) }
      }
      if (a.st && a.t !== 'img' && (a.st.underline || a.st.strike)) {
        const y = base + (a.st.strike ? a.st.size * .3 : -a.st.size * .12);
        page.drawLine({start: {x, y}, end: {x: x + w, y}, thickness: Math.max(.5, a.st.size * .05), color: W.color(a.st)});
      }
      x += w;
    }
    flush();
  }
  // A paragraph model shared by Word and PowerPoint: runs of {text, st} | {img, w, h} | {br} | {page} | {tab}.
  function layoutParagraph(W, para, width) {
    const p = para.p, indL = p.indL || 0, indR = p.indR || 0, first = p.first || 0, atoms = [];
    for (const r of para.runs) {
      if (r.text != null) atoms.push(...textAtoms(W, r.text, r.st));
      else if (r.img !== undefined) atoms.push({t: 'img', img: r.img, w: r.w, h: r.h});
      else atoms.push({t: r.br ? 'br' : r.page ? 'page' : 'tab', st: para.mark});
    }
    let start = indL + first, label = null;
    if (para.label?.text) {
      const la = textAtoms(W, para.label.text, para.label.st), lw = la.reduce((s, a) => s + (a.w || 0), 0);
      label = {atoms: la, x: indL + first, w: lw};
      start = first < 0 && lw + 3 <= -first ? indL : Math.ceil((indL + first + lw + 4) / 18) * 18;
    }
    const lines = wrap(W, atoms, width - indL - indR, width - start - indR);
    measureLines(lines, para.mark?.size || 11, p.spacing);
    if (label) measureLines([{atoms: label.atoms}], 0).forEach(l => { lines[0].h = Math.max(lines[0].h, l.h); lines[0].base = Math.max(lines[0].base, l.base) });
    lines.forEach((l, i) => { l.x = i ? indL : start; l.avail = width - l.x - indR });
    return {lines, label, before: p.before || 0, after: p.after || 0, align: p.align};
  }
  async function drawParagraphLines(W, page, lay, lines, x, top) {
    let y = top;
    for (const l of lines) {
      await drawLine(W, page, l, x + l.x, y, l.avail, lay.align);
      if (lay.label && l === lay.lines[0]) await drawLine(W, page, {atoms: lay.label.atoms, w: lay.label.w, base: l.base, brk: 'end'}, x + lay.label.x, y, lay.label.w, 'left');
      y -= l.h;
    }
    return y;
  }
  function pictureNote(W) {
    let note = '';
    if (W.pictureCount) note += ` ${plural(W.pictureCount, 'word')} in scripts the built-in PDF fonts lack (such as "${W.pictureText[0]}") ${W.pictureCount === 1 ? 'was' : 'were'} drawn as pictures, so they look right but cannot be searched or selected.`;
    const skipped = Object.entries(W.skipped).map(([what, n]) => plural(n, what));
    if (skipped.length) note += ` Skipped: ${skipped.join(', ')}.`;
    return note;
  }

  /* ---------- Word to PDF ---------- */

  async function readDocx(file) {
    const {zip, main} = await openZip(file, 'Word'), doc = await zip.xml(main), rels = await relList(zip, main);
    const rel = id => rels.find(r => r.id === id)?.target, styles = await zip.xml(relOf(rels, 'styles')), numbering = await zip.xml(relOf(rels, 'numbering')), theme = await zip.xml(relOf(rels, 'theme'));
    const themeFont = kind => attr(one(one(theme, kind), 'latin'), 'typeface');
    const fonts = {minor: themeFont('minorFont') || 'Calibri', major: themeFont('majorFont') || 'Calibri'};
    const on = e => !/^(0|false|off)$/i.test(attr(e, 'w:val') || '');
    const pt = v => v == null ? undefined : +v / 20;
    function rPr(el) {
      const o = {};
      if (!el) return o;
      for (const [tag, key] of [['b', 'bold'], ['i', 'italic'], ['strike', 'strike'], ['caps', 'caps'], ['vanish', 'hidden']]) { const e = kid(el, tag); if (e) o[key] = on(e) }
      const u = kid(el, 'u'); if (u) o.underline = attr(u, 'w:val') !== 'none';
      const sz = val(el, 'sz'); if (sz) o.size = +sz / 2;
      const c = hexRgb(val(el, 'color')); if (c) o.color = c;
      const f = kid(el, 'rFonts');
      if (f) { const t = attr(f, 'w:asciiTheme'), n = attr(f, 'w:ascii') || attr(f, 'w:hAnsi') || (t ? fonts[/major/i.test(t) ? 'major' : 'minor'] : null); if (n) o.font = n }
      return o;
    }
    function pPr(el) {
      const o = {};
      if (!el) return o;
      const jc = val(el, 'jc'); if (jc) o.align = {center: 'center', right: 'right', end: 'right', both: 'both', distribute: 'both'}[jc] || 'left';
      const sp = kid(el, 'spacing');
      if (sp) {
        if (attr(sp, 'w:before') != null) o.before = pt(attr(sp, 'w:before'));
        if (attr(sp, 'w:after') != null) o.after = pt(attr(sp, 'w:after'));
        const line = attr(sp, 'w:line'), rule = attr(sp, 'w:lineRule') || 'auto';
        if (line) o.spacing = rule === 'exact' ? {exact: +line / 20} : rule === 'atLeast' ? {atLeast: +line / 20} : {mult: +line / 240};
      }
      const ind = kid(el, 'ind');
      if (ind) {
        const l = attr(ind, 'w:left') ?? attr(ind, 'w:start'), r = attr(ind, 'w:right') ?? attr(ind, 'w:end');
        if (l != null) o.indL = pt(l);
        if (r != null) o.indR = pt(r);
        if (attr(ind, 'w:hanging') != null) o.first = -pt(attr(ind, 'w:hanging')); else if (attr(ind, 'w:firstLine') != null) o.first = pt(attr(ind, 'w:firstLine'));
      }
      const num = kid(el, 'numPr'); if (num) { o.numId = val(num, 'numId'); o.ilvl = +(val(num, 'ilvl') || 0) }
      const pb = kid(el, 'pageBreakBefore'); if (pb) o.pageBefore = on(pb);
      return o;
    }
    const table = new Map();
    let defaultP = null;
    for (const s of kids(styles?.documentElement, 'style')) {
      const id = attr(s, 'w:styleId');
      table.set(id, {name: val(s, 'name') || '', basedOn: val(s, 'basedOn'), p: pPr(kid(s, 'pPr')), r: rPr(kid(s, 'rPr')), borders: kid(kid(s, 'tblPr'), 'tblBorders')});
      if (attr(s, 'w:type') === 'paragraph' && /^(1|true|on)$/.test(attr(s, 'w:default') || '')) defaultP = id;
    }
    const chain = (id, depth = 0) => { const s = table.get(id); return s && depth < 10 ? [...chain(s.basedOn, depth + 1), s] : [] };
    const defaults = {p: pPr(kid(one(styles, 'pPrDefault'), 'pPr')), r: rPr(kid(one(styles, 'rPrDefault'), 'rPr'))};
    if (!defaults.r.size) defaults.r.size = 10;
    if (!defaults.r.font) defaults.r.font = fonts.minor;
    const styleOf = id => chain(id).reduce((o, s) => ({p: {...o.p, ...s.p}, r: {...o.r, ...s.r}, name: s.name}), {p: {...defaults.p}, r: {...defaults.r}, name: ''});

    const abstracts = new Map(), nums = new Map(), counters = new Map();
    for (const a of kids(numbering?.documentElement, 'abstractNum')) {
      const levels = [];
      for (const l of kids(a, 'lvl')) levels[+attr(l, 'w:ilvl')] = {fmt: val(l, 'numFmt') || 'decimal', text: val(l, 'lvlText') ?? '', start: +(val(l, 'start') ?? 1), p: pPr(kid(l, 'pPr')), r: rPr(kid(l, 'rPr'))};
      abstracts.set(attr(a, 'w:abstractNumId'), levels);
    }
    for (const n of kids(numbering?.documentElement, 'num')) nums.set(attr(n, 'w:numId'), val(n, 'abstractNumId'));
    const roman = n => { let s = ''; for (const [v, r] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) while (n >= v) { s += r; n -= v } return s };
    const letters = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(97 + (n - 1) % 26) + s; return s };
    const format = (n, fmt) => ({lowerLetter: letters(n), upperLetter: letters(n).toUpperCase(), lowerRoman: roman(n), upperRoman: roman(n).toUpperCase(), decimalZero: String(n).padStart(2, '0')}[fmt] ?? String(n));
    function label(numId, ilvl) {
      const levels = abstracts.get(nums.get(numId)), lv = levels?.[ilvl];
      if (!lv || numId === '0') return null;
      const c = counters.get(numId) || [];
      c[ilvl] = (c[ilvl] ?? lv.start - 1) + 1; c.length = ilvl + 1;
      counters.set(numId, c);
      if (lv.fmt === 'none') return {text: '', lv};
      if (lv.fmt === 'bullet') return {text: /wingdings|symbol/i.test(lv.r.font || '') && lv.text !== 'o' || /[\uf000-\uf0ff]/.test(lv.text) || !lv.text ? '•' : lv.text, lv};
      return {text: lv.text.replace(/%(\d)/g, (m, d) => format(c[d - 1] ?? levels[d - 1]?.start ?? 1, levels[d - 1]?.fmt)), lv};
    }

    const runStyle = r => ({fam: FAMILY(r.font), size: r.size || 10, bold: !!r.bold, italic: !!r.italic, underline: !!r.underline, strike: !!r.strike, caps: !!r.caps, color: r.color});
    const images = [];
    function paragraph(el) {
      const pr = kid(el, 'pPr'), base = styleOf(val(pr, 'pStyle') || defaultP), own = pPr(pr);
      let p = {...base.p, ...own};
      const heading = /^(heading ([1-9])|title)$/i.exec(base.name);
      const markR = {...base.r};
      if (heading && !chain(val(pr, 'pStyle')).some(s => s.r.size)) Object.assign(markR, {bold: true, size: heading[2] ? [0, 20, 16, 14, 12, 11, 11, 11, 11, 11][heading[2]] : 26});
      const num = p.numId && p.numId !== '0' ? label(p.numId, p.ilvl || 0) : null;
      if (num) p = {...base.p, ...num.lv.p, ...own};
      const runs = [], styleCache = new Map();
      const styleFor = props => { const k = JSON.stringify(props); if (!styleCache.has(k)) styleCache.set(k, runStyle(props)); return styleCache.get(k) };
      function run(r) {
        const props = {...markR, ...chain(val(kid(r, 'rPr'), 'rStyle')).reduce((o, s) => ({...o, ...s.r}), {}), ...rPr(kid(r, 'rPr'))};
        if (props.hidden) return;
        const st = styleFor(props);
        for (const c of kids(r)) {
          const n = c.localName;
          if (n === 't') runs.push({text: c.textContent, st});
          else if (n === 'tab' || n === 'ptab') runs.push({tab: true});
          else if (n === 'br' || n === 'cr') runs.push(attr(c, 'w:type') === 'page' ? {page: true} : {br: true});
          else if (n === 'noBreakHyphen') runs.push({text: '-', st});
          else if (n === 'drawing') {
            if (one(c, 'txbxContent')) { images.skip = (images.skip || 0) + 1; continue }
            const blip = one(c, 'blip'), ext = one(c, 'extent'), target = blip && rel(attr(blip, 'r:embed'));
            if (!target) { images.charts = (images.charts || 0) + 1; continue }
            const item = {img: null, path: target, w: +attr(ext, 'cx') / 12700 || 100, h: +attr(ext, 'cy') / 12700 || 100};
            images.push(item); runs.push(item);
          }
        }
      }
      (function walk(node) {
        for (const c of kids(node)) {
          const n = c.localName;
          if (n === 'r') run(c);
          else if (['hyperlink', 'ins', 'smartTag', 'fldSimple', 'customXml', 'sdtContent', 'sdt', 'moveTo'].includes(n)) walk(c);
        }
      })(el);
      const sect = kid(pr, 'sectPr');
      return {type: 'p', p, mark: styleFor(markR), runs, label: num?.text ? {text: num.text, st: styleFor({...markR, ...num.lv.r, font: markR.font})} : null, sect};
    }
    const hasBorders = b => b ? kids(b).some(e => !/^(none|nil)$/.test(attr(e, 'w:val') || 'none')) : null;
    function tableOf(el) {
      const pr = kid(el, 'tblPr'), style = val(pr, 'tblStyle');
      const borders = hasBorders(kid(pr, 'tblBorders')) ?? chain(style).reverse().map(s => hasBorders(s.borders)).find(v => v != null) ?? false;
      const grid = kids(kid(el, 'tblGrid'), 'gridCol').map(g => +attr(g, 'w:w') / 20 || 0);
      const rows = kids(el, 'tr').map(tr => ({
        h: +attr(kid(kid(tr, 'trPr'), 'trHeight'), 'w:val') / 20 || 0,
        cells: kids(tr, 'tc').map(tc => {
          const cp = kid(tc, 'tcPr'), vm = kid(cp, 'vMerge');
          return {span: +(val(cp, 'gridSpan') || 1), cont: !!vm && attr(vm, 'w:val') !== 'restart', fill: hexRgb(attr(kid(cp, 'shd'), 'w:fill')), w: +attr(kid(cp, 'tcW'), 'w:w') / 20 || 0, blocks: blocks(tc).flatMap(b => b.type === 'table' ? b.rows.flatMap(r => r.cells.flatMap(c => c.blocks)) : [b])};
        })
      }));
      return {type: 'table', grid, rows, borders, indent: +attr(kid(pr, 'tblInd'), 'w:w') / 20 || 0};
    }
    function blocks(container) {
      const out = [];
      for (const c of kids(container)) {
        if (c.localName === 'p') out.push(paragraph(c));
        else if (c.localName === 'tbl') out.push(tableOf(c));
        else if (c.localName === 'sdt') out.push(...blocks(kid(c, 'sdtContent')));
        else if (c.localName === 'customXml') out.push(...blocks(c));
      }
      return out;
    }
    const body = one(doc, 'body');
    if (!body) throw notOffice('Word');
    const list = blocks(body);
    const sectOf = s => {
      const size = kid(s, 'pgSz'), mar = kid(s, 'pgMar'), m = k => pt(attr(mar, 'w:' + k)) ?? 72;
      return {w: pt(attr(size, 'w:w')) || 595.28, h: pt(attr(size, 'w:h')) || 841.89, top: Math.abs(m('top')), bottom: Math.abs(m('bottom')), left: m('left'), right: m('right'), type: val(s, 'type') || 'nextPage'};
    };
    const sects = [...list.filter(b => b.sect).map(b => sectOf(b.sect)), sectOf(kid(body, 'sectPr'))];
    for (const img of images) img.bytes = await zip.bytes(img.path);
    return {blocks: list, sects, images, headers: !!one(kid(body, 'sectPr'), 'headerReference') || list.some(b => one(b.sect, 'headerReference'))};
  }

  async function wordToPdf(file) {
    const d = await readDocx(file), W = await writer();
    for (const img of d.images) img.img = img.bytes ? await W.image(img.bytes, img.path) : null;
    let sect = 0, page, S, y, pages = 0;
    const newPage = () => { S = d.sects[Math.min(sect, d.sects.length - 1)]; page = W.pdf.addPage([S.w, S.h]); y = S.h - S.top; pages++ };
    const atTop = () => y >= S.h - S.top - .5, bottom = () => S.bottom, width = () => S.w - S.left - S.right;
    newPage();
    for (const b of d.blocks) {
      if (b.type === 'p') {
        if (b.p.pageBefore && !atTop()) newPage();
        // Pictures wider than the text column shrink to fit it.
        for (const r of b.runs) if (r.img !== undefined && r.w > width()) { r.h *= width() / r.w; r.w = width() }
        const lay = layoutParagraph(W, b, width());
        if (!atTop()) y -= lay.before;
        for (const l of lay.lines) {
          if (y - l.h < bottom() && !atTop()) newPage();
          await drawParagraphLines(W, page, lay, [l], S.left, y);
          y -= l.h;
          if (l.brk === 'page') newPage();
        }
        y -= lay.after;
        // A section's own type says how it starts: on a new page unless it is continuous.
        if (b.sect && b !== d.blocks.at(-1)) { sect++; if (d.sects[sect].type !== 'continuous' || d.sects[sect].w !== S.w) newPage() }
      } else y = await drawTable(W, b, {get page() { return page }, get y() { return y }, set y(v) { y = v }, newPage, atTop, S: () => S, width});
    }
    const bytes = await W.pdf.save();
    let done = `Done. ${plural(pages, 'page')}, with selectable text in the standard PDF fonts.` + pictureNote(W);
    if (d.images.skip) done += ` ${plural(d.images.skip, 'text box')} skipped.`;
    if (d.images.charts) done += ` ${plural(d.images.charts, 'chart or shape')} skipped.`;
    if (d.headers) done += ' Headers and footers are not included.';
    return {bytes, pages, done};
  }
  async function drawTable(W, t, f) {
    const S = f.S(), avail = f.width() - t.indent;
    let grid = t.grid.length ? t.grid : (() => { const n = Math.max(...t.rows.map(r => r.cells.reduce((s, c) => s + c.span, 0)), 1); return Array(n).fill(avail / n) })();
    const total = grid.reduce((s, w) => s + w, 0);
    if (total > avail || !total) grid = grid.map(w => total ? w * avail / total : avail / grid.length);
    const pad = 5.4, x0 = S.left + t.indent;
    const rows = t.rows.map(r => {
      let col = 0;
      const cells = r.cells.map(c => {
        const x = x0 + grid.slice(0, col).reduce((s, w) => s + w, 0), w = grid.slice(col, col + c.span).reduce((s, v) => s + v, 0) || 20;
        for (const b of c.blocks) for (const r of b.runs) if (r.img !== undefined && r.w > w - 2 * pad) { r.h *= (w - 2 * pad) / r.w; r.w = w - 2 * pad }
        const cell = {...c, col, x, w, lays: c.cont ? [] : c.blocks.map(b => layoutParagraph(W, b, Math.max(10, w - 2 * pad)))};
        col += c.span;
        cell.h = cell.lays.reduce((s, l, i) => s + (i ? l.before : 0) + l.lines.reduce((a, x) => a + x.h, 0) + (i < cell.lays.length - 1 ? l.after : 0), 0) + 4;
        return cell;
      });
      return {cells, h: Math.max(r.h, ...cells.map(c => c.h), 8)};
    });
    rows.forEach((r, i) => r.cells.forEach(c => { c.openBelow = rows[i + 1]?.cells.some(n => n.cont && n.col === c.col) }));
    let cut = false;
    for (const r of rows) {
      if (f.y - r.h < S.bottom && !f.atTop()) f.newPage();
      if (f.y - r.h < S.bottom) cut = true;
      const top = f.y, page = f.page, ink = W.color({});
      for (const c of r.cells) {
        if (c.fill) page.drawRectangle({x: c.x, y: top - r.h, width: c.w, height: r.h, color: W.color({color: c.fill})});
        let y = top - 2;
        for (const [i, lay] of c.lays.entries()) { if (i) y -= lay.before; y = await drawParagraphLines(W, page, lay, lay.lines, c.x + pad, y); y -= lay.after }
        if (t.borders) {
          const line = (x1, y1, x2, y2) => page.drawLine({start: {x: x1, y: y1}, end: {x: x2, y: y2}, thickness: .5, color: ink});
          if (!c.cont) line(c.x, top, c.x + c.w, top);
          if (!c.openBelow) line(c.x, top - r.h, c.x + c.w, top - r.h);
          line(c.x, top, c.x, top - r.h); line(c.x + c.w, top, c.x + c.w, top - r.h);
        }
      }
      f.y = top - r.h;
    }
    if (cut) W.skip('table row taller than a page (cut off at the page end)');
    return f.y - 6;
  }

  /* ---------- Excel to PDF ---------- */

  const BUILTIN = {0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'dd-mm-yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'dd-mm-yyyy h:mm', 37: '#,##0;(#,##0)', 38: '#,##0;(#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;(#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 48: '##0.0E+0', 49: '@'};
  function general(n) {
    if (Number.isInteger(n) && Math.abs(n) < 1e11) return String(n);
    if (n !== 0 && (Math.abs(n) >= 1e11 || Math.abs(n) < 1e-9)) return n.toExponential(5).replace(/\.?0+e/, 'E').replace('E+', 'E+');
    return String(+n.toPrecision(10));
  }
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function formatDate(serial, code) {
    const d = new Date(Math.round((serial - 25569) * 864e5)), pad = n => String(n).padStart(2, '0');
    const ampm = /am\/pm|a\/p/i.test(code), hours = d.getUTCHours();
    const tokens = [...code.matchAll(/yyyy|yy|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|am\/pm|a\/p|"[^"]*"|\\.|\.0+|./gi)].map(m => m[0]);
    return tokens.map((t, i) => {
      const l = t.toLowerCase(), prev = tokens.slice(0, i).reverse().find(x => /^[hdmys]/i.test(x)), next = tokens.slice(i + 1).find(x => /^[hdmys]/i.test(x));
      const minutes = (l === 'm' || l === 'mm') && (/^h/i.test(prev || '') || /^s/i.test(next || ''));
      if (minutes) return l === 'mm' ? pad(d.getUTCMinutes()) : d.getUTCMinutes();
      switch (l) {
        case 'yyyy': return d.getUTCFullYear(); case 'yy': return pad(d.getUTCFullYear() % 100);
        case 'mmmmm': return MONTHS[d.getUTCMonth()][0]; case 'mmmm': return MONTHS[d.getUTCMonth()]; case 'mmm': return MONTHS[d.getUTCMonth()].slice(0, 3);
        case 'mm': return pad(d.getUTCMonth() + 1); case 'm': return d.getUTCMonth() + 1;
        case 'dddd': return DAYS[d.getUTCDay()]; case 'ddd': return DAYS[d.getUTCDay()].slice(0, 3); case 'dd': return pad(d.getUTCDate()); case 'd': return d.getUTCDate();
        case 'hh': return pad(ampm ? hours % 12 || 12 : hours); case 'h': return ampm ? hours % 12 || 12 : hours;
        case 'ss': return pad(d.getUTCSeconds()); case 's': return d.getUTCSeconds();
        case 'am/pm': return hours < 12 ? 'AM' : 'PM'; case 'a/p': return hours < 12 ? 'A' : 'P';
      }
      if (/^\.0+$/.test(t)) return (serial * 864e5 % 1000 / 1000).toFixed(t.length - 1).slice(1);
      return t.replace(/^"|"$/g, '').replace(/^\\/, '');
    }).join('');
  }
  // Basic Excel number formats: decimals, thousands, percent, currency text, dates and times.
  function formatNumber(n, code = 'General') {
    const sections = code.split(';');
    let sec = sections[0], sign = n < 0 ? '-' : '';
    if (n < 0 && sections[1] != null) { sec = sections[1]; sign = '' } else if (n === 0 && sections[2] != null) sec = sections[2];
    if (sec === '@') return general(n);
    const clean = sec.replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"').replace(/\[[^\]]*\]/g, '');
    if (/general/i.test(clean)) return sign + general(Math.abs(n));
    if (/[ymdhs]/i.test(clean.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/E[+-]/gi, ''))) return formatDate(n, clean);
    const lit = s => s.replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1').replace(/_./g, ' ').replace(/\*./g, '').replace(/[()]/g, c => sections[1] != null && n < 0 ? c : '');
    const m = clean.match(/[0#?][0#?,.]*(E[+-]0+)?%?/i);
    if (!m) return lit(clean) || general(n);
    let part = m[0], v = Math.abs(n), post = lit(clean.slice(m.index + part.length)), pre = lit(clean.slice(0, m.index));
    if (part.endsWith('%') || post.includes('%')) { v *= 100; part = part.replace('%', ''); if (!post.includes('%')) post = '%' + post }
    const [int, frac = ''] = part.replace(/E.*/i, '').split('.'), places = frac.replace(/[^0#?]/g, '').length, min = frac.replace(/[^0]/g, '').length;
    let s;
    if (/E/i.test(part)) s = v.toExponential(places).toUpperCase().replace(/E\+?(-?)(\d)$/, 'E+$10$2').replace('E+-', 'E-');
    else {
      s = v.toFixed(places);
      if (min < places) s = s.replace(new RegExp(`\\.?0{1,${places - min}}$`), m0 => m0.startsWith('.') && min ? m0.slice(0, 1 + min) : '');
      if (int.includes(',')) s = s.replace(/^\d+/, d => d.replace(/\B(?=(\d{3})+$)/g, ','));
    }
    return sign + pre + s + post;
  }
  async function readXlsx(file) {
    const {zip, main} = await openZip(file, 'Excel'), wb = await zip.xml(main), rels = await relList(zip, main);
    const sst = await zip.xml(relOf(rels, 'sharedStrings')), st = await zip.xml(relOf(rels, 'styles'));
    const textOf = el => all(el, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
    const strings = kids(sst?.documentElement, 'si').map(textOf);
    const formats = new Map(kids(one(st, 'numFmts'), 'numFmt').map(f => [+attr(f, 'numFmtId'), attr(f, 'formatCode')]));
    const argb = c => c && attr(c, 'rgb') ? hexRgb(attr(c, 'rgb').slice(-6)) : null;
    const fonts = kids(one(st, 'fonts'), 'font').map(f => ({bold: !!kid(f, 'b') && attr(kid(f, 'b'), 'val') !== '0', italic: !!kid(f, 'i') && attr(kid(f, 'i'), 'val') !== '0', underline: !!kid(f, 'u'), size: +attr(kid(f, 'sz'), 'val') || 11, color: argb(kid(f, 'color')), fam: FAMILY(attr(kid(f, 'name'), 'val'))}));
    const fills = kids(one(st, 'fills'), 'fill').map(f => { const p = kid(f, 'patternFill'); return p && attr(p, 'patternType') === 'solid' ? argb(kid(p, 'fgColor')) : null });
    const borders = kids(one(st, 'borders'), 'border').map(b => Object.fromEntries(['left', 'right', 'top', 'bottom'].map(s => [s, !!attr(kid(b, s), 'style') && attr(kid(b, s), 'style') !== 'none'])));
    const xfs = kids(one(st, 'cellXfs'), 'xf').map(x => ({fmt: formats.get(+attr(x, 'numFmtId')) ?? BUILTIN[+attr(x, 'numFmtId')] ?? 'General', font: fonts[+attr(x, 'fontId') || 0] || {size: 11, fam: 'sans'}, fill: fills[+attr(x, 'fillId') || 0], border: borders[+attr(x, 'borderId') || 0], align: attr(kid(x, 'alignment'), 'horizontal')}));
    const ref = r => { const m = /^([A-Z]+)(\d+)$/.exec(r || ''); return m ? [+m[2] - 1, [...m[1]].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1] : null };
    const sheets = [];
    let formulas = 0;
    for (const s of kids(one(wb, 'sheets'), 'sheet')) {
      if (/hidden/i.test(attr(s, 'state') || '')) continue;
      const path = rels.find(r => r.id === attr(s, 'r:id'))?.target, doc = await zip.xml(path);
      if (!doc) continue;
      const fmtPr = one(doc, 'sheetFormatPr'), defW = +attr(fmtPr, 'defaultColWidth') || (+attr(fmtPr, 'baseColWidth') || 8) + .71, defH = +attr(fmtPr, 'defaultRowHeight') || 15;
      const cols = [];
      for (const c of all(doc, 'col')) for (let i = +attr(c, 'min'); i <= Math.min(+attr(c, 'max'), 2000); i++) cols[i - 1] = attr(c, 'hidden') === '1' ? 0 : +attr(c, 'width') || defW;
      const cells = new Map(), heights = [];
      let maxR = -1, maxC = -1, minR = Infinity, minC = Infinity;
      for (const row of all(doc, 'row')) {
        const r = +attr(row, 'r') - 1;
        heights[r] = attr(row, 'hidden') === '1' ? 0 : +attr(row, 'ht') || null;
        for (const c of kids(row, 'c')) {
          const at = ref(attr(c, 'r'));
          if (!at) continue;
          const t = attr(c, 't'), v = kid(c, 'v')?.textContent, xf = xfs[+attr(c, 's') || 0] || xfs[0] || {fmt: 'General', font: {size: 11, fam: 'sans'}};
          let text = '', num = false;
          if (t === 's') text = strings[+v] ?? '';
          else if (t === 'inlineStr') text = textOf(kid(c, 'is'));
          else if (t === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
          else if (t === 'e' || t === 'str') text = v ?? '';
          else if (v != null && v !== '') { text = formatNumber(+v, xf.fmt); num = true }
          else if (kid(c, 'f')) formulas++;
          if (!text && !xf.fill && !(xf.border && Object.values(xf.border).some(Boolean))) continue;
          cells.set(at[0] + ',' + at[1], {text, num, xf, bool: t === 'b'});
          if (text || xf.fill) { maxR = Math.max(maxR, at[0]); maxC = Math.max(maxC, at[1]); minR = Math.min(minR, at[0]); minC = Math.min(minC, at[1]) }
        }
      }
      const merges = all(doc, 'mergeCell').map(m => (attr(m, 'ref') || '').split(':').map(ref)).filter(([a, b]) => a && b).map(([a, b]) => ({r0: a[0], c0: a[1], r1: b[0], c1: b[1]}));
      for (const m of merges) if (cells.get(m.r0 + ',' + m.c0)?.text) { maxR = Math.max(maxR, m.r1); maxC = Math.max(maxC, m.c1) }
      const setup = one(doc, 'pageSetup');
      sheets.push({name: attr(s, 'name'), cells, merges, minR, minC, maxR, maxC, width: c => (cols[c] ?? defW) && (cols[c] ?? defW) * 5.25 + 3.75, height: r => heights[r] ?? defH, letter: attr(setup, 'paperSize') === '1'});
    }
    return {sheets, formulas};
  }
  async function excelToPdf(file) {
    const {sheets, formulas} = await readXlsx(file), W = await writer(), notes = [];
    let pages = 0;
    for (const sh of sheets) {
      if (sh.maxR < 0) continue;
      const colsW = [], rowsH = [];
      for (let c = sh.minC; c <= sh.maxC; c++) colsW.push(sh.width(c));
      for (let r = sh.minR; r <= sh.maxR; r++) rowsH.push(sh.height(r));
      const total = colsW.reduce((s, w) => s + w, 0), margin = 36, [PW, PH] = sh.letter ? [612, 792] : [595.28, 841.89];
      const landscape = total > PW - 2 * margin, [w, h] = landscape ? [PH, PW] : [PW, PH], scale = Math.min(1, (w - 2 * margin) / total);
      if (scale < .6) notes.push(`"${sh.name}" shrunk to ${Math.round(scale * 100)}%`);
      const xs = [margin];
      colsW.forEach(cw => xs.push(xs.at(-1) + cw * scale));
      const covered = new Set(), mergeAt = new Map();
      for (const m of sh.merges) { mergeAt.set(m.r0 + ',' + m.c0, m); for (let r = m.r0; r <= m.r1; r++) for (let c = m.c0; c <= m.c1; c++) if (r !== m.r0 || c !== m.c0) covered.add(r + ',' + c) }
      const anyBorder = [...sh.cells.values()].some(c => c.xf.border && Object.values(c.xf.border).some(Boolean));
      let page = null, y = 0;
      const newPage = () => { page = W.pdf.addPage([w, h]); y = h - margin; pages++ };
      newPage();
      const grey = W.color({color: [200, 204, 214]}), black = W.color({});
      for (let r = sh.minR; r <= sh.maxR; r++) {
        const rh = rowsH[r - sh.minR] * scale;
        if (!rh) continue;
        if (y - rh < margin && y < h - margin - .5) newPage();
        for (let c = sh.minC; c <= sh.maxC; c++) {
          const key = r + ',' + c;
          if (covered.has(key)) continue;
          const m = mergeAt.get(key), cell = sh.cells.get(key), x = xs[c - sh.minC];
          const cw = (m ? xs[Math.min(m.c1, sh.maxC) - sh.minC + 1] : xs[c - sh.minC + 1]) - x;
          let ch = rh;
          if (m) for (let rr = r + 1; rr <= Math.min(m.r1, sh.maxR); rr++) ch += rowsH[rr - sh.minR] * scale;
          if (!cw) continue;
          if (cell?.xf.fill) page.drawRectangle({x, y: y - ch, width: cw, height: ch, color: W.color({color: cell.xf.fill})});
          if (!anyBorder) page.drawRectangle({x, y: y - ch, width: cw, height: ch, borderColor: grey, borderWidth: .4});
          else if (cell?.xf.border) {
            const b = cell.xf.border, line = (x1, y1, x2, y2) => page.drawLine({start: {x: x1, y: y1}, end: {x: x2, y: y2}, thickness: .6, color: black});
            if (b.top) line(x, y, x + cw, y); if (b.bottom) line(x, y - ch, x + cw, y - ch); if (b.left) line(x, y, x, y - ch); if (b.right) line(x + cw, y, x + cw, y - ch);
          }
          if (!cell?.text) continue;
          const f = cell.xf.font, stl = {fam: f.fam, size: f.size * scale, bold: f.bold, italic: f.italic, underline: f.underline, color: f.color};
          const align = cell.xf.align === 'center' || cell.xf.align === 'centerContinuous' ? 'center' : cell.xf.align === 'right' ? 'right' : cell.xf.align === 'left' ? 'left' : cell.num ? 'right' : cell.bool ? 'center' : 'left';
          // Left-aligned text runs on into empty cells to its right, as in Excel.
          let room = cw;
          if (align === 'left' && !m) for (let n = c + 1; n <= sh.maxC && !sh.cells.get(r + ',' + n)?.text && !covered.has(r + ',' + n) && !mergeAt.has(r + ',' + n); n++) room = xs[n - sh.minC + 1] - x;
          const pad = 2.5 * scale;
          // Helvetica is wider than Calibri: a number that does not fit is shrunk, never cut.
          if (cell.num) { const need = W.measure(cell.text, stl); if (need > room - 2 * pad) stl.size *= Math.max(.5, (room - 2 * pad) / need) }
          const atoms = textAtoms(W, cell.text, stl), line = {atoms: [], w: 0, brk: 'end'};
          for (const a of atoms) { const aw = a.w ?? 0; if (line.w + aw > room - 2 * pad && !cell.num && line.atoms.length) break; line.atoms.push(a); line.w += aw }
          if (!line.atoms.length) continue;
          measureLines([line], stl.size);
          line.base = Math.min(ch, (ch + stl.size * .7) / 2);
          await drawLine(W, page, line, x + pad, y, room - 2 * pad, align);
        }
        y -= rh;
      }
    }
    if (!pages) throw Error('This workbook has no visible cells with values to print.');
    const bytes = await W.pdf.save();
    let done = `Done. ${plural(sheets.length, 'sheet')} on ${plural(pages, 'page')}.`;
    if (notes.length) done += ` Wide sheets: ${notes.join(', ')}.`;
    if (formulas) done += ` ${plural(formulas, 'formula')} had no saved result, so ${formulas === 1 ? 'it shows' : 'they show'} empty; open and save the file in Excel first.`;
    return {bytes, pages, done: done + pictureNote(W)};
  }

  /* ---------- PowerPoint to PDF ---------- */

  const PRESET = {black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], gray: [128, 128, 128], grey: [128, 128, 128]};
  function shade(rgb, el) {
    const mod = n => +attr(kid(el, n), 'val') / 1e5;
    let [r, g, b] = rgb.map(v => v / 255);
    const lm = kid(el, 'lumMod') ? mod('lumMod') : 1, lo = kid(el, 'lumOff') ? mod('lumOff') : 0;
    if (lm !== 1 || lo) {
      const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min, s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
      let h = !d ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      const L = Math.min(1, Math.max(0, l * lm + lo)), C = (1 - Math.abs(2 * L - 1)) * s, X = C * (1 - Math.abs((h < 0 ? h + 6 : h) % 2 - 1)), m = L - C / 2;
      h = (h + 6) % 6;
      [r, g, b] = h < 1 ? [C, X, 0] : h < 2 ? [X, C, 0] : h < 3 ? [0, C, X] : h < 4 ? [0, X, C] : h < 5 ? [X, 0, C] : [C, 0, X];
      [r, g, b] = [r + m, g + m, b + m];
    }
    if (kid(el, 'tint')) { const t = mod('tint'); [r, g, b] = [r, g, b].map(v => 1 - (1 - v) * t) }
    if (kid(el, 'shade')) { const t = mod('shade'); [r, g, b] = [r, g, b].map(v => v * t) }
    return [r, g, b].map(v => Math.round(Math.min(1, Math.max(0, v)) * 255));
  }
  async function readPptx(file) {
    const {zip, main} = await openZip(file, 'PowerPoint'), pres = await zip.xml(main), rels = await relList(zip, main);
    const size = one(pres, 'sldSz'), SW = +attr(size, 'cx') / 12700 || 720, SH = +attr(size, 'cy') / 12700 || 540;
    const parts = new Map();
    const part = async path => {
      if (!parts.has(path)) { const doc = await zip.xml(path), r = doc ? await relList(zip, path) : []; parts.set(path, {path, doc, rels: r, rel: id => r.find(x => x.id === id)?.target}) }
      return parts.get(path);
    };
    const slides = [];
    for (const s of kids(one(pres, 'sldIdLst'), 'sldId')) {
      const path = rels.find(r => r.id === attr(s, 'r:id'))?.target;
      if (!path) continue;
      const slide = await part(path);
      if (!slide.doc || attr(slide.doc.documentElement, 'show') === '0') continue;
      const layout = await part(relOf(slide.rels, 'slideLayout')), master = await part(relOf(layout.rels, 'slideMaster')), theme = await zip.xml(relOf(master.rels, 'theme'));
      slides.push({slide, layout, master, theme});
    }
    return {zip, SW, SH, slides};
  }
  async function powerPointToPdf(file) {
    const P = await readPptx(file), W = await writer();
    let skipped = 0;
    for (const [n, {slide, layout, master, theme}] of P.slides.entries()) {
      say(`Drawing slide ${n + 1} of ${P.slides.length}…`);
      const page = W.pdf.addPage([P.SW, P.SH]), scheme = new Map();
      for (const c of kids(one(theme, 'clrScheme'))) { const v = kid(c, 'srgbClr') ? attr(kid(c, 'srgbClr'), 'val') : attr(kid(c, 'sysClr'), 'lastClr'); scheme.set(c.localName, hexRgb(v)) }
      const themeFont = k => attr(one(one(theme, k), 'latin'), 'typeface') || 'Arial';
      const MAP = {bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2'};
      const colorOf = (fill, ph) => {
        const c = kid(fill, 'srgbClr') || kid(fill, 'schemeClr') || kid(fill, 'sysClr') || kid(fill, 'prstClr') || kid(fill, 'scrgbClr');
        if (!c) return null;
        let rgb = c.localName === 'srgbClr' ? hexRgb(attr(c, 'val')) : c.localName === 'sysClr' ? hexRgb(attr(c, 'lastClr')) : c.localName === 'prstClr' ? PRESET[attr(c, 'val')] : c.localName === 'scrgbClr' ? ['r', 'g', 'b'].map(k => Math.round(+attr(c, k) / 1e5 * 255)) : attr(c, 'val') === 'phClr' ? ph : scheme.get(MAP[attr(c, 'val')] || attr(c, 'val'));
        return rgb ? shade(rgb, c) : null;
      };
      const fillOf = (pr, ph) => { const s = kid(pr, 'solidFill'); if (s) return colorOf(s, ph); const g = kid(pr, 'gradFill'); if (g) return colorOf(one(g, 'gs'), ph); return null };
      // Background: the slide's own, else its layout's, else the master's.
      for (const p of [slide, layout, master]) {
        const bg = one(one(p.doc, 'cSld'), 'bg');
        if (!bg) continue;
        const pr = kid(bg, 'bgPr'), ref = kid(bg, 'bgRef'), blip = one(pr, 'blip');
        if (blip) { const bytes = await P.zip.bytes(p.rel(attr(blip, 'r:embed'))), img = bytes && await W.image(bytes, p.path + attr(blip, 'r:embed')); if (img) page.drawImage(img, {x: 0, y: 0, width: P.SW, height: P.SH}); break }
        const c = pr ? fillOf(pr) : ref ? colorOf(ref) : null;
        if (c) page.drawRectangle({x: 0, y: 0, width: P.SW, height: P.SH, color: W.color({color: c})});
        break;
      }
      const phOf = sp => one(kid(sp, 'nvSpPr') || kid(sp, 'nvPicPr') || kid(sp, 'nvGraphicFramePr'), 'ph');
      const phKind = ph => { const t = attr(ph, 'type') || 'body'; return /title/i.test(t) ? 'title' : t === 'subTitle' || t === 'obj' ? 'body' : t };
      const findPh = (p, ph) => {
        const list = all(one(p.doc, 'spTree'), 'sp'), idx = attr(ph, 'idx'), kind = phKind(ph);
        return (idx != null && list.find(s => attr(phOf(s), 'idx') === idx)) || list.find(s => phOf(s) && phKind(phOf(s)) === kind) || null;
      };
      const txStyles = one(master.doc, 'txStyles');
      const numbers = new Map();
      async function shape(sp, T) {
        const name = sp.localName;
        if (name === 'grpSp') {
          const x = one(kid(sp, 'grpSpPr'), 'xfrm'), off = kid(x, 'off'), ext = kid(x, 'ext'), cOff = kid(x, 'chOff'), cExt = kid(x, 'chExt');
          let t = T;
          if (off && ext && cOff && cExt) {
            const sx = (+attr(ext, 'cx') / (+attr(cExt, 'cx') || 1)) || 1, sy = (+attr(ext, 'cy') / (+attr(cExt, 'cy') || 1)) || 1;
            t = {ax: T.ax * sx, bx: T.ax * (+attr(off, 'x') - +attr(cOff, 'x') * sx) + T.bx, ay: T.ay * sy, by: T.ay * (+attr(off, 'y') - +attr(cOff, 'y') * sy) + T.by};
          }
          for (const c of kids(sp)) await shape(c, t);
          return;
        }
        if (!['sp', 'pic', 'graphicFrame', 'cxnSp'].includes(name)) return;
        const ph = phOf(sp), lay = ph && findPh(layout, ph), mas = ph && findPh(master, phOf(lay) || ph);
        const xfrmOf = s => s && (one(kid(s, 'spPr'), 'xfrm') || kid(s, 'xfrm'));
        const x = xfrmOf(sp) || xfrmOf(lay) || xfrmOf(mas), off = kid(x, 'off'), ext = kid(x, 'ext');
        if (!off || !ext) return;
        const box = {x: T.ax * +attr(off, 'x') + T.bx, y: T.ay * +attr(off, 'y') + T.by, w: T.ax * +attr(ext, 'cx'), h: T.ay * +attr(ext, 'cy')};
        const top = P.SH - box.y;
        if (name === 'pic') {
          const blip = one(sp, 'blip'), path = blip && slide.rel(attr(blip, 'r:embed')), bytes = path && await P.zip.bytes(path), img = bytes && await W.image(bytes, path);
          if (img) page.drawImage(img, {x: box.x, y: top - box.h, width: box.w, height: box.h}); else skipped++;
          return;
        }
        if (name === 'graphicFrame') {
          const tbl = one(sp, 'tbl');
          if (!tbl) { skipped++; return }
          const widths = kids(kid(tbl, 'tblGrid'), 'gridCol').map(g => T.ax * +attr(g, 'w'));
          let y = top;
          for (const tr of kids(tbl, 'tr')) {
            const rh = T.ay * +attr(tr, 'h'), cells = kids(tr, 'tc');
            let xx = box.x, col = 0, rowH = rh;
            const lays = [];
            for (const tc of cells) {
              const span = +attr(tc, 'gridSpan') || 1, w = widths.slice(col, col + span).reduce((s, v) => s + v, 0);
              if (!attr(tc, 'hMerge') && !attr(tc, 'vMerge')) {
                const L = await textBody(kid(tc, 'txBody'), {other: true, width: w - 14.4});
                rowH = Math.max(rowH, L.h + 7.2);
                lays.push({tc, x: xx, w, L});
              }
              xx += w; col += span;
            }
            for (const {tc, x: cx, w, L} of lays) {
              const fill = fillOf(kid(tc, 'tcPr'));
              if (fill) page.drawRectangle({x: cx, y: y - rowH, width: w, height: rowH, color: W.color({color: fill})});
              page.drawRectangle({x: cx, y: y - rowH, width: w, height: rowH, borderColor: W.color({color: [160, 166, 180]}), borderWidth: .5});
              await drawBody(L, cx + 7.2, y - 3.6, w - 14.4);
            }
            y -= rowH;
          }
          return;
        }
        const pr = kid(sp, 'spPr'), style = kid(sp, 'style');
        const geom = attr(kid(pr, 'prstGeom'), 'prst') || 'rect';
        const fill = kid(pr, 'noFill') ? null : fillOf(pr) || (kid(style, 'fillRef') && +attr(kid(style, 'fillRef'), 'idx') ? colorOf(kid(style, 'fillRef')) : null);
        const ln = kid(pr, 'ln'), lineColor = ln && kid(ln, 'noFill') ? null : fillOf(ln) || (!ln?.children.length && kid(style, 'lnRef') && +attr(kid(style, 'lnRef'), 'idx') ? colorOf(kid(style, 'lnRef')) : null);
        const lw = ln && attr(ln, 'w') ? +attr(ln, 'w') / 12700 : .75;
        if (fill || lineColor) {
          const o = {color: fill ? W.color({color: fill}) : undefined, borderColor: lineColor ? W.color({color: lineColor}) : undefined, borderWidth: lineColor ? lw : 0};
          if (name === 'cxnSp' || geom === 'line') { if (lineColor) page.drawLine({start: {x: box.x, y: top}, end: {x: box.x + box.w, y: top - box.h}, thickness: lw, color: o.borderColor}) }
          else if (geom === 'ellipse') page.drawEllipse({x: box.x + box.w / 2, y: top - box.h / 2, xScale: box.w / 2, yScale: box.h / 2, ...o});
          else page.drawRectangle({x: box.x, y: top - box.h, width: box.w, height: box.h, ...o});
        }
        const body = kid(sp, 'txBody');
        if (!body) return;
        const bodyPrs = [kid(body, 'bodyPr'), kid(kid(lay, 'txBody'), 'bodyPr'), kid(kid(mas, 'txBody'), 'bodyPr')];
        const bp = n => bodyPrs.map(b => attr(b, n)).find(v => v != null);
        const ins = (n, d) => (+(bp(n) ?? d)) / 12700;
        const inner = {x: box.x + ins('lIns', 91440), w: box.w - ins('lIns', 91440) - ins('rIns', 91440), top: top - ins('tIns', 45720), h: box.h - ins('tIns', 45720) - ins('bIns', 45720)};
        const kind = ph ? phKind(ph) : null;
        const levels = [kid(body, 'lstStyle'), kid(kid(lay, 'txBody'), 'lstStyle'), kid(kid(mas, 'txBody'), 'lstStyle'), kid(txStyles, kind === 'title' ? 'titleStyle' : kind ? 'bodyStyle' : 'otherStyle')];
        const fontRef = kid(style, 'fontRef');
        const L = await textBody(body, {levels, wrap: bp('wrap') !== 'none', width: inner.w, scale: +attr(kid(bodyPrs[0], 'normAutofit'), 'fontScale') / 1e5 || 1, color: fontRef && colorOf(fontRef), key: sp});
        const anchor = bp('anchor') || 't', dy = anchor === 'ctr' ? (inner.h - L.h) / 2 : anchor === 'b' ? inner.h - L.h : 0;
        await drawBody(L, inner.x, inner.top - Math.max(0, dy), inner.w);
      }
      // Text: each paragraph level looks up size, bold, colour, alignment and bullets in the shape, layout, master and master text styles.
      async function textBody(body, {levels = [], other = false, wrap = true, width, scale = 1, color = null, key = null}) {
        if (other) levels = [kid(txStyles, 'otherStyle')];
        const out = [];
        let h = 0;
        for (const p of kids(body, 'p')) {
          const pPr = kid(p, 'pPr'), lvl = +(attr(pPr, 'lvl') || 0), chainEls = [pPr, ...levels.map(l => kid(l, `lvl${lvl + 1}pPr`))].filter(Boolean);
          const get = fn => { for (const e of chainEls) { const v = fn(e); if (v != null) return v } return null };
          const defR = e => kid(e, 'defRPr');
          const runs = [];
          const style = rPr => {
            const from = fn => { const v = rPr && fn(rPr); return v != null ? v : get(e => defR(e) && fn(defR(e))) };
            const font = from(e => attr(kid(e, 'latin'), 'typeface'));
            return {fam: FAMILY(/^\+mj/.test(font || '') ? themeFont('majorFont') : /^\+mn/.test(font || '') || !font ? themeFont('minorFont') : font), size: (+(from(e => attr(e, 'sz')) ?? 1800) / 100) * scale,
              bold: from(e => attr(e, 'b')) === '1', italic: from(e => attr(e, 'i')) === '1', underline: (from(e => attr(e, 'u')) || 'none') !== 'none', strike: (from(e => attr(e, 'strike')) || 'noStrike') !== 'noStrike',
              color: from(e => kid(e, 'solidFill') ? colorOf(kid(e, 'solidFill')) : null) || color || scheme.get('dk1') || [0, 0, 0]};
          };
          for (const r of kids(p)) {
            if (r.localName === 'r' || r.localName === 'fld') runs.push({text: kid(r, 't')?.textContent || '', st: style(kid(r, 'rPr'))});
            else if (r.localName === 'br') runs.push({br: true});
          }
          const mark = style(kid(p, 'endParaRPr'));
          const hasText = runs.some(r => r.text?.trim());
          let label = null;
          if (hasText && !get(e => kid(e, 'buNone') ? true : kid(e, 'buChar') || kid(e, 'buAutoNum') ? false : null)) {
            const ch = get(e => attr(kid(e, 'buChar'), 'char')), auto = get(e => kid(e, 'buAutoNum'));
            const st = runs.find(r => r.st)?.st || mark;
            if (ch) label = {text: /[\uf000-\uf0ff]/.test(ch) || !W.canEncode(ch) && /[\u2000-\u2bff]/.test(ch) ? '•' : ch, st};
            else if (auto) {
              const type = attr(auto, 'type') || 'arabicPeriod', id = key, c = numbers.get(id) || [];
              c[lvl] = (c[lvl] ?? (+attr(auto, 'startAt') || 1) - 1) + 1; c.length = lvl + 1; numbers.set(id, c);
              const n = c[lvl], core = /^alpha/.test(type) ? String.fromCharCode(96 + ((n - 1) % 26) + 1) : /^roman/.test(type) ? ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'][n - 1] || n : n;
              const txt = String(/Uc/.test(type) ? String(core).toUpperCase() : core);
              label = {text: /ParenBoth/.test(type) ? `(${txt})` : /ParenR/.test(type) ? txt + ')' : /Plain/.test(type) ? txt : txt + '.', st};
            }
          }
          const pct = get(e => attr(one(kid(e, 'lnSpc'), 'spcPct'), 'val')), ptsLine = get(e => attr(one(kid(e, 'lnSpc'), 'spcPts'), 'val'));
          const space = tag => { const e = get(x => kid(x, tag)); return e ? (attr(kid(e, 'spcPts'), 'val') ? +attr(kid(e, 'spcPts'), 'val') / 100 : +(attr(kid(e, 'spcPct'), 'val') || 0) / 1e5 * mark.size) : 0 };
          const algn = get(e => attr(e, 'algn'));
          const para = {p: {align: {ctr: 'center', r: 'right', just: 'both', dist: 'both'}[algn] || 'left', indL: +(get(e => attr(e, 'marL')) || 0) / 12700, first: +(get(e => attr(e, 'indent')) || 0) / 12700, before: space('spcBef'), after: space('spcAft'),
            spacing: ptsLine ? {exact: +ptsLine / 100} : {mult: (pct ? +pct / 1e5 : 1) * 1.03}}, runs, mark, label};
          const lay = layoutParagraph(W, para, wrap ? width : 1e6);
          if (!wrap) lay.lines.forEach(l => { l.avail = width - l.x }); // no wrapping, but alignment still follows the box
          if (out.length) h += lay.before;
          h += lay.lines.reduce((s, l) => s + l.h, 0) + lay.after;
          out.push(lay);
        }
        return {lays: out, h};
      }
      async function drawBody(L, x, top, width) {
        let y = top;
        for (const [i, lay] of L.lays.entries()) {
          if (i) y -= lay.before;
          y = await drawParagraphLines(W, page, lay, lay.lines, x, y);
          y -= lay.after;
        }
      }
      for (const sp of kids(one(one(slide.doc, 'cSld'), 'spTree'))) await shape(sp, {ax: 1 / 12700, bx: 0, ay: 1 / 12700, by: 0});
    }
    if (!P.slides.length) throw Error('This presentation has no slides to convert.');
    const bytes = await W.pdf.save();
    let done = `Done. ${plural(P.slides.length, 'slide')}, one page each at the slide size.`;
    if (skipped) done += ` ${plural(skipped, 'chart, SmartArt graphic or unreadable picture')} skipped.`;
    return {bytes, pages: P.slides.length, done: done + ' Theme effects are approximated.' + pictureNote(W)};
  }

  /* ---------- panel, preview and running ---------- */

  const RUN = {'PDF to Word': pdfToWord, 'PDF to Excel': pdfToExcel, 'PDF to PowerPoint': pdfToPowerPoint, 'Word to PDF': wordToPdf, 'Excel to PDF': excelToPdf, 'PowerPoint to PDF': powerPointToPdf};
  function controls(name, panel) {
    previewTurn++;
    if (!tools.includes(name)) return;
    const [good, bad] = NOTES[name], check = (id, text, on) => `<label class="pt-check-label"><input id="${id}" type="checkbox"${on ? ' checked' : ''}> ${text}</label>`;
    let html = '';
    if (name === 'PDF to Word') html = check('cvImages', 'Keep pictures from the PDF', true) + check('cvOcr', 'Read scanned pages with OCR') + '<label id="cvOcrLangLabel" hidden>OCR language <select id="cvOcrLang"><option value="eng">English</option><option value="hin">Hindi</option><option value="eng+hin">English + Hindi</option></select></label>';
    if (name === 'PDF to PowerPoint') html = check('cvText', 'Add editable text boxes over each page');
    if (TO_PDF[name]) html = check('cvPictures', 'Draw other scripts as pictures', true) + '<small>The built-in PDF fonts only have Latin letters. Text in other scripts, such as Hindi, is drawn as a picture so it looks right; untick this to stop with a message instead.</small>';
    html += `<div class="cv-note"><p><strong>Converts well</strong> ${good}</p><p><strong>Does not convert</strong> ${bad}</p></div>`;
    panel.querySelector('.process').insertAdjacentHTML('beforebegin', html);
    const ocr = byId('cvOcr');
    if (ocr) ocr.onchange = () => { byId('cvOcrLangLabel').hidden = !ocr.checked };
    if (TO_PDF[name]) {
      byId('signatureWorkspace').classList.add('is-editing');
      help('Choose a file to see the PDF it becomes.');
      byId('cvPictures').onchange = () => { if (host.files().length) prepare(name) };
    }
  }
  async function prepare(name) {
    const turn = ++previewTurn, file = host.files()[0];
    if (!file) return;
    help('Converting for the preview…');
    try {
      const r = await RUN[name](file);
      if (turn !== previewTurn || host.files()[0] !== file) return;
      const doc = await Processing.pdf({data: r.bytes, isEvalSupported: false}).promise;
      if (turn !== previewTurn || host.files()[0] !== file) return doc.destroy();
      await host.open(doc, {own: true, label: 'Converted PDF page'});
      help(`Preview of the PDF: ${plural(doc.numPages, 'page')}.` + r.done.replace(/^Done\. [^.]*\./, ''));
    } catch (e) {
      if (turn !== previewTurn) return;
      help('No preview. ' + e.message);
    }
  }
  async function run(name) {
    const file = host.files()[0];
    if (!file) throw Error('Choose a file first.');
    const r = await RUN[name](file);
    return TO_PDF[name] ? {blob: new Blob([r.bytes], {type: 'application/pdf'}), name: 'shoshin.pdf', done: r.done} : r;
  }
  // A Word, Excel or PowerPoint file dropped before choosing a tool opens the matching "to PDF" tool.
  const toolFor = list => list.length === 1 ? Object.keys(TO_PDF).find(n => types[TO_PDF[n]].fits(list[0])) || null : null;

  return {
    tools, types, actions, describe, toolFor,
    init(h) { host = h },
    controls,
    prepares: name => !!TO_PDF[name],
    prepare,
    handles: name => tools.includes(name),
    run,
    _test: {parseNumber, formatNumber, formatDate, toLines, cellsOf, unzip}
  };
})();
