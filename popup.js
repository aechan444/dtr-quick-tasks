const $ = s => document.querySelector(s);
const STATUS = [['todo', 'To do'], ['in_progress', 'In progress'], ['done', 'Done']];
const ICON_CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>';
const ICON_REPEAT = '<svg viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>';
let data = { today: [], overdue: [], titles: [] };
let settings;

// ---------- talking to the DTR ----------
function waitLoaded(tabId) {
  return new Promise(res => {
    const l = (id, info) => { if (id === tabId && info.status === 'complete') { chrome.tabs.onUpdated.removeListener(l); res(); } };
    chrome.tabs.onUpdated.addListener(l);
    setTimeout(() => { chrome.tabs.onUpdated.removeListener(l); res(); }, 15000);
  });
}
async function getDtrTab() {
  let tab = (await chrome.tabs.query({ url: DTR + '/*' }))[0];
  if (!tab) { tab = await chrome.tabs.create({ url: DTR + '/m/tasks', active: false }); await waitLoaded(tab.id); }
  else if (tab.discarded || tab.status !== 'complete') { if (tab.discarded) chrome.tabs.reload(tab.id); await waitLoaded(tab.id); }
  return chrome.tabs.get(tab.id);
}
let useTab = false;
// Direct first (no tab needed); falls back to running inside a DTR tab.
async function runInDtr(func, args = []) {
  let out;
  if (!useTab) {
    try { out = await func(DTR, ...args); } catch (e) { out = { error: e.message, login: true }; }
    if (out?.login) useTab = true;
  }
  if (useTab) {
    const tab = await getDtrTab();
    if (/login/.test(new URL(tab.url).pathname)) throw new Error('Please log in to dtr.homes.ph first.');
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func, args: ['', ...args] });
    out = res?.result;
  }
  if (out?.error) throw new Error(out.error);
  return out;
}
async function refreshDtrTabs() {
  for (const t of await chrome.tabs.query({ url: DTR + '/*' })) if (!t.discarded) chrome.tabs.reload(t.id);
}

// ---------- messages ----------
let msgTimer;
function flash(text, kind = '') {
  const el = $('#msg');
  el.textContent = text;
  el.className = 'msg ' + kind;
  el.hidden = !text;
  clearTimeout(msgTimer);
  if (kind === 'ok') msgTimer = setTimeout(() => (el.hidden = true), 2500);
}

// ---------- main view ----------
function taskItem(t) {
  const li = document.createElement('li');
  if (t.status === 'done') li.className = 'done';
  li.innerHTML = `
    <button class="check" title="${t.status === 'done' ? 'Mark as To do' : 'Mark as Done'}">${ICON_CHECK}</button>
    <div class="body"><div class="t"></div><div class="m"></div></div>
    <select class="st ${t.status}">${STATUS.map(([v, l]) => `<option value="${v}" ${v === t.status ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  li.querySelector('.t').textContent = t.title;
  li.querySelector('.t').title = t.title;
  const meta = li.querySelector('.m');
  if (t.repeating) meta.insertAdjacentHTML('beforeend', ICON_REPEAT);
  if (t.late) { const s = document.createElement('span'); s.className = 'late'; s.textContent = t.date; meta.append(s); }
  if (t.time) meta.append((t.late ? ' · ' : '') + t.time);
  if (!meta.childNodes.length) meta.remove();
  li.querySelector('.check').onclick = () => setStatus([t], t.status === 'done' ? 'todo' : 'done');
  li.querySelector('select').onchange = e => setStatus([t], e.target.value);
  return li;
}

function fmt12(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function render() {
  const ul = $('#today');
  ul.innerHTML = '';
  const order = { in_progress: 0, todo: 1, done: 2 };
  const today = [...data.today].sort((a, b) => order[a.status] - order[b.status]);
  today.forEach(t => ul.appendChild(taskItem(t)));
  if (!today.length) ul.innerHTML = '<li class="empty">Nothing for today yet</li>';

  const done = today.filter(t => t.status === 'done').length;
  $('#sub').textContent = `${new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · ${done}/${today.length} done`;
  $('#bar').style.width = today.length ? (done / today.length * 100) + '%' : '0';
  $('#allDone').disabled = done === today.length;

  $('#overdueWrap').hidden = !data.overdue.length;
  $('#overdueN').textContent = data.overdue.length;
  $('#overdue').innerHTML = '';
  data.overdue.forEach(t => $('#overdue').appendChild(taskItem(t)));

  // daily-task chips: only the ones not on today's list yet
  const have = new Set(data.today.map(t => t.title.toLowerCase()));
  const missing = settings.daily.filter(d => !have.has(d.title.toLowerCase()));
  $('#chipsWrap').hidden = !missing.length;
  $('#chips').innerHTML = '';
  if (missing.length > 1) {
    const all = document.createElement('button');
    all.className = 'chip';
    all.innerHTML = '<b>+ All</b>';
    all.onclick = () => addDaily(missing);
    $('#chips').appendChild(all);
  }
  missing.forEach(d => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = d.title;
    if (d.start) b.insertAdjacentHTML('beforeend', `<small>${fmt12(d.start)}</small>`);
    b.onclick = () => addDaily([d]);
    $('#chips').appendChild(b);
  });

  const notes = [];
  if (settings.autoAdd) notes.push(`auto-adds ${fmt12(settings.autoAddAt)}`);
  if (settings.autoDone) notes.push(`auto-done ${fmt12(settings.autoDoneAt)}`);
  $('#autoNote').textContent = notes.join(' · ');

  $('#recent').innerHTML = '';
  data.titles.forEach(title => { const o = document.createElement('option'); o.value = title; $('#recent').appendChild(o); });
}

async function load() {
  try {
    data = await runInDtr(dtrReadTasks);
    render();
  } catch (e) {
    $('#sub').textContent = '';
    flash(e.message || String(e), 'err');
  }
}

async function setStatus(tasks, status) {
  const label = STATUS.find(s => s[0] === status)[1];
  tasks.forEach(t => (t.status = status));
  render();
  try {
    const res = await runInDtr(dtrSetStatus, [tasks.map(t => t.id), status]);
    refreshDtrTabs();
    await load();
    res.failed.length ? flash(`Couldn't update ${res.failed.length}: ${res.failed.join(', ')}`, 'err')
      : flash(`${tasks.length > 1 ? tasks.length + ' tasks' : 'Task'} set to ${label}`, 'ok');
  } catch (e) { flash(e.message || String(e), 'err'); load(); }
}

async function addTasks(tasks) {
  flash('Adding…');
  try {
    const res = await runInDtr(dtrAddTasks, [tasks]);
    refreshDtrTabs();
    await load();
    res.failed.length ? flash(`Couldn't add: ${res.failed.join(', ')}`, 'err')
      : flash(res.ok > 1 ? `${res.ok} tasks added` : 'Task added', 'ok');
    return true;
  } catch (e) { flash(e.message || String(e), 'err'); return false; }
}
function addDaily(list) {
  return addTasks(list.map(d => ({ title: d.title, description: '', due_date: todayISO(), start_time: d.start || '', end_time: d.end || '', status: 'done' })));
}

// ---------- settings view ----------
function renderDaily() {
  const ul = $('#dailyList');
  ul.innerHTML = '';
  settings.daily.forEach((d, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<div class="t"></div><input type="time"><button class="icon del" title="Remove">${ICON_X}</button>`;
    li.querySelector('.t').textContent = d.title;
    li.querySelector('input').value = d.start || '';
    li.querySelector('input').onchange = e => { settings.daily[i].start = e.target.value; saveSettings(settings); };
    li.querySelector('.del').onclick = () => { settings.daily.splice(i, 1); saveSettings(settings); renderDaily(); };
    ul.appendChild(li);
  });
  if (!settings.daily.length) ul.innerHTML = '<li class="empty">No daily tasks</li>';
}
function openSettings() {
  $('#main').hidden = true;
  $('#settings').hidden = false;
  $('#autoAdd').checked = settings.autoAdd;
  $('#autoAddAt').value = settings.autoAddAt;
  $('#autoDone').checked = settings.autoDone;
  $('#autoDoneAt').value = settings.autoDoneAt;
  renderDaily();
}
function closeSettings() {
  $('#settings').hidden = true;
  $('#main').hidden = false;
  render();
  chrome.runtime.sendMessage('tick').catch(() => {});
}
for (const [id, key, prop] of [['autoAdd', 'autoAdd', 'checked'], ['autoAddAt', 'autoAddAt', 'value'], ['autoDone', 'autoDone', 'checked'], ['autoDoneAt', 'autoDoneAt', 'value']]) {
  $('#' + id).onchange = e => { settings[key] = e.target[prop]; saveSettings(settings); };
}
$('#dailyAdd').onsubmit = e => {
  e.preventDefault();
  const title = $('#dTitle').value.trim();
  if (!title) return;
  settings.daily.push({ title, start: $('#dStart').value });
  saveSettings(settings);
  $('#dTitle').value = '';
  renderDaily();
};

// ---------- wiring ----------
$('#gear').onclick = openSettings;
$('#back').onclick = closeSettings;
$('#refresh').onclick = () => { $('#sub').textContent = 'Refreshing…'; load(); };
$('#overdueToggle').onclick = () => {
  $('#overdue').hidden = !$('#overdue').hidden;
  $('#overdueToggle').classList.toggle('open', !$('#overdue').hidden);
};
$('#allDone').onclick = () => {
  const open = data.today.filter(t => t.status !== 'done');
  if (open.length && confirm(`Mark ${open.length} task(s) as Done?\n\n• ` + open.map(t => t.title).join('\n• '))) setStatus(open, 'done');
};
$('#aTitle').addEventListener('focus', () => ($('#addMore').hidden = false));
$('#addForm').onsubmit = async e => {
  e.preventDefault();
  const title = $('#aTitle').value.trim();
  if (!title) return $('#aTitle').focus();
  const ok = await addTasks([{ title, description: '', due_date: todayISO(), start_time: $('#aStart').value, end_time: $('#aEnd').value, status: $('#aStatus').value }]);
  if (ok) { $('#addForm').reset(); $('#addMore').hidden = true; }
};

(async () => {
  settings = await getSettings();
  await load();
})();
