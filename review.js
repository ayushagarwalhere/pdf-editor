// Render the actual export bytes. Saving uses this same blob, without another conversion.
async function reviewOutput(blob, label, description, firstPage) {
  const dialog = document.getElementById('review');
  const pages = dialog.querySelector('.reviewPages');
  const save = dialog.querySelector('#saveReview');
  const jump = dialog.querySelector('input');
  const task = Processing.pdf({data:await blob.arrayBuffer()});
  let view;
  try {
    const doc = await task.promise;
    Processing.check();
    dialog.querySelector('h2').textContent = 'Review your PDF';
    dialog.querySelector('p').textContent = label + ' · ' + Math.ceil(blob.size / 1000) + ' KB. ' +
      description.replace(/^Done\.\s*/, '');
    jump.max = doc.numPages;
    dialog.querySelector('output').textContent = ' / ' + doc.numPages;
    save.disabled = true;
    dialog.returnValue = '';
    const closed = new Promise(resolve => dialog.addEventListener('close',resolve,{once:true}));
    dialog.showModal();
    view = mountPdfPages(pages,doc,{label:'Result page',onPage:n=>jump.value=n});
    jump.onchange = () => view.goTo(Math.floor(+jump.value)||1);
    dialog.querySelector('#reviewZoom').onclick = () => view.setZoom(view.zoom === 1 ? 1.65 : 1);
    await view.ready;
    view.goTo(firstPage);
    save.disabled = false;
    await closed;
    return dialog.returnValue === 'save';
  } finally {
    if (dialog.open) dialog.close();
    jump.onchange = dialog.querySelector('#reviewZoom').onclick = null;
    view?.destroy();
    pages.replaceChildren();
    await task.destroy().catch(()=>{});
  }
}

// Positions are relative to the visible (cropped, rotated) page, measured from top left.
function placementControls(host, label, rectangle, place) {
  const details = document.createElement('details');
  details.className = 'positionSettings';
  details.innerHTML = '<summary>Place by coordinates</summary><small>Percent of page width and height, from the top left.</small>';
  const fields = rectangle ? ['Left','Top','Width','Height'] : ['Horizontal','Vertical'];
  const inputs = fields.map((name,i)=>{
    const wrapper = document.createElement('label');
    wrapper.textContent = name + ' (%)';
    const input = document.createElement('input');
    input.type = 'number';
    input.required = true;
    input.min = i < 2 ? 0 : 1;
    input.max = 100;
    input.value = rectangle ? [10,10,30,5][i] : 50;
    wrapper.append(input);
    details.append(wrapper);
    return input;
  });
  const add = document.createElement('button');
  add.textContent = label;
  add.type = 'button';
  add.onclick = () => {
    if(inputs.some(el=>!el.reportValidity()))return;
    place(...inputs.map(el=>Number(el.value)/100));
  };
  details.append(add);
  host.append(details);
}

// PDF page coordinates use bottom-left origin. The screen axes rotate with the crop box.
function signaturePlacement(page, point) {
  const {x,y,width,height} = page.getCropBox();
  const turn = ((page.getRotation().angle%360)+360)%360;
  if(turn%90)throw Error('Unsupported page rotation. Rotate the page to a right angle first.');
  const shown = turn%180 ? height : width, tall = turn%180 ? width : height;
  function place(w,h) {
    if(w>shown || h>tall)throw Error('The signature is too large. Use a shorter name or a smaller image.');
    const u = Math.max(0,Math.min(shown-w,point[0]*shown-w/2));
    const v = Math.max(0,Math.min(tall-h,(1-point[1])*tall-h/2));
    const [dx,dy] = {0:[u,v],90:[width-v,u],180:[width-u,height-v],270:[v,height-u]}[turn];
    return {x:x+dx,y:y+dy,rotate:PDFLib.degrees(turn)};
  }
  return {shown,place};
}
