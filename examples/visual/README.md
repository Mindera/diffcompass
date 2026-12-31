# Visual Review

For a comparison inside a code review, run `bun run demo:retries` and choose
**Media → Open visual review**. Switch to **Changes** and back to keep drafts
and zoom. The [retry demo](../retries/) has no live agent for corrections.

Try the standalone Saved Trails example from the DiffCompass checkout with Playwright Chromium and WebKit installed.

```sh
bun run demo:visual
```

Choose **Request capture** and change the size, orientation, text scale or appearance.
Keep the original steps for the demo. The helper renders a new pair of screenshots
and measures whether the button label fits. It simulates iOS with WebKit and other
profiles with Chromium. Corrections still need an implementing agent.
Closing this disposable demo removes its temporary files.

[Request form](../../docs/images/visual-request.png) · [Returned comparison](../../docs/images/visual-captured.png)

## Review with an attached agent

Start a resumable review with the same example.

```sh
bun run src/cli.ts --mode visual --attached --open --visual-file examples/visual/review.json
```

The CLI opens a local review and waits for the launching agent to serve the bridge.
Running the command alone lets you inspect and mark the captures. An agent must
claim corrections and return new captures for the review to update.
Run `bun run test:visual` with Playwright Chromium installed to exercise both sides
automatically in a disposable session.

## Request another configuration

Start from an existing case. Choose a platform and preset or enter custom dimensions.
Swap width and height to rotate. Adjust text scale, light or dark appearance and the
steps to reproduce the state. Each request adds a pending entry. Withdraw it at any
time, or retry or dismiss an unavailable capture. Pending work blocks approval.
Approval excludes unavailable cases. Per-case counts summarize the latest checks
and unverified behaviours. Select a case to inspect the evidence and its source.

## Review in a narrow browser

At 760 CSS pixels or less, use the profile button below the header to switch
configurations, request a capture or cancel the review. Swipe right for the
reference and left for the result in Fit mode, or tap the two view buttons.
The layout menu keeps side-by-side, stack and overlay available
when the media supports them.

Pinch to zoom. Drag to pan while zoomed, or choose **Select area** before
drawing on the result. **Reset zoom** restores swipe navigation. The bottom
bar opens decisions, checks and feedback. Tap a linked decision to inspect
its target. Choose **Request a change** to attach it to feedback.

[Phone comparison](../../docs/images/visual-phone.png) · [Recording range](../../docs/images/visual-phone-range.png) · [Feedback sheet](../../docs/images/visual-phone-feedback.png)

The local demo listens on the computer's loopback address. Use responsive
browser mode on that computer for a phone preview. Run
`VISUAL_WEBKIT=1 bun run test:visual` for the optional WebKit smoke test
alongside Chromium touch tests.

## Review motion

In `bun run demo:visual`, choose **Recordings** beside the title. All three demo
profiles have both views. The result deliberately takes 950 ms to collapse a row
so you can compare it with the 300 ms reference. The playback speed applies to both.
Use **Screenshots** to return to the still comparison for the selected profile.
The demo helper only generates new screenshots.

The review groups a screenshot case and a recording case when they have the
same platform, dimensions, device, text scale and appearance. If multiple cases
of either type match, they stay separate. Each retains its own feedback and
history. Approval covers both media types. Set `comparisonNote` on a result to
display a short highlighted explanation next to its source.

Play pauses and resumes both muted MP4s together. Drag the timeline to scrub,
or choose 0.5× or 0.25×. The shorter recording holds its last frame.
Use recordings with aligned starts. Playback uses browser media clocks with
drift correction, so it cannot guarantee frame-accurate synchronization.

Step through the result with the previous and next frame buttons or the comma
and period keys. Both recordings seek together. The viewer reads presentation
times from ordinary MP4 sample tables. For unsupported timing data it labels
the controls as 33 ms steps. Browser seeks can still vary by codec.

Choose **Select range** and drag in either direction across the timeline. You can
also enter start and end times in seconds. Drag either blue handle to resize the
range. With a handle focused, arrow keys move it by 1 ms, or 100 ms with Shift.
Hover over the timeline and choose **×** to clear the playback range while keeping
your notes. The button stays visible on touchscreens. **Loop** repeats the interval at the
chosen speed. **Mark range** attaches it to the current note. When adjusting an
existing selection, use **Apply range** to update the note. **Clear range** exits
the playback selection and keeps marked feedback. The orange bar returns to the
marked interval. Each note carries `timeMs` and an optional `endTimeMs` in
milliseconds. Rectangles stay fixed for the interval. Use separate notes for
targets that move.

Hover over a timed decision to pause at its timestamp. Choose **Mark time** for
a timing note, or **Select area** to mark one or more regions at a single time.
Scrubbing away hides the marks. Use **Go to** in Correction to return to them.
Choose **Add another note** to keep a note and mark another moment. Orange
markers above the timeline jump to notes. Select a queued note to edit it or
use × to remove it. Send up to 12 notes together. Drafts remain in the current
tab until sent. A new recording opens at the earliest feedback time when available.
Overlay and pixel differences apply to still images only.

![Timed decision highlighting the collapsing row](../../docs/images/visual-motion.png)

Use two `--media` MP4s or an MP4 pair in a manifest. Each MP4 can be up to 100 MiB.
Use a browser-supported codec such as H.264. Add `timeMs` (integer milliseconds from
the start) to structured decisions, unverified behaviours and checks. Corrections
carry `timeMs` and an optional set of normalized regions. Return a fresh MP4 for
recording corrections. Run `bun run test:motion` to exercise this workflow.
Regenerate the public clips with `bun scripts/record-trails.ts` using Chromium, WebKit and FFmpeg.

## Compare captures

Start **Side by side** or choose **Stack** for wider images. **Overlay** blends
from the reference at 0% to the result at 100%. Toggle **Difference** in the Overlay tools to highlight changed
pixels in pink. Toggle it off to return to the same blend and alignment. Use **Zoom to change** to center the bounds of the changes.
In **Overlay**, choose **Align result** to drag the result over the fixed
reference. Use arrow keys for one pixel or Shift and an arrow for ten.
Enter offsets, a uniform scale or a rotation, or turn by 90°. Choose **Crop**
and drag a rectangle to restrict the comparison to that region. **Reset
alignment** restores the original geometry. Adjustments stay in this tab
per result. Feedback coordinates refer to the original result.

Different sizes start at native scale with the top left corners aligned.
Difference counts only overlapping pixels inside the crop. Rotation and
scaling can introduce differences through resampling.

When you send a correction, reply or follow-up in Overlay or Difference,
the agent receives a marked PNG of the full comparison and the current
settings. Difference includes the pixel counts and percentage. Large previews
are reduced to fit 2 megapixels and 2,400 pixels per side. Switch to Side by
side or Stack to send without a preview. Entire review messages stay text-only.

Choose **Fit** or a zoom from 100% to 400%. At 100% each capture pixel occupies
one CSS pixel. Scroll or drag either zoomed image to move both. **Reset zoom** returns both
images to Fit and preserves your selections. Switching views keeps the zoom.
Changing cases resets it.

For a single area, hold **⌘** on Mac or **Ctrl** elsewhere and drag on the
result. Release to return to normal panning. For repeated selections, choose
**Select area** and drag on the result. Each drag adds a numbered area
to the same correction, up to 12 areas. Hover over a draft box and click **×** to remove just that area. On touch
screens the button stays visible. **Undo last** and **Clear all** are also available. Choose **Done selecting** or press Escape to return to panning.
All areas share one note. [See multiple selections](../../docs/images/visual-selections.png).

Difference compares the browser's decoded RGBA values at original resolution
with zero tolerance. Use still captures up to 16 megapixels and 16,384 pixels per
side. An exact match does not approve a review or establish interaction behaviour.

[See the overlay](../../docs/images/visual-overlay.png) · [Inspect the pixel differences](../../docs/images/visual-difference.png)

Before handoff, [check the actual dimensions of every pair](../../skills/diffcompass/VISUAL.md#match-capture-dimensions).
Render again at the intended viewport and export scale. Never stretch an image
to force a pixel match. Explain unavoidable mismatches in `comparisonNote`.

## Inspect an agent decision

![One pinned decision highlights three removal controls on the result](../../docs/images/visual-decisions.png)

Hover or keyboard-focus a linked decision to see its regions on the result.
Click or tap to pin them. Select an outline to return to the decision, or
choose **Request a change** to attach every region to a correction. Escape
unpins the highlight. Unverified behaviours and checks support the same controls.

For every visible decision or unverified behaviour, [measure its targets](../../skills/diffcompass/VISUAL.md#link-visible-decisions) and use
`{"text":"…","regions":[{"x":0.2,"y":0.7,"width":0.6,"height":0.1}]}`.
Checks accept the same optional `regions` field. Use up to 12 rectangles per
entry, measured on the result for that configuration and version. Divide
horizontal coordinates and widths by capture width, and vertical coordinates
and heights by capture height. Account for scroll and cropping. Leave out
regions when the claim has no visible target. Fresh captures need fresh bounds.

## Choose the scope of feedback

- **Current case** — Type a correction without selecting an area or time. The
  agent returns a new result for this case.
- **Selection** — Mark an area or time, or pin a decision and choose **Request
  a change**. Attach more decisions to combine them with manual areas. For
  different recording times, use **Add another note**.
- **Entire review** — Send a message across all cases, including those outside
  the current filters. Replies appear in the same panel and leave captures
  unchanged. Switch back to the case to continue its separate draft.

Sent messages survive resume. Pending replies must arrive before approval.
Unsent drafts are local to the open page.

For changes involving motion the agent should include paired recordings
up front. If a screenshot lacks them, choose **Request recording** and
describe the gesture. Once the agent supplies both MP4s, switch between
**Screenshots** and **Recordings** on that case.

Check **Question only** and choose **Send question** for a written answer
about the current capture or selection. The answer stays with that version
in Feedback and the tracker. It preserves the capture and its acceptance.
Leave the box unchecked to request a change with updated evidence.

**Send feedback**, **Send question** and **Send message** deliver feedback immediately.
The review stays open while the agent responds.

Open **Feedback tracker** to see drafts, capture requests, corrections and
review-wide conversations across all cases, including filtered cases.
Choose **Message about entire review** there to start a general conversation.

- **Pending** means the request is queued.
- **In progress** means the agent has claimed the request. If the claim
  expires before a reply, the request returns to Pending.
- **Waiting for your input** means the agent asked a question. Choose
  **Reply to agent** to clarify the same correction without withdrawing it.
- **Out of date** means a related change invalidated a capture. The agent
  can refresh it without a second correction. Approval waits for the update.
- **Ready to verify** means the agent returned a new capture. Choose
  **View update** to inspect it and use the version picker to compare with
  the original. **Accept update** optionally marks that capture as accepted.
  **Undo** clears the mark. A new capture needs its own mark. You can approve
  the whole review without marking each update individually.
- **Answered** shows the reply to a general message.

Drafts, outstanding requests and viewing an older result prevent approval.
Use the tracker to revisit them. Withdraw a correction only if you no longer
want it. Withdrawal removes the marks and rejects late replies. When work
is complete, the agent should return the updated capture to the original
request so the review keeps its history.

## Try a correction

1. Compare the compact portrait cases at 100% and 160% text. At 160%, the
   implementation truncates “Explore more trails”. Choose **Select area**, drag around the button on
   the result and ask for the full label. Send the correction.
2. The attached agent receives the case, both local capture paths, the note and
   the selected rectangles expressed as fractions of the result from its top left.
   The browser test reproduces the fault in [trails.html](trails.html) at
   `?scale=1.6#before`, removes the 205 px cap in the browser, verifies that the
   label fits and takes a fresh screenshot.
3. Check the update beside the same reference. Choose **Original** to see
   the previous capture with your mark. The other cases keep their own results.
   Approval covers the whole review. It never changes a baseline.

The Android and iOS profiles use Chromium and WebKit browser simulations.
The PNGs show settled states. They establish neither native behaviour nor
animation quality.

![The clipped button marked for correction](../../docs/images/visual-review.png)

[See the fresh capture returned in the same case](../../docs/images/visual-update.png)

## Bring your own captures

For a quick comparison, replace `--visual-file …` with
`--media reference.png --media result.png`. For multiple configurations,
copy [review.json](review.json). Paths resolve relative to the manifest.
Use a stable unique case ID, platform, a `profile` with `device`, `width`, `height`,
`textScale` (percentage) and `appearance` (`Light` or `Dark`), reproduction steps, reference source and
result source including the build and capture method. Record agent decisions,
unverified behaviour and checks for each result. Each check names its origin,
status (`passed`, `failed`, `inconclusive` or `unverified`) and evidence including
who or what verified it.

Use a distinct case ID for each state, platform and configuration. Add the same
optional `"state": "After removal"` label to related cases across platforms
(up to 160 characters). Large reviews fall back to grouping by steps when a
state label is absent. Legacy `configuration` strings still work. Search and
platform or status filters narrow the list. Approval covers all captured cases,
including hidden ones.

Each PNG, JPEG, WebP or GIF can be up to 15 MiB and each MP4 up to 100 MiB.
The 6 GiB session media budget includes updates and reserves space for pending
replies at the per-file maximum (one file per correction, two per new capture).
The manifest and session JSON each have a 20 MiB limit.

Run `bun run test:coverage` to exercise 23 states on two platforms with reused
public demo captures, including filtering, correction, resume and approval.
Use only captures suitable for sharing with the attached agent. Resume with
the printed `--resume` command. A visual session cannot switch to a code review.

## Agent response

Use the [attached bridge loop](../../skills/diffcompass/VISUAL.md#serve-the-review).
Read with `next` or `watch`, then use `bridge claim` to start work on an event.
`bridge release` returns it to Pending. Use `bridge ask` for clarification
and `bridge update-case` for related captures.
For a `visual.capture`, send the JSON below with two additional fields,
`reference` (absolute path to the fresh reference) and `referenceSource`.
If the requested state cannot be reproduced, send `{"unavailable":"reason"}`.

For a `visual.correction`, return JSON through `bridge respond --file` with the
claimed event ID and lease. Use an absolute path to a new capture on the
server's machine. Include updated evidence. Prior checks stay with the old version.

```json
{
  "result": "/absolute/path/to/updated.png",
  "source": "Chromium · demo v2",
  "decisions": [{
    "text": "I let the button grow to fit the text.",
    "regions": [{"x":0.152778,"y":0.734375,"width":0.694444,"height":0.076563}]
  }],
  "unverified": ["Focus after deletion and removal animation."],
  "checks": [{
    "name": "Show the full label at 160%",
    "origin": "Reviewer request",
    "status": "passed",
    "evidence": "Playwright measured scrollWidth <= clientWidth on the label."
  }]
}
```

Acknowledge the response with `bridge ack`, then keep polling. Approval
or cancellation ends a visual review.
