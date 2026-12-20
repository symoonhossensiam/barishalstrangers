(() => {
'use strict';
const $ = s => document.querySelector(s);
const CFG = window.DUMKI_CONFIG || {};
const MAX = CFG.MAX_MESSAGE || 500;
const PAGES = ['home','how','guidelines','privacy','terms','contact','chat'];
const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(com|net|org|io|me|bd|xyz|ly|gg|co|app|link|to)\b)/i;
const configured = CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !/YOUR_/.test(CFG.SUPABASE_URL + CFG.SUPABASE_ANON_KEY);
const sb = configured && window.supabase ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { realtime: { params: { eventsPerSecond: 10 } } }) : null;
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
let dev; try { dev = localStorage.getItem('dk_dev') || (localStorage.setItem('dk_dev', rid()), localStorage.getItem('dk_dev')); } catch (e) { dev = rid(); }

let mode = 'idle';           // idle | wait | inviting | chat | gone
let lobby = null, room = null, myId = '', pid = null, pdev = null, myLabel = '', theirLabel = '';
let blocked = new Set(), skip = new Map(), lastPartner = null, log = [], ready = false;
let inviteT = null, readyT = null, typingOut = false, typingT = null, hideT = null, sentTimes = [], gotTimes = [], lobbyUp = false, dropped = false;

$('#yr').textContent = new Date().getFullYear();
$('#input').maxLength = MAX;
(function contact() {
  const c = $('#contactText'); c.textContent = '';
  if (CFG.CONTACT_EMAIL) { const a = document.createElement('a'); a.href = 'mailto:' + CFG.CONTACT_EMAIL; a.textContent = CFG.CONTACT_EMAIL; c.append('Questions, appeals or safety concerns: ', a); }
  else c.textContent = 'Contact email is not set yet (CONTACT_EMAIL in config.js).';
})();
const accepted = () => sessionStorage.getItem('dk_ok') === '1';
const toast = t => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => el.hidden = true, 3200); };

// ---------- routing & gate ----------
function route() {
  let r = location.hash.replace(/^#\/?/, '') || 'home';
  if (!PAGES.includes(r)) r = 'home';
  if (r === 'chat' && !accepted()) { r = 'home'; history.replaceState(null, '', '#/'); openGate(); }
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.dataset.page === r));
  window.scrollTo(0, 0);
  if (r === 'chat') enterChat(); else teardown();
}
window.addEventListener('hashchange', route);
const gate = $('#gate');
function openGate() { $('#ageChk').checked = $('#ruleChk').checked = false; $('#gateOk').disabled = true; if (!gate.open) gate.showModal(); }
const gateCheck = () => $('#gateOk').disabled = !($('#ageChk').checked && $('#ruleChk').checked);
$('#ageChk').onchange = $('#ruleChk').onchange = gateCheck;
$('#gateCancel').onclick = () => gate.close();
$('#gateForm').addEventListener('submit', e => { e.preventDefault(); if ($('#gateOk').disabled) return; sessionStorage.setItem('dk_ok', '1'); gate.close(); location.hash = '#/chat'; });
document.querySelectorAll('[data-start]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); if (accepted()) { if (location.hash === '#/chat') route(); else location.hash = '#/chat'; } else openGate(); }));

// ---------- UI helpers ----------
function show(w) { $('#empty').hidden = w !== 'empty'; $('#searching').hidden = w !== 'searching'; $('#conv').hidden = w !== 'chat'; }
function setStatus(t, k) { $('#statusText').textContent = t; $('#dot').className = 'dot' + (k ? ' ' + k : ''); }
function banner(t) { const b = $('#banner'); b.textContent = t || ''; b.hidden = !t; }
function clearMessages() { $('#messages').textContent = ''; $('#typing').hidden = true; }
function scroll() { const m = $('#messages'); m.scrollTop = m.scrollHeight; }
function sys(t) { const d = document.createElement('div'); d.className = 'sys'; d.textContent = t; $('#messages').appendChild(d); scroll(); }
const fmt = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
function addMsg(text, ts, mine) {
  const d = document.createElement('div'); d.className = 'msg ' + (mine ? 'me' : 'them'); d.append(document.createTextNode(text));
  const t = document.createElement('time'); t.textContent = fmt(ts); d.appendChild(t); $('#messages').appendChild(d); scroll();
}
function setInput(on) { $('#input').disabled = !on; $('#sendBtn').disabled = !on; }
function empty(title, text, kind) {
  clearMessages(); setInput(false); $('#emptyTitle').textContent = title; $('#emptyText').textContent = text;
  $('#findBtn').hidden = kind === 'fatal'; $('#avatar').textContent = '?'; $('#whoLabel').textContent = 'DumkiStrangers';
  setStatus(kind === 'fatal' ? 'Unavailable' : 'Not in a chat', 'off'); show('empty');
}
function setOnline(n) {
  const t = n + (n === 1 ? ' person online' : ' people online');
  $('#onlineHome').textContent = t;
  $('#onlineChat').textContent = mode === 'wait' && n <= 1 ? 'You are the only one here right now. Share the link with a friend, or stay and wait.' : t;
}

// ---------- lobby / matchmaking ----------
const peers = () => Object.entries(lobby.presenceState()).map(([id, v]) => Object.assign({ id }, v[v.length - 1]));
const track = p => lobby && lobby.track(Object.assign({ dev, state: 'idle', t: Date.now(), with: null }, p));

async function enterChat() {
  banner(''); clearMessages(); resetActions();
  if (!sb) return empty('Setup needed', configured ? 'The realtime library failed to load. Check your connection.' : 'Add your Supabase URL and key in config.js (see README), then redeploy.', 'fatal');
  show('searching'); setStatus('Connecting…', 'wait');
  try { const { data } = await sb.from('banned_devices').select('device_id').eq('device_id', dev).limit(1); if (data && data.length) return empty('Access suspended', 'This device has been restricted for breaking the guidelines.', 'fatal'); } catch (e) {}
  if (lobby) return toWait();
  myId = rid(); blocked = new Set(); skip = new Map(); lastPartner = null; dropped = false;
  lobby = sb.channel('lobby', { config: { presence: { key: myId } } });
  lobby.on('presence', { event: 'sync' }, onSync).subscribe(st => {
    if (st === 'SUBSCRIBED') { lobbyUp = true; banner(''); if (dropped) { dropped = false; if (mode !== 'idle') empty('Reconnected', 'Your last conversation ended. Find someone new?'); } else toWait(); }
    else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') {
      if (!lobby || mode === 'gone') return; lobbyUp = false; dropped = true; closeRoom(); mode = 'idle';
      empty('Connection lost', 'We could not reach the server. Your conversation has ended.'); banner('Disconnected. Trying to reconnect…'); setStatus('Offline', 'off');
    }
  });
}
function toWait() {
  closeRoom(); clearMessages(); resetActions(); mode = 'wait'; pid = null; show('searching'); setStatus('Searching…', 'wait'); setInput(false);
  $('#whoLabel').textContent = 'Searching…'; $('#avatar').textContent = '?';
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
  mode = 'chat'; pid = id; pdev = d || ''; ready = false; log = []; sentTimes = []; gotTimes = [];
  myLabel = myId < pid ? 'Stranger 01' : 'Stranger 02'; theirLabel = myId < pid ? 'Stranger 02' : 'Stranger 01';
  clearMessages(); setInput(false); show('searching'); setStatus('Connecting…', 'wait');
  room = sb.channel('room-' + [myId, pid].sort().join('-'), { config: { broadcast: { self: false }, presence: { key: myId } } });
  room.on('broadcast', { event: 'msg' }, ({ payload }) => onMsg(payload))
    .on('broadcast', { event: 'typing' }, ({ payload }) => { $('#typing').hidden = !(payload && payload.on); clearTimeout(hideT); if (payload && payload.on) hideT = setTimeout(() => $('#typing').hidden = true, 5000); scroll(); })
    .on('broadcast', { event: 'bye' }, () => partnerGone())
    .on('presence', { event: 'leave' }, ({ key }) => { if (key === pid) partnerGone(); })
    .on('presence', { event: 'sync' }, () => { if (!ready && room && room.presenceState()[pid]) becomeReady(); })
    .subscribe(st => { if (st === 'SUBSCRIBED') room.track({ id: myId }); });
  clearTimeout(readyT); readyT = setTimeout(() => { if (mode === 'chat' && !ready) { lastPartner = pid; toWait(); } }, 9000);
}
function becomeReady() {
  ready = true; clearTimeout(readyT); show('chat'); setInput(true); setStatus('Connected', '');
  $('#avatar').textContent = theirLabel.replace('Stranger ', ''); $('#whoLabel').textContent = theirLabel;
  sys('You are ' + myLabel + '. Say hi. This chat disappears when it ends.'); $('#input').focus();
}
function partnerGone() {
  if (mode !== 'chat') return; mode = 'gone'; setInput(false); setStatus('Stranger left', 'off'); $('#typing').hidden = true;
  if (ready) sys('The stranger has left the conversation.'); $('#reportBtn').disabled = true; $('#blockBtn').disabled = true;
}
function resetActions() { $('#reportBtn').disabled = false; $('#blockBtn').disabled = false; }
function closeRoom() {
  clearTimeout(readyT); clearTimeout(inviteT);
  if (room) { try { room.send({ type: 'broadcast', event: 'bye', payload: {} }); } catch (e) {} const r = room; room = null; setTimeout(() => sb.removeChannel(r), 150); }
  if (pid) { lastPartner = pid; skip.set(pid, Date.now() + 60000); } log = []; ready = false;
}
function teardown() {
  mode = 'gone'; closeRoom();
  if (lobby) { const l = lobby; lobby = null; try { l.untrack(); } catch (e) {} sb.removeChannel(l); }
  mode = 'idle'; clearMessages(); banner('');
}

// ---------- messages ----------
function onMsg(p) {
  if (mode !== 'chat' || !ready || !p || typeof p.t !== 'string') return;
  const t = Date.now(); gotTimes = gotTimes.filter(x => t - x < 4000); if (gotTimes.length >= 8) return; gotTimes.push(t);
  let text = p.t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u200B-\u200F\u2028-\u202F]/g, '').trim().slice(0, MAX); if (!text) return;
  if (LINK_RE.test(text)) text = '[link removed]';
  log.push({ from: theirLabel, text, ts: t }); if (log.length > 20) log.shift();
  addMsg(text, t, false); $('#typing').hidden = true;
}
$('#form').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('#input').value.trim(); if (!text || mode !== 'chat' || !ready) return;
  const t = Date.now(); sentTimes = sentTimes.filter(x => t - x < 4000);
  if (sentTimes.length >= 6) return toast('Slow down. You are sending messages too fast.');
  if (LINK_RE.test(text)) return toast('Links are not allowed.');
  sentTimes.push(t); $('#input').value = ''; stopTyping();
  room.send({ type: 'broadcast', event: 'msg', payload: { t: text } });
  log.push({ from: myLabel, text, ts: t }); if (log.length > 20) log.shift();
  addMsg(text, t, true); $('#input').focus();
});
function stopTyping() { if (typingOut) { typingOut = false; if (room && ready) room.send({ type: 'broadcast', event: 'typing', payload: { on: false } }); } clearTimeout(typingT); }
$('#input').addEventListener('input', () => {
  if (!room || !ready) return;
  if (!typingOut) { typingOut = true; room.send({ type: 'broadcast', event: 'typing', payload: { on: true } }); }
  clearTimeout(typingT); typingT = setTimeout(stopTyping, 1800);
});

// ---------- actions ----------
$('#findBtn').onclick = () => { if (lobby && lobbyUp) toWait(); else { teardown(); enterChat(); } };
$('#cancelBtn').onclick = () => { closeRoom(); mode = 'idle'; track({ state: 'idle' }); empty('Search cancelled', 'Start a new anonymous conversation when you are ready.'); };
$('#nextBtn').onclick = () => toWait();
$('#endBtn').onclick = () => { closeRoom(); mode = 'idle'; track({ state: 'idle' }); empty('Conversation ended', 'Messages have been deleted. Ready for another?'); };
$('#blockBtn').onclick = () => { if (pid) blocked.add(pid); toast('Stranger blocked'); toWait(); };
$('#exitBtn').onclick = () => { teardown(); sessionStorage.clear(); location.replace('https://www.wikipedia.org'); };
window.addEventListener('beforeunload', () => { try { if (room) room.send({ type: 'broadcast', event: 'bye', payload: {} }); } catch (e) {} });

const rd = $('#reportDlg');
$('#reportBtn').onclick = () => { $('#details').value = ''; rd.showModal(); };
$('#reportCancel').onclick = () => rd.close();
$('#reportForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#reportSend').disabled = true;
  const { error } = await sb.from('reports').insert({ reason: $('#reason').value, details: $('#details').value.slice(0, 300), transcript: log, reporter_dev: dev, reported_dev: pdev });
  $('#reportSend').disabled = false; rd.close();
  if (error) return toast('Could not send report. Try again.');
  toast('Report sent. Thank you.'); if ($('#alsoBlock').checked) { if (pid) blocked.add(pid); toWait(); }
});

route();
})();
