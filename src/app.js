
import { initializeApp } from 'firebase/app';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, setDoc, deleteDoc, onSnapshot, query, where, orderBy, limit, getDocs } from 'firebase/firestore';
import { initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, signInWithEmailAndPassword, onAuthStateChanged, signOut, sendPasswordResetEmail } from 'firebase/auth';

const $ = s => document.querySelector(s);
const LS = 'portraitQueue.v1';
const MIN = 60000;
let fs = null, auth = null, liveM = {}, todayM = {}, histM = {}, histOn = false, unsubs = [];
const cfg = window.PORTRAIT_FIREBASE_CONFIG;
const cloud = !!(cfg && cfg.apiKey && !/PASTE/.test(cfg.apiKey));
let items = {}, minutes = 15, price = null, job = '', charge = true, editId = null, photo = null, len = 15, pvId = null, tId = null, tVal = 0;
let orig = null, pvKey = '', downloads = null, zs = 1, zx = 0, zy = 0;
let beeped = '', audio = null, wake = null, undoFn = null, toastT = 0, setT = 0;

try { const c = JSON.parse(localStorage.getItem(LS) || 'null'); if (c) { if (!cloud) items = c.items || {}; minutes = c.minutes || 15; price = c.price ?? null; job = c.job || ''; charge = c.charge !== false; } } catch (e) {}
const cache = () => { try { localStorage.setItem(LS, JSON.stringify(cloud ? { minutes, price, job, charge } : { items, minutes, price, job, charge })); } catch (e) {} };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const okPhoto = p => typeof p === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p) ? p : null;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const list = st => Object.entries(items).map(([id, d]) => ({ ...d, id })).filter(d => d.status === st).sort((a, b) => a.order - b.order);
const active = () => list('active')[0] || null;
const body = it => { const o = { ...it }; delete o.id; return o; };
const lenOf = it => Number(it.mins) > 0 ? Number(it.mins) : minutes;
const clockAt = ms => new Date(Date.now() + ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dur = ms => { const m = Math.ceil(ms / MIN); if (m < 1) return 'Now'; if (m < 60) return m + ' min'; return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
const mmss = ms => { const s = Math.round(Math.abs(ms) / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const left = a => a.dur * MIN + (a.extra || 0) - (((a.pausedAt || Date.now()) - a.startedAt) - (a.pausedMs || 0));
const palette = ['#f2441c', '#2b6cb0', '#7b3fa0', '#0f7b6c', '#b5651d', '#c2185b'];
const avatar = it => { const p = okPhoto(it.photo); if (p) return `<img class="av" src="${p}" alt="">`; const n = (it.name || '?').trim(); const h = [...n].reduce((a, c) => a + c.charCodeAt(0), 0); return `<span class="av" style="background:${palette[h % palette.length]}">${esc(n.charAt(0).toUpperCase() || '?')}</span>`; };
const chargeOf = it => it.charge !== false;
const syncCharge = () => { const on = $('#cCharge').checked; $('#cPriceWrap').style.display = on ? 'grid' : 'none'; $('#cPaidWrap').style.display = on ? '' : 'none'; };
const priceOf = it => typeof it.price === 'number' ? it.price : (price > 0 ? price : null);
const payBtn = it => !chargeOf(it) ? '' : `<button class="pay${it.paid ? ' on' : ''}" data-act="pay" data-id="${esc(it.id)}" aria-pressed="${!!it.paid}">${it.paid ? 'Paid' + (priceOf(it) != null ? ' ' + esc(money(priceOf(it))) : '') + ' ✓' : 'Not paid' + (priceOf(it) != null ? ' · ' + esc(money(priceOf(it))) : '')}</button>`;
const pickBtn = it => `<button class="pick${it.picked ? ' on' : ''}" data-act="pick" data-id="${esc(it.id)}" aria-pressed="${!!it.picked}">${it.picked ? 'Picked up ✓' : 'Not picked up'}</button>`;
let myName = '';
try { myName = localStorage.getItem('pq.myName') || ''; } catch (e) {}
const tm = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const byHtml = it => { const b = []; if (it.addedBy) b.push('Added by ' + esc(it.addedBy) + (it.addedAt ? ' at ' + esc(tm(it.addedAt)) : '')); if (it.doneBy) b.push('finished by ' + esc(it.doneBy)); return b.length ? `<span class="by">${b.join(' · ')}</span>` : ''; };
const noteHtml = it => it.note ? `<span class="note">${esc(it.note)}</span>` : '';
const money = n => '$' + (Math.round(n * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: n % 1 ? 2 : 0 });

function status(t) { $('#st').textContent = t; }

/* ---------- saving ---------- */
const saveErr = e => status(e && e.code === 'permission-denied' ? 'This account is not allowed to save. Check the Firebase rules.' : 'Could not save (' + (e && e.code || 'error') + ')');
function put(id, data) {
  if (data) items[id] = data; else delete items[id];
  cache(); render();
  if (!fs) return;
  const r = doc(fs, 'queue', id);
  (data ? setDoc(r, data) : deleteDoc(r)).catch(saveErr);
}
function saveSettings() {
  cache(); render();
  clearTimeout(setT);
  setT = setTimeout(() => { if (fs) setDoc(doc(fs, 'settings', 'app'), { minutes, price, job, charge }).catch(saveErr); }, 700);
}

/* ---------- rendering ---------- */
function render() {
  const a = active(), w = list('waiting');
  const now = $('#now');
  now.classList.remove('over'); now.classList.toggle('run', !!(a && !a.pausedAt));
  if (a) {
    const p = !!a.pausedAt;
    now.innerHTML = `<div class="who"><button class="avb" data-act="view" data-id="${esc(a.id)}" aria-label="View photo full screen">${avatar(a)}<em>View</em></button><div><p class="lab">Now drawing</p><p class="nm">${esc(a.name)}</p>${noteHtml(a)}${byHtml(a)}</div>${payBtn(a)}</div>
      <button class="clock${p ? ' paused' : ''}" id="clock" data-act="time" aria-label="Change time left">0:00</button>
      <div class="bar"><i id="fill"></i></div>
      <p class="sub" id="sub"></p>
      <div class="acts"><button data-act="${p ? 'resume' : 'pause'}">${p ? 'Resume' : 'Pause'}</button><button data-act="add5">+5 min</button><button class="pri" data-act="finish">Finished ✓</button></div>`;
  } else if (w.length) {
    const n = w[0];
    now.innerHTML = `<div class="who"><button class="avb" data-act="view" data-id="${esc(n.id)}" aria-label="View photo full screen">${avatar(n)}<em>View</em></button><div><p class="lab">Up next</p><p class="nm">${esc(n.name)}</p>${noteHtml(n)}${byHtml(n)}</div>${payBtn(n)}</div>
      <button class="clock" data-act="time" data-id="${esc(n.id)}" aria-label="Change portrait length">${lenOf(n)}:00</button>
      <p class="sub">Tap the time to change it</p>
      <button class="pri big" data-act="start" data-id="${esc(n.id)}">Start portrait</button>`;
  } else {
    now.innerHTML = `<div class="empty"><p class="lab">Nobody in the queue</p><p>Ready for the next customer</p><button class="pri big" data-act="add">+ Add customer</button></div>`;
  }
  $('#list').innerHTML = w.length ? w.map((it, i) => `<li><button data-act="edit" data-id="${esc(it.id)}"><span class="pos">${i + 1}</span>${avatar(it)}<span class="rt"><span class="rn">${esc(it.name)}</span><span class="re" data-est="${i}"></span>${noteHtml(it)}${byHtml(it)}</span></button>${payBtn(it)}</li>`).join('')
    : '<li class="none" style="background:none">No one waiting.</li>';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime();
  const served = list('done').filter(d => d.doneAt >= t0).length;
  const paidL = Object.values(items).filter(d => d.paid && chargeOf(d) && (d.paidAt || 0) >= t0), paidN = paidL.length, takeN = paidL.reduce((s, d) => s + (priceOf(d) || 0), 0);
  const unpaidDone = list('done').filter(d => d.doneAt >= t0 && !d.paid && chargeOf(d)).length;
  const bits = [];
  if (served) bits.push(`<b>${served}</b> finished today`);
  if (paidN) bits.push(`<b>${paidN}</b> paid` + (takeN > 0 ? ` · <b>${esc(money(takeN))}</b> taken` : ''));
  const notPicked = list('done').filter(d => d.doneAt >= t0 && !d.picked).length;
  if (notPicked) bits.push(`<b>${notPicked}</b> waiting to be picked up`);
  if (unpaidDone) bits.push(`<span class="warn">${unpaidDone} finished but not marked paid</span>`);
  $('#served').innerHTML = bits.join(' · ');
  $('#nWait').textContent = w.length;
  $('#nWaitSub').textContent = w.length === 1 ? 'person in line' : 'people in line';
  $('#mins').textContent = minutes;
  if (document.activeElement !== $('#price')) $('#price').value = price ?? '';
  if (document.activeElement !== $('#job')) $('#job').value = job;
  $('#charge').checked = charge; $('#jobTag').textContent = job ? '· ' + job : '';
  const nd = list('done').length;
  $('#clearDone').textContent = `Delete the done list (${nd})`;
  $('#hdrDoneN').textContent = nd ? String(nd) : '';
  if ($('#ovDone').classList.contains('on') || document.body.dataset.tab === 'done') renderDone();
  $('#tabQN').textContent = w.length ? String(w.length) : '';
  $('#clearDone').disabled = !nd;
  if (pvId) renderPv();
  tick();
}

function renderPv() {
  const it = items[pvId];
  if (!it) { closePv(); return; }
  const x = { ...it, id: pvId };
  const p = okPhoto(it.photo);
  const key = pvId + ':' + (p ? p.length : 0);
  if (key !== pvKey) { pvKey = key; zs = 1; zx = zy = 0; $('#pvPh').innerHTML = p ? `<img src="${p}" alt="Photo of ${esc(it.name)}" draggable="false"><span class="zh">Pinch or double-tap to zoom</span>` : avatar(x); }
  $('#pvSave').style.visibility = p ? '' : 'hidden';
  const isA = it.status === 'active';
  $('#pvB').innerHTML = `<div class="pvt"><div><p class="lab">${isA ? 'Now drawing' : it.status === 'done' ? 'Finished' : 'Waiting'}</p><p class="nm">${esc(it.name)}</p>${noteHtml(it)}${byHtml(it)}</div>${isA ? `<button class="clock${it.pausedAt ? ' paused' : ''}" id="pvClock" data-act="time" aria-label="Change time left">0:00</button>` : ''}</div>
    ${isA ? `<div class="bar"><i id="pvFill"></i></div><p class="sub" id="pvSub"></p>
    <div class="acts"><button data-act="${it.pausedAt ? 'resume' : 'pause'}">${it.pausedAt ? 'Resume' : 'Pause'}</button><button data-act="add5">+5 min</button>${payBtn(x)}</div>` : `<p class="sub" id="pvSub">${it.status === 'done' && it.doneAt ? 'Finished ' + esc(new Date(it.doneAt).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + (spentMs(it) != null ? ' · drew ' + esc(fmtDur(spentMs(it))) : '') : ''}</p><div class="r3">${payBtn(x)}${it.status === 'done' ? pickBtn(x) : ''}<button data-act="edit" data-id="${esc(pvId)}" style="background:rgba(255,255,255,.14);color:#fff">Edit / notes</button></div>`}`;
}
let fromDone = false;
function closePv() { const back = fromDone && pvId; fromDone = false; pvId = null; pvKey = ''; $('#pv').classList.remove('on', 'over'); if (back) { renderDone(); if (document.body.dataset.tab !== 'done') $('#ovDone').classList.add('on'); } }

function textW(el) { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width; }
function fitClock(el) {
  if (!el) return;
  el.style.fontSize = '';
  const box = el.parentElement; if (!box) return;
  const avail = el.classList.contains('pvc') ? Math.min(box.clientWidth, el.parentElement.parentElement.clientWidth) : box.clientWidth;
  const cs = getComputedStyle(box), pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const room = avail - pad, w = textW(el);
  if (room > 0 && w > room) el.style.fontSize = Math.floor(parseFloat(getComputedStyle(el).fontSize) * room / w * 0.98) + 'px';
}
addEventListener('resize', () => { fitClock($('#clock')); fitClock($('#pvClock')); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { fitClock($('#clock')); fitClock($('#pvClock')); });
function tick() {
  const a = active(), w = list('waiting');
  let rem = 0;
  if (a) {
    const l = left(a), total = a.dur * MIN + (a.extra || 0);
    rem = Math.max(0, l);
    const txt = (l < 0 ? '+' : '') + mmss(l);
    const pct = Math.min(100, Math.max(0, 100 - l / total * 100)) + '%';
    const sub = a.pausedAt ? 'Paused · tap the time to change it' : l < 0 ? 'Over time' : 'Finishes about ' + clockAt(l) + ' · tap the time to change it';
    for (const [c, f, s] of [['#clock', '#fill', '#sub'], ['#pvClock', '#pvFill', pvId === a.id ? '#pvSub' : '#none']]) {
      const ce = $(c); if (ce && ce.textContent !== txt) { const grow = ce.textContent.length !== txt.length; ce.textContent = txt; if (grow) fitClock(ce); } if (ce && textW(ce) > ce.clientWidth + 1) fitClock(ce);
      const fe = $(f); if (fe) fe.style.width = pct;
      const se = $(s); if (se) se.textContent = sub;
    }
    $('#now').classList.toggle('over', l < 0);
    $('#pv').classList.toggle('over', l < 0 && pvId === a.id);
    const key = a.id + ':' + a.startedAt + ':' + (a.extra || 0);
    if (l <= 0 && !a.pausedAt && beeped !== key) { beeped = key; if (l > -5000) beep(); }
  }
  let acc = rem;
  w.forEach((it, i) => {
    const ms = acc;
    const txt = (!a && i === 0) ? 'Next up · ready now' : `Starts about ${clockAt(ms)} · in ${dur(ms)}`;
    const e = document.querySelector(`[data-est="${i}"]`);
    if (e) e.textContent = txt + (Number(it.mins) > 0 && Number(it.mins) !== minutes ? ` · ${Number(it.mins)} min portrait` : '');
    if (pvId === it.id) { const s = $('#pvSub'); if (s) s.textContent = txt; }
    acc += lenOf(it) * MIN;
  });
  $('#newWait').textContent = dur(acc);
  $('#newWaitSub').textContent = acc < MIN ? 'Free right now' : 'Their portrait starts about ' + clockAt(acc);
}
setInterval(tick, 1000);

/* ---------- sound & screen ---------- */
function unlock() {
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch (e) {}
}
function beep() {
  if (!audio) return;
  try {
    [0, .35, .7].forEach(t => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
      const s = audio.currentTime + t;
      g.gain.setValueAtTime(.0001, s); g.gain.exponentialRampToValueAtTime(.4, s + .02); g.gain.exponentialRampToValueAtTime(.0001, s + .28);
      o.start(s); o.stop(s + .3);
    });
  } catch (e) {}
  try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch (e) {}
}
async function keepAwake() { try { if (!wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => wake = null); } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && active()) keepAwake(); tick(); });

/* ---------- toast ---------- */
function toast(msg, fn) {
  undoFn = fn; $('#tMsg').textContent = msg; $('#tUndo').style.display = fn ? '' : 'none';
  $('#toast').classList.add('on'); clearTimeout(toastT);
  toastT = setTimeout(() => { $('#toast').classList.remove('on'); undoFn = null; }, 7000);
}
$('#tUndo').addEventListener('click', () => { const f = undoFn; undoFn = null; $('#toast').classList.remove('on'); if (f) f(); });

/* ---------- customer sheet ---------- */
function setShot(p) { photo = p; $('#shot').innerHTML = p ? `<img src="${p}" alt="Customer photo">` : 'No photo yet'; }
function setLen(v) { len = Math.min(180, Math.max(1, v)); $('#cLen').textContent = len; }
function openCust(id) {
  editId = id || null;
  const it = id ? items[id] : null;
  $('#cTitle').textContent = it ? 'Edit customer' : 'Add customer';
  $('#cSave').textContent = it ? 'Save' : 'Add to queue';
  $('#cEdit').style.display = it ? '' : 'none';
  $('#camHint').textContent = it && it.photo ? 'Tap the photo to see it full screen.' : 'Photo is optional.';
  $('[data-act="startNow"]').disabled = !!active();
  $('#cName').value = it ? it.name : '';
  $('#cPaid').checked = !!(it && it.paid);
  $('#cJob').value = it ? it.job || '' : job; $('#cCharge').checked = it ? chargeOf(it) : charge; syncCharge();
  const isDone = !!(it && it.status === 'done');
  $('#cPick').checked = !!(it && it.picked); $('#cPickWrap').style.display = isDone ? '' : 'none';
  $('#cLenWrap').style.display = isDone || (it && it.status === 'active') ? 'none' : '';
  if (isDone || (it && it.status === 'active')) $('#cEdit').style.display = 'none';
  $('#cNote').value = it ? it.note || '' : '';
  { const p0 = it ? priceOf(it) : (price > 0 ? price : null); $('#cPrice').value = p0 != null ? p0 : ''; }
  setLen(it ? lenOf(it) : minutes);
  setShot(it ? okPhoto(it.photo) : null);
  orig = null; $('#saveShot').hidden = true;
  $('#ovCust').classList.add('on');
  if (!it) setTimeout(() => $('#cName').focus(), 50);
}
const closeAll = () => { document.querySelectorAll('.ov').forEach(o => o.classList.remove('on')); editId = null; tId = null; resetConfirm(); };

function shrink(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const s = Math.min(1, 1800 / Math.max(im.width, im.height)), c = document.createElement('canvas');
      c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u);
      let out = c.toDataURL('image/jpeg', .88);
      for (const q of [.78, .65, .5]) if (out.length > 850000) out = c.toDataURL('image/jpeg', q);
      res(out);
    };
    im.onerror = () => { URL.revokeObjectURL(u); rej(); };
    im.src = u;
  });
}
['#cam', '#gal'].forEach(sel => $(sel).addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0]; e.target.value = '';
  if (!f) return;
  $('#shot').textContent = 'Loading…';
  try { setShot(await shrink(f)); orig = /^image\/(jpeg|png|webp)$/.test(f.type) ? f : null; $('#saveShot').hidden = false; } catch (err) { setShot(null); $('#camHint').textContent = 'That photo could not be read. Try another.'; }
}));

$('#cForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#cName').value.trim() || 'Customer ' + (Object.keys(items).length + 1);
  const paid = $('#cPaid').checked;
  const base = editId && items[editId] ? items[editId] : null;
  const paidAt = paid ? (base && base.paid ? base.paidAt : Date.now()) : null;
  const pv = parseFloat($('#cPrice').value), cprice = pv >= 0 ? pv : null;
  const cjob = $('#cJob').value.trim().slice(0, 60) || null, ccharge = $('#cCharge').checked;
  const mins = len === minutes && !(base && base.mins) ? null : len;
  const note = $('#cNote').value.trim().slice(0, 600);
  if (base) {
    const picked = base.status === 'done' ? $('#cPick').checked : !!base.picked;
    put(editId, { ...base, name, photo: photo || null, paid, paidAt, mins, note, price: cprice, job: cjob, charge: ccharge, picked, pickedAt: picked ? (base.picked ? base.pickedAt : Date.now()) : null });
  } else {
    const w = list('waiting');
    put(newId(), { name, photo: photo || null, note, paid, paidAt, mins, price: cprice, job: cjob, charge: ccharge, picked: false, status: 'waiting', addedAt: Date.now(), addedBy: myName || null, order: w.length ? w[w.length - 1].order + 1 : Date.now() });
  }
  closeAll();
});

/* ---------- time sheet ---------- */
function openTime(id) {
  const it = items[id]; if (!it) return;
  tId = id;
  const isA = it.status === 'active';
  tVal = isA ? Math.max(0, Math.ceil(left(it) / MIN)) : lenOf(it);
  $('#tTitle').textContent = (isA ? 'Time left for ' : 'Portrait length for ') + it.name;
  $('#tHint').textContent = isA ? 'The countdown jumps to this many minutes left.' : 'How long this portrait will take.';
  $('#tRestart').style.display = isA ? '' : 'none';
  $('#tVal').textContent = tVal;
  $('#ovTime').classList.add('on');
}

/* ---------- confirm-by-second-tap ---------- */
let confirmEl = null;
function resetConfirm() { if (confirmEl) { confirmEl.textContent = confirmEl.dataset.label; confirmEl = null; } }
function confirmTap(el, msg) {
  if (confirmEl === el) { resetConfirm(); return true; }
  resetConfirm(); el.dataset.label = el.textContent; el.textContent = msg; confirmEl = el; return false;
}

/* ---------- actions ---------- */
function setTab(t, init) {
  if (!['now', 'queue', 'done', 'settings'].includes(t)) t = 'now';
  document.body.dataset.tab = t; try { localStorage.setItem('pq.tab', t); } catch (e) {}
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-current', b.dataset.tab === t ? 'page' : 'false'));
  $('#ovDone').classList.remove('on'); $('#ovSet').classList.remove('on');
  if (t === 'done' && !init) { fromDone = false; if (pvId) closePv(); if (typeof loadHistory === 'function') loadHistory(); renderDone(); }
  if (!init) scrollTo(0, 0);
}
const acts = {
  add: () => openCust(),
  edit: el => { if (pvId) { fromDone = false; closePv(); } openCust(el.dataset.id); },
  pick: el => { const it = items[el.dataset.id]; if (!it) return; const picked = !it.picked; put(el.dataset.id, { ...it, picked, pickedAt: picked ? Date.now() : null }); },
  close: closeAll,
  view: el => { pvId = el.dataset.id; renderPv(); $('#pv').classList.add('on'); tick(); },
  shotView: () => { if (editId && photo && items[editId] && items[editId].photo === photo) { const id = editId; closeAll(); acts.view({ dataset: { id } }); } },
  pvClose: closePv,
  doneList: () => setTab('done'),
  doneView: el => { const id = el.dataset.id; closeAll(); acts.view({ dataset: { id } }); fromDone = true; },
  savePhoto: () => { const it = items[pvId]; if (it) savePic(okPhoto(it.photo), it.name); },
  saveShot: () => savePic(orig || photo, $('#cName').value.trim() || 'customer'),
  zIn: () => zoomTo(zs * 1.6),
  zOut: () => zoomTo(zs / 1.6),
  start: el => {
    const it = items[el.dataset.id]; if (!it || active()) return;
    unlock(); keepAwake();
    put(el.dataset.id, { ...it, status: 'active', startedAt: Date.now(), dur: lenOf(it), extra: 0, pausedAt: null, pausedMs: 0 });
  },
  startNow: () => { const id = editId; closeAll(); acts.start({ dataset: { id } }); },
  pause: () => { const a = active(); if (a) put(a.id, { ...body(a), pausedAt: Date.now() }); },
  resume: () => { unlock(); const a = active(); if (a && a.pausedAt) put(a.id, { ...body(a), pausedMs: (a.pausedMs || 0) + Date.now() - a.pausedAt, pausedAt: null }); },
  add5: () => { unlock(); const a = active(); if (a) put(a.id, { ...body(a), extra: (a.extra || 0) + 5 * MIN }); },
  pay: el => { const it = items[el.dataset.id]; if (!it) return; const paid = !it.paid; put(el.dataset.id, { ...it, paid, paidAt: paid ? Date.now() : null }); },
  time: el => { unlock(); const a = active(); openTime(el.dataset.id || (a && a.id)); },
  t: el => { tVal = Math.min(180, Math.max(0, tVal + Number(el.dataset.d))); $('#tVal').textContent = tVal; },
  tSave: () => {
    const it = items[tId]; if (!it) return closeAll();
    if (it.status === 'active') put(tId, { ...it, extra: (it.extra || 0) + tVal * MIN - left(it) });
    else put(tId, { ...it, mins: Math.max(1, tVal) });
    closeAll();
  },
  tRestart: () => {
    const it = items[tId];
    if (it && it.status === 'active') put(tId, { ...it, startedAt: Date.now(), extra: 0, pausedAt: null, pausedMs: 0 });
    closeAll();
  },
  finish: () => {
    const a = active(); if (!a) return;
    const prev = body(a);
    put(a.id, { ...prev, status: 'done', doneAt: Date.now(), doneBy: myName || null });
    if (pvId === a.id) closePv();
    toast(a.paid || !chargeOf(a) ? `${a.name} finished` : `${a.name} finished · not marked paid`, () => { if (!active()) put(a.id, prev); });
  },
  front: () => {
    const it = items[editId]; if (!it) return;
    const w = list('waiting');
    put(editId, { ...it, order: (w.length ? w[0].order : Date.now()) - 1 }); closeAll();
  },
  up: () => {
    const w = list('waiting'), i = w.findIndex(x => x.id === editId);
    if (i > 0) { const A = w[i], B = w[i - 1]; put(A.id, { ...body(A), order: B.order }); put(B.id, { ...body(B), order: A.order }); }
    closeAll();
  },
  remove: el => {
    if (!confirmTap(el, 'Tap again to remove')) return;
    const id = editId, prev = body({ ...items[id] }); closeAll();
    put(id, null);
    toast(`${prev.name} removed`, () => put(id, prev));
  },
  lenMinus: () => setLen(len - 1),
  lenPlus: () => setLen(len + 1),
  minus: () => { minutes = Math.max(1, minutes - 1); saveSettings(); },
  plus: () => { minutes = Math.min(180, minutes + 1); saveSettings(); },
  clearDone: async el => {
    if (!confirmTap(el, 'Tap again to delete the done list')) return;
    for (const d of list('done')) put(d.id, null);
    if (fs) { try { const s = await getDocs(query(collection(fs, 'queue'), where('doneAt', '>', 0))); s.docs.forEach(d => deleteDoc(d.ref).catch(saveErr)); } catch (e) { saveErr(e); } }
  },
  clearAll: async el => {
    if (!confirmTap(el, 'Tap again to clear everything')) return;
    for (const id of Object.keys(items)) put(id, null);
    if (fs) { try { const s = await getDocs(collection(fs, 'queue')); s.docs.forEach(d => deleteDoc(d.ref).catch(saveErr)); } catch (e) { saveErr(e); } }
    closeAll();
  },
  signOut: () => { if (auth) signOut(auth); closeAll(); }
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (el && acts[el.dataset.act]) { e.preventDefault(); acts[el.dataset.act](el); if (el.dataset.act === 'start' || el.dataset.act === 'startNow') setTab('now'); }
  else if (e.target.classList.contains('ov')) closeAll();
  if (!el || !['remove', 'clearDone', 'clearAll'].includes(el.dataset.act)) resetConfirm();
});
$('#myName').value = myName;
$('#myName').addEventListener('input', e => { myName = e.target.value.trim().slice(0, 24); try { localStorage.setItem('pq.myName', myName); } catch (err) {} });
$('#job').addEventListener('input', e => { job = e.target.value.slice(0, 60); saveSettings(); $('#jobTag').textContent = job ? '· ' + job : ''; });
$('#charge').addEventListener('change', e => { charge = e.target.checked; saveSettings(); render(); });
$('#cCharge').addEventListener('change', () => syncCharge());
document.addEventListener('click', e => { const b = e.target.closest('[data-hm]'); if (b) { hMode = b.dataset.hm; try { localStorage.setItem('pq.hm', hMode); } catch (e2) {} renderDone(); } });
$('#price').addEventListener('input', e => { const v = parseFloat(e.target.value); price = v >= 0 ? v : null; saveSettings(); });
document.addEventListener('click', e => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeAll(); closePv(); } });

/* ---------- save photo to phone ---------- */
async function savePic(src, name) {
  if (!src) return;
  if (!downloads) return localSave(src, name);
  try {
    let data = src, ext = 'jpg';
    if (typeof src === 'string') { const b = atob(src.split(',')[1]); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); data = u; ext = (src.match(/^data:image\/(\w+)/) || [])[1] || 'jpg'; }
    else ext = src.type.split('/')[1];
    if (ext === 'jpeg') ext = 'jpg';
    const d = new Date(), stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const r = await downloads.save({ filename: `${stamp} ${String(name).replace(/[^\w \-]/g, '').trim() || 'customer'}.${ext}`, data });
    if (r && r.status === 'saved') toast('Photo saved');
  } catch (e) {
    if (e && e.code === 'declined') return;
    toast(e && e.code === 'host_unavailable' ? 'This app cannot save files. Open the page in your browser to save.' : 'Photo could not be saved');
  }
}

async function localSave(src, name) {
  try {
    const blob = typeof src === 'string' ? await (await fetch(src)).blob() : src;
    const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    const fname = `${new Date().toISOString().slice(0, 10)} ${String(name).replace(/[^\w \-]/g, '').trim() || 'customer'}.${ext}`;
    const file = new File([blob], fname, { type: blob.type || 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = fname; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('Photo saved');
  } catch (e) { if (!e || e.name !== 'AbortError') toast('Photo could not be saved'); }
}

/* ---------- done list ---------- */
var hMode;
function spentMs(d) { return d && d.startedAt && d.doneAt ? Math.max(0, ((d.pausedAt || d.doneAt) - d.startedAt) - (d.pausedMs || 0)) : null; }
function fmtDur(ms) { const m = Math.max(1, Math.round(ms / 60000)); return m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'; }
function renderDone() {
  const hm = hMode || (() => { try { return localStorage.getItem('pq.hm') || 'date'; } catch (e) { return 'date'; } })(); hMode = hm;
  document.querySelectorAll('[data-hm]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.hm === hm)));
  const done = list('done').sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  if (!done.length) { $('#dBody').innerHTML = '<p class="none">No finished portraits yet.</p>'; return; }
  const groups = new Map();
  for (const d of done) { const k = hm === 'job' ? (d.job || '') : new Date(d.doneAt || 0).toDateString(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d); }
  const dShort = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
  $('#dBody').innerHTML = [...groups].map(([k, ds]) => {
    const ch = ds.filter(chargeOf), paidL = ch.filter(d => d.paid), take = paidL.reduce((s, d) => s + (priceOf(d) || 0), 0), waitPick = ds.filter(d => !d.picked).length;
    let label, extra = '';
    if (hm === 'job') { label = k || 'No job name'; const a = dShort(ds[ds.length - 1].doneAt || 0), b = dShort(ds[0].doneAt || 0); extra = a === b ? a : a + ' – ' + b; }
    else { label = new Date(k).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }); const js = [...new Set(ds.map(d => d.job).filter(Boolean))]; if (js.length) extra = js.join(', '); }
    const bits = []; if (extra) bits.push(extra); bits.push(ds.length + ' done'); { const tot = ds.reduce((s, d) => s + (spentMs(d) || 0), 0); if (tot) bits.push(fmtDur(tot) + ' drawing'); }
    if (ch.length) bits.push(paidL.length + ' paid' + (take > 0 ? ' · ' + money(take) : ''));
    if (ch.length < ds.length) bits.push((ds.length - ch.length) + ' event-paid');
    if (waitPick) bits.push(waitPick + ' not picked up');
    const when = d => hm === 'job' ? new Date(d.doneAt || 0).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : new Date(d.doneAt || 0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `<p class="day">${esc(label)} <small>· ${esc(bits.join(' · '))}</small></p>
    <ul class="dl">${ds.map(d => `<li><button data-act="doneView" data-id="${esc(d.id)}">${avatar(d)}<span class="rt"><span class="rn">${esc(d.name)}</span><span class="re">${esc(when(d))}${hm === 'date' && d.job ? ' · ' + esc(d.job) : ''}</span>${spentMs(d) != null ? `<span class="re">Drew <b>${esc(fmtDur(spentMs(d)))}</b>${d.dur ? ' · timer ' + Number(d.dur) + ' min' : ''}</span>` : d.dur ? `<span class="re">Timer ${Number(d.dur)} min</span>` : ''}${noteHtml(d)}${byHtml(d)}</span></button><span class="btns">${payBtn(d)}${pickBtn(d)}</span></li>`).join('')}</ul>`;
  }).join('');
}

/* ---------- zoom ---------- */
function applyZ() {
  const ph = $('#pvPh'), im = ph.querySelector('img'); if (!im) return;
  const mx = (zs - 1) * ph.clientWidth / 2, my = (zs - 1) * ph.clientHeight / 2;
  zx = Math.max(-mx, Math.min(mx, zx)); zy = Math.max(-my, Math.min(my, zy));
  im.style.transform = `translate(${zx}px,${zy}px) scale(${zs})`;
  const h = ph.querySelector('.zh'); if (h && zs > 1) h.remove();
}
function zoomTo(s) { zs = Math.min(6, Math.max(1, s)); if (zs === 1) zx = zy = 0; applyZ(); }
{
  const ph = $('#pvPh'), pts = new Map();
  let pinch = null, lastTap = 0, moved = 0;
  ph.addEventListener('pointerdown', e => { if (!ph.querySelector('img')) return; ph.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = null; moved = 0; });
  ph.addEventListener('pointermove', e => {
    const prev = pts.get(e.pointerId); if (!prev) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved += Math.abs(e.clientX - prev.x) + Math.abs(e.clientY - prev.y);
    const p = [...pts.values()];
    if (p.length === 2) {
      const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      if (!pinch) { pinch = { d, s: zs }; return; }
      zoomTo(pinch.s * d / pinch.d);
    } else if (p.length === 1 && zs > 1) { zx += e.clientX - prev.x; zy += e.clientY - prev.y; applyZ(); }
  });
  const end = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId); pinch = null;
    if (e.type === 'pointerup' && !pts.size && moved < 10) {
      const t = Date.now();
      if (t - lastTap < 320) { zoomTo(zs > 1 ? 1 : 2.5); lastTap = 0; } else lastTap = t;
    }
  };
  ph.addEventListener('pointerup', end); ph.addEventListener('pointercancel', end);
  ph.addEventListener('wheel', e => { e.preventDefault(); zoomTo(zs * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); }, { passive: false });
}

/* ---------- connect to saved data ---------- */
const toMap = s => { const m = {}; s.docs.forEach(d => { m[d.id] = { ...d.data() }; }); return m; };
function merge() { items = { ...histM, ...todayM, ...liveM }; render(); }
const listenErr = e => status(e && e.code === 'permission-denied' ? 'This account is not allowed to see the queue. Check the Firebase rules.' : 'Sync problem (' + (e && e.code || 'error') + ')');
function loadHistory() {
  if (!fs || histOn) return;
  histOn = true;
  unsubs.push(onSnapshot(query(collection(fs, 'queue'), where('doneAt', '>', 0), orderBy('doneAt', 'desc'), limit(300)), s => { histM = toMap(s); merge(); }, listenErr));
}
function startSync() {
  if (document.body.dataset.tab === 'done') setTimeout(loadHistory, 0);
  const col = collection(fs, 'queue');
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  unsubs.push(onSnapshot(query(col, where('status', 'in', ['waiting', 'active'])), { includeMetadataChanges: true }, s => {
    status(s.metadata.fromCache ? 'Offline · changes sync when back online' : '');
    liveM = toMap(s); merge();
  }, listenErr));
  unsubs.push(onSnapshot(query(col, where('doneAt', '>=', t0.getTime())), s => { todayM = toMap(s); merge(); }, listenErr));
  unsubs.push(onSnapshot(doc(fs, 'settings', 'app'), s => {
    if (s.exists() && !s.metadata.hasPendingWrites) {
      const v = s.data(); const m = Number(v.minutes);
      if (m > 0 && m <= 180) minutes = m;
      price = typeof v.price === 'number' && v.price >= 0 ? v.price : null;
      job = typeof v.job === 'string' ? v.job : ''; charge = v.charge !== false;
      cache(); render();
    }
  }, () => {}));
}

render();
if (!cloud) {
  status('');
} else {
  status('');
  const app = initializeApp(cfg);
  fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager(), cacheSizeBytes: 100 * 1024 * 1024 }), ignoreUndefinedProperties: true });
  auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
  onAuthStateChanged(auth, u => {
    unsubs.forEach(f => f()); unsubs = []; liveM = {}; todayM = {}; histM = {}; histOn = false; items = {}; render();
    $('#signOutBtn').hidden = !u;
    $('#who').textContent = u ? 'Signed in as ' + u.email : '';
    if (u && !myName) { const p = (u.email || '').split('@')[0].split(/[._\d]/)[0]; myName = p ? p.charAt(0).toUpperCase() + p.slice(1) : ''; $('#myName').value = myName; try { localStorage.setItem('pq.myName', myName); } catch (err) {} }
    if (!u) { $('#login').classList.add('on'); status('Signed out'); return; }
    $('#login').classList.remove('on');
    startSync();
  });
  $('#lForm').addEventListener('submit', async e => {
    e.preventDefault(); $('#lErr').textContent = 'Signing in…';
    try { await signInWithEmailAndPassword(auth, $('#lEmail').value.trim(), $('#lPass').value); $('#lErr').textContent = ''; $('#lPass').value = ''; }
    catch (err) { $('#lErr').textContent = /network/.test(err.code) ? 'No internet. Sign in once while online, then it works offline.' : 'Wrong email or password.'; }
  });
  $('#lReset').addEventListener('click', async () => {
    const em = $('#lEmail').value.trim();
    if (!em) { $('#lErr').textContent = 'Type your email first, then tap Forgot password.'; return; }
    try { await sendPasswordResetEmail(auth, em); $('#lErr').textContent = 'Check your email for a reset link.'; } catch (err) { $('#lErr').textContent = 'Could not send the reset email.'; }
  });
}

setTab((() => { try { return localStorage.getItem('pq.tab'); } catch (e) { return null; } })(), true);
