# Dark reading without inverting the PC (v6, reviewed)

## Goal
At night, white pages (PDFs, websites, documents) stop lighting the room, while dark apps, photos,
the taskbar/menu bar and everything that is not reading content stay as they are.
Bioenergetic reason: a white page is ~90% lit pixels; the same text light-on-dark emits roughly a
tenth of the light, on top of fckBlue's Red only and schedule dimming.

## Principle
Darken content where its structure is known: the OS knows which apps have a dark mode, the browser
knows what is an image on a web page, a PDF renderer knows what is an image on a PDF page.
fckBlue touches pixels blindly only as a last resort, only for an app you named, only at night.

## One concept: Night
- Night is one span on the schedule graph, drawn as a dark band behind the curve with two
  draggable edges (start, end), stored as `schedule.night = { start, end }`. One concept, edited in
  one place; no per-point flags.
- Default and migration: from the first Red only point to the next Normal point (default curve:
  22:00–07:00). A saved schedule with no Red only point gets 22:00–07:00. The band is shown on the
  first open after the update so it can be adjusted.
- Edges and points stay in step: while dragged, an edge snaps to a point within 10 minutes, and an
  edge sitting on a point moves with that point when the point is moved.
- Every automatic behaviour below keys off Night; nothing automatic happens by day.
- Entering Night at launch or wake applies once per night. If you overrode something during that
  night, fckBlue does not re-apply it until the next night.

## Layer 1: Night appearance (OS dark mode follows Night)
- Schedule tab switch **Dark appearance at night**, off by default.
- **Ownership:** fckBlue persists the appearance it found when it switched and restores it at the
  end of Night or on quit, only if the appearance is still what fckBlue set; if you changed it,
  your pick stands. A crash leaves a pending restore, run at the next non-night moment.
- **macOS:** the switch is an `osascript` child run asynchronously (never on fckBlue's main
  thread, so no fade or flip can hitch), its script wrapped in `with timeout of 3 seconds`, the
  child killed after 5 s, one switch in flight at a time. TCC attributes the child to fckBlue as
  its responsible process, the same identity the in-process consent check asks about; the manual
  matrix confirms "consent granted, switch performed" after an update. The build ships `NSAppleEventsUsageDescription` in
  `mac.extendInfo` and always the `com.apple.security.automation.apple-events` entitlement
  (electron-builder enables the hardened runtime by default), merged with Electron's JIT
  entitlements. **Consent check:** switching the option on is a moment you chose, so right then,
  any time of day, fckBlue launches System Events, checks, and asks if macOS never has. After
  that, automatic checks run only while the option is on and Night is active or starts within
  10 minutes (a daytime launch never starts System Events).
  The target must be running, and System Events quits when idle, so fckBlue first launches it in the background (`open -gj -b com.apple.systemevents`, which
  never prompts) and waits until it runs. Then
  `AEDeterminePermissionToAutomateTarget(…, askUserIfNeeded = false)` runs through koffi's async
  call with a 3 s timeout, at launch and before every switch:
  `noErr` → switch; `-600` (not running) or a timeout → unknown, retry once, never treated as
  denied; `-1744` (never asked) → the Schedule tab's "Needs permission" button asks with
  `askUserIfNeeded = true`; `-1743` (denied) → the button opens Privacy & Security › Automation.
  When consent is not confirmed, nothing is sent, so no prompt ever appears at 22:00. Only one
  check runs at a time (a hung call cannot be cancelled, so a pending check answers "unknown"
  instead of starting another). Nothing is cached: every switch is preceded by a fresh check,
  cheap once System Events runs, so a mid-session reset of Automation can never lead to a night
  prompt. If the send itself returns `-1743`/`-1744`, the tab shows "Needs permission" and
  fckBlue does not retry that night. A slow System Events (timeout) is "unknown", retried once.
  While permission is missing, the tray tooltip also says "Dark appearance needs permission":
  ambient, never a dialog. The README recommends signing builds with one
  stable self-signed identity (free), since ad-hoc re-signing on update drops the grant.
  If macOS "Auto" appearance is on, the option is disabled with "macOS already switches by itself".
  Rejected: private SkyLight `SLSSetAppearanceThemeLegacy` (private API).
- **Windows:** `AppsUseLightTheme` only (apps and sites; the taskbar keeps its theme), then
  `SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, "ImmersiveColorSet",
  SMTO_ABORTIFHUNG, 200)` through koffi's async call on a worker thread, so a hung window never
  stalls fckBlue's main thread or its fades.
- **Covers:** every app and site with a native dark mode, including Word and Outlook (their
  page/body goes dark when the Office theme follows the system and Word's dark page is not turned
  off, a one-line check in the README; Excel and PowerPoint canvases stay white), plus Dark Reader set to "system
  color scheme" and Skim's "Invert colors in Dark Mode". The README's "Reading at night" gives
  these one-time setups and notes that Dark Reader for Safari is paid; free paths are Chrome,
  Edge or Firefox with Dark Reader, or Safari with native-dark sites only.

## Layer 2: Night Reader for PDFs (fckBlue's own, content-aware)
Built on pdf.js (`pdfjs-dist`, pinned, Apache-2.0, bundled, no network) using its `PDFViewer`,
`PDFFindController` and `PDFLinkService`, plus one small, documented patch to the pinned build
(below). Any pdf.js upgrade must pass the reader goldens.

**1. Classify each image on its own pixels.**
- During rendering, the patch reports each real image op (`paintImageXObject`,
  `paintInlineImageXObject`, `paintImageXObjectRepeat`) with its decoded bitmap, looked up in
  `page.objs` or `commonObjs` before page cleanup. Image *masks* (`paintImageMaskXObject*`,
  `paintSolidColorImageMask`: Type3 bitmap glyphs, JBIG2 scan text) are ink, never images.
  Transparency and soft-mask groups are page content.
- The bitmap is flattened over white (transparent = paper), downsampled to 64×64, and judged in
  two parts, after quantizing to 16 luma levels and a 3×3 median (so JPEG noise and ringing do not
  count as tones). **Background:** the top luma cluster is ≥ 0.55, covers ≥ 35% of pixels and has low
  chroma (for an image covering ≥ 60% of the page, loosened to ≥ 0.45 and ≥ 25%, never dropped).
  **Remainder:** the pixels outside that cluster are graphic, decided mainly by little chroma
  variety plus a two-peaked luma histogram (ink and paper), backed by few distinct tones and flat
  regions. Both → **document-like** (plots,
  screenshots, slides, transparent line art, white or yellowed paper scans). A rich remainder
  (many tones, real colour, soft gradients) → **photo-like**, so a product shot or portrait on
  white and a full-page black-and-white photo keep their colours.
- Right-click an image → "Show original colours" / "Darken this image", remembered per file.

**2. Composite with a mask, so pdf.js keeps clips, stacking, opacity and blending.**
- Pass A: the normal render, offscreen.
- Pass M, only for pages that contain photo-like images: the same page rendered again in mask
  mode by the patch, into one reused canvas created with `{ alpha: true }`:
  - photo-like image ops paint normally under their real clip, transform and group opacity;
  - a **panel** paints with `globalCompositeOperation = 'destination-out'`, weighted by its own
    alpha. A panel is decided by geometry as well as colour: a path or rectangle *fill* (never
    text, never a stroke) that is roughly rectangular, covers ≥ 15% of the photo's visible area
    or ≥ 1% of the page, and whose colour as it lands over the photo is light (luma ≥ 0.85
    after its alpha, so a 60%-white caption box counts). The colour as it lands is estimated
    from the photo's 64×64 classification thumbnail under the fill's rectangle, composited with
    the fill's alpha: never a GPU readback per fill. The fill's quad is mapped through the inverse
    of the image's transform and clamped to the image, so rotated or skewed photos sample the
    right pixels. A document-like image drawn over a
    photo (a screenshot inset, a plot) is a panel too;
  - every other paint op (text, strokes, small fills, arrows, scale bars, panel letters) paints
    nothing.
  The alpha left is the visible photo area. Cropped photos stay cropped, transparent edges keep
  their alpha, and labels, scale bars and arrows drawn on a photo keep the colours they were
  designed with against it (a white scale bar on a micrograph stays white), while a caption panel
  or screenshot inset over a photo is darkened with its text like the page.
- M renders scissored to, and is sized to, the union of the photo-like images' bounding boxes, to
  keep the second pass cheap. A photo page is never shown before M is ready: it stays a dark placeholder rather
  than flashing a negative.
- The override applies only to real paint ops. pdf.js's own compositing of transparency groups,
  soft masks, patterns and blend modes is left alone (source-over with the group's own alpha);
  the rules apply recursively inside group canvases, and mask mode is off while an SMask's mask
  content renders.
- One shared WebGL context (Chromium caps live contexts at ~16) runs the shader
  `out = mix(darken(A), A × 0.65, M.alpha)`, where `darken` is the hue-preserving lightness
  invert (the same matrix as fckBlue's Windows invert) remapped so paper → `#0E0C0B` and ink →
  warm off-white, never pure white. Photos come from the true render A, so nothing is redrawn.
  The result is copied into the page's visible canvas with `drawImage`. Usually on the GPU;
  Chromium's SwiftShader fallback is slower but still correct.
- **Memory:** pdf.js renders with `enableHWA: true`, the main page canvas capped at 16 MP, and its
  zoom "detail" canvases (same pass) supply sharpness at high zoom. The render A is released once
  its page is processed, one M canvas is reused, and the WebGL textures are deleted after each
  page.
- **GPU context loss** (GPU reset, driver update, sleep/wake): on `webglcontextlost` the processed
  canvases already shown stay up; on `webglcontextrestored` the program and textures are rebuilt
  and the visible pages re-shaded. If the context does not come back, the same shading runs on a
  2D canvas (`ctx.filter` with an SVG `feColorMatrix` for `darken`, set to
  `color-interpolation-filters="sRGB"`, the paper/ink remap in the matrix's offset column so both
  paths share one matrix; photos composited from A through M), slower, same result within the
  goldens' tolerance. Turning the transform on or off, a right-click override and the start or end of
  Night re-render the visible pages only, with the processed canvas kept up until the new one is
  ready (the same rule as zoom), so nothing flashes.

**3. Never a white frame.**
- pdf.js's own canvases stay `visibility: hidden`; only the processed canvas is shown. Page
  placeholders are `#0E0C0B` while rendering. Forms render into the canvas
  (`annotationMode: AnnotationMode.ENABLE`, not HTML form widgets), so they are shaded with the
  page, and the viewer CSS is audited for any other white surface (page, annotation and text
  layers). During a zoom re-render, the previous processed
  canvas stays up, CSS-scaled, until the new one is ready. pdf.js's zoom "detail" canvases are kept
  in v1 and go through the same pass.
- Manual test: fast scroll and zoom at night must never show a white frame.

**Viewer (minimal v1).** Continuous scroll, zoom (pinch, Ctrl/⌘ + wheel, fit width), text
selection and copy, find (Ctrl/⌘+F), links (open in the default browser), page jump, position
remembered per file (local). Selection, find-match and link highlights use dark-page colours.
No annotation or form editing; the toolbar's "Open in…" hands the file to another PDF app, and
Print uses pdf.js's print service (printing the original page, not the dark one).
Day/night: the transform follows Night; a toolbar toggle overrides it for that window. By day the
reader shows pages as they are. The reader window cancels a Layer 3 invert on itself, like the
fckBlue window does.

**Ways in.**
- Drop a PDF file or a PDF link on Pip, the fckBlue window, or (macOS) the menu-bar icon. Links:
  `http`/`https` only, up to 5 redirects, 30 s timeout, 200 MB cap, must start with `%PDF-`;
  `blob:`/`chrome-extension:` URLs get "drag the downloaded file instead". Fetched by the main
  process (Electron `net`, no cookies, no extra services) into fckBlue's own temp folder, which is
  emptied at launch and on quit, so a crash leaves nothing behind for long. "Open in…" on a fetched
  file saves it to Downloads first, so the other app never loses it: an identical file already
  there (same bytes) is reused, otherwise the name is de-duplicated ("paper (2).pdf") the way
  browsers do, and the toolbar says "Saved to Downloads" the first time.
- Tray menu "Read a PDF…"; CLI `fckBlue --read <path|url>` (the CLI sends absolute paths over the
  existing pipe/socket).
- "Open with → fckBlue" through `fileAssociations` with `rank: "Alternate"`; `open-file` (macOS,
  including before `ready`) and `second-instance` argv (Windows) handled while running.
  Settings offers an explicit opt-in, "Make fckBlue my PDF reader", for people who want every PDF
  in it; it is never done silently. macOS: `LSSetDefaultRoleHandlerForContentType` for
  `com.adobe.pdf` (deprecated since macOS 12 but working; macOS may ask to confirm), read back with
  `LSCopyDefaultRoleHandlerForContentType`; if it did not take, the hint is "Finder › Get Info ›
  Open with › Change All". Windows forbids apps from setting defaults: a small `nsis.include`
  registers fckBlue under `RegisteredApplications` with `Capabilities\FileAssociations` (removed
  on uninstall), so the button opens `ms-settings:defaultapps?registeredAppUser=fckBlue` with
  fckBlue preselected on Windows 11 and recent Windows 10. The hint "Choose defaults by file type ›
  .pdf › fckBlue" stays visible either way, for builds that open the generic page; the README says
  which versions get which.
- **Browser PDFs** (Chrome/Edge show them in PDFium, which nothing outside can darken smartly):
  drag the tab's URL or the finished download onto Pip; or opt in to fckBlue as the PDF reader and
  have the browser download PDFs (Site settings → PDF documents → Download). Logged-in PDFs need
  the download route, since fckBlue never sees browser cookies.

**The pdf.js patch.** Kept as a recorded diff (`patch-package`) against the non-minified
`pdfjs-dist/build/pdf.mjs`: a report hook on the three image ops and the mask-mode rules above.
The build fails if the pinned version changes or the patch does not apply cleanly, and the
goldens gate every upgrade.

**Security.** Sandboxed renderer, contextIsolation, `isEvalSupported: false`, worker from
`'self'`, CSP `'self'` (plus `'wasm-unsafe-eval'` and a local `wasmUrl` only if the pinned pdf.js
decodes JPX/JBIG2 through WebAssembly). Main reads the file and hands over bytes.

## Layer 3: Invert for one app (last resort, shipped last, only if still needed)
**Dropped.** Layers 1–2 covered what was needed, and the whole-screen invert it would have built
on has been removed from fckBlue: the button, the hotkey, the CLI flag and the windows cancelling
it. What follows is kept as the record of the design.

What is already built (whole-screen invert, 350 ms flip, the window cancelling it on itself)
becomes a scoped fallback for apps that Layers 1–2 do not reach (Preview, Acrobat, odd apps).
- **Hotkey** ⌃⌥I / Ctrl+Alt+I: invert while this app is in front, for this session only. It ends
  when you press it again, quit, or Night starts or ends, whichever comes first (so a daytime press
  ends at the start of Night, a night press at its end).
- **Saved rules** only from an explicit choice: tray / Settings "Invert Preview at night". Rules
  act only during Night. fckBlue cannot see whether an app went dark by itself, so the first time
  a rule fires while Night appearance is on, the tray tooltip and the rule's row in Settings say
  "If Preview is now dark, this makes it bright: remove the rule". Adding a known browser warns: "Sites and
  their PDFs darken better through Night appearance and Dark Reader".
- **macOS: only the display holding the front window inverts** (transfer tables are per display):
  the first layer-0 window of the front app's PID, the display holding most of its area, re-checked
  each poll so moving the window carries the invert. Windows: the colour effect is desktop-wide,
  stated in the UI.
- **No strobing:** asymmetric dwell. Entering the app inverts after 0.5 s in front; leaving restores
  only after another app has been in front for 2 s, so a quick copy into a browser and back never
  flips. Transient system UI (Dock, Spotlight, Notification/Control Center, screenshot UI,
  SecurityAgent, loginwindow; taskbar, desktop, Start, Search, Alt-Tab, lock screen) and fckBlue
  itself keep the current state.
- **Detection:** frontmost app polled every 250 ms via koffi, only while a hotkey invert or a rule
  exists. macOS: `NSWorkspace.frontmostApplication` inside `objc_autoreleasePoolPush/Pop`; window
  bounds from `CGWindowListCopyWindowInfo` (bounds and owner PID need no permission). Windows:
  `GetForegroundWindow` → process via `PROCESS_QUERY_LIMITED_INFORMATION`; UWP frames
  (`ApplicationFrameHost.exe`) resolve to their CoreWindow child's app via
  `GetApplicationUserModelId`; a protected process that cannot be read keeps the current state.

- **Known limit of the self-cancel on Windows in Red only:** there the invert reduces chroma toward
  pure lightness, which has no exact inverse at full strength. What stays visible in Red only is
  the red channel, which then carries the content's lightness rather than its original red, so the
  fckBlue window and the reader are close to, not exactly, their un-inverted look while a Layer 3
  invert is on. Before Layer 3 ships, `tools/test-matrix.js` gains a check that multiplies invert,
  self-cancel and the Red only grade and bounds the red-channel error against the un-inverted
  render, and it is looked at once on Windows hardware; the README states the measured number.

## Considered and rejected
- Screen-capture overlay per window: monthly Screen Recording re-prompts and indicator on macOS,
  compiled addon on Windows, scroll lag, DRM content black.
- Windows windowed magnifier: timer-driven capture and redraw, visible scroll lag.
- Highlight-compressing tone curve: barely beats dimming; Windows refuses such gamma ramps.
- Chromium auto dark inside Electron for the reader: tested, no effect in Electron 44.
- pdf.js `pageColors`: luminance recolour that greys images.
- Redrawing photos from decoded bitmaps on top (v2): loses clips, stacking and opacity.
- Auto-invert by measuring screen brightness: capture permission, flaps on app switches.
- Window-title sniffing for `.pdf` tabs: needs Screen Recording on macOS, unreliable titles.
- A fckBlue browser extension: Dark Reader does it better and is maintained.

## Delivery order
1) Night band + Night appearance. 2) Night Reader. 3) Layer 3 only if real use shows apps that
1–2 miss; until then the built hotkey stays as the manual, session-only fallback.

## Tests
- Node: Night span resolution and migration; appearance ownership and consent states; Layer 3
  decisions (dwell, transient UI, rules, hotkey lifetime by day and night) on synthetic streams.
- Reader goldens in a hidden Electron window, compared with per-channel tolerance and region
  checks (e.g. "logo within 10 of source", "nothing brighter than off-white outside photos"):
  text page; photo page; white label, white scale bar and white panel letter on a dark photo
  stay white; white and 60%-white caption panels over a photo are darkened; a screenshot inset
  over a photo is darkened; heavily compressed JPEG scan and JPEG screenshot are document-like; clipped photo; photo in a 50%-opacity group; photo in a soft-masked group;
  Multiply-blended photo; transparent PNG logo and transparent line art; product shot on white
  and full-page black-and-white photo stay photos; Type3 bitmap font; soft-masked group with
  text; white-background raster plot; yellowed JPEG scan; JBIG2 scan; form fields; highlight
  annotation; zoomed detail canvas.
- Consent-state tests for `noErr`, `-600`, timeout, `-1744` and `-1743`, a slow System Events,
  `-1743` returned by the send itself, one check at a time, and no check by day.
- A golden with a forced `WEBGL_lose_context`: shown pages stay, visible pages re-shade; and one
  page rendered through both the WebGL and the 2D path, compared. A rotated photo under a caption
  panel. Consent: "enable at noon → asked now, works at 22:00".
- **Classifier corpus** before release: run headless over ~30 arXiv papers (micrographs, plots),
  a few yellowed or scanned books, slide decks and a product catalogue; log every image's
  decision, tune the thresholds once by eye, and keep the set as a regression check.
- Manual additions: photo-heavy PDF under fast scroll, 400% zoom with sharp text on a 5K screen,
  print from the sandboxed reader, Night starting with Dark appearance on (no fade hitch), and on
  macOS "consent granted, switch performed" after an update with a re-signed build.
- Manual matrix on macOS and Windows per layer, including consent denial, an app update, fast
  scroll and zoom at night.
