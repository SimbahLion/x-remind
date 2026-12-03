# Privacy Policy for X-Remind

**Last updated:** December 3, 2026

X-Remind ("the Extension") is a local-only Chrome extension that lets you bookmark posts on `x.com` with a scheduled review date, time, and browser notification. Your privacy is fundamental to how X-Remind is built: **all data stays exclusively on your device.**

## 1. Information the Extension Handles

X-Remind only processes and stores data when you explicitly click the X-Remind button on a post on `x.com` and choose to save a reminder. The following information is saved locally on your browser using `chrome.storage.local`:

- **Post Metadata:** The post URL, author display name, author `@handle`, and up to the first 140 characters of the post text.
- **User Input:** Your chosen reminder date/time, reminder status (`upcoming`, `due`, or `done`), and any optional personal note you write.

X-Remind does **not** collect personal identification information, account credentials, browsing history outside of posts you actively save, IP addresses, analytics, or telemetry.

## 2. How Data Is Stored and Used

- **100% Local Storage:** All saved reminders are stored strictly on your local device inside Chrome's `chrome.storage.local` storage area.
- **No External Transmission:** X-Remind makes zero network requests to external servers, APIs, or third-party services.
- **Purpose:** Stored data is used solely to display your reminders in the extension's toolbar dashboard, highlight saved posts on `x.com`, update the due-count badge, and trigger scheduled browser notifications.

## 3. Permissions Used

X-Remind requests only the minimum browser permissions required to function:

- **`storage`:** Saves and retrieves your scheduled reminders locally on your device.
- **`alarms`:** Schedules reliable background timers so reminders fire at your selected date and time, even after browser restarts.
- **`notifications`:** Displays desktop reminder alerts with "Open Post" and "Snooze 1 Hour" action buttons.
- **Host access (`https://x.com/*`):** Injects the clock-bookmark button next to X's native Bookmark button and reads post metadata only on `x.com` when you save a reminder.

## 4. Data Sharing & Limited Use Disclosure

X-Remind does **not** sell, rent, transfer, or share any user data with third parties, advertisers, or data brokers. Data is never used for advertising, profiling, or creditworthiness/lending determinations.

X-Remind's handling of information received from Chrome APIs strictly adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## 5. Data Retention & Deletion

You have full control over your data at all times:

- **Delete individual reminders:** Click **Delete** on any card inside the X-Remind toolbar popup.
- **Delete all data:** Uninstalling the X-Remind extension from Chrome permanently deletes all locally stored reminders from `chrome.storage.local`.

## 6. Changes to This Privacy Policy

If X-Remind's data practices ever change in a future update, this policy will be updated with a revised "Last updated" date before the update is published.

## 7. Contact

If you have questions about this Privacy Policy or X-Remind, contact the developer at:

- **GitHub Issues:** `https://github.com/SimbahLion/x-remind/issues`
