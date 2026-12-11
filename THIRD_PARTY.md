# Libraries inside Kitab

Kitab has no package manager: these files are copied into `assets/lib/` as they are. This file is the record of what
each one is, so an update is deliberate and a local change is never lost. Identified by comparing each file, byte for
byte, with the package published on npm (2026-12-11).

| File(s) | Library | Version | Licence | Changed by Kitab? |
|---|---|---|---|---|
| `epub.min.js` | [epub.js](https://github.com/futurepress/epub.js) (npm `epubjs`) | 0.3.93 | BSD-2-Clause (`LICENSE.epubjs`) | **Yes**, see below |
| `jszip.min.js` | [JSZip](https://stuk.github.io/jszip/) (npm `jszip`, `dist/`) | 3.10.1 | MIT or GPLv3 (`LICENSE.jszip.md`) | No |
| `pdf.min.js`, `pdf.worker.min.js`, `cmaps/`, `standard_fonts/` | [PDF.js](https://mozilla.github.io/pdf.js/) (npm `pdfjs-dist`, **`legacy/build/`**, for older Android WebViews) | 3.11.174 | Apache-2.0 (`LICENSE.pdfjs`) | No (see the security note) |
| `ocr/tesseract.min.js`, `ocr/worker.min.js` | [Tesseract.js](https://github.com/naptha/tesseract.js) (npm `tesseract.js`, `dist/`) | 5.1.1 | Apache-2.0 (`ocr/LICENSE.tesseractjs`) | No |
| `ocr/tesseract-core-lstm.wasm.js`, `ocr/tesseract-core-simd-lstm.wasm.js` | [Tesseract.js core](https://github.com/naptha/tesseract.js-core) (npm `tesseract.js-core`) | 5.1.1 | Apache-2.0 (`ocr/LICENSE.tesseract-core`) | No |
| `ocr/eng.traineddata.gz` | English text model for Tesseract (tessdata) | not recorded | Apache-2.0 | No |
| `ocr/words.txt` | English word list (SCOWL) | not recorded | SCOWL licence (`ocr/LICENSE.wordlist-scowl`) | No |

## Kitab's change to epub.js

`epub.min.js`, in `Spine.unpack`: spine items that point at no manifest item are skipped.

```js
// was:   this.items = t.spine,
this.items = t.spine.filter(x => x.href || t.manifest[x.idref]),
```

Some EPUBs (the Internet Archive's for scanned books) list a page, often `cover`, that is not in the file; epub.js
crashed on it and the book stayed on "Opening…" for ever (Kitab 1.34). **Updating epub.js: apply this again**, or check
that the new version handles it (test: an EPUB whose spine names a missing item).

## Security note on PDF.js 3.11.174

This version has CVE-2024-4367 (a crafted font can run code). Kitab sets `isEvalSupported: false` when it opens a PDF,
which is the fix Mozilla recommends for this version. Upgrading to PDF.js 4.2.67 or later removes the cause; it is on
the before-release list.

## Checksums (SHA-256)

```
a0245b5fa4030abe10d319a59d05b53de0373f58d73fd656b2bf46d003d6c583  assets/lib/epub.min.js   (with Kitab's change; 0.3.93 as published: 06eae15745107b4a…)
acc7e41455a80765b5fd9c7ee1b8078a6d160bbbca455aeae854de65c947d59e  assets/lib/jszip.min.js
978fd1b2d134a98e98966186a97777bebf87d8e770dadab1ece3687e21a5aa6c  assets/lib/pdf.min.js
38cde5311957b86bc3669f93e7d2566de333a90055ed6635bef60d9bf00e96f2  assets/lib/pdf.worker.min.js
a8e29918d098b2b06e1012bdaeffb4aec0445c5d5654709023e0bd1f442a80e8  assets/lib/ocr/tesseract.min.js
aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc  assets/lib/ocr/worker.min.js
8f04aa0cc81e7bde33f80e92fa01a7a665f0b4884d098acf5de9c7104a11dfaa  assets/lib/ocr/tesseract-core-lstm.wasm.js
ce20eda9533cbed1e6c2b4276fbae1e0adc61b6754b5513084be601787b457cf  assets/lib/ocr/tesseract-core-simd-lstm.wasm.js
45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91  assets/lib/ocr/eng.traineddata.gz
7b85d9fcd0fff1f37e513ae51a0633fde330bd501be7232708c37c600e25024b  assets/lib/ocr/words.txt
```

`cmaps/` (169 files) and `standard_fonts/` (16 files) are the same as in `pdfjs-dist` 3.11.174.

To check that nothing changed without this file being updated:
`grep -E '^[0-9a-f]{64}  assets/' THIRD_PARTY.md | awk '{print $1"  "$2}' | sha256sum -c`
