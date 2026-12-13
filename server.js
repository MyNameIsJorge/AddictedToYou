const express = require('express');
const Database = require('better-sqlite3');
const multer = require('multer');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const app = express();
const port = Number(process.env.PORT || 3000);
const password = process.env.APP_PASSWORD;
const secret = process.env.SESSION_SECRET;
if (!password || !secret || secret.length < 32) {
  console.error('Configura APP_PASSWORD y SESSION_SECRET (32 caracteres como mínimo).');
  process.exit(1);
}

const dataDir = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, 'addicted-to-you.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS entries (
    day TEXT PRIMARY KEY,
    chocolate INTEGER NOT NULL CHECK (chocolate IN (0, 1)),
    resisted INTEGER NOT NULL CHECK (resisted BETWEEN 0 AND 99),
    mood INTEGER NOT NULL CHECK (mood BETWEEN 1 AND 5),
    weight REAL CHECK (weight BETWEEN 20 AND 500),
    note TEXT NOT NULL DEFAULT '',
    photo BLOB,
    photo_type TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS food_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    day TEXT NOT NULL REFERENCES entries(day) ON DELETE CASCADE,
    photo BLOB NOT NULL,
    photo_type TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS rewards (
    id INTEGER PRIMARY KEY,
    claimed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  INSERT OR IGNORE INTO settings (key, value)
    SELECT 'plan_start', day FROM entries ORDER BY day ASC LIMIT 1;
`);
if (!db.prepare('PRAGMA table_info(entries)').all().some(column => column.name === 'exercise_minutes')) {
  db.exec('ALTER TABLE entries ADD COLUMN exercise_minutes INTEGER CHECK (exercise_minutes BETWEEN 0 AND 1440)');
}

const rewards = [
  { id: 1, days: 7, icon: '🧖', title: 'Masaje de pies', detail: 'Un rato tranquilo para desconectar, solo para ti.' },
  { id: 5, days: 20, icon: '🎬', title: 'Noche de cine en casa', detail: 'Tú eliges la peli y preparamos un plan acogedor.' },
  { id: 6, days: 33, icon: '🧺', title: 'Pícnic juntos', detail: 'Una tarde fuera para celebrar el camino recorrido.' },
  { id: 2, days: 46, icon: '🍽️', title: 'Cena especial', detail: 'Una cena juntos donde tú elijas.' },
  { id: 7, days: 59, icon: '🕯️', title: 'Spa casero', detail: 'Música, calma y una noche dedicada a ti.' },
  { id: 4, days: 72, icon: '✨', title: 'Plan sorpresa', detail: 'Una experiencia sencilla pensada para celebrarte.' },
  { id: 3, days: 84, icon: '👗', title: 'Un vestido nuevo', detail: 'Elegimos uno que te haga ilusión.' }
];

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    'Cache-Control': 'no-store'
  });
  next();
});
app.use(express.json({ limit: '20kb' }));

function todayMadrid() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function isoDate(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}
function previousDay(day) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
function getStats(entries, today = todayMadrid()) {
  const byDay = new Map(entries.map(entry => [entry.day, entry]));
  let current = 0;
  let cursor = byDay.has(today) ? today : previousDay(today);
  while (byDay.get(cursor)?.chocolate === 0) {
    current += 1;
    cursor = previousDay(cursor);
  }
  let best = 0;
  let run = 0;
  let lastDay = null;
  for (const entry of [...entries].reverse()) {
    if (entry.chocolate === 0) {
      run = lastDay === previousDay(entry.day) ? run + 1 : 1;
      best = Math.max(best, run);
    } else {
      run = 0;
    }
    lastDay = entry.day;
  }
  return {
    currentStreak: current,
    bestStreak: best,
    resistedTotal: entries.reduce((sum, entry) => sum + entry.resisted, 0),
    chocolateFreeDays: entries.filter(entry => entry.chocolate === 0).length,
    loggedDays: entries.length
  };
}
function getPlan(startDay, today = todayMadrid()) {
  if (!startDay) return { startDay: null, endDay: null, dayNumber: 0, remainingDays: 90, completed: false };
  const start = new Date(`${startDay}T12:00:00Z`);
  const current = new Date(`${today}T12:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 89);
  const elapsed = Math.max(1, Math.floor((current - start) / 86_400_000) + 1);
  return { startDay, endDay: end.toISOString().slice(0, 10), dayNumber: Math.min(90, elapsed), remainingDays: Math.max(0, 90 - elapsed), completed: elapsed >= 90 };
}

function hashToken(value) { return crypto.createHmac('sha256', secret).update(value).digest('hex'); }
function isAuthenticated(req) {
  const cookie = (req.headers.cookie || '').split('; ').find(part => part.startsWith('aty_session='));
  if (!cookie) return false;
  const token = cookie.slice('aty_session='.length);
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  return Boolean(db.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?').get(hashToken(token), Date.now()));
}
function requireAuth(req, res, next) {
  if (!isAuthenticated(req)) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
  next();
}
function requireSameOrigin(req, res, next) {
  const origin = req.headers.origin;
  const host = req.get('host');
  let valid = false;
  try { valid = Boolean(origin && host && new URL(origin).host === host); } catch { /* Invalid origin. */ }
  if (!valid) return res.status(403).json({ error: 'Solicitud no permitida.' });
  next();
}
const failedLogins = new Map();
app.post('/api/login', requireSameOrigin, (req, res) => {
  const ip = req.ip;
  const attempt = failedLogins.get(ip) || { count: 0, until: 0 };
  if (attempt.until > Date.now()) return res.status(429).json({ error: 'Espera unos minutos antes de volver a intentarlo.' });
  const supplied = typeof req.body.password === 'string' ? req.body.password : '';
  const a = crypto.createHash('sha256').update(supplied).digest();
  const b = crypto.createHash('sha256').update(password).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    attempt.count += 1;
    if (attempt.count >= 5) { attempt.until = Date.now() + 15 * 60_000; attempt.count = 0; }
    failedLogins.set(ip, attempt);
    return res.status(401).json({ error: 'Esa contraseña no es correcta.' });
  }
  failedLogins.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
  db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)').run(hashToken(token), Date.now() + 30 * 24 * 60 * 60_000);
  res.cookie('aty_session', token, {
    httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production',
    path: '/', maxAge: 30 * 24 * 60 * 60_000
  });
  res.json({ ok: true });
});
app.post('/api/logout', requireSameOrigin, (req, res) => {
  const cookie = (req.headers.cookie || '').split('; ').find(part => part.startsWith('aty_session='));
  const token = cookie?.slice('aty_session='.length);
  if (token && /^[a-f0-9]{64}$/.test(token)) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  res.clearCookie('aty_session', { path: '/' });
  res.json({ ok: true });
});

const entryColumns = 'day, chocolate, resisted, mood, weight, note, exercise_minutes AS exerciseMinutes, updated_at, photo IS NOT NULL AS hasPhoto';
function state() {
  const entries = db.prepare(`SELECT ${entryColumns} FROM entries ORDER BY day DESC`).all();
  const foodPhotos = db.prepare('SELECT id, day FROM food_photos ORDER BY id').all();
  for (const entry of entries) entry.foodPhotos = foodPhotos.filter(photo => photo.day === entry.day).map(photo => photo.id);
  const stats = getStats(entries);
  const claimed = new Map(db.prepare('SELECT id, claimed_at FROM rewards').all().map(row => [row.id, row.claimed_at]));
  const planStart = db.prepare("SELECT value FROM settings WHERE key = 'plan_start'").get()?.value || null;
  return { today: todayMadrid(), entries, stats, plan: getPlan(planStart), rewards: rewards.map(reward => ({ ...reward, unlocked: stats.chocolateFreeDays >= reward.days || Boolean(claimed.get(reward.id)), claimedAt: claimed.get(reward.id) || null })) };
}
app.get('/api/state', requireAuth, (req, res) => res.json(state()));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024, files: 7 } });
function imageType(bytes) {
  const jpg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const webp = bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  return jpg ? 'image/jpeg' : png ? 'image/png' : webp ? 'image/webp' : null;
}
app.put('/api/entries/:day', requireAuth, requireSameOrigin, upload.fields([{ name: 'photo', maxCount: 1 }, { name: 'foodPhotos', maxCount: 6 }]), (req, res) => {
  const day = req.params.day;
  if (!isoDate(day) || day > todayMadrid()) return res.status(400).json({ error: 'Elige una fecha válida que no sea futura.' });
  const chocolate = req.body.chocolate;
  const resisted = Number(req.body.resisted);
  const mood = Number(req.body.mood);
  const weight = req.body.weight === '' || req.body.weight == null ? null : Number(req.body.weight);
  const exercise = req.body.exercise;
  const exerciseMinutes = exercise === '0' ? 0 : Number(req.body.exerciseMinutes);
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  if (!['0', '1'].includes(chocolate) || !Number.isInteger(resisted) || resisted < 0 || resisted > 99 || !Number.isInteger(mood) || mood < 1 || mood > 5 || !['0', '1'].includes(exercise) || (exercise === '1' && (!Number.isInteger(exerciseMinutes) || exerciseMinutes < 1 || exerciseMinutes > 1440)) || (weight !== null && (!Number.isFinite(weight) || weight < 20 || weight > 500)) || note.length > 1000) {
    return res.status(400).json({ error: 'Revisa los datos del registro.' });
  }
  const selfieFile = req.files?.photo?.[0];
  const newFoodPhotos = req.files?.foodPhotos || [];
  const removeFoodPhotos = req.body.removeFoodPhotos ? String(req.body.removeFoodPhotos).split(',').map(Number) : [];
  const existingFoodPhotos = db.prepare('SELECT id FROM food_photos WHERE day = ?').all(day).map(row => row.id);
  if (removeFoodPhotos.some(id => !Number.isSafeInteger(id) || !existingFoodPhotos.includes(id)) || existingFoodPhotos.length - new Set(removeFoodPhotos).size + newFoodPhotos.length > 6) {
    return res.status(400).json({ error: 'Puedes guardar hasta 6 fotos de comida por día.' });
  }
  if ([selfieFile, ...newFoodPhotos].filter(Boolean).some(file => !imageType(file.buffer))) {
    return res.status(400).json({ error: 'Las fotos deben ser JPG, PNG o WebP.' });
  }
  let photo = null;
  let photoType = null;
  if (selfieFile) {
    photo = selfieFile.buffer;
    photoType = imageType(photo);
  } else if (req.body.removePhoto !== 'true') {
    const existing = db.prepare('SELECT photo, photo_type FROM entries WHERE day = ?').get(day);
    photo = existing?.photo || null;
    photoType = existing?.photo_type || null;
  }
  db.transaction(() => {
    db.prepare(`INSERT INTO entries (day, chocolate, resisted, mood, weight, note, exercise_minutes, photo, photo_type)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET chocolate=excluded.chocolate, resisted=excluded.resisted,
    mood=excluded.mood, weight=excluded.weight, note=excluded.note, exercise_minutes=excluded.exercise_minutes,
    photo=excluded.photo, photo_type=excluded.photo_type, updated_at=CURRENT_TIMESTAMP`).run(day, Number(chocolate), resisted, mood, weight, note, exerciseMinutes, photo, photoType);
    const deletePhoto = db.prepare('DELETE FROM food_photos WHERE id = ? AND day = ?');
    for (const id of removeFoodPhotos) deletePhoto.run(id, day);
    const insertPhoto = db.prepare('INSERT INTO food_photos (day, photo, photo_type) VALUES (?, ?, ?)');
    for (const file of newFoodPhotos) insertPhoto.run(day, file.buffer, imageType(file.buffer));
    db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('plan_start', ?)").run(day);
  })();
  res.json(state());
});
app.delete('/api/entries/:day', requireAuth, requireSameOrigin, (req, res) => {
  if (!isoDate(req.params.day)) return res.status(400).json({ error: 'Fecha no válida.' });
  db.prepare('DELETE FROM entries WHERE day = ?').run(req.params.day);
  res.json(state());
});
app.get('/api/photos/:day', requireAuth, (req, res) => {
  if (!isoDate(req.params.day)) return res.sendStatus(404);
  const row = db.prepare('SELECT photo, photo_type FROM entries WHERE day = ?').get(req.params.day);
  if (!row?.photo) return res.sendStatus(404);
  res.set({ 'Content-Type': row.photo_type, 'Cache-Control': 'private, no-store' }).send(row.photo);
});
app.get('/api/food-photos/:id', requireAuth, (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.sendStatus(404);
  const row = db.prepare('SELECT photo, photo_type FROM food_photos WHERE id = ?').get(req.params.id);
  if (!row) return res.sendStatus(404);
  res.set({ 'Content-Type': row.photo_type, 'Cache-Control': 'private, no-store' }).send(row.photo);
});
app.post('/api/rewards/:id/claim', requireAuth, requireSameOrigin, (req, res) => {
  const reward = rewards.find(item => item.id === Number(req.params.id));
  if (!reward || getStats(db.prepare(`SELECT ${entryColumns} FROM entries ORDER BY day DESC`).all()).chocolateFreeDays < reward.days) {
    return res.status(400).json({ error: 'Esta recompensa todavía no está disponible.' });
  }
  db.prepare('INSERT INTO rewards (id, claimed_at) VALUES (?, CURRENT_TIMESTAMP) ON CONFLICT(id) DO NOTHING').run(reward.id);
  res.json(state());
});
app.get('/api/export', requireAuth, (req, res) => {
  const foodPhotos = db.prepare('SELECT id, day, photo, photo_type FROM food_photos ORDER BY id').all();
  const entries = db.prepare('SELECT * FROM entries ORDER BY day DESC').all().map(({ photo, photo_type, ...entry }) => ({
    ...entry, photoType: photo_type, photoBase64: photo ? photo.toString('base64') : null,
    foodPhotos: foodPhotos.filter(item => item.day === entry.day).map(item => ({ id: item.id, photoType: item.photo_type, photoBase64: item.photo.toString('base64') }))
  }));
  const exportData = { exportedAt: new Date().toISOString(), planStart: db.prepare("SELECT value FROM settings WHERE key = 'plan_start'").get()?.value || null, entries, rewards: db.prepare('SELECT id, claimed_at FROM rewards').all() };
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="mi-progreso.json"' }).send(JSON.stringify(exportData, null, 2));
});
app.get('/health', (req, res) => res.json({ ok: true }));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res) { res.setHeader('Cache-Control', 'no-store'); }
}));
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'La foto no puede superar 3 MB.' });
  if (error instanceof multer.MulterError) return res.status(400).json({ error: 'Revisa las fotos: puedes añadir hasta 6 de comida por día.' });
  console.error(error);
  res.status(500).json({ error: 'Ha ocurrido un error. Inténtalo de nuevo.' });
});

if (require.main === module) app.listen(port, '0.0.0.0', () => console.log(`AddictedToYou en http://localhost:${port}`));
module.exports = { app, db, getStats, getPlan, previousDay };
