(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const main = $('#main');
  let user = null;
  let filter = 'all';
  let authMode = 'login';

  /* ---------- helpers ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }

  async function api(method, url, body) {
    const opts = { method, headers: {}, credentials: 'same-origin' };
    if (method !== 'GET' && method !== 'DELETE') { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body || {}); }
    let res;
    try { res = await fetch(url, opts); } catch { throw new Error('Cannot reach the server. Check your connection.'); }
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    if (res.status === 401 && !url.startsWith('/api/login') && !url.startsWith('/api/signup') && user) {
      user = null; renderChrome(); go('#/login'); toast('Your session ended. Please log in again.');
      throw new Error('Session ended.');
    }
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function confirmDialog(title, body, okLabel) {
    const d = $('#confirm');
    $('#confirm-title').textContent = title; $('#confirm-body').textContent = body; $('#confirm-ok').textContent = okLabel;
    return new Promise((resolve) => {
      d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
      d.returnValue = 'cancel'; d.showModal();
    });
  }

  const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const fmtDate = (s) => new Date(s + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  function focusMain() { main.focus({ preventScroll: true }); }

  /* ---------- chrome ---------- */
  function renderChrome() {
    $('#logout').hidden = !user;
    const who = $('#who'); who.hidden = !user; who.textContent = user ? user.email : '';
  }

  function applyTheme(t) { document.documentElement.dataset.theme = t; try { localStorage.setItem('theme', t); } catch { /* ignore */ } }
  (function initTheme() {
    let t = null; try { t = localStorage.getItem('theme'); } catch { /* ignore */ }
    if (!t) t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    applyTheme(t);
  })();
  $('#theme').addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  $('#logout').addEventListener('click', async () => {
    try { await api('POST', '/api/logout'); } catch { /* ignore */ }
    user = null; renderChrome(); go('#/login');
  });

  /* ---------- auth view ---------- */
  function authView() {
    const signup = authMode === 'signup';
    const err = h('p', { class: 'error', role: 'alert', id: 'auth-error' });
    const email = h('input', { type: 'email', id: 'email', autocomplete: 'email', 'aria-describedby': 'auth-error', inputmode: 'email' });
    const pw = h('input', { type: 'password', id: 'password', autocomplete: signup ? 'new-password' : 'current-password', 'aria-describedby': 'auth-error' });
    const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    const EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.9 10.9 0 0 1 12 19c-7 0-11-7-11-7a19.8 19.8 0 0 1 5.06-5.94M9.9 4.24A10.9 10.9 0 0 1 12 4c7 0 11 7 11 7a19.9 19.9 0 0 1-3.17 4.19M14.12 14.12A3 3 0 1 1 9.88 9.88"/><path d="M1 1l22 22"/></svg>';
    const eye = h('button', { type: 'button', class: 'pw-toggle', 'aria-label': 'Show password', 'aria-pressed': 'false', onclick: () => {
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      eye.innerHTML = show ? EYE_OFF : EYE;
      eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      eye.setAttribute('aria-pressed', String(show));
      pw.focus();
    } });
    eye.innerHTML = EYE;
    const btn = h('button', { class: 'btn primary block', type: 'submit' }, signup ? 'Create account' : 'Log in');
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const em = email.value.trim(), p = pw.value;
      if (!em && !p) { err.textContent = 'Enter your email and password.'; email.focus(); return; }
      if (!em) { err.textContent = 'Enter your email.'; email.focus(); return; }
      if (!p) { err.textContent = 'Enter your password.'; pw.focus(); return; }
      btn.disabled = true;
      try {
        const r = await api('POST', signup ? '/api/signup' : '/api/login', { email: em, password: p });
        user = r.user; renderChrome(); go('#/');
      } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
    } },
      h('label', { for: 'email' }, 'Email'), email,
      h('label', { for: 'password' }, signup ? 'Password (at least 8 characters)' : 'Password'), h('div', { class: 'pw-wrap' }, pw, eye),
      err, btn);
    const toggle = h('button', { type: 'button', onclick: () => { authMode = signup ? 'login' : 'signup'; render(authView()); } }, signup ? 'Log in' : 'Sign up');
    return h('section', { class: 'auth card' },
      h('h1', {}, signup ? 'Create your account' : 'Welcome back'),
      form,
      h('p', { class: 'switch' }, signup ? 'Already have an account? ' : 'New here? ', toggle));
  }

  function render(node) { main.replaceChildren(node); focusMain(); const f = $('input', main); if (f && main.querySelector('.auth')) f.focus(); }

  /* ---------- lists view ---------- */
  async function listsView() {
    main.replaceChildren(h('p', { class: 'muted' }, 'Loading…')); focusMain();
    let lists;
    try { lists = (await api('GET', '/api/lists')).lists; } catch (e) { if (user) main.replaceChildren(h('p', { class: 'error' }, e.message)); return; }
    const input = h('input', { type: 'text', id: 'new-list', maxlength: 100, placeholder: 'New list name, e.g. Groceries', 'aria-label': 'New list name' });
    const err = h('p', { class: 'error', role: 'alert' });
    const add = h('form', { class: 'add', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!input.value.trim()) { err.textContent = 'Give the list a name first.'; input.focus(); return; }
      try { await api('POST', '/api/lists', { name: input.value }); listsView(); } catch (ex) { err.textContent = ex.message; }
    } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Add list'));

    const ul = h('ul', { class: 'plain' });
    for (const l of lists) ul.append(listRow(l));
    main.replaceChildren(
      h('h1', {}, 'Your lists'), add, err,
      lists.length ? ul : h('div', { class: 'empty card' }, h('p', {}, 'No lists yet.'), h('p', {}, 'Name your first list above to get started.'))
    );
  }

  function listRow(l) {
    const li = h('li', { class: 'list-row' });
    const link = h('a', { href: `#/list/${l.id}` }, l.name);
    const badge = h('span', { class: 'badge' + (l.open_count ? ' open' : '') }, `${l.open_count} open`);
    const del = h('button', { class: 'btn small', type: 'button', 'aria-label': `Delete list ${l.name}`, onclick: () => deleteList(l) }, 'Delete');
    li.append(link, badge, del);
    return li;
  }

  async function deleteList(l) {
    const msg = l.total_count ? `“${l.name}” and its ${plural(l.total_count, 'item')} will be removed permanently.` : `“${l.name}” will be removed permanently.`;
    if (!(await confirmDialog('Delete this list?', msg, 'Delete list'))) return;
    try { await api('DELETE', `/api/lists/${l.id}`); toast('List deleted'); if (location.hash !== '#/') location.hash = '#/'; else route(); } catch (e) { toast(e.message); }
  }

  /* ---------- single list view ---------- */
  async function listView(id) {
    main.replaceChildren(h('p', { class: 'muted' }, 'Loading…')); focusMain();
    let data;
    try { data = await api('GET', `/api/lists/${id}/items`); } catch (e) {
      if (!user) return;
      main.replaceChildren(h('p', { class: 'error' }, e.message), h('a', { class: 'back', href: '#/' }, '← Back to lists')); return;
    }
    drawList(data.list, data.items);
  }

  function drawList(list, items) {
    const open = items.filter((i) => !i.done).length;
    list.open_count = open; list.total_count = items.length;

    const titleBtn = h('button', { class: 'btn small', type: 'button', onclick: () => renameList(list, items) }, 'Rename');
    const delBtn = h('button', { class: 'btn small', type: 'button', onclick: () => deleteList(list) }, 'Delete list');

    const input = h('input', { type: 'text', maxlength: 500, placeholder: 'Add an item', 'aria-label': 'New item text' });
    const due = h('input', { type: 'date', 'aria-label': 'Due date (optional)', class: 'due-input' });
    const err = h('p', { class: 'error', role: 'alert' });
    const add = h('form', { class: 'add', novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      if (!input.value.trim()) { err.textContent = 'Type something for the item first.'; input.focus(); return; }
      try {
        const r = await api('POST', `/api/lists/${list.id}/items`, { text: input.value, due_date: due.value || null });
        items.push(r.item); drawList(list, items); $('input[type=text]', main).focus();
      } catch (ex) { err.textContent = ex.message; }
    } }, input, due, h('button', { class: 'btn primary', type: 'submit' }, 'Add'));

    const mk = (key, label) => h('button', { class: 'btn small', type: 'button', 'aria-pressed': String(filter === key), onclick: () => { filter = key; drawList(list, items); } }, label);
    const doneCount = items.length - open;
    const filters = h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter items' },
      mk('all', 'All'), mk('open', 'Open'), mk('done', 'Done'), h('span', { class: 'spacer' }),
      doneCount ? h('button', { class: 'btn small', type: 'button', onclick: async () => {
        if (!(await confirmDialog('Clear completed items?', `${plural(doneCount, 'done item')} will be removed permanently.`, 'Clear'))) return;
        try { await api('DELETE', `/api/lists/${list.id}/completed`); const keep = items.filter((i) => !i.done); items.length = 0; items.push(...keep); drawList(list, items); toast('Cleared'); } catch (ex) { toast(ex.message); }
      } }, 'Clear completed') : null);

    const sorted = [...items].sort((a, b) => Number(a.done) - Number(b.done));  // server order within each group
    const shown = sorted.filter((i) => filter === 'all' || (filter === 'open' ? !i.done : i.done));
    const ul = h('ul', { class: 'plain' });
    for (const it of shown) ul.append(itemRow(list, items, it));

    let empty = null;
    if (!items.length) empty = h('div', { class: 'empty card' }, h('p', {}, 'This list is empty.'), h('p', {}, 'Add your first item above.'));
    else if (!shown.length) empty = h('div', { class: 'empty card' }, h('p', {}, filter === 'open' ? 'Nothing left to do. 🎉' : 'Nothing is marked done yet.'));

    main.replaceChildren(
      h('a', { class: 'back', href: '#/' }, '← All lists'),
      h('div', { class: 'title-row' }, h('h1', {}, list.name), titleBtn, delBtn),
      h('p', { class: 'muted sub' }, `${open} open · ${doneCount} done`),
      add, err, items.length ? filters : null, empty || ul);
  }

  async function renameList(list, items) {
    const name = prompt('Rename list', list.name);
    if (name === null) return;
    if (!name.trim()) { toast('A list needs a name.'); return; }
    try { const r = await api('PATCH', `/api/lists/${list.id}`, { name }); list.name = r.list.name; drawList(list, items); toast('Renamed'); } catch (e) { toast(e.message); }
  }

  function itemRow(list, items, it) {
    const li = h('li', { class: 'item' + (it.done ? ' done' : '') });
    const cb = h('input', { type: 'checkbox', checked: it.done, 'aria-label': `${it.done ? 'Mark not done' : 'Mark done'}: ${it.text}`, onchange: async () => {
      try { const r = await api('PATCH', `/api/items/${it.id}`, { done: cb.checked }); Object.assign(it, r.item); drawList(list, items); }
      catch (e) { cb.checked = !cb.checked; toast(e.message); }
    } });
    const overdue = it.due_date && !it.done && it.due_date < today();
    const body = h('div', { class: 'body' },
      h('div', { class: 'text' }, it.text),
      it.due_date ? h('span', { class: 'due' + (overdue ? ' overdue' : '') }, (overdue ? 'Overdue · ' : 'Due ') + fmtDate(it.due_date)) : null);
    const edit = h('button', { class: 'btn small', type: 'button', 'aria-label': `Edit: ${it.text}`, onclick: () => editRow(list, items, it, li) }, 'Edit');
    const del = h('button', { class: 'btn small', type: 'button', 'aria-label': `Delete: ${it.text}`, onclick: async () => {
      try { await api('DELETE', `/api/items/${it.id}`); items.splice(items.indexOf(it), 1); drawList(list, items); } catch (e) { toast(e.message); }
    } }, 'Delete');
    const grip = h('button', { class: 'grip', type: 'button', 'aria-label': `Reorder: ${it.text}. Drag, or use the up and down arrow keys.`, title: 'Drag to reorder' }, '⠿');
    grip.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const same = items.filter((x) => x.done === it.done);
      const i = same.indexOf(it), j = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (j < 0 || j >= same.length) return;
      const a = items.indexOf(it), b = items.indexOf(same[j]);
      [items[a], items[b]] = [items[b], items[a]];
      saveOrder(list, items); drawList(list, items);
      const again = [...main.querySelectorAll('.grip')].find((g) => g.getAttribute('aria-label').startsWith(`Reorder: ${it.text}.`));
      if (again) again.focus();
    });
    grip.addEventListener('pointerdown', (e) => startDrag(e, li, list, items, it));
    li.dataset.id = it.id;
    li.append(grip, cb, body, h('div', { class: 'actions' }, edit, del));
    return li;
  }

  async function saveOrder(list, items) {
    // open items first (as shown), then done items
    const ordered = [...items.filter((i) => !i.done), ...items.filter((i) => i.done)];
    try { await api('PUT', `/api/lists/${list.id}/order`, { ids: ordered.map((i) => i.id) }); } catch (e) { toast(e.message); }
  }

  function startDrag(e, li, list, items, it) {
    if (e.button > 0) return;
    e.preventDefault();
    const ul = li.parentElement;
    li.classList.add('dragging');
    const move = (ev) => {
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      const target = over && over.closest('.item');
      if (!target || target === li || target.parentElement !== ul) return;
      const other = items.find((x) => String(x.id) === target.dataset.id);
      if (!other || other.done !== it.done) return; // done items stay below open ones
      const r = target.getBoundingClientRect();
      ul.insertBefore(li, ev.clientY < r.top + r.height / 2 ? target : target.nextSibling);
    };
    const end = () => {
      document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', end);
      li.classList.remove('dragging');
      const order = [...ul.querySelectorAll('.item')].map((n) => Number(n.dataset.id));
      const byId = new Map(items.map((x) => [x.id, x]));
      const shown = order.map((id) => byId.get(id));
      const hidden = items.filter((x) => !order.includes(x.id));
      items.splice(0, items.length, ...shown, ...hidden);
      saveOrder(list, items); drawList(list, items);
    };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
  }

  function editRow(list, items, it, li) {
    const t = h('input', { type: 'text', value: it.text, maxlength: 500, 'aria-label': 'Item text' });
    const d = h('input', { type: 'date', value: it.due_date || '', 'aria-label': 'Due date' });
    const err = h('p', { class: 'error full', role: 'alert' });
    const form = h('form', { class: 'edit-form grow', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      if (!t.value.trim()) { err.textContent = 'Item text cannot be empty.'; t.focus(); return; }
      try { const r = await api('PATCH', `/api/items/${it.id}`, { text: t.value, due_date: d.value || null }); Object.assign(it, r.item); drawList(list, items); }
      catch (ex) { err.textContent = ex.message; }
    }, onkeydown: (e) => { if (e.key === 'Escape') drawList(list, items); } },
      t, d, h('button', { class: 'btn primary small', type: 'submit' }, 'Save'),
      h('button', { class: 'btn small', type: 'button', onclick: () => drawList(list, items) }, 'Cancel'), err);
    li.replaceChildren(form); t.focus(); t.select();
  }

  /* ---------- router ---------- */
  async function route() {
    if (user === undefined) return;
    const hash = location.hash || '#/';
    if (!user) {
      if (hash !== '#/login') { history.replaceState(null, '', '#/login'); }
      authMode = authMode || 'login';
      return render(authView());
    }
    if (hash === '#/login') { history.replaceState(null, '', '#/'); }
    const m = hash.match(/^#\/list\/(\d+)$/);
    if (m) return listView(Number(m[1]));
    return listsView();
  }

  window.addEventListener('hashchange', route);

  (async function boot() {
    user = undefined;
    try { user = (await api('GET', '/api/me')).user; } catch { user = null; }
    renderChrome(); route();
  })();
})();
