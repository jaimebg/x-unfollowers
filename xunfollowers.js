/*
 * X Unfollowers — muestra qué cuentas que sigues en X no te siguen de vuelta.
 * Uso: abre x.com con tu sesión iniciada, pega este código en la consola y pulsa Enter.
 * No envía datos a ningún servidor: todo ocurre en tu navegador.
 * https://github.com/jaimebg/x-unfollowers — Licencia MIT
 */
(() => {
  'use strict';

  const HOST_ID = 'xu-host';
  const existing = document.getElementById(HOST_ID);
  if (existing) {
    if (typeof existing.__xuShow === 'function') existing.__xuShow();
    return;
  }

  // Token público del cliente web de X (el mismo que usa x.com).
  const BEARER =
    'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const API = location.origin + '/i/api/1.1';
  const PAGE = 100;
  const DEFAULTS = { delayMin: 6, delayMax: 10, cooldownMin: 12, dryRun: false };

  // ── Utilidades ────────────────────────────────────────────────────────
  const cookie = (name) => {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
    return m ? m[1] : null;
  };
  const myId = () => (decodeURIComponent(cookie('twid') || '').match(/u=(\d+)/) || [])[1] || null;

  const headers = (extra) => ({
    authorization: BEARER,
    'x-csrf-token': cookie('ct0') || '',
    'x-twitter-auth-type': 'OAuth2Session',
    'x-twitter-active-user': 'yes',
    ...extra,
  });

  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v ? JSON.parse(v) : d;
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
        return true;
      } catch {
        return false;
      }
    },
    del(k) {
      try {
        localStorage.removeItem(k);
      } catch {
        /* sin almacenamiento */
      }
    },
  };

  // Espera cancelable; calcula por reloj para no desviarse en pestañas en segundo plano.
  const wait = (ms, isCancelled, onTick) =>
    new Promise((resolve) => {
      const end = Date.now() + ms;
      const tick = () => {
        const left = end - Date.now();
        if ((isCancelled && isCancelled()) || left <= 0) return resolve();
        if (onTick) onTick(left);
        setTimeout(tick, Math.min(250, left));
      };
      tick();
    });

  const resetWait = (resp, fallbackMs) => {
    const reset = Number(resp.headers.get('x-rate-limit-reset'));
    if (!reset) return fallbackMs;
    return Math.min(Math.max(reset * 1000 - Date.now() + 3000, 5000), 20 * 60000);
  };

  const rand = (a, b) => a + Math.random() * (b - a);
  const clock = (ms) => {
    const s = Math.ceil(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const compact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 });
  const ago = (t) => {
    const mins = Math.round((Date.now() - t) / 60000);
    if (mins < 1) return 'hace un momento';
    if (mins < 60) return `hace ${mins} min`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `hace ${hrs} h`;
    const days = Math.round(hrs / 24);
    return `hace ${days} ${days === 1 ? 'día' : 'días'}`;
  };

  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else if (k in n) n[k] = v;
        else n.setAttribute(k, v);
      }
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
    return n;
  };

  // ── Estado ────────────────────────────────────────────────────────────
  const S = {
    me: myId(),
    users: [],
    byId: new Map(),
    total: null,
    scannedAt: null,
    partial: false,
    scanning: false,
    scanStop: false,
    scanMsg: '',
    tab: 'non',
    q: '',
    sort: 'recent',
    hideVerified: false,
    hidePrivate: false,
    selected: new Set(),
    status: new Map(), // id → queued | working | done | error
    limit: PAGE,
    queue: null,
    whitelist: {},
    settings: { ...DEFAULTS, ...store.get('xu:settings', {}) },
  };
  const key = (name) => `xu:${name}:${S.me}`;

  const saveCache = () => {
    if (!S.scannedAt || S.partial) return;
    const users = S.users.filter((u) => !u.gone).map(({ gone, err, ...u }) => u);
    if (!store.set(key('scan'), { at: S.scannedAt, users })) store.del(key('scan'));
  };
  const setUsers = (users) => {
    S.users = users;
    S.byId = new Map(users.map((u) => [u.id, u]));
  };
  const loadCache = () => {
    S.whitelist = store.get(key('whitelist'), {});
    const c = store.get(key('scan'), null);
    if (c && Array.isArray(c.users)) {
      setUsers(c.users);
      S.scannedAt = c.at;
    }
  };
  const saveWhitelist = () => store.set(key('whitelist'), S.whitelist);

  const mapUser = (u, order) => ({
    id: u.id_str,
    handle: u.screen_name,
    name: u.name || u.screen_name,
    bio: u.description || '',
    img: u.profile_image_url_https || '',
    followers: u.followers_count || 0,
    verified: !!(u.verified || u.ext_is_blue_verified),
    protected: !!u.protected,
    followsMe: !!u.followed_by,
    order,
  });

  const inTab = (u, tab) => {
    if (tab === 'mutual') return u.followsMe;
    if (u.followsMe) return false;
    return tab === 'white' ? !!S.whitelist[u.id] : !S.whitelist[u.id];
  };
  const countTab = (tab) => S.users.reduce((n, u) => n + (!u.gone && inTab(u, tab) ? 1 : 0), 0);

  const SORTS = {
    recent: (a, b) => a.order - b.order,
    oldest: (a, b) => b.order - a.order,
    fewest: (a, b) => a.followers - b.followers,
    most: (a, b) => b.followers - a.followers,
    name: (a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }),
  };

  const visible = () => {
    const q = S.q.trim().toLowerCase();
    return S.users
      .filter((u) => {
        if (!inTab(u, S.tab)) return false;
        if (u.gone && S.status.get(u.id) !== 'done') return false;
        if (S.hideVerified && u.verified) return false;
        if (S.hidePrivate && u.protected) return false;
        if (!q) return true;
        return (
          u.handle.toLowerCase().includes(q) ||
          u.name.toLowerCase().includes(q) ||
          u.bio.toLowerCase().includes(q)
        );
      })
      .sort(SORTS[S.sort]);
  };
  const selectable = (u) => {
    const st = S.status.get(u.id);
    return !u.gone && (!st || st === 'error');
  };

  // ── API de X ──────────────────────────────────────────────────────────
  const fetchTotal = async () => {
    try {
      let cursor = '-1';
      let total = 0;
      for (let i = 0; i < 10 && cursor !== '0'; i++) {
        const r = await fetch(
          `${API}/friends/ids.json?user_id=${S.me}&count=5000&stringify_ids=true&cursor=${cursor}`,
          { headers: headers(), credentials: 'include' },
        );
        if (!r.ok) return total || null;
        const d = await r.json();
        total += (d.ids || []).length;
        cursor = d.next_cursor_str || '0';
      }
      return total || null;
    } catch {
      return null;
    }
  };

  const scan = async () => {
    if (S.scanning || S.queue) return;
    S.scanning = true;
    S.scanStop = false;
    S.scanMsg = '';
    S.partial = true;
    S.scannedAt = null;
    S.total = null;
    S.limit = PAGE;
    S.selected.clear();
    S.status.clear();
    setUsers([]);
    update();
    try {
      S.total = await fetchTotal();
      let cursor = '-1';
      let order = 0;
      while (cursor !== '0' && !S.scanStop) {
        const r = await fetch(
          `${API}/friends/list.json?count=200&cursor=${cursor}&skip_status=true&include_user_entities=false&include_ext_is_blue_verified=1`,
          { headers: headers(), credentials: 'include' },
        );
        if (r.status === 429) {
          await wait(
            resetWait(r, 5 * 60000),
            () => S.scanStop,
            (left) => {
              S.scanMsg = `X limitó las peticiones. Reanudando en ${clock(left)}…`;
              renderBanner();
            },
          );
          S.scanMsg = '';
          continue;
        }
        if (r.status === 401 || r.status === 403) throw new Error('Tu sesión de X no es válida. Recarga x.com e inténtalo de nuevo.');
        if (!r.ok) throw new Error(`X respondió con un error (${r.status}).`);
        const d = await r.json();
        for (const raw of d.users || []) {
          if (!raw || !raw.id_str || S.byId.has(raw.id_str)) continue;
          const u = mapUser(raw, order++);
          S.users.push(u);
          S.byId.set(u.id, u);
        }
        cursor = d.next_cursor_str || '0';
        update();
        if (cursor !== '0') await wait(700, () => S.scanStop);
      }
      if (S.scanStop) {
        toast('Escaneo detenido. Los resultados están incompletos.');
      } else {
        S.partial = false;
        S.scannedAt = Date.now();
        saveCache();
        toast(`Escaneo completo: ${countTab('non') + countTab('white')} cuentas no te siguen.`);
      }
    } catch (e) {
      toast(e && e.message ? e.message : 'No se pudo completar el escaneo.', true);
    } finally {
      S.scanning = false;
      update();
    }
  };

  const unfollowOne = async (id) => {
    if (S.settings.dryRun) {
      await wait(350);
      return { type: 'ok' };
    }
    let r;
    try {
      r = await fetch(`${API}/friendships/destroy.json`, {
        method: 'POST',
        credentials: 'include',
        headers: headers({ 'content-type': 'application/x-www-form-urlencoded' }),
        body: `user_id=${encodeURIComponent(id)}`,
      });
    } catch {
      return { type: 'error', msg: 'Error de red' };
    }
    if (r.ok) return { type: 'ok' };
    if (r.status === 429) return { type: 'rate' };
    if (r.status === 404) return { type: 'error', msg: 'La cuenta ya no existe' };
    if (r.status === 401 || r.status === 403) {
      let detail = '';
      try {
        detail = (await r.json()).errors?.[0]?.message || '';
      } catch {
        /* sin cuerpo */
      }
      return { type: 'fatal', msg: `X rechazó la acción (${r.status})${detail ? `: ${detail}` : ''}` };
    }
    return { type: 'error', msg: `Error ${r.status}` };
  };

  const runQueue = async (ids) => {
    const Q = (S.queue = { total: ids.length, done: 0, failed: 0, stop: false, msg: '', fatal: '' });
    ids.forEach((id) => S.status.set(id, 'queued'));
    S.selected.clear();
    update();
    let streak = 0;
    for (let i = 0; i < ids.length && !Q.stop; i++) {
      const id = ids[i];
      const u = S.byId.get(id);
      if (!u) continue;
      S.status.set(id, 'working');
      Q.msg = `Dejando de seguir a @${u.handle}…`;
      update();

      let res = await unfollowOne(id);
      for (let attempt = 1; res.type === 'rate' && attempt <= 3 && !Q.stop; attempt++) {
        await wait(
          S.settings.cooldownMin * 60000 * 2 ** (attempt - 1),
          () => Q.stop,
          (left) => {
            Q.msg = `X limitó las acciones. Reanudando en ${clock(left)}…`;
            renderBanner();
          },
        );
        if (!Q.stop) res = await unfollowOne(id);
      }

      if (res.type === 'ok') {
        u.gone = true;
        S.status.set(id, 'done');
        Q.done++;
        streak = 0;
        saveCache();
      } else if (res.type === 'rate') {
        S.status.delete(id);
        if (!Q.stop) Q.fatal = 'X sigue limitando las acciones. Inténtalo más tarde.';
        break;
      } else {
        S.status.set(id, 'error');
        u.err = res.type === 'fatal' ? '' : res.msg;
        Q.failed++;
        if (res.type === 'fatal') Q.fatal = res.msg;
        else if (++streak >= 3) Q.fatal = 'Tres errores seguidos; se detuvo por seguridad.';
        if (Q.fatal) break;
      }
      update();
      if (i < ids.length - 1) {
        await wait(
          rand(S.settings.delayMin, S.settings.delayMax) * 1000,
          () => Q.stop,
          (left) => {
            Q.msg = `Siguiente en ${Math.ceil(left / 1000)} s…`;
            renderBanner();
          },
        );
      }
    }
    for (const id of ids) {
      const st = S.status.get(id);
      if (st === 'queued' || st === 'working') S.status.delete(id);
    }
    S.queue = null;
    const sim = S.settings.dryRun ? ' (simulación)' : '';
    const base = `Dejaste de seguir a ${Q.done} de ${Q.total}${sim}.`;
    toast(Q.fatal ? `${base} ${Q.fatal}` : base, !!Q.fatal);
    update();
  };

  // ── Interfaz ──────────────────────────────────────────────────────────
  const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.app {
  --bg:#000; --panel:#16181c; --panel2:#202327; --line:#2f3336; --text:#e7e9ea; --muted:#8b98a5;
  --accent:#1d9bf0; --danger:#f4212e; --ok:#00ba7c; --gold:#ffd400;
  position:fixed; inset:0; z-index:2147483000; display:flex; flex-direction:column;
  background:var(--bg); color:var(--text);
  font:15px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
}
.app.light { --bg:#fff; --panel:#f7f9f9; --panel2:#eff3f4; --line:#e1e8ed; --text:#0f1419; --muted:#536471; }
.app.dim { --bg:#15202b; --panel:#1e2732; --panel2:#273340; --line:#38444d; }
.wrap { width:100%; max-width:860px; margin:0 auto; padding:0 16px; }
button, input, select { font:inherit; color:inherit; }
button { cursor:pointer; border:0; background:none; }
button:disabled { opacity:.45; cursor:default; }
:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }

.top { border-bottom:1px solid var(--line); }
.top .wrap { display:flex; align-items:center; gap:12px; height:60px; }
.brand { font-weight:800; font-size:19px; letter-spacing:-.01em; }
.sub { color:var(--muted); font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.grow { flex:1; min-width:0; }
.btn { height:36px; padding:0 16px; border-radius:999px; font-weight:700; font-size:14px; border:1px solid var(--line); white-space:nowrap; }
.btn:hover:not(:disabled) { background:var(--panel2); }
.btn.primary { background:var(--text); color:var(--bg); border-color:transparent; }
.btn.primary:hover:not(:disabled) { background:var(--text); opacity:.88; }
.btn.danger { background:var(--danger); color:#fff; border-color:transparent; }
.btn.danger:hover:not(:disabled) { background:var(--danger); opacity:.88; }
.icon { width:36px; height:36px; border-radius:50%; font-size:17px; display:grid; place-items:center; }
.icon:hover { background:var(--panel2); }

.banner { border-bottom:1px solid var(--line); background:var(--panel); }
.banner .wrap { display:flex; align-items:center; gap:14px; padding-top:10px; padding-bottom:10px; }
.banner .msg { font-size:14px; }
.banner .msg b { font-variant-numeric:tabular-nums; }
.track { height:4px; border-radius:2px; background:var(--line); overflow:hidden; margin-top:7px; }
.fill { height:100%; background:var(--accent); border-radius:2px; transition:width .3s; }
.fill.indet { width:35%; animation:slide 1.2s infinite ease-in-out; }
@keyframes slide { from { transform:translateX(-100%);} to { transform:translateX(300%);} }

.tabs { border-bottom:1px solid var(--line); }
.tabs .wrap { display:flex; }
.tab { flex:1; height:50px; color:var(--muted); font-weight:600; position:relative; }
.tab:hover { background:var(--panel); }
.tab.on { color:var(--text); font-weight:700; }
.tab.on::after { content:""; position:absolute; left:50%; bottom:0; width:56px; height:4px; margin-left:-28px; border-radius:2px; background:var(--accent); }
.tab .n { margin-left:6px; font-size:13px; font-variant-numeric:tabular-nums; }

.tools .wrap { display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding-top:12px; padding-bottom:12px; }
.search { flex:1 1 220px; height:38px; padding:0 16px; border-radius:999px; border:1px solid transparent; background:var(--panel2); }
.search::placeholder { color:var(--muted); }
.search:focus { outline:none; border-color:var(--accent); background:var(--bg); }
select { height:38px; padding:0 12px; border-radius:999px; border:1px solid var(--line); background:var(--bg); }
.chip { height:38px; padding:0 14px; border-radius:999px; border:1px solid var(--line); font-size:14px; font-weight:600; }
.chip.on { background:var(--accent); border-color:var(--accent); color:#fff; }
.link { color:var(--accent); font-size:14px; font-weight:600; padding:6px 4px; }
.link:hover:not(:disabled) { text-decoration:underline; }
.count { color:var(--muted); font-size:13px; margin-left:auto; }

.list { flex:1; overflow-y:auto; overscroll-behavior:contain; }
.row { display:flex; align-items:center; gap:12px; padding:12px 8px; border-bottom:1px solid var(--line); cursor:default; }
.row.pick { cursor:pointer; }
.row.pick:hover { background:var(--panel); }
.row.sel { background:color-mix(in srgb, var(--accent) 10%, transparent); }
.row.gone { opacity:.5; }
.row input[type=checkbox] { width:18px; height:18px; accent-color:var(--accent); margin:0 2px; cursor:pointer; flex:none; }
.box { width:22px; flex:none; }
.av { width:44px; height:44px; border-radius:50%; background:var(--panel2); flex:none; object-fit:cover; }
.av.ph { display:grid; place-items:center; color:#fff; font-weight:700; font-size:18px; }
.who { flex:1; min-width:0; }
.line1 { display:flex; align-items:center; gap:5px; min-width:0; }
.name { font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.badge { flex:none; width:16px; height:16px; border-radius:50%; background:var(--accent); color:#fff; font-size:10px; font-weight:900; display:grid; place-items:center; }
.lock { flex:none; font-size:12px; }
.handle { color:var(--muted); text-decoration:none; font-size:14px; }
.handle:hover { text-decoration:underline; }
.bio { color:var(--muted); font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-top:2px; }
.meta { flex:none; text-align:right; color:var(--muted); font-size:13px; font-variant-numeric:tabular-nums; min-width:72px; }
.meta b { display:block; color:var(--text); font-size:14px; }
.star { flex:none; width:36px; height:36px; border-radius:50%; font-size:19px; color:var(--muted); display:grid; place-items:center; }
.star:hover { background:color-mix(in srgb, var(--gold) 15%, transparent); color:var(--gold); }
.star.on { color:var(--gold); }
.state { flex:none; font-size:13px; font-weight:600; min-width:72px; text-align:right; }
.state.done { color:var(--ok); } .state.error { color:var(--danger); } .state.queued, .state.working { color:var(--muted); }

.empty { text-align:center; padding:72px 24px; color:var(--muted); }
.empty h2 { color:var(--text); font-size:26px; font-weight:800; letter-spacing:-.02em; margin:0 0 8px; }
.empty p { margin:0 auto 20px; max-width:420px; }
.empty .btn { height:44px; padding:0 28px; font-size:16px; }
.empty small { display:block; margin-top:18px; font-size:12px; }

.bar { border-top:1px solid var(--line); background:var(--bg); }
.bar .wrap { display:flex; align-items:center; gap:12px; height:62px; }
.bar .sel-n { font-weight:700; }
.bar .hint { color:var(--muted); font-size:13px; }

.veil { position:absolute; inset:0; background:rgba(91,112,131,.4); display:grid; place-items:center; padding:16px; z-index:2; }
.modal { width:100%; max-width:440px; background:var(--bg); border-radius:16px; padding:24px; box-shadow:0 8px 40px rgba(0,0,0,.4); border:1px solid var(--line); max-height:100%; overflow:auto; }
.modal h3 { margin:0 0 8px; font-size:20px; font-weight:800; }
.modal p { margin:0 0 12px; color:var(--muted); font-size:14px; }
.modal .acts { display:flex; justify-content:flex-end; gap:8px; margin-top:20px; }
.field { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 0; border-bottom:1px solid var(--line); font-size:14px; }
.field:last-of-type { border-bottom:0; }
.field small { display:block; color:var(--muted); font-size:12px; margin-top:2px; }
.field input[type=number] { width:64px; height:34px; border-radius:8px; border:1px solid var(--line); background:var(--bg); text-align:center; }
.field input[type=checkbox] { width:18px; height:18px; accent-color:var(--accent); }
.nums { display:flex; align-items:center; gap:6px; color:var(--muted); flex:none; }
.note { background:color-mix(in srgb, var(--gold) 14%, transparent); border-radius:10px; padding:10px 12px; font-size:13px; color:var(--text); }

.toast { position:absolute; left:50%; bottom:78px; transform:translateX(-50%); background:var(--accent); color:#fff; padding:10px 18px; border-radius:8px; font-size:14px; font-weight:600; max-width:min(560px, calc(100% - 32px)); z-index:3; box-shadow:0 4px 20px rgba(0,0,0,.3); }
.toast.bad { background:var(--danger); }
.pill { font-size:11px; font-weight:700; padding:3px 8px; border-radius:999px; background:var(--gold); color:#000; }
`;

  const host = el('div', { id: HOST_ID });
  const root = host.attachShadow({ mode: 'open' });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  } catch {
    root.append(el('style', { text: CSS }));
  }
  // Evita que los atajos de teclado de X se disparen al escribir aquí.
  for (const type of ['keydown', 'keypress', 'keyup']) {
    host.addEventListener(type, (e) => {
      if (type === 'keydown' && e.key === 'Escape') closeModal();
      e.stopPropagation();
    });
  }

  const R = {};
  const theme = () => {
    const m = getComputedStyle(document.body).backgroundColor.match(/\d+/g);
    if (!m) return '';
    const [r, g, b] = m.map(Number);
    if (r + g + b > 600) return 'light';
    return r + g + b > 40 ? 'dim' : '';
  };

  const TABS = [
    ['non', 'No te siguen'],
    ['white', 'Lista blanca'],
    ['mutual', 'Mutuos'],
  ];

  const build = () => {
    R.sub = el('div', { class: 'sub' });
    R.sim = el('span', { class: 'pill', text: 'SIMULACIÓN', title: 'No se deja de seguir a nadie' });
    R.scan = el('button', { class: 'btn', onclick: scan });
    R.top = el(
      'header',
      { class: 'top' },
      el(
        'div',
        { class: 'wrap' },
        el('div', { class: 'grow' }, el('div', { class: 'brand', text: 'X Unfollowers' }), R.sub),
        R.sim,
        R.scan,
        el('button', { class: 'icon', title: 'Ajustes', 'aria-label': 'Ajustes', text: '⚙', onclick: openSettings }),
        el('button', { class: 'icon', title: 'Cerrar', 'aria-label': 'Cerrar', text: '✕', onclick: hide }),
      ),
    );

    R.bMsg = el('div', { class: 'msg' });
    R.bFill = el('div', { class: 'fill' });
    R.bStop = el('button', {
      class: 'btn',
      text: 'Detener',
      onclick: () => {
        if (S.queue) S.queue.stop = true;
        if (S.scanning) S.scanStop = true;
      },
    });
    R.banner = el(
      'div',
      { class: 'banner' },
      el('div', { class: 'wrap' }, el('div', { class: 'grow' }, R.bMsg, el('div', { class: 'track' }, R.bFill)), R.bStop),
    );

    R.tabBtns = {};
    R.tabs = el(
      'nav',
      { class: 'tabs' },
      el(
        'div',
        { class: 'wrap' },
        TABS.map(([id, label]) => {
          const n = el('span', { class: 'n' });
          const b = el(
            'button',
            {
              class: 'tab',
              onclick: () => {
                S.tab = id;
                S.limit = PAGE;
                R.list.scrollTop = 0;
                update();
              },
            },
            label,
            n,
          );
          R.tabBtns[id] = { b, n };
          return b;
        }),
      ),
    );

    R.search = el('input', {
      class: 'search',
      type: 'search',
      placeholder: 'Buscar por nombre, usuario o bio',
      'aria-label': 'Buscar',
      oninput: (e) => {
        S.q = e.target.value;
        S.limit = PAGE;
        renderTools();
        renderList();
      },
    });
    R.sort = el(
      'select',
      {
        'aria-label': 'Ordenar',
        onchange: (e) => {
          S.sort = e.target.value;
          renderList();
        },
      },
      [
        ['recent', 'Seguidos recientemente'],
        ['oldest', 'Seguidos hace más tiempo'],
        ['fewest', 'Menos seguidores'],
        ['most', 'Más seguidores'],
        ['name', 'Nombre (A–Z)'],
      ].map(([value, text]) => el('option', { value, text })),
    );
    const chip = (prop, text) =>
      el('button', {
        class: 'chip',
        text,
        onclick: () => {
          S[prop] = !S[prop];
          S.limit = PAGE;
          update();
        },
      });
    R.chipV = chip('hideVerified', 'Ocultar verificados');
    R.chipP = chip('hidePrivate', 'Ocultar privados');
    R.selAll = el('button', {
      class: 'link',
      onclick: () => {
        const list = visible().filter(selectable);
        const all = list.length > 0 && list.every((u) => S.selected.has(u.id));
        list.forEach((u) => (all ? S.selected.delete(u.id) : S.selected.add(u.id)));
        update();
      },
    });
    R.count = el('span', { class: 'count' });
    R.tools = el('div', { class: 'tools' }, el('div', { class: 'wrap' }, R.search, R.sort, R.chipV, R.chipP, R.selAll, R.count));

    R.rows = el('div', { class: 'wrap' });
    R.list = el(
      'main',
      {
        class: 'list',
        onscroll: () => {
          if (R.list.scrollTop + R.list.clientHeight > R.list.scrollHeight - 600 && S.limit < R.shown) {
            S.limit += PAGE;
            renderList();
          }
        },
      },
      R.rows,
    );

    R.selN = el('span', { class: 'sel-n' });
    R.hint = el('span', { class: 'hint grow' });
    R.go = el('button', { class: 'btn danger', text: 'Dejar de seguir', onclick: confirmUnfollow });
    R.bar = el('footer', { class: 'bar' }, el('div', { class: 'wrap' }, R.selN, R.hint, R.go));

    R.app = el('div', { class: 'app' }, R.top, R.banner, R.tabs, R.tools, R.list, R.bar);
    root.append(R.app);
  };

  const renderTop = () => {
    R.app.className = `app ${theme()}`;
    R.sim.hidden = !S.settings.dryRun;
    R.scan.hidden = !S.users.length;
    R.scan.disabled = S.scanning || !!S.queue;
    R.scan.textContent = 'Volver a escanear';
    if (S.scanning) R.sub.textContent = 'Escaneando tu lista de seguidos…';
    else if (S.scannedAt) R.sub.textContent = `Sigues a ${S.users.filter((u) => !u.gone).length} cuentas · escaneado ${ago(S.scannedAt)}`;
    else if (S.users.length) R.sub.textContent = 'Escaneo incompleto';
    else R.sub.textContent = 'Descubre quién no te sigue de vuelta';
  };

  const renderBanner = () => {
    const Q = S.queue;
    R.banner.hidden = !S.scanning && !Q;
    if (R.banner.hidden) return;
    R.bMsg.replaceChildren();
    if (Q) {
      R.bMsg.append(el('b', { text: `${Q.done} / ${Q.total}` }), ` · ${Q.msg}`);
      R.bFill.className = 'fill';
      R.bFill.style.width = `${(Q.done / Q.total) * 100}%`;
    } else {
      const n = S.users.length;
      R.bMsg.append(el('b', { text: S.total ? `${n} / ${S.total}` : `${n}` }), ` · ${S.scanMsg || 'Leyendo cuentas que sigues…'}`);
      R.bFill.className = S.total ? 'fill' : 'fill indet';
      R.bFill.style.width = S.total ? `${Math.min(100, (n / S.total) * 100)}%` : '';
    }
  };

  const renderTabs = () => {
    for (const [id] of TABS) {
      R.tabBtns[id].b.className = S.tab === id ? 'tab on' : 'tab';
      R.tabBtns[id].n.textContent = S.users.length ? String(countTab(id)) : '';
    }
  };

  const renderTools = () => {
    R.tabs.hidden = R.tools.hidden = !S.users.length;
    R.chipV.className = S.hideVerified ? 'chip on' : 'chip';
    R.chipP.className = S.hidePrivate ? 'chip on' : 'chip';
    const list = visible();
    const pick = list.filter(selectable);
    R.selAll.hidden = S.tab !== 'non' || !pick.length;
    const all = pick.length > 0 && pick.every((u) => S.selected.has(u.id));
    R.selAll.textContent = all ? 'Quitar selección' : `Seleccionar todos (${pick.length})`;
    R.selAll.disabled = !!S.queue || S.scanning;
    R.count.textContent = S.q || S.hideVerified || S.hidePrivate ? `${list.length} resultados` : '';
  };

  const STATE_TEXT = { queued: 'En cola', working: 'Procesando…', done: 'Dejado de seguir', error: 'Error' };

  const row = (u) => {
    const st = S.status.get(u.id);
    const canPick = S.tab === 'non' && selectable(u) && !S.queue && !S.scanning;
    const sel = S.selected.has(u.id);
    const toggle = () => {
      if (!canPick) return;
      if (S.selected.has(u.id)) S.selected.delete(u.id);
      else S.selected.add(u.id);
      update();
    };
    const letter = el('div', {
      class: 'av ph',
      text: (u.name.trim()[0] || '?').toUpperCase(),
      style: `background:hsl(${(Number(u.id.slice(-4)) * 37) % 360} 45% 42%)`,
    });
    let img = letter;
    if (u.img) {
      img = el('img', {
        class: 'av',
        alt: '',
        loading: 'lazy',
        referrerPolicy: 'no-referrer',
        src: u.img.replace('_normal.', '_x96.'),
      });
      let retried = false;
      img.addEventListener('error', () => {
        if (!retried) {
          retried = true;
          img.src = u.img;
        } else img.replaceWith(letter);
      });
    }
    const starred = !!S.whitelist[u.id];
    return el(
      'div',
      {
        class: `row${canPick ? ' pick' : ''}${sel ? ' sel' : ''}${u.gone ? ' gone' : ''}`,
        onclick: (e) => {
          if (!e.target.closest('a,button,input')) toggle();
        },
      },
      S.tab === 'non' &&
        el(
          'div',
          { class: 'box' },
          selectable(u) &&
            el('input', {
              type: 'checkbox',
              checked: sel,
              disabled: !canPick,
              'aria-label': `Seleccionar a @${u.handle}`,
              onchange: toggle,
            }),
        ),
      img,
      el(
        'div',
        { class: 'who' },
        el(
          'div',
          { class: 'line1' },
          el('span', { class: 'name', text: u.name }),
          u.verified && el('span', { class: 'badge', text: '✓', title: 'Verificado' }),
          u.protected && el('span', { class: 'lock', text: '🔒', title: 'Cuenta privada' }),
        ),
        el('a', {
          class: 'handle',
          href: `https://x.com/${u.handle}`,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: `@${u.handle}`,
        }),
        u.bio && el('div', { class: 'bio', text: u.bio.replace(/\s+/g, ' ') }),
      ),
      st
        ? el('div', { class: `state ${st}`, text: st === 'error' && u.err ? u.err : STATE_TEXT[st] })
        : el('div', { class: 'meta' }, el('b', { text: compact.format(u.followers) }), 'seguidores'),
      S.tab !== 'mutual' &&
        !u.gone &&
        el('button', {
          class: starred ? 'star on' : 'star',
          text: starred ? '★' : '☆',
          title: starred ? 'Quitar de la lista blanca' : 'Añadir a la lista blanca (no se dejará de seguir)',
          'aria-label': starred ? `Quitar a @${u.handle} de la lista blanca` : `Añadir a @${u.handle} a la lista blanca`,
          disabled: !!S.queue,
          onclick: () => {
            if (starred) delete S.whitelist[u.id];
            else S.whitelist[u.id] = u.handle;
            S.selected.delete(u.id);
            saveWhitelist();
            update();
          },
        }),
    );
  };

  const emptyState = (title, text, action) =>
    el('div', { class: 'empty' }, el('h2', { text: title }), el('p', { text }), action);

  const renderList = () => {
    if (!S.me || !cookie('ct0')) {
      R.rows.replaceChildren(
        emptyState('Inicia sesión en X', 'Abre x.com, inicia sesión y vuelve a abrir X Unfollowers en esa pestaña.'),
      );
      return;
    }
    if (!S.users.length) {
      R.rows.replaceChildren(
        S.scanning
          ? emptyState('Escaneando…', 'Las cuentas irán apareciendo aquí a medida que se leen.')
          : emptyState(
              '¿Quién no te sigue de vuelta?',
              'Revisa las cuentas que sigues en X y elige a cuáles dejar de seguir.',
              [
                el('button', { class: 'btn primary', text: 'Escanear', onclick: scan }),
                el('small', { text: 'Todo se ejecuta en tu navegador. No se envía nada a terceros.' }),
              ],
            ),
      );
      return;
    }
    const list = visible();
    R.shown = list.length;
    if (!list.length) {
      const msg =
        S.q || S.hideVerified || S.hidePrivate
          ? ['Sin resultados', 'Ninguna cuenta coincide con los filtros.']
          : S.tab === 'non'
            ? ['Todo en orden', 'Todas las cuentas que sigues te siguen o están en tu lista blanca.']
            : S.tab === 'white'
              ? ['Lista blanca vacía', 'Marca con ☆ las cuentas que quieres conservar aunque no te sigan.']
              : ['Sin mutuos', 'Ninguna de las cuentas que sigues te sigue de vuelta.'];
      R.rows.replaceChildren(emptyState(msg[0], msg[1]));
      return;
    }
    R.rows.replaceChildren(...list.slice(0, S.limit).map(row));
  };

  const renderBar = () => {
    const n = S.selected.size;
    R.bar.hidden = S.tab !== 'non' || !S.users.length;
    R.selN.textContent = n === 1 ? '1 seleccionada' : `${n} seleccionadas`;
    R.hint.textContent = n ? '' : 'Marca las cuentas que quieres dejar de seguir';
    R.go.disabled = !n || !!S.queue || S.scanning;
    R.go.textContent = n ? `Dejar de seguir (${n})` : 'Dejar de seguir';
  };

  const update = () => {
    renderTop();
    renderBanner();
    renderTabs();
    renderTools();
    renderList();
    renderBar();
  };

  // ── Modales y avisos ──────────────────────────────────────────────────
  let toastTimer;
  const toast = (text, bad) => {
    if (R.toast) R.toast.remove();
    R.toast = el('div', { class: bad ? 'toast bad' : 'toast', role: 'status', text });
    R.app.append(R.toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => R.toast && R.toast.remove(), bad ? 9000 : 4500);
  };

  function closeModal() {
    if (R.veil) R.veil.remove();
    R.veil = null;
  }
  const openModal = (...kids) => {
    closeModal();
    R.veil = el(
      'div',
      {
        class: 'veil',
        onclick: (e) => {
          if (e.target === R.veil) closeModal();
        },
      },
      el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, kids),
    );
    R.app.append(R.veil);
    const first = R.veil.querySelector('button, input');
    if (first) first.focus();
  };

  function confirmUnfollow() {
    const ids = S.users.filter((u) => S.selected.has(u.id) && selectable(u)).map((u) => u.id);
    if (!ids.length) return;
    const avg = (S.settings.delayMin + S.settings.delayMax) / 2;
    const secs = (ids.length - 1) * avg;
    const eta = secs < 60 ? 'menos de 1 min' : `alrededor de ${Math.round(secs / 60)} min`;
    openModal(
      el('h3', { text: ids.length === 1 ? '¿Dejar de seguir a 1 cuenta?' : `¿Dejar de seguir a ${ids.length} cuentas?` }),
      el('p', {
        text: `Tardará ${eta}, con pausas entre cada una. Mantén esta pestaña abierta; puedes detenerlo en cualquier momento.`,
      }),
      S.settings.dryRun
        ? el('div', { class: 'note', text: 'Modo simulación activo: no se dejará de seguir a nadie.' })
        : el('div', {
            class: 'note',
            text: 'X puede limitar o restringir cuentas que hacen muchas acciones automatizadas. Mejor en tandas pequeñas.',
          }),
      el(
        'div',
        { class: 'acts' },
        el('button', { class: 'btn', text: 'Cancelar', onclick: closeModal }),
        el('button', {
          class: 'btn danger',
          text: 'Dejar de seguir',
          onclick: () => {
            closeModal();
            runQueue(ids);
          },
        }),
      ),
    );
  }

  function openSettings() {
    const s = S.settings;
    const num = (value, min) => el('input', { type: 'number', min, step: 1, value });
    const dMin = num(s.delayMin, 2);
    const dMax = num(s.delayMax, 2);
    const cool = num(s.cooldownMin, 1);
    const dry = el('input', { type: 'checkbox', checked: s.dryRun });
    const file = el('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: importWhitelist });
    const field = (title, help, control) =>
      el('label', { class: 'field' }, el('span', null, title, help && el('small', { text: help })), control);
    openModal(
      el('h3', { text: 'Ajustes' }),
      field(
        'Espera entre cada cuenta',
        'Segundos, al azar entre mínimo y máximo',
        el('span', { class: 'nums' }, dMin, '–', dMax),
      ),
      field('Pausa si X limita las acciones', 'Minutos; se duplica en cada reintento', cool),
      field('Modo simulación', 'Recorre la cola sin dejar de seguir a nadie', dry),
      el(
        'div',
        { class: 'field' },
        el('span', null, 'Lista blanca', el('small', { text: `${Object.keys(S.whitelist).length} cuentas guardadas` })),
        el(
          'span',
          { class: 'nums' },
          el('button', { class: 'link', text: 'Exportar', onclick: exportWhitelist }),
          el('button', { class: 'link', text: 'Importar', onclick: () => file.click() }),
          file,
        ),
      ),
      el(
        'div',
        { class: 'field' },
        el('span', null, 'Escaneo guardado', el('small', { text: 'Se guarda en este navegador' })),
        el('button', {
          class: 'link',
          text: 'Borrar',
          disabled: S.scanning || !!S.queue,
          onclick: () => {
            store.del(key('scan'));
            setUsers([]);
            S.scannedAt = null;
            S.selected.clear();
            S.status.clear();
            closeModal();
            update();
          },
        }),
      ),
      el(
        'div',
        { class: 'acts' },
        el('button', { class: 'btn', text: 'Cancelar', onclick: closeModal }),
        el('button', {
          class: 'btn primary',
          text: 'Guardar',
          onclick: () => {
            const lo = Math.max(2, Math.round(Number(dMin.value)) || DEFAULTS.delayMin);
            const hi = Math.max(lo, Math.round(Number(dMax.value)) || lo);
            S.settings = {
              delayMin: lo,
              delayMax: hi,
              cooldownMin: Math.max(1, Math.round(Number(cool.value)) || DEFAULTS.cooldownMin),
              dryRun: dry.checked,
            };
            store.set('xu:settings', S.settings);
            closeModal();
            update();
          },
        }),
      ),
    );
  }

  function exportWhitelist() {
    const data = Object.entries(S.whitelist).map(([id, handle]) => ({ id, handle }));
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = el('a', { href: url, download: 'x-unfollowers-lista-blanca.json' });
    R.app.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importWhitelist(e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data)) throw new Error('formato');
      const byHandle = new Map(S.users.map((u) => [u.handle.toLowerCase(), u]));
      let added = 0;
      for (const item of data) {
        const handle = String(typeof item === 'string' ? item : (item && item.handle) || '').replace(/^@/, '');
        const known = byHandle.get(handle.toLowerCase());
        const id = (item && typeof item === 'object' && item.id && String(item.id)) || (known && known.id);
        if (!id || !/^\d+$/.test(id) || S.whitelist[id]) continue;
        S.whitelist[id] = handle || (S.byId.get(id) || {}).handle || '';
        S.selected.delete(id);
        added++;
      }
      saveWhitelist();
      closeModal();
      update();
      toast(`${added} cuentas añadidas a la lista blanca.`);
    } catch {
      toast('El archivo no tiene un formato válido.', true);
    }
  }

  // ── Mostrar / ocultar ─────────────────────────────────────────────────
  let prevOverflow = '';
  function show() {
    prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    host.style.display = '';
    update();
  }
  function hide() {
    host.style.display = 'none';
    document.documentElement.style.overflow = prevOverflow;
    if (S.queue) console.info('[X Unfollowers] Sigue trabajando en segundo plano. Vuelve a abrirlo para ver el progreso.');
  }
  host.__xuShow = show;

  window.addEventListener('beforeunload', (e) => {
    if (S.queue || S.scanning) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  if (S.me) loadCache();
  build();
  document.documentElement.append(host);
  show();
})();
