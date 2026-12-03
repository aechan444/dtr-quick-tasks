// Hidden page used by the background worker to read/update the DTR (needs a DOM to parse pages).
const FNS = { dtrReadTasks, dtrSetStatus, dtrAddTasks };
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m?.target !== 'offscreen') return;
  FNS[m.fn](DTR, ...m.args).then(reply, e => reply({ error: e.message }));
  return true;
});
