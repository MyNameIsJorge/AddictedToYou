const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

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

test('acceso, registros, foto, recompensa, exportación y borrado', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (url, options = {}) => fetch(base + url, { ...options, headers: { Origin: base, ...options.headers } });
  try {
    const home = await request('/');
    const html = await home.text();
    assert.match(home.headers.get('cache-control'), /no-store/);
    assert.match(html, /styles\.css\?v=20261211-2/);
    assert.match(html, /app\.js\?v=20261211-2/);
    for (const asset of ['/styles.css?v=20261211-2', '/facts.js?v=20261211-2', '/app.js?v=20261211-2']) {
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
      if (i === 0) form.set('photo', new Blob([png], { type: 'image/png' }), 'selfie.png');
      const response = await auth(`/api/entries/${day}`, { method: 'PUT', body: form });
      assert.equal(response.status, 200);
    }
    const state = await (await auth('/api/state')).json();
    assert.equal(state.stats.currentStreak, 7);
    assert.equal(state.stats.resistedTotal, 28);
    assert.equal(state.plan.dayNumber, 7);
    assert.equal(state.rewards[0].unlocked, true);
    assert.equal((await auth(`/api/photos/${today}`)).headers.get('content-type'), 'image/png');
    assert.equal((await request(`/api/photos/${today}`)).status, 401);
    const claim = await auth('/api/rewards/1/claim', { method: 'POST' });
    assert.equal((await claim.json()).rewards[0].claimedAt !== null, true);
    const exported = await (await auth('/api/export')).json();
    assert.equal(exported.entries.length, 7);
    assert.ok(exported.entries.find(entry => entry.day === today).photoBase64);
    const edit = new FormData();
    edit.set('chocolate', '1'); edit.set('resisted', '0'); edit.set('mood', '2'); edit.set('note', 'Día difícil');
    const edited = await auth(`/api/entries/${today}`, { method: 'PUT', body: edit });
    assert.equal((await edited.json()).stats.currentStreak, 0);
    assert.equal((await auth(`/api/entries/${today}`, { method: 'DELETE' })).status, 200);
    assert.equal((await auth(`/api/photos/${today}`)).status, 404);
    assert.equal((await (await auth('/api/state')).json()).plan.startDay, (() => { let day = today; for (let i = 0; i < 6; i++) day = previousDay(day); return day; })());
    assert.equal((await auth('/api/logout', { method: 'POST' })).status, 200);
    assert.equal((await auth('/api/state')).status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
