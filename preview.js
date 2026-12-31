/* Continuous PDF viewer. Every page gets a placeholder of the right shape; only pages near the visible area hold a canvas.
   Canvases are drawn at CSS width × devicePixelRatio, so text stays sharp at any zoom on high-DPI screens. */
const MAX_CANVAS_PIXELS = 16e6; // iOS Safari refuses larger canvases

// Mounts every page of a pdf.js document into `scroller` (an overflow:auto element). zoom 1 = fit the scroller's width.
function mountPdfPages(scroller, doc, {label = 'PDF page', onPage = () => {}, onZoom = () => {}, buffer = '150%'} = {}) {
  const slots = [], live = new Map(), visible = new Set();
  let zoom = 1, current = 1, gone = false, frame = 0, timer = 0, lastWidth = 0, pageWidth = 612;
  const gap = () => parseFloat(getComputedStyle(scroller).paddingLeft) * 2 || 0;
  const cssWidth = () => Math.max(80, Math.floor((scroller.clientWidth - gap()) * zoom));

  async function draw(slot) {
    const width = cssWidth(), had = live.get(slot);
    if (gone || had?.width === width && had.dpr === devicePixelRatio) return;
    had?.task?.cancel();
    const entry = {width, dpr: devicePixelRatio};
    live.set(slot, entry);
    try {
      const page = await doc.getPage(+slot.dataset.page);
      if (live.get(slot) !== entry) return;
      const base = page.getViewport({scale: 1});
      slot.style.aspectRatio = base.width + ' / ' + base.height;
      const scale = Math.min(width * devicePixelRatio / base.width, Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)));
      const viewport = page.getViewport({scale});
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', label + ' ' + slot.dataset.page);
      entry.task = page.render({viewport, canvasContext: canvas.getContext('2d', {alpha: false})});
      await entry.task.promise;
      if (live.get(slot) !== entry) { canvas.width = canvas.height = 0; return }
      const old = slot.querySelector('canvas');
      if (old) old.width = old.height = 0;
      slot.replaceChildren(canvas);
      slot.classList.remove('is-error');
    } catch (e) {
      if (live.get(slot) === entry && e?.name !== 'RenderingCancelledException') { live.delete(slot); slot.classList.add('is-error') }
    }
  }

  function release(slot) {
    const entry = live.get(slot);
    if (!entry) return;
    entry.task?.cancel();
    live.delete(slot);
    const canvas = slot.querySelector('canvas');
    if (canvas) canvas.width = canvas.height = 0;
    slot.replaceChildren();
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
  const onScroll = () => { frame ||= requestAnimationFrame(track) };
  scroller.addEventListener('scroll', onScroll, {passive: true});

  // Keeps the same spot of the current page under the top edge while the width changes.
  function layout() {
    const width = cssWidth(), anchor = slots[current - 1];
    const fraction = anchor ? (scroller.scrollTop - anchor.offsetTop) / (anchor.offsetHeight || 1) : 0;
    const across = scroller.scrollWidth > scroller.clientWidth ? (scroller.scrollLeft + scroller.clientWidth / 2) / scroller.scrollWidth : .5;
    for (const slot of slots) slot.style.width = width + 'px';
    if (anchor) scroller.scrollTop = anchor.offsetTop + fraction * anchor.offsetHeight;
    scroller.scrollLeft = across * scroller.scrollWidth - scroller.clientWidth / 2;
    clearTimeout(timer);
    timer = setTimeout(() => visible.forEach(draw), 120); // the stretched old bitmap shows only until this redraw
    onZoom(zoom, width / (pageWidth * 96 / 72));
  }
  const resized = new ResizeObserver(() => { if (scroller.clientWidth !== lastWidth) { lastWidth = scroller.clientWidth; layout() } });

  const onWheel = e => {
    if (!e.ctrlKey) return; // trackpad pinch arrives as ctrl+wheel
    e.preventDefault();
    api.setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  };
  scroller.addEventListener('wheel', onWheel, {passive: false});

  const ready = doc.getPage(1).then(page => {
    if (gone) return;
    const {width, height} = page.getViewport({scale: 1});
    pageWidth = width;
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= doc.numPages; n++) {
      const slot = document.createElement('div');
      slot.className = 'pdf-page';
      slot.dataset.page = n;
      slot.style.aspectRatio = width + ' / ' + height; // corrected per page when drawn
      slots.push(slot);
      frag.append(slot);
    }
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
  let task, imageUrl, viewer, image, turn = 0, zoom = 1;

  function showZoom(value, actual) {
    zoom = value;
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
  const step = dir => setZoom(dir > 0 ? zoom * 1.25 : zoom / 1.25);

  function close() {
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
        task = pdfjsLib.getDocument({data, isEvalSupported: false});
        const doc = await task.promise;
        if (turn !== token) return;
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
        : 'Preview unavailable. Check that the file opens on your device.';
    }
  }
  return {open, close};
}
