/* Page tools: one visual page grid for Organize pages, Remove pages, Split PDF and Merge PDFs, plus Add watermark,
   Add page numbers, Protect PDF and the searchable PDF output of Extract PDF text.
   app.js keeps the panel, history and downloads; this file builds the settings, the on-page previews and the output bytes.
   Everything runs in this tab. */
const ShoshinPageTools = (() => {
  const GRID = ['Organize pages', 'Remove pages', 'Split PDF', 'Merge PDFs'], STAMPS = ['Add watermark', 'Add page numbers'];
  const tools = [...GRID, ...STAMPS, 'Protect PDF'];
  const byId = id => document.getElementById(id);
  const say = text => { const s = byId('fileline'); if (s) s.textContent = text };
  const help = text => { const h = document.querySelector('.sign-help'); if (h) h.textContent = text };
  const A4 = [595.28, 841.89], MAX_THUMB_PIXELS = 4e5;
  let host = null, grid = null, stamp = null, uid = 0;
  // The panel element lives as long as the page, so one listener per event type serves whichever tool is open.
  const handlers = [];
  function on(panel, type, fn) {
    if (!panel.ptListening) { panel.ptListening = true; for (const t of ['input', 'change']) panel.addEventListener(t, e => handlers.forEach(h => h.type === t && h.fn(e))) }
    handlers.push({type, fn});
  }

  /* ---------- shared helpers ---------- */

  // "1-3, 5" -> 0-based indices in typed order. Same wording as app.js.
  function parsePages(value, max) {
    const out = [];
    for (const part of value.split(',').map(x => x.trim()).filter(Boolean)) {
      const m = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!m) throw Error('Use pages like 1-3, 5.');
      const a = +m[1], b = +(m[2] || m[1]);
      if (a < 1 || b < a || b > max) throw Error(`Page numbers must be between 1 and ${max}.`);
      for (let n = a; n <= b; n++) out.push(n - 1);
    }
    return out;
  }
  // [2, 0, 1] -> "3, 1-2". Ascending runs become ranges and the order is kept; null stands for a blank page.
  function rangeText(list) {
    const parts = [];
    for (let i = 0; i < list.length;) {
      if (list[i] === null) { parts.push('blank'); i++; continue }
      let j = i;
      while (j + 1 < list.length && list[j + 1] !== null && list[j + 1] === list[j] + 1) j++;
      parts.push(j > i ? `${list[i] + 1}-${list[j] + 1}` : `${list[i] + 1}`);
      i = j + 1;
    }
    return parts.join(', ');
  }
  const pageSet = (value, max) => new Set(value.trim() ? parsePages(value, max) : Array.from({length: max}, (_, i) => i));
  const turn = a => ((a % 360) + 360) % 360;
  const stem = file => file.name.replace(/\.[^.]+$/, '').replace(/-edited$/, '');
  const pdfBlob = data => new Blob([data], {type: 'application/pdf'});
  function loadScript(src) {
    return new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(Error('Could not load OCR. Check your internet connection and retry.')); document.head.append(s) });
  }

  // The page as the reader sees it: width and height after /Rotate, and where its corner sits in PDF space.
  function visualBox(page) {
    const box = page.getCropBox(), rot = turn(page.getRotation().angle);
    return {box, rot, W: rot % 180 ? box.height : box.width, H: rot % 180 ? box.width : box.height};
  }
  // A point measured on the upright page (origin bottom-left, y up) in PDF user space. Text drawn there with
  // angle + rot reads at `angle` on screen.
  function toUser(vx, vy, {box, rot}) {
    const {x, y, width: W, height: H} = box;
    if (rot === 90) return [x + W - vy, y + vx];
    if (rot === 180) return [x + W - vx, y + H - vy];
    if (rot === 270) return [x + vy, y + H - vx];
    return [x + vx, y + vy];
  }

  /* ---------- the page grid ---------- */

  const items = () => grid.sections.flatMap(s => s.items);
  const included = () => grid.sections.filter(s => !host.leftOut().has(s.file));
  const visualSize = it => it.rot % 180 ? [it.h, it.w] : [it.w, it.h];
  const label = it => it.blank ? 'Blank page' : 'Page ' + (it.index + 1);
  // From the keyboard, the focused page unless it is part of the selection.
  const targets = key => { const sel = items().filter(it => grid.selected.has(it.id)); return sel.length && !(key && grid.focus != null && !grid.selected.has(grid.focus)) ? sel : items().filter(it => it.id === grid.focus) };

  function newGrid(name, panel) {
    grid = {name, panel, sections: [], selected: new Set(), anchor: null, focus: null, splits: new Set(), size: matchMedia('(max-width: 640px)').matches ? 88 : 140, error: '', fieldErrors: {}, last: {}, ready: Promise.resolve(), view: null, fresh: true};
    const add = html => panel.querySelector('.process').insertAdjacentHTML('beforebegin', html);
    if (name === 'Split PDF') {
      add('<label>Output <select id="splitMode"><option value="selected">One PDF of the selected pages</option><option value="parts">A PDF for each part (ZIP)</option><option value="each">Every page as its own PDF (ZIP)</option></select></label><label id="splitAfterLabel" hidden>Split after pages <input id="splitAfter" placeholder="2, 5" aria-describedby="ptGridHint"></label>');
      byId('range').setAttribute('aria-describedby', 'ptGridHint');
    }
    if (name === 'Merge PDFs') byId('fileList').nextElementSibling.textContent = 'Include or leave out each file here. Use Add files to add more.';
    if (name === 'Organize pages') byId('rotateBy').add(Object.assign(new Option('Mixed, set on the pages', 'mixed'), {hidden: true}));
    const hints = {
      'Organize pages': 'Drag pages into order in the preview, or select one and press Alt+arrow keys. Typing an order here updates the pages; "blank" adds an empty page.',
      'Remove pages': 'Select pages in the preview and press Remove (or Delete), or type their numbers here.',
      'Split PDF': 'Tick pages in the preview to keep them, or choose “A PDF for each part” and click between pages to split.',
      'Merge PDFs': 'Drag pages within or between files in the preview. Move whole files with their arrows.'
    };
    add(`<small id="ptGridHint">${hints[name]} Shift-click or Ctrl-click selects several pages.</small>`);
    on(panel, 'input', onField);
    on(panel, 'change', e => { if (e.target.closest('#fileList')) grid.render?.() });
  }

  async function prepareGrid() {
    const g = grid, list = host.files();
    for (const s of g.sections) if (!list.includes(s.file)) s.doc?.destroy().catch(() => {});
    g.sections = list.map(file => g.sections.find(s => s.file === file) || {file, items: [], doc: null, load: null});
    g.ready = Promise.all(g.sections.map(loadSection)).then(() => {
      if (grid !== g) return;
      g.error = '';
      if (g.fresh) { g.fresh = false; for (const id of fieldIds()) if (byId(id)?.value.trim() || id === 'rotateBy') applyField(id, true) }
      g.focus ??= items()[0]?.id ?? null;
    }, e => { if (grid === g) g.error = e.name === 'PasswordException' ? 'This PDF is password-protected. Use Unlock PDF with its password first, then try again.' : 'Could not read this PDF. ' + e.message });
    help(g.name === 'Merge PDFs' ? 'Drag pages to reorder them, within or between files.' : 'Drag pages to reorder them. Select pages to rotate, remove or duplicate them.');
    await host.open(null, {mount: scroller => mountGrid(scroller, g)});
  }

  function loadSection(s) {
    return s.load ||= (async () => {
      const doc = await pdfjsLib.getDocument({data: await s.file.arrayBuffer(), isEvalSupported: false}).promise;
      s.doc = doc;
      const pages = await Promise.all(Array.from({length: doc.numPages}, (_, i) => doc.getPage(i + 1)));
      s.items = pages.map((p, i) => { const v = p.getViewport({scale: 1}); return {id: ++uid, file: s.file, index: i, w: v.width, h: v.height, rot: 0, deleted: false} });
    })();
  }

  function mountGrid(scroller, g) {
    let gone = false, drag = null, scrollFrame = 0;
    const root = document.createElement('div');
    root.className = 'pt-root';
    root.innerHTML = '<div class="pt-bar" role="toolbar" aria-label="Page actions" aria-controls="ptGrid">' +
      '<button type="button" data-act="all">Select all</button><button type="button" data-act="left" aria-keyshortcuts="Shift+R">⟲ Rotate left</button><button type="button" data-act="right" aria-keyshortcuts="R">⟳ Rotate right</button>' +
      `<button type="button" data-act="delete" aria-keyshortcuts="Delete">${g.name === 'Remove pages' ? 'Remove' : 'Delete'}</button><button type="button" data-act="duplicate">Duplicate</button><button type="button" data-act="blank">Insert blank</button>` +
      (g.name === 'Split PDF' ? '<button type="button" data-act="split" aria-keyshortcuts="S" hidden>Split after</button>' : '') +
      '<label class="pt-zoom">Size <input type="range" min="80" max="260" step="10" aria-label="Thumbnail size"></label><span class="pt-count" aria-live="polite"></span></div>' +
      '<p class="pt-error" role="alert" hidden></p><div class="pt-grid" id="ptGrid" role="listbox" aria-multiselectable="true" aria-label="Pages. Arrow keys move between pages, Space selects, Alt+arrow keys move the selected pages, R rotates, Delete removes." aria-describedby="ptLive"></div><p class="pt-live" id="ptLive" aria-live="polite"></p>';
    scroller.replaceChildren(root);
    const list = root.querySelector('.pt-grid'), bar = root.querySelector('.pt-bar'), zoom = bar.querySelector('input'), live = root.querySelector('.pt-live');
    const thumbs = new Map(), visible = new Set(), queue = [];
    let drawing = 0;
    zoom.value = g.size;
    root.style.setProperty('--pt-size', g.size + 'px');

    const watcher = new IntersectionObserver(entries => {
      for (const e of entries) {
        const t = e.target;
        if (e.isIntersecting) { visible.add(t); enqueue(t) } else { visible.delete(t); release(t) }
      }
    }, {root: scroller, rootMargin: '300px 0px'});

    function release(t) { t._task?.cancel(); t._key = null; const c = t.querySelector('canvas'); if (c) { c.width = c.height = 0; c.remove() } }
    function enqueue(t) { if (!queue.includes(t)) queue.push(t); pump() }
    async function pump() {
      while (drawing < 3 && queue.length && !gone) {
        const t = queue.shift();
        if (!visible.has(t)) continue;
        drawing++;
        drawThumb(t).finally(() => { drawing--; pump() });
      }
    }
    async function drawThumb(t) {
      const it = t._item, s = g.sections.find(x => x.file === it.file);
      if (it.blank || !s?.doc) return;
      const paper = t.querySelector('.pt-paper'), cssW = parseFloat(paper.style.width), dpr = devicePixelRatio || 1, key = [cssW, dpr, it.rot].join();
      if (t._key === key) return;
      t._key = key;
      const page = await s.doc.getPage(it.index + 1);
      if (gone || t._key !== key) return;
      const rotation = turn(page.rotate + it.rot), base = page.getViewport({scale: 1, rotation});
      const scale = Math.min(cssW * dpr / base.width, Math.sqrt(MAX_THUMB_PIXELS / (base.width * base.height)));
      const viewport = page.getViewport({scale, rotation}), canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height);
      canvas.setAttribute('aria-hidden', 'true');
      t._task = page.render({canvasContext: canvas.getContext('2d', {alpha: false}), viewport});
      try { await t._task.promise } catch { canvas.width = canvas.height = 0; return }
      if (gone || t._key !== key) { canvas.width = canvas.height = 0; return }
      const old = paper.querySelector('canvas');
      if (old) { old.replaceWith(canvas); old.width = old.height = 0 } else paper.prepend(canvas);
    }

    function thumbFor(it) {
      let t = thumbs.get(it.id);
      if (!t) {
        t = document.createElement('div');
        t.className = 'pt-thumb';
        t.setAttribute('role', 'option');
        t.dataset.id = it.id;
        t.innerHTML = '<div class="pt-frame"><div class="pt-paper"></div></div><span class="pt-check" aria-hidden="true"></span><span class="pt-acts" aria-hidden="true"><button type="button" tabindex="-1" data-act="left" title="Rotate left">⟲</button><button type="button" tabindex="-1" data-act="right" title="Rotate right">⟳</button><button type="button" tabindex="-1" data-act="delete" title="Delete or restore">×</button></span><span class="pt-label"><b></b><small></small></span>';
        thumbs.set(it.id, t);
        watcher.observe(t);
      }
      t._item = it;
      return t;
    }

    function render() {
      if (gone) return;
      const err = root.querySelector('.pt-error');
      err.hidden = !g.error; err.textContent = g.error;
      const hadFocus = list.contains(document.activeElement) ? document.activeElement : null, all = items(), skipped = host.leftOut();
      const mode = byId('splitMode')?.value, parts = mode === 'parts', keep = new Set(all.map(it => it.id));
      const S = g.size, frameH = Math.round(S * 1.32), nodes = [];
      let pos = 0, part = 1;
      g.sections.forEach((s, si) => {
        const box = document.createElement('div');
        box.className = 'pt-section';
        box.dataset.section = si;
        box.setAttribute('role', 'group');
        if (g.name === 'Merge PDFs') {
          const out = skipped.has(s.file);
          box.classList.toggle('is-skipped', out);
          box.setAttribute('aria-label', `File ${si + 1}: ${s.file.name}`);
          const head = document.createElement('div');
          head.className = 'pt-file';
          head.innerHTML = `<b></b><span>${s.items.length} page${s.items.length === 1 ? '' : 's'}${out ? ' · left out' : ''}</span><button type="button" data-file="${si}" data-dir="-1" aria-label="Move file earlier" ${si ? '' : 'disabled'}>↑</button><button type="button" data-file="${si}" data-dir="1" aria-label="Move file later" ${si < g.sections.length - 1 ? '' : 'disabled'}>↓</button>`;
          head.querySelector('b').textContent = `${si + 1}. ${s.file.name}`;
          box.append(head);
        } else box.setAttribute('aria-label', s.file.name);
        const row = document.createElement('div');
        row.className = 'pt-pages';
        s.items.forEach(it => {
          const t = thumbFor(it), [vw, vh] = visualSize(it), k = Math.min(S / vw, frameH / vh), selected = g.selected.has(it.id);
          if (!it.deleted && !(g.name === 'Merge PDFs' && skipped.has(s.file))) pos++;
          const paper = t.querySelector('.pt-paper'), w = Math.round(vw * k), h = Math.round(vh * k);
          if (paper.style.width !== w + 'px' || paper.style.height !== h + 'px') { paper.style.width = w + 'px'; paper.style.height = h + 'px'; if (visible.has(t)) enqueue(t) }
          if (t._key && !t._key.endsWith(',' + it.rot)) enqueue(t);
          t.style.setProperty('--pt-frame', frameH + 'px');
          t.classList.toggle('is-selected', selected);
          t.classList.toggle('is-deleted', it.deleted);
          t.classList.toggle('is-blank', !!it.blank);
          t.classList.toggle('is-focus', g.focus === it.id);
          t.classList.toggle('part-even', parts && part % 2 === 0);
          t.setAttribute('aria-selected', String(selected));
          t.tabIndex = g.focus === it.id ? 0 : -1;
          const moved = it.blank || it.index !== pos - 1 || g.name === 'Merge PDFs';
          t.querySelector('.pt-label b').textContent = it.deleted ? (g.name === 'Remove pages' ? 'Removed' : 'Deleted') : String(pos);
          t.querySelector('.pt-label small').textContent = [moved || it.deleted ? label(it) : '', it.rot ? `${it.rot}°` : '', parts && !it.deleted ? `part ${part}` : ''].filter(Boolean).join(' · ');
          t.setAttribute('aria-label', `${label(it)}${g.name === 'Merge PDFs' ? ' of ' + it.file.name : ''}${it.deleted ? ', deleted' : `, position ${pos}`}${it.rot ? `, rotated ${it.rot}°` : ''}${parts && !it.deleted ? `, part ${part}` : ''}`);
          row.append(t);
          if (parts && it !== all[all.length - 1]) {
            const gap = document.createElement('button');
            gap.type = 'button'; gap.className = 'pt-gap'; gap.tabIndex = -1; gap.dataset.after = it.id;
            gap.setAttribute('aria-hidden', 'true');
            gap.title = g.splits.has(it.id) ? 'Join here' : 'Split here';
            gap.classList.toggle('is-on', g.splits.has(it.id));
            row.append(gap);
            if (g.splits.has(it.id) && !it.deleted) part++;
          }
        });
        box.append(row);
        nodes.push(box);
      });
      list.replaceChildren(...nodes);
      for (const [id, t] of thumbs) if (!keep.has(id)) { watcher.unobserve(t); visible.delete(t); release(t); thumbs.delete(id) }
      const sel = all.filter(it => g.selected.has(it.id)).length, gone_ = all.filter(it => it.deleted).length, kept = all.length - gone_;
      bar.querySelector('.pt-count').textContent = `${kept} page${kept === 1 ? '' : 's'}${sel ? ` · ${sel} selected` : ''}${gone_ ? ` · ${gone_} ${g.name === 'Remove pages' ? 'removed' : 'deleted'}` : ''}${parts ? ` · ${part} part${part === 1 ? '' : 's'}` : ''}`;
      const split = bar.querySelector('[data-act=split]');
      if (split) split.hidden = !parts;
      bar.querySelector('[data-act=delete]').textContent = targets().length && targets().every(it => it.deleted) ? 'Restore' : g.name === 'Remove pages' ? 'Remove' : 'Delete';
      if (hadFocus && list.contains(hadFocus)) hadFocus.focus({preventScroll: true});
    }

    // Every change made on the grid: redraw, copy it into the typed fields, and tell the workspace there is an edit.
    function changed(message) {
      render();
      writeFields();
      if (message) live.textContent = message;
      root.dispatchEvent(new Event('input', {bubbles: true}));
    }
    g.changed = changed;
    g.render = render;

    function act(name, key) {
      const t = targets(key);
      if (name === 'all') { const every = items(); g.selected = new Set(g.selected.size === every.length ? [] : every.map(it => it.id)); return changed(g.selected.size ? 'All pages selected.' : 'Selection cleared.') }
      if (name === 'blank') {
        const after = t[t.length - 1] || items()[items().length - 1], s = g.sections.find(x => x.items.includes(after)) || g.sections[0];
        if (!s) return;
        const [w, h] = after ? visualSize(after) : A4, blank = {id: ++uid, file: s.file, index: -1, blank: true, w, h, rot: 0, deleted: false};
        s.items.splice(after ? s.items.indexOf(after) + 1 : s.items.length, 0, blank);
        g.focus = blank.id; g.selected = new Set([blank.id]); g.anchor = blank.id;
        return changed('Blank page inserted.');
      }
      if (!t.length) return live.textContent = 'Select a page first.';
      if (name === 'left' || name === 'right') { t.forEach(it => it.rot = turn(it.rot + (name === 'left' ? -90 : 90))); return changed(`${t.length === 1 ? label(t[0]) : t.length + ' pages'} rotated ${name}.`) }
      if (name === 'delete') { const restore = t.every(it => it.deleted); t.forEach(it => it.deleted = !restore); return changed(`${t.length === 1 ? label(t[0]) : t.length + ' pages'} ${restore ? 'restored' : 'deleted'}.`) }
      if (name === 'duplicate') {
        const copies = t.map(it => { const s = g.sections.find(x => x.items.includes(it)), copy = {...it, id: ++uid}; s.items.splice(s.items.indexOf(it) + 1, 0, copy); return copy });
        g.selected = new Set(copies.map(c => c.id)); g.focus = copies[0].id;
        return changed(`${copies.length} page${copies.length === 1 ? '' : 's'} duplicated.`);
      }
      if (name === 'split') { const on = !t.every(it => g.splits.has(it.id)); t.forEach(it => g.splits[on ? 'add' : 'delete'](it.id)); return changed(on ? 'Split point added.' : 'Split point removed.') }
    }
    bar.addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b) act(b.dataset.act) });
    zoom.addEventListener('input', e => { e.stopPropagation(); g.size = +zoom.value; root.style.setProperty('--pt-size', g.size + 'px'); render() });

    // Moves pages, keeping their order, to just before `before` (an item) or to the end of `section`.
    function moveTo(moving, before, section) {
      if (before && moving.includes(before)) return false;
      for (const s of g.sections) s.items = s.items.filter(it => !moving.includes(it));
      const s = before ? g.sections.find(x => x.items.includes(before)) : section;
      s.items.splice(before ? s.items.indexOf(before) : s.items.length, 0, ...moving);
      return true;
    }
    // One step left or right through the whole list; a page that passes the end of a file joins the next file.
    function nudge(dir, steps = 1) {
      const moving = targets(true);
      if (!moving.length) return;
      const ids = new Set(moving.map(it => it.id));
      for (let n = 0; n < steps; n++) {
        const tokens = g.sections.flatMap(s => [{section: s}, ...s.items]);
        const at = tokens.map((t, i) => ids.has(t.id) ? i : -1).filter(i => i >= 0);
        if (dir > 0 ? at[at.length - 1] === tokens.length - 1 : at[0] === 1) break;
        for (const i of dir > 0 ? at.reverse() : at) [tokens[i], tokens[i + dir]] = [tokens[i + dir], tokens[i]];
        let s = null;
        for (const t of tokens) if (t.section) { s = t.section; s.items = [] } else s.items.push(t);
      }
      const all = items(), first = all.findIndex(it => ids.has(it.id));
      changed(`${moving.length === 1 ? label(moving[0]) : moving.length + ' pages'} moved to position ${first + 1} of ${all.length}.`);
    }

    // Pages per row, read from the layout, so Up and Down move by one row.
    function columns() {
      const row = thumbs.get(g.focus)?.parentElement, cells = row ? [...row.querySelectorAll('.pt-thumb')] : [];
      return Math.max(1, cells.filter(c => Math.abs(c.offsetTop - cells[0].offsetTop) < 2).length);
    }
    function focusItem(it, extend) {
      if (!it) return;
      g.focus = it.id;
      if (extend) selectRange(it); else if (extend === false) { g.selected = new Set([it.id]); g.anchor = it.id }
      render();
      const t = thumbs.get(it.id);
      t?.focus({preventScroll: true});
      t?.scrollIntoView({block: 'nearest'});
      if (extend !== undefined) writeFields();
    }
    function selectRange(it, add) {
      const all = items(), a = all.findIndex(x => x.id === g.anchor), b = all.indexOf(it);
      if (a < 0) { g.selected = new Set([it.id]); g.anchor = it.id; return }
      const range = all.slice(Math.min(a, b), Math.max(a, b) + 1).map(x => x.id);
      g.selected = new Set(add ? [...g.selected, ...range] : range);
    }

    list.addEventListener('keydown', e => {
      const all = items(), i = all.findIndex(it => it.id === g.focus), key = e.key;
      if (!all.length) return;
      const arrows = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns(), ArrowDown: columns()};
      if (key in arrows && e.altKey) { e.preventDefault(); nudge(Math.sign(arrows[key]), Math.abs(arrows[key])); return }
      if (key in arrows || key === 'Home' || key === 'End') {
        e.preventDefault();
        const next = key === 'Home' ? 0 : key === 'End' ? all.length - 1 : Math.min(all.length - 1, Math.max(0, i + arrows[key]));
        focusItem(all[next], e.shiftKey ? true : e.ctrlKey || e.metaKey ? undefined : false); // selection follows focus; Ctrl moves focus only
        return;
      }
      const it = all[i];
      if (!it) return;
      if (key === ' ' || key === 'Enter') {
        e.preventDefault();
        if (key === 'Enter' && !e.ctrlKey) g.selected = new Set([it.id]); else g.selected[g.selected.has(it.id) ? 'delete' : 'add'](it.id);
        g.anchor = it.id;
        changed(`${label(it)} ${g.selected.has(it.id) ? 'selected' : 'not selected'}.`);
      } else if (key === 'Delete' || key === 'Backspace') { e.preventDefault(); act('delete', true) }
      else if (key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); act(e.shiftKey ? 'left' : 'right', true) }
      else if (key.toLowerCase() === 's' && !e.ctrlKey && byId('splitMode')?.value === 'parts') { e.preventDefault(); act('split', true) }
      else if (key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); g.selected = new Set(all.map(x => x.id)); changed('All pages selected.') }
      else if (key === 'Escape' && g.selected.size) { e.preventDefault(); g.selected.clear(); changed('Selection cleared.') }
    });
    list.addEventListener('focusin', e => { const t = e.target.closest('.pt-thumb'); if (t && g.focus !== +t.dataset.id) { g.focus = +t.dataset.id; render() } });

    // Pointer: click selects, drag moves. A mouse drags after a few pixels; touch drags after a short press so swipes still scroll.
    list.addEventListener('pointerdown', e => {
      if (e.button) return;
      const file = e.target.closest('[data-file]');
      if (file) return;
      const gap = e.target.closest('.pt-gap'), t = e.target.closest('.pt-thumb');
      if (gap) { const id = +gap.dataset.after; g.splits[g.splits.has(id) ? 'delete' : 'add'](id); changed(g.splits.has(id) ? 'Split point added.' : 'Split point removed.'); return }
      if (!t) return;
      drag = {t, id: +t.dataset.id, x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch', active: false, pointer: e.pointerId, button: e.target.closest('[data-act]'), check: e.target.closest('.pt-check')};
      if (drag.touch) drag.timer = setTimeout(() => { if (drag && !drag.moved) startDrag(e) }, 280);
    });
    function startDrag(e) {
      const it = items().find(x => x.id === drag.id);
      if (!it) return;
      if (!g.selected.has(it.id)) { g.selected = new Set([it.id]); g.anchor = it.id }
      g.focus = it.id;
      drag.active = true;
      drag.moving = items().filter(x => g.selected.has(x.id));
      try { list.setPointerCapture(drag.pointer) } catch {}
      const ghost = drag.ghost = document.createElement('div'), src = drag.t.querySelector('canvas');
      ghost.className = 'pt-ghost';
      if (src) { const c = document.createElement('canvas'); c.width = src.width; c.height = src.height; c.getContext('2d').drawImage(src, 0, 0); c.style.width = Math.min(90, g.size * .7) + 'px'; ghost.append(c) }
      if (drag.moving.length > 1) ghost.insertAdjacentHTML('beforeend', `<span>${drag.moving.length}</span>`);
      document.body.append(ghost);
      root.classList.add('is-dragging');
      navigator.vibrate?.(10);
      render();
      moveGhost(e);
    }
    function dropTarget(x, y) {
      const hit = document.elementFromPoint(x, y), t = hit?.closest('.pt-thumb');
      if (t && list.contains(t)) { const r = t.getBoundingClientRect(), it = t._item; if (x < r.left + r.width / 2) return {before: it, mark: t, side: 'before'}; const s = g.sections.find(z => z.items.includes(it)), next = s.items[s.items.indexOf(it) + 1]; return {before: next, section: s, mark: t, side: 'after'} }
      const box = hit?.closest('.pt-section');
      if (box && list.contains(box)) return {section: g.sections[+box.dataset.section], mark: box, side: 'end'};
      return null;
    }
    function moveGhost(e) {
      drag.ghost.style.transform = `translate(${e.clientX + 12}px,${e.clientY + 12}px)`;
      list.querySelectorAll('.drop-before,.drop-after,.drop-end').forEach(x => x.classList.remove('drop-before', 'drop-after', 'drop-end'));
      drag.target = dropTarget(e.clientX, e.clientY);
      drag.target?.mark.classList.add('drop-' + drag.target.side);
      const r = scroller.getBoundingClientRect();
      drag.scroll = e.clientY < r.top + 48 ? -14 : e.clientY > r.bottom - 48 ? 14 : 0;
      if (drag.scroll && !scrollFrame) scrollFrame = requestAnimationFrame(function tick() { if (!drag?.scroll) { scrollFrame = 0; return } scroller.scrollTop += drag.scroll; scrollFrame = requestAnimationFrame(tick) });
    }
    list.addEventListener('pointermove', e => {
      if (!drag || e.pointerId !== drag.pointer) return;
      const far = Math.hypot(e.clientX - drag.x, e.clientY - drag.y);
      if (!drag.active) { if (far > (drag.touch ? 10 : 6)) { drag.moved = true; clearTimeout(drag.timer); if (drag.touch) drag = null; else if (!drag.button) startDrag(e) } return }
      e.preventDefault();
      moveGhost(e);
    });
    function endDrag(e, cancel) {
      if (!drag) return;
      const d = drag;
      drag = null;
      clearTimeout(d.timer);
      if (!d.active) {
        if (cancel || d.moved) return;
        if (d.button) { const it = items().find(x => x.id === d.id); g.selected = new Set([it.id]); g.focus = it.id; g.anchor = it.id; act(d.button.dataset.act); return }
        const it = items().find(x => x.id === d.id);
        if (e.shiftKey) selectRange(it, e.ctrlKey || e.metaKey);
        else if (e.ctrlKey || e.metaKey || d.check) { g.selected[g.selected.has(it.id) ? 'delete' : 'add'](it.id); g.anchor = it.id } // on touch the check circle adds pages; a plain tap replaces the selection
        else { g.selected = new Set([it.id]); g.anchor = it.id }
        g.focus = it.id;
        changed();
        thumbs.get(it.id)?.focus({preventScroll: true});
        return;
      }
      d.ghost.remove();
      root.classList.remove('is-dragging');
      list.querySelectorAll('.drop-before,.drop-after,.drop-end').forEach(x => x.classList.remove('drop-before', 'drop-after', 'drop-end'));
      const target = cancel ? null : d.target;
      if (target && moveTo(d.moving, target.before, target.section)) {
        const all = items();
        changed(`${d.moving.length === 1 ? label(d.moving[0]) : d.moving.length + ' pages'} moved to position ${all.indexOf(d.moving[0]) + 1}.`);
      } else render();
      thumbs.get(g.focus)?.focus({preventScroll: true});
    }
    list.addEventListener('pointerup', e => endDrag(e));
    list.addEventListener('pointercancel', e => endDrag(e, true));
    list.addEventListener('lostpointercapture', e => { if (drag?.active) endDrag(e, true) });
    list.addEventListener('touchmove', e => { if (drag?.active) e.preventDefault() }, {passive: false});
    list.addEventListener('contextmenu', e => { if (e.target.closest('.pt-thumb')) e.preventDefault() });
    list.addEventListener('click', e => {
      const b = e.target.closest('[data-file]');
      if (!b) return;
      const from = +b.dataset.file, to = from + +b.dataset.dir;
      host.moveFile(from, to);
      g.sections.splice(to, 0, ...g.sections.splice(from, 1));
      changed(`${g.sections[to].file.name} is now file ${to + 1}.`);
      list.querySelector(`[data-file="${to}"][data-dir="${b.dataset.dir}"]:not([disabled])`)?.focus() || list.querySelector(`[data-file="${to}"]:not([disabled])`)?.focus();
    });

    const ready = g.ready.then(() => { if (!gone) render() });
    return {
      ready,
      destroy() {
        gone = true;
        watcher.disconnect();
        cancelAnimationFrame(scrollFrame);
        drag?.ghost?.remove();
        drag = null;
        thumbs.forEach(release);
        scroller.replaceChildren();
        if (g.render === render) g.render = g.changed = null;
      }
    };
  }

  /* Typed fields: the accessible way in. They follow the grid, and typing in them updates the grid. */
  const fieldIds = () => ({
    'Organize pages': ['order', 'rotateBy', 'rotatePages'], 'Remove pages': ['range'], 'Split PDF': ['splitMode', 'range', 'splitAfter'], 'Merge PDFs': []
  })[grid.name];
  let writing = false;
  function onField(e) {
    if (writing || !grid || !fieldIds().includes(e.target.id)) return;
    if (e.target.id === 'splitMode') { byId('range').closest('label').hidden = e.target.value !== 'selected'; byId('splitAfterLabel').hidden = e.target.value !== 'parts' }
    if (!grid.sections.every(s => s.items.length) && grid.fresh) return; // applied once the pages are read
    applyField(e.target.id);
    grid.render?.();
  }
  function applyField(id, quiet) {
    const g = grid, el = byId(id), value = el.value, all = items(), count = g.sections[0]?.doc?.numPages || 0;
    g.last[id] = value;
    try {
      if (id === 'order' && value.trim()) {
        const used = new Set(), order = [];
        for (const part of value.split(',').map(x => x.trim()).filter(Boolean)) {
          if (/^blank$/i.test(part)) { let b = all.find(it => it.blank && !used.has(it)); if (!b) { const [w, h] = all[0] ? visualSize(all[0]) : A4; b = {id: ++uid, file: g.sections[0].file, index: -1, blank: true, w, h, rot: 0, deleted: false} } used.add(b); order.push(b); continue }
          for (const n of parsePages(part, count)) {
            let it = all.find(x => !x.blank && x.index === n && !used.has(x));
            if (!it) { const like = all.find(x => !x.blank && x.index === n); it = {...like, id: ++uid} }
            it.deleted = false; used.add(it); order.push(it);
          }
        }
        g.sections[0].items = [...order, ...all.filter(it => !used.has(it))];
      }
      if (id === 'rotateBy' || id === 'rotatePages') {
        const by = byId('rotateBy').value;
        if (by !== 'mixed') { const pages = pageSet(byId('rotatePages').value, count); all.forEach(it => it.rot = !it.blank && pages.has(it.index) ? +by : 0) }
        g.last.rotateBy = byId('rotateBy').value; g.last.rotatePages = byId('rotatePages').value;
      }
      if (id === 'range') {
        const pages = new Set(value.trim() ? parsePages(value, count) : []);
        if (g.name === 'Remove pages') all.forEach(it => { if (!it.blank) it.deleted = pages.has(it.index) });
        else g.selected = new Set(all.filter(it => !it.blank && pages.has(it.index)).map(it => it.id));
      }
      if (id === 'splitAfter') {
        const kept = all.filter(it => !it.deleted), at = value.trim() ? parsePages(value, kept.length) : [];
        g.splits = new Set(at.filter(i => i < kept.length - 1).map(i => kept[i].id));
      }
      delete g.fieldErrors[id];
      el.removeAttribute('aria-invalid');
    } catch (err) {
      g.fieldErrors[id] = err.message;
      el.setAttribute('aria-invalid', 'true');
      if (!quiet) say(err.message);
    }
  }
  function writeFields() {
    const g = grid, all = items(), kept = all.filter(it => !it.deleted), set = (id, value) => { const el = byId(id); if (!el || el.value === value) return; el.value = value; g.last[id] = value; delete g.fieldErrors[id]; el.removeAttribute('aria-invalid'); writing = true; el.dispatchEvent(new Event('input', {bubbles: true})); writing = false };
    if (g.name === 'Organize pages') {
      const real = all.filter(it => !it.blank), identity = kept.length === real.length && kept.every((it, i) => it.index === i);
      set('order', identity ? '' : rangeText(kept.map(it => it.blank ? null : it.index)));
      const turned = [...new Set(kept.filter(it => it.rot).map(it => it.rot))];
      if (turned.length > 1) { set('rotateBy', 'mixed'); set('rotatePages', '') }
      else {
        const by = turned[0] || 0, pages = [...new Set(kept.filter(it => it.rot && !it.blank).map(it => it.index))].sort((a, b) => a - b);
        set('rotateBy', String(by)); set('rotatePages', by && pages.length < real.length ? rangeText(pages) : '');
      }
    }
    if (g.name === 'Remove pages') set('range', rangeText([...new Set(all.filter(it => it.deleted && !it.blank).map(it => it.index))].sort((a, b) => a - b)));
    if (g.name === 'Split PDF') {
      if (byId('splitMode').value === 'selected') set('range', rangeText([...new Set(all.filter(it => g.selected.has(it.id) && !it.blank).map(it => it.index))].sort((a, b) => a - b)));
      set('splitAfter', kept.map((it, i) => g.splits.has(it.id) && i < kept.length - 1 ? i : -1).filter(i => i >= 0).map(i => i + 1).join(', '));
    }
  }

  // Writes the pages, in order and turned as shown. Pages from one file are copied together; repeats get a fresh copy.
  async function writePages(list, sources) {
    const {PDFDocument, degrees} = PDFLib, out = await PDFDocument.create(), copies = new Map();
    for (const [file, src] of sources) {
      const mine = list.filter(it => it.file === file && !it.blank), rounds = [];
      for (const it of mine) { let r = 0; while (rounds[r]?.has(it.index)) r++; (rounds[r] ||= new Map()).set(it.index, it) }
      for (const round of rounds) { const pages = await out.copyPages(src, [...round.keys()]); [...round.values()].forEach((it, i) => copies.set(it, pages[i])) }
    }
    for (const it of list) {
      if (it.blank) { out.addPage(visualSize(it)); continue }
      const p = copies.get(it);
      if (it.rot) p.setRotation(degrees(turn(p.getRotation().angle + it.rot)));
      out.addPage(p);
    }
    return out.save();
  }

  async function runGrid(name) {
    const g = grid, sources = new Map();
    for (const s of name === 'Merge PDFs' ? included() : g.sections) sources.set(s.file, await PDFLib.PDFDocument.load(await s.file.arrayBuffer()));
    let ready;
    do { ready = g.ready; await ready } while (ready !== g.ready);
    if (g.error) throw Error(g.error);
    if (g.fresh) { g.fresh = false; for (const id of fieldIds()) applyField(id, true) }
    for (const id of fieldIds()) if ((byId(id)?.value ?? '') !== (g.last[id] ?? '') && id !== 'splitMode') applyField(id, true);
    const bad = fieldIds().map(id => g.fieldErrors[id]).find(Boolean);
    if (bad) throw Error(bad);
    g.render?.();
    const live = (name === 'Merge PDFs' ? included() : g.sections).flatMap(s => s.items).filter(it => !it.deleted);
    const file0 = g.sections[0].file, zip = list => ShoshinImaging.makeZip(list);
    if (name === 'Split PDF') {
      const mode = byId('splitMode').value;
      if (mode !== 'selected') {
        if (host.applying()) throw Error('Apply to document keeps one PDF. Choose “One PDF of the selected pages”, or download the ZIP instead.');
        const parts = [[]];
        live.forEach((it, i) => { parts[parts.length - 1].push(it); if (mode === 'each' ? i < live.length - 1 : g.splits.has(it.id) && i < live.length - 1) parts.push([]) });
        if (parts.length < 2) throw Error(mode === 'each' ? 'This PDF has one page, so there is nothing to split.' : 'Click between two pages in the preview to split there, or type pages in Split after pages.');
        const files = [];
        let at = 0;
        for (const [k, part] of parts.entries()) {
          files.push({name: `${stem(file0)}-${mode === 'each' ? 'page' : 'part'}-${k + 1}.pdf`, data: await writePages(part, sources)});
          at += part.length;
          say(`Writing part ${k + 1} of ${parts.length}…`);
        }
        return {blob: zip(files), name: 'shoshin-parts.zip', done: `Done. ${files.length} PDFs, ${at} pages in all, in one ZIP.`};
      }
      const keep = live.filter(it => g.selected.has(it.id));
      if (!keep.length) throw Error('Choose at least one page to keep.');
      return {blob: pdfBlob(await writePages(keep, sources)), name: 'shoshin.pdf', done: `Done. ${keep.length} page${keep.length === 1 ? '' : 's'} kept.`};
    }
    if (!live.length) throw Error('Choose at least one page to keep.');
    const all = (name === 'Merge PDFs' ? included() : g.sections).flatMap(s => s.items);
    if (name === 'Remove pages' && live.length === all.length) throw Error('Select the pages to remove, or type their numbers.');
    if (name === 'Organize pages' && all.every((it, i) => !it.blank && !it.deleted && !it.rot && it.index === i)) throw Error('Enter a new page order or choose a rotation.');
    const data = await writePages(live, sources);
    return {blob: pdfBlob(data), name: name === 'Organize pages' ? 'shoshin-organized.pdf' : 'shoshin.pdf', done: `Done. ${live.length} page${live.length === 1 ? '' : 's'} in the order shown.`};
  }

  /* ---------- watermark and page numbers ---------- */

  const POS = ['Top left', 'Top centre', 'Top right', 'Middle left', 'Centre', 'Middle right', 'Bottom left', 'Bottom centre', 'Bottom right'];
  function stampControls(name, panel) {
    stamp = {name, panel, layers: new Map(), image: null, fonts: null, frame: 0};
    const html = name === 'Add watermark'
      ? '<label>Watermark <select id="wmKind"><option value="text">Text</option><option value="image">Image</option></select></label>' +
        '<label id="wmTextLabel">Text <input id="wmText" value="CONFIDENTIAL" maxlength="200"></label>' +
        '<label id="wmImageLabel" hidden>Image <input id="wmImage" type="file" accept="image/png,image/jpeg,image/webp"></label>' +
        '<label id="wmSizeLabel">Font size (pt) <input id="wmSize" type="number" min="6" max="400" value="60"></label>' +
        '<label id="wmWidthLabel" hidden>Image width (% of page) <input id="wmWidth" type="number" min="5" max="100" value="40"></label>' +
        '<label>Colour <input id="wmColor" type="color" value="#c8343e"></label>' +
        '<label>Opacity <span class="pt-range"><input id="wmOpacity" type="range" min="5" max="100" step="5" value="30"><output for="wmOpacity">30%</output></span></label>' +
        '<label>Rotation (degrees) <input id="wmRotate" type="number" min="-180" max="180" step="5" value="45"></label>' +
        '<fieldset class="pt-spot"><legend>Position</legend><div class="pt-spots">' + POS.map((p, i) => `<label title="${p}"><input type="radio" name="wmPos" value="${i}" aria-label="${p}"${i === 4 ? ' checked' : ''}><span></span></label>`).join('') + '</div><label class="pt-check-label"><input id="wmTile" type="checkbox"> Tile across the page</label></fieldset>' +
        '<label>Pages <input id="wmPages" placeholder="All pages"></label>' +
        '<label>Layer <select id="wmLayer"><option value="above">Above the content</option><option value="below">Below the content</option></select></label>' +
        '<small>Text uses Helvetica and stays selectable. Below the content hides behind white boxes and scanned pages, so use Above for scans.</small>'
      : '<label>Format <select id="pnFormat"><option value="{n}">1</option><option value="Page {n} of {total}">Page 1 of N</option><option value="{n}/{total}">1/N</option><option value="custom">Custom</option></select></label>' +
        '<label id="pnTemplateLabel" hidden>Template <input id="pnTemplate" value="Page {n}" aria-describedby="pnTemplateHelp"></label>' +
        '<label>Position <select id="pnPos"><option value="tl">Top left</option><option value="tc">Top centre</option><option value="tr">Top right</option><option value="bl">Bottom left</option><option value="bc" selected>Bottom centre</option><option value="br">Bottom right</option></select></label>' +
        '<label>Margin (pt) <input id="pnMargin" type="number" min="0" max="200" value="28"></label>' +
        '<label>Font size (pt) <input id="pnSize" type="number" min="5" max="72" value="11"></label>' +
        '<label>Start at <input id="pnStart" type="number" min="0" max="99999" value="1"></label>' +
        '<label>Pages <input id="pnPages" placeholder="All pages"></label>' +
        '<label class="pt-check-label"><input id="pnSkip" type="checkbox"> Skip the first page</label>' +
        '<small id="pnTemplateHelp">In a template, {n} is the page number and {total} the last number printed. Numbers use Helvetica and stay selectable.</small>';
    panel.querySelector('.process').insertAdjacentHTML('beforebegin', html + '<p class="pt-note" id="stampNote" role="status"></p>');
    on(panel, 'input', e => {
      if (e.target.id === 'wmKind') { const img = e.target.value === 'image'; byId('wmTextLabel').hidden = byId('wmSizeLabel').hidden = img; byId('wmImageLabel').hidden = byId('wmWidthLabel').hidden = !img }
      if (e.target.id === 'pnFormat') byId('pnTemplateLabel').hidden = e.target.value !== 'custom';
      if (e.target.id === 'wmOpacity') e.target.nextElementSibling.textContent = e.target.value + '%';
      scheduleStamps();
    });
    byId('wmImage')?.addEventListener('change', async e => {
      const file = e.target.files[0];
      stamp.image = null;
      if (!file) return scheduleStamps();
      try {
        const bitmap = await createImageBitmap(file), canvas = document.createElement('canvas');
        canvas.width = bitmap.width; canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        bitmap.close();
        const png = /png/.test(file.type), jpg = /jpe?g/.test(file.type), blob = png || jpg ? file : await new Promise(r => canvas.toBlob(r, 'image/png'));
        stamp.image = {bytes: new Uint8Array(await blob.arrayBuffer()), png: !jpg, w: canvas.width, h: canvas.height, url: canvas.toDataURL()};
        canvas.width = canvas.height = 0;
      } catch { byId('stampNote').textContent = 'This image could not be opened. Use a PNG or JPG.' }
      scheduleStamps();
    });
  }

  async function fonts() {
    if (!stamp.fonts) { const {PDFDocument, StandardFonts} = PDFLib, doc = await PDFDocument.create(); stamp.fonts = {bold: await doc.embedFont(StandardFonts.HelveticaBold), regular: await doc.embedFont(StandardFonts.Helvetica)} }
    return stamp.fonts;
  }
  // pdf-lib writes "?" for characters outside WinAnsi instead of throwing, so check each character against the font's set.
  const charsets = new WeakMap(), latin = (font, text) => { if (!charsets.has(font)) charsets.set(font, new Set(font.getCharacterSet())); const set = charsets.get(font); return [...text].every(ch => set.has(ch.codePointAt(0))) };
  const hex = value => { const n = parseInt(value.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255] };
  const num = (id, lo, hi, what) => { const v = +byId(id).value; if (!byId(id).value.trim() || !(v >= lo && v <= hi)) throw Error(`${what} must be between ${lo} and ${hi}.`); return v };

  // Reads the panel once. Throws a readable message for a value that cannot be used.
  async function stampSettings(count) {
    const {bold, regular} = await fonts();
    if (stamp.name === 'Add watermark') {
      const image = byId('wmKind').value === 'image', text = byId('wmText').value.trim();
      if (image && !stamp.image) throw Error('Choose an image for the watermark.');
      if (!image && !text) throw Error('Type the watermark text.');
      return {kind: 'watermark', image, text, font: bold, latin: image || latin(bold, text), size: image ? 0 : num('wmSize', 6, 400, 'Font size'), width: image ? num('wmWidth', 5, 100, 'Image width') : 0,
        color: byId('wmColor').value, opacity: +byId('wmOpacity').value / 100, angle: num('wmRotate', -180, 180, 'Rotation'), pos: +(document.querySelector('[name=wmPos]:checked')?.value ?? 4),
        tile: byId('wmTile').checked, below: byId('wmLayer').value === 'below', pages: pageSet(byId('wmPages').value, count)};
    }
    const format = byId('pnFormat').value, template = format === 'custom' ? byId('pnTemplate').value : format;
    if (!template.includes('{n}')) throw Error('Put {n} in the template where the number goes.');
    const chosen = [...pageSet(byId('pnPages').value, count)].sort((a, b) => a - b).filter(i => !(byId('pnSkip').checked && i === 0));
    const start = num('pnStart', 0, 99999, 'Start number'), order = new Map(chosen.map((p, k) => [p, start + k]));
    const s = {kind: 'numbers', template, font: regular, latin: true, size: num('pnSize', 5, 72, 'Font size'), margin: num('pnMargin', 0, 200, 'Margin'), pos: byId('pnPos').value, order, total: start + chosen.length - 1, color: '#000000', opacity: 1, angle: 0};
    if (!latin(regular, template.replace(/\{n\}|\{total\}/g, '0'))) throw Error('Page numbers use the standard PDF font, so the template can use Latin letters only.');
    return s;
  }

  // Marks for one upright page of W × H points. Each mark: text or image, an origin (bottom-left, y up), angle, w and h.
  function marksFor(s, index, W, H) {
    if (s.kind === 'numbers') {
      if (!s.order.has(index)) return [];
      const text = s.template.replace(/\{n\}/g, s.order.get(index)).replace(/\{total\}/g, s.total), w = s.font.widthOfTextAtSize(text, s.size), cap = s.size * .72;
      const x = s.pos[1] === 'l' ? s.margin : s.pos[1] === 'r' ? W - s.margin - w : (W - w) / 2, y = s.pos[0] === 't' ? H - s.margin - cap : s.margin;
      return [{text, x, y, angle: 0, w, h: s.size, size: s.size}];
    }
    if (!s.pages.has(index)) return [];
    let w, h, text = s.image ? null : s.text;
    if (s.image) { w = W * s.width / 100; h = w * stamp.image.h / stamp.image.w }
    else { w = s.latin ? s.font.widthOfTextAtSize(text, s.size) : measure(text, s.size); h = s.size * (s.latin ? .72 : 1.3) }
    const a = s.angle * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a), bw = Math.abs(w * c) + Math.abs(h * sn), bh = Math.abs(w * sn) + Math.abs(h * c), m = 36;
    let centres;
    if (s.tile) {
      const gx = bw + Math.max(24, bw * .35), gy = bh + Math.max(24, bh * .8);
      centres = [];
      for (let row = 0, y = H - gy / 2; y > -gy / 2 && centres.length < 400; row++, y -= gy) for (let x = row % 2 ? gx : gx / 2; x < W + gx / 2 && centres.length < 400; x += gx) centres.push([x, y]);
    } else {
      const col = s.pos % 3, row = Math.floor(s.pos / 3), fit = (lo, hi, mid) => hi < lo ? mid : null;
      const cx = fit(m + bw / 2, W - m - bw / 2, W / 2) ?? [m + bw / 2, W / 2, W - m - bw / 2][col], cy = fit(m + bh / 2, H - m - bh / 2, H / 2) ?? [H - m - bh / 2, H / 2, m + bh / 2][row];
      centres = [[cx, cy]];
    }
    // Rotation turns about the origin, so step back from the centre by half the mark, turned.
    return centres.map(([cx, cy]) => ({text, image: !!s.image, x: cx - (w / 2 * c - h / 2 * sn), y: cy - (w / 2 * sn + h / 2 * c), angle: s.angle, w, h, size: s.size}));
  }
  let measurer;
  function measure(text, size) { measurer ||= document.createElement('canvas').getContext('2d'); measurer.font = `bold ${size}px Arial,sans-serif`; return measurer.measureText(text).width }

  async function prepareStamp() {
    const s = stamp, file = host.files()[0];
    help(s.name === 'Add watermark' ? 'The preview shows the watermark on every page it will be added to.' : 'The preview shows each page number where it will be printed.');
    try {
      const doc = await pdfjsLib.getDocument({data: await file.arrayBuffer(), isEvalSupported: false}).promise;
      if (stamp !== s || host.files()[0] !== file) return doc.destroy();
      s.layers.clear();
      s.count = doc.numPages;
      await host.open(doc, {own: true, decorate: (slot, n, view) => { const layer = document.createElement('div'); layer.className = 'page-layer pt-stamp-layer'; slot.append(layer); s.layers.set(n, {layer, view}) }});
      drawStamps();
    } catch (e) { say(e.name === 'PasswordException' ? 'This PDF is password-protected. Use Unlock PDF with its password first, then try again.' : 'Could not preview this PDF. ' + e.message) }
  }
  function scheduleStamps() { if (stamp && !stamp.frame) stamp.frame = requestAnimationFrame(() => { stamp.frame = 0; drawStamps() }) }
  async function drawStamps() {
    const s = stamp;
    if (!s?.count) return;
    const note = byId('stampNote');
    let set;
    try { set = await stampSettings(s.count); if (note) note.textContent = set.kind === 'watermark' && !set.latin ? 'This text is outside the standard PDF font, so it will be added as a picture and will not be selectable.' : '' }
    catch (e) { if (note) note.textContent = e.message; s.layers.forEach(({layer}) => layer.replaceChildren()); return }
    if (stamp !== s) return;
    const NS = 'http://www.w3.org/2000/svg';
    for (const [n, {layer, view}] of s.layers) {
      const W = view.width, H = view.height, svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.setAttribute('aria-hidden', 'true');
      svg.classList.toggle('is-below', !!set.below);
      for (const m of marksFor(set, n - 1, W, H)) {
        const top = H - m.y, node = document.createElementNS(NS, m.image ? 'image' : 'text');
        if (m.image) { node.setAttribute('href', stamp.image.url); node.setAttribute('x', m.x); node.setAttribute('y', top - m.h); node.setAttribute('width', m.w); node.setAttribute('height', m.h); node.setAttribute('preserveAspectRatio', 'none') }
        else { node.textContent = m.text; node.setAttribute('x', m.x); node.setAttribute('y', set.kind === 'watermark' && !set.latin ? top - m.h * .25 : top); node.setAttribute('font-size', m.size); node.setAttribute('font-weight', set.kind === 'watermark' ? '700' : '400'); node.setAttribute('fill', set.color) }
        node.setAttribute('opacity', set.opacity);
        if (m.angle) node.setAttribute('transform', `rotate(${-m.angle} ${m.x} ${top})`);
        svg.append(node);
      }
      layer.replaceChildren(svg);
    }
  }

  async function runStamp(name) {
    const {PDFDocument, StandardFonts, rgb, degrees} = PDFLib, file = host.files()[0], doc = await PDFDocument.load(await file.arrayBuffer());
    const s = await stampSettings(doc.getPageCount());
    const font = s.image || !s.latin ? null : await doc.embedFont(s.kind === 'watermark' ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
    let picture = null;
    if (s.image) picture = stamp.image.png ? await doc.embedPng(stamp.image.bytes) : await doc.embedJpg(stamp.image.bytes);
    else if (!font) picture = await doc.embedPng(await textPicture(s.text, s.size, s.color));
    const color = rgb(...hex(s.color));
    let marked = 0;
    doc.getPages().forEach((page, i) => {
      const v = visualBox(page), marks = marksFor(s, i, v.W, v.H);
      if (!marks.length) return;
      marked++;
      for (const m of marks) {
        const [x, y] = toUser(m.x, m.y, v), rotate = degrees(m.angle + v.rot);
        if (font) page.drawText(m.text, {x, y, size: m.size, font, color, opacity: s.opacity, rotate});
        else page.drawImage(picture, {x, y, width: m.w, height: m.h, rotate, opacity: s.opacity});
      }
      if (s.below) { const list = page.node.Contents(), at = list.indexOf(page.contentStreamRef); if (at > 0) { list.remove(at); list.insert(0, page.contentStreamRef) } }
    });
    const data = await doc.save(), what = name === 'Add watermark' ? 'Watermark added' : 'Page numbers added';
    return {blob: pdfBlob(data), name: name === 'Add watermark' ? 'shoshin-watermarked.pdf' : 'shoshin-numbered.pdf', done: `Done. ${what} to ${marked} page${marked === 1 ? '' : 's'}.${font ? '' : s.image ? '' : ' The text is a picture, so it is not selectable.'}`};
  }
  function textPicture(text, size, color) {
    const k = 4, c = document.createElement('canvas'), ctx = c.getContext('2d'), font = `bold ${size * k}px Arial,sans-serif`;
    ctx.font = font; c.width = Math.ceil(ctx.measureText(text).width) + 2; c.height = Math.ceil(size * 1.3 * k);
    ctx.font = font; ctx.fillStyle = color; ctx.textBaseline = 'middle'; ctx.fillText(text, 1, c.height / 2);
    return new Promise(r => c.toBlob(async b => r(new Uint8Array(await b.arrayBuffer())), 'image/png'));
  }

  /* ---------- protect ---------- */

  function protectControls(panel) {
    panel.querySelector('#applyDocument')?.remove(); // an encrypted copy cannot be edited further here
    panel.querySelector('.process').insertAdjacentHTML('beforebegin',
      '<label>Password to open <input id="protUser" type="password" autocomplete="new-password" aria-describedby="protStrength"></label>' +
      '<label>Type it again <input id="protUser2" type="password" autocomplete="new-password"></label>' +
      '<p id="protStrength" class="pt-note" aria-live="polite"></p>' +
      '<label>Owner password (optional) <input id="protOwner" type="password" autocomplete="new-password" placeholder="Needed to change permissions"></label>' +
      '<fieldset class="pt-perms"><legend>People with the open password may</legend><label class="pt-check-label"><input id="permPrint" type="checkbox" checked> Print</label><label class="pt-check-label"><input id="permCopy" type="checkbox" checked> Copy text and images</label><label class="pt-check-label"><input id="permEdit" type="checkbox" checked> Edit, comment and fill forms</label></fieldset>' +
      '<small>Encrypted with AES-256, the strongest encryption PDFs support. <strong>A forgotten password cannot be recovered</strong>, by Shoshin or anyone else, so keep it somewhere safe. Most readers honour the permissions, but some apps ignore them.</small>');
    on(panel, 'input', e => { if (e.target.id === 'protUser') byId('protStrength').textContent = strength(e.target.value) });
  }
  function strength(p) {
    if (!p) return '';
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter(r => r.test(p)).length, common = /^(password|123456|qwerty|admin|letmein|welcome)/i.test(p);
    if (p.length < 8 || common) return 'Strength: weak. Use at least 8 characters; 12 or more is better.';
    if (p.length >= 14 || p.length >= 10 && kinds >= 3) return 'Strength: strong.';
    return 'Strength: fair. A longer password, or a mix of letters, numbers and symbols, is harder to guess.';
  }
  async function runProtect() {
    const user = byId('protUser').value, again = byId('protUser2').value;
    let owner = byId('protOwner').value;
    if (!user) throw Error('Enter a password to open the PDF.');
    if (user !== again) throw Error('The two passwords are different. Type the same password twice.');
    if (owner && owner === user) throw Error('Use a different owner password, or leave it empty.');
    const print = byId('permPrint').checked, copy = byId('permCopy').checked, edit = byId('permEdit').checked, limited = !print || !copy || !edit;
    // Without a separate owner password the open password unlocks every permission, so restrictions need one.
    if (limited && !owner) owner = [...crypto.getRandomValues(new Uint8Array(18))].map(b => b.toString(16).padStart(2, '0')).join('');
    const file = host.files()[0], doc = await PDFLib.PDFDocument.load(await file.arrayBuffer());
    doc.encrypt({algorithm: 'AES-256', userPassword: user, ownerPassword: owner || undefined, permissions: {printing: print ? 'highResolution' : false, copying: copy, modifying: edit, annotating: edit, fillingForms: edit, documentAssembly: edit, contentAccessibility: true}});
    const data = await doc.save();
    const note = limited ? (byId('protOwner').value ? ' Restrictions apply until someone opens it with the owner password.' : ' Restrictions are locked with a random owner password, so they cannot be lifted later.') : '';
    return {blob: pdfBlob(data), name: file.name.replace(/\.pdf$/i, '') + '-protected.pdf', done: `Done. Protected with AES-256.${note} Store the password safely: it cannot be recovered.`};
  }

  /* ---------- searchable OCR ---------- */

  function ocrControls(panel) {
    byId('ocrLang').closest('label').insertAdjacentHTML('afterend', '<label>Output <select id="ocrOut"><option value="text">Text to copy</option><option value="pdf">Searchable PDF</option></select></label>');
    const note = panel.querySelector('small');
    on(panel, 'input', e => { if (e.target.id === 'ocrOut') panel.querySelector('.process').textContent = e.target.value === 'pdf' ? 'Make searchable PDF' : 'Recognize text'; if (e.target.id === 'ocrOut' && note) note.textContent = e.target.value === 'pdf' ? 'Keeps every page as it is and adds hidden recognized text to scanned pages, so the PDF can be searched and its text selected.' : 'Reads selectable text directly and uses the chosen OCR language for scanned pages.' });
  }
  async function runSearchable() {
    const {PDFDocument, degrees} = PDFLib, file = host.files()[0], data = await file.arrayBuffer();
    const src = await PDFDocument.load(data.slice(0)), out = await PDFDocument.create();
    (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p));
    const doc = await pdfjsLib.getDocument({data, isEvalSupported: false}).promise, files = location.origin + '/vendor/tesseract-5.1.1';
    let worker, text = '', added = 0, n = 0;
    try {
      for (n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n), content = await page.getTextContent();
        let pageText = content.items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('').trim();
        if (!pageText) {
          say(`Reading page ${n} of ${doc.numPages}…`);
          if (!worker) {
            if (!window.Tesseract) await loadScript(files + '/tesseract.min.js');
            worker = await Tesseract.createWorker(byId('ocrLang').value, 1, {workerPath: files + '/worker.min.js', corePath: files, langPath: files,
              logger: m => { if (m.status === 'recognizing text') say(`Reading page ${n} of ${doc.numPages}… ${Math.round(m.progress * 100)}%`) }});
          }
          const vp = page.getViewport({scale: 2}), c = document.createElement('canvas');
          c.width = vp.width; c.height = vp.height;
          await page.render({canvasContext: c.getContext('2d'), viewport: vp}).promise;
          const result = (await worker.recognize(c, {pdfTitle: file.name, pdfTextOnly: true}, {text: true, pdf: true})).data;
          c.width = c.height = 0;
          pageText = result.text.trim();
          if (pageText) {
            const [layer] = await out.embedPdf(new Uint8Array(result.pdf)), target = out.getPage(n - 1), v = visualBox(target), [x, y] = toUser(0, 0, v);
            target.drawPage(layer, {x, y, xScale: v.W / layer.width, yScale: v.H / layer.height, rotate: degrees(v.rot)});
            added++;
          }
        }
        text += `--- Page ${n} ---\n${pageText}\n\n`;
      }
    } finally { if (worker) await worker.terminate(); doc.destroy() }
    const box = byId('textout');
    if (box) { box.value = text.trim() || 'No text detected.'; byId('textActions').hidden = false }
    if (!added) throw Error(text.trim() ? 'Every page already has selectable text, so this PDF is searchable as it is.' : 'No text was recognized. Check the OCR language and that the scan is sharp.');
    return {blob: pdfBlob(await out.save()), name: 'shoshin-searchable.pdf', done: `Done. Hidden text added to ${added} scanned page${added === 1 ? '' : 's'}; the pages look the same. Search the PDF to check names and numbers.`};
  }

  /* ---------- wiring for app.js ---------- */

  return {
    tools,
    init(h) { host = h },
    // Called after app.js builds a tool's panel.
    controls(name, panel) {
      for (const s of grid?.sections || []) s.doc?.destroy().catch(() => {});
      grid = stamp = null;
      handlers.length = 0;
      if (GRID.includes(name)) newGrid(name, panel);
      if (STAMPS.includes(name)) stampControls(name, panel);
      if (name === 'Protect PDF') protectControls(panel);
      if (name === 'Extract PDF text') ocrControls(panel);
      if (GRID.includes(name) || STAMPS.includes(name)) byId('signatureWorkspace').classList.add('is-editing');
    },
    // Called when files arrive. Returns true when this file shows its own page preview.
    prepares: name => GRID.includes(name) || STAMPS.includes(name),
    prepare(name) { if (GRID.includes(name) && grid) return prepareGrid(); if (STAMPS.includes(name) && stamp) return prepareStamp() },
    handles: name => tools.includes(name) || name === 'Extract PDF text' && byId('ocrOut')?.value === 'pdf',
    run(name) {
      if (GRID.includes(name)) return runGrid(name);
      if (STAMPS.includes(name)) return runStamp(name);
      if (name === 'Protect PDF') return runProtect();
      return runSearchable();
    },
    _test: {parsePages, rangeText, toUser}
  };
})();
