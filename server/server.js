require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Pool } = require('pg');
const webpush = require('web-push');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;          // password of the built-in "owner" login
const ORIGIN = process.env.WEB_ORIGIN || '*';
if (!ADMIN_PASSWORD || !process.env.DATABASE_URL) { console.error('Missing ADMIN_PASSWORD or DATABASE_URL'); process.exit(1); }

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_NO_SSL ? false : { rejectUnauthorized: false } });
const app = express();
app.set('trust proxy', true);
app.use(cors({ origin: ORIGIN }));
app.use(express.json());
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: ORIGIN }, pingInterval: 5000, pingTimeout: 8000 });

// Edit the messages here if you want
const ALERTS = {
  fire:       { title: 'FIRE',        message: 'Evacuate calmly using the nearest safe exit. Bring your students to the assembly area.' },
  earthquake: { title: 'EARTHQUAKE',  message: 'DROP, COVER and HOLD. When shaking stops, evacuate to the open field.' },
  lockdown:   { title: 'LOCKDOWN',    message: 'Lock the door, turn off the lights, stay quiet and away from windows. Wait for instructions.' },
  general:    { title: 'EMERGENCY',   message: 'Stay calm. Wait for further instructions from the administration.' },
  test:       { title: 'TEST / DRILL', message: 'This is only a test of the alert system. No action needed.' }
};
const DEFAULT_SOUNDS = { general: 'siren', fire: 'beep', earthquake: 'wail', lockdown: 'triple', test: 'chime' };
const soundMap = { ...DEFAULT_SOUNDS };

let active = null;
let lastTrigger = 0;
const online = new Map();      // roomId -> connection count
const fails = new Map();       // ip -> {n, until}
const admins = new Map();      // id -> {id,name,username,role,ph}
const OWNER = { id: 0, name: 'Owner', role: 'owner' };

const wrap = fn => (req, res, next) => fn(req, res, next).catch(e => { console.error(e); res.status(500).json({ error: 'server error' }); });
const ipOf = (headers, fallback) => String(headers['x-forwarded-for'] || fallback || '').split(',')[0].trim();
const eq = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const blocked = k => (fails.get(k) || { until: 0 }).until > Date.now();
const failed = k => { const f = fails.get(k) || { n: 0, until: 0 }; f.n++; if (f.n >= 10) { f.until = Date.now() + 10 * 60 * 1000; f.n = 0; } fails.set(k, f); };

// ---------- accounts & login tokens ----------
const SESSION_KEY = crypto.createHash('sha256').update('alert-session-v2:' + ADMIN_PASSWORD).digest();   // changing ADMIN_PASSWORD logs everyone out
const hmac = s => crypto.createHmac('sha256', SESSION_KEY).update(s).digest('hex');
const hashPw = pw => { const salt = crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex'); };
const checkPw = (pw, stored) => { const [salt, h] = String(stored).split(':'); const x = crypto.scryptSync(pw, salt, 32), y = Buffer.from(h, 'hex'); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const phOf = u => (u.id === 0 ? 'o' : u.ph);
function makeToken(u) { const p = u.id + '.' + (Date.now() + 90 * 864e5); return p + '.' + hmac(p + '.' + phOf(u)); }   // 90 days
function userFromToken(t) {
  const m = /^(\d+)\.(\d+)\.([0-9a-f]{64})$/.exec(String(t || ''));
  if (!m || Number(m[2]) < Date.now()) return null;
  const id = Number(m[1]), u = id === 0 ? OWNER : admins.get(id);
  return u && eq(m[3], hmac(m[1] + '.' + m[2] + '.' + phOf(u))) ? u : null;
}
const auth = role => (req, res, next) => {
  const u = userFromToken(req.get('x-auth'));
  if (!u) return res.status(401).json({ error: 'unauthorized' });
  if (role === 'owner' && u.role !== 'owner') return res.status(403).json({ error: 'owner only' });
  req.user = u; next();
};
const anyAdmin = auth(), ownerOnly = auth('owner');
async function loadAdmins() {
  admins.clear();
  (await pool.query('select id, name, username, pass_hash from admins')).rows.forEach(r => admins.set(r.id, { id: r.id, name: r.name, username: r.username, role: 'admin', ph: r.pass_hash.slice(0, 16) }));
}

// ---------- helpers ----------
const publicActive = () => active && { id: active.id, type: active.type, sound: active.sound, title: active.title, message: active.message, at: active.at, sentBy: active.sentBy };
async function roomList(withToken) {
  const { rows } = await pool.query('select id, name, token, last_seen, app_version from rooms order by name');
  return rows.map(r => ({
    id: r.id, name: r.name, lastSeen: r.last_seen, version: r.app_version, token: withToken ? r.token : undefined,
    online: (online.get(r.id) || 0) > 0, acked: !!(active && active.acks.has(r.id))
  }));
}
const pushRooms = () => io.to('admins').emit('rooms');

// ---------- phone push (teachers) ----------
let vapid = null;
async function initPush() {
  const r = await pool.query("select value from settings where key='vapid'");
  if (r.rows[0]) vapid = JSON.parse(r.rows[0].value);
  else { vapid = webpush.generateVAPIDKeys(); await pool.query("insert into settings(key,value) values('vapid',$1)", [JSON.stringify(vapid)]); }
  const sub = process.env.VAPID_SUBJECT || (/^https:/.test(ORIGIN) ? ORIGIN : 'mailto:admin@example.com');
  webpush.setVapidDetails(sub, vapid.publicKey, vapid.privateKey);
  if (!(await pool.query("select 1 from settings where key='teacher_code'")).rowCount) await newCode();
}
async function newCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c = '';
  for (let i = 0; i < 6; i++) c += chars[crypto.randomInt(chars.length)];
  await pool.query("insert into settings(key,value) values('teacher_code',$1) on conflict (key) do update set value=excluded.value", [c]);
  return c;
}
const getCode = async () => (await pool.query("select value from settings where key='teacher_code'")).rows[0].value;
async function pushAll(payload) {
  const { rows } = await pool.query('select id, endpoint, p256dh, auth from push_subs');
  await Promise.all(rows.map(async s => {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { urgency: 'high', TTL: 900 }); }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) await pool.query('delete from push_subs where id=$1', [s.id]); }
  }));
}

// ---------- REST ----------
app.get('/', (req, res) => res.send('ok'));

app.post('/api/login', wrap(async (req, res) => {
  const ip = ipOf(req.headers, req.ip);
  if (blocked(ip)) return res.status(429).json({ error: 'too many attempts, try again in 10 minutes' });
  const un = String((req.body || {}).username || '').trim().toLowerCase(), pw = String((req.body || {}).password || '');
  let user = null;
  if (un === 'owner') { if (eq(pw, ADMIN_PASSWORD)) user = OWNER; }
  else { const a = (await pool.query('select id, pass_hash from admins where username=$1', [un])).rows[0]; if (a && checkPw(pw, a.pass_hash)) user = admins.get(a.id); }
  if (!user) { failed(ip); return res.status(401).json({ error: 'unauthorized' }); }
  fails.delete(ip);
  res.json({ ok: true, token: makeToken(user), user: { name: user.name, role: user.role } });
}));
app.get('/api/me', anyAdmin, (req, res) => res.json({ user: { name: req.user.name, role: req.user.role } }));

// rooms
app.get('/api/rooms', anyAdmin, wrap(async (req, res) => res.json(await roomList(req.user.role === 'owner'))));
app.post('/api/rooms', ownerOnly, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'name required' });
  try { await pool.query('insert into rooms(name, token) values($1, $2)', [name, crypto.randomBytes(16).toString('hex')]); }
  catch (e) { return res.status(409).json({ error: 'already exists' }); }
  pushRooms(); res.json({ ok: true });
}));
app.delete('/api/rooms/:id', ownerOnly, wrap(async (req, res) => { await pool.query('delete from rooms where id=$1', [req.params.id]); pushRooms(); res.json({ ok: true }); }));

// sounds
app.get('/api/sounds', anyAdmin, (req, res) => res.json(soundMap));
app.put('/api/sounds', ownerOnly, wrap(async (req, res) => {
  const { type, sound } = req.body || {};
  if (!ALERTS[type] || !/^[\w .-]{1,40}$/.test(String(sound || ''))) return res.status(400).json({ error: 'invalid' });
  await pool.query("insert into settings(key, value) values($1,$2) on conflict (key) do update set value=excluded.value", ['sound:' + type, sound]);
  soundMap[type] = sound; res.json(soundMap);
}));

// admins (owner only)
app.get('/api/admins', ownerOnly, wrap(async (req, res) => res.json((await pool.query('select id, name, username, created_at from admins order by name')).rows)));
app.post('/api/admins', ownerOnly, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60), un = String(req.body.username || '').trim().toLowerCase(), pw = String(req.body.password || '');
  if (!name || !/^[a-z0-9._-]{3,30}$/.test(un) || un === 'owner' || pw.length < 8) return res.status(400).json({ error: 'Name, username (3-30 letters/numbers) and a password of 8+ characters are required' });
  try { await pool.query('insert into admins(name, username, pass_hash) values($1,$2,$3)', [name, un, hashPw(pw)]); }
  catch (e) { return res.status(409).json({ error: 'username already exists' }); }
  await loadAdmins(); res.json({ ok: true });
}));
app.put('/api/admins/:id/password', ownerOnly, wrap(async (req, res) => {
  const pw = String(req.body.password || ''); if (pw.length < 8) return res.status(400).json({ error: 'Password must be 8+ characters' });
  await pool.query('update admins set pass_hash=$1 where id=$2', [hashPw(pw), req.params.id]); await loadAdmins(); res.json({ ok: true });
}));
app.delete('/api/admins/:id', ownerOnly, wrap(async (req, res) => { await pool.query('delete from admins where id=$1', [req.params.id]); await loadAdmins(); res.json({ ok: true }); }));

// history & reports (any admin)
app.get('/api/alerts', anyAdmin, wrap(async (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 50);
  const { rows } = await pool.query(`
    select a.id, a.type, a.created_at, a.cleared_at, a.sent_by, a.cleared_by, a.rooms_total, a.rooms_online,
      (select count(*)::int from acks k where k.alert_id = a.id) as acked,
      (select round(avg(extract(epoch from (k.at - a.created_at)))::numeric, 1)::float from acks k where k.alert_id = a.id) as avg_secs,
      (select round(max(extract(epoch from (k.at - a.created_at)))::numeric, 1)::float from acks k where k.alert_id = a.id) as max_secs
    from alerts a order by a.id desc limit $1`, [limit]);
  res.json(rows);
}));
async function alertDetail(id) {
  const a = (await pool.query('select id, type, created_at, cleared_at, sent_by, cleared_by, rooms_total, rooms_online from alerts where id=$1', [id])).rows[0];
  if (!a) return null;
  a.rooms = (await pool.query(`
    select r.room_name, r.was_online, k.at as acked_at,
      round(extract(epoch from (k.at - a.created_at))::numeric, 1)::float as secs
    from alert_rooms r join alerts a on a.id = r.alert_id
    left join acks k on k.alert_id = r.alert_id and k.room_id = r.room_id
    where r.alert_id = $1 order by (k.at is null), k.at, r.room_name`, [id])).rows;
  return a;
}
app.get('/api/alerts/:id', anyAdmin, wrap(async (req, res) => { const a = await alertDetail(Number(req.params.id)); a ? res.json(a) : res.status(404).json({ error: 'not found' }); }));
app.get('/api/alerts/:id/csv', anyAdmin, wrap(async (req, res) => {
  const a = await alertDetail(Number(req.params.id)); if (!a) return res.status(404).end();
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const lines = [['Alert', a.type], ['Sent by', a.sent_by], ['Sent at', a.created_at && a.created_at.toISOString()], ['Cleared by', a.cleared_by], ['Cleared at', a.cleared_at && a.cleared_at.toISOString()], [], ['Room', 'Was online', 'Responded', 'Seconds to respond']]
    .map(r => r.map(q).join(','));
  a.rooms.forEach(r => lines.push([r.room_name, r.was_online ? 'yes' : 'no', r.acked_at ? 'yes' : 'no', r.secs].map(q).join(',')));
  res.set('Content-Type', 'text/csv; charset=utf-8').send('\ufeff' + lines.join('\r\n'));
}));

// teacher phones: push
app.get('/api/push/key', (req, res) => res.json({ key: vapid.publicKey }));
app.post('/api/push/subscribe', wrap(async (req, res) => {
  const ip = 'push:' + ipOf(req.headers, req.ip);
  if (blocked(ip)) return res.status(429).json({ error: 'too many attempts, try later' });
  const { code, name, subscription: s } = req.body || {};
  if (!eq(String(code || '').trim().toUpperCase(), await getCode())) { failed(ip); return res.status(401).json({ error: 'Wrong teacher code' }); }
  if (!s || !s.endpoint || !s.keys || !s.keys.p256dh || !s.keys.auth) return res.status(400).json({ error: 'bad subscription' });
  await pool.query(`insert into push_subs(endpoint, p256dh, auth, name) values($1,$2,$3,$4)
    on conflict (endpoint) do update set name=excluded.name, p256dh=excluded.p256dh, auth=excluded.auth`, [s.endpoint, s.keys.p256dh, s.keys.auth, String(name || '').trim().slice(0, 60)]);
  res.json({ ok: true });
}));
app.post('/api/push/unsubscribe', wrap(async (req, res) => { await pool.query('delete from push_subs where endpoint=$1', [String((req.body || {}).endpoint || '')]); res.json({ ok: true }); }));
app.get('/api/push/code', ownerOnly, wrap(async (req, res) => res.json({ code: await getCode() })));
app.post('/api/push/code', ownerOnly, wrap(async (req, res) => res.json({ code: await newCode() })));
app.get('/api/push/subs', ownerOnly, wrap(async (req, res) => res.json((await pool.query('select id, name, created_at from push_subs order by created_at desc')).rows)));
app.delete('/api/push/subs/:id', ownerOnly, wrap(async (req, res) => { await pool.query('delete from push_subs where id=$1', [req.params.id]); res.json({ ok: true }); }));
app.post('/api/push/test', ownerOnly, wrap(async (req, res) => { await pushAll({ title: 'School Alert test', body: 'This is only a test notification.', tag: 'test' }); res.json({ ok: true }); }));

// ---------- Realtime ----------
io.on('connection', (socket) => {
  const auth_ = socket.handshake.auth || {};

  if (auth_.role === 'admin') {
    const user = userFromToken(auth_.token);
    if (!user) { socket.emit('denied'); return socket.disconnect(true); }
    socket.join('admins');
    socket.emit('state', { active: publicActive() });

    socket.on('trigger', async ({ type } = {}) => {
      const def = ALERTS[type];
      if (!def) return;
      if (Date.now() - lastTrigger < 3000) return socket.emit('notice', { msg: 'Please wait a few seconds before sending again.' });
      lastTrigger = Date.now();
      const rl = await roomList(false);
      const { rows } = await pool.query('insert into alerts(type, sent_by, rooms_total, rooms_online) values($1,$2,$3,$4) returning id, created_at',
        [type, user.name, rl.length, rl.filter(r => r.online).length]);
      active = { id: rows[0].id, type, sound: soundMap[type], ...def, at: rows[0].created_at, sentBy: user.name, acks: new Set() };
      io.to('rooms').emit('alert', publicActive());                       // classrooms first
      io.to('admins').emit('state', { active: publicActive() });
      pushRooms();
      pool.query('insert into alert_rooms(alert_id, room_id, room_name, was_online) select $1, * from unnest($2::int[], $3::text[], $4::bool[])',
        [active.id, rl.map(r => r.id), rl.map(r => r.name), rl.map(r => r.online)]).catch(e => console.error(e));
      pushAll({ title: def.title + (type === 'test' ? '' : ' ALERT'), body: def.message, tag: type }).catch(() => {});   // then teachers' phones
    });

    socket.on('clear', async () => {
      if (!active) return;
      await pool.query('update alerts set cleared_at=now(), cleared_by=$2 where id=$1', [active.id, user.name]);
      active = null;
      io.to('rooms').emit('clear');
      io.to('admins').emit('state', { active: null });
      pushRooms();
      pushAll({ title: 'ALL CLEAR', body: 'The alert has been cleared.', tag: 'clear' }).catch(() => {});
    });
    return;
  }

  // classroom receiver
  socket.on('disconnect', async () => {
    if (!socket.roomId) return;
    online.set(socket.roomId, Math.max(0, (online.get(socket.roomId) || 1) - 1));
    await pool.query('update rooms set last_seen=now() where id=$1', [socket.roomId]).catch(() => {});
    pushRooms();
  });

  (async () => {
    const { rows } = await pool.query('select id, name from rooms where token=$1', [String(auth_.token || '')]);
    if (!rows.length) { socket.emit('denied'); return socket.disconnect(true); }
    if (socket.disconnected) return;
    const room = rows[0];
    socket.roomId = room.id;
    socket.join('rooms');
    online.set(room.id, (online.get(room.id) || 0) + 1);
    await pool.query('update rooms set last_seen=now(), app_version=$2 where id=$1', [room.id, String(auth_.version || '').slice(0, 20) || null]);
    socket.emit('hello', { name: room.name });
    if (active) socket.emit('alert', publicActive());
    pushRooms();

    socket.on('ack', async ({ alertId } = {}) => {
      if (!active || alertId !== active.id || active.acks.has(room.id)) return;
      active.acks.add(room.id);
      await pool.query('insert into acks(alert_id, room_id) values($1,$2) on conflict do nothing', [active.id, room.id]);
      pushRooms();
    });
  })().catch(e => console.error(e));
});

// ---------- Boot ----------
(async () => {
  await pool.query(`
    create table if not exists rooms(id serial primary key, name text unique not null, token text unique not null, last_seen timestamptz);
    create table if not exists alerts(id serial primary key, type text not null, created_at timestamptz default now(), cleared_at timestamptz);
    create table if not exists acks(alert_id int references alerts(id) on delete cascade, room_id int references rooms(id) on delete cascade, at timestamptz default now(), primary key(alert_id, room_id));
    create table if not exists settings(key text primary key, value text);
    create table if not exists admins(id serial primary key, name text not null, username text unique not null, pass_hash text not null, created_at timestamptz default now());
    create table if not exists alert_rooms(alert_id int references alerts(id) on delete cascade, room_id int, room_name text, was_online boolean, primary key(alert_id, room_id));
    create table if not exists push_subs(id serial primary key, endpoint text unique not null, p256dh text not null, auth text not null, name text, created_at timestamptz default now());
    alter table alerts add column if not exists sent_by text;
    alter table alerts add column if not exists cleared_by text;
    alter table alerts add column if not exists rooms_total int;
    alter table alerts add column if not exists rooms_online int;
    alter table rooms add column if not exists app_version text;
  `);
  await loadAdmins();
  await initPush();
  const st = await pool.query("select key, value from settings where key like 'sound:%'");
  for (const r of st.rows) { const t = r.key.slice(6); if (ALERTS[t]) soundMap[t] = r.value; }
  const a = await pool.query('select id, type, created_at, sent_by from alerts where cleared_at is null order by id desc limit 1');   // restore an unfinished alert
  if (a.rows[0] && ALERTS[a.rows[0].type]) {
    const r = a.rows[0];
    const ak = await pool.query('select room_id from acks where alert_id=$1', [r.id]);
    active = { id: r.id, type: r.type, sound: soundMap[r.type], ...ALERTS[r.type], at: r.created_at, sentBy: r.sent_by, acks: new Set(ak.rows.map(x => x.room_id)) };
  }
  server.listen(PORT, () => console.log('Alert server running on port ' + PORT));
})().catch(e => { console.error(e); process.exit(1); });

process.on('unhandledRejection', e => console.error('unhandled', e));
