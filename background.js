'use strict';

const STORAGE_KEY = 'xremind_reminders';
const ALARM_PREFIX = 'xremind:';
const NOTIF_PREFIX = 'xremind-notif:';
const ONE_HOUR_MS = 60 * 60 * 1000;

// Fallback 1x1 #1d9bf0 PNG data URI if OffscreenCanvas is unavailable
const FALLBACK_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let cachedNotificationIconUrl = null;
let storageQueue = Promise.resolve();

/**
 * Serialize storage mutations to prevent race conditions between
 * concurrent alarms, popup actions, and content script saves.
 */
function enqueueMutation(task) {
  const next = storageQueue.then(task, task);
  storageQueue = next.catch(() => {});
  return next;
}

async function getReminders() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const list = result[STORAGE_KEY];
  return Array.isArray(list) ? list : [];
}

async function saveReminders(reminders) {
  await chrome.storage.local.set({ [STORAGE_KEY]: reminders });
}

/**
 * Draw the X-Remind icon (dark rounded tile with #1d9bf0 bookmark + clock badge)
 * onto an OffscreenCanvas for toolbar icons and notifications.
 */
function drawIconCanvas(size) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const s = size;

  // Rounded dark background
  const radius = s * 0.22;
  ctx.fillStyle = '#000000';
  ctx.beginPath();
  ctx.moveTo(radius, 0);
  ctx.lineTo(s - radius, 0);
  ctx.quadraticCurveTo(s, 0, s, radius);
  ctx.lineTo(s, s - radius);
  ctx.quadraticCurveTo(s, s, s - radius, s);
  ctx.lineTo(radius, s);
  ctx.quadraticCurveTo(0, s, 0, s - radius);
  ctx.lineTo(0, radius);
  ctx.quadraticCurveTo(0, 0, radius, 0);
  ctx.closePath();
  ctx.fill();

  // Subtle outer border
  ctx.strokeStyle = '#2f3336';
  ctx.lineWidth = Math.max(1, s * 0.05);
  ctx.stroke();

  // Bookmark ribbon
  ctx.strokeStyle = '#1d9bf0';
  ctx.lineWidth = Math.max(1.5, s * 0.09);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(s * 0.27, s * 0.22);
  ctx.lineTo(s * 0.65, s * 0.22);
  ctx.lineTo(s * 0.65, s * 0.78);
  ctx.lineTo(s * 0.46, s * 0.64);
  ctx.lineTo(s * 0.27, s * 0.78);
  ctx.closePath();
  ctx.stroke();

  // Clock badge in bottom-right
  const cx = s * 0.7;
  const cy = s * 0.69;
  const r = s * 0.2;

  ctx.fillStyle = '#000000';
  ctx.beginPath();
  ctx.arc(cx, cy, r + s * 0.04, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#1d9bf0';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Clock hands
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.2, s * 0.06);
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.52);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx + r * 0.45, cy + r * 0.18);
  ctx.stroke();

  return canvas;
}

async function setExtensionToolbarIcon() {
  if (typeof OffscreenCanvas === 'undefined') return;
  try {
    const sizes = [16, 32, 48];
    const imageData = {};
    for (const size of sizes) {
      const canvas = drawIconCanvas(size);
      const ctx = canvas.getContext('2d');
      imageData[size] = ctx.getImageData(0, 0, size, size);
    }
    await chrome.action.setIcon({ imageData });
  } catch (err) {
    console.warn('X-Remind: Failed to set dynamic toolbar icon:', err);
  }
}

async function getNotificationIconUrl() {
  if (cachedNotificationIconUrl) return cachedNotificationIconUrl;
  if (typeof OffscreenCanvas === 'undefined') return FALLBACK_ICON_DATA_URL;

  try {
    const canvas = drawIconCanvas(128);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    cachedNotificationIconUrl = `data:image/png;base64,${btoa(binary)}`;
    return cachedNotificationIconUrl;
  } catch (err) {
    console.warn('X-Remind: Falling back to default notification icon:', err);
    return FALLBACK_ICON_DATA_URL;
  }
}

async function updateBadge(remindersList) {
  const reminders = remindersList || (await getReminders());
  const dueCount = reminders.filter((r) => r.status === 'due').length;

  await chrome.action.setBadgeText({
    text: dueCount > 0 ? String(dueCount > 99 ? '99+' : dueCount) : ''
  });
  await chrome.action.setBadgeBackgroundColor({ color: '#f4212e' });

  if (typeof chrome.action.setBadgeTextColor === 'function') {
    try {
      await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    } catch (_) {
      // Ignore on Chromium versions without setBadgeTextColor
    }
  }
}

async function scheduleAlarmForReminder(reminder) {
  const alarmName = `${ALARM_PREFIX}${reminder.id}`;
  await chrome.alarms.clear(alarmName);

  if (reminder.status !== 'upcoming') return;

  const when = Math.max(Date.now() + 1000, Number(reminder.remindAt));
  await chrome.alarms.create(alarmName, { when });
}

async function clearAlarmForReminder(id) {
  await chrome.alarms.clear(`${ALARM_PREFIX}${id}`);
}

async function triggerNotification(reminder) {
  const notifId = `${NOTIF_PREFIX}${reminder.id}`;
  const iconUrl = await getNotificationIconUrl();

  const titleAuthor = reminder.authorName
    ? `${reminder.authorName} (${reminder.author})`
    : reminder.author;

  const bodyLines = [];
  if (reminder.note && reminder.note.trim()) {
    bodyLines.push(`Note: ${reminder.note.trim()}`);
  }
  if (reminder.snippet && reminder.snippet.trim()) {
    bodyLines.push(`"${reminder.snippet.trim()}"`);
  }

  const message = bodyLines.join('\n') || 'Time to review your saved X post.';

  try {
    await chrome.notifications.clear(notifId);
  } catch (_) {
    // Ignore if notification does not exist
  }

  chrome.notifications.create(notifId, {
    type: 'basic',
    iconUrl,
    title: `X-Remind • ${titleAuthor}`,
    message,
    contextMessage: 'Scheduled X.com bookmark review',
    priority: 2,
    requireInteraction: true,
    buttons: [
      { title: 'Open Post' },
      { title: 'Snooze 1 Hour' }
    ]
  });
}

/**
 * Reconcile overdue alarms on browser startup or extension install/update.
 */
async function reconcileReminders() {
  await setExtensionToolbarIcon();

  await enqueueMutation(async () => {
    const reminders = await getReminders();
    const now = Date.now();
    let changed = false;
    const newlyDue = [];

    for (const reminder of reminders) {
      if (reminder.status === 'upcoming') {
        if (reminder.remindAt <= now) {
          reminder.status = 'due';
          changed = true;
          newlyDue.push(reminder);
        } else {
          await scheduleAlarmForReminder(reminder);
        }
      }
    }

    if (changed) {
      await saveReminders(reminders);
    }

    await updateBadge(reminders);

    for (const dueItem of newlyDue) {
      await triggerNotification(dueItem);
    }
  });
}

async function createReminder(payload) {
  return enqueueMutation(async () => {
    const remindAt = Number(payload.remindAt);
    if (!Number.isFinite(remindAt)) {
      throw new Error('Invalid reminder date/time.');
    }

    const now = Date.now();
    const status = remindAt <= now ? 'due' : 'upcoming';

    const reminder = {
      id: crypto.randomUUID(),
      url: String(payload.url || 'https://x.com/').trim(),
      author: String(payload.author || '@unknown').trim(),
      authorName: String(payload.authorName || '').trim(),
      snippet: String(payload.snippet || '').trim().slice(0, 140),
      note: String(payload.note || '').trim().slice(0, 200),
      remindAt,
      createdAt: now,
      status
    };

    const reminders = await getReminders();
    reminders.unshift(reminder);
    await saveReminders(reminders);

    if (status === 'upcoming') {
      await scheduleAlarmForReminder(reminder);
    } else {
      await triggerNotification(reminder);
    }

    await updateBadge(reminders);
    return reminder;
  });
}

async function snoozeReminder(id, durationMs = ONE_HOUR_MS) {
  return enqueueMutation(async () => {
    const reminders = await getReminders();
    const reminder = reminders.find((r) => r.id === id);
    if (!reminder) return null;

    reminder.remindAt = Date.now() + durationMs;
    reminder.status = 'upcoming';

    await saveReminders(reminders);
    await scheduleAlarmForReminder(reminder);
    await updateBadge(reminders);
    return reminder;
  });
}

async function rescheduleReminder(id, newRemindAt) {
  return enqueueMutation(async () => {
    const remindAt = Number(newRemindAt);
    if (!Number.isFinite(remindAt)) {
      throw new Error('Invalid reschedule timestamp.');
    }

    const reminders = await getReminders();
    const reminder = reminders.find((r) => r.id === id);
    if (!reminder) return null;

    reminder.remindAt = remindAt;
    reminder.status = remindAt <= Date.now() ? 'due' : 'upcoming';

    await saveReminders(reminders);
    if (reminder.status === 'upcoming') {
      await scheduleAlarmForReminder(reminder);
    } else {
      await clearAlarmForReminder(id);
    }
    await updateBadge(reminders);
    return reminder;
  });
}

async function markReminderDone(id) {
  return enqueueMutation(async () => {
    const reminders = await getReminders();
    const reminder = reminders.find((r) => r.id === id);
    if (!reminder) return null;

    reminder.status = 'done';
    reminder.completedAt = Date.now();

    await saveReminders(reminders);
    await clearAlarmForReminder(id);
    await updateBadge(reminders);
    return reminder;
  });
}

async function openReminderAndMarkDone(id) {
  const reminders = await getReminders();
  const reminder = reminders.find((r) => r.id === id);
  if (!reminder) return null;

  await chrome.tabs.create({ url: reminder.url, active: true });
  if (reminder.status !== 'done') {
    return markReminderDone(id);
  }
  return reminder;
}

async function deleteReminder(id) {
  return enqueueMutation(async () => {
    const reminders = await getReminders();
    const filtered = reminders.filter((r) => r.id !== id);
    await saveReminders(filtered);
    await clearAlarmForReminder(id);
    try {
      await chrome.notifications.clear(`${NOTIF_PREFIX}${id}`);
    } catch (_) {
      // Ignore if notification does not exist
    }
    await updateBadge(filtered);
    return true;
  });
}

// Lifecycle listeners
chrome.runtime.onInstalled.addListener(() => {
  reconcileReminders();
});

chrome.runtime.onStartup.addListener(() => {
  reconcileReminders();
});

// Alarm firing handler
chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm.name.startsWith(ALARM_PREFIX)) return;
  const id = alarm.name.slice(ALARM_PREFIX.length);

  enqueueMutation(async () => {
    const reminders = await getReminders();
    const reminder = reminders.find((r) => r.id === id);
    if (!reminder || reminder.status === 'done') return;

    reminder.status = 'due';
    await saveReminders(reminders);
    await updateBadge(reminders);
    await triggerNotification(reminder);
  });
});

// Notification action buttons: 0 = Open Post, 1 = Snooze 1 Hour
chrome.notifications.onButtonClicked.addListener((notifId, buttonIndex) => {
  if (!notifId.startsWith(NOTIF_PREFIX)) return;
  const id = notifId.slice(NOTIF_PREFIX.length);

  chrome.notifications.clear(notifId);

  if (buttonIndex === 0) {
    openReminderAndMarkDone(id);
  } else if (buttonIndex === 1) {
    snoozeReminder(id, ONE_HOUR_MS);
  }
});

// Clicking notification body opens post and marks it done
chrome.notifications.onClicked.addListener((notifId) => {
  if (!notifId.startsWith(NOTIF_PREFIX)) return;
  const id = notifId.slice(NOTIF_PREFIX.length);

  chrome.notifications.clear(notifId);
  openReminderAndMarkDone(id);
});

// Message router for content.js and popup.js
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  (async () => {
    try {
      switch (message.type) {
        case 'GET_REMINDERS': {
          const reminders = await getReminders();
          sendResponse({ ok: true, reminders });
          break;
        }
        case 'CREATE_REMINDER': {
          const reminder = await createReminder(message.payload);
          sendResponse({ ok: true, reminder });
          break;
        }
        case 'SNOOZE_REMINDER': {
          const reminder = await snoozeReminder(
            message.id,
            message.durationMs || ONE_HOUR_MS
          );
          sendResponse({ ok: true, reminder });
          break;
        }
        case 'RESCHEDULE_REMINDER': {
          const reminder = await rescheduleReminder(message.id, message.remindAt);
          sendResponse({ ok: true, reminder });
          break;
        }
        case 'MARK_DONE': {
          const reminder = await markReminderDone(message.id);
          sendResponse({ ok: true, reminder });
          break;
        }
        case 'OPEN_REMINDER': {
          const reminder = await openReminderAndMarkDone(message.id);
          sendResponse({ ok: true, reminder });
          break;
        }
        case 'DELETE_REMINDER': {
          await deleteReminder(message.id);
          sendResponse({ ok: true });
          break;
        }
        default:
          sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message || 'Operation failed.' });
    }
  })();

  return true;
});