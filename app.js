
(() => {
'use strict';
const $ = s => document.querySelector(s);
const CFG = window.BARISHAL_CONFIG || {};
const MAX = CFG.MAX_MESSAGE || 500;
const PAGES = ['home','guidelines','privacy','terms','contact','chat'];
const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|net|org|io|me|bd|xyz|ly|gg|co|app|link|to)\b)/i;
const configured = CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !/YOUR_/.test(CFG.SUPABASE_URL + CFG.SUPABASE_ANON_KEY);
const sb = configured && window.supabase ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { realtime: { params: { eventsPerSecond: 10 } } }) : null;
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
let dev = store.get('bs_dev') || store.get('dk_dev'); if (!dev) dev = rid(); store.set('bs_dev', dev); // old key is read once so existing bans still apply
const root = document.documentElement;

let mode = 'idle';           // idle | wait | inviting | chat | gone
let lobby = null, room = null, myId = '', pid = null, pdev = null;
let blocked = new Set(), skip = new Map(), log = [], full = [], ready = false;
let inviteT = null, readyT = null, typingOut = false, typingT = null, hideT = null, sentTimes = [], gotTimes = [], lobbyUp = false, dropped = false;
let curRoute = 'home', onlineN = null, statusMsg = null, titleBase = 'Looking for a stranger…', partnerTyping = false;
const EMOJIS = ['❤️', '😂', '😮', '😍', '😢', '😡'];
const ID_RE = /^[0-9a-f]{16}$/;
const byId = new Map();
let replyTo = null, sheet = null, reactTimes = [];
let nextArmed = false, nextT = null, sound = (store.get('bs_sound') || store.get('dk_sound')) === '1', actx = null, pendingSeen = false;

(function contact() {
  const c = $('#contactText'); c.textContent = '';
  if (CFG.CONTACT_EMAIL) { const a = document.createElement('a'); a.href = 'mailto:' + CFG.CONTACT_EMAIL; a.textContent = CFG.CONTACT_EMAIL; c.append('Questions, appeals or safety concerns: ', a); }
  else c.textContent = 'Contact details are coming soon.';
})();
$('#input').maxLength = MAX;
const accepted = () => sessionStorage.getItem('bs_ok') === '1';
const el = (tag, cls, txt) => { const n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; };
const toast = t => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 3000); };

// ---------- theme, sound, viewport ----------
const mq = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : mq.matches;
function paintTheme() {
  root.dataset.mode = isDark() ? 'dark' : 'light'; $('#themeSwitch').classList.toggle('on', isDark());
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = isDark() ? 'hsl(14 14% 9%)' : 'hsl(38 36% 96%)';
}
function setTheme(t) { root.dataset.theme = t; store.set('bs_theme', t); paintTheme(); }
if (mq.addEventListener) mq.addEventListener('change', paintTheme);
$('#themeBtn').onclick = $('#themeRow').onclick = () => setTheme(isDark() ? 'light' : 'dark');
paintTheme();

function paintSound() { $('#soundLabel').textContent = 'Sound: ' + (sound ? 'on' : 'off'); }
function ping() {
  if (!sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain(), n = actx.currentTime;
    o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(.0001, n); g.gain.exponentialRampToValueAtTime(.12, n + .02); g.gain.exponentialRampToValueAtTime(.0001, n + .25);
    o.connect(g); g.connect(actx.destination); o.start(); o.stop(n + .26);
  } catch (e) {}
}
$('#soundBtn').onclick = () => { sound = !sound; store.set('bs_sound', sound ? '1' : '0'); paintSound(); ping(); };
paintSound();

const vv = window.visualViewport;
function fit() { if (!vv) return; root.style.setProperty('--vvh', vv.height + 'px'); root.style.setProperty('--vvt', vv.offsetTop + 'px'); if (curRoute === 'chat' && vv.offsetTop) window.scrollTo(0, 0); }
if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit(); }

// ---------- routing ----------
function route() {
  let r = location.hash.replace(/^#\/?/, '') || 'home';
  if (!PAGES.includes(r)) r = 'home';
  if (r === 'chat' && !accepted()) { r = 'home'; history.replaceState(null, '', '#/'); }
  curRoute = r; document.body.dataset.page = r;
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.dataset.page === r));
  window.scrollTo(0, 0); closeMenu();
  if (r === 'chat') enterChat(); else teardown();
}
window.addEventListener('hashchange', route);
document.querySelectorAll('[data-start]').forEach(a => a.addEventListener('click', e => {
  e.preventDefault(); sessionStorage.setItem('bs_ok', '1');
  if (location.hash === '#/chat') route(); else location.hash = '#/chat';
}));

// ---------- UI helpers ----------
function show(w) { $('#empty').hidden = w !== 'empty'; $('#searching').hidden = w !== 'searching'; $('#conv').hidden = w !== 'chat'; }
const fmtN = n => n.toLocaleString();
function renderStatus() { $('#statusText').textContent = statusMsg || (onlineN == null ? 'Connecting…' : fmtN(onlineN) + ' online'); }
function setStatus(msg, k) { statusMsg = msg; $('#dot').className = 'dot' + (k ? ' ' + k : ''); renderStatus(); }
function renderTitle() { $('#whoLabel').textContent = (partnerTyping && mode === 'chat' && ready) ? 'Stranger is typing…' : titleBase; }
function setTitle(t) { titleBase = t; renderTitle(); }
function banner(t) { const b = $('#banner'); b.textContent = t || ''; b.hidden = !t; }
function clearMessages() { closeSheet(); clearReply(); byId.clear(); $('#messages').textContent = ''; $('#typing').hidden = true; partnerTyping = false; renderTitle(); }
function scroll() { const m = $('#messages'); m.scrollTo({ top: m.scrollHeight, behavior: 'smooth' }); }
function sys(t) { const d = document.createElement('div'); d.className = 'sys'; d.textContent = t; $('#messages').appendChild(d); scroll(); }
const fmt = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function addMsg(m) {
  const old = $('#messages .seen'); if (old) old.remove();
  const d = el('div', 'msg ' + (m.me ? 'me' : 'them')); d.dataset.id = m.id; m.el = d;
  const q = m.reply && byId.get(m.reply);
  if (q) { const b = el('div', 'quote'); b.append(el('b', '', q.me ? 'You' : 'Stranger'), el('span', '', q.text)); b.onclick = e => { e.stopPropagation(); jumpTo(q); }; d.append(b); }
  d.append(el('span', 'txt', m.text), el('time', '', fmt(m.ts)));
  $('#messages').appendChild(d); scroll();
}
function jumpTo(m) { if (!m.el || !m.el.isConnected) return; m.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); m.el.classList.remove('flash'); void m.el.offsetWidth; m.el.classList.add('flash'); }
function markSeen() {
  const old = $('#messages .seen'); if (old) old.remove();
  const msgs = Array.from($('#messages').children).filter(n => n.classList.contains('msg')); const last = msgs[msgs.length - 1];
  if (last && last.classList.contains('me')) { const s = document.createElement('div'); s.className = 'seen'; s.textContent = 'Seen'; last.after(s); scroll(); }
}
function sendSeen() { try { if (room && ready) room.send({ type: 'broadcast', event: 'seen', payload: {} }); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && pendingSeen) { pendingSeen = false; sendSeen(); } });
function setInput(on) { $('#input').disabled = !on; $('#sendBtn').disabled = !on; }
function updateMenu() {
  const can = (mode === 'chat' && ready) || mode === 'gone';
  $('#reportBtn').disabled = !can || !log.length && mode === 'gone'; $('#blockBtn').disabled = !can; $('#saveBtn').disabled = !full.length;
}
function empty(title, text, kind) {
  clearMessages(); setInput(false); disarm(); $('#emptyTitle').textContent = title; $('#emptyText').textContent = text;
  $('#findBtn').hidden = kind === 'fatal'; setTitle('Barishal Strangers');
  setStatus(kind === 'fatal' ? 'Unavailable' : null, kind === 'fatal' ? 'off' : ''); show('empty'); updateMenu();
}
function setOnline(n) {
  onlineN = n; $('#onlineHome').textContent = fmtN(n) + (n === 1 ? ' stranger' : ' strangers') + ' online now'; renderStatus();
  $('#searchHint').textContent = (mode === 'wait' && n <= 1) ? 'You are the only one here right now. Stay a moment, or share the link with a friend.' : '';
}

// ---------- lobby / matchmaking ----------
const peers = () => Object.entries(lobby.presenceState()).map(([id, v]) => Object.assign({ id }, v[v.length - 1]));
const track = p => lobby && lobbyUp && lobby.track(Object.assign({ dev, state: 'idle', t: Date.now(), with: null }, p));

function ensureLobby() {
  if (!sb || lobby) return;
  myId = rid();
  lobby = sb.channel('bs-lobby', { config: { presence: { key: myId } } });
  lobby.on('presence', { event: 'sync' }, onSync).subscribe(st => {
    if (st === 'SUBSCRIBED') {
      lobbyUp = true; banner('');
      if (curRoute === 'chat') { if (dropped) { dropped = false; empty('Reconnected', 'Your last conversation ended. Find someone new?'); } else toWait(); }
      else track({ state: 'home' });
    } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') {
      if (!lobby || mode === 'gone') return; lobbyUp = false;
      if (curRoute === 'chat') {
        dropped = true; closeRoom(); mode = 'idle';
        empty('Connection lost', 'We could not reach the server. Your conversation has ended.'); banner('Disconnected. Trying to reconnect…'); setStatus('Offline', 'off');
      }
    }
  });
}
async function enterChat() {
  banner(''); clearMessages(); full = []; log = [];
  if (!sb) return empty('Setup needed', configured ? 'The realtime library failed to load. Check your connection.' : 'Add your Supabase URL and key in config.js (see README), then redeploy.', 'fatal');
  show('searching'); setTitle('Looking for a stranger…'); setStatus(null, 'wait'); setInput(false); updateMenu();
  try { const { data } = await sb.from('banned_devices').select('device_id').eq('device_id', dev).limit(1); if (data && data.length) return empty('Access suspended', 'This device has been restricted for breaking the guidelines.', 'fatal'); } catch (e) {}
  if (curRoute !== 'chat') return;
  if (lobbyUp) return toWait();
  ensureLobby();
}
function toWait() {
  closeRoom(); clearMessages(); disarm(); full = []; mode = 'wait'; pid = null; show('searching'); setTitle('Looking for a stranger…'); setStatus(null, 'wait'); setInput(false); updateMenu();
  track({ state: 'wait' }); onSync();
}
function onSync() {
  if (!lobby) return; const ps = peers(); setOnline(ps.length);
  const t = Date.now(); skip.forEach((u, k) => { if (u < t) skip.delete(k); });
  if (mode === 'wait') {
    const inv = ps.find(p => p.id !== myId && p.state === 'chat' && p.with === myId && !blocked.has(p.id) && !skip.has(p.id));
    if (inv) { track({ state: 'chat', with: inv.id }); return startChat(inv.id, inv.dev); }
    const waiting = ps.filter(p => p.state === 'wait').sort((a, b) => (a.t - b.t) || (a.id < b.id ? -1 : 1));
    if (waiting.length < 2 || waiting[0].id !== myId) return; // only the longest-waiting person invites, so there are no races
    const cands = waiting.slice(1).filter(p => !blocked.has(p.id) && !skip.has(p.id));
    const c = cands[0];
    if (!c) return;
    mode = 'inviting'; pid = c.id; track({ state: 'chat', with: c.id });
    clearTimeout(inviteT); inviteT = setTimeout(() => { if (mode === 'inviting') { skip.set(pid, Date.now() + 30000); mode = 'wait'; track({ state: 'wait' }); onSync(); } }, 4500);
  } else if (mode === 'inviting') {
    const p = ps.find(x => x.id === pid);
    if (p && p.state === 'chat' && p.with === myId) { clearTimeout(inviteT); startChat(pid, p.dev); }
  }
}

// ---------- room (one-to-one) ----------
function startChat(id, d) {
  mode = 'chat'; pid = id; pdev = d || ''; ready = false; log = []; full = []; sentTimes = []; gotTimes = []; reactTimes = []; pendingSeen = false;
  clearMessages(); setInput(false); show('searching'); setTitle('Looking for a stranger…'); setStatus(null, 'wait');
  room = sb.channel('bs-room-' + [myId, pid].sort().join('-'), { config: { broadcast: { self: false }, presence: { key: myId } } });
  room.on('broadcast', { event: 'msg' }, ({ payload }) => onMsg(payload))
    .on('broadcast', { event: 'typing' }, ({ payload }) => {
      partnerTyping = !!(payload && payload.on); $('#typing').hidden = !partnerTyping; renderTitle(); clearTimeout(hideT);
      if (partnerTyping) hideT = setTimeout(() => { partnerTyping = false; $('#typing').hidden = true; renderTitle(); }, 5000); scroll();
    })
    .on('broadcast', { event: 'react' }, ({ payload }) => onReact(payload))
    .on('broadcast', { event: 'seen' }, () => markSeen())
    .on('broadcast', { event: 'bye' }, () => partnerGone())
    .on('presence', { event: 'leave' }, ({ key }) => { if (key === pid) partnerGone(); })
    .on('presence', { event: 'sync' }, () => { if (!ready && room && room.presenceState()[pid]) becomeReady(); })
    .subscribe(st => { if (st === 'SUBSCRIBED') room.track({ id: myId }); });
  clearTimeout(readyT); readyT = setTimeout(() => { if (mode === 'chat' && !ready) { skip.set(pid, Date.now() + 30000); toWait(); } }, 9000);
}
function becomeReady() {
  ready = true; clearTimeout(readyT); show('chat'); setInput(true); setStatus(null, ''); setTitle('Chatting with a stranger');
  sys('You are now chatting with a stranger. Say hi!'); updateMenu(); $('#input').focus();
}
function partnerGone() {
  if (mode !== 'chat') return; mode = 'gone'; setInput(false); setStatus('Stranger left', 'off'); setTitle('Stranger left'); $('#typing').hidden = true; partnerTyping = false; clearReply();
  if (ready) sys('The stranger has left the conversation.'); updateMenu();
}
function closeRoom() {
  clearTimeout(readyT); clearTimeout(inviteT);
  if (room) { try { room.send({ type: 'broadcast', event: 'bye', payload: {} }); } catch (e) {} const r = room; room = null; setTimeout(() => sb.removeChannel(r), 150); }
  if (pid) skip.set(pid, Date.now() + 60000); log = []; ready = false;
}
function teardown() {
  mode = 'gone'; closeRoom(); disarm(); mode = 'idle'; clearMessages(); banner(''); full = [];
  if (lobbyUp) track({ state: 'home' }); else ensureLobby();
}

// ---------- messages ----------
function onMsg(p) {
  if (mode !== 'chat' || !ready || !p || typeof p.t !== 'string') return;
  const t = Date.now(); gotTimes = gotTimes.filter(x => t - x < 4000); if (gotTimes.length >= 8) return; gotTimes.push(t);
  let text = p.t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B-\u200F\u2028-\u202F]/g, '').trim().slice(0, MAX); if (!text) return;
  if (LINK_RE.test(text)) text = '[link removed]';
  const id = ID_RE.test(p.i) ? p.i : rid(); if (byId.has(id)) return;
  const reply = (typeof p.r === 'string' && byId.has(p.r)) ? p.r : null; // quote is always looked up locally, never trusted from the sender
  const m = { id, me: false, text, ts: t, reply, react: { me: null, them: null } };
  log.push({ from: 'reported', text, ts: t }); if (log.length > 20) log.shift();
  byId.set(id, m); full.push(m);
  partnerTyping = false; $('#typing').hidden = true; renderTitle(); addMsg(m); ping(); updateMenu();
  if (document.visibilityState === 'visible') sendSeen(); else pendingSeen = true;
}
function onReact(p) {
  if (mode !== 'chat' || !ready || !p) return;
  const t = Date.now(); reactTimes = reactTimes.filter(x => t - x < 4000); if (reactTimes.length >= 10) return; reactTimes.push(t);
  const m = typeof p.i === 'string' ? byId.get(p.i) : null; if (!m) return;
  const e = p.e == null ? null : (EMOJIS.includes(p.e) ? p.e : undefined); if (e === undefined) return;
  m.react.them = e; renderReact(m); if (e) ping();
}
function renderReact(m) {
  const old = m.el.querySelector('.react'); if (old) old.remove();
  const list = [m.react.me, m.react.them].filter(Boolean);
  m.el.classList.toggle('has-react', list.length > 0); if (!list.length) return;
  const b = el('span', 'react' + (m.react.me ? ' mine' : ''));
  [...new Set(list)].forEach(e => { b.append(el('span', '', e)); const n = list.filter(x => x === e).length; if (n > 1) b.append(el('b', '', String(n))); });
  m.el.appendChild(b);
}
function setReaction(m, e) {
  if (!canAct()) return;
  m.react.me = m.react.me === e ? null : e; renderReact(m);
  try { room.send({ type: 'broadcast', event: 'react', payload: { i: m.id, e: m.react.me } }); } catch (x) {}
}
$('#form').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('#input').value.trim(); if (!text || mode !== 'chat' || !ready) return;
  const t = Date.now(); sentTimes = sentTimes.filter(x => t - x < 4000);
  if (sentTimes.length >= 6) return toast('Slow down. You are sending messages too fast.');
  if (LINK_RE.test(text)) return toast('Links are not allowed.');
  sentTimes.push(t); $('#input').value = ''; stopTyping();
  const m = { id: rid(), me: true, text, ts: t, reply: (replyTo && byId.has(replyTo)) ? replyTo : null, react: { me: null, them: null } };
  room.send({ type: 'broadcast', event: 'msg', payload: { t: text, i: m.id, r: m.reply || undefined } });
  log.push({ from: 'reporter', text, ts: t }); if (log.length > 20) log.shift();
  byId.set(m.id, m); full.push(m); updateMenu(); clearReply();
  addMsg(m); $('#input').focus();
});
function stopTyping() { if (typingOut) { typingOut = false; if (room && ready) room.send({ type: 'broadcast', event: 'typing', payload: { on: false } }); } clearTimeout(typingT); }
$('#input').addEventListener('input', () => {
  if (!room || !ready) return;
  if (!typingOut) { typingOut = true; room.send({ type: 'broadcast', event: 'typing', payload: { on: true } }); }
  clearTimeout(typingT); typingT = setTimeout(stopTyping, 1800);
});


// ---------- reply, reactions, gestures ----------
const canAct = () => mode === 'chat' && ready;
function setReply(m) {
  if (!m || !canAct()) return; replyTo = m.id;
  $('#rbWho').textContent = 'Replying to ' + (m.me ? 'yourself' : 'Stranger'); $('#rbText').textContent = m.text; $('#replyBar').hidden = false; $('#input').focus(); scroll();
}
function clearReply() { replyTo = null; const b = $('#replyBar'); if (b) b.hidden = true; }
$('#rbClose').onclick = () => { clearReply(); $('#input').focus(); };

function closeSheet() { if (sheet) { sheet.remove(); sheet = null; } }
function openSheet(m) {
  if (!m || sheet || !m.el || !m.el.isConnected) return;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  const act = canAct(), r = m.el.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
  const PILL_H = 56, GAP = 10, pillW = 5 * 44 + 4 * 2 + 14, actW = 210, actH = (act ? 2 : 1) * 46 + 12, top0 = act ? PILL_H + GAP : 0;
  const total = top0 + r.height + GAP + actH;
  const top = Math.max(12, Math.min(r.top - top0, vh - total - 12)), bTop = top + top0;
  const place = w => Math.max(10, Math.min(m.me ? r.right - w : r.left, vw - w - 10));
  const bd = el('div', 'sheet-bd'), opened = Date.now();
  const clone = m.el.cloneNode(true); clone.classList.add('lifted'); clone.removeAttribute('data-id');
  clone.style.cssText = 'position:absolute;margin:0;max-width:none;left:' + r.left + 'px;top:' + bTop + 'px;width:' + r.width + 'px';
  bd.append(clone);
  if (act) {
    const pill = el('div', 'rxn'); pill.style.cssText = 'left:' + place(pillW) + 'px;top:' + top + 'px';
    EMOJIS.forEach((e, i) => {
      const b = el('button', 'rx' + (m.react.me === e ? ' on' : ''), e); b.type = 'button'; b.style.setProperty('--n', i); b.setAttribute('aria-label', 'React ' + e);
      b.onclick = () => { setReaction(m, e); closeSheet(); }; pill.append(b);
    });
    bd.append(pill);
  }
  const acts = el('div', 'acts'); acts.style.cssText = 'left:' + place(actW) + 'px;top:' + (bTop + r.height + GAP) + 'px;width:' + actW + 'px';
  const row = (label, svg, fn) => { const b = el('button'); b.type = 'button'; b.append(el('span', '', label)); b.insertAdjacentHTML('beforeend', '<svg class="i" viewBox="0 0 24 24">' + svg + '</svg>'); b.onclick = () => { closeSheet(); fn(); }; acts.append(b); };
  if (act) row('Reply', '<path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 6 6v3"/>', () => setReply(m));
  row('Copy', '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>', () => {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(m.text).then(() => toast('Copied'), () => toast('Could not copy')); else toast('Could not copy');
  });
  bd.append(acts);
  bd.addEventListener('click', e => { if (e.target === bd && Date.now() - opened > 350) closeSheet(); }); // short grace so the finger-lift of a long-press doesn't close it
  document.body.appendChild(bd); sheet = bd; if (navigator.vibrate) { try { navigator.vibrate(10); } catch (x) {} }
}

const msgsEl = $('#messages');
msgsEl.addEventListener('contextmenu', e => { const d = e.target.closest('.msg'); if (!d) return; e.preventDefault(); openSheet(byId.get(d.dataset.id)); });
msgsEl.addEventListener('click', e => { if (e.target.closest('.react')) { const d = e.target.closest('.msg'); openSheet(byId.get(d.dataset.id)); } });
let g = null;
function resetSwipe(d) { d.style.transition = 'transform .2s ease'; d.style.transform = ''; d.classList.remove('swipe-ready'); setTimeout(() => { d.style.transition = ''; }, 230); }
msgsEl.addEventListener('touchstart', e => {
  const d = e.target.closest('.msg'); if (!d || e.touches.length !== 1) return;
  const t = e.touches[0]; g = { d, x: t.clientX, y: t.clientY, dx: 0, dir: null, timer: null };
  g.timer = setTimeout(() => { if (g && !g.dir) { g.dir = 'long'; openSheet(byId.get(d.dataset.id)); } }, 380);
}, { passive: true });
msgsEl.addEventListener('touchmove', e => {
  if (!g) return; const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
  if (!g.dir && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) { clearTimeout(g.timer); g.dir = (Math.abs(dx) > Math.abs(dy) * 1.4 && dx > 0) ? 'h' : 'v'; }
  if (g.dir === 'h') { g.dx = dx; g.d.style.transform = 'translateX(' + Math.min(dx, 90) * .7 + 'px)'; g.d.classList.toggle('swipe-ready', dx > 56); }
}, { passive: true });
function endTouch() {
  if (!g) return; clearTimeout(g.timer);
  if (g.dir === 'h') { const ok = g.dx > 56; resetSwipe(g.d); if (ok) setReply(byId.get(g.d.dataset.id)); }
  g = null;
}
msgsEl.addEventListener('touchend', endTouch); msgsEl.addEventListener('touchcancel', endTouch);

// ---------- actions ----------
const menu = $('#menu');
const rd = $('#reportDlg');
const reportForm = $('#reportForm');
const reportSend = $('#reportSend');

function closeMenu() { menu.hidden = true; $('#menuBtn').setAttribute('aria-expanded', 'false'); }

$('#menuBtn').onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; $('#menuBtn').setAttribute('aria-expanded', String(!menu.hidden)); };
document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeMenu(); closeSheet(); } });

// ---------- report dialog ----------
$('#reportBtn').onclick = () => {
  closeMenu();

  if (!((mode === 'chat' && ready) || (mode === 'gone' && log.length))) return;

  if (!rd.open) {
    $('#details').value = '';
    rd.showModal();
  }
};

$('#reportCancel').onclick = () => {
  if (rd.open) rd.close();
  reportForm.reset();
};

// Close the dialog if the user clicks its backdrop.
rd.addEventListener('click', e => {
  if (e.target === rd) rd.close();
});

function disarm() { nextArmed = false; clearTimeout(nextT); const b = $('#nextBtn'); b.textContent = 'Next'; b.classList.remove('armed'); }
$('#nextBtn').onclick = () => {
  if (!(mode === 'chat' && ready)) return toWait();          // stranger already left: skip right away
  if (!nextArmed) { nextArmed = true; const b = $('#nextBtn'); b.textContent = 'Sure?'; b.classList.add('armed'); nextT = setTimeout(disarm, 3000); return; }
  toWait();
};
$('#findBtn').onclick = () => { if (lobbyUp) toWait(); else { show('searching'); setTitle('Looking for a stranger…'); ensureLobby(); } };
$('#cancelBtn').onclick = () => { location.hash = '#/'; };
$('#endBtn').onclick = () => { closeMenu(); closeRoom(); mode = 'idle'; track({ state: 'idle' }); empty('Chat ended', 'Messages are gone. Ready for someone new?'); };
$('#blockBtn').onclick = () => { closeMenu(); if (pid) blocked.add(pid); toast('Stranger blocked'); toWait(); };
$('#saveBtn').onclick = () => {
  closeMenu(); if (!full.length) return;
  const lines = full.map(m => {
    const q = m.reply && byId.get(m.reply), rx = [m.react.me && m.react.me + ' (you)', m.react.them && m.react.them + ' (stranger)'].filter(Boolean);
    return '[' + fmt(m.ts) + '] ' + (m.me ? 'You' : 'Stranger') + ': ' + (q ? '(reply to "' + q.text.slice(0, 40) + '") ' : '') + m.text + (rx.length ? '  [' + rx.join(', ') + ']' : '');
  });
  const blob = new Blob(['Barishal Strangers chat, saved ' + new Date().toLocaleString() + '\n\n' + lines.join('\n') + '\n'], { type: 'text/plain' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'barishal-strangers-chat.txt'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('Chat saved to this phone');
};
window.addEventListener('beforeunload', () => { try { if (room) room.send({ type: 'broadcast', event: 'bye', payload: {} }); } catch (e) {} });

// ---------- report submission ----------
reportForm.addEventListener('submit', async e => {
  e.preventDefault();

  if (reportSend.disabled) return;

  reportSend.disabled = true;
  reportSend.textContent = 'Sending...';

  const shouldBlock = $('#alsoBlock').checked;

  try {
    if (!sb) throw new Error('Supabase is not configured');

    if (!log.length) throw new Error('There are no messages to report.');

    const { error } = await sb
      .from('reports')
      .insert({
        reason: $('#reason').value,
        details: $('#details').value.trim().slice(0, 300),
        transcript: log.slice(-20),
        reporter_dev: dev,
        reported_dev: pdev
      });

    if (error) throw error;

    rd.close();
    reportForm.reset();

    toast('Report sent successfully!');

    if (shouldBlock) {
      if (pid) blocked.add(pid);
      toWait();
    }

  } catch (err) {
    console.error('Report submission error:', err);
    toast('Report failed: ' + (err.message || 'Please try again.'));

  } finally {
    reportSend.disabled = false;
    reportSend.textContent = 'Send report';
  }
});

route();
})();
