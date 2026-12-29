# Kitab's tests

Each `v*.js` file opens Kitab's real web pages (`assets/`) in Chromium, with stand-in answers in place of the
libraries and of the Android side (`window.Android`), and checks one feature from a reader's point of view.
Every check prints `PASS` or `FAIL` with a plain sentence saying what it means.

## Run them

```
tests/run.sh            # all
tests/run.sh v55 v58    # some
```

You need Node, Python 3, Playwright with Chromium (`npm i -g playwright && npx playwright install chromium`), and
the store (`mrboora04/kitab-sources`) checked out next to this repository, or its path in `KITAB_SOURCES`.
Screenshots go to `tests/shots/` (not kept in git).

## What they cover

| Test | Feature |
|---|---|
| v49 | Wikisource search: whole works only, titles that match |
| v50 | Search all libraries: one row per library, Try again, Has results |
| v51 | Languages chosen once (several), language shelves |
| v52 | Catalogs list only books Kitab can read; "Find it in other libraries" |
| v53 | Sharp catalog covers, no repeated books on Load more |
| v54 | Unglue.it: its own lists, search |
| v55 | Browse tabs: Shelves and Sources, grouped by language, pins, status dots |
| v56 | The Anarchist Library |
| v57 | Open Book Publishers (a list the store builds) |
| v58 | LibreTexts, punctum books, Wellcome Collection |
| v59 | UI audit: contrast, tap size of ⋮, switch colour, 30% larger text |
| v67 | Text only while a scanned PDF is still scanning: stays on your page (paged, scroll, text cover) |
| v68 | The background scan starts at once, follows a jump, waits while you touch; rough page first after a jump |
| v69 | Printed page numbers: "p. 106 (133 of 232)" from page labels or from the scanned numbers |
| v70 | One menu over selected words (colours, Look up, Note, Copy, Share) |
| v71 | Browse › Sources on one page: + to add, languages, swipe between Shelves and Sources |
| v72 | More formats: FB2 (and in a zip), CBZ comics, HTML (made safe), Markdown |
| v73 | Pinch and double-tap zoom (PDF, comics, scans), More › Privacy and Credits, shelf tag rules |

Add a test with each change, named after the next number, and keep `fixtures/` for saved pages from real sites.
