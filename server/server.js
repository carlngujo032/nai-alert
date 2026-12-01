require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ORIGIN = process.env.WEB_ORIGIN || '*';
if (!ADMIN_PASSWORD || !process.env.DATABASE_URL) {
  console.error('Missing ADMIN_PASSWORD or DATABASE_URL');
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const app = express();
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

let active = null;          // current alert
let lastTrigger = 0;
const DEFAULT_SOUNDS = { general: 'siren', fire: 'beep', earthquake: 'wail', lockdown: 'triple', test: 'chime' };
const soundMap = { ...DEFAULT_SOUNDS };   // which sound each alert type plays (chosen on the admin page)
const online = new Map();   // roomId -> connection count
const fails = new Map();    // ip -> {n, until}

const safeEq = (a) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(ADMIN_PASSWORD);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
// Long-lived login token (90 days, signed with a key derived from ADMIN_PASSWORD).
// Changing ADMIN_PASSWORD on Render logs out every device.
const SESSION_KEY = crypto.createHash('sha256').update('alert-session:' + ADMIN_PASSWORD).digest();
const sign = exp => crypto.createHmac('sha256', SESSION_KEY).update(String(exp)).digest('hex');
const makeToken = () => { const exp = Date.now() + 90 * 24 * 3600 * 1000; return exp + '.' + sign(exp); };
function validToken(t) {
  const m = /^(\d+)\.([0-9a-f]{64})$/.exec(String(t || ''));
  if (!m || Number(m[1]) < Date.now()) return false;
  const a = Buffer.from(m[2], 'hex'), b = Buffer.from(sign(m[1]), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function checkPassword(pw, ip) {
  if (validToken(pw)) return true;
  const f = fails.get(ip) || { n: 0, until: 0 };
  if (f.until > Date.now()) return false;
  if (safeEq(pw)) { fails.delete(ip); return true; }
  f.n++; if (f.n >= 10) { f.until = Date.now() + 10 * 60 * 1000; f.n = 0; }
  fails.set(ip, f);
  return false;
}
const adminOnly = (req, res, next) =>
  checkPassword(req.get('x-admin-password'), req.ip) ? next() : res.status(401).json({ error: 'unauthorized' });

const publicActive = () => active && { id: active.id, type: active.type, sound: active.sound, title: active.title, message: active.message, at: active.at };

async function roomList() {
  const { rows } = await pool.query('select id, name, token, last_seen from rooms order by name');
  return rows.map(r => ({
    id: r.id, name: r.name, token: r.token, lastSeen: r.last_seen,
    online: (online.get(r.id) || 0) > 0,
    acked: !!(active && active.acks.has(r.id))
  }));
}
const pushRooms = () => io.to('admins').emit('rooms');

// ---------- REST (admin) ----------
app.get('/', (req, res) => res.send('ok'));
app.post('/api/login', adminOnly, (req, res) => res.json({ ok: true, token: makeToken() }));
app.get('/api/rooms', adminOnly, async (req, res) => res.json(await roomList()));
app.post('/api/rooms', adminOnly, async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'name required' });
  try {
    await pool.query('insert into rooms(name, token) values($1, $2)', [name, crypto.randomBytes(16).toString('hex')]);
  } catch (e) { return res.status(409).json({ error: 'already exists' }); }
  pushRooms(); res.json({ ok: true });
});
app.delete('/api/rooms/:id', adminOnly, async (req, res) => {
  await pool.query('delete from rooms where id=$1', [req.params.id]);
  pushRooms(); res.json({ ok: true });
});

app.get('/api/sounds', adminOnly, (req, res) => res.json(soundMap));
app.put('/api/sounds', adminOnly, async (req, res) => {
  const { type, sound } = req.body || {};
  if (!ALERTS[type] || !/^[\w .-]{1,40}$/.test(String(sound || ''))) return res.status(400).json({ error: 'invalid' });
  await pool.query("insert into settings(key, value) values($1,$2) on conflict (key) do update set value=excluded.value", ['sound:' + type, sound]);
  soundMap[type] = sound;
  res.json(soundMap);
});

// ---------- Realtime ----------
io.on('connection', (socket) => {
  const auth = socket.handshake.auth || {};
  const ip = socket.handshake.address;

  if (auth.role === 'admin') {
    if (!checkPassword(auth.password, ip)) { socket.emit('denied'); return socket.disconnect(true); }
    socket.join('admins');
    socket.emit('state', { active: publicActive() });

    socket.on('trigger', async ({ type } = {}) => {
      const def = ALERTS[type];
      if (!def || Date.now() - lastTrigger < 3000) return;
      lastTrigger = Date.now();
      const { rows } = await pool.query('insert into alerts(type) values($1) returning id, created_at', [type]);
      active = { id: rows[0].id, type, sound: soundMap[type], ...def, at: rows[0].created_at, acks: new Set() };
      io.to('rooms').emit('alert', publicActive());
      io.to('admins').emit('state', { active: publicActive() });
      pushRooms();
    });

    socket.on('clear', async () => {
      if (!active) return;
      await pool.query('update alerts set cleared_at=now() where id=$1', [active.id]);
      active = null;
      io.to('rooms').emit('clear');
      io.to('admins').emit('state', { active: null });
      pushRooms();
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
    const { rows } = await pool.query('select id, name from rooms where token=$1', [String(auth.token || '')]);
    if (!rows.length) { socket.emit('denied'); return socket.disconnect(true); }
    if (socket.disconnected) return;
    const room = rows[0];
    socket.roomId = room.id;
    socket.join('rooms');
    online.set(room.id, (online.get(room.id) || 0) + 1);
    await pool.query('update rooms set last_seen=now() where id=$1', [room.id]);
    socket.emit('hello', { name: room.name });
    if (active) socket.emit('alert', publicActive());   // rooms that reconnect still get the alert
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
  `);
  const st = await pool.query("select key, value from settings where key like 'sound:%'");
  for (const r of st.rows) { const t = r.key.slice(6); if (ALERTS[t]) soundMap[t] = r.value; }
  // restore an unfinished alert after a server restart
  const a = await pool.query('select id, type, created_at from alerts where cleared_at is null order by id desc limit 1');
  if (a.rows[0] && ALERTS[a.rows[0].type]) {
    const r = a.rows[0];
    const ak = await pool.query('select room_id from acks where alert_id=$1', [r.id]);
    active = { id: r.id, type: r.type, sound: soundMap[r.type], ...ALERTS[r.type], at: r.created_at, acks: new Set(ak.rows.map(x => x.room_id)) };
  }
  server.listen(PORT, () => console.log('Alert server running on port ' + PORT));
})().catch(e => { console.error(e); process.exit(1); });

process.on('unhandledRejection', e => console.error('unhandled', e));
