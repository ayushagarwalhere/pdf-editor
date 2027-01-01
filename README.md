# Shoshin

Free, responsive PDF and image tools hosted as a static site on Vercel. The app has no accounts, database, or file upload service. Processing happens in the visitor's browser.

See the [product and engineering brief](PROJECT-BRIEF.md) for the technology behind each tool, current limitations and release priorities.

Open a PDF or image to preview it before choosing a tool. The preview shows every page in one vertical scroll at fit width, drawn sharp for the screen's pixel density and redrawn when you zoom (Ctrl+plus/minus, Ctrl+0, or pinch on a trackpad). Drag the bar between the document and the tool panel to resize it, or hide the panel. Several documents can be open as tabs; each keeps its own versions, and switching tabs saves pending edits the same way switching tools does. Ctrl+K finds any tool, Ctrl+O opens a file, and files can be dropped anywhere on the page. Use the file selector for batches, or search and filter the directory. Pending document edits save automatically when switching to a compatible tool. If saving fails, the current editor and draft stay open with an explanation. **Apply to document** saves immediately; **Undo** and **Redo** restore document versions; **Download current** saves the current version. Selecting an incompatible tool or starting over still requires confirmation to clear the selection.

The **Edit PDF text** workspace ([edit-workspace.js](edit-workspace.js)) shows every page in one scroll, drawn at the screen's pixel density and redrawn on zoom (fit width, 50–400%). Click any text to edit it in place: Enter saves, Shift+Enter adds a line, Escape cancels and clicking away saves. The toolbar adds **Add text** (new text boxes in Helvetica, Times or Courier with size, color, bold, italic and alignment; drag to move, drag the edge to change width), **White-out** (covers an area visually; the text underneath stays in the file, so use Redact for sensitive content), **Find** (Ctrl+F, match count, next/previous, Replace and Replace all), Undo/Redo and page navigation. Existing text can be deleted, or moved with its drag handle or Alt+arrow keys while keeping its original font. When the original font cannot take a change, the draft is kept and the editor offers to replace that text with a new standard-font text box. Every action has a keyboard path: Tab to a text block, Delete removes it; arrows move a selected box or white-out, Alt+arrows resize; choosing Add text or White-out from the keyboard places one on the current page.

PDF text replacement retains the original font resources, text size and color, links and form fields, and keeps text selectable. Matching adjacent runs across Tj/TJ and quote-style operators can be edited together. **Select whole paragraph** includes mixed fonts and styles across nearby lines. Unchanged words keep their original styles; replaced words inherit the removed span's style where it can be matched, and inserted words inherit the preceding style. The native PDF preview shows the actual export result.

With **Move following text and allow continuation pages** enabled, longer paragraphs wrap within an inferred or user-specified column, push following body text in that column down, and insert continuation pages before the next original page. Original fonts, sizes, colors, text spacing and first-line indentation are retained. Continuation pages use the same page size, rotation and font resources. Native link hit areas follow the moved text. Continuation pages appear in the page scroll, labelled with the page they continue; Undo/Redo restores the original or expanded document.

Flow one paragraph per source page at a time. Graphics and form fields remain anchored and text flows around them. Continuation pages do not automatically reproduce letterheads, background artwork, headers/footers or recalculate printed page numbers and internal destination coordinates. Paragraph boundaries are inferred from geometry, so review the paragraph selection before editing. Clipped, rotated, patterned-color, contextual-shaping scripts and other complex layouts can be rejected with the draft retained. Text overlapping anchored artwork is guarded. With flow disabled, bounded replacement retains the previous collision-blocking behavior. Text size is never reduced to fit.

Standard WinAnsi fonts and embedded fonts with supported ToUnicode/Identity-H mappings are supported. Replacements cannot introduce glyphs absent from the original font. Reusable Form XObjects, inline images, accessibility text overrides, vertical fonts and unsupported encodings remain limited and fail explicitly without flattening or substituting a font. Collision checks are conservative; large backgrounds or complex graphics can prevent reflow even where a human might choose to place text.

New text boxes use the standard PDF fonts, so they stay selectable but only accept WinAnsi (Latin) characters; other scripts fail explicitly. Moved blocks and several edits on one page use bounded replacement (no downstream flow) and keep the collision guards; links do not move with moved text. Text boxes cannot yet be added to rotated pages or continuation pages.

Text replacements appear immediately on the PDF preview and have their own Undo/Redo history. The workspace retains up to 20 document versions and 80 text edit steps in memory; Start over or closing the tab clears them. Undoing a redaction restores sensitive original content inside the tab, so clear the workspace when finished.

## Tools

**Form Pack** checks every file for an exam or ID form, fixes what it can and downloads one named ZIP. **Scan to PDF** turns phone photos into straight, clean A4 pages. The photo tool has presets for SSC, UPSC, NEET, JEE, IBPS, PAN and passport files.

Fill PDF form fields or type anywhere on a page, unlock PDFs with a known password and preview the unlocked copy in the browser, protect a PDF with an AES-256 password and print, copy and edit permissions, add a text or image watermark, add page numbers, merge and split PDFs, remove, reorder and rotate pages, compress a PDF to a target size in KB, convert JPG/PNG/WebP/HEIC images to PDF, render PDF pages as PNGs, add typed signature text, flatten marked redactions, resize photos to exact pixels under a KB limit, convert HEIC and other images to JPG, OCR pages in English or Hindi as text or as a searchable PDF, and compare selectable PDF text.

**Organize pages**, **Remove pages**, **Split PDF** and **Merge PDFs** share one page grid ([pagetools.js](pagetools.js)). Thumbnails are drawn lazily by PDF.js at the screen's pixel density. Drag pages with a mouse or touch (press and hold), or select one and press Alt+arrow keys; click, Shift-click and Ctrl-click select several. The toolbar rotates, deletes or restores, duplicates and inserts blank pages, and a slider sets the thumbnail size. Merge groups pages by file: drag pages between files and move whole files with their arrows. Split keeps the ticked pages as one PDF, or cuts at points you click between pages (or every page) into a ZIP. The typed page fields stay as the keyboard and screen-reader alternative and follow the grid both ways. Output copies pages in exactly the order and rotation shown.

**Add watermark** draws text (Helvetica, selectable) or a PNG/JPG image with size, colour, opacity, rotation, one of nine positions or a tile, a page range, and above or below the content, previewed on the pages. **Add page numbers** prints `1`, `Page 1 of N`, `1/N` or a `{n}`/`{total}` template in one of six positions with margin, size, start number, page range and skip-first-page, also previewed. **Protect PDF** encrypts with AES-256 (pdf-lib's strongest option) using an open password, an optional owner password and print/copy/edit permissions; restrictions without an owner password are locked with a random one. **Extract PDF text** can output a **Searchable PDF**: scanned pages are recognized by Tesseract in a Web Worker, its text-only PDF for each page is laid invisibly over the original page, and pages that already have text are left alone.

## Processing and privacy

PDF-Lib handles PDF editing and generation, PDF.js renders pages, Canvas handles image conversion and redaction, and Tesseract.js performs OCR in a Web Worker. PDF and image contents stay in the browser. Processing libraries and OCR language files are served from `vendor/`, so no outside server is contacted. A service worker (`sw.js`) keeps the tools working offline after the first visit; OCR works offline after it has been used once in that language. The site uses no database or sign-in.

Some tools have limits: compression and redaction rasterize pages; signatures are typed text or an image on one selected page and are not certificate-backed; a searchable OCR PDF adds text only to pages without selectable text, and its accuracy depends on the scan; watermark text outside the standard PDF font (for example Hindi) is added as a picture; permissions in a protected PDF are honoured by most readers but not enforced by all; comparison checks extracted text only; HEIC conversion uses heic-to (LGPL-3.0) when the browser cannot decode HEIC; password-protected PDFs must go through Unlock PDF first, which needs the password. Review output and the target form's requirements before using it.

## Form rules

Upload limits live in `forms.js`, read from the official notices linked there. When a new notice is published, read it, then update the numbers, `source` and `checked` date together. Do not copy limits from other websites: they often disagree.

## Tests

`pip install -r tests/requirements.txt && playwright install chromium`, then `python tests/smoke.py`. It runs the original 18 tools in a real browser and checks the downloaded files, text extraction and scanned OCR, live text replacements, applied document history, undo/redo, mobile overflow, and offline processing. Set `CHROMIUM_PATH` to use an existing Chrome installation. Test cases use separate browser contexts to release workers and image buffers between operations.

Run `python tests/text-switch.py` to verify automatic tool switching, unsupported-glyph draft retention and undo/redo. Run `python tests/native-text.py` to verify standard and embedded-font replacement with an independent PDF reader, including graphics, links and form fields. The latter uses Arial on Windows or DejaVu Sans on Linux; set `PDF_TEST_FONT` for another TrueType fixture.

Run `python tests/reflow.py` for split runs, line wrapping, following-text placement, graphic collisions and embedded-font checks. Run `python tests/reflow-browser.py` for native live preview, user column width, selectable export, automatic retention and mobile layout.

Run `python tests/viewer.py` for sharp continuous rendering, page jump, the resizable panel, document tabs and the tool palette.

Run `python tests/pagetools.py` for the page grid and the new tools: reorder by drag and by keyboard with output order and rotation checked, a two-file merge rearranged across files, split points producing a ZIP of the right PDFs, a watermark on the chosen pages only with extractable text, page numbers in the right corner with the first page skipped, Protect PDF (needs a password, opens with it, keeps the chosen permissions, AES-256) and a searchable OCR PDF found by PyMuPDF's search. It serves on port 8176; set `PORT` to change it.

Run `python tests/paragraph-flow.py` for mixed fonts/colors/sizes, downstream movement, page insertion, native annotations and original-page mapping. Run `python tests/paragraph-browser.py` for paragraph selection, continuation previews, auto-save and version history.


Run `python tests/paragraph-flow.py` for mixed fonts/colors/sizes, downstream movement, page insertion, native annotations and original-page mapping. Run `python tests/paragraph-browser.py` for paragraph selection, continuation previews, auto-save and version history. Run `python tests/edit-workspace.py` for the on-page editor: multi-page rendering, in-place edits, delete, move, text boxes, white-out, find & replace all, undo/redo and the missing-glyph fallback.

## Hosting and SEO

The GitHub repository is connected to Vercel and pushes to `main` deploy to production. The live canonical host is `https://shoshinpdfeditor.vercel.app/`. Static tool landing pages, `robots.txt`, `sitemap.xml`, canonical URLs, social metadata, semantic headings, internal links, and a custom favicon are included. Submit the sitemap in Google Search Console and Bing Webmaster Tools after verifying site ownership. Rankings depend on many factors and cannot be promised.


