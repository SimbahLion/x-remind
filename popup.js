'use strict';

const STORAGE_KEY = 'xremind_reminders';

let allReminders = [];
let activeTab = 'due';
let searchQuery = '';
let openRescheduleId = null;
let initialTabPicked = false;

const listEl = document.getElementById('reminder-list');
const searchInput = document.getElementById('search-input');
const searchClear = document.getElementById('search-clear');
const duePill = document.getElementById('due-pill');
const countDueEl = document.getElementById('count-due');
const countUpcomingEl = document.getElementById('count-upcoming');
const countDoneEl = document.getElementById('count-done');
const tabButtons = Array.from(document.querySelectorAll('.tab'));

function toDatetimeLocalValue(timestamp) {
  const d = new Date(timestamp);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

function formatExactDate(timestamp) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date(timestamp));
}

function formatRelativeCountdown(reminder) {
  const now = Date.now();
  const diffMs = reminder.remindAt - now;

  if (reminder.status === 'done') {
    return 'Completed';
  }

  const absMin = Math.max(1, Math.round(Math.abs(diffMs) / 60000));
  const days = Math.floor(absMin / 1440);
  const hours = Math.floor((absMin % 1440) / 60);
  const mins = absMin % 60;

  let span = '';
  if (days > 0) {
    span = hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  } else if (hours > 0) {
    span = mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  } else {
    span = `${mins}m`;
  }

  if (diffMs <= 0 || reminder.status === 'due') {
    return diffMs <= -60000 ? `Overdue ${span} ago` : 'Due now';
  }
  return `In ${span}`;
}

function matchesSearch(reminder, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    (reminder.author && reminder.author.toLowerCase().includes(q)) ||
    (reminder.authorName && reminder.authorName.toLowerCase().includes(q)) ||
    (reminder.snippet && reminder.snippet.toLowerCase().includes(q)) ||
    (reminder.note && reminder.note.toLowerCase().includes(q))
  );
}

function setActiveTab(tabName) {
  activeTab = tabName;
  openRescheduleId = null;
  for (const btn of tabButtons) {
    const isActive = btn.dataset.tab === tabName;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  }
  render();
}

async function sendAction(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response || !response.ok) {
    throw new Error(response?.error || 'Action failed.');
  }
  return response;
}

function buildCard(reminder) {
  const card = document.createElement('article');
  card.className = `card status-${reminder.status}`;

  // Top metadata row (countdown + exact date)
  const meta = document.createElement('div');
  meta.className = 'card-meta';

  const timeWrap = document.createElement('span');
  timeWrap.className = 'card-time';

  const dot = document.createElement('span');
  dot.className = 'status-dot';
  timeWrap.appendChild(dot);

  const countdownText = document.createElement('span');
  countdownText.textContent = formatRelativeCountdown(reminder);
  timeWrap.appendChild(countdownText);

  const exactDate = document.createElement('span');
  exactDate.className = 'card-date-exact';
  exactDate.textContent = formatExactDate(reminder.remindAt);

  meta.appendChild(timeWrap);
  meta.appendChild(exactDate);
  card.appendChild(meta);

  // Author row
  const authorRow = document.createElement('div');
  authorRow.className = 'card-author';

  if (reminder.authorName) {
    const nameEl = document.createElement('span');
    nameEl.className = 'author-name';
    nameEl.textContent = reminder.authorName;
    authorRow.appendChild(nameEl);
  }

  const handleEl = document.createElement('span');
  handleEl.className = 'author-handle';
  handleEl.textContent = reminder.author;
  authorRow.appendChild(handleEl);
  card.appendChild(authorRow);

  // Snippet
  const snippetEl = document.createElement('p');
  snippetEl.className = 'card-snippet';
  snippetEl.textContent = reminder.snippet || '[Media or link post]';
  card.appendChild(snippetEl);

  // Optional personal note
  if (reminder.note && reminder.note.trim()) {
    const noteBox = document.createElement('div');
    noteBox.className = 'card-note';

    const noteLabel = document.createElement('span');
    noteLabel.className = 'card-note-label';
    noteLabel.textContent = 'Note:';

    const noteText = document.createElement('span');
    noteText.textContent = reminder.note;

    noteBox.appendChild(noteLabel);
    noteBox.appendChild(noteText);
    card.appendChild(noteBox);
  }

  // Action buttons: Open, Snooze, Reschedule, Delete
  const actions = document.createElement('div');
  actions.className = 'card-actions';

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'btn btn-open';
  openBtn.textContent = 'Open';
  openBtn.addEventListener('click', async () => {
    await sendAction({ type: 'OPEN_REMINDER', id: reminder.id });
    await loadReminders();
  });

  const snoozeBtn = document.createElement('button');
  snoozeBtn.type = 'button';
  snoozeBtn.className = 'btn';
  snoozeBtn.textContent = 'Snooze +1h';
  snoozeBtn.addEventListener('click', async () => {
    await sendAction({ type: 'SNOOZE_REMINDER', id: reminder.id });
    await loadReminders();
  });

  const rescheduleBtn = document.createElement('button');
  rescheduleBtn.type = 'button';
  rescheduleBtn.className = 'btn';
  rescheduleBtn.textContent = openRescheduleId === reminder.id ? 'Close' : 'Reschedule';
  rescheduleBtn.addEventListener('click', () => {
    openRescheduleId = openRescheduleId === reminder.id ? null : reminder.id;
    render();
  });

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'btn btn-delete';
  deleteBtn.textContent = 'Delete';
  deleteBtn.addEventListener('click', async () => {
    await sendAction({ type: 'DELETE_REMINDER', id: reminder.id });
    await loadReminders();
  });

  actions.appendChild(openBtn);
  actions.appendChild(snoozeBtn);
  actions.appendChild(rescheduleBtn);
  actions.appendChild(deleteBtn);
  card.appendChild(actions);

  // Inline Reschedule picker when expanded
  if (openRescheduleId === reminder.id) {
    const panel = document.createElement('div');
    panel.className = 'reschedule-panel';

    const row = document.createElement('div');
    row.className = 'reschedule-row';

    const dtInput = document.createElement('input');
    dtInput.type = 'datetime-local';
    dtInput.className = 'reschedule-input';
    const baseTime =
      reminder.remindAt > Date.now()
        ? reminder.remindAt
        : Date.now() + 2 * 60 * 60 * 1000;
    dtInput.value = toDatetimeLocalValue(baseTime);
    dtInput.min = toDatetimeLocalValue(Date.now());

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-open';
    saveBtn.textContent = 'Save';

    const errEl = document.createElement('div');
    errEl.className = 'reschedule-error hidden';

    saveBtn.addEventListener('click', async () => {
      const ts = new Date(dtInput.value).getTime();
      if (!Number.isFinite(ts) || ts <= Date.now()) {
        errEl.textContent = 'Choose a future date and time.';
        errEl.classList.remove('hidden');
        return;
      }
      await sendAction({
        type: 'RESCHEDULE_REMINDER',
        id: reminder.id,
        remindAt: ts
      });
      openRescheduleId = null;
      await loadReminders();
    });

    row.appendChild(dtInput);
    row.appendChild(saveBtn);
    panel.appendChild(row);
    panel.appendChild(errEl);
    card.appendChild(panel);
  }

  return card;
}

function renderEmptyState() {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';

  const title = document.createElement('div');
  title.className = 'empty-title';

  const subtitle = document.createElement('div');
  subtitle.className = 'empty-subtitle';

  if (searchQuery) {
    title.textContent = 'No matching reminders';
    subtitle.textContent = `Nothing in this tab matched "${searchQuery}".`;
  } else if (activeTab === 'due') {
    title.textContent = 'All caught up';
    subtitle.textContent = 'No X posts are waiting for review right now.';
  } else if (activeTab === 'upcoming') {
    title.textContent = 'No upcoming reminders';
    subtitle.textContent = 'Click the clock-bookmark icon on any post on x.com to schedule one.';
  } else {
    title.textContent = 'No completed reviews yet';
    subtitle.textContent = 'Posts you open or finish reviewing will show up here.';
  }

  wrap.appendChild(title);
  wrap.appendChild(subtitle);
  listEl.appendChild(wrap);
}

function render() {
  const dueItems = allReminders.filter((r) => r.status === 'due');
  const upcomingItems = allReminders.filter((r) => r.status === 'upcoming');
  const doneItems = allReminders.filter((r) => r.status === 'done');

  countDueEl.textContent = String(dueItems.length);
  countUpcomingEl.textContent = String(upcomingItems.length);
  countDoneEl.textContent = String(doneItems.length);

  if (dueItems.length > 0) {
    duePill.textContent = `${dueItems.length} Due`;
    duePill.classList.remove('hidden');
  } else {
    duePill.classList.add('hidden');
  }

  // Pick the most useful starting tab once on popup open
  if (!initialTabPicked) {
    initialTabPicked = true;
    if (dueItems.length === 0 && upcomingItems.length > 0) {
      setActiveTab('upcoming');
      return;
    }
  }

  let items = [];
  if (activeTab === 'due') {
    items = [...dueItems].sort((a, b) => a.remindAt - b.remindAt);
  } else if (activeTab === 'upcoming') {
    items = [...upcomingItems].sort((a, b) => a.remindAt - b.remindAt);
  } else {
    items = [...doneItems].sort(
      (a, b) => (b.completedAt || b.remindAt) - (a.completedAt || a.remindAt)
    );
  }

  const filtered = items.filter((r) => matchesSearch(r, searchQuery));

  listEl.textContent = '';
  if (filtered.length === 0) {
    renderEmptyState();
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const reminder of filtered) {
    fragment.appendChild(buildCard(reminder));
  }
  listEl.appendChild(fragment);
}

async function loadReminders() {
  try {
    const response = await sendAction({ type: 'GET_REMINDERS' });
    allReminders = Array.isArray(response.reminders) ? response.reminders : [];
    render();
  } catch (err) {
    console.error('X-Remind popup load error:', err);
  }
}

// Event listeners
for (const btn of tabButtons) {
  btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
}

searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value.trim();
  searchClear.classList.toggle('hidden', searchQuery.length === 0);
  render();
});

searchClear.addEventListener('click', () => {
  searchInput.value = '';
  searchQuery = '';
  searchClear.classList.add('hidden');
  searchInput.focus();
  render();
});

// Live-sync if an alarm fires while the popup is open
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[STORAGE_KEY]) {
    allReminders = Array.isArray(changes[STORAGE_KEY].newValue)
      ? changes[STORAGE_KEY].newValue
      : [];
    render();
  }
});

// Refresh relative countdown labels every 30 seconds while open
setInterval(render, 30000);

loadReminders();