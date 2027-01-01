# Accessibility

Status of the accessibility work, focused on the Phase 9 P1 fixes for issue **#8** (`LAT-2` Critical, `LAT-11`/A11Y-2 High). Preserves every accessible feature shipped earlier (global `:focus-visible`, broad `aria-label`s, `prefers-reduced-motion`, styled dialogs, the slide inspector's numeric X/Y/W/H fields as a drag alternative).

## Board canvas is keyboard-operable (A11Y-1)

The infinite board — previously pointer-only — is now fully operable from the keyboard. The design **extends** React Flow instead of replacing it:

- React Flow keeps nodes **Tab-focusable** (`nodesFocusable`, default) so every card is reachable and carries an accessible name (`node.ariaLabel`, e.g. *"Document card: Roadmap"*).
- React Flow's own key handling is disabled (`disableKeyboardA11y`) so it never fights the app; a single controller owns board keys.
- The controller is split into a **pure, unit-tested decision module** (`src/lib/board/keyboardNav.ts`) and a thin React hook (`src/components/board/useBoardKeyboard.ts`) that applies store mutations, focus moves and announcements.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `Tab` / `Shift+Tab` | Move focus between cards (the focused card is selected and announced) |
| `↑ ↓ ← →` | Move the focused card (10 px) |
| `Shift` + arrow | Coarse move (50 px) |
| `Alt` + arrow | Precise move (1 px) |
| `Enter` | Open the focused card's entity in its workspace |
| `L` | Start a keyboard link from the focused card; `Enter`/`L` on a second card connects, `Esc` cancels |
| `Delete` / `Backspace` | Delete the current selection (or the focused card) |
| `A` | Open the keyboard-navigable **Add card** menu (Up/Down/Home/End, Enter, Esc) |
| `Ctrl+Z` · `Ctrl+Y` / `Ctrl+Shift+Z` | Undo · redo what you did on this board |
| `Esc` | Cancel a keyboard link / close the add menu |

### Guarantees

- **Never intercepts typing.** `isEditableTarget` excludes `<input>`, `<textarea>`, `<select>`, contenteditable (Tiptap), Monaco (`.monaco-editor`) and the spreadsheet grid (`.sheet-scroll`). Delete/Backspace and letter shortcuts do nothing while an editor has focus.
- **Focus follows lifecycle.** Creating a card focuses it; deleting returns focus to the board region; opening moves to the workspace; selection tracks focus.
- **Announcements.** One polite `aria-live` region (`src/lib/a11y/announcer.ts`, rendered by `<LiveRegion/>` at the app root) announces selection, movement (with coordinates), linking, creation and deletion. A trailing-space nonce guarantees repeats are re-read.
- **Valid ARIA.** The board is a `role="application"` region with `aria-describedby` pointing at a visually-hidden instructions block. No non-conformant widget roles are faked.
- **Read-only roles** keep read access: viewers/commenters can Tab, focus and `Enter`-open, but move/delete/link/add are refused.
- **Pointer parity.** Mouse drag, box-select (`Shift`+drag), connection-handle dragging and double-click-to-open are unchanged.

## No status by colour alone (A11Y-2)

Every status that previously leaned on colour now combines **text + icon/shape + accessible name**, with colour as reinforcement only:

| Surface | Redundancy |
|---|---|
| Realtime chip | Per-state icon (check / spinner / alert / cloud-off / lock) + label + `aria-label` spelling the state |
| Sync / Drive chip | Icon (cloud / spinner / **alert** on error / wifi-off) + label + descriptive `aria-label` |
| Presence | Avatars + a scope badge ("same browser" / "Drive") with icon and tooltip |
| Roles | Text labels everywhere (`ROLE_LABEL`) |
| Minimap | An accessible name on the Board's own minimap (37.13); the selection marked by its title strip as well as its fill, and the view by a dashed frame |

`:focus-visible` (a visible ring, including a card-sized ring on focused board nodes) and `prefers-reduced-motion` remain global.

## Tests

`src/lib/board/keyboardNav.test.ts` (key→action resolution, the editor guard, step sizes, accessible names, spatial targeting), `src/store/boardActions.test.ts` (create/select/move/link/delete + large board), and `src/components/collab/RealtimeStatusChip.test.tsx` (status carried by accessible name + icon, not colour).

## Known limitations

- Focus order across the board is DOM order (not a single-stop roving tabindex): arrow keys are reserved for *moving* a card, so cards are individually reachable via `Tab`. This is fully operable; a single-stop roving model would require re-purposing the arrow keys.
- Deep screen-reader testing across NVDA/JAWS/VoiceOver is not yet part of CI.

## Leaving with Tab (2026-12-25)

Where Tab means something else, there is another way out, and it is said:

- **Trace, Forge, Folio, Flux:** Tab hides the panels when the last thing used in the environment was the pointer. Reached with the
  keyboard it moves the focus, and Shift+Tab always does (`CreativeShell`).
- **Spreadsheet:** Tab goes to the next cell; Esc and then Tab leaves the grid. The grid points at its active cell with
  `aria-activedescendant`, so a move is read as "B2, 42".
- **Code:** Tab writes a tab; Ctrl+M (Ctrl+Shift+M on a Mac) makes it leave the editor.

Three findings of axe-core are left on purpose. The 16 px swap and default marks and the 14 px paint kinds at the foot of the tool rail
are under 24 px, and each has a larger equivalent in the Colors panel (WCAG 2.5.8 excepts those); the unit beside a disabled field is as faint
as the field; and the names axe reads as different from what is shown are either the same words with a comma or a symbol (`A→Z`) drawn as an icon.
