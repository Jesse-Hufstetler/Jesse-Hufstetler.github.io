// A small Dynalist outliner, driven through the Dynalist API (https://apidocs.dynalist.io/).
// Used by todo.html:  const card = DynCard.mount(element, { file_id, token });  card.destroy();
//
// Edits are applied locally right away and sent in batches. New items get a temporary id
// until the server returns the real one; changes that mention an unconfirmed id wait for it.
// The API docs don't say how a move's index counts when a node moves later within its own
// parent, so every move here avoids that case (moving down = moving the next sibling up).
(() => {
  const API = 'https://dynalist.io/api/v1/';
  const COLORS = ['', 'rgba(255,80,80,.28)', 'rgba(255,150,40,.3)', 'rgba(250,210,0,.32)',
    'rgba(60,200,90,.28)', 'rgba(60,140,255,.28)', 'rgba(160,90,255,.28)'];

  // Font: Dynalist uses Whitney, a paid font licensed to dynalist.io, so it's only used here if
  // it's installed on the device. Otherwise Fira Sans (free, similar humanist shape) stands in,
  // followed by the same fallbacks Dynalist lists.
  const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Fira+Sans:ital,wght@0,400;0,500;0,700;1,400&display=swap');
  .dyn-card { border:1px solid var(--line,#ccc); border-radius:10px; background:var(--bg,#fff); padding:0 10px 10px;
    font-family:Whitney, 'Fira Sans', 'Microsoft YaHei', 'Hiragino Sans GB', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Color Emoji', sans-serif; }
  .dyn-card button { background:none; color:inherit; border:0; padding:0; font:inherit; cursor:pointer; border-radius:6px; }
  .dn-top { position:sticky; top:0; z-index:5; background:var(--bg,#fff); margin:0 -10px 4px; padding:2px 6px 2px 10px; border-radius:10px 10px 0 0; border-bottom:1px solid var(--line,#ddd); }
  .dn-head { position:relative; display:flex; align-items:center; gap:6px; font-size:.8rem; color:var(--muted,#777); min-height:40px; }
  .dn-crumbs { flex:1; min-width:0; padding:4px 0; line-height:1.5; overflow-wrap:anywhere; }
  .dn-crumbs button { text-align:left; }
  .dn-crumbs, .dn-crumbs button { color:var(--fg,#000); }
  .dn-crumbs button:hover { color:var(--fg,#000); text-decoration:underline; }
  .dn-head .dn-btn { color:var(--accent,#36f); white-space:nowrap; text-decoration:none; }
  .dn-head .dn-btn svg { width:.85em; height:.85em; margin-left:4px; vertical-align:-1px; fill:none; stroke:currentColor; stroke-width:1.4; stroke-linecap:round; stroke-linejoin:round; }
  /* Tucked under the header buttons, outside the layout: it takes no width from the breadcrumbs,
     and changing it can't re-wrap them (which would shove the text being typed up or down).
     Error messages are too long for that spot, so they join the row and may grow it. */
  .dn-status { position:absolute; right:4px; bottom:0; font-size:.65rem; line-height:1; white-space:nowrap; pointer-events:none; }
  .dn-status.err { position:static; white-space:normal; pointer-events:auto; font-size:inherit; line-height:inherit; color:#e5484d; }
  /* Editing toolbar: a bar along the bottom of the card, like Dynalist's mobile view. It sticks to
     the bottom of the screen (above the phone keyboard, via --kb) while the card runs past it. */
  .dn-tools { position:sticky; bottom:var(--kb,0px); z-index:5; display:flex; align-items:center; justify-content:space-around;
    background:var(--bg,#fff); border-top:1px solid var(--line,#ddd); margin:8px -10px -10px; padding:3px 4px; border-radius:0 0 10px 10px; }
  /* Always shown so the page doesn't shift; greyed out until the caret is in a line. */
  .dyn-card:not(.editing) .dn-tools .dn-ico { opacity:.22; pointer-events:none; }
  .dyn-card .dn-ico { width:38px; height:38px; flex:0 1 38px; min-width:28px; display:inline-flex; align-items:center; justify-content:center; color:var(--fg,#333); opacity:.62; border-radius:50%; }
  .dyn-card .dn-ico svg { width:22px; height:22px; fill:currentColor; }
  .dyn-card .dn-ico:hover { opacity:1; background:rgba(127,127,127,.14); }
  .dyn-card .dn-ico:active { background:rgba(127,127,127,.28); }
  .dyn-card .dn-ico:disabled { opacity:.22; background:none; cursor:default; }
  .dn-tools .sep { width:1px; height:22px; background:var(--line,#ddd); flex:none; margin:0 2px; }
  .dn-title { font-size:1.35rem; font-weight:400; margin:4px 0 2px; outline:none; min-height:1.3em; word-break:break-word; }
  .dn-zoomnote { margin:0 0 8px; }
  .dn { position:relative; }
  .dn-line { display:flex; align-items:flex-start; }
  .dyn-card .dn-tog { width:28px; height:1.6rem; flex:none; margin-left:4px; display:inline-flex; align-items:center; justify-content:center; color:var(--muted,#888); border-radius:50%; }
  .dn-tog svg { width:16px; height:16px; fill:currentColor; }
  .dn-tog:hover { color:var(--fg,#333); background:rgba(127,127,127,.14); }
  .dn-bul { width:18px; height:1.6rem; flex:none; display:flex; align-items:center; justify-content:center; }
  .dn-bul::before { content:''; width:6px; height:6px; border-radius:50%; background:currentColor; opacity:.65; }
  /* Collapsed items: the dot gets a thin ring around it with a small gap, like Dynalist. */
  .dn.closed > .dn-line > .dn-bul::before { outline:1px solid currentColor; outline-offset:2px; }
  .dn-chk { margin:.45rem 6px 0 2px; flex:none; width:15px; height:15px; }
  .dn-c, .dn-n { flex:1; min-width:0; outline:none; word-break:break-word; }
  .dn-c { line-height:1.6rem; min-height:1.6rem; padding:0 3px; border-radius:4px; }
  .dn-c.h1 { font-size:1.4em; font-weight:700; } .dn-c.h2 { font-size:1.2em; font-weight:700; } .dn-c.h3 { font-size:1.05em; font-weight:700; }
  .dn-n { font-size:.8rem; color:var(--muted,#777); white-space:pre-wrap; margin:0 32px 4px 21px; min-height:1.2em; }
  .dn.checked > .dn-line .dn-c { text-decoration:line-through; }
  .dn.checked { opacity:.5; }
  .dn-kids { margin-left:8px; padding-left:10px; border-left:1px solid rgba(127,127,127,.3); }
  .dyn-card a { color:var(--accent,#36f); }
  .dyn-card code { font-size:.9em; background:rgba(127,127,127,.2); border-radius:4px; padding:0 4px; }
  .dn-date { display:inline-flex; align-items:center; gap:4px; font-size:.82em; font-weight:normal; line-height:1.5; vertical-align:1px;
    background:rgba(127,127,127,.07); border:1px solid rgba(127,127,127,.42); color:var(--fg,#333); border-radius:3px; padding:0 5px 0 4px; white-space:nowrap; }
  .dn-date svg { width:1em; height:1em; fill:currentColor; opacity:.75; flex:none; }
  .dn-tag { color:var(--accent,#36f); }
  .dn-add { margin:6px 0 0 21px; color:var(--muted,#888); font-size:.85rem; }
  .dn-msg { padding:12px 4px; color:var(--muted,#888); }
  `;

  const ICONS = {
    outdent: 'M11 17h10v-2H11v2zm-8-5l4 4V8l-4 4zm0 9h18v-2H3v2zM3 3v2h18V3H3zm8 6h10V7H11v2zm0 4h10v-2H11v2z',
    indent: 'M3 21h18v-2H3v2zM3 8v8l4-4-4-4zm8 9h10v-2H11v2zM3 3v2h18V3H3zm8 6h10V7H11v2zm0 4h10v-2H11v2z',
    up: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z',
    down: 'M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z',
    checkbox: 'M19 5v14H5V5h14m0-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2z',
    complete: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
    note: 'M3 18h12v-2H3v2zM3 6v2h18V6H3zm0 7h18v-2H3v2z',
    delete: 'M16 9v10H8V9h8m-1.5-6h-5l-1 1H5v2h14V4h-3.5l-1-1zM18 7H6v12c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7z',
    plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
    minus: 'M19 13H5v-2h14v2z',
    undo: 'M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z',
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
  // Wikipedia-style external-link icon (same as the one on linked tasks in todo.html).
  const LINK_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M5 2H2.5A1.5 1.5 0 0 0 1 3.5v6A1.5 1.5 0 0 0 2.5 11h6A1.5 1.5 0 0 0 10 9.5V7M7 1h4v4M11 1 5.5 6.5"/></svg>';

  const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const link = (url, html) => `<a href="${/^(https?:|mailto:)/i.test(url) ? esc(url) : '#'}" target="_blank" rel="noopener">${html}</a>`;
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // Date pills: Yesterday / Today / Tomorrow, the weekday name for the rest of the coming
  // week, otherwise "Mon, Nov 30" (with the year when it isn't this year). Times are added on.
  const CAL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11H7v2h2v-2zm4 0h-2v2h2v-2zm4 0h-2v2h2v-2zm-8 4H7v2h2v-2zm4 0h-2v2h2v-2zm4 0h-2v2h2v-2zm2-11h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V9h14v11z"/></svg>';
  function fmtDate(d, t) {
    const dt = new Date(d + 'T00:00');
    if (isNaN(dt)) return esc(d);
    const now = new Date();
    const days = Math.round((dt - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
    let text;
    if (days === 0) text = 'Today';
    else if (days === 1) text = 'Tomorrow';
    else if (days === -1) text = 'Yesterday';
    else if (days > 1 && days < 7) text = dt.toLocaleDateString(undefined, { weekday: 'long' });
    else {
      const opts = { weekday: 'short', month: 'short', day: 'numeric' };
      if (dt.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
      text = dt.toLocaleDateString(undefined, opts);
    }
    if (t) {
      const [h, m] = t.split(':').map(Number);
      text += ' ' + new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    }
    return CAL_ICON + esc(text);
  }

  // Dynalist-flavoured inline markdown: `code`, [text](url), bare URLs, !(dates), **bold**,
  // __italic__, ~~strike~~, #tags and @tags.
  function md(s) {
    if (!s) return '';
    const keep = [];
    const hold = h => `\u0000${keep.push(h) - 1}\u0000`;
    s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => hold(link(u, esc(t))));
    s = s.replace(/https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/g, u => hold(link(u, esc(u))));
    s = s.replace(/!\((\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?[^)]*\)/g, (_, d, t) => hold(`<span class="dn-date">${fmtDate(d, t)}</span>`));
    s = esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/__(.+?)__/g, '<i>$1</i>')
      .replace(/~~(.+?)~~/g, '<s>$1</s>')
      .replace(/(^|\s)([#@][\w-]+)/g, '$1<span class="dn-tag">$2</span>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]);
  }

  // Caret helpers. Offsets are counted in characters of the element's text.
  function getOffset(el) {
    const sel = getSelection();
    if (!sel.rangeCount || !el.contains(sel.focusNode)) return el.textContent.length;
    const r = document.createRange();
    r.setStart(el, 0);
    r.setEnd(sel.focusNode, sel.focusOffset);
    return r.toString().length;
  }
  function setCaret(el, off) {
    el.normalize();
    const r = document.createRange();
    const t = el.firstChild;
    if (t && t.nodeType === 3) r.setStart(t, Math.max(0, Math.min(off, t.length)));
    else r.setStart(el, 0);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }
  function offsetFromPoint(el, x, y) {
    let node, off;
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) { node = p.offsetNode; off = p.offset; }
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) { node = r.startContainer; off = r.startOffset; }
    }
    if (!node || !el.contains(node)) return null;
    const r = document.createRange();
    r.setStart(el, 0);
    r.setEnd(node, off);
    return r.toString().length;
  }
  // Map a caret position in the rendered text onto the raw text by walking both in step
  // (the raw text has extra markup characters such as ** and link URLs).
  function mapOffset(prefix, raw) {
    let j = 0;
    for (const ch of prefix) {
      const k = raw.indexOf(ch, j);
      if (k < 0) return raw.length;
      j = k + 1;
    }
    return j;
  }
  function caretLine(el) {
    const sel = getSelection();
    if (!sel.rangeCount) return { first: true, last: true };
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (!rect.height) return { first: true, last: true };
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 20;
    return { first: rect.top - box.top < lh * 0.8, last: box.bottom - rect.bottom < lh * 0.8 };
  }

  function mount(root, { file_id, token }) {
    if (!document.getElementById('dyn-card-css')) {
      const st = document.createElement('style');
      st.id = 'dyn-card-css';
      st.textContent = CSS;
      document.head.append(st);
    }
    root.classList.add('dyn-card');
    root.innerHTML = '<div class="dn-msg">Loading Dynalist…</div>';

    const nodes = new Map();
    const colKey = 'dyn-collapsed-' + file_id;
    let collapsed = {};
    try { collapsed = JSON.parse(localStorage.getItem(colKey)) || {}; } catch { }
    let title = 'Dynalist', version = null, zoom = null;
    let queue = [], idMap = {}, tmpN = 0, flushing = false, flushTimer = 0, retryDelay = 0;
    let focusRec = null, pendingCaret = null, lastInput = 0, noteOpen = null, staleVersion = false;
    let statusText = '', statusErr = false, destroyed = false;
    let top, crumbsEl, statusEl, todayBtn, openA, toolsEl, bodyEl, undoBtn;

    async function api(path, body, keepalive) {
      const r = await fetch(API + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive,
        body: JSON.stringify({ token, ...body }) });
      const j = await r.json();
      if (String(j._code).toLowerCase() !== 'ok') throw Object.assign(new Error(j._msg || j._code), { code: j._code });
      return j;
    }

    function status(text, err) {
      statusText = text; statusErr = !!err;
      if (statusEl) { statusEl.textContent = text; statusEl.classList.toggle('err', !!err); }
    }

    // ---- model ----
    const N = id => nodes.get(id);
    const isClosed = n => n.children.length > 0 && n.id !== zoom && (n.id in collapsed ? collapsed[n.id] : !!n.collapsed);
    function findToday() {
      const tag = `!(${ymd(new Date())}`;
      for (const n of nodes.values()) if (n.content.includes(tag)) return n.id;
      return null;
    }
    function visible() {
      const out = [];
      const walk = id => { for (const c of N(id).children) { out.push(c); if (!isClosed(N(c))) walk(c); } };
      walk(zoom);
      return out;
    }
    function descendants(id) {   // children before parents
      const out = [];
      const walk = i => { for (const c of N(i).children) walk(c); out.push(i); };
      walk(id);
      return out;
    }
    const indexIn = id => N(N(id).parent).children.indexOf(id);

    // ---- undo ----
    // Every model change below records how to reverse itself. One user action (a key press,
    // a toolbar tap) becomes one undo step; a burst of typing in one line is one step too.
    // Deleted items come back with new ids, so `alias` maps old ids to their replacements.
    const undoStack = [], alias = {};
    let step = null, replaying = false;
    const R = id => {
      for (let i = 0; i < 100; i++) {
        if (alias[id]) id = alias[id];
        else if (idMap[id]) id = idMap[id];
        else break;
      }
      return id;
    };
    function curFocus() {
      const a = document.activeElement;
      return a && root.contains(a) && a.dataset.f ? { id: a.dataset.id, f: a.dataset.f, off: getOffset(a) } : focusRec && { ...focusRec };
    }
    function rec(inverse) {
      if (replaying) return;
      if (!step) {
        step = { ops: [], focus: curFocus() };
        queueMicrotask(endStep);   // everything one key press or tap does lands in one step
      }
      step.ops.push(inverse);
    }
    function endStep() {
      if (step?.ops.length) {
        undoStack.push(step);
        if (undoStack.length > 300) undoStack.shift();
      }
      step = null;
      updateUndoBtn();
    }
    function snapshot(id) {
      const n = N(id);
      const { content, note, checked, checkbox, heading, color } = n;
      return { id, fields: { content, note, checked, checkbox, heading, color }, kids: n.children.map(snapshot) };
    }
    function restore(tree, parent, index) {
      const id = insertAt(parent, index, tree.fields);
      alias[tree.id] = id;
      tree.kids.forEach((k, i) => restore(k, id, i));
      return id;
    }
    function undo() {
      endStep();
      const s = undoStack.pop();
      if (!s) return;
      replaying = true;
      try {
        for (const op of s.ops.reverse()) {
          const id = R(op.id);
          if (op.op === 'edit' && N(id)) editFields(id, op.fields);
          else if (op.op === 'delete' && N(id) && id !== zoom) deleteNode(id);
          else if (op.op === 'restore' && N(R(op.parent))) {
            const p = R(op.parent);
            restore(op.tree, p, Math.min(op.index, N(p).children.length));
          } else if (op.op === 'move' && N(id) && N(R(op.parent))) {
            const p = R(op.parent), cur = N(id).parent, ci = indexIn(id);
            if (p !== cur) moveNode(id, p, Math.min(op.index, N(p).children.length));
            else if (op.index < ci) moveNode(id, p, op.index);
            // Moving back down within the same parent: move the item now in that spot up instead
            // (the API is unclear about downward moves inside one parent; see top of file).
            else if (op.index > ci && N(p).children[op.index]) moveNode(N(p).children[op.index], p, ci);
          }
        }
      } finally {
        replaying = false;
        updateUndoBtn();
      }
      const f = s.focus && { ...s.focus, id: R(s.focus.id) };
      if (f && N(f.id) && !visible().includes(f.id) && f.id !== zoom) zoom = N(f.id).parent;   // undo somewhere out of view: go there
      render();
      if (f && N(f.id)) focusField(f.id, f.f === 'note' && !N(f.id).note ? 'content' : f.f, f.off);
    }

    function editFields(id, fields) {
      const old = {};
      for (const k in fields) old[k] = N(id)[k];
      rec({ op: 'edit', id, fields: old });
      Object.assign(N(id), fields);
      const pending = queue.find(c => (c.action === 'insert' && c.tmp === id) || (c.action === 'edit' && c.node_id === id));
      if (pending) Object.assign(pending, fields);
      else queue.push({ action: 'edit', node_id: id, ...fields });
      flushSoon();
    }
    // Typing: one undo step per burst of typing in the same line (a pause of 1.5 s starts a new one).
    function typedEdit(id, field, value, caretBefore) {
      const top = undoStack[undoStack.length - 1], now = Date.now();
      if (!(top && top.typing === id + field && now - top.t < 1500 && !step)) {
        endStep();
        undoStack.push({ ops: [{ op: 'edit', id, fields: { [field]: N(id)[field] } }], typing: id + field, t: now, focus: { id, f: field, off: caretBefore } });
        if (undoStack.length > 300) undoStack.shift();
        updateUndoBtn();
      }
      undoStack[undoStack.length - 1].t = now;
      replaying = true;   // already recorded above
      editFields(id, { [field]: value });
      replaying = false;
    }
    function insertAt(parent, index, fields = {}) {
      const id = 'tmp' + (++tmpN);
      const n = { id, content: '', note: '', checked: false, checkbox: false, heading: 0, color: 0, children: [], parent, ...fields };
      nodes.set(id, n);
      N(parent).children.splice(index, 0, id);
      const change = { action: 'insert', tmp: id, parent_id: parent, index, content: n.content, checkbox: n.checkbox };
      for (const k of ['note', 'checked', 'heading', 'color']) if (n[k]) change[k] = n[k];
      queue.push(change);
      rec({ op: 'delete', id });
      flushSoon();
      return id;
    }
    function moveNode(id, parent, index) {
      const n = N(id);
      rec({ op: 'move', id, parent: n.parent, index: indexIn(id) });
      const old = N(n.parent).children;
      old.splice(old.indexOf(id), 1);
      N(parent).children.splice(index, 0, id);
      n.parent = parent;
      queue.push({ action: 'move', node_id: id, parent_id: parent, index });
      flushSoon();
    }
    function deleteNode(id) {
      rec({ op: 'restore', id, tree: snapshot(id), parent: N(id).parent, index: indexIn(id) });
      const p = N(N(id).parent).children;
      p.splice(p.indexOf(id), 1);
      for (const d of descendants(id)) {   // children first, in case the API leaves them behind
        queue.push({ action: 'delete', node_id: d });
        nodes.delete(d);
      }
      flushSoon();
    }
    function renameId(tmp, real) {
      idMap[tmp] = real;
      const n = N(tmp);
      if (!n) return;
      nodes.delete(tmp);
      n.id = real;
      nodes.set(real, n);
      const sib = N(n.parent)?.children;
      if (sib) sib[sib.indexOf(tmp)] = real;
      for (const c of n.children) N(c).parent = real;
      if (tmp in collapsed) { collapsed[real] = collapsed[tmp]; delete collapsed[tmp]; saveCollapsed(); }
      if (zoom === tmp) zoom = real;
      if (focusRec?.id === tmp) focusRec.id = real;
      if (noteOpen === tmp) noteOpen = real;
      for (const el of root.querySelectorAll(`[data-id="${tmp}"]`)) el.dataset.id = real;
      updateOpenLink();
    }
    const saveCollapsed = () => localStorage.setItem(colKey, JSON.stringify(collapsed));

    // ---- sync ----
    function flushSoon(ms = 700) {
      clearTimeout(flushTimer);
      flushTimer = setTimeout(flush, ms);
    }
    const resolve = v => (v && idMap[v]) || v;
    async function flush(keepalive) {
      if (flushing || !queue.length || destroyed && !keepalive) return;
      flushing = true;
      status('Saving…');
      const taken = [], batch = [];
      while (queue.length && batch.length < 100) {
        const c = { ...queue[0] };
        delete c.tmp;
        if (c.node_id) c.node_id = resolve(c.node_id);
        if (c.parent_id) c.parent_id = resolve(c.parent_id);
        if (/^tmp/.test(c.node_id) || /^tmp/.test(c.parent_id)) break;   // wait for that insert's real id
        batch.push(c);
        taken.push(queue.shift());
      }
      try {
        if (!batch.length) throw Object.assign(new Error('Lost track of a new item'), { code: 'Stuck' });
        const r = await api('doc/edit', { file_id, changes: batch }, keepalive);
        const inserts = taken.filter(c => c.action === 'insert');
        const ids = r.new_node_ids || [];
        if (inserts.length && ids.length !== inserts.length) throw Object.assign(new Error('Unexpected reply from Dynalist'), { code: 'Ids' });
        inserts.forEach((c, i) => renameId(c.tmp, ids[i]));
        retryDelay = 0;
        staleVersion = true;   // our own change bumped the version; let the poll re-read when idle
        status(queue.length ? 'Saving…' : 'Saved');
      } catch (e) {
        if (e instanceof TypeError || e.code === 'TooManyRequests' || e.code === 'LockFail') {
          queue.unshift(...taken);
          retryDelay = Math.min((retryDelay || 2000) * 2, 60000);
          status(e.code === 'TooManyRequests' ? 'Busy, retrying…' : 'Offline, will retry…', true);
          flushing = false;
          return flushSoon(retryDelay);
        }
        queue = [];
        status('Not saved: ' + e.message + ' (reloaded)', true);
        flushing = false;
        return load();
      }
      flushing = false;
      if (queue.length) flushSoon(50);
    }

    async function load() {
      try {
        const j = await api('doc/read', { file_id });
        if (destroyed) return;
        nodes.clear();
        for (const n of j.nodes) {
          nodes.set(n.id, { content: '', note: '', checked: false, checkbox: false, heading: 0, color: 0, ...n, children: [...(n.children || [])] });
        }
        for (const n of nodes.values()) for (const c of n.children) if (N(c)) N(c).parent = n.id;
        for (const n of nodes.values()) n.children = n.children.filter(c => N(c));
        title = j.title || 'Dynalist';
        version = j.version;
        staleVersion = false;
        if (!zoom || !N(zoom)) zoom = findToday() || 'root';
        render();
      } catch (e) {
        if (!nodes.size) root.innerHTML = `<div class="dn-msg">Couldn't load Dynalist: ${esc(e.message)}</div>`;
        else status("Couldn't refresh: " + e.message, true);
      }
    }

    const typing = () => root.contains(document.activeElement) && Date.now() - lastInput < 15000;
    // When the date changes (noticed at midnight, or whenever a sleeping tab wakes up), a card
    // still showing a recent day's page moves on to today's. If today's entry doesn't exist yet,
    // or a line is being typed, it moves as soon as it can. Days older than LOOK_BACK are taken
    // to be open on purpose, and so is any day gone back to after the date changed.
    const LOOK_BACK = 14;
    let day = ymd(new Date()), leaving = null;
    function isWithin(date) {
      for (let id = zoom; id; id = N(id)?.parent) if (N(id)?.content.includes(`!(${date}`)) return true;
      return false;
    }
    function recentDayShown() {
      const now = new Date(), today = ymd(now);
      if (isWithin(today)) return null;
      const oldest = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - LOOK_BACK));
      for (let id = zoom; id; id = N(id)?.parent) {
        for (const [, d] of (N(id)?.content || '').matchAll(/!\((\d{4}-\d{2}-\d{2})/g)) {
          if (d >= oldest && d < today) return d;
        }
      }
      return null;
    }
    function rollover() {
      if (destroyed || !nodes.size) return;
      const now = ymd(new Date()), newDay = now !== day;
      if (newDay) {
        leaving = recentDayShown();
        day = now;
      }
      if (leaving && !isWithin(leaving)) leaving = null;   // already went somewhere else
      if (typing()) return;
      const today = leaving && findToday();
      if (today) {
        leaving = null;
        document.activeElement && root.contains(document.activeElement) && document.activeElement.blur();
        zoom = today;
        noteOpen = null;
      }
      if (today || newDay) render();   // a new day also changes the Today button and date labels
    }

    async function poll() {
      if (destroyed || document.hidden || !nodes.size) return;
      if (queue.length || flushing || typing()) return;
      try {
        const r = await api('doc/check_for_updates', { file_ids: [file_id] });
        const v = r.versions?.[file_id];
        if ((v !== undefined && v !== version) || staleVersion) {
          if (!queue.length && !flushing && !typing()) await load();
        }
      } catch { }
    }

    // ---- rendering ----
    function el(tag, cls, props) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (props) Object.assign(e, props);
      return e;
    }
    function editable(id, field, cls) {
      const e = el('div', cls);
      e.dataset.id = id;
      e.dataset.f = field;
      e.contentEditable = 'true';
      e.spellcheck = true;
      e.innerHTML = md(N(id)[field]);
      return e;
    }
    function rowEl(id) {
      const n = N(id);
      const row = el('div', 'dn');
      row.dataset.id = id;
      if (n.children.length) row.classList.add('has-kids');
      if (isClosed(n)) row.classList.add('closed');
      if (n.checked) row.classList.add('checked');
      const line = el('div', 'dn-line');
      // Expand/collapse sits at the right end of the line as + / −, like Dynalist's mobile view.
      const tog = n.children.length ? el('button', 'dn-tog', { innerHTML: icon(isClosed(n) ? 'plus' : 'minus'), title: isClosed(n) ? 'Expand' : 'Collapse', tabIndex: -1 }) : null;
      const bul = el('button', 'dn-bul', { title: 'Zoom in', tabIndex: -1 });
      bul.dataset.act = 'zoom';
      line.append(bul);
      if (n.checkbox) {
        const cb = el('input', 'dn-chk', { type: 'checkbox', checked: !!n.checked, tabIndex: -1 });
        cb.dataset.act = 'check';
        line.append(cb);
      }
      const c = editable(id, 'content', 'dn-c' + (n.heading ? ' h' + n.heading : ''));
      if (n.color) c.style.background = COLORS[n.color] || '';
      line.append(c);
      if (tog) { tog.dataset.act = 'toggle'; line.append(tog); }
      row.append(line);
      if (n.note || noteOpen === id) row.append(editable(id, 'note', 'dn-n'));
      if (n.children.length && !isClosed(n)) {
        const kids = el('div', 'dn-kids');
        for (const k of n.children) if (N(k)) kids.append(rowEl(k));
        row.append(kids);
      }
      return row;
    }

    // The editing toolbar shows along the bottom of the card while a line is being edited.
    const setToolsOn = on => root.classList.toggle('editing', on);

    function updateUndoBtn() {
      if (undoBtn) undoBtn.disabled = !undoStack.length && !step;
    }

    function updateOpenLink() {
      if (!openA) return;
      openA.href = `https://dynalist.io/d/${encodeURIComponent(file_id)}` + (zoom && zoom !== 'root' && !/^tmp/.test(zoom) ? '#z=' + zoom : '');
    }

    function build() {
      root.replaceChildren();
      top = el('div', 'dn-top');
      const head = el('div', 'dn-head');
      crumbsEl = el('div', 'dn-crumbs');
      statusEl = el('span', 'dn-status');
      todayBtn = el('button', 'dn-btn', { textContent: 'Today' });
      todayBtn.dataset.act = 'today';
      openA = el('a', 'dn-btn', { innerHTML: 'Open' + LINK_ICON, target: '_blank', rel: 'noopener' });
      toolsEl = el('div', 'dn-tools');
      undoBtn = el('button', 'dn-ico dn-undo', { innerHTML: icon('undo'), title: 'Undo (Ctrl+Z)', tabIndex: -1 });
      undoBtn.setAttribute('aria-label', 'Undo');
      head.append(crumbsEl, statusEl, undoBtn, todayBtn, openA);
      updateUndoBtn();
      for (const [cmd, tip] of [['outdent', 'Outdent (Shift+Tab)'], ['indent', 'Indent (Tab)'],
        ['up', 'Move up (Ctrl+Shift+↑)'], ['down', 'Move down (Ctrl+Shift+↓)'], ['sep'],
        ['checkbox', 'Toggle checkbox'], ['complete', 'Mark complete (Ctrl+Enter)'],
        ['note', 'Note (Shift+Enter)'], ['sep'], ['delete', 'Delete (Ctrl+Shift+Delete)']]) {
        if (cmd === 'sep') { toolsEl.append(el('span', 'sep')); continue; }
        const b = el('button', 'dn-ico', { innerHTML: icon(cmd), title: tip, tabIndex: -1 });
        b.setAttribute('aria-label', tip.replace(/ \(.*/, ''));
        b.dataset.cmd = cmd;
        toolsEl.append(b);
      }
      top.append(head);
      bodyEl = el('div', 'dn-body');
      root.append(top, bodyEl, toolsEl);
      status(statusText, statusErr);
    }

    function render() {
      if (destroyed) return;
      // Remember where the caret is so a re-render doesn't throw the user out of the line.
      const a = document.activeElement;
      let restore = null;
      if (a && root.contains(a) && a.dataset.f) restore = { id: a.dataset.id, f: a.dataset.f, off: getOffset(a) };
      if (!bodyEl) build();

      crumbsEl.replaceChildren();
      const chain = [];
      for (let id = zoom; id; id = N(id)?.parent) chain.unshift(id);
      chain.forEach((id, i) => {
        if (i === chain.length - 1 && chain.length > 1) return;
        if (i) crumbsEl.append(' › ');
        const b = el('button', '', { textContent: id === 'root' ? title : (N(id).content.replace(/!\([^)]*\)/g, '').trim() || '…') });
        b.dataset.act = 'crumb';
        b.dataset.id = id;
        crumbsEl.append(b);
      });
      const today = findToday();
      todayBtn.hidden = !today || today === zoom;
      updateOpenLink();

      bodyEl.replaceChildren();
      if (zoom !== 'root') {
        bodyEl.append(editable(zoom, 'content', 'dn-title'));
        if (N(zoom).note || noteOpen === zoom) bodyEl.append(editable(zoom, 'note', 'dn-n dn-zoomnote'));
      }
      const list = el('div', 'dn-list');
      for (const id of N(zoom).children) list.append(rowEl(id));
      bodyEl.append(list);
      if (!N(zoom).children.length) {   // only when there's no line to press Enter on
        const add = el('button', 'dn-add', { textContent: '+ Add item' });
        add.dataset.act = 'add';
        bodyEl.append(add);
      }

      if (restore) focusField(restore.id, restore.f, restore.off);
      if (!root.contains(document.activeElement)) setToolsOn(false);
    }

    function fieldEl(id, f) {
      return root.querySelector(`[data-id="${CSS_escape(id)}"][data-f="${f}"]`);
    }
    const CSS_escape = s => (window.CSS?.escape ? window.CSS.escape(s) : s);
    function focusField(id, f = 'content', off = Infinity) {
      const e = fieldEl(id, f);
      if (!e) return;
      pendingCaret = off;
      if (document.activeElement === e) { showRaw(e); setCaret(e, off); pendingCaret = null; }
      else e.focus();
    }
    function showRaw(e) {
      if (e.classList.contains('editing')) return;
      e.textContent = N(e.dataset.id)?.[e.dataset.f] || '';
      e.classList.add('editing');
    }
    function showRendered(e) {
      e.classList.remove('editing');
      e.innerHTML = md(N(e.dataset.id)?.[e.dataset.f] || '');
    }

    // ---- commands ----
    const caretOf = id => {
      const e = fieldEl(id, 'content');
      return e && document.activeElement === e ? getOffset(e) : (focusRec?.id === id ? focusRec.off : Infinity);
    };
    function cmd(name, id) {
      if (!id || !N(id) || id === zoom) return;
      const n = N(id), off = caretOf(id);
      const sib = N(n.parent).children, i = sib.indexOf(id);
      switch (name) {
        case 'indent': {
          if (i < 1) return;
          const p = sib[i - 1];
          if (isClosed(N(p))) { collapsed[p] = false; saveCollapsed(); }
          moveNode(id, p, N(p).children.length);
          break;
        }
        case 'outdent': {
          if (n.parent === zoom) return;
          const g = N(n.parent).parent;
          moveNode(id, g, indexIn(n.parent) + 1);
          break;
        }
        case 'up':
          if (i < 1) return;
          moveNode(id, n.parent, i - 1);
          break;
        case 'down':
          if (i >= sib.length - 1) return;
          moveNode(sib[i + 1], n.parent, i);   // move the next sibling up instead (see top of file)
          break;
        case 'checkbox':
          editFields(id, { checkbox: !n.checkbox });
          break;
        case 'complete':
          editFields(id, { checked: !n.checked });
          break;
        case 'note':
          noteOpen = id;
          render();
          return focusField(id, 'note');
        case 'delete': {
          const vis = visible(), k = vis.indexOf(id);
          const next = vis.slice(0, k).reverse().find(v => !descendants(id).includes(v)) || vis.slice(k + 1).find(v => !descendants(id).includes(v));
          deleteNode(id);
          render();
          if (next) focusField(next);
          else if (zoom !== 'root') focusField(zoom);
          return;
        }
      }
      render();
      focusField(id, 'content', off);
    }

    function onEnter(e, id) {
      const t = e.target;
      if (id === zoom) {   // Enter in the title starts a new first item
        const nid = insertAt(zoom, 0);
        render();
        return focusField(nid, 'content', 0);
      }
      const n = N(id), off = getOffset(t), text = n.content;
      const i = indexIn(id);
      if (off === 0 && text) {   // at the start of a non-empty line: open a line above
        insertAt(n.parent, i, { checkbox: n.checkbox });
        render();
        return focusField(id, 'content', 0);
      }
      const after = text.slice(off);
      if (after) editFields(id, { content: text.slice(0, off) });
      const nid = n.children.length && !isClosed(n)
        ? insertAt(id, 0, { content: after, checkbox: n.checkbox })
        : insertAt(n.parent, i + 1, { content: after, checkbox: n.checkbox });
      render();
      focusField(nid, 'content', 0);
    }

    function onBackspace(e, id) {
      const t = e.target, n = N(id);
      const sel = getSelection();
      if (id === zoom || !sel.isCollapsed || getOffset(t) !== 0 || n.children.length) return;
      const vis = visible(), k = vis.indexOf(id), prev = vis[k - 1];
      if (n.content === '') {
        e.preventDefault();
        deleteNode(id);
        render();
        if (prev) focusField(prev);
        else if (zoom !== 'root') focusField(zoom);
        return;
      }
      if (!prev || n.note) return;   // merge into the line above
      e.preventDefault();
      const p = N(prev), join = p.content.length;
      editFields(prev, { content: p.content + n.content });
      deleteNode(id);
      render();
      focusField(prev, 'content', join);
    }

    function onArrow(e, id, dir) {
      const t = e.target;
      const { first, last } = caretLine(t);
      if ((dir < 0 && !first) || (dir > 0 && !last)) return;
      const vis = zoom === 'root' ? visible() : [zoom, ...visible()];
      const k = vis.indexOf(id) + dir;
      if (k < 0 || k >= vis.length) return;
      e.preventDefault();
      focusField(vis[k], 'content', getOffset(t));
    }

    function addLinesAfter(id, lines) {
      let parent = N(id).parent, i = indexIn(id), last = id;
      if (id === zoom) { parent = zoom; i = -1; }
      for (const line of lines) last = insertAt(parent, ++i, { content: line, checkbox: N(id).checkbox && id !== zoom });
      render();
      focusField(last);
    }

    // ---- events ----
    const ac = new AbortController();
    const on = (type, fn) => root.addEventListener(type, fn, { signal: ac.signal });
    on('mousedown', e => {
      const t = e.target.closest('[data-f]');
      if (!t || t.classList.contains('editing')) return;
      if (e.target.closest('a')) { e.preventDefault(); return; }   // links open instead of editing
      const off = offsetFromPoint(t, e.clientX, e.clientY);
      pendingCaret = off == null ? Infinity : mapOffset(t.textContent.slice(0, off), N(t.dataset.id)?.[t.dataset.f] || '');
    });
    on('focusin', e => {
      const t = e.target;
      if (!t.dataset?.f) return;
      showRaw(t);
      setCaret(t, pendingCaret ?? Infinity);
      pendingCaret = null;
      focusRec = { id: t.dataset.id, f: t.dataset.f, off: getOffset(t) };
      setToolsOn(true);
    });
    on('focusout', e => {
      const t = e.target;
      if (!t.dataset?.f) return;
      focusRec = { id: t.dataset.id, f: t.dataset.f, off: getOffset(t) };
      showRendered(t);
      if (t.dataset.f === 'note' && !N(t.dataset.id)?.note) {
        if (noteOpen === t.dataset.id) noteOpen = null;
        t.remove();
      }
      flushSoon(200);
      setTimeout(() => { if (!root.contains(document.activeElement)) setToolsOn(false); }, 200);
    });
    on('input', e => {
      const t = e.target;
      if (!t.dataset?.f || !N(t.dataset.id)) return;
      const v = t.dataset.f === 'content'
        ? t.textContent.replace(/ /g, ' ').replace(/\n/g, ' ')
        : t.innerText.replace(/ /g, ' ').replace(/\n$/, '');
      lastInput = Date.now();
      const old = N(t.dataset.id)[t.dataset.f] || '';
      typedEdit(t.dataset.id, t.dataset.f, v, Math.max(0, getOffset(t) - (v.length - old.length)));
    });
    on('paste', e => {
      const t = e.target.closest('[data-f]');
      if (!t) return;
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text/plain');
      if (t.dataset.f === 'note') return document.execCommand('insertText', false, text);
      const lines = text.split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
      if (!lines.length) return;
      document.execCommand('insertText', false, lines[0]);
      if (lines.length > 1) addLinesAfter(t.dataset.id, lines.slice(1));
    });
    on('keydown', e => {
      const t = e.target;
      if (!t.dataset?.f || e.isComposing) return;
      const id = t.dataset.id, mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') { e.preventDefault(); return undo(); }
      if (mod && e.shiftKey && (e.key === 'Delete' || e.key === 'Backspace') && t.dataset.f === 'content') {
        e.preventDefault();
        return cmd('delete', id);
      }
      if (t.dataset.f === 'note') {
        if (e.key === 'Escape' || (e.key === 'Enter' && e.shiftKey)) { e.preventDefault(); focusField(id); }
        return;
      }
      if (e.key === 'Enter' && mod) { e.preventDefault(); return cmd('complete', id); }
      if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); return id === zoom ? (noteOpen = zoom, render(), focusField(zoom, 'note')) : cmd('note', id); }
      if (e.key === 'Enter') { e.preventDefault(); return onEnter(e, id); }
      if (e.key === 'Tab') { e.preventDefault(); return cmd(e.shiftKey ? 'outdent' : 'indent', id); }
      if (e.key === 'Backspace') return onBackspace(e, id);
      if ((mod || e.altKey) && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        return cmd(e.key === 'ArrowUp' ? 'up' : 'down', id);
      }
      if (mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && id !== zoom && N(id).children.length) {
        e.preventDefault();
        collapsed[id] = e.key === 'ArrowUp';
        saveCollapsed();
        render();
        return focusField(id, 'content', getOffset(t));
      }
      if (e.key === 'ArrowUp') return onArrow(e, id, -1);
      if (e.key === 'ArrowDown') return onArrow(e, id, 1);
      if (e.key === 'Escape') t.blur();
    });
    // Toolbar: pointerdown keeps the caret (and the phone keyboard) where it is.
    on('pointerdown', e => {
      if (e.target.closest('.dn-tools button, .dn-undo, .dn-tog, .dn-chk')) e.preventDefault();
    });
    on('click', e => {
      if (e.target.closest('.dn-undo')) return undo();
      const tb = e.target.closest('.dn-tools button');
      if (tb) return focusRec && cmd(tb.dataset.cmd, focusRec.id);
      const a = e.target.closest('[data-act]');
      if (!a) return;
      const id = a.dataset.id || a.closest('.dn')?.dataset.id;
      switch (a.dataset.act) {
        case 'toggle':
          collapsed[id] = !isClosed(N(id));
          saveCollapsed();
          return render();
        case 'zoom':
        case 'crumb':
          zoom = id;
          noteOpen = null;
          document.activeElement?.blur?.();
          render();
          return top.scrollIntoView({ block: 'nearest' });
        case 'today':
          zoom = findToday() || zoom;
          return render();
        case 'check':
          return editFields(id, { checked: a.checked }), render();
        case 'add': {
          const nid = insertAt(zoom, N(zoom).children.length);
          render();
          return focusField(nid);
        }
      }
    });

    // Ctrl+Z with the caret nowhere (say, right after deleting the last line) still undoes here.
    const onKey = e => {
      const a = document.activeElement;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z'
        && (!a || a === document.body) && undoStack.length) {
        e.preventDefault();
        undo();
      }
    };
    document.addEventListener('keydown', onKey, { signal: ac.signal });
    // How much of the layout viewport an on-screen keyboard covers, so the toolbar sits above it.
    const vv = window.visualViewport;
    const onViewport = () => root.style.setProperty('--kb', Math.max(0, innerHeight - vv.height - vv.offsetTop) + 'px');
    if (vv) {
      vv.addEventListener('resize', onViewport, { signal: ac.signal });
      vv.addEventListener('scroll', onViewport, { signal: ac.signal });
    }
    const onVis = () => { if (document.hidden) flush(true); else poll(); };
    const onHide = () => flush(true);
    document.addEventListener('visibilitychange', onVis, { signal: ac.signal });
    addEventListener('pagehide', onHide, { signal: ac.signal });
    const pollTimer = setInterval(poll, 30e3);
    const dayTimer = setInterval(rollover, 1e3);

    load();
    return {
      destroy() {
        flush(true);
        destroyed = true;
        clearInterval(pollTimer);
        clearInterval(dayTimer);
        clearTimeout(flushTimer);
        ac.abort();   // drops every listener this card added, so a remount doesn't double up
        root.replaceChildren();
      },
    };
  }

  window.DynCard = { mount };
})();
