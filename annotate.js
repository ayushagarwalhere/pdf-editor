/* Annotate PDF: highlight, comment, shapes and freehand on every page of the continuous viewer (preview.js).
   Marks are kept in display points (the pdf.js viewport at scale 1, y down, rotation applied) and exported as real
   PDF annotations with their own appearance streams, or burned into the page content when flattened.
   This file also holds the drawn-signature pad used by Add a signature. */
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  // [id, label, shortcut, icon]
  const TOOLS = [
    ['select', 'Select', 'V', '<path d="M6 3l12 8-5.5 1.5L10 18z"/>'],
    ['highlight', 'Highlight', 'H', '<path d="M4 21h16"/><path d="M7 17l2-9h6l2 9z"/><path d="M10 8l1-4h2l1 4"/>'],
    ['underline', 'Underline', 'U', '<path d="M7 4v6a5 5 0 0 0 10 0V4"/><path d="M5 20h14"/>'],
    ['strike', 'Strike-through', 'X', '<path d="M4 12h16"/><path d="M16 6.5C15 5 13.6 4.5 12 4.5c-2.5 0-4 1.3-4 3 0 1.4 1 2.2 2.5 2.7M8 17.5c1 1.4 2.4 2 4 2 2.6 0 4.2-1.3 4.2-3.2"/>'],
    ['note', 'Sticky note', 'N', '<path d="M4 4h16v11l-5 5H4z"/><path d="M15 20v-5h5M8 9h8M8 13h5"/>'],
    ['text', 'Free text', 'T', '<path d="M5 5h14M12 5v14M9 19h6"/>'],
    ['rect', 'Rectangle', 'R', '<rect x="4" y="6" width="16" height="12" rx="1"/>'],
    ['ellipse', 'Ellipse', 'O', '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>'],
    ['line', 'Line', 'L', '<path d="M5 19 19 5"/>'],
    ['arrow', 'Arrow', 'A', '<path d="M5 19 19 5M10 5h9v9"/>'],
    ['pen', 'Pen', 'P', '<path d="M3 17c3-6 5-6 6-3s3 3 5-1 4-5 7-2"/>'],
    ['eraser', 'Eraser', 'E', '<path d="m8 20-4-4L14 6l6 6-8 8z"/><path d="M8 20h12M11 9l6 6"/>']
  ];
  const KIND = {highlight: 'Highlight', underline: 'Underline', strike: 'Strike-through', note: 'Note', text: 'Text', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', pen: 'Drawing'};
  const SUBTYPE = {highlight: 'Highlight', underline: 'Underline', strike: 'StrikeOut', note: 'Text', text: 'FreeText', rect: 'Square', ellipse: 'Circle', line: 'Line', arrow: 'Line', pen: 'Ink'};
  const COLORS = [['#ffd400', 'Yellow'], ['#2fbf71', 'Green'], ['#2f6fe4', 'Blue'], ['#e5383b', 'Red'], ['#8e44ad', 'Purple'], ['#111111', 'Black']];
  const DEFAULTS = {
    highlight: {color: '#ffd400', width: 2, opacity: 1}, underline: {color: '#2f6fe4', width: 2, opacity: 1}, strike: {color: '#e5383b', width: 2, opacity: 1},
    note: {color: '#ffd400', width: 1, opacity: 1}, text: {color: '#111111', width: 1, opacity: 1, size: 14},
    rect: {color: '#e5383b', width: 2, opacity: 1}, ellipse: {color: '#e5383b', width: 2, opacity: 1}, line: {color: '#e5383b', width: 2, opacity: 1},
    arrow: {color: '#e5383b', width: 2, opacity: 1}, pen: {color: '#2f6fe4', width: 2, opacity: 1}
  };
  const TEXTY = new Set(['highlight', 'underline', 'strike']), DRAG = new Set([...TEXTY, 'rect', 'ellipse', 'line', 'arrow', 'pen']);
  const RESIZABLE = new Set(['highlight', 'underline', 'strike', 'rect', 'ellipse', 'line', 'arrow', 'pen']);
  const ARROWS = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]};
  const NOTE = 20, PAD = 2, LINE = 1.2, ASCENT = .95, FONT = 'Helvetica, Arial, sans-serif';
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const num = n => String(Math.round(n * 1000) / 1000);
  const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);
  const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e };
  const clone = x => structuredClone(x);
  const measure = document.createElement('canvas').getContext('2d');

  let S = null; // the open session
  const styles = clone(DEFAULTS);

  /* ---------- geometry, shared by the screen (SVG) and the export (PDF operators) ---------- */
  const rectPath = ([x0, y0, x1, y1]) => [['M', x0, y0], ['L', x1, y0], ['L', x1, y1], ['L', x0, y1], ['Z']];
  function ellipsePath([x0, y0, x1, y1]) {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2, k = .5523;
    return [['M', cx + rx, cy], ['C', cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry], ['C', cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy],
      ['C', cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry], ['C', cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy], ['Z']];
  }
  // Quadratic smoothing through the midpoints, so a freehand stroke has no corners.
  function smoothPath(pts) {
    const d = [['M', ...pts[0]]];
    if (pts.length < 3) { d.push(['L', ...pts.at(-1)]); return d }
    for (let i = 1; i < pts.length - 1; i++) d.push(['Q', ...pts[i], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2]);
    d.push(['L', ...pts.at(-1)]);
    return d;
  }
  const headLength = w => Math.max(8, w * 4);
  function arrowHead([[x0, y0], [x1, y1]], w) {
    const a = Math.atan2(y1 - y0, x1 - x0), l = headLength(w);
    return [['M', x1 - l * Math.cos(a - .45), y1 - l * Math.sin(a - .45)], ['L', x1, y1], ['L', x1 - l * Math.cos(a + .45), y1 - l * Math.sin(a + .45)]];
  }
  // Drawing primitives: {d, fill, stroke, w}. Free text is drawn separately.
  function prims(a) {
    const w = a.width || 2, c = a.color;
    switch (a.type) {
      case 'highlight': return a.quads.map(q => ({d: rectPath(q), fill: c}));
      case 'underline': case 'strike': return a.quads.map(([x0, y0, x1, y1]) => {
        const h = y1 - y0, y = a.type === 'underline' ? y1 - h * .1 : (y0 + y1) / 2 + h * .05;
        return {d: [['M', x0, y], ['L', x1, y]], stroke: c, w: Math.max(.8, h * .075)};
      });
      case 'rect': return [{d: rectPath(a.rect), stroke: c, w}];
      case 'ellipse': return [{d: ellipsePath(a.rect), stroke: c, w}];
      case 'line': return [{d: [['M', ...a.pts[0]], ['L', ...a.pts[1]]], stroke: c, w}];
      case 'arrow': return [{d: [['M', ...a.pts[0]], ['L', ...a.pts[1]]], stroke: c, w}, {d: arrowHead(a.pts, w), stroke: c, w}];
      case 'pen': return [{d: smoothPath(a.pts), stroke: c, w}];
      case 'note': {
        const [x0, y0, x1, y1] = a.rect, ink = '#3b3b3b';
        return [{d: [['M', x0 + .5, y0 + .5], ['L', x1 - .5, y0 + .5], ['L', x1 - .5, y1 - 5], ['L', x1 - 5, y1 - .5], ['L', x0 + .5, y1 - .5], ['Z']], fill: c, stroke: ink, w: .8},
          ...[6, 10, 14].map(dy => ({d: [['M', x0 + 4, y0 + dy], ['L', x1 - (dy > 12 ? 8 : 4), y0 + dy]], stroke: ink, w: .8}))];
      }
    }
    return [];
  }
  const svgPath = d => d.map(([c, ...n]) => c + n.map(num).join(' ')).join('');
  function pdfPath(d) {
    let s = '', last = [0, 0];
    for (const [c, ...n] of d) {
      if (c === 'M' || c === 'L') { s += `${num(n[0])} ${num(n[1])} ${c === 'M' ? 'm' : 'l'} `; last = n }
      else if (c === 'Q') { // quadratic to cubic
        const [cx, cy, x, y] = n;
        s += [last[0] + 2 / 3 * (cx - last[0]), last[1] + 2 / 3 * (cy - last[1]), x + 2 / 3 * (cx - x), y + 2 / 3 * (cy - y), x, y].map(num).join(' ') + ' c ';
        last = [x, y];
      } else if (c === 'C') { s += n.map(num).join(' ') + ' c '; last = n.slice(4) }
      else s += 'h ';
    }
    return s;
  }
  function textLayout(a) {
    measure.font = `${a.size}px ${FONT}`;
    const lines = (a.text || ' ').split('\n'), width = Math.max(a.size, ...lines.map(l => measure.measureText(l).width));
    a.rect = [a.rect[0], a.rect[1], a.rect[0] + width + PAD * 2, a.rect[1] + lines.length * a.size * LINE + PAD * 2];
    return lines;
  }
  const baseline = (a, i) => a.rect[1] + PAD + a.size * ASCENT + i * a.size * LINE;
  function points(a) {
    if (a.quads) return a.quads.flatMap(([x0, y0, x1, y1]) => [[x0, y0], [x1, y1]]);
    if (a.rect) return [[a.rect[0], a.rect[1]], [a.rect[2], a.rect[3]]];
    return a.pts;
  }
  function bounds(a, padded) {
    const p = points(a), xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    const pad = !padded ? 0 : a.type === 'arrow' ? headLength(a.width) : ['rect', 'ellipse', 'line', 'pen'].includes(a.type) ? a.width / 2 : 0;
    return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  }
  // Applies fn to every point; rectangles stay normalised.
  function mapped(a, fn) {
    const box = ([x0, y0, x1, y1]) => { const [p, q] = [fn([x0, y0]), fn([x1, y1])]; return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])] };
    const out = clone(a);
    if (a.quads) out.quads = a.quads.map(box);
    else if (a.rect) out.rect = box(a.rect);
    else out.pts = a.pts.map(fn);
    return out;
  }

  /* ---------- session ---------- */
  const find = id => S?.annots.find(a => a.id === id);
  const page = n => S.pages.get(n);
  const label = a => `${KIND[a.type]} on page ${a.page}${a.text ? ': ' + a.text.replace(/\s+/g, ' ').slice(0, 60) : ''}`;
  const say = text => { if (S) S.status.textContent = text };
  const drawMode = () => S.host.classList.contains('draw-mode');

  async function open({doc, toolPages, panel, mount, pageLayer, changed, marks = []}) {
    S = {doc, host: toolPages, panel, changed, pages: new Map(), annots: clone(marks), hist: [clone(marks)], hi: 0, base: marks.length, tool: 'select', sel: null, drag: null, edit: null, lastKey: '', lastAt: 0};
    buildBar(toolPages);
    buildPanel(panel);
    setTool('select');
    S.view = await mount({decorate: (slot, n, vp) => addPage(slot, n, vp, pageLayer), onPage: n => { if (document.activeElement !== S.pageBox) S.pageBox.value = n }});
    S.pageBox.max = S.view.count;
    S.bar.querySelector('.an-count').textContent = '/ ' + S.view.count;
    after();
    say('Pick a tool, then drag on the page. On a touch screen, turn on Draw first; turn it off to scroll.');
  }

  function buildBar(toolPages) {
    const bar = document.createElement('div');
    bar.className = 'page-tools an-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Annotation tools');
    bar.innerHTML = `
      <div class="an-row">
        <div class="an-tools" role="group" aria-label="Tool">${TOOLS.map(([id, name, key, d]) => `<button type="button" data-tool="${id}" aria-pressed="false" aria-label="${name}" aria-keyshortcuts="${key}" title="${name} (${key})">${icon(d)}</button>`).join('')}</div>
        <div class="an-group" role="group" aria-label="History">
          <button type="button" data-act="undo" aria-label="Undo" title="Undo (Ctrl+Z)">${icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>')}</button>
          <button type="button" data-act="redo" aria-label="Redo" title="Redo (Ctrl+Y)">${icon('<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>')}</button>
          <button type="button" data-act="delete" aria-label="Delete selected" title="Delete selected (Delete)">${icon('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>')}</button>
        </div>
        <button type="button" class="draw-toggle an-draw" aria-pressed="false" title="On touch screens, turn on to draw; turn off to scroll">Draw</button>
      </div>
      <div class="an-row an-style">
        <div class="an-swatches" role="group" aria-label="Colour">${COLORS.map(([c, name]) => `<button type="button" class="an-swatch" data-color="${c}" aria-pressed="false" aria-label="${name}" title="${name}" style="--c:${c}"></button>`).join('')}<label class="an-custom" title="Custom colour"><input type="color" aria-label="Custom colour"></label></div>
        <label>Width <select class="an-width" aria-label="Stroke width">${[1, 2, 3, 4, 6, 8, 12].map(w => `<option value="${w}">${w} pt</option>`).join('')}</select></label>
        <label class="an-size-label">Size <select class="an-size" aria-label="Text size">${[8, 10, 12, 14, 18, 24, 32, 48].map(s => `<option value="${s}">${s}</option>`).join('')}</select></label>
        <label>Opacity <input class="an-opacity" type="range" min="10" max="100" step="5" aria-label="Opacity"><output class="an-opacity-out"></output></label>
        <label class="an-page">Page <input type="number" min="1" value="1" inputmode="numeric" aria-label="Go to page"><span class="an-count"></span></label>
      </div>
      <div class="an-row an-props" aria-label="Selected annotation"></div>
      <p class="an-status" role="status" aria-live="polite"></p>`;
    toolPages.before(bar);
    S.bar = bar;
    S.props = bar.querySelector('.an-props');
    S.status = bar.querySelector('.an-status');
    S.pageBox = bar.querySelector('.an-page input');
    bar.addEventListener('input', e => e.stopPropagation()); // style controls are not document edits
    bar.querySelectorAll('[data-tool]').forEach(b => b.onclick = e => { setTool(b.dataset.tool); if (e.detail === 0) keyboardPlace(b.dataset.tool) });
    bar.querySelector('[data-act=undo]').onclick = () => S.hi > 0 && restore(S.hi - 1);
    bar.querySelector('[data-act=redo]').onclick = () => S.hi < S.hist.length - 1 && restore(S.hi + 1);
    bar.querySelector('[data-act=delete]').onclick = () => S.sel && remove(S.sel);
    const draw = bar.querySelector('.an-draw');
    draw.onclick = () => { const on = toolPages.classList.toggle('draw-mode'); draw.setAttribute('aria-pressed', String(on)) };
    bar.querySelectorAll('.an-swatch').forEach(b => b.onclick = () => setStyle({color: b.dataset.color}));
    bar.querySelector('.an-custom input').onchange = e => setStyle({color: e.target.value});
    bar.querySelector('.an-width').onchange = e => setStyle({width: +e.target.value});
    bar.querySelector('.an-size').onchange = e => setStyle({size: +e.target.value});
    const op = bar.querySelector('.an-opacity');
    op.oninput = () => { bar.querySelector('.an-opacity-out').textContent = op.value + '%' };
    op.onchange = () => setStyle({opacity: +op.value / 100});
    S.pageBox.onchange = () => S.view?.goTo(Math.round(+S.pageBox.value) || 1);
    S.pageBox.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); S.pageBox.onchange() } };
  }

  function buildPanel(panel) {
    if (!panel) return;
    panel.innerHTML = `<label>Author name <input id="annotAuthor" value="You" autocomplete="off"></label>
      <label class="check"><input id="annotFlatten" type="checkbox"> Flatten annotations into the pages</label>
      <small>Without flattening, marks are saved as standard PDF comments that Acrobat, Edge and Preview can show, edit or delete. Flattened marks become part of the page and note text is not kept.</small>
      <section class="an-list" aria-labelledby="annotListTitle"><h3 id="annotListTitle">Comments and marks</h3><ol id="annotList"></ol><p class="an-empty">No annotations yet.</p></section>
      <details class="hint"><summary>Keyboard shortcuts</summary><p>V select · H highlight · U underline · X strike-through · N note · T text · R rectangle · O ellipse · L line · A arrow · P pen · E eraser. Choosing a tool with the keyboard places one on the current page. Tab to a mark: arrows move it (Shift for 10 pt), Alt+arrows resize, Enter edits text, Delete removes. Ctrl+Z / Ctrl+Y undo and redo. Esc deselects.</p></details>`;
    panel.addEventListener('input', e => e.stopPropagation());
  }

  function addPage(slot, n, vp, pageLayer) {
    const layer = pageLayer(slot, n);
    layer.classList.add('an-layer');
    const svg = svgEl('svg', {class: 'an-svg', viewBox: `0 0 ${vp.width} ${vp.height}`, preserveAspectRatio: 'none', 'aria-hidden': 'false'});
    layer.append(svg);
    const P = {n, vp, inv: pdfjsLib.Util.inverseTransform(vp.transform), layer, svg, lines: null, linesReady: null};
    S.pages.set(n, P);
    layer.addEventListener('pointerdown', e => down(P, e));
    layer.addEventListener('pointermove', e => move(P, e));
    layer.addEventListener('pointerup', e => up(P, e));
    layer.addEventListener('pointercancel', () => cancelDrag());
    layer.addEventListener('click', e => tap(P, e));
  }

  // Line boxes from the pdf.js text content, so highlights snap to the text.
  function textLines(P) {
    return P.lines ||= S.doc.getPage(P.n).then(pg => pg.getTextContent()).then(tc => {
      const boxes = [];
      for (const it of tc.items) {
        if (!it.str?.trim()) continue;
        const t = pdfjsLib.Util.transform(P.vp.transform, it.transform), h = Math.hypot(t[2], t[3]);
        if (t[0] <= 0 || Math.abs(t[1]) > Math.abs(t[0]) * .02) continue; // shortcut: only upright horizontal text snaps; other text falls back to a drawn rectangle
        const st = tc.styles[it.fontName] || {}, asc = st.ascent || .8, desc = st.descent || -.2;
        boxes.push({x0: t[4], x1: t[4] + it.width, top: t[5] - asc * h, bottom: t[5] - desc * h, h});
      }
      boxes.sort((a, b) => a.top - b.top || a.x0 - b.x0);
      const lines = [];
      for (const b of boxes) {
        const l = lines.find(l => Math.abs((l.top + l.bottom) / 2 - (b.top + b.bottom) / 2) < b.h * .5 && b.x0 - l.x1 < b.h * 2 && l.x0 - b.x1 < b.h * 2);
        if (l) Object.assign(l, {x0: Math.min(l.x0, b.x0), x1: Math.max(l.x1, b.x1), top: Math.min(l.top, b.top), bottom: Math.max(l.bottom, b.bottom)});
        else lines.push({...b});
      }
      return P.linesReady = lines;
    }).catch(() => P.linesReady = []);
  }
  function snap(P, s, e) {
    const [minX, maxX, minY, maxY] = [Math.min(s[0], e[0]), Math.max(s[0], e[0]), Math.min(s[1], e[1]), Math.max(s[1], e[1])];
    const hit = (P.linesReady || []).filter(l => l.bottom >= minY && l.top <= maxY && l.x1 >= minX && l.x0 <= maxX).sort((a, b) => a.top - b.top);
    if (!hit.length) return null;
    const [top, bottom] = s[1] <= e[1] ? [s, e] : [e, s];
    const quads = hit.map((l, i) => {
      if (hit.length === 1) return [Math.max(l.x0, minX), l.top, Math.min(l.x1, maxX), l.bottom];
      return [i === 0 ? Math.max(l.x0, top[0]) : l.x0, l.top, i === hit.length - 1 ? Math.min(l.x1, bottom[0]) : l.x1, l.bottom];
    }).filter(q => q[2] - q[0] > .5);
    return quads.length ? quads : null;
  }

  function make(type, P, extra) {
    const st = styles[type];
    return {id: 'shoshin-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), type, page: P.n, color: st.color, width: st.width, opacity: st.opacity, text: '', date: Date.now(), ...extra};
  }
  function build(type, P, pts) {
    const s = pts[0], e = pts.at(-1), box = [Math.min(s[0], e[0]), Math.min(s[1], e[1]), Math.max(s[0], e[0]), Math.max(s[1], e[1])];
    if (TEXTY.has(type)) {
      const quads = snap(P, s, e) || (box[2] - box[0] > 3 && box[3] - box[1] > 3 ? [box] : null);
      return quads && make(type, P, {quads});
    }
    if (type === 'rect' || type === 'ellipse') return box[2] - box[0] > 3 && box[3] - box[1] > 3 ? make(type, P, {rect: box}) : null;
    if (type === 'line' || type === 'arrow') return Math.hypot(e[0] - s[0], e[1] - s[1]) > 4 ? make(type, P, {pts: [s, e]}) : null;
    if (type === 'pen') return pts.length > 1 ? make(type, P, {pts}) : null;
  }

  /* ---------- drawing on screen ---------- */
  function svgFor(a, ghost) {
    const g = svgEl('g', {class: 'an-item an-' + a.type + (S.sel === a.id ? ' is-selected' : '') + (S.edit?.a.id === a.id ? ' is-editing' : ''), opacity: a.opacity ?? 1});
    if (!ghost) { g.setAttribute('data-an', a.id); g.setAttribute('tabindex', '0'); g.setAttribute('role', 'button'); g.setAttribute('aria-label', label(a)) }
    for (const p of prims(a)) {
      const d = svgPath(p.d);
      g.append(svgEl('path', {d, fill: p.fill || 'none', stroke: p.stroke || 'none', 'stroke-width': p.w || 0, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}));
      if (p.stroke && !p.fill && !ghost) g.append(svgEl('path', {d, class: 'an-hit', 'stroke-width': Math.max(8, p.w * 2)}));
    }
    if (a.type === 'text') {
      textLayout(a).forEach((line, i) => { const t = svgEl('text', {x: a.rect[0] + PAD, y: baseline(a, i), 'font-size': a.size, 'font-family': FONT, fill: a.color}); t.textContent = line; g.append(t) });
    }
    if ((a.type === 'text' || a.type === 'note') && !ghost) { const [x0, y0, x1, y1] = a.rect; g.append(svgEl('rect', {class: 'an-box', x: x0, y: y0, width: x1 - x0, height: y1 - y0})) }
    return g;
  }
  function renderPage(P) {
    const focused = document.activeElement?.closest?.('[data-an]')?.dataset.an;
    P.svg.querySelectorAll('.an-item:not(.an-ghost)').forEach(x => x.remove());
    P.layer.querySelectorAll('.an-selbox').forEach(x => x.remove());
    const ghost = P.svg.querySelector('.an-ghost');
    for (const a of S.annots) if (a.page === P.n) P.svg.insertBefore(svgFor(a), ghost);
    const a = find(S.sel);
    if (a?.page === P.n) {
      const [x0, y0, x1, y1] = bounds(a, true), box = document.createElement('div');
      box.className = 'an-selbox';
      Object.assign(box.style, {left: x0 / P.vp.width * 100 + '%', top: y0 / P.vp.height * 100 + '%', width: (x1 - x0) / P.vp.width * 100 + '%', height: (y1 - y0) / P.vp.height * 100 + '%'});
      if (RESIZABLE.has(a.type)) box.innerHTML = '<span class="an-handle" aria-hidden="true" title="Drag to resize"></span>';
      P.layer.append(box);
    }
    if (focused) P.svg.querySelector(`[data-an="${focused}"]`)?.focus({preventScroll: true});
  }
  const renderAll = () => S.pages.forEach(renderPage);
  function ghost(P, a) {
    P.svg.querySelector('.an-ghost')?.remove();
    if (!a) return;
    const g = svgFor(a, true);
    g.classList.add('an-ghost');
    P.svg.append(g);
  }

  /* ---------- pointer ---------- */
  function pt(P, e) {
    const r = P.layer.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width, 0, 1) * P.vp.width, clamp((e.clientY - r.top) / r.height, 0, 1) * P.vp.height];
  }
  function down(P, e) {
    if (e.button > 0 || S.edit || e.target.closest('.an-edit')) return;
    if (e.pointerType === 'touch' && !drawMode()) return; // let the finger scroll; taps still arrive as clicks
    const p = pt(P, e), hit = e.target.closest('[data-an]');
    S.handled = false;
    if (S.tool === 'eraser') { if (hit) { e.preventDefault(); S.handled = true; remove(hit.dataset.an) } return }
    if (S.tool === 'select') {
      S.handled = true; // the click that follows must not undo this selection
      if (e.target.closest('.an-handle')) { const a = find(S.sel); S.drag = {kind: 'resize', P, start: p, orig: clone(a), box: bounds(a)} }
      else if (hit) { select(hit.dataset.an, true); S.drag = {kind: 'move', P, start: p, orig: clone(find(hit.dataset.an))} }
      else { select(null); return }
    } else if (DRAG.has(S.tool)) {
      if (TEXTY.has(S.tool)) textLines(P);
      S.drag = {kind: 'draw', P, pts: [p]};
    } else return;
    e.preventDefault();
    P.layer.setPointerCapture(e.pointerId);
  }
  function move(P, e) {
    const d = S?.drag;
    if (!d || d.P !== P) return;
    const p = pt(P, e);
    if (d.kind === 'draw') {
      if (S.tool === 'pen') { const l = d.pts.at(-1); if (Math.hypot(p[0] - l[0], p[1] - l[1]) > .6) d.pts.push(p) } else d.pts[1] = p;
      ghost(P, build(S.tool, P, d.pts));
      return;
    }
    const a = find(S.sel);
    if (!a) return;
    let next;
    if (d.kind === 'move') {
      const b = bounds(d.orig), dx = clamp(p[0] - d.start[0], -b[0], P.vp.width - b[2]), dy = clamp(p[1] - d.start[1], -b[1], P.vp.height - b[3]);
      next = mapped(d.orig, ([x, y]) => [x + dx, y + dy]);
      d.moved ||= Math.abs(dx) + Math.abs(dy) > .5;
    } else {
      const [x0, y0, x1, y1] = d.box, sx = x1 - x0 > .5 ? Math.max(4, p[0] - x0) / (x1 - x0) : 1, sy = y1 - y0 > .5 ? Math.max(4, p[1] - y0) / (y1 - y0) : 1;
      next = mapped(d.orig, ([x, y]) => [x0 + (x - x0) * sx, y0 + (y - y0) * sy]);
      d.moved = true;
    }
    Object.assign(a, {quads: next.quads, rect: next.rect, pts: next.pts});
    renderPage(P);
  }
  async function up(P, e) {
    const d = S?.drag;
    if (!d || d.P !== P) return;
    S.drag = null;
    P.layer.releasePointerCapture?.(e.pointerId);
    if (d.kind === 'draw') {
      const tool = S.tool;
      if (TEXTY.has(tool)) await textLines(P);
      ghost(P, null);
      const a = build(tool, P, d.pts);
      if (a) { S.annots.push(a); commit(`${KIND[a.type]} added on page ${P.n}.`) }
      S.justDrew = true; // the click that follows a drag is not a tap
      setTimeout(() => S && (S.justDrew = false));
    } else if (d.moved) commit(d.kind === 'move' ? 'Moved.' : 'Resized.');
  }
  function cancelDrag() {
    const d = S?.drag;
    if (!d) return;
    S.drag = null;
    ghost(d.P, null);
    if (d.orig) { const a = find(d.orig.id); if (a) Object.assign(a, d.orig) }
    renderPage(d.P);
  }
  function tap(P, e) {
    if (S.drag || S.edit || S.justDrew || e.target.closest('.an-edit,.an-selbox')) return;
    if (S.handled && (S.tool === 'select' || S.tool === 'eraser')) { S.handled = false; return }
    const hit = e.target.closest('[data-an]'), a = hit && find(hit.dataset.an);
    if (S.tool === 'eraser') { if (a) remove(a.id); return }
    if (S.tool === 'select') { select(a ? a.id : null, !!a); return }
    if (S.tool === 'note' || S.tool === 'text') {
      if (a && a.type === S.tool) return edit(a);
      place(S.tool, P, pt(P, e));
    }
  }
  function place(type, P, [x, y]) {
    if (type === 'note') {
      const a = make('note', P, {rect: [clamp(x, 0, P.vp.width - NOTE), clamp(y, 0, P.vp.height - NOTE), 0, 0]});
      a.rect[2] = a.rect[0] + NOTE; a.rect[3] = a.rect[1] + NOTE;
      S.annots.push(a);
      renderPage(P);
      return edit(a, true);
    }
    const a = make('text', P, {rect: [clamp(x, 0, P.vp.width - 20), clamp(y, 0, P.vp.height - 20), 0, 0], size: styles.text.size});
    edit(a, true);
  }

  // Keyboard route for every tool: places one on the visible part of the current page.
  async function keyboardPlace(tool) {
    if (!S.view) return;
    if (tool === 'select') { const first = S.host.querySelector(`.an-layer[data-page="${S.view.page}"] [data-an]`) || S.host.querySelector('[data-an]'); if (first) first.focus(); else say('No annotations yet. Choose a tool to add one.'); return }
    if (tool === 'eraser') { if (S.sel) remove(S.sel); else say('Tab to a mark, then press Delete to remove it.'); return }
    const P = page(S.view.page), r = P.layer.getBoundingClientRect(), h = S.host.getBoundingClientRect();
    const v = {left: Math.max(h.left, 0), right: Math.min(h.right, innerWidth), top: Math.max(h.top, 0), bottom: Math.min(h.bottom, innerHeight)}; // the part on screen
    const cx = clamp(((Math.max(r.left, v.left) + Math.min(r.right, v.right)) / 2 - r.left) / r.width, .15, .85) * P.vp.width;
    const cy = clamp(((Math.max(r.top, v.top) + Math.min(r.bottom, v.bottom)) / 2 - r.top) / r.height, .08, .92) * P.vp.height;
    if (tool === 'note' || tool === 'text') return place(tool, P, [cx - 10, cy - 10]);
    let a;
    if (TEXTY.has(tool)) {
      const lines = await textLines(P), near = lines.slice().sort((p, q) => Math.abs((p.top + p.bottom) / 2 - cy) - Math.abs((q.top + q.bottom) / 2 - cy))[0];
      a = make(tool, P, {quads: [near ? [near.x0, near.top, near.x1, near.bottom] : [cx - 75, cy - 7, cx + 75, cy + 7]]});
    } else if (tool === 'rect' || tool === 'ellipse') a = make(tool, P, {rect: [cx - 60, cy - 40, cx + 60, cy + 40]});
    else if (tool === 'line' || tool === 'arrow') a = make(tool, P, {pts: [[cx - 60, cy], [cx + 60, cy]]});
    else a = make('pen', P, {pts: Array.from({length: 25}, (_, i) => [cx - 60 + i * 5, cy + Math.sin(i / 2) * 8])});
    S.annots.push(a);
    S.sel = a.id;
    commit(`${KIND[a.type]} added on page ${P.n}. Arrow keys move it, Alt+arrows resize, Delete removes.`);
    P.svg.querySelector(`[data-an="${a.id}"]`)?.focus({preventScroll: true});
  }

  /* ---------- text editing ---------- */
  function edit(a, isNew = false) {
    const P = page(a.page), ta = document.createElement('textarea'), [x0, y0, x1] = a.rect;
    ta.className = 'an-edit an-edit-' + a.type;
    ta.value = a.text;
    ta.rows = Math.max(1, a.text.split('\n').length);
    ta.setAttribute('aria-label', a.type === 'note' ? 'Note text. Enter saves, Shift+Enter adds a line, Esc cancels.' : 'Text. Enter saves, Shift+Enter adds a line, Esc cancels.');
    if (a.type === 'text') Object.assign(ta.style, {left: x0 / P.vp.width * 100 + '%', top: y0 / P.vp.height * 100 + '%', fontSize: `calc(var(--scale, 1) * ${a.size}px)`, color: a.color});
    else Object.assign(ta.style, {left: Math.min(x1 + 4, P.vp.width * .55) / P.vp.width * 100 + '%', top: y0 / P.vp.height * 100 + '%'});
    S.edit = {a, isNew, ta};
    P.layer.append(ta);
    renderPage(P);
    ta.focus({preventScroll: true});
    ta.oninput = () => { ta.rows = Math.max(1, ta.value.split('\n').length) };
    ta.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishEdit(true) }
      if (e.key === 'Escape') { e.preventDefault(); finishEdit(false) }
    };
    ta.onblur = () => finishEdit(true);
    say(a.type === 'note' ? 'Type the note. Enter saves, Shift+Enter adds a line.' : 'Type the text. Enter saves, Shift+Enter adds a line.');
  }
  function finishEdit(keep) {
    const ed = S?.edit;
    if (!ed) return;
    S.edit = null;
    const {a, isNew, ta} = ed, text = ta.value.replace(/\s+$/, '');
    ta.remove();
    const inList = S.annots.includes(a);
    if (!keep) { if (isNew && inList) S.annots.splice(S.annots.indexOf(a), 1); renderPage(page(a.page)); say('Cancelled.'); return }
    if (a.type === 'text' && !text) { if (inList) { S.annots.splice(S.annots.indexOf(a), 1); if (!isNew) return commit('Text removed.') } return renderPage(page(a.page)) }
    if (!isNew && text === a.text) return renderPage(page(a.page));
    a.text = text;
    if (a.type === 'text') textLayout(a);
    if (!inList) S.annots.push(a);
    S.sel = a.id;
    commit(isNew ? `${KIND[a.type]} added on page ${a.page}.` : 'Text updated.');
    page(a.page).svg.querySelector(`[data-an="${a.id}"]`)?.focus({preventScroll: true});
  }

  /* ---------- selection, styles, history ---------- */
  function select(id, focus) {
    if (S.sel !== id) { S.sel = id; renderAll(); props() }
    const a = find(id);
    reflect(a || styles[S.tool] || DEFAULTS.rect, a?.type || S.tool);
    if (a) { if (focus) page(a.page).svg.querySelector(`[data-an="${id}"]`)?.focus({preventScroll: true}) }
  }
  function setTool(tool) {
    if (S.edit) finishEdit(true);
    S.tool = tool;
    S.host.dataset.anTool = tool;
    S.bar.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
    if (tool !== 'select' && S.sel) select(null);
    reflect(find(S.sel) || styles[tool] || DEFAULTS.rect, find(S.sel)?.type || tool);
    const name = TOOLS.find(t => t[0] === tool)[1];
    say(tool === 'select' ? 'Select: click a mark to move it; drag the corner to resize.' : tool === 'eraser' ? 'Eraser: click a mark to delete it.' : `${name}: ${DRAG.has(tool) ? 'drag on the page' : 'click the page'}.`);
  }
  // Shows a style (a tool's, or the selected mark's) in the controls.
  function reflect(st, type = st.type) {
    S.bar.querySelectorAll('.an-swatch').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.color === st.color)));
    S.bar.querySelector('.an-custom input').value = st.color;
    S.bar.querySelector('.an-width').value = String(st.width);
    const op = S.bar.querySelector('.an-opacity');
    op.value = Math.round((st.opacity ?? 1) * 100);
    op.oninput();
    if (st.size) S.bar.querySelector('.an-size').value = String(st.size);
    S.bar.querySelector('.an-size-label').hidden = type !== 'text';
    const idle = !find(S.sel) && !styles[S.tool]; // Select or Eraser with nothing selected: the style controls have nothing to change
    S.bar.querySelector('.an-style').classList.toggle('is-idle', idle);
    S.bar.querySelectorAll('.an-style :is(button,input,select)').forEach(el => { if (el !== S.pageBox) el.disabled = idle });
  }
  function setStyle(change) {
    const a = find(S.sel);
    if (a) {
      Object.assign(a, change);
      if (a.type === 'text') textLayout(a);
      Object.assign(styles[a.type], change);
      commit('Style changed.', 'style' + a.id);
    } else if (styles[S.tool]) Object.assign(styles[S.tool], change);
    reflect(a || styles[S.tool], a?.type || S.tool);
  }
  function remove(id) {
    const a = find(id);
    if (!a) return;
    S.annots = S.annots.filter(x => x !== a);
    if (S.sel === id) S.sel = null;
    commit(`${KIND[a.type]} deleted.`);
  }
  function nudge(a, [dx, dy], resize) {
    const P = page(a.page), b = bounds(a);
    let next;
    if (resize) {
      if (!RESIZABLE.has(a.type)) return say('Use the Size control to resize text; notes keep their size.');
      const sx = b[2] - b[0] > .5 ? Math.max(4, b[2] - b[0] + dx) / (b[2] - b[0]) : 1, sy = b[3] - b[1] > .5 ? Math.max(4, b[3] - b[1] + dy) / (b[3] - b[1]) : 1;
      next = mapped(a, ([x, y]) => [b[0] + (x - b[0]) * sx, b[1] + (y - b[1]) * sy]);
    } else {
      dx = clamp(dx, -b[0], P.vp.width - b[2]); dy = clamp(dy, -b[1], P.vp.height - b[3]);
      next = mapped(a, ([x, y]) => [x + dx, y + dy]);
    }
    Object.assign(a, {quads: next.quads, rect: next.rect, pts: next.pts});
    commit(resize ? 'Resized.' : 'Moved.', (resize ? 'size' : 'move') + a.id);
  }
  // Repeated nudges within a second become one undo step.
  function commit(message, key = '') {
    const now = Date.now();
    if (key && key === S.lastKey && now - S.lastAt < 1000 && S.hi === S.hist.length - 1) S.hist[S.hi] = clone(S.annots);
    else {
      S.hist = S.hist.slice(0, S.hi + 1);
      S.hist.push(clone(S.annots));
      if (S.hist.length > 101) S.hist.shift();
      S.hi = S.hist.length - 1;
    }
    S.lastKey = key; S.lastAt = now;
    after(message);
  }
  function restore(i) {
    const redo = i > S.hi;
    S.hi = i;
    S.annots = clone(S.hist[i]);
    S.lastKey = '';
    if (!find(S.sel)) S.sel = null;
    after(redo ? 'Redone.' : 'Undone.');
  }
  function after(message) {
    renderAll();
    props();
    list();
    S.bar.querySelector('[data-act=undo]').disabled = S.hi <= 0;
    S.bar.querySelector('[data-act=redo]').disabled = S.hi >= S.hist.length - 1;
    S.bar.querySelector('[data-act=delete]').disabled = !S.sel;
    S.changed?.(S.hi); // steps away from what the file already holds
    if (message) say(message);
  }
  function props() {
    const a = find(S.sel);
    S.bar.querySelector('[data-act=delete]').disabled = !a;
    if (!a) { S.props.replaceChildren(); S.props.hidden = true; return }
    S.props.hidden = false;
    S.props.innerHTML = `<span class="an-kind">${KIND[a.type]} · page ${a.page}</span><label class="an-comment">${a.type === 'text' ? 'Text' : 'Comment'} <input type="text" aria-label="${a.type === 'text' ? 'Text' : 'Comment'} for the selected ${KIND[a.type].toLowerCase()}"></label>`;
    const input = S.props.querySelector('input');
    input.value = a.text;
    input.onchange = () => {
      if (input.value === a.text) return;
      if (a.type === 'text' && !input.value.trim()) return remove(a.id);
      a.text = input.value;
      if (a.type === 'text') textLayout(a);
      commit('Comment updated.');
    };
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); input.onchange() } };
  }
  function list() {
    const ol = document.getElementById('annotList');
    if (!ol) return;
    const sorted = S.annots.slice().sort((p, q) => p.page - q.page || bounds(p)[1] - bounds(q)[1]);
    ol.replaceChildren(...sorted.map(a => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button';
      b.className = 'an-entry' + (a.id === S.sel ? ' is-selected' : '');
      b.innerHTML = `<span class="an-dot" style="--c:${a.color}"></span><b></b><span></span>`;
      b.querySelector('b').textContent = `Page ${a.page} · ${KIND[a.type]}`;
      b.querySelector('span:last-child').textContent = a.text;
      b.onclick = () => { if (S.tool !== 'select') setTool('select'); S.view.goTo(a.page); select(a.id, false); page(a.page).svg.querySelector(`[data-an="${a.id}"]`)?.focus() };
      li.append(b);
      return li;
    }));
    S.panel.querySelector('.an-empty').hidden = !!S.annots.length;
    document.getElementById('annotListTitle').textContent = `Comments and marks (${S.annots.length})`;
  }

  /* ---------- keyboard ---------- */
  window.addEventListener('keydown', e => {
    if (!S || !S.bar.isConnected || S.edit) return;
    const t = e.target, typing = t.closest?.('input,textarea,select,[contenteditable="true"]'), mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && !e.altKey && (k === 'z' || k === 'y')) {
      if (typing) return;
      const redo = k === 'y' || e.shiftKey;
      if (redo ? S.hi < S.hist.length - 1 : S.hi > 0) { e.preventDefault(); e.stopImmediatePropagation(); restore(S.hi + (redo ? 1 : -1)) }
      return; // with nothing left to undo, the document history takes the shortcut
    }
    if (typing || mod || !(t === document.body || t.closest?.('.an-bar,#toolPages'))) return;
    const a = find(S.sel), onMark = t.closest?.('[data-an]');
    if (e.key === 'Escape') { if (S.drag) cancelDrag(); else if (a) select(null); else setTool('select'); e.preventDefault(); return }
    if (a && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); remove(a.id); return }
    if (a && onMark && e.key === 'Enter' && (a.type === 'text' || a.type === 'note')) { e.preventDefault(); edit(a); return }
    if (a && onMark && ARROWS[e.key]) { e.preventDefault(); const step = e.shiftKey ? 10 : 1; nudge(a, ARROWS[e.key].map(v => v * step), e.altKey); return }
    if (e.altKey || e.shiftKey || t.closest?.('.an-bar input,.an-bar select')) return;
    const tool = TOOLS.find(x => x[2].toLowerCase() === k);
    if (tool) { e.preventDefault(); setTool(tool[0]) }
  }, true);
  // Focus from a click must not redraw the mark under the pointer before the click lands; pointer handlers select instead.
  let pressing = false;
  window.addEventListener('pointerdown', () => { pressing = true }, true);
  window.addEventListener('pointercancel', () => { pressing = false }, true);
  window.addEventListener('pointerup', () => setTimeout(() => { pressing = false }, 400), true);
  window.addEventListener('click', () => setTimeout(() => { pressing = false }), true);
  document.addEventListener('focusin', e => {
    const g = e.target.closest?.('[data-an]');
    if (S && !pressing && g && S.sel !== g.dataset.an) { if (S.tool !== 'select' && S.tool !== 'eraser') setTool('select'); select(g.dataset.an) }
  });

  /* ---------- export ---------- */
  async function save(data) {
    if (S?.edit) finishEdit(true);
    if (!S?.annots.length && !S?.base) throw Error('Add an annotation first.');
    const L = PDFLib, pdf = await L.PDFDocument.load(data);
    ours(pdf); // the session holds these now, so they are written once below
    const pages = pdf.getPages(), ctx = pdf.context, N = n => L.PDFName.of(n);
    const flatten = document.getElementById('annotFlatten')?.checked, author = document.getElementById('annotAuthor')?.value.trim() || 'You';
    const font = S.annots.some(a => a.type === 'text') ? await pdf.embedFont(L.StandardFonts.Helvetica) : null, ok = new Map();
    const encodable = ch => { if (!ok.has(ch)) { try { font.encodeText(ch); ok.set(ch, true) } catch { ok.set(ch, false) } } return ok.get(ch) };
    for (const a of S.annots) {
      const pg = pages[a.page - 1], inv = page(a.page).inv, [r, g, b] = hex(a.color), op = a.opacity ?? 1;
      const toUser = ([x, y]) => [inv[0] * x + inv[2] * y + inv[4], inv[1] * x + inv[3] * y + inv[5]];
      const userBox = ([x0, y0, x1, y1]) => { const c = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(toUser), xs = c.map(p => p[0]), ys = c.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
      const rect = userBox(bounds(a, true));
      // The appearance is drawn in display points; the cm maps it onto the page, so marks stay upright on rotated pages.
      let content = `q ${inv.map(num).join(' ')} cm /G0 gs `;
      for (const p of prims(a)) {
        if (p.fill) content += hex(p.fill).map(num).join(' ') + ' rg ';
        if (p.stroke) content += `${hex(p.stroke).map(num).join(' ')} RG ${num(p.w)} w 1 J 1 j `;
        content += pdfPath(p.d) + (p.fill && p.stroke ? 'B ' : p.fill ? 'f ' : 'S ');
      }
      if (a.type === 'text') {
        content += `BT /Helv ${num(a.size)} Tf ${num(r)} ${num(g)} ${num(b)} rg `;
        // shortcut: the standard Helvetica font only has Latin (WinAnsi) characters, others become "?"; embed a Unicode font if users need other scripts
        textLayout(a).forEach((line, i) => { content += `1 0 0 -1 ${num(a.rect[0] + PAD)} ${num(baseline(a, i))} Tm ${font.encodeText([...line].map(ch => encodable(ch) ? ch : '?').join('')).toString()} Tj ` });
        content += 'ET ';
      }
      content += 'Q';
      const resources = {ExtGState: {G0: {Type: 'ExtGState', CA: op, ca: op, ...(a.type === 'highlight' ? {BM: 'Multiply'} : {})}}, ...(font && a.type === 'text' ? {Font: {Helv: font.ref}} : {})};
      const ap = ctx.register(ctx.flateStream(content, {Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: rect, Matrix: [1, 0, 0, 1, 0, 0], Resources: resources}));
      if (flatten) { pg.pushOperators(L.pushGraphicsState(), L.drawObject(pg.node.newXObject('ShAnnot', ap)), L.popGraphicsState()); continue }
      const date = L.PDFString.fromDate(new Date(a.date));
      const dict = ctx.obj({Type: 'Annot', Subtype: SUBTYPE[a.type], Rect: rect, F: 4, C: [r, g, b], CA: op, P: pg.ref, AP: {N: ap}});
      dict.set(N('Contents'), L.PDFHexString.fromText(a.text || ''));
      dict.set(N('T'), L.PDFHexString.fromText(author));
      dict.set(N('M'), date);
      dict.set(N('CreationDate'), date);
      dict.set(N('NM'), L.PDFString.of(a.id));
      dict.set(N('ShoshinAnnot'), L.PDFHexString.fromText(JSON.stringify({...a, page: undefined, rot: pg.getRotation().angle})));
      if (TEXTY.has(a.type)) dict.set(N('QuadPoints'), ctx.obj(a.quads.flatMap(([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].flatMap(toUser))));
      else if (a.type === 'note') { dict.set(N('Name'), N('Comment')); dict.set(N('Open'), ctx.obj(false)) }
      else if (a.type === 'text') { dict.set(N('DA'), L.PDFString.of(`/Helv ${num(a.size)} Tf ${num(r)} ${num(g)} ${num(b)} rg`)); dict.set(N('BS'), ctx.obj({W: 0})); dict.set(N('Q'), ctx.obj(0)) }
      else {
        dict.set(N('BS'), ctx.obj({Type: 'Border', W: a.width, S: 'S'}));
        if (a.type === 'line' || a.type === 'arrow') { dict.set(N('L'), ctx.obj(a.pts.flatMap(toUser))); dict.set(N('LE'), ctx.obj(['None', a.type === 'arrow' ? 'OpenArrow' : 'None'])) }
        if (a.type === 'pen') dict.set(N('InkList'), ctx.obj([a.pts.flatMap(toUser)]));
      }
      pg.node.addAnnot(ctx.register(dict));
    }
    const n = S.annots.length;
    return [await pdf.save(), flatten ? `Done. ${n} mark${n === 1 ? ' is' : 's are'} now part of the pages.` : `Done. ${n} annotation${n === 1 ? '' : 's'} saved as PDF comments you can still edit in other PDF apps.`];
  }

  // Marks Shoshin wrote carry their editable model in /ShoshinAnnot. This takes them off the pages and returns them.
  function ours(pdf) {
    const L = PDFLib, ctx = pdf.context, key = L.PDFName.of('ShoshinAnnot'), found = [];
    pdf.getPages().forEach((pg, i) => {
      const list = pg.node.Annots(), here = [];
      for (let j = (list?.size() || 0) - 1; j >= 0; j--) {
        const ref = list.get(j), dict = ctx.lookup(ref), raw = dict instanceof L.PDFDict && dict.lookup(key);
        if (!raw?.decodeText) continue;
        let m;
        try { m = JSON.parse(raw.decodeText()) } catch { continue }
        // shortcut: a page rotated since export keeps its marks as plain annotations; convert the points if users rotate then re-annotate often
        if (!SUBTYPE[m?.type] || m.rot !== pg.getRotation().angle || !/^#[0-9a-f]{6}$/i.test(m.color) || !Number.isFinite(m.width) || !Number.isFinite(m.opacity) || ![m.quads || m.rect || m.pts].flat(2).every(Number.isFinite) || (m.type === 'text' && !Number.isFinite(m.size))) continue;
        delete m.rot; m.page = i + 1; m.text = String(m.text || ''); m.id = String(m.id);
        list.remove(j);
        if (ref instanceof L.PDFRef) ctx.delete(ref);
        here.unshift(m);
      }
      found.push(...here);
    });
    return found;
  }
  // Opens the file for Annotate: our own marks become editable again and leave the rendered page, so they are not drawn twice.
  async function extract(data) {
    try {
      const pdf = await PDFLib.PDFDocument.load(data), marks = ours(pdf);
      if (marks.length) return {data: await pdf.save(), marks};
    } catch {} // pdf.js may still open what pdf-lib cannot
    return {data, marks: []};
  }

  window.ShoshinAnnotate = {open, save, extract, count: () => S?.annots.length || 0};

  /* ---------- drawn signature ---------- */
  // A pad for Add a signature: smooth strokes from mouse, finger or pen, exported as a cropped transparent PNG.
  const PAD_KEY = 'shoshin.drawnSignature', RATIO = 3; // the pad is three times as wide as it is tall
  window.ShoshinSignaturePad = (host, onChange) => {
    host.innerHTML = `<span class="sp-title" id="sigPadTitle">Draw your signature</span>
      <canvas class="sig-pad" role="img" aria-labelledby="sigPadTitle" aria-describedby="sigPadHint"></canvas>
      <div class="sp-row"><label>Pen <select class="sp-color"><option value="#111111">Black</option><option value="#1a3fb0">Blue</option></select></label><button type="button" class="sp-undo">Undo stroke</button><button type="button" class="sp-clear">Clear</button></div>
      <label class="check"><input type="checkbox" class="sp-remember"> Remember for this session</label>
      <small id="sigPadHint">Sign with a mouse, finger or pen. Using a keyboard? Choose Type a name instead.</small>`;
    const canvas = host.querySelector('canvas'), color = host.querySelector('.sp-color'), remember = host.querySelector('.sp-remember');
    let strokes = [], live = null;
    try { const saved = JSON.parse(sessionStorage.getItem(PAD_KEY)); if (saved?.strokes?.length) { strokes = saved.strokes; color.value = saved.color; remember.checked = true } } catch {}
    const width = u => Math.max(.006, .009 * u); // stroke width as a fraction of the pad width
    function paint(c, scale, ox = 0, oy = 0) {
      const g = c.getContext('2d');
      g.clearRect(0, 0, c.width, c.height);
      g.strokeStyle = g.fillStyle = color.value;
      g.lineCap = g.lineJoin = 'round';
      g.lineWidth = width(1) * scale;
      for (const s of strokes) {
        const p = s.map(([x, y]) => [(x - ox) * scale, (y - oy) * scale]);
        g.beginPath();
        g.moveTo(...p[0]);
        if (p.length < 3) g.lineTo(p.at(-1)[0] + .01, p.at(-1)[1]);
        for (let i = 1; i < p.length - 1; i++) g.quadraticCurveTo(...p[i], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
        if (p.length > 2) g.lineTo(...p.at(-1));
        g.stroke();
      }
    }
    function redraw() {
      const w = canvas.clientWidth || 300;
      if (canvas.width !== Math.round(w * devicePixelRatio)) { canvas.width = Math.round(w * devicePixelRatio); canvas.height = Math.round(w / RATIO * devicePixelRatio) }
      paint(canvas, canvas.width);
    }
    function store() { try { if (remember.checked && strokes.length) sessionStorage.setItem(PAD_KEY, JSON.stringify({strokes, color: color.value})); else sessionStorage.removeItem(PAD_KEY) } catch {} }
    async function emit() {
      store();
      if (!strokes.length) return onChange(null);
      const all = strokes.flat(), pad = width(1), xs = all.map(p => p[0]), ys = all.map(p => p[1]);
      const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, x1 = Math.max(...xs) + pad, y1 = Math.max(...ys) + pad, scale = 1200;
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.ceil((x1 - x0) * scale));
      out.height = Math.max(1, Math.ceil((y1 - y0) * scale));
      paint(out, scale, x0, y0);
      onChange(await new Promise(r => out.toBlob(r, 'image/png')));
      out.width = out.height = 0;
    }
    const at = e => { const r = canvas.getBoundingClientRect(); return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.width, 0, 1 / RATIO)] };
    canvas.addEventListener('pointerdown', e => { if (e.button > 0) return; e.preventDefault(); canvas.setPointerCapture(e.pointerId); live = [at(e)]; strokes.push(live); redraw() });
    canvas.addEventListener('pointermove', e => {
      if (!live) return;
      for (const ev of e.getCoalescedEvents?.() || [e]) { const p = at(ev), l = live.at(-1); if (Math.hypot(p[0] - l[0], p[1] - l[1]) > .002) live.push(p) }
      redraw();
    });
    const end = () => { if (!live) return; live = null; emit() };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    host.querySelector('.sp-undo').onclick = () => { strokes.pop(); redraw(); emit() };
    host.querySelector('.sp-clear').onclick = () => { strokes = []; redraw(); emit() };
    color.onchange = () => { redraw(); emit() };
    remember.onchange = store;
    new ResizeObserver(redraw).observe(canvas);
    return {emit, remembered: remember.checked};
  };
})();
