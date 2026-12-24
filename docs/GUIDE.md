# Graphite field guide

[Graphite](../README.md) · [Quick Guide and printable controls](QUICK_GUIDE.md) · [Русский](GUIDE.ru.md)

## Getting started

The first drawing in a new vault opens a welcome screen. Choose **Start setup**
for five steps: pen and tablet, writing aids and paper, appearance, menu placement,
and optional online content. Select **Let’s go!** at the end, or **Finish with
recommended settings** on the welcome screen or at any step.
Recommendations are tips. [Network updates](#optional-network-access) and Windows Native require your own selection. See [PowerShell and background input](../README.md#reviewer-notes).
If you close the tab, Graphite saves your progress locally and resumes on the same
step. Settings take effect when you finish. Existing vaults skip the wizard.

### Try the tutorial

After setup, choose your paper if prompted. The tutorial offer waits for your
answer, even if you switch tabs or restart Obsidian. `Esc` and clicks outside
the card leave it open.

- **Let’s do it!** adds `Welcome to Graphite!.graphite` to the vault root and
  opens it in a new tab. If the name is taken, Graphite tries `Welcome to Graphite! (1).graphite`, then `(2)` and so on.
- **Continue** opens a recognised tutorial, including a numbered copy, with your edits intact.
- **I’m good → I’m pretty sure** skips the tutorial. Running setup again doesn’t repeat the offer.

To install it later or start over, go to **Guides & setup → Add or overwrite
the tutorial file → Review…**. Check the filename. To replace an installed
tutorial, close its tabs and confirm **Overwrite**. This replaces your edits
with the bundled page. Graphite keeps a [recovery copy](format/README.md#drawing-recovery).
A matching name alone never authorises replacement.

Try **Quick setup** above the zoom indicator while you write. A one-time hint
points to this button when the canvas is ready. Use **I’m ready → Ready to hide it?**
to hide it. **Guides & setup** lets you bring it back or run setup again.

### Optional network access

**To stay offline**, leave **Allow network access** off (the default) on step five
and finish with either button. Repeating setup keeps your last choice unless you change it. The change takes effect
after a successful save. To change it later, go to **Network settings → Allow
network access** near the bottom of Graphite settings.

One switch controls three independent updates for this vault:

| File | Where you see it |
| --- | --- |
| `news.json` | News and release details on the start screen. |
| `funding.json` | The funding chart in **About**. |
| `founders.json` | Handwritten Hall of Fame updates below the last divider in Welcome. The layer never writes to your drawing. |

While enabled, Graphite checks all three files at every plugin startup. It then checks
news and funding totals every 6 hours and the Hall of Fame every 24 hours, even with
no drawings open. It tries Cloudflare Pages first, then GitHub Raw if needed.
Turning access off cancels the checks. Each section keeps showing the latest valid
data available on this device, including the copy bundled with the plugin.
The checks send no vault content. [Request details](reviewer-notes/README.md#optional-network-access).

The tutorial itself is bundled. **Update tutorial pages automatically** is disabled
and marked **In development**. You can [replace the tutorial manually](#try-the-tutorial).

### About

Open **About** just below **Network settings** to see the installed version,
funding progress and licences. Expand a licence or **Third-party notices** to
read it offline. You don’t need to install Welcome or enable updates. Opening
the page makes no extra requests. Lava.top, GitHub, Discord and Telegram open
only when you select their links.

### On the canvas

- Choose notebook grid paper or a free dotted canvas when setting up a drawing.
- Write with a pen, or use the mouse for basic drawing. Pause to let the engine
  process ink into geometry and fields.
- Hold the pen tip still with pressure, slide towards a Pie sector and lift.
  The Obsidian commands **Transform mode**, **Scissors** and **Paperclip** also
  let you move or resize, separate and join fields.
- With Pie open, tap and release the **lower pen button / `F9`** to switch to
  the **alternative** page; tap again to return to the main page. Its colors inherit
  from the main page until customized in Appearance. Either
  page accepts tools, pens and pen settings. In the default layout, the alternative
  upper-right **Smoothing** sector previews a slider. Lift to pin it, then
  adjust with a separate contact; releasing commits and closes the panel.
  **1€ Filter smoothing defaults to 50%**, ranges from 0–100% in 5% steps,
  and is shared by all four pens and drawings across restarts. It affects new
  strokes only; 0% bypasses the input filter. See the [Pie-Menu guide](PIE_MENU.md)
  for keyboard controls, cancellation and pen-driver recovery rules.
  The filter also suppresses hand tremor during movement. Deferred recognition
  runs in a persistent desktop worker to keep it out of UI frames.
- Choose **Split** at the bottom of Pie or run **Split Tool** to shift
  content in four directions. Releasing applies the result and returns to writing.
- Hold `F9` and move the mouse **without clicking**, or hover the pen and move it
  to pan. A short press accepts a symbol suggestion or opens a shape's menu.
- Use `Ctrl` + mouse wheel to zoom. `Esc` cancels a gesture/menu; another `Esc`
  returns from a tool to writing.
- Draw a rectangle, wait for the indicator and tap `F9` → **Create flashcard**.
  Tap inside to reveal; use the external **×** to hide the answer.
  Double-tap the frame to open its menu, including removal while preserving the frame and ink.
  The frame has a wider, zoom-independent hitbox for easy tapping.
- Open **Settings → Graphite → Open Graphite settings**. The **Pie menu settings**
  command opens the layout editor. To show **Calibration β** and the **Calibrate symbols**
  command, choose **Automatic** or **Suggest** under **Recognition → Symbol recognition mode**.
- Draw a wave under ink and tap `F9` → **Quick highlight** for +75% stroke width and
  the theme's red by default. The other options are **Change color** (theme/HEX) and **Stroke width**.
  Choose **Add fill** on a rectangle for a 12% backdrop. Double-tap an ink
  group's bounding box or a rectangle's frame to edit it again.

### Tablet and touch controls

Select your tablet or pen under **Hardware → Device profile** in Graphite
settings. The default is a two-button pen. For Huion or Wacom on Windows, enable
Windows Ink and map **lower → F9**, **upper → F8** in the driver's Obsidian profile.
To change both keys, go to **Controls → Tablet and pen → Assign keys**.
Press and release the lower key, then the upper key. The second release saves the
pair. Use **Undo change** to undo, or ↺ to restore F9/F8. The same pair applies
to all profiles on this device in this vault. Huion Fix is a separate setting.

Choose two different physical keys: F1–F24, A–Z, digits, supported punctuation,
Space (including legacy drivers) or the numeric keypad with Num Lock on. Match the
keys in the driver and make sure it sends key-up when you release the button. On
Surface or a single-button pen, keep the native side button. Expand **Keyboard
shortcuts → Set shortcuts** to change the independent keyboard shortcuts.

| Action | Two buttons (including Huion/Wacom) | Surface / single button |
| --- | --- | --- |
| Context action | Lower click | Single side click; waits 250 ms for a second click. Writing cancels the wait. |
| Undo while writing | Hover and double-click lower | Two-finger tap or `Ctrl` + `Z` |
| Exit a field tool | Double-click lower | Tap the active tool button or use `Esc` |
| Toggle sketch | Upper click | Double side click |
| Quick Edit | Hold upper for 250 ms | Hold side for 250 ms; lift the tip between edits |
| Pan | Lower + movement | Two fingers or F9 + movement |
| Change an open Pie page | Lower click | Immediate side click |

The two shortcuts retain their separate roles in every profile. Two short `F9` presses
while hovering in writing mode undo one edit. Keep the tip still above the page:
each press lasts up to 250 ms, with a gap of up to 350 ms. In an open Pie each press
switches pages. Two fingers pan and pinch together; **tap with two to undo, three
to redo**. Pen contact stops inertia and takes priority over touch. Only the
**Microsoft Surface** profile shows the gesture and palm rejection settings
under **Controls → Touchscreen**.

Use **Controls → Diagnostics** to check which signals actually arrive. Some
drivers report buttons only on contact. See the [hardware checks and 15-second
trace guide](TABLET-ACCEPTANCE.md).

### Quick Edit, Sketch and erasing

- **Hold F8** above the canvas for 250 ms. Start and end inside different fields
  to join them. Start and end in empty space across a field or connection to cut it.
  Lift the pen **before** releasing `F8` to keep the edit. Keep holding to repeat.
  **Controls → Tablet and pen → Quick Edit** controls this shortcut.
- **Tap F8** between strokes with no tool active to toggle Sketch. Notes dim;
  shapes and symbols stay freehand. The eraser affects only sketch ink and sketch
  highlights. Tap **Sketch on** to return to writing without losing the sketch.
- **Zigzag** with a writing pen to mark strokes in red. Without lifting, loop around
  an area to erase it too. Press `F9` before lifting to cancel, or lift to commit one
  undoable edit. Adjust **Controls → Eraser → Scratch out to erase** and sensitivity.
- **Pen eraser** under **Controls → Tablet and pen** works independently. A supported
  reverse tip erases whole strokes and highlights without a zigzag. Lift to commit
  or press `Esc` before lifting to cancel.

### Settings and drawing profiles

The left navigation stays on the left in narrow windows. Ordinary controls save
when an edit finishes; menu layouts use independent **Apply / Cancel** drafts.
Closing with an unapplied layout offers Apply, Discard or Back. Search opens and
focuses the matching control. The Pie test pad has its own pen/tool state.

Missing symbol samples disable symbol recognition temporarily, while writing,
geometry and tools remain available. Resetting preferences preserves personal
samples and the immutable legacy drawing baseline.

VDB defaults affect new drawings. Existing drawings retain their own profile;
**Apply settings and rebuild fields in this drawing** explicitly rebuilds
the current document in one Undo step without scaling ink or re-recognizing it.
Older files open without being rewritten and become v6 on their next save without websites.
See [settings and migration](SETTINGS.md) for
the factory profile, device storage and compatibility details.

### Make room

Choose **Split Tool**, touch the canvas at the spacing boundary, and drag right,
left, down or up. The instructions appear on the button at the bottom of the
canvas. Tap it to return to writing. The preview includes offscreen content, wet ink and compiled
fields. Direction can change during the same gesture; stable axis tracking keeps
small sideways drift from switching it accidentally. Guides show the original
boundary and the current displacement.

Rectangles, ellipses and their enclosed content move as whole groups, including
nested containers. Ordinary text fields can split at the boundary. Tags, CallOuts,
flashcards, Markdown embeds and their reserves follow their owners. Notebook
paper constrains the shift at its top and side edges and extends downward.

Release to apply one Undo step and resume the selected pen. `Esc`, a pan or lost
contact cancels the preview; a tap, empty selection or zero shift creates no edit.
See [field tools](FIELD_TOOLS.md#раздвинуть) for detailed interaction rules.

### Comment pen

In the [default Pie layout](QUICK_GUIDE.md#02-pie-menu), the top-left sector selects
**Whisper Ink** and the bottom-left selects **Highlighter**. The highlighter creates
a separate mark instead of changing the original stroke. For **Accent pen**, tap
`F9` with Pie open and choose the top-left sector on page two. Selecting the active
pen’s sector again returns to **Main pen**. `Esc`, panning and field tools preserve the pen.

Comment ink uses the theme's muted color at 50% opacity by default. Recoloring
keeps its type and opacity. Comments attach to ordinary ink and to one another
using the same field settings, including after compilation and a writing pause.
They move with their field even when hidden; recognition keeps the two ink types
separate. Hidden comments do not enlarge the visible VDB or transform frame.

Comments start hidden. An **eye button** beside the zoom indicator appears when
the active drawing contains comments and remembers manual visibility per file,
including after restart or rename. Selecting the comment pen temporarily shows
them and disables the toggle; changing pen restores the manual state. Open views
share the file preference, while temporary showing stays local to each view.
Toggling does not change drawing data, Undo, canvas size, zoom or camera position.

Ink fades and the eye's slash draws or erases along its path over **120 ms**.
Rapid taps reverse the transition, reduced motion settles it immediately, and
visibility changes reuse existing ink layers. Press `Enter` or `Space` to activate
the focused button. Screen readers can announce its state and action.

Hidden comments cannot be erased or directly activate links or menus. Closed
flashcard answers stay concealed, including when their frame is a comment.
See [comment visibility](FIELD_TOOLS.md#видимость-комментариев) for details.

### Double-tap editors

Frame menus keep frequent actions at the top and group settings under
**Embed**, **Flashcard**, **Fill** and **Saved content**, with at most six root rows.
Ink menus follow **Stroke link → Files and websites → Tags → Color → Stroke width**.
The thickness slider expands with the same
animation as the Alt-menu, revealing its label, value and endpoints during adjustment.
**Back** restores the previous scroll position and launcher focus. Narrow panes hide
the parent while a child editor is open; scrolling a menu never draws or pans the canvas.
Root menus unfold downward with the divider below their title and description 4 px above
the drawing cursor's top edge at the second tap, clamped to the pane.
Choose **Controls → Menu placement → Menu side** to place indicators
and menus to the left or right of the ink. Near an edge Graphite uses the available
space. Sections slide in from the side the menu opened on; Back reverses the
direction. The shell smoothly adjusts its height and vertical
position over the same 220 ms without stretching content. Reduced motion skips these transitions.
Child editors slide out from their parent. Tags share the file catalog's
dimensions, rows and placement; live updates and resizing do not replay the entrance.
Double-tap and Alt-menus close with a quick 100 ms fade. Input is released immediately,
so the next stroke can begin while the noninteractive visual copy disappears.

### Embed a Markdown note

1. Draw a rectangle, tap `F9` and choose **Embed a note**.
   Double-tap the border of an existing rectangle to open its frame menu.
2. Use the same searchable file-tree menu as file links, then tap a Markdown file to review it.
   **Entire note** is the default;
   select a heading or enter a `[[Note#^block]]` link for a smaller fragment.
3. Check the canvas preview and confirm. Fully enclosed ink moves to a persistent
   reserve inside the drawing; crossing strokes and fields stay whole on the canvas.
   Opening, previewing, going Back or pressing `Esc` does not edit the document.
4. Write above the passive Markdown normally. Double-tap inside the embed to read,
   drag with the pen or mouse to scroll both axes with inertia, and follow links.
   Hold text with the pen, touch or left mouse button, then drag to select; edges
   auto-scroll the selection. Shift + mouse drag also selects text. The wheel scrolls
   smoothly; Shift + wheel scrolls horizontally.
   Every visible embed joins reading independently, including frames appearing while panning.
   A tap, scrolling, selection, a link or keyboard focus brings the interacted page
   and its frame forward with a 240 ms sweep across the overlapping area, preserving
   each page's scroll position. Pages stay stationary and opaque throughout the transition.
   Double-tap outside all reading embeds, press **Back to writing** or use `Esc` to return
   to writing. Pages and nested blocks smoothly scroll to the top and local ink reappears. Double-tap
   the frame itself for management. Checkboxes remain read-only.

Text always stays upright, regardless of the frame's drawing direction or rotation.
Enlarged text is repainted at screen scale to stay crisp without changing line wrapping.
Small frames show moderately reduced content; normal frames keep the usual font size.
The filename appears inside the page in a compact header, sits closely above the
first content line, and scrolls away with the text.
The frame menu's **Embed → Make collapsible** configures a compact
multiline filename plaque and a full-size reading page in two preview stages.
Move and resize each independently using corners or edges; the expanded page always
contains the plaque. Opening and closing take 240 ms; the frame follows the page
without stretching its stroke. Double-tap an expanded page to collapse it while
staying in reading, even after the last page closes; double-tap a plaque to reopen it.
The selected page progressively covers the previous page without moving either one.
Leaving reading collapses all open pages. Transform previews use compact
controls without an instruction panel. The same menu can reconfigure the sizes or restore the original ordinary embed.
Reading uses plugin-styled scrollbars, including nested code and tables. Space and
navigation keys scroll without leaving reading; other buttons and focus changes keep the mode active.

The **Embed** section also changes/removes the embed and opens the native Markdown editor
beside the drawing; **Saved content** restores ink in place or beside the frame. The
**Saved drawing content** pane action/command includes reserves whose
frames were deleted. Replacing the source keeps existing reserves and annotations;
live source edits do not move handwriting along with words.

Drawings save as **v6** until the first publication of a website upgrades them to **v7**.
Markdown text stays in its source note. See [Markdown embeds and reserves](MARKDOWN_EMBEDS.md)
for source limits, heading ambiguity and the data model.

See [file links and Graph](FILE_LINKS.md), [field tools](FIELD_TOOLS.md), [contextual actions and stroke links](ALTERNATIVE_ACTIONS.md)
and [flashcards](FLASHCARDS.md), plus [Markdown embeds and reserves](MARKDOWN_EMBEDS.md), [colors and CallOuts](COLORS.md) and
[symbol recognition](SYMBOLS.md), for detailed behavior and developer notes.
