// Shared by popup.js and background.js
const DTR = 'https://dtr.homes.ph';

const DEFAULT_SETTINGS = {
  daily: [
    { title: 'Poster for Makati', start: '09:00' },
    { title: 'Poster for Cebu', start: '09:00' },
    { title: 'Poster for IloIlo', start: '09:00' },
    { title: 'Poster for Main', start: '09:00' },
    { title: 'Facebook Posting', start: '09:00' },
    { title: 'Daily Quotes', start: '16:00' }
  ],
  autoAdd: true,        // add daily tasks automatically on weekdays
  autoAddAt: '08:00',
  autoDone: false,      // mark all of today's tasks Done automatically
  autoDoneAt: '17:30',
  days: [1, 2, 3, 4, 5] // Mon–Fri
};

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}
async function saveSettings(s) {
  await chrome.storage.local.set({ settings: s });
}
function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function nowHHMM() {
  return new Date().toTimeString().slice(0, 5);
}

// ---- The functions below are self-contained (they can also be injected into a DTR tab) ----

async function dtrReadTasks(base) {
  const r = await fetch(base + '/m/tasks', { credentials: 'include', cache: 'no-store' });
  if (new URL(r.url).pathname.includes('login')) return { error: 'Please log in to dtr.homes.ph first.', login: true };
  const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
  const todayShort = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const seen = new Map();
  for (const a of doc.querySelectorAll('a.task-row')) {
    const m = (a.getAttribute('href') || '').match(/\/m\/tasks\/(\d+)/);
    if (!m || seen.has(m[1])) continue;
    const b = a.querySelector('b');
    const spans = [...a.querySelectorAll('.task-meta > span')];
    const texts = spans.map(s => s.textContent.trim());
    const first = texts[0] || '';
    const done = b?.classList.contains('strike') || /^Done\b/.test(first);
    seen.set(m[1], {
      id: m[1],
      title: b?.textContent.trim() || '(untitled)',
      date: first,
      time: texts.find(t => /\d{1,2}:\d{2}/.test(t)) || '',
      status: done ? 'done' : texts.includes('In progress') ? 'in_progress' : 'todo',
      repeating: !!a.querySelector('[title="Repeating task"]'),
      today: first === 'Today' || first === 'Done ' + todayShort || first === todayShort,
      late: !done && !!spans[0]?.classList.contains('text-danger')
    });
  }
  const all = [...seen.values()];
  return {
    today: all.filter(t => t.today),
    overdue: all.filter(t => t.late && !t.today),
    titles: [...new Set(all.map(t => t.title))].slice(0, 60)
  };
}

async function dtrSetStatus(base, ids, status) {
  const parse = async url => new DOMParser().parseFromString(
    await (await fetch(url, { credentials: 'include', cache: 'no-store' })).text(), 'text/html');
  const tokenFrom = d => d.querySelector('form[action*="/status"] input[name=_token]')?.value
    || d.querySelector('input[name=_token]')?.value || d.querySelector('meta[name=csrf-token]')?.content;
  let ok = 0; const failed = [];
  for (const id of ids) {
    try {
      const token = tokenFrom(await parse(base + `/m/tasks/${id}`));
      if (!token) return { error: 'Please log in to dtr.homes.ph first.', login: true };
      const fd = new FormData();
      fd.append('_token', token);
      fd.append('status', status);
      const r = await fetch(base + `/m/tasks/${id}/status`, { method: 'POST', body: fd, credentials: 'include' });
      if (!r.ok) { failed.push(`#${id}: HTTP ${r.status}`); continue; }
      const check = await parse(base + `/m/tasks/${id}`);
      const now = [...check.querySelectorAll('form[action*="/status"] button')].find(b => b.disabled)?.value;
      now === status ? ok++ : failed.push(`#${id}: still ${now || 'unchanged'}`);
    } catch (e) { failed.push(`#${id}: ${e.message}`); }
  }
  return { ok, failed };
}

async function dtrAddTasks(base, tasks) {
  const r0 = await fetch(base + '/m/tasks/create', { credentials: 'include', cache: 'no-store' });
  if (new URL(r0.url).pathname.includes('login')) return { error: 'Please log in to dtr.homes.ph first.', login: true };
  const doc = new DOMParser().parseFromString(await r0.text(), 'text/html');
  const token = doc.querySelector('input[name=_token]')?.value;
  if (!token) return { error: 'Please log in to dtr.homes.ph first.', login: true };
  let ok = 0; const failed = [];
  for (const task of tasks) {
    const fd = new FormData();
    fd.append('_token', token);
    for (const [k, v] of Object.entries(task)) fd.append(k, v ?? '');
    try {
      const r = await fetch(base + '/m/tasks', { method: 'POST', body: fd, credentials: 'include' });
      r.ok && !new URL(r.url).pathname.endsWith('/create') ? ok++ : failed.push(task.title);
    } catch { failed.push(task.title); }
  }
  return { ok, failed };
}
