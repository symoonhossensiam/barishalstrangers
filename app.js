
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
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = isDark() ? '#0e1411' : '#eef5f1';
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
function setInput(on) { $('#input').disabled = !on;
