'use strict';

(() => {
  const STORAGE_KEY = 'xremind_reminders';
  const POPOVER_ID = 'xremind-popover';
  const TOAST_ID = 'xremind-toast';

  let activeReminderUrls = new Set();
  let scanScheduled = false;
  let activePopoverCleanup = null;
  let toastTimer = null;

  /**
   * Build the SVG clock-bookmark icon safely via DOM namespace API.
   */
  function createClockBookmarkSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    // Bookmark outline (notched on bottom-right for the clock)
    const bookmark = document.createElementNS(ns, 'path');
    bookmark.setAttribute('d', 'M5 4.5A2.5 2.5 0 0 1 7.5 2h7A2.5 2.5 0 0 1 17 4.5V9');
    svg.appendChild(bookmark);

    const bookmarkBottom = document.createElementNS(ns, 'path');
    bookmarkBottom.setAttribute('d', 'M5 4.5V21l6-4 1.5 1');
    svg.appendChild(bookmarkBottom);

    // Clock circle
    const clockCircle = document.createElementNS(ns, 'circle');
    clockCircle.setAttribute('cx', '16.5');
    clockCircle.setAttribute('cy', '16.5');
    clockCircle.setAttribute('r', '5');
    svg.appendChild(clockCircle);

    // Clock hands
    const clockHands = document.createElementNS(ns, 'path');
    clockHands.setAttribute('d', 'M16.5 14v2.5l1.7 1');
    svg.appendChild(clockHands);

    return svg;
  }

  /**
   * Normalize an X post URL to https://x.com/<handle>/status/<id>
   */
  function normalizePostUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl, 'https://x.com');
      const match = parsed.pathname.match(/^\/([^/]+)\/status\/(\d+)/i);
      if (match) {
        return `https://x.com/${match[1]}/status/${match[2]}`;
      }
      return `${parsed.origin}${parsed.pathname}`;
    } catch (_) {
      return window.location.href;
    }
  }

  /**
   * Scrape URL, author handle, author display name, and first 140 chars of text
   * from an article[data-testid="tweet"] element.
   */
  function scrapeTweetData(article) {
    // 1. Post URL: prefer the primary timestamp anchor inside this tweet
    let postUrl = '';
    const statusLinks = Array.from(article.querySelectorAll('a[href*="/status/"]'));

    const primaryTimeLink = statusLinks.find(
      (a) => a.querySelector('time') && a.closest('article') === article
    );

    if (primaryTimeLink) {
      postUrl = normalizePostUrl(primaryTimeLink.href);
    } else if (statusLinks.length > 0) {
      postUrl = normalizePostUrl(statusLinks[0].href);
    } else {
      postUrl = normalizePostUrl(window.location.href);
    }

    // 2. Author display name & @handle
    let authorName = '';
    let authorHandle = '';
    const userNameContainer = article.querySelector('div[data-testid="User-Name"]');

    if (userNameContainer) {
      const spans = Array.from(userNameContainer.querySelectorAll('span'));
      for (const span of spans) {
        const text = (span.textContent || '').trim();
        if (!text || text === '·') continue;
        if (text.startsWith('@') && !authorHandle) {
          authorHandle = text;
        } else if (!text.startsWith('@') && !authorName && span.children.length === 0) {
          authorName = text;
        }
      }
    }

    // Fallback handle parsed directly from URL
    if (!authorHandle) {
      const urlMatch = postUrl.match(/x\.com\/([^/]+)\/status\//i);
      authorHandle = urlMatch ? `@${urlMatch[1]}` : '@x_user';
    }
    if (!authorName) {
      authorName = authorHandle.replace(/^@/, '');
    }

    // 3. First 140 characters of tweet text (skip nested quote-tweet text if primary exists)
    let snippet = '';
    const tweetTextNodes = Array.from(article.querySelectorAll('div[data-testid="tweetText"]'));
    const primaryTextNode =
      tweetTextNodes.find((el) => !el.closest('div[tabindex="0"][role="link"]')) ||
      tweetTextNodes[0];

    if (primaryTextNode) {
      const cleaned = (primaryTextNode.innerText || primaryTextNode.textContent || '')
        .replace(/\s+/g, ' ')
        .trim();
      snippet =
        cleaned.length > 140 ? `${cleaned.slice(0, 139).trimEnd()}…` : cleaned;
    }

    if (!snippet) {
      snippet = '[Media or link post]';
    }

    return {
      url: postUrl,
      author: authorHandle,
      authorName,
      snippet
    };
  }

  /**
   * Format a Date object into YYYY-MM-DDTHH:MM for <input type="datetime-local">
   */
  function toDatetimeLocalValue(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return (
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
      `T${pad(date.getHours())}:${pad(date.getMinutes())}`
    );
  }

  /**
   * Compute target Dates for quick-schedule presets.
   */
  function computePresetDate(presetKey) {
    const now = new Date();
    const target = new Date(now.getTime());
    target.setSeconds(0, 0);

    switch (presetKey) {
      case '2h': {
        target.setTime(now.getTime() + 2 * 60 * 60 * 1000);
        target.setSeconds(0, 0);
        return target;
      }
      case 'tonight': {
        target.setHours(20, 0, 0, 0);
        if (target.getTime() <= now.getTime() + 60 * 1000) {
          target.setDate(target.getDate() + 1);
        }
        return target;
      }
      case 'tomorrow': {
        target.setDate(target.getDate() + 1);
        target.setHours(9, 0, 0, 0);
        return target;
      }
      case 'weekend': {
        const day = target.getDay(); // 0 = Sun, 6 = Sat
        if (day === 6) {
          // Saturday: 10 AM today if upcoming, otherwise Sunday 10 AM
          target.setHours(10, 0, 0, 0);
          if (target.getTime() <= now.getTime() + 60 * 1000) {
            target.setDate(target.getDate() + 1);
          }
        } else if (day === 0) {
          // Sunday: 10 AM today if upcoming, otherwise next Saturday 10 AM
          target.setHours(10, 0, 0, 0);
          if (target.getTime() <= now.getTime() + 60 * 1000) {
            target.setDate(target.getDate() + 6);
          }
        } else {
          // Mon-Fri: upcoming Saturday at 10 AM
          const daysUntilSaturday = 6 - day;
          target.setDate(target.getDate() + daysUntilSaturday);
          target.setHours(10, 0, 0, 0);
        }
        return target;
      }
      default:
        return target;
    }
  }

  function formatFriendlyTimestamp(ts) {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(ts));
  }

  function showToast(text) {
    const existing = document.getElementById(TOAST_ID);
    if (existing) existing.remove();
    if (toastTimer) clearTimeout(toastTimer);

    const toast = document.createElement('div');
    toast.id = TOAST_ID;
    toast.textContent = text;
    document.body.appendChild(toast);

    toastTimer = setTimeout(() => {
      toast.remove();
      toastTimer = null;
    }, 3200);
  }

  function closePopover() {
    if (activePopoverCleanup) {
      activePopoverCleanup();
      activePopoverCleanup = null;
    }
    const existing = document.getElementById(POPOVER_ID);
    if (existing) existing.remove();
  }

  /**
   * Position the floating popover near the clicked button without clipping
   * off the viewport edges.
   */
  function positionPopover(popover, anchorBtn) {
    const rect = anchorBtn.getBoundingClientRect();
    const margin = 12;
    const popWidth = popover.offsetWidth || 332;
    const popHeight = popover.offsetHeight || 390;

    let left = rect.left + rect.width / 2 - popWidth / 2;
    if (left + popWidth > window.innerWidth - margin) {
      left = window.innerWidth - popWidth - margin;
    }
    if (left < margin) {
      left = margin;
    }

    let top = rect.bottom + 8;
    if (top + popHeight > window.innerHeight - margin) {
      top = rect.top - popHeight - 8;
    }
    if (top < margin) {
      top = margin;
    }

    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  /**
   * Open the floating dark-mode scheduling popover.
   */
  function openPopover(anchorBtn, tweetData) {
    closePopover();

    const popover = document.createElement('div');
    popover.id = POPOVER_ID;
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', 'Schedule X-Remind review');

    // Header
    const header = document.createElement('div');
    header.className = 'xremind-pop-header';

    const title = document.createElement('div');
    title.className = 'xremind-pop-title';
    title.appendChild(createClockBookmarkSvg());
    const titleText = document.createElement('span');
    titleText.textContent = 'Schedule Review';
    title.appendChild(titleText);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'xremind-pop-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', closePopover);

    header.appendChild(title);
    header.appendChild(closeBtn);
    popover.appendChild(header);

    // Body
    const body = document.createElement('div');
    body.className = 'xremind-pop-body';

    // Post preview
    const preview = document.createElement('div');
    preview.className = 'xremind-preview';

    const authorLine = document.createElement('div');
    authorLine.className = 'xremind-preview-author';
    authorLine.textContent = tweetData.authorName;

    const handleSpan = document.createElement('span');
    handleSpan.className = 'xremind-preview-handle';
    handleSpan.textContent = tweetData.author;
    authorLine.appendChild(handleSpan);

    const snippetEl = document.createElement('div');
    snippetEl.className = 'xremind-preview-text';
    snippetEl.textContent = tweetData.snippet;

    preview.appendChild(authorLine);
    preview.appendChild(snippetEl);
    body.appendChild(preview);

    // Quick-schedule pills
    const quickWrap = document.createElement('div');
    const quickLabel = document.createElement('span');
    quickLabel.className = 'xremind-section-label';
    quickLabel.textContent = 'Quick Schedule';
    quickWrap.appendChild(quickLabel);

    const pillsGrid = document.createElement('div');
    pillsGrid.className = 'xremind-pills';

    const presets = [
      { key: '2h', label: 'In 2 Hours' },
      { key: 'tonight', label: 'Tonight (8 PM)' },
      { key: 'tomorrow', label: 'Tomorrow (9 AM)' },
      { key: 'weekend', label: 'This Weekend' }
    ];

    const pillButtons = [];
    for (const preset of presets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'xremind-pill';
      btn.textContent = preset.label;
      btn.dataset.preset = preset.key;
      pillButtons.push(btn);
      pillsGrid.appendChild(btn);
    }
    quickWrap.appendChild(pillsGrid);
    body.appendChild(quickWrap);

    // Custom datetime-local picker
    const customWrap = document.createElement('div');
    const customLabel = document.createElement('label');
    customLabel.className = 'xremind-section-label';
    customLabel.htmlFor = 'xremind-datetime-input';
    customLabel.textContent = 'Custom Date & Time';

    const dateInput = document.createElement('input');
    dateInput.type = 'datetime-local';
    dateInput.id = 'xremind-datetime-input';
    dateInput.className = 'xremind-input';

    // Default to "In 2 Hours"
    const defaultDate = computePresetDate('2h');
    dateInput.value = toDatetimeLocalValue(defaultDate);
    dateInput.min = toDatetimeLocalValue(new Date());
    pillButtons[0].classList.add('xremind-pill-selected');

    customWrap.appendChild(customLabel);
    customWrap.appendChild(dateInput);
    body.appendChild(customWrap);

    // Wire pill click handlers
    for (const btn of pillButtons) {
      btn.addEventListener('click', () => {
        for (const p of pillButtons) p.classList.remove('xremind-pill-selected');
        btn.classList.add('xremind-pill-selected');
        const target = computePresetDate(btn.dataset.preset);
        dateInput.value = toDatetimeLocalValue(target);
        errorEl.textContent = '';
      });
    }

    dateInput.addEventListener('input', () => {
      for (const p of pillButtons) p.classList.remove('xremind-pill-selected');
      errorEl.textContent = '';
    });

    // Optional short note field
    const noteWrap = document.createElement('div');
    const noteLabel = document.createElement('label');
    noteLabel.className = 'xremind-section-label';
    noteLabel.htmlFor = 'xremind-note-input';
    noteLabel.textContent = 'Note (optional)';

    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.id = 'xremind-note-input';
    noteInput.className = 'xremind-input';
    noteInput.maxLength = 160;
    noteInput.placeholder = 'Why am I saving this?';

    noteWrap.appendChild(noteLabel);
    noteWrap.appendChild(noteInput);
    body.appendChild(noteWrap);

    // Inline error slot
    const errorEl = document.createElement('div');
    errorEl.className = 'xremind-error';
    body.appendChild(errorEl);

    popover.appendChild(body);

    // Footer
    const footer = document.createElement('div');
    footer.className = 'xremind-pop-footer';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'xremind-btn-cancel';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.addEventListener('click', closePopover);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'xremind-btn-save';
    saveBtn.textContent = 'Save Reminder';

    const handleSave = async () => {
      const rawVal = dateInput.value;
      if (!rawVal) {
        errorEl.textContent = 'Please select a date and time.';
        return;
      }

      const remindAt = new Date(rawVal).getTime();
      if (!Number.isFinite(remindAt)) {
        errorEl.textContent = 'Invalid date/time format.';
        return;
      }

      if (remindAt <= Date.now()) {
        errorEl.textContent = 'Please choose a time in the future.';
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';

      try {
        const response = await chrome.runtime.sendMessage({
          type: 'CREATE_REMINDER',
          payload: {
            url: tweetData.url,
            author: tweetData.author,
            authorName: tweetData.authorName,
            snippet: tweetData.snippet,
            note: noteInput.value.trim(),
            remindAt
          }
        });

        if (!response || !response.ok) {
          throw new Error(response?.error || 'Could not save reminder.');
        }

        activeReminderUrls.add(tweetData.url);
        anchorBtn.classList.add('xremind-active');
        closePopover();
        showToast(`Reminder saved for ${formatFriendlyTimestamp(remindAt)}`);
      } catch (err) {
        errorEl.textContent = err.message || 'Extension error. Try reloading the page.';
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Reminder';
      }
    };

    saveBtn.addEventListener('click', handleSave);
    noteInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSave();
      }
    });

    footer.appendChild(cancelBtn);
    footer.appendChild(saveBtn);
    popover.appendChild(footer);

    // Prevent clicks inside popover from triggering X.com's tweet click navigation
    popover.addEventListener('click', (e) => e.stopPropagation());

    document.body.appendChild(popover);
    positionPopover(popover, anchorBtn);

    // Dismiss on outside click, Escape key, or window resize
    const onOutsideClick = (e) => {
      if (!popover.contains(e.target) && e.target !== anchorBtn && !anchorBtn.contains(e.target)) {
        closePopover();
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closePopover();
    };
    const onResize = () => positionPopover(popover, anchorBtn);

    setTimeout(() => {
      document.addEventListener('mousedown', onOutsideClick, true);
      document.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('resize', onResize, { passive: true });
    }, 0);

    activePopoverCleanup = () => {
      document.removeEventListener('mousedown', onOutsideClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }

  /**
   * Inject the clock-bookmark icon next to X's native Bookmark button on a tweet.
   */
  function processTweetArticle(article) {
    const bookmarkBtn = article.querySelector(
      'button[data-testid="bookmark"], button[data-testid="removeBookmark"]'
    );
    if (!bookmarkBtn) return;

    const actionBar = bookmarkBtn.closest('div[role="group"]');
    if (!actionBar) return;

    // Avoid duplicate injection inside the same action bar
    const existingBtn = actionBar.querySelector('.xremind-trigger-btn');
    if (existingBtn) {
      const tweetUrl = existingBtn.dataset.tweetUrl;
      if (tweetUrl) {
        existingBtn.classList.toggle('xremind-active', activeReminderUrls.has(tweetUrl));
      }
      return;
    }

    // Identify the direct child container of the action bar that wraps the Bookmark button
    let bookmarkContainer = bookmarkBtn;
    while (bookmarkContainer.parentElement && bookmarkContainer.parentElement !== actionBar) {
      bookmarkContainer = bookmarkContainer.parentElement;
    }

    const wrap = document.createElement('div');
    wrap.className = 'xremind-trigger-wrap';

    const triggerBtn = document.createElement('button');
    triggerBtn.type = 'button';
    triggerBtn.className = 'xremind-trigger-btn';
    triggerBtn.setAttribute('aria-label', 'Schedule review with X-Remind');
    triggerBtn.title = 'Schedule review with X-Remind';
    triggerBtn.appendChild(createClockBookmarkSvg());

    const initialData = scrapeTweetData(article);
    triggerBtn.dataset.tweetUrl = initialData.url;
    if (activeReminderUrls.has(initialData.url)) {
      triggerBtn.classList.add('xremind-active');
    }

    triggerBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const freshData = scrapeTweetData(article);
      triggerBtn.dataset.tweetUrl = freshData.url;
      openPopover(triggerBtn, freshData);
    });

    wrap.appendChild(triggerBtn);
    bookmarkContainer.insertAdjacentElement('afterend', wrap);
  }

  function scanFeed() {
    scanScheduled = false;
    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    for (const article of articles) {
      processTweetArticle(article);
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(scanFeed);
  }

  function refreshActiveHighlights() {
    const buttons = document.querySelectorAll('.xremind-trigger-btn');
    for (const btn of buttons) {
      const url = btn.dataset.tweetUrl;
      if (url) {
        btn.classList.toggle('xremind-active', activeReminderUrls.has(url));
      }
    }
  }

  async function syncActiveReminderUrls() {
    try {
      const result = await chrome.storage.local.get(STORAGE_KEY);
      const list = Array.isArray(result[STORAGE_KEY]) ? result[STORAGE_KEY] : [];
      activeReminderUrls = new Set(
        list.filter((r) => r.status !== 'done').map((r) => r.url)
      );
      refreshActiveHighlights();
    } catch (_) {
      // Ignore if context is invalidated during extension reload
    }
  }

  // Keep highlights synced when reminders are created/completed/deleted from popup or background
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[STORAGE_KEY]) {
      const list = Array.isArray(changes[STORAGE_KEY].newValue)
        ? changes[STORAGE_KEY].newValue
        : [];
      activeReminderUrls = new Set(
        list.filter((r) => r.status !== 'done').map((r) => r.url)
      );
      refreshActiveHighlights();
    }
  });

  // Observe X's infinite scroll and SPA navigation
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.addedNodes && mutation.addedNodes.length > 0) {
        scheduleScan();
        break;
      }
    }
  });

  syncActiveReminderUrls().then(() => {
    scanFeed();
    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  });
})();