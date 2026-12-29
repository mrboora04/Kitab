# Kitab Privacy

Last updated: December 29, 2026. Applies to Kitab 1.55. A short version of this page is in the app, under More › Privacy › What Kitab sends, and to whom.

Kitab is built so your reading stays yours. This page says plainly what
stays on your phone, what leaves it, and who can see what leaves.

## The short version

- **No account.** Kitab never asks who you are.
- **No ads, no analytics, no trackers, no crash reporting.** Nothing in
  Kitab measures you.
- **No developer server.** The developer runs no backend and receives
  nothing from the app — no library, no history, no usage data.
- **Your reading data stays on your phone**: books, reading positions,
  highlights, notes, history, settings, and scanned (OCR) text.
- The only things that leave your phone are the requests you make:
  searching and downloading books, looking up a word, and checking for
  app updates and new book sources. Details below.

## What stays on your phone

- Your library, reading progress, bookmarks, highlights, notes, history,
  sources you added, and settings are stored only in Kitab's private
  storage on your device.
- Kitab's data is **excluded from Android device backups**
  (`allowBackup=false`), so it is not copied to a cloud backup.
- **Scanning a book into text (OCR) happens entirely on your phone.**
  The scanning engine and its language data are bundled in the app;
  page images and scanned text are never uploaded.
- Book pages are protected from screenshots and screen recording by
  default (you can switch this off in More).
- Listening (text-to-speech) uses your phone's own speech engine.
- You can export your reading data (positions, highlights, history,
  sources, settings) to a file you choose, and import it back, under
  **More → Your reading data**. Book files are not in the export.
  Nothing is exported unless you ask.

## What leaves your phone, and who sees it

Kitab has no server of its own, so when it needs something from the
internet it talks **directly** to the website that has it. Like any
app or browser making a request, that website can see your IP address
and the time of the request, and it knows what was asked for. Kitab
adds no account, identifier, or tracking token to these requests.

1. **Browsing, searching, and downloading books.** Requests go directly
   to the source you are using (for example Open Library, Internet
   Archive, Wikisource, or a source you added). That source sees your
   search words and which book you download. **Searching all sources at
   once sends your search words to each of those sources** — if you
   would rather only one site sees a search, search inside a single
   source instead. Cover images are loaded from the sources too.
2. **Looking up a word.** When you tap *Look up*, the word or name you
   selected is sent to Wiktionary and Wikipedia (Wikimedia) to fetch
   its meaning. Nothing else from the book is sent.
3. **Book sources list.** Kitab fetches the list of available sources
   from GitHub (`raw.githubusercontent.com`, the kitab-sources
   repository). GitHub can see that a device at your IP address
   fetched the list, and when.
4. **App updates.** About every 6 hours, and when you tap *Check for
   updates*, Kitab fetches a small update file from GitHub, and
   downloads the new app from GitHub if you choose to update. GitHub
   can see the fetch and download, as above. The downloaded app is
   checked against a published SHA-256 fingerprint before Android
   installs it, and Android always asks you first.

Each of those websites has its own privacy policy and its own rules
for how long it keeps server logs. Kitab cannot control that, and this
page does not speak for them.

## Permissions

Kitab asks for two permissions only:

- **Internet** — for the requests above.
- **Install apps** — only so Kitab can hand a newer version of itself
  to Android's installer when you tap Update. Android still asks you
  to confirm every install.

No location, contacts, camera, microphone, or storage permission.

## Deleting your data

- Delete a book or clear items inside Kitab to remove them from the
  app.
- **Clearing Kitab's storage in Android Settings, or uninstalling
  Kitab, deletes everything Kitab stored on your phone** — library,
  progress, highlights, history, and settings. There is no copy
  anywhere else to delete, because none was ever made. Export first
  (More → Your reading data) if you want to keep your reading data.
- Requests already made to a book source, Wikipedia/Wiktionary, or
  GitHub live in those sites' server logs under their own policies;
  Kitab holds no copy of them.

## Children

Kitab collects no personal data from anyone, including children, and
has no account, chat, or user-to-user features.

## Changes and contact

If a future version changes any of this, this file will be updated in
the same release, with the date at the top changed. Questions:
open an issue at https://github.com/mrboora04/Kitab/issues
