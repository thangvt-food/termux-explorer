'use strict';
const $ = (s) => document.querySelector(s);
const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const params = new URLSearchParams(location.search);
const TOKEN = params.get('token') || localStorage.getItem('tx-token') || '';
if (TOKEN) localStorage.setItem('tx-token', TOKEN);
const qs = (o) => {
  const u = new URLSearchParams(o);
  if (TOKEN) u.set('token', TOKEN);
  return u.toString();
};

const prefs = (() => {
  try { return Object.assign({ hidden: false, sort: 'name', dirsFirst: true, view: 'list', overwrite: false }, JSON.parse(localStorage.getItem('tx-prefs') || '{}')); }
  catch { return { hidden: false, sort: 'name', dirsFirst: true, view: 'list', overwrite: false }; }
})();
const state = {
  path: '', entries: [], sel: null, hidden: prefs.hidden, sort: prefs.sort, dirsFirst: prefs.dirsFirst,
  view: prefs.view, history: [], hi: -1, cfg: null, finding: false, filter: '',
};
const isTouch = matchMedia('(pointer: coarse)').matches || innerWidth < 900;
function savePrefs() {
  prefs.hidden = state.hidden; prefs.sort = state.sort; prefs.dirsFirst = state.dirsFirst;
  prefs.view = state.view; prefs.overwrite = $('#overwriteChk').checked;
  localStorage.setItem('tx-prefs', JSON.stringify(prefs));
}

/* ---------- helpers ---------- */
function fmtSize(n) {
  if (n == null) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(1) : n) + ' ' + u[i];
}
function fmtTime(ms) {
  const d = new Date(ms), now = Date.now();
  const diff = now - ms;
  if (diff < 60000) return 'vừa xong';
  if (diff < 3600000) return Math.floor(diff / 60000) + ' phút trước';
  if (diff < 86400000) return Math.floor(diff / 3600000) + ' giờ trước';
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function ext(name) { return (name.match(/\.([A-Za-z0-9]+)$/) || [, ''])[1].toLowerCase(); }
function icon(e) {
  if (e.dir) return '📁';
  if (e.link) return '🔗';
  const x = ext(e.name);
  if (/^(png|jpe?g|gif|webp|bmp|svg|ico|avif|heic)$/.test(x)) return '🖼';
  if (/^(mp4|mkv|webm|mov|avi|3gp|flv|ts)$/.test(x)) return '🎞';
  if (/^(mp3|m4a|aac|ogg|opus|wav|flac|mid|amr)$/.test(x)) return '🎵';
  if (/^(zip|tar|gz|tgz|bz2|xz|7z|rar|apk|jar)$/.test(x)) return '🗜';
  if (/^(md|markdown|txt|log|pdf|docx?|epub)$/.test(x)) return '📄';
  if (/^(js|ts|tsx|jsx|py|sh|bash|go|rs|c|h|cpp|java|json|yml|yaml|toml|ini|conf|sql|css|html)$/.test(x)) return '📜';
  return '📃';
}
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  t.classList.toggle('bad', !!bad);
  clearTimeout(toast.tm);
  toast.tm = setTimeout(() => { t.hidden = true; }, 3200);
}
async function jget(url) {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({ error: 'phản hồi không phải JSON' }));
  if (!r.ok) throw new Error(j.error || ('lỗi HTTP ' + r.status));
  return j;
}
async function jpost(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('lỗi HTTP ' + r.status));
  return j;
}
const rawUrl = (p) => `/raw?${qs({ path: p })}`;

/* ---------- highlight & markdown ---------- */
const KW = new Set(('const let var function return if else elif for while class extends new await async import export from def do done then fi esac package func public private protected static final void int long float double char boolean string bool null nil true false None True False undefined try except catch finally throw throws in of typeof instanceof switch case break continue yield with as lambda self this select set unset local shift trap exec eval source').split(' '));
const TOK = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_$][\w$]*)\b/g;
const CODE_EXT = /^(js|mjs|cjs|ts|tsx|jsx|json|py|sh|bash|zsh|yaml|yml|toml|ini|conf|env|c|h|cpp|cc|java|go|rs|css|sql|php|rb|pl|lua|vue|gradle|xml|svg)$/;

function tokenize(code) {
  const toks = [];
  let last = 0, m;
  TOK.lastIndex = 0;
  while ((m = TOK.exec(code))) {
    if (m.index > last) toks.push({ t: code.slice(last, m.index) });
    const [all, com, str, num, word] = m;
    const cls = com ? 'tok-com' : str ? 'tok-str' : num ? 'tok-num' : word ? (KW.has(word) ? 'tok-kw' : (/^[\s]*\(/.test(code.slice(m.index + all.length)) ? 'tok-fn' : '')) : '';
    toks.push({ t: all, cls });
    last = m.index + all.length;
  }
  if (last < code.length) toks.push({ t: code.slice(last) });
  return toks;
}

function renderCode(code, maxLines, plain) {
  const rows = [[]];
  for (const tk of (plain ? [{ t: code }] : tokenize(code))) {
    const parts = tk.t.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (i) rows.push([]);
      if (parts[i]) rows[rows.length - 1].push({ t: parts[i], cls: tk.cls });
    }
    if (maxLines && rows.length > maxLines) break;
  }
  const cut = maxLines && rows.length > maxLines ? rows.length - maxLines : 0;
  const use = cut ? rows.slice(0, maxLines) : rows;
  const body = use.map((line) => {
    const html = line.length
      ? line.map((k) => (k.cls ? `<span class="${k.cls}">${esc(k.t)}</span>` : esc(k.t))).join('')
      : ' ';
    return `<span class="l">${html}</span>`;
  }).join('');
  return { html: `<span class="code">${body}</span>`, shown: use.length };
}

function safeUrl(u) {
  return /^(https?:|mailto:|\.?\/|#)/i.test(u) && !/^(javascript|data|vbscript):/i.test(u) ? u : '#';
}

function md2html(src) {
  const linesArr = src.split('\n');
  const out = [];
  let inCode = false, inList = null;
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|\W)\*([^*]+)\*/g, '$1<i>$2</i>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (all, alt, href) => `<img alt="${alt}" src="${safeUrl(href)}" style="max-width:100%">`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (all, txt, href) => `<a href="${safeUrl(href)}" target="_blank" rel="noopener noreferrer">${txt}</a>`);
  for (const line of linesArr) {
    if (/^```/.test(line)) {
      if (inCode) { out.push('</code></pre>'); inCode = false; }
      else { out.push('<pre><code>'); inCode = true; }
      continue;
    }
    if (inCode) { out.push(esc(line)); continue; }
    const h = line.match(/^(#{1,6})\s+(.*)/);
    if (h) { closeList(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { closeList(); out.push('<hr>'); continue; }
    const li = line.match(/^\s*([*+-]|\d+\.)\s+(.*)/);
    if (li) {
      const tag = /\d/.test(li[1]) ? 'ol' : 'ul';
      if (inList !== tag) { closeList(); out.push(`<${tag}>`); inList = tag; }
      out.push(`<li>${inline(li[2])}</li>`);
      continue;
    }
    const q = line.match(/^>\s?(.*)/);
    if (q) { closeList(); out.push(`<blockquote>${inline(q[1])}</blockquote>`); continue; }
    closeList();
    if (!line.trim()) continue;
    out.push(`<p>${inline(line)}</p>`);
  }
  if (inCode) out.push('</code></pre>');
  closeList();
  function closeList() { if (inList) { out.push(`</${inList}>`); inList = null; } }
  return out.join('\n');
}

/* ---------- navigation ---------- */
function pushHistory(p) {
  state.history = state.history.slice(0, state.hi + 1);
  state.history.push(p);
  if (state.history.length > 80) state.history.shift();
  state.hi = state.history.length - 1;
}
async function go(p, noHist) {
  try {
    const data = await jget(`/api/ls?${qs({ path: p, hidden: state.hidden ? 1 : 0, sort: state.sort })}`);
    state.path = data.path;
    state.entries = data.entries;
    state.roots = data.roots || [];
    state.finding = false;
    state.filter = '';
    $('#filterBox').value = '';
    if (!noHist) pushHistory(data.path);
    $('#pathBox').value = data.path;
    renderCrumbs(data.path, data.roots);
    renderList();
    markRoots();
    $('#side').classList.remove('on');
  } catch (e) { toast('Không mở được thư mục: ' + e.message, true); }
}
function back() { if (state.hi > 0) { state.hi--; go(state.history[state.hi], true); } }
function up() {
  if ((state.roots || []).includes(state.path.replace(/\/+$/, ''))) { toast('đang ở thư mục gốc được phép'); return; }
  const parent = state.path.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
  go(parent);
}

function renderCrumbs(p, roots) {
  const box = $('#crumbs');
  box.innerHTML = '';
  const parts = p.split('/').filter(Boolean);
  const isRoot = (roots || []).includes(p);
  box.append(el('button', 'btn small ghost', isRoot ? '★ gốc' : '/'));
  box.firstChild.onclick = () => go(isRoot ? p : (roots && roots[0]) || '/');
  let acc = '';
  parts.forEach((seg, i) => {
    acc += '/' + seg;
    const here = acc;
    box.append(el('span', 'sep', '/'));
    if (i === parts.length - 1) box.append(el('span', 'cur', esc(seg)));
    else {
      const a = el('a', null, esc(seg));
      a.href = '#' + here;
      a.onclick = (ev) => { ev.preventDefault(); go(here); };
      box.append(a);
    }
  });
  const cp = el('button', 'btn small ghost', '⧉');
  cp.title = 'Sao chép đường dẫn';
  cp.onclick = () => copy(p);
  box.append(cp);
  const ver = state.cfg && state.cfg.version ? `v${state.cfg.version}` : 'v?';
  box.append(el('span', 'ver', ver));
}

function sortLocal(list) {
  const cmp = {
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
    time: (a, b) => b.mtime - a.mtime,
    size: (a, b) => b.size - a.size,
    ext: (a, b) => ext(b.name).localeCompare(ext(a.name)) || a.name.localeCompare(b.name),
  }[state.sort];
  const arr = list.slice();
  if (state.dirsFirst) return arr.sort((a, b) => (a.dir === b.dir ? cmp(a, b) : a.dir ? -1 : 1));
  return arr.sort(cmp);
}

function visibleEntries() {
  const q = state.filter.toLowerCase();
  return sortLocal(state.entries.filter((e) => !q || e.name.toLowerCase().includes(q)));
}
function activate(e) {
  if (state.finding) { go(path_parent(e.path)); selectEntry(e); return; }
  if (e.dir) go(e.path);
  else selectEntry(e);
}

function renderList() {
  const list = visibleEntries();
  $('#list').hidden = state.view === 'grid';
  $('#grid').hidden = state.view !== 'grid';
  $('#viewBtn').innerHTML = state.view === 'grid' ? '☰<span class="lbl"> Bảng</span>' : '▦<span class="lbl"> Lưới</span>';
  $('#viewBtn').classList.toggle('on', state.view === 'grid');
  if (state.view === 'grid') renderGrid(list); else renderTable(list);
  const dirs = state.entries.filter((x) => x.dir).length;
  const bytes = state.entries.reduce((s, x) => s + (x.dir ? 0 : x.size), 0);
  const label = state.finding
    ? `tìm thấy ${state.entries.length} kết quả trong ${state.path}`
    : `${dirs} thư mục · ${state.entries.length - dirs} file · ${fmtSize(bytes)}${state.filter ? ` (hiển thị ${list.length})` : ''}`;
  $('#status').textContent = label;
  $('#topName').textContent = path_basename(state.path);
  $('#topCount').textContent = state.finding ? `${state.entries.length} kết quả` : `${state.entries.length} mục · ${fmtSize(bytes)}`;
  const tv = $('#tView');
  if (tv) tv.classList.toggle('on', state.view === 'grid');
}
const path_basename = (p) => p.replace(/\/+$/, '').split('/').pop() || '/';

function thumbFor(e) {
  const x = ext(e.name);
  if (/^(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/.test(x)) {
    const img = el('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.src = rawUrl(e.path);
    img.onerror = () => img.replaceWith(el('span', null, icon(e)));
    return img;
  }
  return el('span', null, icon(e));
}

function renderGrid(list) {
  const g = $('#grid');
  g.innerHTML = '';
  for (const e of list) {
    const c = el('div', 'card' + (state.sel && state.sel.path === e.path ? ' sel' : ''));
    const th = el('div', 'thumb');
    th.append(thumbFor(e));
    c.append(th);
    c.append(el('b', null, esc(e.name)));
    c.append(el('small', null, e.dir ? 'thư mục' : `${fmtSize(e.size)} · ${fmtTime(e.mtime)}`));
    bindItem(c, e);
    g.append(c);
  }
  if (!list.length) g.append(el('div', 'empty', 'trống'));
}

function renderTable(list) {
  const tb = $('#list tbody');
  tb.innerHTML = '';
  for (const e of list) {
    const tr = el('tr');
    if (state.sel && state.sel.path === e.path) tr.classList.add('sel');
    const name = el('td', 'name');
    name.append(el('span', 'ico', icon(e)));
    name.append(el('span', e.dir ? 'dir' : e.link ? 'lnk' : '', esc(e.name)));
    if (e.link) name.append(el('small', null, '→ ' + esc(e.target || '')));
    if (e.outside) name.append(el('small', null, '⚠ ngoài phạm vi được phép'));
    name.append(el('small', 'sub', e.dir ? 'thư mục' : `${fmtSize(e.size)} · ${fmtTime(e.mtime)}`));
    tr.append(name);
    tr.append(el('td', 'num', e.dir ? '' : fmtSize(e.size)));
    tr.append(el('td', 'time', fmtTime(e.mtime)));
    const td = el('td', 'acts');
    const kb = el('button', 'kebab', '⋮');
    kb.onclick = (ev) => { ev.stopPropagation(); openFileMenu(e, ev.clientX, ev.clientY); };
    td.append(kb);
    tr.append(td);
    bindItem(tr, e);
    tb.append(tr);
  }
  if (!list.length) tb.append(el('tr', '', '<td colspan="4" class="empty">trống</td>'));
}

function bindItem(node, e) {
  node.onclick = () => activate(e);
  node.oncontextmenu = (ev) => { ev.preventDefault(); openFileMenu(e, ev.clientX, ev.clientY); };
  let hold;
  node.addEventListener('touchstart', () => { hold = setTimeout(() => { hold = null; openFileMenu(e); }, 550); }, { passive: true });
  node.addEventListener('touchend', () => { if (hold) clearTimeout(hold); }, { passive: true });
  node.addEventListener('touchmove', () => { if (hold) { clearTimeout(hold); hold = null; } }, { passive: true });
}
const path_parent = (p) => p.split('/').slice(0, -1).join('/') || '/';

function markRoots() {
  document.querySelectorAll('.rootlink').forEach((b) => b.classList.toggle('on', sameRoot(b.dataset.p, state.path)));
}
const sameRoot = (a, b) => a === b || b.startsWith(a.replace(/\/+$/, '') + '/');

/* ---------- viewer ---------- */
function showViewer() { $('#viewer').hidden = false; }
function closeViewer() { $('#viewer').hidden = true; state.sel = null; renderList(); }

async function selectEntry(e) {
  state.sel = e;
  showViewer();
  renderList();
  $('#vname').textContent = e.name;
  $('#vactions').innerHTML = '';
  $('#vmeta').textContent = 'đang đọc…';
  $('#vbody').innerHTML = '';
  const acts = $('#vactions');
  const btn = (label, fn, cls) => { const b = el('button', 'btn small' + (cls ? ' ' + cls : ''), label); b.onclick = fn; acts.append(b); return b; };
  btn('⬇ Tải', () => location.assign(rawUrl(e.path)));
  if (!e.dir) btn('✎ Sửa', () => editFile(e));
  btn('📲 App khác', () => termuxOpen(e));
  btn('⋮ Thêm', () => openFileMenu(e));
  btn('🗑 Xoá', () => deleteEntry(e), 'danger');

  if (e.dir) return showInfo(e);
  const x = ext(e.name);
  const url = rawUrl(e.path);
  if (/^(png|jpe?g|gif|webp|bmp|avif|ico)$/.test(x)) return media(`<img src="${url}" alt="">`);
  if (x === 'svg') return media(`<iframe src="${url}"></iframe>`);
  if (/^(mp4|webm|mov|m4v|ogv|3gp)$/.test(x)) return media(`<video src="${url}" controls playsinline></video>`);
  if (/^(mp3|m4a|aac|ogg|opus|wav|flac|amr|mid)$/.test(x)) return media(`<audio src="${url}" controls></audio>`);
  if (x === 'pdf') return media(`<iframe src="${url}"></iframe>`);
  if (x === 'html' || x === 'htm') return media(`<iframe src="${url}" sandbox=""></iframe>`);
  try {
    const r = await jget(`/api/read?${qs({ path: e.path })}`);
    if (r.tooBig) {
      $('#vmeta').textContent = `file ${(r.size / 1048576).toFixed(1)} MB — vượt giới hạn xem trước`;
      const box = el('div', 'binrow');
      const b = el('button', 'btn primary', '⬇ Tải xuống');
      b.onclick = () => location.assign(url);
      box.append(b);
      $('#vbody').innerHTML = '';
      $('#vbody').append(box);
      return;
    }
    if (r.binary) { $('#vmeta').textContent = 'file nhị phân — hiển thị 512 byte đầu'; return hexPreview(e); }
    if (['md', 'markdown'].includes(x) && !params.get('raw')) {
      $('#vmeta').textContent = `${r.text.split('\n').length} dòng · ${fmtSize(r.size)} · thêm ?raw=1 vào URL để xem mã nguồn`;
      $('#vbody').innerHTML = `<div class="media md" style="text-align:left">${md2html(r.text)}</div>`;
      return;
    }
    const n = r.text.split('\n').length;
    $('#vmeta').textContent = `${n} dòng · ${fmtSize(r.size)} · ${e.mode} · ${fmtTime(e.mtime)}`;
    const plain = !CODE_EXT.test(x);
    const { html, shown } = renderCode(r.text, 6000, plain);
    $('#vbody').innerHTML = `<pre>${html}</pre>`;
    if (shown < n) $('#vbody').append(el('div', 'empty', `… còn ${n - shown} dòng nữa không hiển thị — bấm Tải để lấy bản đầy đủ`));
  } catch (err) {
    $('#vmeta').textContent = '';
    $('#vbody').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
  function media(inner) { $('#vbody').innerHTML = `<div class="media">${inner}</div>`; $('#vmeta').textContent = `${fmtSize(e.size)} · ${e.mode} · ${fmtTime(e.mtime)}`; }
}

async function showInfo(e) {
  try {
    const i = await jget(`/api/info?${qs({ path: e.path })}`);
    $('#vmeta').textContent = i.dir
      ? `${i.mode}  ·  ${i.fileCount} file bên trong  ·  ${fmtSize(i.totalBytes)}${i.countOverflow ? '+' : ''}\n${fmtTime(i.mtime)}  ·  uid ${i.uid}`
      : `${i.mode}  ·  ${fmtSize(i.size)}  ·  ${fmtTime(i.mtime)}  ·  uid ${i.uid}`;
    $('#vbody').innerHTML = `<div class="hex">${esc(i.path)}</div>`;
  } catch (err) { toast(err.message, true); }
}

async function hexPreview(e) {
  const r = await fetch(rawUrl(e.path), { headers: { range: 'bytes=0-511' } });
  const buf = new Uint8Array(await r.arrayBuffer());
  const rows = [];
  for (let i = 0; i < buf.length; i += 16) {
    const slice = buf.slice(i, i + 16);
    const hex = [...slice].map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const txt = [...slice].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
    rows.push(`${i.toString(16).padStart(8, '0')}  ${hex} |${esc(txt)}|`);
  }
  $('#vbody').innerHTML = `<div class="hex">${rows.join('\n')}</div>`;
}

function editFile(e) {
  const body = $('#vbody');
  body.innerHTML = '<textarea class="editor" spellcheck="false">đang tải…</textarea>';
  const ta = body.firstChild;
  jget(`/api/read?${qs({ path: e.path })}`).then((r) => {
    if (r.binary || r.tooBig) { body.innerHTML = `<div class="empty">${r.binary ? 'file nhị phân, không sửa được' : 'file quá lớn'}</div>`; return; }
    ta.value = r.text;
    const bar = el('div', 'binrow');
    const save = el('button', 'btn primary', '💾 Lưu');
    save.onclick = async () => {
      save.disabled = true;
      try { await jpost('/api/write', { path: e.path, content: ta.value }); toast('Đã lưu ' + e.name); load(); }
      catch (err) { toast(err.message, true); }
      save.disabled = false;
    };
    const cancel = el('button', 'btn', 'Huỷ');
    cancel.onclick = () => selectEntry(e);
    bar.append(save, cancel, el('span', 'status', `${ta.value.length} ký tự`));
    body.prepend(bar);
  }).catch((err) => { body.innerHTML = `<div class="empty">${esc(err.message)}</div>`; });
}

/* ---------- actions ---------- */
function closeSheet() { $('#sheet').hidden = true; $('#scrim').hidden = true; }
function openSheet(items, pos) {
  const s = $('#sheet');
  s.innerHTML = '';
  for (const it of items) {
    if (it === '-') { s.append(el('hr')); continue; }
    if (it.node) { it.node.hidden = false; s.append(it.node); continue; }
    const b = el('button', it.cls || '', esc(it.label));
    b.onclick = () => { closeSheet(); it.fn(); };
    s.append(b);
  }
  const asBar = isTouch || innerWidth < 900;
  s.classList.toggle('bar', asBar);
  s.style.left = s.style.top = '';
  s.hidden = false;
  if (asBar) $('#scrim').hidden = false;
  else {
    s.style.left = Math.min((pos && pos.x) || 40, innerWidth - s.offsetWidth - 10) + 'px';
    s.style.top = Math.min((pos && pos.y) || 60, Math.max(10, innerHeight - s.offsetHeight - 10)) + 'px';
  }
}
function openFileMenu(e, x, y) {
  openSheet([
    { label: e.dir ? '📂 Mở thư mục' : '👁 Xem trước', fn: () => (e.dir ? go(e.path) : selectEntry(e)) },
    { label: '⬇ Tải xuống', fn: () => location.assign(rawUrl(e.path)) },
    { label: '📲 Mở bằng app khác', fn: () => termuxOpen(e) },
    { label: '✎ Sửa file', fn: () => { selectEntry(e); editFile(e); } },
    { label: 'ℹ Thông tin', fn: () => { selectEntry(e); showInfo(e); } },
    '-',
    { label: '⧉ Sao chép đường dẫn', fn: () => copy(e.path) },
    { label: '✎ Đổi tên', fn: () => renameEntry(e) },
    { label: '🗑 Xoá', cls: 'bad', fn: () => deleteEntry(e) },
  ], { x, y });
}
function openQuickMenu() {
  openSheet([
    { label: state.view === 'grid' ? '☰ Xem dạng bảng' : '▦ Xem dạng lưới', fn: toggleView },
    { label: (state.hidden ? '🙈 Ẩn file .*' : '👁 Hiện file .*'), fn: () => { state.hidden = !state.hidden; $('#hiddenChk').checked = state.hidden; savePrefs(); load(); } },
    { label: '🔍 Tìm đệ quy theo tên', fn: find },
    { label: '📤 Tải file lên máy', fn: () => $('#uploadInput').click() },
    { label: '➕ Tạo thư mục', fn: mkdir },
    { label: '📄 Tạo file mới', fn: newfile },
    { label: '⟳ Nạp lại', fn: load },
    { label: '📂 Thư mục nhanh', fn: () => $('#side').classList.add('on') },
    '-',
    { label: '⧉ Sao chép đường dẫn hiện tại', fn: () => copy(state.path) },
    { label: '⧉ Sao chép link mở thư mục này', fn: () => copy(location.origin + '/?path=' + encodeURIComponent(state.path) + (TOKEN ? '&token=' + TOKEN : '')) },
    { label: 'ℹ Thông tin server', fn: showServerInfo },
  ]);
}
function openPathSheet() {
  $('#pathInput').value = state.path;
  openSheet([{ node: $('#pathForm') }, '-', ...(state.cfg.roots || []).map((r) => ({ label: `📂 ${r.label}`, fn: () => go(r.path) }))]);
  setTimeout(() => $('#pathInput').focus(), 60);
}
function gotoInput() {
  const v = $('#pathInput').value.trim();
  if (v) go(v);
}
function openPlusSheet() {
  openSheet([
    { label: '➕ Tạo thư mục', fn: mkdir },
    { label: '📄 Tạo file mới', fn: newfile },
    { label: '📤 Tải file từ máy lên', fn: () => $('#uploadInput').click() },
    '-',
    { label: '⌨ Nhập đường dẫn khác', fn: openPathSheet },
    { label: '🔍 Tìm đệ quy theo tên', fn: find },
    { label: state.hidden ? '🙈 Ẩn file .*' : '👁 Hiện file .*', fn: () => { state.hidden = !state.hidden; $('#hiddenChk').checked = state.hidden; savePrefs(); load(); } },
    { label: state.view === 'grid' ? '☰ Dạng bảng' : '▦ Dạng lưới', fn: toggleView },
    { label: '⬆ Lên thư mục cha', fn: up },
    { label: '⟳ Nạp lại', fn: load },
  ]);
}
function showServerInfo() {
  const c = state.cfg || {};
  alert(`Termux Explorer v${c.version}\nhttp://${c.host}:${c.port}\n${c.platform}\n\nXem được: ${(c.roots || []).map((r) => r.path).join('\n')}\nGiới hạn text: ${fmtSize(c.maxText)}\nToken: ${TOKEN ? 'đang bật' : 'không (chỉ máy này)'}`);
}
function toggleView() {
  state.view = state.view === 'grid' ? 'list' : 'grid';
  savePrefs();
  renderList();
}
function termuxOpen(e) {
  jpost('/api/open', { path: e.path }).then((r) => toast('Đã gửi tới ' + r.via)).catch((err) => toast(err.message, true));
}
function step(delta) {
  const files = visibleEntries().filter((e) => !e.dir);
  if (!files.length) return;
  const i = files.findIndex((e) => state.sel && e.path === state.sel.path);
  const next = files[Math.max(0, Math.min(files.length - 1, (i < 0 ? 0 : i + delta)))];
  if (next) selectEntry(next);
}
function bindSwipe(node, onLeft, onRight) {
  let x0 = 0, y0 = 0, t0 = 0;
  node.addEventListener('touchstart', (ev) => {
    if (ev.touches.length !== 1) return;
    x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; t0 = Date.now();
  }, { passive: true });
  node.addEventListener('touchend', (ev) => {
    const dx = ev.changedTouches[0].clientX - x0, dy = ev.changedTouches[0].clientY - y0;
    if (Date.now() - t0 > 900 || Math.abs(dx) < 70 || Math.abs(dy) > 55) return;
    if (dx < 0) onLeft(); else onRight();
  }, { passive: true });
}
function copy(text) {
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject())
    .then(() => toast('Đã chép: ' + text))
    .catch(() => prompt('Sao chép thủ công:', text));
}
async function renameEntry(e) {
  const nn = prompt('Tên mới (hoặc đường dẫn đầy đủ):', e.name);
  if (!nn) return;
  const to = nn.startsWith('/') ? nn : path_parent(e.path) + '/' + nn;
  try { await jpost('/api/rename', { from: e.path, to }); toast('Đã đổi tên'); load(); }
  catch (err) { toast(err.message, true); }
}
async function deleteEntry(e) {
  if (!confirm(`Xoá vĩnh viễn ${e.dir ? 'thư mục và toàn bộ bên trong' : 'file'}?\n${e.path}`)) return;
  try { await jpost('/api/delete', { path: e.path }); toast('Đã xoá ' + e.name); if (state.sel && state.sel.path === e.path) closeViewer(); load(); }
  catch (err) { toast(err.message, true); }
}
async function mkdir() {
  const nn = prompt('Tên thư mục mới:', 'new-folder');
  if (!nn) return;
  try { await jpost('/api/mkdir', { path: state.path + '/' + nn }); toast('Đã tạo'); load(); }
  catch (err) { toast(err.message, true); }
}
async function newfile() {
  const nn = prompt('Tên file mới:', 'untitled.txt');
  if (!nn) return;
  try { await jpost('/api/write', { path: state.path + '/' + nn, content: '' }); toast('Đã tạo'); await load(); const e = state.entries.find((x) => x.name === nn); if (e) { selectEntry(e); editFile(e); } }
  catch (err) { toast(err.message, true); }
}
function load() { return go(state.path, true); }

function upload(files) {
  const ow = $('#overwriteChk').checked;
  [...files].forEach((f, idx) => {
    const target = state.path.replace(/\/+$/, '') + '/' + f.name;
    const item = el('div', 'upitem', `${esc(f.name)} <small>${fmtSize(f.size)}</small><i></i>`);
    $('#uploads').append(item);
    const bar = item.querySelector('i');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload?${qs({ path: target, overwrite: ow ? 1 : 0 })}`);
    xhr.upload.onprogress = (ev) => { bar.style.width = (ev.loaded / ev.total * 100).toFixed(1) + '%'; };
    xhr.onload = () => {
      let msg = xhr.status === 200 ? 'xong' : (JSON.parse(xhr.responseText || '{}').error || ('HTTP ' + xhr.status));
      bar.style.background = xhr.status === 200 ? 'var(--acc)' : 'var(--bad)';
      bar.style.width = '100%';
      item.append(el('small', null, ' · ' + msg));
      if (idx === files.length - 1) load();
    };
    xhr.onerror = () => { item.append(el('small', null, ' · lỗi mạng')); };
    xhr.send(f);
  });
}

async function find() {
  const q = prompt('Tìm tên file chứa (đệ quy trong ' + state.path + '):', state.filter || '');
  if (!q) return;
  $('#status').textContent = 'đang tìm "' + q + '"…';
  try {
    const r = await jget(`/api/find?${qs({ path: state.path, q, limit: 500 })}`);
    state.entries = r.matches;
    state.finding = true;
    state.filter = '';
    renderList();
    toast(`${r.matches.length} kết quả${r.matches.length >= 500 ? ' (đã chặn ở 500)' : ''}`);
  } catch (e) { toast(e.message, true); load(); }
}

/* ---------- boot ---------- */
const on = (sel, ev, fn) => { const n = $(sel); if (n) n[ev] = fn; };
async function boot() {
  try { state.cfg = await jget(`/api/config?${qs({})}`); }
  catch (e) { document.body.innerHTML = `<div class="empty">${esc(e.message)}<br><br>Thử: <code>cd /root/termux-explorer && ./explorer.sh start</code></div>`; return; }
  const roots = el('div');
  for (const r of state.cfg.roots) {
    const b = el('button', 'rootlink', `<b>${esc(r.label)}</b><span>${esc(r.path)}</span>`);
    b.dataset.p = r.path;
    b.onclick = () => { go(r.path); $('#side').classList.remove('on'); };
    roots.append(b);
  }
  $('#roots').append(roots);
  const built = state.cfg.build ? new Date(state.cfg.build).toLocaleString('vi-VN') : '?';
  $('#sidefoot').textContent = `v${state.cfg.version} (build ${built})\n${state.cfg.platform}\n${state.cfg.termux ? 'Termux: có' : 'Termux: không thấy'}\nhttp://${state.cfg.host}:${state.cfg.port}`;

  $('#hiddenChk').checked = state.hidden;
  $('#sortSel').checked = state.dirsFirst;
  $('#sortBox').value = state.sort;
  $('#overwriteChk').checked = prefs.overwrite;
  $('#overwriteChk').onchange = savePrefs;

  const start = params.get('path') || state.cfg.start;
  pushHistory(start);
  go(start, true);

  on('#goBtn', 'onclick', () => go($('#pathBox').value.trim()));
  on('#pathBox', 'onkeydown', (ev) => { if (ev.key === 'Enter') go($('#pathBox').value.trim()); });
  on('#backBtn', 'onclick', back);
  on('#upBtn', 'onclick', up);
  on('#sideBtn', 'onclick', () => $('#side').classList.toggle('on'));
  on('#moreBtn', 'onclick', openQuickMenu);
  on('#viewBtn', 'onclick', toggleView);
  on('#refreshBtn', 'onclick', load);
  on('#mkdirBtn', 'onclick', mkdir);
  on('#newfileBtn', 'onclick', newfile);
  on('#findBtn', 'onclick', find);
  on('#vclose', 'onclick', closeViewer);
  on('#vprev', 'onclick', () => step(-1));
  on('#vnext', 'onclick', () => step(1));
  on('#hiddenChk', 'onchange', (ev) => { state.hidden = ev.target.checked; savePrefs(); load(); });
  on('#sortSel', 'onchange', (ev) => { state.dirsFirst = ev.target.checked; savePrefs(); renderList(); });
  on('#sortBox', 'onchange', (ev) => { state.sort = ev.target.value; savePrefs(); load(); });
  on('#filterBox', 'oninput', (ev) => { state.filter = ev.target.value.trim(); renderList(); });
  on('#uploadInput', 'onchange', (ev) => { upload(ev.target.files); ev.target.value = ''; });
  on('#scrim', 'onclick', closeSheet);
  on('#titleBtn', 'onclick', openPathSheet);
  on('#pathGo', 'onclick', gotoInput);
  on('#pathInput', 'onkeydown', (ev) => { if (ev.key === 'Enter') { gotoInput(); closeSheet(); } });
  on('#tRoot', 'onclick', () => $('#side').classList.toggle('on'));
  on('#tUp', 'onclick', up);
  on('#tRefresh', 'onclick', load);
  on('#tView', 'onclick', toggleView);
  on('#tFind', 'onclick', find);
  on('#tPlus', 'onclick', openPlusSheet);
  document.addEventListener('click', (ev) => { if (!ev.target.closest('#sheet, button, tr, .card, input, select')) closeSheet(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.target.matches('input,textarea,select')) {
      if (ev.key === 'Escape') ev.target.blur();
      return;
    }
    if (ev.key === 'Escape') { if (!$('#sheet').hidden) return closeSheet(); if (!$('#viewer').hidden) return closeViewer(); $('#side').classList.remove('on'); }
    if (ev.key === 'Backspace') back();
    if (ev.key === 'r') load();
    if (ev.key === 'h') { $('#hiddenChk').checked = state.hidden = !state.hidden; savePrefs(); load(); }
    if (ev.key === 'g') toggleView();
    if (ev.key === '/') { ev.preventDefault(); $('#filterBox').focus(); }
    if (!$('#viewer').hidden && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) { ev.preventDefault(); step(ev.key === 'ArrowLeft' ? -1 : 1); }
  });
  bindSwipe($('#viewer'), () => step(1), () => step(-1));
  bindSwipe($('#listwrap'), () => {}, () => up());
  let dragHot = 0;
  document.addEventListener('dragover', (ev) => { ev.preventDefault(); $('#status').textContent = 'thả file để tải lên ' + state.path; dragHot = 1; });
  document.addEventListener('dragleave', () => { if (dragHot) { dragHot = 0; load(); } });
  document.addEventListener('drop', (ev) => {
    ev.preventDefault();
    if (ev.dataTransfer.files.length) upload(ev.dataTransfer.files);
  });
}
boot();
