// Only the selected original and one rendered page are held by this viewer.
function createReader(isPdf, openImage) {
  const byId = id => document.getElementById(id);
  const host = byId('reader'), paper = byId('paper'), source = byId('sourceFile');
  const note = byId('previewNote'), zoom = byId('zoom');
  let task, render, imageUrl, pdf, turn = 0, pageNumber = 1;

  function close() {
    turn++;
    render?.cancel();
    task?.destroy().catch(() => {});
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    task = render = imageUrl = pdf = null;
    host.hidden = true;
    source.onchange = null;
    source.replaceChildren();
    paper.replaceChildren();
    paper.classList.remove('large');
    zoom.textContent = 'Zoom in';
  }

  async function showPage(number) {
    const token = ++turn;
    render?.cancel();
    pageNumber = number;
    byId('prev').disabled = number <= 1;
    byId('next').disabled = number >= pdf.numPages;
    byId('position').textContent = number + ' / ' + pdf.numPages;
    note.textContent = 'Rendering page…';
    paper.replaceChildren();
    try {
      const page = await pdf.getPage(number);
      if (turn !== token) return;
      const {width, height} = page.getViewport({scale:1});
      const viewport = page.getViewport({scale:Math.min(1600 / width, 2400 / height)});
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.setAttribute('aria-label', 'Original PDF page ' + number);
      render = page.render({viewport, canvasContext:canvas.getContext('2d')});
      await render.promise;
      if (turn !== token) return;
      page.cleanup();
      paper.replaceChildren(canvas);
      paper.scrollTo(0,0);
      note.textContent = '';
    } catch {
      if (turn === token) note.textContent = 'Unable to display this page. Try another page or file.';
    }
  }

  byId('next').onclick = () => showPage(pageNumber + 1);
  byId('prev').onclick = () => showPage(pageNumber - 1);
  zoom.onclick = () => {
    zoom.textContent = paper.classList.toggle('large') ? 'Fit width' : 'Zoom in';
  };

  async function open(files, index = 0) {
    close();
    if (!files.length) return;
    const token = turn, file = files[index];
    host.hidden = false;
    files.forEach((f,i) => source.add(new Option(f.name, i)));
    source.hidden = files.length < 2;
    source.selectedIndex = index;
    source.onchange = () => open(files, source.selectedIndex);
    byId('pages').hidden = zoom.hidden = true;
    note.textContent = 'Opening preview…';
    try {
      if (isPdf(file)) {
        const data = await file.arrayBuffer();
        if (turn !== token) return;
        task = pdfjsLib.getDocument({data, isEvalSupported:false});
        const doc = await task.promise;
        if (turn !== token) return;
        zoom.hidden = false;
        pdf = doc;
        byId('pages').hidden = false;
        await showPage(1);
      } else {
        const img = await openImage(file);
        if (turn !== token) return URL.revokeObjectURL(img.src);
        imageUrl = img.src;
        zoom.hidden = false;
        img.alt = file.name;
        paper.replaceChildren(img);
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
