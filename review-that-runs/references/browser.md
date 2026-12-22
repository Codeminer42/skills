# Driving the browser

Two scripts in `scripts/` drive the app with Playwright:

- `probe.mjs` is for exploring and measuring. It plays a flow, then prints where the page ended up, what failed on the way, the result of a measurement and the accessibility tree. It can also save marked screenshots.
- `record.mjs` films a reproduction of a bug and decides whether the take caught it.

Both read a **flow file**: JSON you write for each thing you want to see. Flow files, credentials, login sessions and raw captures go in `<state>/<pr|mr|change>-<N>/browser/`, which the cleanup deletes. Keepers move to `shots/`.

```sh
B="$STATE/pr-<N>/browser"; mkdir -p "$B"
node <skill-dir>/scripts/probe.mjs  "$B/explore-table.json"
node <skill-dir>/scripts/record.mjs "$B/save-does-nothing.json"
```

**Requirements.** Node 18+. On first run the scripts install a pinned Playwright into a cache folder under the system temp dir, never into the repo. They use the installed Google Chrome. Without one, they download Chromium into the same temp folder. `ffmpeg` is optional (see Recording).

## Flow file

```json
{
  "url": "http://localhost:4173",
  "viewport": "1440x900",
  "as": "Owner",
  "session": "owner",
  "setup": [
    { "goto": "/login" },
    { "fill": { "label": "Email" }, "value": "${email}" },
    { "fill": { "label": "Password" }, "value": "${password}" },
    { "click": { "role": "button", "name": "Log in" } },
    { "see": { "role": "heading", "name": "Dashboard" } }
  ],
  "steps": [
    {
      "do": [{ "click": { "role": "button", "name": "Save" } }],
      "check": [{ "see": "Saved" }],
      "mark": { "target": { "role": "button", "name": "Save" }, "label": "click does nothing" },
      "shot": "save-state.png"
    }
  ],
  "eval": "() => ({ width: innerWidth })",
  "aria": { "role": "main" }
}
```

| Field | Meaning |
|---|---|
| `url` | The app the review serves. `goto` paths resolve against it. Required. |
| `viewport` | Defaults to `1440x900`. State the width in every layout finding. |
| `as` | The role in `credentials.json` whose values fill `${email}`, `${password}` and any other `${key}`. |
| `session` | Loads `session-<name>.json` when it exists, and saves it after a clean run. Log in once, then later flows can drop the login from `setup`. |
| `setup` | Ops that get the page to the moment before the bug. A recording starts after them. |
| `steps` | Each has `do` (actions), `check` (what a user should then see), and optionally `mark`, `shot` and `fullPage`. |
| `eval` | probe only. A function run in the page at the end. Its JSON result is printed. |
| `aria` | probe only. `false` leaves the accessibility tree out. A target prints only that part of it. |

**Ops:** `goto`, `click`, `hover`, `tick` (checkbox), `fill` + `value`, `select` + `option`, `press` (a key, e.g. `"Enter"`), `reload`, `back`, `wait` (ms). Checks: `see`, `notSee`, `url` (the address contains it).

**Targets** name what a person sees: `{ "role": "button", "name": "Save" }`, `{ "label": "Email" }`, `{ "placeholder": "Search" }`, `{ "text": "Saved" }`, or just a string for text. They also take `exact`, `nth` and `within` (another target). `testId` and `css` exist for elements with no accessible name. Reaching for them is often a finding in itself.

**A `notSee` needs a control.** A mistyped name is never on screen either, so the scripts refuse a `notSee` unless the same flow sees or uses the same target somewhere. An example is the admin's step that clicks "Delete item" before the viewer's step checks it is absent. When nothing can show the element, give the check `"noControl": "<why>"`.

**Credentials** go in `browser/credentials.json` as `{ "<role>": { "email": "…", "password": "…" } }`. Take them from the repo's seeds or fixtures first, and ask the user only when there are none. The scripts blank every credential value out of what they print. The values never go into a flow file, the notes or a screenshot label.

## Exploring with probe

Write a flow that reaches the changed screen, with no checks, and run it. The accessibility tree it prints gives the exact roles and names for the next flow. A step that fails still prints the page state and saves `probe-failure.png`. Exit 0 means every step passed. Exit 1 means one failed. Exit 2 means the flow file is malformed.

Every run lists console errors, uncaught exceptions, failed requests, HTTP 400+ responses and sideways page scroll, each with the step it happened in. A new error the PR causes is a finding. A browser asking for `/favicon.ico` and getting a 404 is not.

**Measure layout with `eval` rather than eyeballing a screenshot.** Adapt the selectors to the component the PR touched:

```js
() => {
  const el = document.querySelector('table')
  const box = el.parentElement
  return {
    viewport: innerWidth,
    containerClientWidth: box.clientWidth,
    contentScrollWidth: el.scrollWidth,
    overflowX: getComputedStyle(box).overflowX,
    headerCells: el.querySelectorAll('thead th').length,
    cellsPerRow: [...el.querySelectorAll('tbody tr')].map((tr) => tr.children.length),
  }
}
```

Content wider than its container means something is clipped or behind a scroll. For a table that is usually the row actions at the far right. Where the PR adds a column, compare the header cells with the body cells: a hand-built detail row goes one cell short and every column after it shifts.

**A click that works does not prove a person can reach the control.** Playwright scrolls any container to reach an element, including an `overflow: hidden` one a person cannot scroll. So a passing click on a clipped button proves nothing. The measurement and the screenshot do. The scripts themselves scroll only the window, so a mark or a screenshot never hides the clipping.

## Screenshot or recording

Before capturing, ask: **could a reader who never saw the steps tell from this one image that something is wrong?**

- A layout bug passes the test. The overflow, the clipped label and the wrong colour are all in the frame, so it gets a marked screenshot.
- Some bugs only exist relative to what came before, and they fail the test:
  - An action that should change state and does not: a filter or tab that keeps the old page, a submit that leaves the form as it was.
  - An action that changes state it should not: a sort that resets the filter, Back landing somewhere else.
  - Anything that needs time: a click that does nothing, a flicker, a spinner that never stops, focus landing in the wrong place.

Record those. **The tell:** if you find yourself writing an earlier step into a screenshot's label ("after clicking Save", "just switched to the Archived tab"), the label describes a sequence one image cannot show.

### Marked screenshots

A screenshot of a whole page does not say where to look. Give the step that takes it a `mark`: a red box around the target, with a label of a few words on its top edge.

- The box hangs off `<body>`, fixed and click-through, so the container that clips the element does not clip the box. A box half outside its container is the clipping, shown.
- It is drawn where the element is at that moment, so it goes on the step that brings the element to its final place.
- The cursor is never in a screenshot.

`"fullPage": true` captures below the fold, and is for layout findings only.

### Recording

`record.mjs` films the flow at a constant 25 fps, with a cursor that glides to each control and a ring where it clicks. Text appears in a field one character at a time. When `ffmpeg` is installed, the clip is trimmed to start after `setup`, so login and navigation stay out of it. It is then converted once to H.264, at most 1280 wide.

**Write the checks for what a user should see.** A real bug then fails one. The exit code says what the take shows:

| Exit | Outcome | Files kept | Meaning |
|---|---|---|---|
| 0 | caught | `<name>.mp4`, `<name>-end.png` | A check failed: the bug is on video. |
| 1 | missed | none | Every check passed: this take did not catch the bug. |
| 2 | broken | none | The flow or its setup could not run. Fix it with probe. |
| 3 | stopped | both | An action could not be performed. Open `<name>-end.png` and the printed accessibility tree, then decide whether it is the bug (a disabled or covered control) or a wrong step. |

**A take that misses the bug is not proof.** The clip is a second reproduction, made after the finding, and an intermittent bug can fail to happen in it. A missed take deletes its clip, because a clip of the app working argues against the finding. Try at most two more takes. When none catches it, cite no recording and say so on the proof line:

```
*Verified: the second click is dropped in 1 of 3 tries; not caught on video.*
```

Give the step that acts a `mark` on the control. The box goes up a second before the action, so a viewer finds it first. A caught clip ends 3 s after the failing check starts, which is enough to show nothing happened. Keep clips to the reproduction: seconds, not minutes. GitHub caps video at 10 MB on free plans.

Without `ffmpeg`, the clip stays WebM and untrimmed, so the login is in it. Log in once with probe and `session`, and keep `setup` to navigation.

## Keeping the evidence

Move each keeper into `<state>/<pr|mr|change>-<N>/shots/` and name it for what it shows: `table-overflow.png`, not `screenshot-1.png`. Keep the end-state screenshot next to every clip and cite both. It is what a reader skimming the PR sees without pressing play.

Cite each file from its comment, **after** the proof line, by its path relative to the notes file:

```
*Verified: at 1440px the actions column sits behind the container's edge; the Delete button is unreachable.*
*Screenshot: shots/table-overflow.png*
*Recording: shots/delete-does-nothing.mp4*
```

Posting takes the text above the proof line and uploads these files into the same comment with `scripts/upload.mjs`. A path above the proof line would be pasted into the comment as text.

**Never present a component render or an unstyled DOM dump as validation.** If the app will not run, say so and name the reason.
