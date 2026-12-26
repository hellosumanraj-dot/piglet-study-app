let me = null, timer, tries = 0, busy = false;
const get = k => localStorage.getItem(k), put = (k, v) => localStorage.setItem(k, v);
const api = (url, opt) => fetch(url, { ...opt, signal: AbortSignal.timeout(10000) });
const report = (type, message) => api('/api/log', { method: 'POST', body: JSON.stringify({ type, message }) }).catch(() => {});

function account() {
  return `<h2>Account</h2><div class="card">${me
    ? `<b>${esc(me.name)}</b><div class="mut">${get('pigletDirty') ? 'Waiting to sync' : 'Synced'}</div><button class="ghost" onclick="logout()">Log out</button>`
    : '<button class="big" onclick="location.href=\'/auth/login\'">Continue with Google</button>'}
  <button class="ghost" onclick="feedback()">Send feedback</button></div>`;
}
function feedback() {
  sheet('Feedback', '<textarea class="field" name="v" rows="4" aria-label="Feedback" placeholder="What should be better?" required></textarea>', f => report('feedback', f.v));
}
// Puts the cloud copy on this device and restarts the app with it
function useCloud(r) {
  r.data ? put(KEY, JSON.stringify(r.data)) : localStorage.removeItem(KEY);
  localStorage.removeItem(KEY + 'Backup');
  put('pigletVersion', r.version); put('pigletOwner', r.user.id); localStorage.removeItem('pigletDirty');
  location.reload();
}
function conflict(r) {
  if (confirm('The cloud has different data.\nOK: use cloud data\nCancel: keep this device’s data')) useCloud(r);
  else { put('pigletVersion', r.version); put('pigletOwner', r.user.id); put('pigletDirty', 1); push(); }
}
async function push() {
  if (!me || busy || !get('pigletDirty')) return;
  busy = true;
  const body = JSON.stringify({ data: D, version: +get('pigletVersion') || 0 }), sent = JSON.stringify(D);
  try {
    const res = await api('/api/data', { method: 'PUT', body });
    if (res.status === 409) { busy = false; return conflict(await res.json()); }
    if (!res.ok) throw new Error(res.status);
    put('pigletVersion', (await res.json()).version); tries = 0;
    if (sent === JSON.stringify(D)) localStorage.removeItem('pigletDirty'); else later(2000);
  } catch (e) { later(Math.min(60000, 2000 * 2 ** tries++)); }
  busy = false;
}
function later(ms) { clearTimeout(timer); timer = setTimeout(push, ms); }
async function pull() {
  if (busy) return;
  try {
    const res = await api('/api/data');
    if (res.status === 401) { me = null; return; }
    if (!res.ok) return;
    const r = await res.json(); me = r.user; onLogin();
    const owner = get('pigletOwner');
    if (owner && owner !== me.id) return useCloud(r);
    if (!owner) {
      if (r.data && get(KEY)) return conflict(r);
      if (r.data) return useCloud(r);
      put('pigletOwner', me.id); put('pigletDirty', 1); save();
    } else if (r.version !== +get('pigletVersion')) {
      return get('pigletDirty') ? conflict(r) : useCloud(r);
    }
    push();
    if (!$('dlg').open) render();
  } catch (e) {}
}
async function logout() {
  await push();
  if (get('pigletDirty')) return alert('Some changes are not synced yet. Connect to the internet and try again.');
  try { if (!(await api('/api/logout', { method: 'POST' })).ok) return; } catch (e) { return; }
  [KEY, KEY + 'Backup', 'pigletOwner', 'pigletVersion'].forEach(k => localStorage.removeItem(k));
  location.reload();
}
addEventListener('saved', () => { put('pigletDirty', 1); later(2000); });
addEventListener('online', pull);
document.addEventListener('visibilitychange', () => document.hidden ? push() : pull());
addEventListener('error', e => report('error', e.message + ' line ' + e.lineno));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
report('open', 'app'); pull();
