// One export at a time. Cancellation is cooperative between pages, images and output writes.
const Processing = (() => {
  const limited = navigator.deviceMemory <= 4 || matchMedia('(pointer: coarse)').matches;
  const pixels = limited ? 8e6 : 16e6;
  const limit = (limited ? 48 : 160) * 1024 * 1024;
  const panel = document.getElementById('job');
  const cancel = document.getElementById('cancelJob');
  const message = document.getElementById('jobMessage');
  const progress = panel.querySelector('progress');
  let job;
  function check() {
    if (job?.cancelled) throw new DOMException('Processing cancelled. Your originals are unchanged.', 'AbortError');
  }
  cancel.onclick = () => {
    if (!job) return;
    job.cancelled = true;
    job.stopWorker?.();
    cancel.disabled = true;
    message.textContent = 'Stopping after the current operation…';
  };
  function start(label) {
    job = {cancelled:false, documents:new Set()};
    panel.hidden = cancel.disabled = false;
    progress.removeAttribute('value');
    message.textContent = 'Preparing ' + label + '…';
  }
  async function step(label, current, total) {
    if (!job) return;
    check();
    message.textContent = label + (total ? ' ' + current + ' of ' + total : '');
    if (total) {
      progress.max = total;
      progress.value = current - 1;
    } else progress.removeAttribute('value');
    await new Promise(resolve => setTimeout(resolve, 0));
    check();
  }
  function finish() {
    panel.hidden = true;
    for (const doc of job?.documents || []) doc.destroy().catch(() => {});
    job = null;
  }
  function selection(files) {
    if (files.length > 100 || files.reduce((n,f)=>n+f.size,0) > limit)
      throw Error('This selection exceeds the device limit of 100 files or ' + limit / 1048576 + ' MB. Try smaller batches.');
  }
  function viewport(page, scale) {
    const base = page.getViewport({scale:1});
    return page.getViewport({scale:Math.min(scale, Math.sqrt(pixels/(base.width*base.height)), 8192/base.width, 8192/base.height)});
  }
  // Explicitly scope temporary export readers. Persistent editor readers are owned by their view.
  function pdf(options, temporary = false) {
    const task = pdfjsLib.getDocument({...options, isEvalSupported:false, enableXfa:false, stopAtErrors:true});
    const owner = temporary && job;
    const promise = task.promise.then(async doc => {
      if (doc.numPages > (limited ? 300 : 1200)) {
        await doc.destroy();
        throw Error('Too many pages for this device. Open a smaller document.');
      }
      if (owner) owner.documents.add(doc);
      return doc;
    }, error => {task.destroy().catch(()=>{}); throw error});
    return {promise, destroy:()=>task.destroy()};
  }
  async function sizes(doc) {
    const views = [];
    for (let start=1; start<=doc.numPages; start+=6) {
      const batch = [];
      for(let n=start; n<=Math.min(start+5,doc.numPages); n++) batch.push(doc.getPage(n));
      for(const page of await Promise.all(batch)) views.push(page.getViewport({scale:1}));
    }
    return views;
  }
  async function archive(files) {
    await step('Building archive…');
    if (!window.Worker) return ShoshinImaging.makeZip(files);
    const worker = new Worker('/archive-worker.js');
    const owner = job;
    try {
      return await new Promise((resolve, reject) => {
        if (owner) owner.stopWorker = () => reject(new DOMException('Cancelled','AbortError'));
        worker.onmessage = ({data}) => data.error ? reject(Error(data.error)) : resolve(data.blob);
        worker.onerror = () => reject(Error('Archive worker unavailable. Reload and try again.'));
        worker.postMessage(files);
      });
    } finally {
      worker.terminate();
      if (owner) owner.stopWorker = null;
    }
  }
  return {archive,start,step,check,finish,selection,viewport,pdf,sizes,pixels,get cancelled(){return !!job?.cancelled}};
})();
