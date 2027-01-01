# Shoshin

Free, responsive PDF and image tools hosted as a static site on Vercel. The app has no accounts, database, or file upload service. Processing happens in the visitor's browser.

See the [product and engineering brief](PROJECT-BRIEF.md) for the technology behind each tool, current limitations and release priorities.

Open a PDF or image to preview it before choosing a tool. The preview shows every page in one vertical scroll at fit width, drawn sharp for the screen's pixel density and redrawn when you zoom (Ctrl+plus/minus, Ctrl+0, or pinch on a trackpad). Drag the bar between the document and the tool panel to resize it, or hide the panel. Several documents can be open as tabs; each keeps its own versions, and switching tabs saves pending edits the same way switching tools does. Ctrl+K finds any tool, Ctrl+O opens a file, and files can be dropped anywhere on the page. Use the file selector for batches, or search and filter the directory. Pending document edits save automatically when switching to a compatible tool. If saving fails, the current editor and draft stay open with an explanation. **Apply to document** saves immediately; **Undo** and **Redo** restore document versions; **Download current** saves the current version. Selecting an incompatible tool or starting over still requires confirmation to clear the selection.

The **Edit PDF text** workspace ([edit-workspace.js](edit-workspace.js)) shows every page in one scroll, drawn at the screen's pixel density and redrawn on zoom (fit width, 50–500% in round steps, or a typed percent). Click any text to edit it in place: Enter saves, Shift+Enter adds a line, Escape cancels and clicking away saves. The toolbar adds **Add text** (new text boxes in Helvetica, Times or Courier with size, color, bold, italic and alignment; drag to move, drag the edge to change width), **White-out** (covers an area visually; the text underneath stays in the file, so use Redact for sensitive content), **Find** (Ctrl+F, match count, next/previous, Replace and Replace all), Undo/Redo and page navigation. Existing text can be deleted, or moved with its drag handle or Alt+arrow keys while keeping its original font. When the original font cannot take a change, the draft is kept and the editor offers to replace that text with a new standard-font text box. Every action has a keyboard path: Tab to a text block, Delete removes it; arrows move a selected box or white-out, Alt+arrows resize; choosing Add text or White-out from the keyboard places one on the current page.

PDF text replacement retains the original font resources, text size and color, links and form fields, and keeps text selectable. Matching adjacent runs across Tj/TJ and quote-style operators can be edited together. **Select whole paragraph** includes mixed fonts and styles across nearby lines. Unchanged words keep their original styles; replaced words inherit the removed span's style where it can be matched, and inserted words inherit the preceding style. The native PDF preview shows the actual export result.

With **Move following text and allow continuation pages** enabled, longer paragraphs wrap within an inferred or user-specified column, push following body text in that column down, and insert continuation pages before the next original page. Original fonts, sizes, colors, text spacing and first-line indentation are retained. Continuation pages use the same page size, rotation and font resources. Native link hit areas follow the moved text. Continuation pages appear in the page scroll, labelled with the page they continue; Undo/Redo restores the original or expanded document.

Flow one paragraph per source page at a time. Graphics and form fields remain anchored and text flows around them. Continuation pages do not automatically reproduce letterheads, background artwork, headers/footers or recalculate printed page numbers and internal destination coordinates. Paragraph boundaries are inferred from geometry, so review the paragraph selection before editing. Clipped, rotated, patterned-color, contextual-shaping scripts and other complex layouts can be rejected with the draft retained. Text overlapping anchored artwork is guarded. With flow disabled, bounded replacement retains the previous collision-blocking behavior. Text size is never reduced to fit.

Standard WinAnsi fonts and embedded fonts with supported ToUnicode/Identity-H mappings are supported. Replacements cannot introduce glyphs absent from the original font. Reusable Form XObjects, inline images, accessibility text overrides, vertical fonts and unsupported encodings remain limited and fail explicitly without flattening or substituting a font. Collision checks are conservative; large backgrounds or complex graphics can prevent reflow even where a human might choose to place text.

New text boxes use the standard PDF fonts, so they stay selectable but only accept WinAnsi (Latin) characters; other scripts fail explicitly. Moved blocks and several edits on one page use bounded replacement (no downstream flow) and keep the collision guards; links do not move with moved text. Text boxes cannot yet be added to rotated pages or continuation pages.

Text replacements appear immediately on the PDF preview and have their own Undo/Redo history. The workspace retains up to 20 document versions and 80 text edit steps in memory; Start over or closing the tab clears them. Undoing a redaction restores sensitive original content inside the tab, so clear the workspace when finished.

## Tools

**Form Pack** checks every file for an exam or ID form, fixes what it can and downloads one named ZIP. **Scan to PDF** turns phone photos into straight, clean A4 pages. The photo tool has presets for SSC, UPSC, NEET, JEE, IBPS, PAN and passport files.

Fill PDF form fields or type anywhere on a page, unlock PDFs with a known password and preview the unlocked copy in the browser, merge and split PDFs, remove, reorder and rotate pages, compress a PDF to a target size in KB, convert JPG/PNG/WebP/HEIC images to PDF, render PDF pages as PNGs, add a typed, drawn or uploaded signature, flatten marked redactions, resize photos to exact pixels under a KB limit, convert HEIC and other images to JPG, OCR pages in English or Hindi, and compare selectable PDF text.

**Annotate PDF** ([annotate.js](annotate.js)) marks up every page in the continuous viewer: highlight, underline and strike-through (dragged across text, they snap to the text lines; elsewhere they draw a box), sticky notes, free text, rectangles, ellipses, lines, arrows, a freehand pen and an eraser, with a colour palette, stroke width and opacity. Select moves and resizes marks; Undo/Redo, Delete and Escape work from the keyboard, and the side panel lists every comment with a jump to its page. The download holds real PDF annotations (Highlight, Underline, StrikeOut, Text, FreeText, Square, Circle, Line with arrow endings, Ink), each with its own appearance, author, date and comment, so other PDF apps show them and can still edit them. **Flatten annotations** burns them into the page content instead. Every tool has a shortcut letter, and choosing a tool from the keyboard places one on the current page for the arrow keys to move. On touch screens pages scroll until **Draw** is turned on. Free text uses Helvetica, so it takes Latin characters only; annotations already in the PDF are shown but cannot be edited here.

Signatures can also be drawn with a mouse, finger or pen. The drawing is kept as a cropped transparent PNG and is remembered for the browser session only when **Remember for this session** is ticked; typing a name stays the keyboard route.

## Processing and privacy

PDF-Lib handles PDF editing and generation, PDF.js renders pages, Canvas handles image conversion and redaction, and Tesseract.js performs OCR in a Web Worker. PDF and image contents stay in the browser. Processing libraries and OCR language files are served from `vendor/`, so no outside server is contacted. A service worker (`sw.js`) keeps the tools working offline after the first visit; OCR works offline after it has been used once in that language. The site uses no database or sign-in.

Some tools have limits: redaction rasterizes the pages you mark, and compression rasterizes pages only when a KB target cannot be met by re-encoding images; signatures are typed, drawn or uploaded marks on one selected page and are not certificate-backed; OCR returns text rather than a searchable PDF; comparison checks extracted text only; HEIC conversion uses heic-to (LGPL-3.0) when the browser cannot decode HEIC; password-protected PDFs must go through Unlock PDF first, which needs the password. Review output and the target form's requirements before using it.

## Form rules

Upload limits live in `forms.js`, read from the official notices linked there. When a new notice is published, read it, then update the numbers, `source` and `checked` date together. Do not copy limits from other websites: they often disagree.

## Tests

`pip install -r tests/requirements.txt && playwright install chromium`, then `python tests/smoke.py`. It runs the other 18 tools in a real browser and checks the downloaded files, text extraction and scanned OCR, live text replacements, applied document history, undo/redo, mobile overflow, and offline processing. Set `CHROMIUM_PATH` to use an existing Chrome installation. Test cases use separate browser contexts to release workers and image buffers between operations.

Run `python tests/text-switch.py` to verify automatic tool switching, unsupported-glyph draft retention and undo/redo. Run `python tests/native-text.py` to verify standard and embedded-font replacement with an independent PDF reader, including graphics, links and form fields. The latter uses Arial on Windows or DejaVu Sans on Linux; set `PDF_TEST_FONT` for another TrueType fixture.

Run `python tests/reflow.py` for split runs, line wrapping, following-text placement, graphic collisions and embedded-font checks. Run `python tests/reflow-browser.py` for native live preview, user column width, selectable export, automatic retention and mobile layout.

Run `python tests/viewer.py` for sharp continuous rendering, page jump, the resizable panel, document tabs and the tool palette.

Run `python tests/annotate.py` for Annotate PDF and drawn signatures: every annotation type exported with the right subtype, page, position, colour and a visible appearance (checked with PyMuPDF), flatten, undo/redo, eraser, keyboard placement and nudging, a rotated page, version history and auto-save, signatures drawn by mouse and by touch placed on page 3, and touch scrolling with Draw off. It serves the site on port 8175 (set `PORT` to change it).

Run `python tests/paragraph-flow.py` for mixed fonts/colors/sizes, downstream movement, page insertion, native annotations and original-page mapping. Run `python tests/paragraph-browser.py` for paragraph selection, continuation previews, auto-save and version history.


Run `python tests/paragraph-flow.py` for mixed fonts/colors/sizes, downstream movement, page insertion, native annotations and original-page mapping. Run `python tests/paragraph-browser.py` for paragraph selection, continuation previews, auto-save and version history. Run `python tests/edit-workspace.py` for the on-page editor: multi-page rendering, in-place edits, delete, move, text boxes, white-out, find & replace all, undo/redo and the missing-glyph fallback.

## Hosting and SEO

The GitHub repository is connected to Vercel and pushes to `main` deploy to production. The live canonical host is `https://shoshinpdfeditor.vercel.app/`. Static tool landing pages, `robots.txt`, `sitemap.xml`, canonical URLs, social metadata, semantic headings, internal links, and a custom favicon are included. Submit the sitemap in Google Search Console and Bing Webmaster Tools after verifying site ownership. Rankings depend on many factors and cannot be promised.


