const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
let state = null;
let activeTab = 'hoy';
let selectedDay = null;
let removePhoto = false;
let noticeTimer;
let factIndex = null;
let breathingInterval;
let breathingTimeout;
let previousFocus;

const moods = ['😔', '😕', '😌', '😊', '🥰'];
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const formatDate = day => new Date(`${day}T12:00:00`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = day => new Date(`${day}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
const previousDay = day => { const date = new Date(`${day}T12:00:00Z`); date.setUTCDate(date.getUTCDate() - 1); return date.toISOString().slice(0, 10); };

async function api(url, options = {}) {
  const response = await fetch(url, { credentials: 'same-origin', ...options });
  const type = response.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await response.json() : null;
  if (!response.ok) throw new Error(data?.error || 'No se ha podido completar la solicitud.');
  return data;
}
function showNotice(message) {
  const notice = $('#notice');
  notice.textContent = message;
  notice.classList.remove('hidden');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.add('hidden'), 4200);
}
function showLogin() { $('#loginScreen').classList.remove('hidden'); $('#appScreen').classList.add('hidden'); }
function showApp() { $('#loginScreen').classList.add('hidden'); $('#appScreen').classList.remove('hidden'); }
function setTab(tab) {
  activeTab = tab;
  $$('.tab').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
  $$('.section').forEach(section => section.classList.toggle('active', section.id === `section-${tab}`));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function renderFact() {
  const facts = window.ATY_FACTS || [];
  if (!facts.length) return;
  if (factIndex === null) factIndex = Number(state.today.replaceAll('-', '')) % facts.length;
  const fact = facts[factIndex];
  $('#factText').textContent = fact.text;
  $('#factSource').textContent = `${fact.source} ↗`;
  $('#factSource').href = fact.url;
}
function renderPlan() {
  const plan = state.plan;
  const title = !plan.startDay ? 'Tu plan de 90 días empieza hoy' : plan.completed ? '¡Has completado tus primeros 90 días!' : `Día ${plan.dayNumber} de tu plan`;
  const detail = !plan.startDay ? 'El primer registro marca el comienzo.' : plan.completed ? 'Tu camino puede seguir a tu ritmo.' : `Hasta el ${shortDate(plan.endDay)} · ${plan.remainingDays} días por delante`;
  $('#planProgress').innerHTML = `<div><strong>${title}</strong><small>${detail}</small></div><div class="plan-track" aria-label="${plan.dayNumber} de 90 días transcurridos"><i style="width:${plan.dayNumber / 90 * 100}%"></i></div><span class="plan-count">${plan.dayNumber} / 90</span>`;
}

function statCards() {
  const s = state.stats;
  return [
    ['✦', s.currentStreak, 'Días de racha actual'],
    ['♡', s.chocolateFreeDays, 'Días sin esos dulces'],
    ['✳', s.resistedTotal, 'Tentaciones superadas'],
    ['↗', s.bestStreak, 'Mejor racha']
  ].map(([icon, value, label]) => `<div class="stat-card"><span class="stat-icon">${icon}</span><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div>`).join('');
}
function renderHome() {
  selectedDay ||= state.today;
  $('#heroDate').textContent = formatDate(state.today);
  renderFact();
  renderPlan();
  $('#homeStats').innerHTML = statCards();
  const entry = state.entries.find(item => item.day === selectedDay);
  $('#entryEyebrow').textContent = selectedDay === state.today ? 'TU MOMENTO DE HOY' : 'EDITANDO UN REGISTRO';
  $('#entryHeading').textContent = selectedDay === state.today ? '¿Cómo te ha ido?' : formatDate(selectedDay);
  $('#backToToday').classList.toggle('hidden', selectedDay === state.today);
  const form = $('#entryForm');
  form.reset();
  form.elements.resisted.value = entry?.resisted ?? 0;
  form.elements.weight.value = entry?.weight ?? '';
  form.elements.note.value = entry?.note ?? '';
  if (entry) {
    form.querySelector(`[name="chocolate"][value="${entry.chocolate}"]`).checked = true;
    form.querySelector(`[name="mood"][value="${entry.mood}"]`).checked = true;
  }
  removePhoto = false;
  $('#photoLabel').textContent = entry?.hasPhoto ? 'Cambiar foto' : 'Añadir foto';
  $('#removePhoto').classList.toggle('hidden', !entry?.hasPhoto);
  $('#saveButton').innerHTML = entry ? 'Actualizar registro <span aria-hidden="true">→</span>' : 'Guardar mi día <span aria-hidden="true">→</span>';
  const upcoming = state.rewards.find(reward => !reward.unlocked);
  $('#nextReward').innerHTML = upcoming
    ? `<p class="eyebrow">PRÓXIMA RECOMPENSA</p><h3>${upcoming.icon} ${escapeHtml(upcoming.title)}</h3><p>${Math.max(0, upcoming.days - state.stats.chocolateFreeDays)} días sin esos dulces para llegar a ${upcoming.days} días acumulados.</p><div class="progress-track"><i style="width:${Math.min(100, state.stats.chocolateFreeDays / upcoming.days * 100)}%"></i></div>`
    : `<p class="eyebrow">MIRA TODO LO QUE HAS HECHO</p><h3>✨ Has desbloqueado todas las recompensas</h3><p>Sigue cuidándote a tu ritmo. Cada día sigue contando.</p>`;
}
function renderProgress() {
  $('#progressStats').innerHTML = statCards();
  const byDay = new Map(state.entries.map(entry => [entry.day, entry]));
  const days = [state.today];
  for (let i = 1; i < 14; i++) days.unshift(previousDay(days[0]));
  $('#dayChart').innerHTML = days.map(day => {
    const entry = byDay.get(day);
    const kind = !entry ? '' : entry.chocolate ? 'chocolate' : 'success';
    const title = `${shortDate(day)}: ${!entry ? 'sin registro' : entry.chocolate ? 'tomó dulces con chocolate' : 'sin esos dulces'}`;
    return `<div class="day-bar-wrap" title="${escapeHtml(title)}"><div class="day-bar ${kind}"></div><small>${new Date(`${day}T12:00:00`).getDate()}</small></div>`;
  }).join('');
  const recentMood = state.entries.slice(0, 10).reverse();
  $('#moodChart').innerHTML = recentMood.length
    ? recentMood.map(entry => `<div class="mood-bar-wrap" title="${escapeHtml(shortDate(entry.day))}: ${entry.mood}/5"><div class="mood-bar" style="height:${entry.mood * 17}%"></div><small>${new Date(`${entry.day}T12:00:00`).getDate()}</small></div>`).join('')
    : '<div class="chart-empty">Tus estados de ánimo aparecerán aquí.</div>';
  const weights = state.entries.filter(entry => entry.weight != null).slice(0, 10).reverse();
  if (weights.length < 2) $('#weightChart').innerHTML = '<div class="chart-empty">Registra tu peso en dos días si quieres ver una gráfica.</div>';
  else {
    const values = weights.map(entry => entry.weight);
    const min = Math.min(...values) - 1;
    const max = Math.max(...values) + 1;
    const points = values.map((value, i) => `${15 + i * 270 / (values.length - 1)},${110 - (value - min) / (max - min) * 90}`).join(' ');
    $('#weightChart').innerHTML = `<svg viewBox="0 0 300 145" role="img" aria-label="Evolución del peso: ${values.map(value => `${value} kg`).join(', ')}"><line x1="10" y1="112" x2="290" y2="112" stroke="#eae5e9"/><polyline points="${points}" fill="none" stroke="#a77ea2" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${points.split(' ').map(point => { const [x,y] = point.split(','); return `<circle cx="${x}" cy="${y}" r="4" fill="#8c6389"/>`; }).join('')}<text x="12" y="137" fill="#99919b" font-size="11">${escapeHtml(shortDate(weights[0].day))}</text><text x="230" y="137" fill="#99919b" font-size="11">${escapeHtml(shortDate(weights.at(-1).day))}</text></svg>`;
  }
  const photos = state.entries.filter(entry => entry.hasPhoto);
  $('#photoGallery').innerHTML = photos.length
    ? photos.map(entry => `<div class="photo-tile"><img src="/api/photos/${entry.day}" alt="Selfie del ${escapeHtml(shortDate(entry.day))}" loading="lazy"><span>${escapeHtml(shortDate(entry.day))}</span></div>`).join('')
    : '<div class="chart-empty">Las fotos que decidas añadir aparecerán aquí.</div>';
}
function renderRewards() {
  $('#rewardGrid').innerHTML = state.rewards.map(reward => `<article class="reward-card ${reward.unlocked ? 'unlocked' : ''}"><span class="reward-days">${reward.days} días acumulados</span><div class="reward-icon">${reward.icon}</div><h2>${escapeHtml(reward.title)}</h2><p>${escapeHtml(reward.detail)}</p>${reward.claimedAt ? '<span class="reward-status available">✓ Celebrada</span>' : reward.unlocked ? `<button class="button primary" type="button" data-claim="${reward.id}">Marcar como disfrutada</button>` : '<span class="reward-status">♡ Por desbloquear</span>'}</article>`).join('');
}
function renderHistory() {
  $('#historyList').innerHTML = state.entries.length
    ? state.entries.map(entry => `<article class="history-item"><span class="history-symbol ${entry.chocolate ? 'chocolate' : ''}">${entry.chocolate ? '♡' : '✦'}</span><div class="history-main"><strong>${escapeHtml(formatDate(entry.day))}</strong><div class="history-meta">${entry.chocolate ? 'Tomé dulces con chocolate' : 'Sin esos dulces'} · ${entry.resisted} ${entry.resisted === 1 ? 'tentación superada' : 'tentaciones superadas'} · ${moods[entry.mood - 1]}${entry.weight == null ? '' : ` · ${entry.weight} kg`}${entry.hasPhoto ? ' · 📷' : ''}</div>${entry.note ? `<p>${escapeHtml(entry.note)}</p>` : ''}</div><div class="history-actions"><button type="button" data-edit="${entry.day}">Editar</button><button type="button" data-delete="${entry.day}">Eliminar</button></div></article>`).join('')
    : '<div class="empty-state">Aún no hay registros. Tu camino empieza con el primer día ♡</div>';
}
function render() { renderHome(); renderProgress(); renderRewards(); renderHistory(); }
function closeFeedback() {
  clearInterval(breathingInterval);
  clearTimeout(breathingTimeout);
  $('#feedbackOverlay').classList.add('hidden');
  $('#feedbackCard').classList.remove('breathing');
  $('#breathingPrompt').textContent = '';
  previousFocus?.focus();
}
function showFeedback(chocolate, mood, unlockedReward) {
  const success = chocolate === '0';
  const difficult = mood <= 2;
  const card = $('#feedbackCard');
  previousFocus = document.activeElement;
  card.classList.remove('joy', 'soft', 'comfort', 'breathing');
  card.classList.add(success ? difficult ? 'soft' : 'joy' : 'comfort');
  $('#feedbackSymbol').textContent = success ? difficult ? '♡' : '✦' : '♡';
  $('#feedbackTitle').textContent = success ? difficult ? 'Incluso hoy, diste un paso.' : mood === 5 ? '¡Qué bonito día, María!' : 'Un día más para celebrar.' : difficult ? 'Gracias por contarlo, María.' : 'Mañana es otra oportunidad.';
  const message = success ? difficult ? 'Aunque hoy haya sido difícil, has encontrado una forma de cuidarte. Puedes sentir ambas cosas a la vez.' : 'Hoy elegiste cuidarte. Guarda este pequeño triunfo contigo.' : 'Un día con esos dulces no borra el camino que llevas. Registrar lo que ocurrió también es una forma de cuidarte.';
  $('#feedbackMessage').textContent = message + (unlockedReward ? ` Además, has desbloqueado: ${unlockedReward.title}.` : '');
  $('#breathingButton').classList.toggle('hidden', !difficult && success);
  $('#breathingPrompt').textContent = '';
  const confetti = $('#feedbackConfetti');
  confetti.innerHTML = '';
  if (success && !difficult) {
    for (let i = 0; i < 24; i++) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.animationDelay = `${Math.random() * .65}s`;
      piece.style.background = ['#dcb6d3', '#e7d594', '#b6d2ad', '#bb9cba'][i % 4];
      confetti.append(piece);
    }
  }
  $('#feedbackOverlay').classList.remove('hidden');
  $('#feedbackContinue').focus();
}

$('#loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('#loginError').textContent = '';
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    await api('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('#password').value }) });
    state = await api('/api/state');
    $('#password').value = '';
    showApp(); render();
  } catch (error) { $('#loginError').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#logoutButton').addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); state = null; showLogin(); });
$$('.tab').forEach(tab => tab.addEventListener('click', () => setTab(tab.dataset.tab)));
$('#nextFact').addEventListener('click', () => { factIndex = (factIndex + 1) % window.ATY_FACTS.length; renderFact(); });
$('#closeFeedback').addEventListener('click', closeFeedback);
$('#feedbackContinue').addEventListener('click', closeFeedback);
$('#feedbackOverlay').addEventListener('click', event => { if (event.target.id === 'feedbackOverlay') closeFeedback(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#feedbackOverlay').classList.contains('hidden')) closeFeedback(); });
$('#breathingButton').addEventListener('click', () => {
  const card = $('#feedbackCard');
  card.classList.add('breathing');
  $('#breathingPrompt').textContent = 'Inspira despacio…';
  let step = 0;
  breathingInterval = setInterval(() => { step += 1; $('#breathingPrompt').textContent = step % 2 ? 'Suelta el aire…' : 'Inspira despacio…'; }, 4000);
  breathingTimeout = setTimeout(() => { clearInterval(breathingInterval); card.classList.remove('breathing'); $('#breathingPrompt').textContent = 'Ya está. Gracias por darte esta pausa ♡'; }, 20_000);
});
$('#minusResisted').addEventListener('click', () => { const input = $('#resisted'); input.value = Math.max(0, Number(input.value || 0) - 1); });
$('#plusResisted').addEventListener('click', () => { const input = $('#resisted'); input.value = Math.min(99, Number(input.value || 0) + 1); });
$('#photo').addEventListener('change', () => { const photo = $('#photo').files[0]; $('#photoLabel').textContent = photo ? photo.name : 'Añadir foto'; if (photo) { removePhoto = false; $('#removePhoto').classList.remove('hidden'); } });
$('#removePhoto').addEventListener('click', () => { $('#photo').value = ''; $('#photoLabel').textContent = 'Añadir foto'; removePhoto = true; $('#removePhoto').classList.add('hidden'); });
$('#backToToday').addEventListener('click', () => { selectedDay = state.today; renderHome(); });
$('#entryForm').addEventListener('submit', async event => {
  event.preventDefault();
  $('#entryError').textContent = '';
  const button = $('#saveButton');
  const form = new FormData(event.currentTarget);
  if (!form.has('chocolate') || !form.has('mood')) { $('#entryError').textContent = 'Elige una respuesta y tu estado de ánimo.'; return; }
  if (removePhoto) form.set('removePhoto', 'true');
  button.disabled = true;
  try {
    const oldUnlocks = new Set(state.rewards.filter(reward => reward.unlocked).map(reward => reward.id));
    const chocolate = form.get('chocolate');
    const mood = Number(form.get('mood'));
    state = await api(`/api/entries/${selectedDay}`, { method: 'PUT', body: form });
    const unlockedReward = state.rewards.find(reward => reward.unlocked && !oldUnlocks.has(reward.id));
    selectedDay = state.today;
    render();
    showFeedback(chocolate, mood, unlockedReward);
  } catch (error) { $('#entryError').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#rewardGrid').addEventListener('click', async event => {
  const button = event.target.closest('[data-claim]');
  if (!button) return;
  button.disabled = true;
  try { state = await api(`/api/rewards/${button.dataset.claim}/claim`, { method: 'POST' }); render(); showNotice('¡Qué bonito celebrar lo que has conseguido! ✨'); }
  catch (error) { showNotice(error.message); button.disabled = false; }
});
$('#historyList').addEventListener('click', async event => {
  const edit = event.target.closest('[data-edit]');
  const del = event.target.closest('[data-delete]');
  if (edit) { selectedDay = edit.dataset.edit; renderHome(); setTab('hoy'); return; }
  if (del) {
    if (!confirm(`¿Eliminar el registro del ${shortDate(del.dataset.delete)}? También se borrará su foto.`)) return;
    try { state = await api(`/api/entries/${del.dataset.delete}`, { method: 'DELETE' }); render(); showNotice('Registro eliminado.'); }
    catch (error) { showNotice(error.message); }
  }
});

api('/api/state').then(data => { state = data; showApp(); render(); }).catch(() => showLogin());
