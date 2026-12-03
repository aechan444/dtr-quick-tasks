// Runs in the background: adds your daily tasks and (optionally) finishes the day.
importScripts('dtr.js');

chrome.runtime.onInstalled.addListener(async () => {
  // Start automation from tomorrow, so installing mid-day never adds duplicates
  const t = todayISO();
  await chrome.storage.local.set({ log: { added: t, done: t } });
  setup();
});
chrome.runtime.onStartup.addListener(setup);
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'tick') tick(); });
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m === 'tick') { tick().then(() => reply(true), () => reply(false)); return true; }
});

let creating;
async function call(fn, ...args) {
  if (!(await chrome.offscreen.hasDocument())) {
    creating ||= chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'Read DTR task pages' });
    await creating; creating = null;
  }
  return chrome.runtime.sendMessage({ target: 'offscreen', fn, args });
}

async function setup() {
  await chrome.alarms.create('tick', { periodInMinutes: 10, delayInMinutes: 0.1 });
}

function notify(title, message) {
  chrome.notifications.create('', { type: 'basic', iconUrl: 'icons/icon128.png', title, message });
}

async function tick() {
  const s = await getSettings();
  if (!s.days.includes(new Date().getDay())) return;
  const today = todayISO();
  const now = nowHHMM();
  const { log = {} } = await chrome.storage.local.get('log');

  // 1) Auto-add daily tasks (once per day, skips ones already on your list)
  if (s.autoAdd && s.daily.length && now >= s.autoAddAt && log.added !== today) {
    const data = await call('dtrReadTasks');
    if (data.error) return; // not logged in; try again next tick
    const have = new Set(data.today.map(t => t.title.toLowerCase()));
    const missing = s.daily.filter(d => !have.has(d.title.toLowerCase()));
    if (missing.length) {
      const res = await call('dtrAddTasks', missing.map(d => ({
        title: d.title, description: '', due_date: today,
        start_time: d.start || '', end_time: d.end || '', status: 'todo'
      })));
      if (res.error) return;
      notify('Daily tasks added', `${res.ok} task(s) added to your DTR for today.`);
    }
    log.added = today;
    await chrome.storage.local.set({ log });
  }

  // 2) Auto-finish the day
  if (s.autoDone && now >= s.autoDoneAt && log.done !== today) {
    const data = await call('dtrReadTasks');
    if (data.error) return;
    const open = data.today.filter(t => t.status !== 'done');
    if (open.length) {
      const res = await call('dtrSetStatus', open.map(t => t.id), 'done');
      if (res.error) return;
      notify('Day finished', `${res.ok} task(s) marked Done.`);
    }
    log.done = today;
    await chrome.storage.local.set({ log });
  }
}
