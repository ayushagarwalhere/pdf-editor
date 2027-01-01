# Shoshin | Product and engineering brief

**Decision** — Keep the free, browser-based workspace. Make opening, checking and saving a document reliable on an ordinary phone before expanding the catalogue. A user should be able to tell which file is open, what will change and how to recover if the result is wrong.

**Audience** — People combining, reducing or signing documents, and Indian applicants preparing photos, signatures and certificates for upload portals. These tasks often involve private files, precise limits and deadlines. The strongest reason to choose Shoshin is the combination of local processing, a visible original and application-specific checks.

**Product benchmark** — The user named iLovePDF as the reference for tool discovery. Shoshin groups common jobs with plain labels, filters and search. Users can also open a file before choosing a job. The competitive test is whether a first-time user can finish a real task accurately and confidently. Tool count alone is a poor indicator.

## A file's journey

| Stage | Implementation and rationale | Boundary |
| --- | --- | --- |
| Arrival | [index.html](index.html) supplies semantic markup, [workspace.css](workspace.css) uses Grid and Flexbox, and [app.js](app.js) wires native controls. Static assets work without a build server. The welcome cat and paper plane disappear when a document opens. | The 21 guide directories are separate HTML entry points. Keep guide text, icons, deep links and the app synchronized. |
| Discovery | A catalogue renders 28 buttons. Category and word matching run locally. The slash shortcut focuses search. The tool query parameter supports direct links without putting filenames in URLs. | Search is literal with a few synonyms. No remote search or account is necessary. |
| Choose or drop | The browser File API provides references to the selection. Type and extension checks prevent obvious mismatches. Compatible tools reuse the originals. File name, size and last-modified time screen repeat additions. | These checks cannot prove validity or uniqueness. Parsing still needs error handling. Switching tools discards that tool's working edits after confirmation when tracked changes exist. |
| Inspect | [preview.js](preview.js) opens one selected PDF with PDF.js 3.11.174, lays out every page in a vertical scroll and draws only pages near the view, at CSS width × devicePixelRatio (capped at 16 MP per page). Zoom, resizing and the panel splitter redraw rather than stretch. It cancels stale draws and frees offscreen canvases. An image uses a temporary object URL. | The original preview is not a prediction of the exported result. Password-protected files need a known password. Dedicated editors render their own surfaces. |
| Configure | Plain JavaScript builds controls and an explanation of the output. The user can check the page while changing the settings. Browser memory holds originals and edits. | Reloading loses the session. Opening the downloaded copy is currently necessary to chain edits. |
| Run and save | PDF and image routines run in the tab. A busy state blocks conflicting changes during export. Blob URLs and download links hand copies to the browser. OCR and comparison put text in the interface. | A download request does not prove a successful disk write. Large files can exhaust memory. Many processing loops still use the main thread. |
| Return offline | [sw.js](sw.js) caches the workspace and versioned libraries. App assets use network-first lookup. Vendor assets use cache-first. Self-hosting keeps dependencies under site control. | A successful first load and available cache space are required. OCR language assets need to be fetched first. A service worker is not document storage. |

## How each tool works

PDF.js reads page appearance, text and annotations. The Cantoo fork of pdf-lib 2.11.1 creates and modifies PDF files. This split lets the app retain native PDF content when possible and use pixels where visual changes require them. [imaging.js](imaging.js) contains reusable image and ZIP routines. See the [vendor inventory](vendor/README.md) for package sources and licenses.

| Tool | Approach and reason | What users need to know |
| --- | --- | --- |
| Merge PDFs | Copy pages with pdf-lib in the order shown in the page grid, grouped by file. Avoids re-encoding every page. | Check bookmarks, forms and signatures. Whole-document features can change. |
| Split PDF | Copy the ticked pages into one PDF, or cut at chosen points (or every page) into PDFs packed in a ZIP. | A ZIP cannot be applied to the workspace document. |
| Remove pages | Copy every page not marked removed in the grid or the typed range. | Check the surviving page count before submission. |
| Organize pages | A thumbnail grid ([pagetools.js](pagetools.js)) with drag, keyboard moves, rotate, delete, duplicate and blank pages; the typed order follows it. pdf-lib copies pages in the shown order and rotation. | Duplicated pages copy their resources, so the file grows. |
| Add watermark | Draw Helvetica text or an embedded image with pdf-lib, optionally moved beneath the page content stream. | Text outside WinAnsi becomes an image. Below-content marks hide behind opaque artwork. |
| Add page numbers | Draw Helvetica text per page at one of six spots, mapped through each page's rotation and crop box. | Latin characters only. Existing numbers are not detected. |
| Protect PDF | pdf-lib (Cantoo) AES-256 (V5 R6) encryption with user and owner passwords and permission bits. | Lost passwords cannot be recovered; permission bits rely on the reader. |
| Compress PDF | Re-encode image XObjects as JPEG at 150, 100 or 72 dpi (assuming each is drawn no larger than its page) and save with object streams, dropping unreachable objects. With a target, try stronger levels, then render pages at successively lower scales and JPEG qualities. Never offer a larger download. | Only the page-image fallback loses selectable text, links and fields. Lower quality can make fine print unreadable. KB uses 1,000 bytes. |
| Unlock PDF | Use the supplied password in pdf-lib and copy pages to a new document. | Store the resulting unprotected copy carefully. Original signatures and interactive features may be lost. |
| Fill PDF form | PDF.js maps widget annotations to positioned HTML inputs. pdf-lib writes answers and extra notes. Users can add text to a flat form. | Unsupported widgets, calculated totals, rotated pages, non-Latin text and existing digital signatures need careful checking. |
| Edit PDF text | Select mixed-font paragraphs, map original styles onto replacements, flow following body text down in the same column and add continuation pages. Native PDF previews and undo/redo preserve reviewability. Bounded replacement remains available. | Requires original-font glyphs and supported encodings. One flowing paragraph per source page at a time. Graphics/widgets stay anchored; headers/footers, counters and internal destination coordinates are not regenerated. Complex/clipped/reusable text objects remain guarded. OCR does not make a scan editable here. |
| Add a signature | Map a click to page coordinates. Embed typed text or a cleaned image of dark ink. A canvas handles names outside the built-in font. | A visible mark on the chosen page has no certificate or identity verification. |
| Redact a PDF | Draw black rectangles on rendered pages. Replace only the marked pages with 220 dpi images, remove their annotations and form fields and the tagged structure, and drop every unreachable object so the old page content is not in the file. Other pages are kept as they are. | Independently verify exported pixels, page geometry and absent source objects before relying on it for sensitive releases. |
| PDF pages to images | PDF.js renders pages to PNG for easy reuse. | The browser may block multiple downloads. Package batches in one ZIP next. |
| Images to PDF | Embed PNGs or decode and draw other photos with camera orientation applied, then create a page per image. | Check order, image quality and output size. |
| Scan to PDF | Find paper corners on a contrasting background, allow manual correction, straighten, even out shadows and place on A4 pages. | Weak edges can fool detection. The result is an image PDF. |
| Resize passport photo | Crop or add borders in Canvas, optionally clean ink or add a name strip, then tune JPEG size. JPEG comment blocks can fill a minimum byte count. | Padding adds bytes without adding detail. Show this explicitly and verify portal acceptance. |
| HEIC to JPG | Prefer native image decoding. Load heic-to 1.6.7 only when needed, then encode a JPEG. | Decoding may be expensive on mobile. Do not promise preserved metadata. |
| Extract PDF text | Render pages and use Tesseract.js 5.1.1 in a worker with English, Hindi or both. Local recognition avoids sending scans away. Searchable PDF lays Tesseract's text-only PDF over each scanned page. | Users should check names, dates and numbers against the image. |
| Compare documents | Compare PDF.js text strings. Empty extraction is reported separately to avoid a false match between scans. | Equal text does not imply equal layout or images. Whitespace and extraction order can cause differences. |
| Convert (Word, Excel, PowerPoint) | [convert.js](convert.js) unzips Office files with the browser's DecompressionStream and writes OOXML by hand. PDF input is read with PDF.js text positions (lines, paragraphs, columns); Office input is laid out again with pdf-lib in the standard fonts and previewed. | Layout is rebuilt, not copied: headers, footers, charts, SmartArt, themes and exact fonts are skipped or approximated. Other scripts become pictures with a note, never "?". |
| Form Pack | [forms.js](forms.js) describes official sources, dates, required files, dimensions and size bands. Name-based guesses can be corrected. Validate, resize or compress, then write a named ZIP without recompressing JPGs and PDFs. | Presets include UPSC, JEE Main 2027, PAN and passport tasks. Some checks remain manual. A passing check cannot guarantee portal approval. |

## Release plan

Priorities below are recommendations. They separate launch gates from growth work. The redesign addresses initial selection and tool discovery. It does not establish production readiness.

### P0 — Before recommending Shoshin for important documents

**Implementation update, 1 January 2027.** [Release checks](RELEASE.md) cover document geometry, browser-side privacy, offline use and active presets. The app adds review before direct redaction, signature, text edit, compression and flattened annotation downloads, keyboard placement and cooperative cancellation. The table below records acceptance criteria. Physical devices, screen readers, infrastructure settings and hosted rollback still need explicit verification.

| Owner | Work | Exit check |
| --- | --- | --- |
| PDF engineering and QA | Establish a fixture library for rotated and cropped pages, multilingual names, scans, transparency, forms, locked, malformed and large documents. Include actual marked redaction cases and signature placement. | Open every output with an independent reader. Assert content, page count, coordinates and visual differences. Verify covered data cannot be extracted. Block unsupported edits with actionable messages. |
| Frontend and performance | Limit decoded pixels and simultaneous pages across all editors. Release PDF workers and object URLs on replacement. Move CPU-heavy work to workers where practical. Add cancel, stage progress, retry and memory-limit messages. | On a representative low-memory Android device and iPhone, complete or safely decline a large job. Switching, cancellation and repeated runs leave no stale preview or wrong-file export. |
| Product design and accessibility | Review the result before saving for irreversible transformations. Provide undo for redaction and edits, keyboard alternatives to pointer placement, a text alternative to canvas and accessible progress. | Complete open, change, review and save using touch, keyboard and a screen reader. Check zoom and long filenames in Safari, Chrome, Firefox and Edge. |
| Security and privacy | Review dependency versions, notices and distribution obligations. Establish update ownership. Restrict resource origins and test document parsing with untrusted inputs. Document exactly what is cached, transmitted and logged. | Inspect network traffic across all workflows, including failures. No file content, filenames, passwords or extracted text in requests or telemetry. Test offline updates and cache cleanup. |
| Release engineering | Vercel serves the canonical deployment. The previous Pages workflow now runs release checks. Confirm the production host, root paths, canonical URLs and rollback procedure. Run checks in CI before production deployment. | A clean checkout passes automated tests with fixed dependency versions and local licensed fixtures. Staging deep links, service worker upgrades, offline use and rollback pass. |
| Form content owner | Recheck each notice and date before the next application cycle. Mark inferred defaults and manual checks visibly. | Every active rule links to its source and has a review owner, expiry policy and boundary tests. Retire outdated presets. |

### P1 — Make repeat work faster

1. Done: a page grid with drag, keyboard reordering, removal and page ranges for merge, split, remove and organize.
2. Keep the output in memory for “Use this result” and provide an explicit download-again action. Make original and result distinguishable. Offer a ZIP for multi-page images.
3. Use native text extraction before OCR when appropriate. Show meaningful differences in Compare. Add Hindi interface copy and test mixed-script rendering.
4. Split the large app controller into a tool registry, session state, renderer adapters and export jobs. Keep the current static delivery while these boundaries are established.
5. Align the guide pages with the workspace. Add practical examples, size limits, troubleshooting, privacy, accessibility and support pages.

### P2 — Validate expansion

Run observed usability sessions with students and office users. Ask them to combine two PDFs, prepare a form photo and reduce a scan to a target. Record completion, time to first preview, failed exports and recovery without collecting document contents. Establish a baseline before setting conversion targets. Use opt-in diagnostics with coarse error codes only.

Consider a backend only for a validated service such as cross-device storage or shared review. Specify retention, access control, deletion, cost and consent before changing the local-processing promise. No account system or framework migration is required for the current workspace.

## Verification and remaining uncertainty

[tests/smoke.py](tests/smoke.py) drives Chromium through Playwright. It creates fixtures, checks downloads with PyMuPDF and Pillow, and exercises offline use. The HEIC fixture is generated locally and included in tests/. See [README](README.md) for setup. Browser emulation and a homepage performance audit are useful regression checks. They do not establish real-device memory limits, document fidelity across arbitrary files, privacy compliance or end-to-end accessibility.

