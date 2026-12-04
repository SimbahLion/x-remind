# X-Remind

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-1d9bf0?style=flat-square)
![Privacy](https://img.shields.io/badge/Storage-100%25%20Local-00ba7c?style=flat-square)
![Dependencies](https://img.shields.io/badge/Dependencies-Zero-2f3336?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

**X-Remind** is a lightweight, privacy-first Chrome Extension (Manifest V3) that turns X.com bookmarks into scheduled reminders. Instead of letting saved threads disappear into a bookmark graveyard, X-Remind lets you pick an exact review date and time right from your feed and triggers a browser notification when it is time to read them.

---
Chrome extension:
https://chromewebstore.google.com/detail/lgeclebdofdimepfapjhhjagmflpojjc?utm_source=item-share-cb

## Features

- **Native In-Feed Integration:** Injects a clock-bookmark icon directly beside X's native Bookmark button on every post (`article[data-testid="tweet"]`), handling infinite scroll cleanly with a `MutationObserver` and zero duplicate buttons.
- **Dark-Mode Scheduling Popover:** Matches X.com's native dark UI (`#000000`, `#2f3336`, `#1d9bf0`) with:
  - One-click presets: **In 2 Hours**, **Tonight (8 PM)**, **Tomorrow (9 AM)**, and **This Weekend**.
  - Custom `<input type="datetime-local">` picker.
  - Optional personal note field (*"Why am I saving this?"*).
- **Automatic Context Capture:** Scrapes the post URL, author display name, `@handle`, and the first 140 characters of text when you save a reminder.
- **Browser Alarms & Actionable Notifications:** Powered by `chrome.alarms` and `chrome.notifications`. When a reminder comes due, the notification displays the author, your note, and snippet with two direct actions:
  - **Open Post:** Opens the post in a new tab and marks it completed.
  - **Snooze 1 Hour:** Reschedules the alarm for 60 minutes later.
- **Toolbar Dashboard:** A 380px dark-mode popup featuring:
  - **Due**, **Upcoming**, and **Completed** tabs with live counts and relative countdowns.
  - Real-time search across keywords, `@handles`, display names, and notes.
  - Per-card quick actions: **Open**, **Snooze +1h**, **Reschedule**, and **Delete**.
  - Dynamic toolbar badge displaying the number of due/unreviewed posts.
- **Zero External Assets or Build Step:** Pure Vanilla JavaScript, HTML, and CSS. Toolbar and notification icons are rendered dynamically via `OffscreenCanvas`.

---

## Privacy & Security

X-Remind is built to run **100% locally** inside your browser:

- **No External Requests:** Makes zero network calls, uses no analytics or telemetry, and never communicates with third-party servers.
- **Local Storage Only:** All saved reminders remain on your device in `chrome.storage.local`.
- **XSS-Safe Rendering:** Scraped post content and notes are strictly rendered using DOM APIs (`textContent` and `createElement`), never `innerHTML`.
- **Scoped Permissions:**
  - `storage` — Persist reminders locally.
  - `alarms` — Schedule background wake-ups reliably across browser sessions.
  - `notifications` — Display desktop alerts with quick action buttons.
  - `https://x.com/*` — Inject the in-feed reminder button and read post metadata only on X.com.

---

## Installation (Developer Mode)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/SimbahLion/x-remind.git
   ```
2. Open Google Chrome and navigate to `chrome://extensions`.
3. Toggle **Developer mode** ON in the top-right corner.
4. Click **Load unpacked** and select the `x-remind` project folder.
5. Pin **X-Remind** to your Chrome toolbar from the Extensions menu and refresh `https://x.com`.

---

## Usage

1. Browse `https://x.com` as usual.
2. Click the **clock-bookmark icon** next to the native Bookmark button under any post.
3. Choose a quick-schedule preset or pick a custom date and time, add an optional note, and click **Save Reminder**.
4. When the scheduled time arrives, click **Open Post** or **Snooze 1 Hour** directly from the Chrome notification—or click the **X-Remind** toolbar icon anytime to search, reschedule, or clear your queue.

---

## Project Structure

```text
x-remind/
├── manifest.json     # Manifest V3 configuration and permissions
├── background.js     # Service worker: storage queue, alarms, notifications, badge, dynamic icons
├── content.js        # MutationObserver injector, tweet scraper, and floating popover UI
├── content.css       # In-feed button, dark-mode popover, and toast styles
├── popup.html        # Toolbar dashboard layout
├── popup.css         # 380px dark-mode dashboard styles
└── popup.js          # Dashboard state, filtering, countdowns, and inline rescheduling
```

---

## License

Distributed under the MIT License. See `LICENSE` for more information.
