const json = (d, status = 200) => Response.json(d, { status, headers: { 'Cache-Control': 'no-store' } });
const rand = () => crypto.randomUUID() + crypto.randomUUID();
const hash = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const cookie = (req, n) => (req.headers.get('Cookie') || '').split('; ').find(c => c.startsWith(n + '='))?.slice(n.length + 1);
const setCookie = (n, v, age) => `${n}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const redirect = (to, ...cookies) => { const h = new Headers({ Location: to }); cookies.forEach(c => h.append('Set-Cookie', c)); return new Response(null, { status: 302, headers: h }); };

async function limited(env, key, max) {
  const win = Math.floor(Date.now() / 60000);
  const r = await env.DB.prepare('INSERT INTO rate VALUES(?1,?2,1) ON CONFLICT(key) DO UPDATE SET n=CASE WHEN win=?2 THEN n+1 ELSE 1 END, win=?2 RETURNING n').bind(key, win).first();
  return r.n > max;
}

const pbkdf = async (password, salt) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
};
async function newSession(env, userId) {
  const token = rand(), age = 30 * 86400;
  await env.DB.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(await hash(token), userId, Date.now() + age * 1000).run();
  return setCookie('sid', token, age);
}

async function route(req, env) {
  if (!['/api/', '/auth/'].some(s => new URL(req.url).pathname.startsWith(s))) return env.ASSETS.fetch(req);
  const url = new URL(req.url), path = url.pathname, back = url.origin + '/auth/callback', ip = req.headers.get('CF-Connecting-IP') || 'local';
  if (req.method !== 'GET' && req.headers.get('Origin') !== url.origin) return json({ error: 'origin' }, 403);
  if (await limited(env, ip, 120)) return json({ error: 'slow down' }, 429);

  if (path === '/auth/login') {
    const state = rand();
    const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: back, response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' });
    return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + q, setCookie('state', state, 600));
  }
  if (path === '/auth/callback') {
    if (!url.searchParams.get('code') || url.searchParams.get('state') !== cookie(req, 'state')) return redirect('/');
    const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code: url.searchParams.get('code'), client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: back, grant_type: 'authorization_code' }) });
    if (!res.ok) return new Response('Login failed. Go back and try again.', { status: 401 });
    // The ID token comes straight from Google over HTTPS, so its claims are checked without a signature step
    const part = (await res.json()).id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const u = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), c => c.charCodeAt(0))));
    if (u.aud !== env.GOOGLE_CLIENT_ID || !u.iss.endsWith('accounts.google.com') || u.exp * 1000 < Date.now()) return redirect('/');
    const token = rand(), age = 30 * 86400;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email, name=excluded.name').bind(u.sub, u.email, u.name || u.email, Date.now()),
      env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()),
      env.DB.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(await hash(token), u.sub, Date.now() + age * 1000)
    ]);
    return redirect('/', setCookie('sid', token, age), setCookie('state', '', 0));
  }

  if (req.method === 'POST' && (path === '/auth/signup' || path === '/auth/signin')) {
    const b = await req.json();
    const email = String(b.email || '').trim().toLowerCase(), password = String(b.password || ''), name = String(b.name || '').trim().slice(0, 60);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || password.length < 8 || password.length > 128) return json({ error: 'Enter a valid email and a password of 8 or more characters.' }, 400);
    if (await limited(env, 'login:' + email, 5)) return json({ error: 'Too many tries. Wait a minute.' }, 429);
    const found = await env.DB.prepare('SELECT user_id,salt,hash FROM credentials WHERE email=?').bind(email).first();
    let id = found?.user_id;
    if (path === '/auth/signup') {
      if (found) return json({ error: 'This email already has an account. Log in instead.' }, 409);
      const salt = rand();
      id = 'e:' + crypto.randomUUID();
      await env.DB.batch([
        env.DB.prepare('INSERT INTO credentials VALUES(?,?,?,?)').bind(email, id, salt, await pbkdf(password, salt)),
        env.DB.prepare('INSERT INTO users VALUES(?,?,?,?)').bind(id, email, name || email.split('@')[0], Date.now())
      ]);
    } else if ((await pbkdf(password, found?.salt || 'none')) !== found?.hash) return json({ error: 'Wrong email or password.' }, 401);
    return new Response('{}', { headers: { 'Set-Cookie': await newSession(env, id) } });
  }

  const sid = cookie(req, 'sid');
  const user = sid && await env.DB.prepare('SELECT u.id,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').bind(await hash(sid), Date.now()).first();
  if (path === '/api/log' && req.method === 'POST') {
    const b = await req.json();
    await env.DB.prepare('INSERT INTO logs(user_id,type,message,created) VALUES(?,?,?,?)').bind(user?.id || null, String(b.type).slice(0, 20), String(b.message).slice(0, 1000), Date.now()).run();
    return json({ ok: true });
  }
  if (!user) return json({ error: 'login' }, 401);

  if (path === '/api/logout' && req.method === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(await hash(sid)).run();
    return new Response('{}', { headers: { 'Set-Cookie': setCookie('sid', '', 0) } });
  }
  if (path === '/api/account' && req.method === 'DELETE') {
    await env.DB.batch(['user_data WHERE user_id', 'sessions WHERE user_id', 'logs WHERE user_id', 'credentials WHERE user_id', 'users WHERE id'].map(t => env.DB.prepare(`DELETE FROM ${t}=?`).bind(user.id)));
    return new Response('{}', { headers: { 'Set-Cookie': setCookie('sid', '', 0) } });
  }
  if (path === '/api/data') {
    const row = await env.DB.prepare('SELECT data,version FROM user_data WHERE user_id=?').bind(user.id).first();
    const current = { user, version: row?.version || 0, data: row ? JSON.parse(row.data) : null };
    if (req.method === 'GET') return json(current);
    if (req.method === 'PUT') {
      const text = await req.text();
      if (text.length > 900000) return json({ error: 'too big' }, 413);
      const { data, version } = JSON.parse(text);
      if (!['subjects', 'schedule', 'sessions', 'notes', 'exams'].every(k => Array.isArray(data?.[k]))) return json({ error: 'bad data' }, 400);
      // Saves only if nobody else saved since this device last read
      const done = await env.DB.prepare('INSERT INTO user_data VALUES(?1,?2,1,?3) ON CONFLICT(user_id) DO UPDATE SET data=?2, version=version+1, updated=?3 WHERE version=?4 RETURNING version').bind(user.id, JSON.stringify(data), Date.now(), version).first();
      return done ? json({ version: done.version }) : json(current, 409);
    }
  }
  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(req, env) {
    try { return await route(req, env); }
    catch (e) { console.error(JSON.stringify({ path: new URL(req.url).pathname, error: e.message })); return json({ error: 'server' }, 500); }
  }
};
