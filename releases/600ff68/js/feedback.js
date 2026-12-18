import {makeFeedback, readFeedback, saveFeedback} from './feedback-data.js';

const dialog = document.querySelector('#feedbackDialog');
const form = dialog.querySelector('form');
const text = form.elements.note;
const code = form.elements.code;
const queue = dialog.querySelector('ul');
const status = dialog.querySelector('[role=status]');
const send = form.querySelector('[value=send]');
const endpointSetting = document.querySelector('meta[name=roadlog-feedback-endpoint]').content.trim();
let endpoint;
try {
  const candidate = new URL(endpointSetting);
  if (candidate.protocol === 'https:' && !candidate.username && !candidate.password && !candidate.hash && !candidate.search) endpoint = candidate.href;
} catch {}
let active = null;
let mode = 'demo';
let busy = false;

function render() {
  queue.replaceChildren();
  for (const note of readFeedback(localStorage)) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = (note.sent ? 'Sent: ' : 'Draft: ') + note.text.slice(0, 80);
    button.addEventListener('click', () => {
      active = note;
      text.value = note.text;
      send.disabled = !!note.sent || !endpoint;
      status.textContent = note.sent ? 'This version was already sent.' : 'Local draft selected.';
      text.focus();
    });
    item.append(button);
    queue.append(item);
  }
}

export function openFeedback(context = 'demo') {
  if (dialog.open) return;
  active = null;
  mode = context;
  text.value = '';
  code.value = '';
  code.closest('label').hidden = !endpoint;
  send.disabled = !endpoint;
  status.textContent = endpoint ? 'Nothing is sent until you tap Send to team.' : 'Private inbox is not connected. You can still save drafts here.';
  try { render(); } catch { status.textContent = 'Feedback storage is unavailable in this browser.'; }
  dialog.showModal();
}

dialog.querySelector('[data-feedback-close]').addEventListener('click', () => { if (!busy) dialog.close(); });
dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
text.addEventListener('input', () => { if (active?.sent) active = null; send.disabled = !endpoint; });
form.addEventListener('submit', async e => {
  e.preventDefault();
  if (busy) return;
  const share = e.submitter?.value === 'send';
  if (share && (!endpoint || !code.value.trim())) {
    status.textContent = 'Enter the private team code before sending.';
    return;
  }
  try {
    const note = makeFeedback(text.value, active?.build ?? document.querySelector('#buildVersion')?.textContent ?? '', active?.mode ?? mode, active?.sent ? undefined : active?.id);
    saveFeedback(localStorage, note);
    active = note;
    if (!share) { render(); status.textContent = 'Saved on this phone only.'; return; }
    busy = true;
    for (const field of form.elements) field.disabled = true;
    const response = await fetch(endpoint, {
      method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + code.value.trim()},
      body: JSON.stringify(note), credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('Could not confirm delivery. Draft saved here; you can retry.');
    active = {...note, sent: true};
    saveFeedback(localStorage, active);
    code.value = '';
    render();
    status.textContent = 'Sent to the private team inbox.';
  } catch (err) {
    status.textContent = busy ? 'Could not confirm delivery. Your draft is saved here.' :
      text.value.trim() ? 'Could not save this note on this phone.' : 'Write a note first.';
  } finally {
    if (busy) {
      for (const field of form.elements) field.disabled = false;
      send.disabled = !endpoint || !!active?.sent;
      busy = false;
    }
  }
});
