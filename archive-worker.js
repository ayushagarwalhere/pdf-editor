// Build ZIP directories and CRCs away from UI event handling.
importScripts('/imaging.js');
self.onmessage = ({data}) => {
  try { self.postMessage({blob:self.ShoshinImaging.makeZip(data)}) }
  catch { self.postMessage({error:'Could not build the archive. Try fewer files.'}) }
};
