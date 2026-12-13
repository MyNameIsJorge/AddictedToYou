const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aty-test-'));
process.env.DATA_DIR = tempDir;
process.env.APP_PASSWORD = 'una-clave-de-prueba';
process.env.SESSION_SECRET = 'test-secret-with-more-than-thirty-two-characters';
const { app, db, getStats, getPlan, previousDay } = require('../server');

test('racha: cuenta días consecutivos y respeta los días sin registro', () => {
  const entries = [
    { day: '2026-12-10', chocolate: 0, resisted: 2 },
    { day: '2026-12-09', chocolate: 0, resisted: 1 },
    { day: '2026-12-07', chocolate: 0, resisted: 3 }
  ];
  assert.deepEqual(getStats(entries, '2026-12-11'), {
    currentStreak: 2, bestStreak: 2, resistedTotal: 6, chocolateFreeDays: 3, loggedDays: 3
  });
  entries.unshift({ day: '2026-12-11', chocolate: 1, resisted: 0 });
  assert.equal(getStats(entries, '2026-12-11').currentStreak, 0);
  assert.deepEqual(getPlan('2026-12-07', '2026-12-11'), {
    startDay: '2026-12-07', endDay: '2027-03-06', dayNumber: 5, remainingDays: 85, completed: false
  });
});

test('la migración conserva registros antiguos sin atribuirles deporte', () => {
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aty-legacy-'));
  try {
    const legacy = new Database(path.join(legacyDir, 'addicted-to-you.db'));
    legacy.exec("CREATE TABLE entries (day TEXT PRIMARY KEY, chocolate INTEGER NOT NULL, resisted INTEGER NOT NULL, mood INTEGER NOT NULL, weight REAL, note TEXT NOT NULL DEFAULT '', photo BLOB, photo_type TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP); INSERT INTO entries (day, chocolate, resisted, mood) VALUES ('2026-12-01', 0, 1, 3)");
    legacy.close();
    const result = spawnSync(process.execPath, ['-e', "const {db}=require('./server'); const row=db.prepare('SELECT exercise_minutes FROM entries WHERE day=?').get('2026-12-01'); if (!row || row.exercise_minutes !== null) process.exitCode=1; db.close();"], {
      cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: legacyDir }, encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);
  } finally { fs.rmSync(legacyDir, { recursive: true, force: true }); }
});

test('acceso, registros, foto, recompensa, exportación y borrado', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (url, options = {}) => fetch(base + url, { ...options, headers: { Origin: base, ...options.headers } });
  try {
    const home = await request('/');
    const html = await home.text();
    assert.match(home.headers.get('cache-control'), /no-store/);
    assert.match(html, /styles\.css\?v=20261213-1/);
    assert.match(html, /app\.js\?v=20261213-1/);
    for (const asset of ['/styles.css?v=20261213-1', '/facts.js?v=20261211-2', '/app.js?v=20261213-1']) {
      assert.match((await request(asset)).headers.get('cache-control'), /no-store/);
    }
    assert.equal((await request('/api/state')).status, 401);
    assert.equal((await request('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'no' }) })).status, 401);
    const login = await request('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const auth = (url, options = {}) => request(url, { ...options, headers: { Cookie: cookie, ...options.headers } });
    const initial = await (await auth('/api/state')).json();
    const today = initial.today;
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000b49444154789c636000020000050001a5f645400000000049454e44ae426082', 'hex');
    for (let i = 6; i >= 0; i--) {
      let day = today;
      for (let j = 0; j < i; j++) day = previousDay(day);
      const form = new FormData();
      form.set('chocolate', '0'); form.set('resisted', String(i + 1)); form.set('mood', '4'); form.set('note', 'Hoy me cuidé');
      form.set('exercise', i % 2 ? '0' : '1');
      if (i % 2 === 0) form.set('exerciseMinutes', String(20 + i));
      if (i === 0) {
        form.set('photo', new Blob([png], { type: 'image/png' }), 'selfie.png');
        form.append('foodPhotos', new Blob([png], { type: 'image/png' }), 'desayuno.png');
        form.append('foodPhotos', new Blob([png], { type: 'image/png' }), 'comida.png');
      }
      const response = await auth(`/api/entries/${day}`, { method: 'PUT', body: form });
      assert.equal(response.status, 200);
    }
    const state = await (await auth('/api/state')).json();
    assert.equal(state.stats.currentStreak, 7);
    assert.equal(state.stats.resistedTotal, 28);
    assert.equal(state.plan.dayNumber, 7);
    assert.equal(state.rewards[0].unlocked, true);
    assert.equal(state.entries[0].exerciseMinutes, 20);
    assert.equal(state.entries[1].exerciseMinutes, 0);
    assert.equal(state.entries[0].foodPhotos.length, 2);
    const [foodId, otherFoodId] = state.entries[0].foodPhotos;
    assert.equal((await auth(`/api/photos/${today}`)).headers.get('content-type'), 'image/png');
    assert.equal((await request(`/api/photos/${today}`)).status, 401);
    assert.equal((await auth(`/api/food-photos/${foodId}`)).headers.get('content-type'), 'image/png');
    assert.equal((await request(`/api/food-photos/${foodId}`)).status, 401);
    const tooMany = new FormData();
    tooMany.set('chocolate', '0'); tooMany.set('resisted', '0'); tooMany.set('mood', '3'); tooMany.set('exercise', '0');
    for (let i = 0; i < 5; i++) tooMany.append('foodPhotos', new Blob([png], { type: 'image/png' }), `comida-${i}.png`);
    assert.equal((await auth(`/api/entries/${today}`, { method: 'PUT', body: tooMany })).status, 400);
    assert.equal((await (await auth('/api/state')).json()).entries[0].foodPhotos.length, 2);
    const claim = await auth('/api/rewards/1/claim', { method: 'POST' });
    assert.equal((await claim.json()).rewards[0].claimedAt !== null, true);
    const exported = await (await auth('/api/export')).json();
    assert.equal(exported.entries.length, 7);
    assert.ok(exported.entries.find(entry => entry.day === today).photoBase64);
    assert.equal(exported.entries.find(entry => entry.day === today).foodPhotos.length, 2);
    assert.equal(exported.entries.find(entry => entry.day === today).exercise_minutes, 20);
    const edit = new FormData();
    edit.set('chocolate', '1'); edit.set('resisted', '0'); edit.set('mood', '2'); edit.set('note', 'Día difícil'); edit.set('exercise', '0');
    edit.set('removeFoodPhotos', String(foodId));
    const edited = await auth(`/api/entries/${today}`, { method: 'PUT', body: edit });
    const editedState = await edited.json();
    assert.equal(editedState.stats.currentStreak, 0);
    assert.deepEqual(editedState.entries[0].foodPhotos, [otherFoodId]);
    assert.equal(editedState.entries[0].exerciseMinutes, 0);
    assert.equal((await auth(`/api/food-photos/${foodId}`)).status, 404);
    assert.equal((await auth(`/api/food-photos/${otherFoodId}`)).status, 200);
    const invalid = new FormData();
    invalid.set('chocolate', '0'); invalid.set('resisted', '0'); invalid.set('mood', '3'); invalid.set('exercise', '1'); invalid.set('exerciseMinutes', '0');
    assert.equal((await auth(`/api/entries/${today}`, { method: 'PUT', body: invalid })).status, 400);
    assert.equal((await auth(`/api/entries/${today}`, { method: 'DELETE' })).status, 200);
    assert.equal((await auth(`/api/photos/${today}`)).status, 404);
    assert.equal((await auth(`/api/food-photos/${otherFoodId}`)).status, 404);
    assert.equal((await (await auth('/api/state')).json()).plan.startDay, (() => { let day = today; for (let i = 0; i < 6; i++) day = previousDay(day); return day; })());
    assert.equal((await auth('/api/logout', { method: 'POST' })).status, 200);
    assert.equal((await auth('/api/state')).status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
