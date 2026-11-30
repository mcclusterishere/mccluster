# The bottom bar: the owner's design, and its lock

Law: `AGENTS.md` → Hard rules → 16. This file is its record. The archaeology behind it is
`docs/control-plane/handoff-20261123/specs/BAR-RESTORE.md`; the installed-app build notes are in
`docs/control-plane/SHARED-NAVIGATION.md`.

## The owner's words

- 2026-11-20, from a screenshot of the installed iPhone app: "make the bottom bar about one-third smaller, and put
  playing music in the same bar with navigation in the middle and song information and controls at its sides."
- 2026-11-23: "i noticed the bar at the bottom used to be smaller and have the feature where the music would all be on
  the bottom bar with back and forward buttons on either side of the bottom bar added on with the music details and
  more. i liked that design a lot."
- 2026-11-23, on one player: "the bar's Music button pauses everywhere (one player); the installed dock shows one
  Pause, not two."
- 2026-11-30, on the words the player says when the music is quiet: "try to have like 1 or two words or just have it
  hover over the bar make them smaller than the bar though".
- 2026-11-30: "why is stuff like this regressing? I need it to not regress. this was an edit for the bottom bar. we
  need that to be a forever thing. like the 10 commandments."

## The design

1. One bar at the foot of the page. One row. 46 px high, with 44 px touch targets and the home-indicator clearance.
2. It never grows taller, whatever the music is doing.
3. With a song: Previous and the song's title and artist on the left, the navigation in the middle, the rest of the
   transport on the right.
4. Exactly one Play/Pause in the bar at any moment. Never two.
5. It is the one player's controls on every page, the World included, in the browser and in the Home Screen app.
6. No floating music strip beside it while it controls the same player.
7. Why the music is quiet ("Reconnecting…", "Loading…", "Tap play") is one or two words in a small tag that floats
   just above the bar, smaller than the bar. It takes no taps and never changes the bar's size. "Muted" is the song's
   second line.

The edit put to the owner on 2026-11-23 and cited by him on 2026-11-30 as the one to keep: the red button in the
middle is the one Play/Pause; Previous and the song on the left; Next and mute on the right.

## How it changes

- A defect is fixed inside the design. Cut words, a wrong glyph or a target out of reach are never answered with a
  second row, a second control, a floating strip or a bigger bar.
- Size, layout, order and the set of controls change only on the owner's own words, quoted here with their date.
- Every change to the bar's files adds an entry to `data/design/bottom-bar-lock.json` saying whose words or which
  defect it answers. `scripts/test/bottom-bar-law.test.mjs` fails until it does.

## Why it regressed before (2026-11-23)

Commit `73349a06` answered two review findings (the word "Reconnecting…" was cut in the song line; the red button kept
a play triangle while a song played) by changing the design: a status row above the controls, and a second Play/Pause.
Nothing in the repository said the bar was the owner's settled design, and the tests of the day checked what the bar
did, not what it was. The second Play/Pause was removed before release (`4e2d4352`, `eca8c401`). The status row was
kept for the short troubles, with a test that expected it, until 2026-11-30, when the owner's words above replaced it
with the floating tag.

## Built and owed, 2026-11-30

Built:

- 46 px, one row, in the Home Screen app, with Previous, the song line and Next, and one Play/Pause
  (`scripts/e2e/installed-app.e2e.mjs`).
- "Muted" in the song line, one row.
- The floating tag for the short troubles; the bar stays 46 px (2026-11-30, on the working branch until merged).

Known limit: a card that sits over the foot of the page (the one-time "Open mccluster.org" card) covers the tag while
it is up.

Owed, in breach of the design until done:

1. **The browser still shows the older, taller bar** with the music in a separate strip. The small bar is the Home
   Screen app's only.
2. **The red middle button is not yet the one Play/Pause everywhere**, and the bar has no mute. Today the one
   Play/Pause is the red button on Listen and the right-hand button elsewhere.

The lock test allows no rule that makes the bar taller.
