Nothing was built or edited; every size below is a specification to verify at 390px.

**Shape**

`creator.html` stays one page at its current address. It gets four local chapter tabs, which AGENTS.md allows inside a destination:

1. **Make** (default): takes now, multitrack sessions later.
2. **Releases:** drafts, in review, live, needs changes.
3. **Page:** profile, photos, player colours, albums, rate sheet.
4. **Stats:** the six existing counters and traffic sources.

The shared bottom bar, account chip and `.music-contextbar` are unchanged. The "Review" link stops showing to non-owners.

**Visual system**

- No new system. One new stylesheet scoped under `body.music-v2` that only consumes existing tokens.
- Manrope throughout, tabular figures for timecodes, flat fills with hairline borders.
- House `.btn` sizes (52px and 44px) and the gold focus ring for selection.
- The M mark appears only as `assets/img/m-mark.png`, whole and unmodified. Nothing from the removed Material System 2.0.

**Build order**

- **Stage A (first slice): shell plus Take bench.** Chapter tabs, type and target floor, and a one-lane take editor that hands a WAV to the existing release form. Detailed in the first-slice section.
- **Stage B: release hub.** A draft row is created when audio is chosen. Each release opens to artwork, play button, waveform and a six-row checklist (Audio, Details, Artwork, Credits, Rights and access, Review). The preview is a region picked on the master. Drafts can be reopened and deleted, and the reviewer's note shows in full. Existing schema, no migration.
- **Stage C: multitrack sessions on one device.** Plan 1's Arrange screen: 56px lanes with an 88px header, fixed centre playhead, transport bar, two-level tool rail, record takeover with count-in and overdub, Add sheet, and bounce. The Take bench document becomes track 1 of a session. The editor keeps the bottom bar visible unless a supported hide hook is added.
- **Stage D: cloud save and versions.** One Supabase migration (sessions and versions tables with owner RLS) and a new upload kind. Needs the owner's go-ahead.
- **Stage E: real editing.** Split, move with snap, crossfade presets, loop region, tempo grid, undo and redo, autosave, and the "Line up my recordings" latency check.
- **Stage F: mixing.** Mixer sheet (strips and list), pan, solo, master, and effect presets built from the browser's own EQ, compressor, reverb and delay.
- **Stage G: heavy jobs on the OVH Core.** Member-facing stem splitting, long renders and compressed formats under the existing job ledger. Needs an owner decision on cost limits.
- **Stage H: turn-based collaboration.** Invites, versions by name, open-as-copy, timed comments, and credits and split percentages as information only.

**Desktop**

Only `min-width` queries at 700, 980 and 1280px, with every grid track `minmax(0,1fr)`. Wider screens add columns, wider lane headers and docked panels. Nothing the phone showed is removed.

**Honest limits (the studio never claims parity with BandLab or any named tool)**

- No loops, sounds or instrument library, and no MIDI.
- No pitch correction, amp simulators, time-stretch or in-browser noise removal.
- No mastering; "Basic finish" is a normalise and limiter and is labelled as such.
- No store distribution and no paid splits.
- No real-time co-editing.
- Overdubs land late by a device-specific amount; Bluetooth headphones make it worse.
- iPhone recording stops if the screen locks or the tab is backgrounded.
- Export is WAV only until Stage G.
- Until Stage D, takes live on one device and clearing browser data deletes them.
- Publishing stays owner-reviewed, and no earnings are shown.
- Mobbin holds no BandLab, GarageBand or Soundtrap screens; the references are short-video editors, one recording app and release tools, used for interaction patterns only.
