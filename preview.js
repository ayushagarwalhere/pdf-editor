/* Continuous PDF viewer. Every page gets a placeholder of its real shape; only pages near the visible area hold a canvas.
   Canvases are drawn at CSS width × devicePixelRatio, so text stays sharp on high-DPI screens. When a whole page would be
   too large for one canvas (deep zoom), the page keeps a capped canvas as a placeholder and the visible part is drawn
   again at full resolution, like the pdf.js viewer does. */
const MAX_CANVAS_PIXELS = Processing.pixels; // iOS Safari refuses larger canvases

// Mounts every page of a pdf.js document into `scroller` (an overflow:auto element). zoom 1 = fit the scroller's width.
// decorate(slot, pageNumber, viewportAtScale1) runs once per page, for overlays; they survive canvas release.
// Each slot carries --scale (CSS px per PDF point), so overlays can size text in PDF points.
function mountPdfPages(scroller, doc, {label = 'PDF page', onPage = () => {}, onZoom = () => {}, decorate, renderOptions = {}, buffer = '75%'} = {}) {
  const slots = [], sizes = [], live = new Map(), visible = new Set();
  let zoom = 1, current = 1, gone = false, frame = 0, timer = 0, detailTimer = 0, lastWidth = 0;
  const gap = () => parseFloat(getComputedStyle(scroller).paddingLeft) * 2 || 0;
  const cssWidth = () => Math.max(80, Math.floor((scroller.clientWidth - gap()) * zoom));
  const removeCanvas = canvas => { if (canvas) { canvas.width = canvas.height = 0; canvas.remove() } };

  async function draw(slot) {
    const width = cssWidth(), dpr = devicePixelRatio, had = live.get(slot);
    if (gone) return;
    if (had?.width === width && had.dpr === dpr) return drawDetail(slot);
    had?.task?.cancel();
    had?.detailTask?.cancel();
    const entry = {width, dpr};
    live.set(slot, entry);
    try {
      const page = await doc.getPage(+slot.dataset.page);
      if (live.get(slot) !== entry) return;
      const base = page.getViewport({scale: 1}), wanted = width * dpr / base.width;
      const scale = Math.min(wanted, Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)));
      entry.capped = scale < wanted * .99;
      const viewport = page.getViewport({scale});
      const canvas = document.createElement('canvas');
      canvas.className = 'page-bitmap';
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', label + ' ' + slot.dataset.page);
      entry.task = page.render({...renderOptions, viewport, canvasContext: canvas.getContext('2d', {alpha: false})});
      await entry.task.promise;
      if (live.get(slot) !== entry) { canvas.width = canvas.height = 0; return }
      const old = slot.querySelector('.page-bitmap');
      if (old) { old.replaceWith(canvas); old.width = old.height = 0 } else slot.prepend(canvas);
      if (!entry.capped) removeCanvas(slot.querySelector('.page-detail'));
      slot.classList.remove('is-error');
      if (entry.capped) drawDetail(slot);
    } catch (e) {
      if (live.get(slot) === entry && e?.name !== 'RenderingCancelledException') { live.delete(slot); slot.classList.add('is-error') }
    }
  }

  // Draws the visible part of a capped page at full resolution on a canvas placed over the placeholder.
  async function drawDetail(slot) {
    const entry = live.get(slot);
    if (!entry?.capped || gone) return;
    const view = scroller.getBoundingClientRect(), box = slot.getBoundingClientRect();
    const x0 = Math.max(0, Math.floor(Math.max(view.left, box.left) - box.left)), y0 = Math.max(0, Math.floor(Math.max(view.top, box.top) - box.top));
    const x1 = Math.min(box.width, Math.ceil(Math.min(view.right, box.right) - box.left)), y1 = Math.min(box.height, Math.ceil(Math.min(view.bottom, box.bottom) - box.top));
    entry.detailTask?.cancel();
    if (x1 <= x0 || y1 <= y0) return removeCanvas(slot.querySelector('.page-detail'));
    const w = x1 - x0, h = y1 - y0, dpr = Math.min(entry.dpr, Math.sqrt(MAX_CANVAS_PIXELS / (w * h)));
    const page = await doc.getPage(+slot.dataset.page);
    if (live.get(slot) !== entry) return;
    const base = page.getViewport({scale: 1}), viewport = page.getViewport({scale: box.width * dpr / base.width});
    const canvas = document.createElement('canvas'), task = {};
    canvas.className = 'page-detail';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    Object.assign(canvas.style, {left: x0 / box.width * 100 + '%', top: y0 / box.height * 100 + '%', width: w / box.width * 100 + '%', height: h / box.height * 100 + '%'});
    try {
      entry.detailTask = page.render({...renderOptions, viewport, transform: [1, 0, 0, 1, -x0 * dpr, -y0 * dpr], canvasContext: canvas.getContext('2d', {alpha: false})});
      task.self = entry.detailTask;
      await entry.detailTask.promise;
    } catch { canvas.width = canvas.height = 0; return }
    if (live.get(slot) !== entry || entry.detailTask !== task.self) { canvas.width = canvas.height = 0; return }
    const old = slot.querySelector('.page-detail');
    if (old) { old.replaceWith(canvas); old.width = old.height = 0 } else slot.querySelector('.page-bitmap')?.after(canvas);
  }

  function release(slot) {
    const entry = live.get(slot);
    if (!entry) return;
    entry.task?.cancel();
    entry.detailTask?.cancel();
    live.delete(slot);
    slot.querySelectorAll('.page-bitmap,.page-detail').forEach(removeCanvas);
    doc.getPage(+slot.dataset.page).then(page => page.cleanup(), () => {});
  }

  const watcher = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting) { visible.add(e.target); draw(e.target) }
      else { visible.delete(e.target); release(e.target) }
    }
  }, {root: scroller, rootMargin: buffer + ' 0px'});

  // Finds the page crossing 40% of the viewport height. Slots are stacked, so offsets only grow.
  function track() {
    frame = 0;
    const line = scroller.scrollTop + scroller.clientHeight * .4;
    let lo = 0, hi = slots.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (slots[mid].offsetTop <= line) lo = mid; else hi = mid - 1 }
    if (lo + 1 !== current) { current = lo + 1; onPage(current, slots.length) }
  }
  const onScroll = () => {
    frame ||= requestAnimationFrame(track);
    clearTimeout(detailTimer);
    detailTimer = setTimeout(() => visible.forEach(drawDetail), 100);
  };
  scroller.addEventListener('scroll', onScroll, {passive: true});

  // Keeps the same spot of the current page under the top edge while the width changes.
  function layout() {
    const width = cssWidth(), anchor = slots[current - 1];
    const fraction = anchor ? (scroller.scrollTop - anchor.offsetTop) / (anchor.offsetHeight || 1) : 0;
    const across = scroller.scrollWidth > scroller.clientWidth ? (scroller.scrollLeft + scroller.clientWidth / 2) / scroller.scrollWidth : .5;
    slots.forEach((slot, i) => { slot.style.width = width + 'px'; slot.style.setProperty('--scale', width / sizes[i].width) });
    if (anchor) scroller.scrollTop = anchor.offsetTop + fraction * anchor.offsetHeight;
    scroller.scrollLeft = across * scroller.scrollWidth - scroller.clientWidth / 2;
    clearTimeout(timer);
    timer = setTimeout(() => visible.forEach(draw), 120); // the stretched old bitmap shows only until this redraw
    onZoom(zoom, width / (sizes[0].width * 96 / 72));
  }
  const resized = new ResizeObserver(() => { if (scroller.clientWidth !== lastWidth) { lastWidth = scroller.clientWidth; layout() } });

  const onWheel = e => {
    if (!e.ctrlKey) return; // trackpad pinch arrives as ctrl+wheel
    e.preventDefault();
    api.setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  };
  scroller.addEventListener('wheel', onWheel, {passive: false});

  // Page sizes come first (no drawing), so every placeholder has its real shape and the scrollbar does not jump.
  const ready = Processing.sizes(doc).then(views => {
    if (gone) return;
    const frag = document.createDocumentFragment();
    views.forEach((view, i) => {
      const slot = document.createElement('div');
      slot.className = 'pdf-page';
      slot.dataset.page = i + 1;
      slot.style.aspectRatio = view.width + ' / ' + view.height;
      sizes.push(view);
      slots.push(slot);
      frag.append(slot);
      decorate?.(slot, i + 1, view);
    });
    scroller.replaceChildren(frag);
    lastWidth = scroller.clientWidth;
    layout();
    slots.forEach(slot => watcher.observe(slot));
    resized.observe(scroller);
    onPage(1, slots.length);
  });

  const api = {
    ready,
    get page() { return current },
    get count() { return slots.length },
    get zoom() { return zoom },
    slot: n => slots[n - 1],
    setZoom(value) { zoom = Math.min(5, Math.max(.25, value)); if (slots.length) layout() },
    goTo(n) {
      const slot = slots[Math.min(slots.length, Math.max(1, n)) - 1];
      if (!slot) return;
      scroller.scrollTop = slot.offsetTop - gap() / 2;
      current = +slot.dataset.page;
      onPage(current, slots.length);
    },
    destroy() {
      gone = true;
      watcher.disconnect();
      resized.disconnect();
      clearTimeout(timer);
      clearTimeout(detailTimer);
      cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('wheel', onWheel);
      slots.forEach(release);
      scroller.replaceChildren();
    }
  };
  return api;
}

// The original-file preview: one selected file at a time, PDF pages through mountPdfPages, images as <img>.
function createReader(isPdf, openImage) {
  const byId = id => document.getElementById(id);
  const host = byId('reader'), paper = byId('paper'), source = byId('sourceFile'), note = byId('previewNote');
  const jump = byId('pageJump'), count = byId('pageCount'), level = byId('zoomLevel'), fit = byId('zoom');
  let task, imageUrl, viewer, image, turn = 0, zoom = 1, ratio = 1; // ratio: shown percent per unit of fit-relative zoom
  const STEPS = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];

  function showZoom(value, actual) {
    zoom = value; if (value) ratio = actual / value;
    level.textContent = Math.round(actual * 100) + '%';
    fit.setAttribute('aria-pressed', String(Math.abs(value - 1) < .01));
    byId('zoomOut').disabled = value <= .25;
    byId('zoomIn').disabled = value >= 5;
  }
  function setZoom(value) {
    if (viewer) return viewer.setZoom(value);
    if (!image) return;
    zoom = Math.min(5, Math.max(.25, value));
    image.style.width = zoom * 100 + '%';
    image.style.maxWidth = zoom > 1 ? 'none' : '';
    showZoom(zoom, zoom);
  }
  // Steps land on round percentages of actual size, not multiples of the fit width.
  const step = dir => { const now = zoom * ratio * 100, next = dir > 0 ? STEPS.find(z => z > now + 1) : STEPS.filter(z => z < now - 1).pop(); if (next) setZoom(next / 100 / ratio) };

  const alternative = byId('pageText'), text = alternative.querySelector('div');
  let original, readVersion = 0;
  async function readPage() {
    const version = ++readVersion;
    text.textContent = '';
    if (!original || !alternative.open) return;
    try {
      const page = await original.getPage(viewer?.page || 1);
      const content = await page.getTextContent();
      if (version === readVersion) text.textContent = content.items.map(item=>item.str).join(' ').trim() || 'No selectable text. Use Extract PDF text for scans.';
    } catch {
      if (version === readVersion) text.textContent = 'Unable to read the text on this page.';
    }
  }
  alternative.ontoggle = readPage;
  function close() {
    original = null;
    alternative.hidden = true;
    alternative.open = false;
    readPage();
    turn++;
    viewer?.destroy();
    task?.destroy().catch(() => {});
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    task = imageUrl = viewer = image = null;
    zoom = 1;
    host.hidden = true;
    source.onchange = null;
    source.replaceChildren();
    paper.replaceChildren();
  }

  function onPage(n, total) {
    readPage();
    if (document.activeElement !== jump) jump.value = n;
    jump.max = total;
    count.textContent = '/ ' + total;
    byId('prev').disabled = n <= 1;
    byId('next').disabled = n >= total;
  }
  const go = n => viewer?.goTo(n);
  byId('next').onclick = () => go(viewer.page + 1);
  byId('prev').onclick = () => go(viewer.page - 1);
  jump.onchange = () => go(Math.round(+jump.value) || 1);
  jump.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); jump.onchange(); paper.focus({preventScroll: true}) } };
  byId('zoomIn').onclick = () => step(1);
  byId('zoomOut').onclick = () => step(-1);
  fit.onclick = () => setZoom(1);
  paper.addEventListener('keydown', e => {
    if (!viewer || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowRight' || e.key === 'n') { e.preventDefault(); go(viewer.page + 1) }
    if (e.key === 'ArrowLeft' || e.key === 'p') { e.preventDefault(); go(viewer.page - 1) }
  });
  document.addEventListener('keydown', e => {
    if (host.hidden || !(e.ctrlKey || e.metaKey) || e.altKey || e.target.closest('input,textarea,select,[contenteditable="true"]')) return;
    const key = e.key;
    if (key === '=' || key === '+') step(1);
    else if (key === '-') step(-1);
    else if (key === '0') setZoom(1);
    else return;
    e.preventDefault();
  });

  async function open(files, index = 0) {
    close();
    if (!files.length) return;
    const token = turn, file = files[index];
    host.hidden = false;
    files.forEach((f, i) => source.add(new Option(f.name, i)));
    source.hidden = files.length < 2;
    source.selectedIndex = index;
    source.onchange = () => open(files, source.selectedIndex);
    byId('pages').hidden = byId('zoomTools').hidden = true;
    note.textContent = 'Opening preview…';
    try {
      if (isPdf(file)) {
        const data = await file.arrayBuffer();
        if (turn !== token) return;
        task = Processing.pdf({data, isEvalSupported: false});
        const doc = await task.promise;
        if (turn !== token) return;
        original = doc;
        alternative.hidden = false;
        byId('pages').hidden = byId('zoomTools').hidden = false;
        viewer = mountPdfPages(paper, doc, {label: 'Original PDF page', onPage, onZoom: showZoom});
        await viewer.ready;
        if (turn === token) note.textContent = '';
      } else {
        const img = await openImage(file);
        if (turn !== token) return URL.revokeObjectURL(img.src);
        imageUrl = img.src;
        img.alt = file.name;
        image = img;
        byId('zoomTools').hidden = false;
        paper.replaceChildren(img);
        setZoom(1);
        note.textContent = '';
      }
    } catch (e) {
      if (turn === token) note.textContent = e.name === 'PasswordException'
        ? 'Password-protected PDF. Choose Unlock PDF and enter its password to save an unlocked copy.'
        : e.message?.startsWith('Too many pages') ? e.message : 'Preview unavailable. Check that the file opens on your device.';
    }
  }
  return {open, close};
}
