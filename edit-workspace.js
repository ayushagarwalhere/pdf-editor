/* On-page PDF text editor: every page in one scroll, in-place editing, new text boxes, white-out and find & replace.
   The pages always show the real export from ShoshinText.replace; the overlays only place the editing controls. */
window.ShoshinEditor = (() => {
  const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const I = {
    edit: icon('<path d="M5 4h14M12 4v16M9 20h6"/>'),
    add: icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 9h8M12 9v7"/>'),
    white: icon('<rect x="3" y="6" width="18" height="12" rx="2"/><path d="m7 18 10-12"/>'),
    find: icon('<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>'),
    prev: icon('<path d="m15 6-6 6 6 6"/>'), next: icon('<path d="m9 6 6 6-6 6"/>'),
    up: icon('<path d="m6 15 6-6 6 6"/>'), down: icon('<path d="m6 9 6 6 6-6"/>'),
    minus: icon('<path d="M6 12h12"/>'), plus: icon('<path d="M6 12h12M12 6v12"/>'),
    close: icon('<path d="m6 6 12 12M18 6 6 18"/>'), trash: icon('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>'),
    left: icon('<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>'), center: icon('<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>'), right: icon('<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>'),
    grip: icon('<path d="M12 3v18M3 12h18M12 3 9 6M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>')
  };
  const CSS_FONT = {Helvetica: 'Helvetica, Arial, sans-serif', Times: '"Times New Roman", Times, serif', Courier: '"Courier New", Courier, monospace'};
  const ZOOMS = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500], PX_PER_PT = 96 / 72;
  const el = (tag, props = {}, html) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (k.startsWith('aria') || k === 'role') e.setAttribute(k === 'role' ? k : 'aria-' + k.slice(4).toLowerCase(), v); else e[k] = v; if (html != null) e.innerHTML = html; return e };
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const ARROWS = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1]};
  let uid = 0;
  const newKey = prefix => prefix + Date.now().toString(36) + (uid++);

  function create(host) {
    const mount = host.mount;
    const toolbar = el('div', {className: 'ew-toolbar', role: 'toolbar', ariaLabel: 'PDF editor tools'}, `
      <div class="ew-group ew-modes" role="group" aria-label="Editing mode">
        <button type="button" data-mode="edit" aria-pressed="true" aria-label="Edit text" title="Edit existing text">${I.edit}<span>Edit text</span></button>
        <button type="button" data-mode="text" aria-pressed="false" aria-label="Add text box" title="Add a text box">${I.add}<span>Add text</span></button>
        <button type="button" data-mode="whiteout" aria-pressed="false" aria-label="White-out" title="Cover an area with white">${I.white}<span>White-out</span></button>
      </div>
      <button type="button" data-act="find" class="ew-findbtn" aria-expanded="false" aria-label="Find and replace" title="Find and replace (Ctrl+F)">${I.find}<span>Find</span></button>
      <div class="ew-group ew-nav" role="group" aria-label="Pages">
        <button type="button" data-act="prev" aria-label="Previous page">${I.prev}</button>
        <label class="ew-pagebox"><input type="number" min="1" value="1" inputmode="numeric" aria-label="Page number"><span class="ew-count">/ 1</span></label>
        <button type="button" data-act="next" aria-label="Next page">${I.next}</button>
      </div>
      <div class="ew-group ew-zoom" role="group" aria-label="Zoom">
        <button type="button" data-act="zoomout" aria-label="Zoom out">${I.minus}</button>
        <label class="ew-zoombox"><input type="number" class="ew-zoomval" min="25" max="500" step="5" inputmode="numeric" aria-label="Zoom percent"><span>%</span></label>
        <button type="button" data-act="zoomin" aria-label="Zoom in">${I.plus}</button>
        <button type="button" data-act="fit" class="ew-fit" title="Fit page width">Fit</button>
      </div>`);
    const props = el('div', {className: 'ew-props', role: 'group', ariaLabel: 'Selection properties'});
    const findBar = el('div', {className: 'ew-find', role: 'search', hidden: true}, `
      <input type="search" class="ew-q" placeholder="Find" aria-label="Find text">
      <span class="ew-hits" aria-live="polite"></span>
      <button type="button" data-find="prev" aria-label="Previous match">${I.up}</button>
      <button type="button" data-find="next" aria-label="Next match">${I.down}</button>
      <input type="text" class="ew-r" placeholder="Replace with" aria-label="Replace with">
      <button type="button" data-find="one">Replace</button>
      <button type="button" data-find="all">Replace all</button>
      <button type="button" data-find="boxes" hidden title="Types the remaining matches in a standard font, in text boxes at the same place">Replace the rest as text boxes</button>
      <label class="ew-case"><input type="checkbox"> Match case</label>
      <button type="button" data-find="close" aria-label="Close find">${I.close}</button>`);
    const fix = el('span', {className: 'ew-fix', hidden: true}), statusLine = el('div', {className: 'ew-status'});
    const scroller = el('div', {id: 'editSurface', className: 'ew-scroll', tabIndex: -1, ariaLabel: 'PDF pages'});
    const column = el('div', {className: 'ew-pages'});
    scroller.append(column);
    const wrap = el('div', {className: 'ew-root', hidden: true});
    statusLine.append(fix); wrap.append(toolbar, statusLine, props, findBar, scroller);
    mount.append(wrap);
    const helpHome = host.help.parentNode;

    let file = null, orig = null, pages = [], slots = [], display = null, zoom = 'fit', mode = 'edit', current = null, inline = null;
    let previewTimer, previewToken = 0, openToken = 0, renderQueue = [], rendering = false;
    const lastStyle = {font: 'Helvetica', size: 12, color: '#000000', bold: false, italic: false, align: 'left'};
    const edits = host.edits, help = text => { host.help.textContent = text };
    const io = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const slot = slots.find(s => s.el === entry.target); if (!slot) continue;
        slot.visible = entry.isIntersecting;
        if (slot.visible) queue(slot);
        else if (slots.length > 8 && slot.canvas.width) { slot.canvas.width = slot.canvas.height = 0; slot.dirty = true } // free far-away pages
      }
      trackPage();
    }, {root: scroller, rootMargin: '700px 0px'});
    new ResizeObserver(() => { if (zoom === 'fit' && display) layout() }).observe(scroller);

    /* ---------- document loading and page display ---------- */
    async function open(f) {
      close(); file = f; const token = ++openToken; wrap.hidden = false;
      statusLine.prepend(host.help);
      help('Opening PDF…');
      const doc = await pdfjsLib.getDocument({data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false}).promise;
      if (token !== openToken) { doc.destroy(); return }
      orig = doc; pages = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n), vp = page.getViewport({scale: 1}), content = await page.getTextContent();
        if (token !== openToken) return;
        const items = [], seen = new Map();
        for (const item of content.items) {
          if (!item.str || !item.str.trim()) continue;
          const tx = pdfjsLib.Util.transform(vp.transform, item.transform), height = Math.max(4, Math.hypot(tx[2], tx[3])), x = Math.max(0, tx[4]), y = Math.max(0, tx[5] - height * .92), w = Math.max(height * .4, item.width);
          const occurrence = seen.get(item.str) || 0; seen.set(item.str, occurrence + 1);
          items.push({item, index: items.length, occurrence, size: Math.hypot(item.transform[2], item.transform[3]), family: content.styles[item.fontName]?.fontFamily || 'sans-serif',
            box: {x: x / vp.width, y: y / vp.height, w: Math.min(w, vp.width - x) / vp.width, h: Math.min(height * 1.18, vp.height - y) / vp.height}});
        }
        const layer = el('div', {className: 'ew-layer'}); layer.dataset.page = n;
        pages.push({n, page, vp, items, layer, rotation: vp.rotation % 360, fonts: null});
      }
      await setDisplay(orig, pages.map(p => p.n));
      help(pages.some(p => p.items.length) ? `Ready · ${pages.length} page${pages.length === 1 ? '' : 's'} · original fonts are kept when you edit.` : 'No selectable text was found on these pages. Scanned pages need OCR first; you can still add text boxes and white-out.');
      scroller.scrollTop = 0; updateProps();
    }
    function close() {
      openToken++; previewToken++; clearTimeout(previewTimer); if (inline) closeInline(false); current = null;
      for (const s of slots) io.unobserve(s.el);
      slots = []; column.replaceChildren(); renderQueue = [];
      if (display && display.doc !== orig) display.doc.destroy();
      orig?.destroy(); orig = null; display = null; pages = []; file = null; wrap.hidden = true; fix.hidden = true;
      scroller.classList.remove('native-text-preview', 'is-pending'); closeFind(); setMode('edit');
      if (host.help.parentNode !== helpHome) helpHome.prepend(host.help);
    }
    const scale = () => zoom === 'fit' ? fitScale() : zoom / 100 * PX_PER_PT;
    function fitScale() { const widest = Math.max(...(display?.sizes || [{w: 612}]).map(s => s.w)); return clamp((scroller.clientWidth - 24) / widest, .2, 6) }
    async function setDisplay(doc, sourcePages) {
      const sizes = [];
      for (let n = 1; n <= doc.numPages; n++) { const vp = (await doc.getPage(n)).getViewport({scale: 1}); sizes.push({w: vp.width, h: vp.height}) }
      const old = display?.doc; display = {doc, sourcePages, sizes};
      const owner = new Map(sourcePages.map((out, i) => [out, i + 1]));
      while (slots.length > doc.numPages) { const s = slots.pop(); io.unobserve(s.el); s.el.remove() }
      let lastSource = 1;
      for (let i = 0; i < doc.numPages; i++) {
        let slot = slots[i];
        if (!slot) {
          slot = {el: el('div', {className: 'ew-page'}), canvas: el('canvas', {className: 'ew-canvas', ariaHidden: 'true'}), label: el('span', {className: 'ew-label'})};
          slot.el.setAttribute('role', 'region'); slot.el.append(slot.canvas, slot.label); column.append(slot.el); slots.push(slot); io.observe(slot.el);
          slot.el.addEventListener('pointerdown', event => pagePointer(event, slot));
        }
        const source = owner.get(i + 1) || null; if (source) lastSource = source;
        Object.assign(slot, {num: i + 1, source, dirty: true});
        slot.el.classList.toggle('is-continuation', !source);
        slot.label.textContent = source ? `Page ${i + 1}` : `Page ${i + 1} · continues page ${lastSource}`;
        slot.el.setAttribute('aria-label', slot.label.textContent);
        if (source && pages[source - 1].layer.parentNode !== slot.el) slot.el.append(pages[source - 1].layer);
      }
      scroller.classList.toggle('native-text-preview', doc !== orig);
      layout(true);
      if (old && old !== orig && old !== doc) old.destroy();
    }
    function layout(force) {
      if (!display) return;
      const s = scale(), ratio = scroller.scrollHeight ? scroller.scrollTop / scroller.scrollHeight : 0, changed = force || s !== layout.last;
      if (!changed) return;
      layout.last = s;
      slots.forEach((slot, i) => { const size = display.sizes[i]; slot.el.style.width = size.w * s + 'px'; slot.el.style.height = size.h * s + 'px'; slot.dirty = true });
      const zoomInput = toolbar.querySelector('.ew-zoomval');
      if (document.activeElement !== zoomInput) zoomInput.value = Math.round(s / PX_PER_PT * 100);
      if (!force) scroller.scrollTop = ratio * scroller.scrollHeight;
      refresh(); slots.filter(x => x.visible).forEach(queue);
      toolbar.querySelector('.ew-count').textContent = '/ ' + slots.length;
      toolbar.querySelector('.ew-pagebox input').max = slots.length;
      trackPage();
    }
    function queue(slot) { if (slot.dirty && !renderQueue.includes(slot)) renderQueue.push(slot); pump() }
    async function pump() {
      if (rendering) return; rendering = true;
      while (renderQueue.length) {
        const slot = renderQueue.shift(); if (!slot.visible || !slot.dirty || !slots.includes(slot) || !display) continue;
        const doc = display.doc, s = scale();
        try {
          const page = await doc.getPage(slot.num), base = page.getViewport({scale: 1});
          // Cap decoded pixels per page so deep zoom cannot exhaust a phone's memory.
          const px = Math.min(s * Math.min(devicePixelRatio || 1, 3), Math.sqrt(16e6 / (base.width * base.height)));
          const vp = page.getViewport({scale: px}), canvas = el('canvas', {className: 'ew-canvas', width: Math.ceil(vp.width), height: Math.ceil(vp.height), ariaHidden: 'true'});
          await page.render({canvasContext: canvas.getContext('2d', {willReadFrequently: true}), viewport: vp}).promise; // sampleColors reads it back
          if (doc !== display?.doc || s !== scale()) continue;
          slot.canvas.replaceWith(canvas); slot.canvas = canvas; slot.dirty = false;
        } catch (error) { if (doc === display?.doc && !/destroy|cancel|Transport/i.test(error.message)) help('Could not draw page ' + slot.num + ': ' + error.message) }
      }
      rendering = false;
      if (slots.some(s => s.visible && s.dirty)) slots.filter(s => s.visible && s.dirty).forEach(queue);
    }
    // note: a result message (e.g. the Replace all summary) that the preview status must keep, not overwrite.
    function schedulePreview(note) {
      clearTimeout(previewTimer); const token = ++previewToken, f = file;
      if (!f) return;
      const has = [...edits.values()].some(m => m.size);
      scroller.classList.add('is-pending');
      if (note) help(note + ' Updating the preview…'); else if (has) help('Updating PDF layout…');
      previewTimer = setTimeout(async () => {
        const snapshot = structuredClone(edits);
        try {
          let doc = orig, source = pages.map(p => p.n), notes = [];
          if (has) { const data = await ShoshinText.replace(f, snapshot); source = data.sourcePages; notes = data.notes || []; doc = await pdfjsLib.getDocument({data, isEvalSupported: false}).promise }
          if (token !== previewToken || f !== file) { if (doc !== orig) doc.destroy(); return }
          await setDisplay(doc, source);
          scroller.classList.remove('is-pending'); fix.hidden = true;
          help((note ? note + ' ' : '') + (has ? 'Live PDF preview. Original fonts and sizes preserved. This is the exported result.' + (notes.length ? ' ' + notes.join(' ') + '.' : '') : 'No changes · showing the original document.'));
        } catch (error) {
          if (token !== previewToken) return;
          help((note ? note + ' ' : '') + 'Preview unchanged: ' + error.message + (/kept/.test(error.message) ? '' : ' Your draft is kept.')); offerFix(error);
        }
      }, 350);
    }

    /* ---------- overlays ---------- */
    const editOf = (page, key) => edits.get(page)?.get(key);
    function setEdit(page, key, value) {
      let map = edits.get(page); if (!map) { map = new Map(); edits.set(page, map) }
      if (value) map.set(key, value); else map.delete(key);
      // The engine flows one paragraph per page; several edits on one page use bounded replacement.
      const replacements = [...map.values()].filter(e => !e.kind);
      if (replacements.length > 1) replacements.forEach(e => { e.paragraphFlow = false });
    }
    function commit(note) { generation++; host.changed(); refresh(); schedulePreview(note); updateProps() }
    function toView(p, x, y) { const [vx, vy] = p.vp.convertToViewportPoint(x, y); return [vx / p.vp.width, vy / p.vp.height] }
    function toPdf(p, fx, fy) { return p.vp.convertToPdfPoint(fx * p.vp.width, fy * p.vp.height) }
    const ctx2d = document.createElement('canvas').getContext('2d');
    const measure = box => ({widthOfTextAtSize: (text, size) => { ctx2d.font = `${box.italic ? 'italic ' : ''}${box.bold ? 'bold ' : ''}${size}px ${CSS_FONT[box.font] || CSS_FONT.Helvetica}`; return ctx2d.measureText(text).width }});
    function refresh() {
      if (!pages.length) return;
      const s = scale(), selected = host.selection();
      for (const p of pages) {
        const nodes = [];
        for (const it of p.items) {
          const edit = editOf(p.n, it.index), b = it.box, button = el('button', {type: 'button', className: 'pdf-text-choice', title: 'Edit: ' + it.item.str});
          button.textContent = edit ? edit.replacement : it.item.str;
          button.dataset.page = p.n; button.dataset.index = it.index;
          let dx = 0, dy = 0;
          if (edit?.offset) { const [ox, oy] = toView(p, it.item.transform[4] + edit.offset.dx, it.item.transform[5] + edit.offset.dy), [bx, by] = toView(p, it.item.transform[4], it.item.transform[5]); dx = ox - bx; dy = oy - by }
          Object.assign(button.style, {left: (b.x + dx) * 100 + '%', top: (b.y + dy) * 100 + '%', width: b.w * 100 + '%', height: b.h * 100 + '%', fontSize: Math.max(6, b.h / 1.18 * p.vp.height * s * .82) + 'px'});
          if (edit) button.classList.add('has-replacement');
          if (selected?.page === p.n && selected.index === it.index) button.classList.add('is-selected');
          if (inline && !inline.kind && inline.page === p.n && inline.key === it.index) button.classList.add('is-editing');
          button.onclick = event => { if (mode === 'edit') editItem(p, it, event.detail === 0) };
          button.onkeydown = event => itemKeys(event, p, it);
          nodes.push(button);
        }
        for (const [key, a] of edits.get(p.n) || []) if (a.kind) nodes.push(additionNode(p, key, a));
        if (inline?.draft && inline.page === p.n && !editOf(p.n, inline.key)) nodes.push(additionNode(p, inline.key, inline.draft));
        for (const hit of hits.filter(h => h.page === p.n)) nodes.push(hitNode(p, hit));
        if (inline?.page === p.n) {
          if (inline.kind) { const target = nodes.find(n => n.dataset?.key === inline.key); if (target) { target.classList.add('is-editing'); target.textContent = ''; target.append(inline.input) } }
          else nodes.push(inline.input, inline.grip);
        }
        const focused = inline && p.layer.contains(document.activeElement) ? document.activeElement : null;
        const lost = !inline && lastFocus?.page === p.n && (p.layer.contains(document.activeElement) || [document.body, scroller, null].includes(document.activeElement));
        p.layer.replaceChildren(...nodes);
        if (focused && focused.isConnected && document.activeElement !== focused) focused.focus({preventScroll: true});
        if (lost) nodes.find(n => lastFocus.key != null ? n.dataset?.key === lastFocus.key : n.dataset?.index == lastFocus.index && n.classList.contains('pdf-text-choice'))?.focus({preventScroll: true});
      }
    }
    function additionNode(p, key, a) {
      const s = scale(), node = el('div', {className: a.kind === 'text' ? 'ew-box' : 'ew-whiteout', tabIndex: 0, role: 'button'});
      node.dataset.key = key;
      const [fx, fy] = toView(p, a.x, a.y);
      if (a.kind === 'text') {
        const lines = ShoshinText.wrapText(measure(a), a.text || ' ', a.size, Math.max(a.size, a.width)).length;
        Object.assign(node.style, {left: fx * 100 + '%', top: fy * 100 + '%', width: a.width * s + 'px', minHeight: lines * a.size * 1.2 * s + 'px', fontFamily: CSS_FONT[a.font], fontSize: a.size * s + 'px', color: a.color, fontWeight: a.bold ? 700 : 400, fontStyle: a.italic ? 'italic' : 'normal', textAlign: a.align});
        node.textContent = a.text; node.setAttribute('aria-label', 'Text box: ' + (a.text || 'empty') + '. Enter edits, arrow keys move, Alt+arrows change width, Delete removes.');
        node.append(el('span', {className: 'ew-handle ew-handle-e', title: 'Drag to change width'}));
      } else {
        const [gx, gy] = toView(p, a.x + a.w, a.y - a.h);
        Object.assign(node.style, {left: Math.min(fx, gx) * 100 + '%', top: Math.min(fy, gy) * 100 + '%', width: Math.abs(gx - fx) * 100 + '%', height: Math.abs(gy - fy) * 100 + '%'});
        node.setAttribute('aria-label', 'White-out area. Arrow keys move, Alt+arrows resize, Delete removes.');
        node.append(el('span', {className: 'ew-handle ew-handle-se', title: 'Drag to resize'}));
      }
      if (current?.page === p.n && current.key === key) node.classList.add('is-selected');
      node.onpointerdown = event => additionPointer(event, p, key);
      node.onkeydown = event => additionKeys(event, p, key);
      node.onfocus = () => { if (!(current?.page === p.n && current.key === key) && !inline) { current = {page: p.n, key}; host.select(null); node.classList.add('is-selected'); updateProps() } };
      node.ondblclick = () => { if (a.kind === 'text' && editOf(p.n, key)) editBox(p, key) };
      return node;
    }
    function hitNode(p, hit) {
      const it = p.items[hit.index], text = currentText(p, it), b = it.box;
      ctx2d.font = '100px ' + it.family; const full = ctx2d.measureText(text).width || 1, from = ctx2d.measureText(text.slice(0, hit.start)).width / full, to = ctx2d.measureText(text.slice(0, hit.start + hit.len)).width / full;
      const node = el('span', {className: 'ew-hit' + (hits[hitAt] === hit ? ' is-current' : '')});
      Object.assign(node.style, {left: (b.x + b.w * from) * 100 + '%', top: b.y * 100 + '%', width: Math.max(.002, b.w * (to - from)) * 100 + '%', height: b.h * 100 + '%'});
      return node;
    }

    /* ---------- in-place editing of existing text ---------- */
    const selectionOf = (p, it) => ({page: p.n, index: it.index, item: it.item, box: it.box, occurrence: it.occurrence, sourceItems: p.items.map(x => x.item)});
    function loadFonts(p) { if (!p.fonts) p.fonts = p.page.getOperatorList().catch(() => null); return p.fonts }
    function sampleColors(p, it) {
      const slot = slots.find(s => s.source === p.n), c = slot?.canvas, fallback = {ink: '#000000', paper: '#ffffff'};
      if (!c?.width) return fallback;
      const b = it.box, x = Math.floor(b.x * c.width), y = Math.floor(b.y * c.height), w = Math.max(1, Math.min(Math.ceil(b.w * c.width), c.width - x)), h = Math.max(1, Math.min(Math.ceil(b.h * c.height), c.height - y));
      try {
        const d = c.getContext('2d').getImageData(x, y, w, h).data, counts = new Map();
        let paper = [255, 255, 255], best = 0;
        for (let i = 0; i < d.length; i += 4) { const k = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3, n = (counts.get(k) || 0) + 1; counts.set(k, n); if (n > best) { best = n; paper = [d[i], d[i + 1], d[i + 2]] } }
        let ink = [0, 0, 0], far = -1;
        for (let i = 0; i < d.length; i += 4) { const dist = Math.abs(d[i] - paper[0]) + Math.abs(d[i + 1] - paper[1]) + Math.abs(d[i + 2] - paper[2]); if (dist > far) { far = dist; ink = [d[i], d[i + 1], d[i + 2]] } }
        const hex = v => '#' + v.map(n => n.toString(16).padStart(2, '0')).join('');
        return {ink: far > 90 ? hex(ink) : '#000000', paper: hex(paper)};
      } catch { return fallback }
    }
    const currentText = (p, it) => editOf(p.n, it.index)?.replacement ?? it.item.str;
    function editItem(p, it, fromKeyboard) {
      if (busy) return;
      if (inline && !inline.kind && inline.page === p.n && inline.key === it.index) return;
      if (inline) closeInline(true);
      current = null; host.select(selectionOf(p, it));
      const s = scale(), value = currentText(p, it), colors = sampleColors(p, it), fontPx = it.box.h / 1.18 * p.vp.height * s;
      const edit = editOf(p.n, it.index), [ox, oy] = edit?.offset ? (() => { const [a, b] = toView(p, it.item.transform[4] + edit.offset.dx, it.item.transform[5] + edit.offset.dy), [c, d] = toView(p, it.item.transform[4], it.item.transform[5]); return [a - c, b - d] })() : [0, 0];
      const left = (it.box.x + ox) * 100 + '%', top = (it.box.y + oy) * 100 + '%';
      const input = el('textarea', {className: 'ew-inline', value, spellcheck: true, rows: 1, ariaLabel: `Edit text on page ${p.n}. Enter saves, Shift+Enter adds a line, Escape cancels, Alt+arrow keys move the block.`});
      Object.assign(input.style, {left, top, fontSize: fontPx + 'px', color: colors.ink, background: colors.paper, fontFamily: it.family});
      const grip = el('span', {className: 'ew-grip', title: 'Drag to move this text', ariaHidden: 'true'}, I.grip);
      Object.assign(grip.style, {left, top});
      grip.onpointerdown = event => moveItemPointer(event, p, it);
      inline = {page: p.n, key: it.index, initial: value, input, grip, item: it, p};
      refresh();
      const fit = () => {
        const room = (1 - it.box.x - ox) * p.vp.width * s - 6;
        input.style.width = '0px'; input.style.height = '0px';
        input.style.width = clamp(Math.max(it.box.w * p.vp.width * s + 6, input.scrollWidth + 8), 24, Math.max(24, room)) + 'px';
        input.style.height = input.scrollHeight + 'px';
      };
      fit(); input.focus({preventScroll: !fromKeyboard}); input.select();
      loadFonts(p).then(() => { try { const font = p.page.commonObjs.get(it.item.fontName); if (font?.loadedName && inline?.input === input) { input.style.fontFamily = `"${font.loadedName}", ${it.family}`; fit() } } catch {} });
      input.oninput = fit;
      input.onkeydown = event => {
        if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); closeInline(true); focusItem(p, it) }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeInline(false); focusItem(p, it) }
        else if (event.altKey && ARROWS[event.key]) { event.preventDefault(); const step = event.shiftKey ? 10 : 1; moveItem(p, it, ARROWS[event.key][0] * step, ARROWS[event.key][1] * step, input.value) }
      };
      input.onblur = () => setTimeout(() => { if (inline?.input === input && document.activeElement !== input && !props.contains(document.activeElement)) closeInline(true) }, 0);
      updateProps();
    }
    // The block last worked on keeps keyboard focus across preview redraws, so repeated Alt+arrow moves keep working.
    let lastFocus = null;
    const focusItem = (p, it) => { lastFocus = {page: p.n, index: it.index}; p.layer.querySelector(`.pdf-text-choice[data-index="${it.index}"]`)?.focus({preventScroll: true}) };
    document.addEventListener('pointerdown', event => { if (!event.target.closest?.('.pdf-text-choice,.ew-box,.ew-whiteout,.ew-inline,.ew-grip,.ew-props')) lastFocus = null }, true);
    function closeInline(save) {
      const state = inline; if (!state) return; inline = null;
      state.input.remove(); state.grip?.remove();
      const text = state.input.value;
      if (state.kind === 'draft') { if (save && text.trim()) { setEdit(state.page, state.key, {...state.draft, text}); commit() } else { current = null; refresh(); updateProps() } return }
      if (state.kind === 'box') {
        const a = editOf(state.page, state.key);
        if (save && a && text !== a.text) { if (text.trim()) a.text = text; else setEdit(state.page, state.key, null); commit() } else { refresh(); updateProps() }
        return;
      }
      if (save && text !== state.initial) saveItem(state.p, state.item, text); else { refresh(); updateProps() }
    }
    function saveItem(p, it, value, offset) {
      host.select(selectionOf(p, it));
      const prior = editOf(p.n, it.index), others = [...(edits.get(p.n) || [])].some(([k, e]) => !e.kind && k !== it.index);
      document.getElementById('textReplacement').value = value;
      if (offset || prior?.offset || others || value === '') {
        // Moves, deletions and second edits on a page keep their lines in place (bounded replacement).
        const columnWidth = Number(document.getElementById('textColumnWidth')?.value) || 0, moved = offset || prior?.offset;
        if (value === it.item.str && !columnWidth && !(moved && (moved.dx || moved.dy))) setEdit(p.n, it.index, null);
        else setEdit(p.n, it.index, {box: it.box, original: it.item.str, replacement: value, occurrence: it.occurrence, columnWidth, paragraphFlow: false, anchor: {x: it.item.transform[4], y: it.item.transform[5]}, offset: moved});
        commit(); return;
      }
      host.save(); // the panel path records history and refreshes the preview
      updateProps();
    }
    function moveItem(p, it, dx, dy, value = currentText(p, it)) {
      if (p.rotation) { help('Moving text on rotated pages is not supported yet. Your draft is kept.'); return }
      const prior = editOf(p.n, it.index)?.offset || {dx: 0, dy: 0}, offset = {dx: +(prior.dx + dx).toFixed(2), dy: +(prior.dy + dy).toFixed(2)};
      const reopen = inline && !inline.kind && inline.key === it.index && inline.page === p.n;
      if (reopen) { inline.input.remove(); inline.grip.remove(); inline = null }
      saveItem(p, it, value, offset);
      if (reopen) editItem(p, it, true); else focusItem(p, it);
      help('Moved. The original font is kept; the preview shows the exported position.');
    }
    function moveItemPointer(event, p, it) {
      event.preventDefault(); event.stopPropagation();
      const input = inline?.input, grip = event.currentTarget, s = scale(), start = [event.clientX, event.clientY], base = [input.offsetLeft, input.offsetTop, grip.offsetLeft, grip.offsetTop];
      grip.setPointerCapture(event.pointerId);
      grip.onpointermove = e => { const dx = e.clientX - start[0], dy = e.clientY - start[1]; input.style.left = base[0] + dx + 'px'; input.style.top = base[1] + dy + 'px'; grip.style.left = base[2] + dx + 'px'; grip.style.top = base[3] + dy + 'px' };
      grip.onpointerup = e => { grip.onpointermove = grip.onpointerup = null; const dx = (e.clientX - start[0]) / s, dy = -(e.clientY - start[1]) / s; if (Math.abs(dx) + Math.abs(dy) > .5) moveItem(p, it, dx, dy, input.value); else input.focus() };
    }
    function itemKeys(event, p, it) {
      if (inline || busy) return;
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteItem(p, it).then(() => focusItem(p, it)) }
      else if (ARROWS[event.key] && event.altKey) { event.preventDefault(); const step = event.shiftKey ? 10 : 1; moveItem(p, it, ARROWS[event.key][0] * step, ARROWS[event.key][1] * step) }
    }
    function offerFix(error) {
      const sel = host.selection(), p = sel && pages[sel.page - 1], edit = sel && editOf(sel.page, sel.index);
      fix.replaceChildren();
      if (!p || !edit || p.rotation || !p.items[sel.index]) { fix.hidden = true; return }
      const glyph = /does not contain|cannot encode/.test(error.message);
      fix.append(el('span', {}, glyph ? 'The original font does not include some of these characters.' : 'The original layout cannot take this change.'));
      const use = el('button', {type: 'button', className: 'ew-primary', title: 'Removes the original text and types yours in a standard font at the same place'}, 'Replace with a new text box');
      use.onclick = () => convertToBox(p, p.items[sel.index]);
      const undo = el('button', {type: 'button'}, 'Undo last change'); undo.onclick = () => host.undoButton.click();
      fix.append(use, undo); fix.hidden = false;
    }
    async function engineRemoves(p, it) {
      const trial = structuredClone(edits); if (!trial.has(p.n)) trial.set(p.n, new Map());
      trial.get(p.n).set(it.index, {box: it.box, original: it.item.str, replacement: '', occurrence: it.occurrence, columnWidth: 0, paragraphFlow: false, anchor: {x: it.item.transform[4], y: it.item.transform[5]}});
      try { await ShoshinText.replace(file, trial); return true } catch { return false }
    }
    function coverItem(p, it) {
      // Exact block bounds plus a hairline, in PDF space, so the white-out hides the old glyphs and nothing else.
      const b = it.box, pad = .002, [x1, y1] = toPdf(p, b.x - pad, b.y - pad), [x2, y2] = toPdf(p, b.x + b.w + pad, b.y + b.h + pad);
      setEdit(p.n, it.index, null);
      setEdit(p.n, newKey('w'), {kind: 'whiteout', x: Math.min(x1, x2), y: Math.max(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1)});
    }
    const COVERED = 'The original font cannot be changed here, so the old text is covered with white-out. It is still in the file underneath; use Redact a PDF to remove sensitive text.';
    async function deleteItem(p, it) {
      if (await engineRemoves(p, it)) { saveItem(p, it, ''); help('Text deleted. Undo restores it.') }
      else { coverItem(p, it); host.select(null); commit(); help(COVERED) }
    }
    async function convertToBox(p, it, text) {
      const removable = await boxify(p, it, text); commit();
      help(removable ? 'Replaced with a text box in a standard font. It stays selectable; check the preview.' : 'Your text is now a standard-font text box. ' + COVERED);
    }
    // Removes (or covers) the original block and types the text there in a matching standard font. Does not commit.
    async function boxify(p, it, text) {
      const removable = await engineRemoves(p, it);
      const edit = editOf(p.n, it.index), value = text ?? edit?.replacement ?? it.item.str;
      const family = /serif/i.test(it.family) && !/sans/i.test(it.family) ? 'Times' : /mono/i.test(it.family) ? 'Courier' : 'Helvetica';
      let bold = false, italic = false;
      try { const f = p.page.commonObjs.get(it.item.fontName); bold = !!(f.bold || f.black || /bold|black|heavy/i.test(f.name)); italic = !!(f.italic || /italic|oblique/i.test(f.name)) } catch {}
      const size = +it.size.toFixed(2), x = it.item.transform[4] + (edit?.offset?.dx || 0), y = it.item.transform[5] + (edit?.offset?.dy || 0) + size * ShoshinText.ASCENT[family];
      const width = Math.max(it.item.width, Math.min(p.vp.viewBox[2] - x - 24, measure({font: family, bold, italic}).widthOfTextAtSize(value, size) * 1.05 + 2));
      if (removable) setEdit(p.n, it.index, {box: it.box, original: it.item.str, replacement: '', occurrence: it.occurrence, columnWidth: 0, paragraphFlow: false, anchor: {x: it.item.transform[4], y: it.item.transform[5]}});
      else coverItem(p, it);
      const key = newKey('n');
      setEdit(p.n, key, {kind: 'text', x, y, width, text: value, size, color: sampleColors(p, it).ink, font: family, bold, italic, align: 'left'});
      host.select(null); current = {page: p.n, key}; fix.hidden = true;
      return removable;
    }

    /* ---------- new text boxes and white-out ---------- */
    function pagePointer(event, slot) {
      if (busy || mode === 'edit' || event.button || !slot.source || event.target.closest('.ew-box,.ew-whiteout,.ew-inline,.ew-grip')) return;
      const p = pages[slot.source - 1], rect = slot.el.getBoundingClientRect(), fx = (event.clientX - rect.left) / rect.width, fy = (event.clientY - rect.top) / rect.height;
      event.preventDefault();
      if (mode === 'text') { addBox(p, fx, fy); return }
      const ghost = el('div', {className: 'ew-whiteout is-drawing'}); p.layer.append(ghost); slot.el.setPointerCapture(event.pointerId);
      const draw = e => { const gx = clamp((e.clientX - rect.left) / rect.width, 0, 1), gy = clamp((e.clientY - rect.top) / rect.height, 0, 1); Object.assign(ghost.style, {left: Math.min(fx, gx) * 100 + '%', top: Math.min(fy, gy) * 100 + '%', width: Math.abs(gx - fx) * 100 + '%', height: Math.abs(gy - fy) * 100 + '%'}); return [gx, gy] };
      slot.el.onpointermove = draw;
      slot.el.onpointerup = e => { slot.el.onpointermove = slot.el.onpointerup = null; ghost.remove(); const [gx, gy] = draw(e); if (Math.abs(gx - fx) * rect.width < 4 || Math.abs(gy - fy) * rect.height < 4) { help('Drag across the area you want to cover.'); return } addWhiteout(p, [fx, fy], [gx, gy]) };
    }
    function addBox(p, fx, fy) {
      if (p.rotation) { help('New text boxes cannot be added to rotated pages yet.'); return }
      if (inline) closeInline(true);
      const [x, y] = toPdf(p, fx, fy), width = clamp(220, 24, Math.max(24, p.vp.viewBox[2] - 24 - x));
      const key = newKey('n'), draft = {kind: 'text', x, y, width, text: '', ...lastStyle};
      setMode('edit'); host.select(null); current = {page: p.n, key};
      inline = {kind: 'draft', page: p.n, key, draft, p, input: null};
      editBox(p, key, draft);
      help('Type your text. Click outside or press Escape to finish.');
    }
    function addWhiteout(p, a, b) {
      const [x1, y1] = toPdf(p, ...a), [x2, y2] = toPdf(p, ...b), key = newKey('w');
      setEdit(p.n, key, {kind: 'whiteout', x: Math.min(x1, x2), y: Math.max(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1)});
      setMode('edit'); host.select(null); current = {page: p.n, key}; commit(); focusAddition(p, key);
      help('White-out added. It hides the area visually; the text underneath stays in the file. Use Redact a PDF to remove sensitive content.');
    }
    function editBox(p, key, draft) {
      const a = draft || editOf(p.n, key); if (!a) return;
      if (inline && inline.key !== key) closeInline(true);
      const input = el('textarea', {className: 'ew-inline ew-boxinput', value: a.text, rows: 1, spellcheck: true, ariaLabel: 'Text box. Enter adds a line; Escape or clicking outside finishes.'});
      Object.assign(input.style, {fontFamily: CSS_FONT[a.font], fontSize: a.size * scale() + 'px', color: a.color, fontWeight: a.bold ? 700 : 400, fontStyle: a.italic ? 'italic' : 'normal', textAlign: a.align});
      inline = {kind: draft ? 'draft' : 'box', draft: draft || null, page: p.n, key, p, input, initial: a.text};
      current = {page: p.n, key}; host.select(null);
      refresh();
      const grow = () => { input.style.height = '0px'; input.style.height = input.scrollHeight + 'px' };
      input.oninput = grow;
      input.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeInline(true); focusAddition(p, key) } };
      input.onblur = () => setTimeout(() => { if (inline?.input === input && document.activeElement !== input && !props.contains(document.activeElement)) closeInline(true) }, 0);
      input.onpointerdown = event => event.stopPropagation();
      grow(); input.focus({preventScroll: true}); updateProps();
    }
    const focusAddition = (p, key) => { lastFocus = {page: p.n, key}; p.layer.querySelector(`[data-key="${key}"]`)?.focus({preventScroll: true}) };
    function updateAddition(page, key, patch) {
      const a = editOf(page, key) || (inline?.draft && inline.key === key ? inline.draft : null); if (!a) return;
      Object.assign(a, patch);
      if (a.kind === 'text') for (const k of Object.keys(patch)) if (k in lastStyle) lastStyle[k] = patch[k];
      if (inline?.key === key) { Object.assign(inline.input.style, {fontFamily: CSS_FONT[a.font], fontSize: a.size * scale() + 'px', color: a.color, fontWeight: a.bold ? 700 : 400, fontStyle: a.italic ? 'italic' : 'normal', textAlign: a.align}) }
      if (editOf(page, key)) commit(); else { refresh(); updateProps() }
    }
    function additionPointer(event, p, key) {
      if (busy || event.button || event.target.classList.contains('ew-inline')) return;
      const a = editOf(p.n, key); if (!a) return;
      event.preventDefault(); event.stopPropagation();
      if (inline) closeInline(true);
      const node = p.layer.querySelector(`[data-key="${key}"]`); if (!node) return;
      const handle = event.target.classList.contains('ew-handle-e') ? 'e' : event.target.classList.contains('ew-handle-se') ? 'se' : null;
      const s = scale(), start = [event.clientX, event.clientY], was = current?.page === p.n && current.key === key, base = {left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight};
      current = {page: p.n, key}; host.select(null); p.layer.querySelectorAll('.is-selected').forEach(n => n.classList.remove('is-selected')); node.classList.add('is-selected'); updateProps();
      node.setPointerCapture(event.pointerId); node.focus({preventScroll: true});
      let moved = false;
      node.onpointermove = e => {
        const dx = e.clientX - start[0], dy = e.clientY - start[1]; if (Math.abs(dx) + Math.abs(dy) > 3) moved = true; if (!moved) return; node.classList.add('is-dragging');
        if (!handle) { node.style.left = base.left + dx + 'px'; node.style.top = base.top + dy + 'px' } else { node.style.width = Math.max(12, base.width + dx) + 'px'; if (handle === 'se') node.style.height = Math.max(6, base.height + dy) + 'px' }
      };
      node.onpointerup = e => {
        node.onpointermove = node.onpointerup = null; const dx = (e.clientX - start[0]) / s, dy = (e.clientY - start[1]) / s;
        if (!moved) { if (was && a.kind === 'text') editBox(p, key); return }
        if (p.rotation) { help('Use the arrow keys to adjust items on rotated pages.'); refresh(); return }
        if (!handle) updateAddition(p.n, key, {x: a.x + dx, y: a.y - dy});
        else if (handle === 'e') updateAddition(p.n, key, {width: Math.max(a.size || 12, a.width + dx)});
        else updateAddition(p.n, key, {w: Math.max(2, a.w + dx), h: Math.max(2, a.h + dy)});
        focusAddition(p, key);
      };
    }
    function additionKeys(event, p, key) {
      if (event.target !== event.currentTarget) return;
      const a = editOf(p.n, key); if (!a) return;
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); removeAddition(p.n, key) }
      else if (event.key === 'Enter' && a.kind === 'text') { event.preventDefault(); editBox(p, key) }
      else if (event.key === 'Escape') { event.preventDefault(); current = null; refresh(); updateProps() }
      else if (ARROWS[event.key]) {
        event.preventDefault(); const step = event.shiftKey ? 10 : 1, [dx, dy] = ARROWS[event.key].map(n => n * step);
        if (event.altKey) { if (a.kind === 'whiteout') updateAddition(p.n, key, {w: Math.max(2, a.w + dx), h: Math.max(2, a.h - dy)}); else updateAddition(p.n, key, {width: Math.max(a.size, a.width + dx)}) }
        else updateAddition(p.n, key, {x: a.x + dx, y: a.y + dy});
        focusAddition(p, key);
      }
    }
    function removeAddition(page, key) { setEdit(page, key, null); current = null; commit(); help('Removed. Undo brings it back.'); scroller.focus({preventScroll: true}) }
    function placeByKeyboard(kind) {
      const slot = slots[currentPage() - 1], p = slot?.source ? pages[slot.source - 1] : pages[0]; if (!p) return;
      const top = slot ? clamp((scroller.scrollTop - slot.el.offsetTop) / slot.el.offsetHeight + .12, .06, .8) : .1;
      if (kind === 'text') addBox(p, .12, top); else addWhiteout(p, [.12, top], [.45, top + .04]);
    }

    /* ---------- find and replace ---------- */
    let hits = [], hitAt = -1;
    const q = findBar.querySelector('.ew-q'), r = findBar.querySelector('.ew-r'), matchCase = findBar.querySelector('.ew-case input'), hitCount = findBar.querySelector('.ew-hits');
    function search(keep) {
      const needle = q.value; hits = [];
      if (needle && !findBar.hidden) for (const p of pages) for (const it of p.items) {
        const text = currentText(p, it), hay = matchCase.checked ? text : text.toLowerCase(), n = matchCase.checked ? needle : needle.toLowerCase();
        for (let i = hay.indexOf(n); i >= 0; i = hay.indexOf(n, i + n.length)) hits.push({page: p.n, index: it.index, start: i, len: needle.length});
      }
      hitAt = hits.length ? clamp(keep ? hitAt : 0, 0, hits.length - 1) : -1;
      hitCount.textContent = needle ? (hits.length ? `${hitAt + 1} of ${hits.length}` : 'No matches') : '';
      findBar.querySelectorAll('[data-find=prev],[data-find=next],[data-find=one],[data-find=all]').forEach(b => { b.disabled = !hits.length });
      refresh();
    }
    function goHit(step) {
      if (!hits.length) return; hitAt = (hitAt + step + hits.length) % hits.length; search(true);
      const hit = hits[hitAt], it = pages[hit.page - 1].items[hit.index], slot = slots.find(s => s.source === hit.page);
      if (slot) scroller.scrollTop = slot.el.offsetTop + it.box.y * slot.el.offsetHeight - scroller.clientHeight / 3;
    }
    const replaceText = (text, hit) => text.slice(0, hit.start) + r.value + text.slice(hit.start + hit.len);
    function writeReplacement(p, it, value) {
      const prior = editOf(p.n, it.index);
      if (value === it.item.str && !prior?.offset && !prior?.columnWidth) { setEdit(p.n, it.index, null); return }
      setEdit(p.n, it.index, {box: it.box, original: it.item.str, replacement: value, occurrence: it.occurrence, columnWidth: prior?.columnWidth || 0, paragraphFlow: false, anchor: {x: it.item.transform[4], y: it.item.transform[5]}, offset: prior?.offset});
    }
    function replaceOne() {
      const hit = hits[hitAt]; if (!hit) return; const p = pages[hit.page - 1], it = p.items[hit.index];
      writeReplacement(p, it, replaceText(currentText(p, it), hit)); commit(); search(true);
      help('Replaced 1 match. Check the live preview.');
    }
    let busy = false, generation = 0;
    function setBusy(on) {
      busy = on; wrap.classList.toggle('is-busy', on); wrap.setAttribute('aria-busy', String(on));
      const panel = document.getElementById('textReplacement'); if (panel) panel.disabled = on;
      findBar.querySelectorAll('button,input').forEach(c => { c.disabled = on });
      if (!on) search(true);
    }
    let boxKeys = null; // blocks the last Replace all could not change in the original font
    const boxesButton = findBar.querySelector('[data-find=boxes]');
    function offerBoxes(keys) { boxKeys = keys?.size ? keys : null; boxesButton.hidden = !boxKeys }
    async function replaceAll(asBoxes) {
      if (!hits.length || busy) return;
      setBusy(true);
      try { await replaceAllNow(asBoxes) } finally { setBusy(false) }
    }
    const reasonOf = error => /does not contain|cannot encode/.test(error.message) ? 'the original font lacks some of these characters' : error.message.replace(/\.$/, '');
    // asBoxes: only the blocks the previous run skipped; those the original font still refuses become standard-font text boxes.
    async function replaceAllNow(asBoxes) {
      const byItem = new Map(); for (const h of hits) { const k = h.page + ':' + h.index; if (asBoxes && !boxKeys?.has(k)) continue; if (!byItem.has(k)) byItem.set(k, []); byItem.get(k).push(h) }
      offerBoxes(null);
      const before = structuredClone(edits), needle = q.value, total = [...byItem.values()].reduce((n, list) => n + list.length, 0), f = file;
      if (!total) { help('Nothing left to replace.'); return }
      const target = list => { const p = pages[list[0].page - 1]; return [p, p.items[list[0].index]] };
      const textFor = list => { const [p, it] = target(list); let text = currentText(p, it); for (const h of [...list].sort((a, b) => b.start - a.start)) text = replaceText(text, h); return text };
      const apply = list => { const [p, it] = target(list); writeReplacement(p, it, textFor(list)) };
      help(`Replacing ${total} matches…`);
      for (const list of byItem.values()) apply(list);
      let replaced = total, converted = 0; const skipped = new Map(), failed = new Set();
      const start = generation, changed = () => { if (generation === start && f === file) return false; restore(before); current = null; help('Replace all stopped because the document changed. Nothing was replaced.'); return true };
      try { await ShoshinText.replace(f, edits); if (changed()) return } catch {
        if (changed()) return;
        // Retry one block at a time so a missing glyph or a collision does not block every other match.
        restore(before); replaced = 0;
        for (const [k, list] of byItem) {
          const keep = structuredClone(edits); apply(list);
          try { await ShoshinText.replace(f, edits); replaced += list.length } catch (error) {
            restore(keep); const [p, it] = target(list);
            if (asBoxes && !p.rotation) { await boxify(p, it, textFor(list)); converted += list.length }
            else { const why = p.rotation ? 'the page is rotated' : reasonOf(error); skipped.set(why, (skipped.get(why) || 0) + list.length); failed.add(k) }
          }
          if (changed()) return;
        }
        current = null;
      }
      const es = n => n === 1 ? '' : 'es', left = [...skipped.values()].reduce((a, b) => a + b, 0);
      const summary = !converted && !left ? `Replaced ${total} match${es(total)} for “${needle}”.`
        : `“${needle}”: replaced ${replaced} of ${total} in the original font` + (converted ? `, converted ${converted} to text boxes in a standard font` : '')
          + [...skipped].map(([why, n]) => `, skipped ${n} because ${why}`).join('') + '.'
          + (left && !asBoxes ? ' Choose “Replace the rest as text boxes” to finish them.' : '');
      if (replaced || converted) commit(summary); else help(summary);
      offerBoxes(asBoxes ? null : failed);
    }
    function restore(snapshot) { edits.clear(); for (const [k, v] of structuredClone(snapshot)) edits.set(k, v) }
    function openFind() { findBar.hidden = false; toolbar.querySelector('[data-act=find]').setAttribute('aria-expanded', 'true'); q.focus(); q.select(); search(true) }
    function closeFind() { offerBoxes(null); findBar.hidden = true; toolbar.querySelector('[data-act=find]').setAttribute('aria-expanded', 'false'); hits = []; hitAt = -1; hitCount.textContent = ''; refresh() }
    q.oninput = () => { offerBoxes(null); search(false) }; matchCase.onchange = () => { offerBoxes(null); search(false) }; r.oninput = () => offerBoxes(null);
    q.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); goHit(event.shiftKey ? -1 : 1) } };
    r.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); replaceOne() } };
    findBar.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); closeFind(); toolbar.querySelector('[data-act=find]').focus() } };
    findBar.onclick = event => { const b = event.target.closest('[data-find]'); if (b) ({prev: () => goHit(-1), next: () => goHit(1), one: replaceOne, all: () => replaceAll(false), boxes: () => replaceAll(true), close: closeFind})[b.dataset.find]() };

    /* ---------- toolbar, properties and shortcuts ---------- */
    function setMode(next) {
      mode = next; toolbar.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === next)));
      scroller.dataset.mode = next; updateProps();
      if (file && next === 'whiteout') help('White-out hides an area visually; the text underneath stays in the file.');
    }
    const pageInput = toolbar.querySelector('.ew-pagebox input'), currentPage = () => clamp(+pageInput.value || 1, 1, Math.max(1, slots.length));
    function trackPage() {
      const mid = scroller.scrollTop + scroller.clientHeight / 3; let n = 1;
      for (const s of slots) if (s.el.offsetTop <= mid) n = s.num;
      if (document.activeElement !== pageInput) pageInput.value = n;
      toolbar.querySelector('[data-act=prev]').disabled = n <= 1; toolbar.querySelector('[data-act=next]').disabled = n >= slots.length;
    }
    scroller.addEventListener('scroll', () => requestAnimationFrame(trackPage), {passive: true});
    function goPage(n) { const slot = slots[clamp(n, 1, slots.length) - 1]; if (slot) { scroller.scrollTop = slot.el.offsetTop - 8; pageInput.value = slot.num; trackPage() } }
    function setZoom(next) { zoom = next; layout() }
    function stepZoom(dir) { const now = scale() / PX_PER_PT * 100, list = dir > 0 ? ZOOMS.filter(z => z > now + 1) : ZOOMS.filter(z => z < now - 1).reverse(); if (list.length) setZoom(list[0]) }
    toolbar.onclick = event => {
      const b = event.target.closest('button'); if (!b) return;
      if (b.dataset.mode) { if (inline) closeInline(true); setMode(b.dataset.mode); if (event.detail === 0 && b.dataset.mode !== 'edit') placeByKeyboard(b.dataset.mode); return }
      ({find: () => findBar.hidden ? openFind() : closeFind(), prev: () => goPage(currentPage() - 1), next: () => goPage(currentPage() + 1), zoomin: () => stepZoom(1), zoomout: () => stepZoom(-1), fit: () => setZoom('fit')})[b.dataset.act]?.();
    };
    pageInput.onchange = () => goPage(+pageInput.value);
    toolbar.querySelector('.ew-zoomval').onchange = event => setZoom(clamp(+event.target.value || 100, 25, 500));
    function updateProps() {
      const sel = host.selection(), a = current && (editOf(current.page, current.key) || (inline?.draft && inline.key === current.key ? inline.draft : null));
      const label = text => el('strong', {className: 'ew-kind'}, text), tip = text => el('span', {className: 'ew-tip'}, text);
      const keepFocus = b => { b.onpointerdown = e => e.preventDefault(); return b };
      props.replaceChildren();
      if (a?.kind === 'text') {
        const patch = values => { updateAddition(current.page, current.key, values); if (inline?.key === current.key) inline.input.focus({preventScroll: true}) };
        const font = el('select', {ariaLabel: 'Font', title: 'Font'}); for (const v of ['Helvetica', 'Times', 'Courier']) font.add(new Option(v, v, false, a.font === v));
        const size = el('input', {type: 'number', min: 4, max: 144, step: 1, value: a.size, ariaLabel: 'Font size in points', title: 'Font size (pt)', className: 'ew-size'});
        const color = el('input', {type: 'color', value: a.color, ariaLabel: 'Text color', title: 'Text color'});
        const bold = keepFocus(el('button', {type: 'button', className: 'ew-b', ariaLabel: 'Bold', title: 'Bold', ariaPressed: String(a.bold)}, 'B'));
        const italic = keepFocus(el('button', {type: 'button', className: 'ew-i', ariaLabel: 'Italic', title: 'Italic', ariaPressed: String(a.italic)}, 'I'));
        const aligns = el('div', {className: 'ew-group', role: 'group', ariaLabel: 'Alignment'});
        for (const v of ['left', 'center', 'right']) { const b = keepFocus(el('button', {type: 'button', ariaLabel: 'Align ' + v, title: 'Align ' + v, ariaPressed: String(a.align === v)}, I[v])); b.onclick = () => patch({align: v}); aligns.append(b) }
        const del = keepFocus(el('button', {type: 'button', className: 'ew-danger', title: 'Delete text box'}, I.trash + '<span>Delete</span>'));
        font.onchange = () => patch({font: font.value}); size.onchange = () => patch({size: clamp(+size.value || 12, 4, 144)}); color.onchange = () => patch({color: color.value});
        bold.onclick = () => patch({bold: !a.bold}); italic.onclick = () => patch({italic: !a.italic});
        del.onclick = () => { const {page, key} = current; if (inline?.key === key) { inline.input.value = ''; closeInline(true) } if (editOf(page, key)) removeAddition(page, key); else { current = null; refresh(); updateProps() } };
        props.append(label('Text box'), font, size, bold, italic, color, aligns, del);
      } else if (a?.kind === 'whiteout') {
        const del = el('button', {type: 'button', className: 'ew-danger'}, I.trash + '<span>Delete</span>'); del.onclick = () => removeAddition(current.page, current.key);
        props.append(label('White-out'), tip('Drag to move, corner to resize. Covers visually only.'), del);
      } else if (sel) {
        const p = pages[sel.page - 1], it = p?.items[sel.index];
        const para = keepFocus(el('button', {type: 'button', title: 'Include nearby lines in mixed fonts'}, 'Whole paragraph'));
        para.onclick = () => { if (inline) closeInline(true); document.getElementById('selectParagraph')?.click() };
        const box = keepFocus(el('button', {type: 'button', title: 'Type this text in a standard font instead of the original font'}, 'Use a text box'));
        box.onclick = () => { if (!it) return; const text = inline && !inline.kind ? inline.input.value : currentText(p, it); if (inline) { inline.input.remove(); inline.grip?.remove(); inline = null } convertToBox(p, it, text) };
        const del = keepFocus(el('button', {type: 'button', className: 'ew-danger', title: 'Remove this text from the page'}, I.trash + '<span>Delete</span>'));
        del.onclick = () => { if (inline) { inline.input.remove(); inline.grip?.remove(); inline = null } if (it) deleteItem(p, it) };
        props.append(label('Text'), tip(inline ? 'Enter saves · Esc cancels · drag ✥ to move' : 'Original font kept. Alt+arrows move · Delete removes'), para, box, del);
      } else {
        props.append(tip({edit: 'Click any text to edit it in place. Enter saves, Esc cancels.', text: 'Click on a page to place a text box.', whiteout: 'Drag over an area to cover it with white.'}[mode]));
      }
    }
    document.addEventListener('keydown', event => {
      if (wrap.hidden || !host.active()) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') { event.preventDefault(); openFind() }
      else if (event.key === 'Escape' && mode !== 'edit' && !inline) setMode('edit');
    });
    host.help.setAttribute('role', 'status');

    return {
      open, close, schedulePreview,
      refresh: () => { generation++; refresh(); updateProps() }
    };
  }
  return {create};
})();
