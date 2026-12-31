# Roadmap

See [the latest release](https://github.com/Mindera/diffcompass/releases/latest),
the [feature catalogue](docs/features.md) and the [getting started guide](README.md#run).
[Release history](docs/roadmap-history.md) covers earlier milestones.
[Research notes](RESEARCH.md) preserve dated experiments and handoffs.

## Current work

Use [open issues](https://github.com/Mindera/diffcompass/issues)
and [open pull requests](https://github.com/Mindera/diffcompass/pulls)
for live status. See the [release hardening backlog](#release-hardening-backlog)
for remaining distribution work.

At the 31 December 2026 review, two items were open.

- [Checkout demo resume (#77)](https://github.com/Mindera/diffcompass/issues/77).
  The [fixture](docs/development.md#checkout-fixture) now uses the workspace
  layout required by the CLI. The fix is pending release.
- [Claude adapter hardening (PR #78)](https://github.com/Mindera/diffcompass/pull/78).
  Approved and awaiting merge by the owner.

## Released baseline

Release notes appear newest first. Each section describes that version at release time.

## Released in v2.9.1

- **Briefing cards slide as you navigate.** Next moves the card left and
  Previous moves it right. With reduced motion enabled, cards switch instantly.
- Watch the new Briefing, guided tour and Visual Review tutorials in the README.
  From a source checkout, run `bun run demo:retries` to trace a retry bug and
  open the Saved Trails comparison from Media.

## Released in v2.9.0

- **Introducing Visual Review.** See how a change looks and behaves
  before you approve it. Ask your agent for a visual review or open
  one from the Media tab.
- Compare screenshots or play recordings in sync. Mark an area or a
  moment to ask a question, request a fix and review the result in place.
- **The guided tour has a new layout.** Move between stops with smoother
  transitions, expand details inline and ask questions without losing
  your place.
- **Read the Briefing at your own pace.** Step through one section at a
  time or open the full document.
- **What’s New** shows what changed since your last update. Revisit
  earlier releases in Settings.

## Released in v2.8.1

- Monaco and Shiki use the shebang to highlight extensionless Node.js, Python,
  Ruby and shell scripts in the Changes tab. Each revision uses its own
  interpreter, even when the first line is outside the visible diff.

## Released in v2.8.0

- Any agent CLI, such as Grok, can run tours through the new
  [custom adapter](docs/agent-adapters.md#custom-agent). Set
  `DIFFCOMPASS_CUSTOM_AGENT_COMMAND`, and optionally
  `DIFFCOMPASS_CUSTOM_AGENT_LABEL`, then choose `--agent custom` or
  `"agent": "custom"` in `.diffcompass.json`. DiffCompass cannot restrict that
  command's tools, and the diff is sent to its provider.
- Briefings explain the caller's contract and leave straightforward mappings,
  grouped cases and defaults in the cited excerpt instead of restating them.
  **Regenerate Briefing** applies this to saved briefings.

## Released in v2.7.3

- Click **Before** or **After** in a briefing to open the full saved file in
  the Evidence pane with the cited lines highlighted.
- Open both revisions to compare them in equal halves, Before above After.
  Each scrolls independently. Close either revision to give the other the
  full pane.

## Released in v2.7.2

- Briefing excerpts show additions and deletions from the saved Git diff even
  when a passage cites only one revision. Monaco and Shiki both show the line
  markers in Split and Unified views.
- In Unified view, before and after citations for the same file share one
  header. Each line range opens its revision, and **Ask** includes both excerpts.
- Clicking or tapping outside the full-file dialog returns focus to the range
  or button that opened it. Dragging to select code keeps the file open.

## Released in v2.7.1

- Briefings show paired Markdown citations as one diff in Monaco and Shiki.
  Either line range opens the full file at that revision. Reopening a saved
  briefing applies the fix to its existing citations.

## Released in v2.7.0

- Briefing passages show the lines they cite. Paired before-and-after excerpts
  appear as a split or unified diff, including when the code moved between
  files. Repeated citations link back to the first excerpt.
- Open either line range to read its full saved revision in your preferred
  renderer, Monaco or Shiki. The file opens with syntax colors and the cited
  lines highlighted. **Back to briefing** returns to the passage.

## Released in v2.6.5

- **Request changes** opens the comment dialog even when the review already has
  inline comments. The overall note is optional in that case, and cancelling
  keeps the review open.
- **Resume tour** appears after you enter and pause a tour. You can read the
  briefing and inspect its cited files while the tour prepares, then start it
  when you are ready.

## Released in v2.6.4

- Briefing and tour writers trace callers and guards before describing behavior
  or asking a review question. Briefing sections lead with their main point and
  label inferred reasons for a change.
- Preserve the author's stated intent in long reviews and keep each retained
  acceptance criterion intact.
- Let attached agents pass complete bridge events to workers in private files
  with `diffcompass bridge next --save-dir`.
- Reopen older reviews whose saved planning notes exceeded the limit when a
  glossary warning was appended.

## Released in v2.6.3

- Open agent-requested tours as soon as the briefing and its source evidence
  are ready. The agent prepares tour stops and any enabled findings while the
  reviewer reads.
- On resume, open an older tour's saved briefing while the agent prepares the
  stop where the reviewer left off.

## Released in v2.6.2

- Pass review patches to Copilot through its file-reading tool instead of an
  unsupported `.diff` attachment, retaining private temporary files and cleanup.
- Remove the shared 40-excerpt Briefing quota. Keep verified citations across
  generation, saved sessions and exports; regenerate older capped Briefings to
  recover omitted source links.
- Keep diagram text sharp after zooming or expanding an embedded map, retain
  its title in Present mode, and reopen hidden evidence when the same arrow or
  node is selected again.
- Keep the current tour stop's explanation, More detail, notes and code links
  together above progress for preparing the next stop.

## Released in v2.6.1

- Restore Copilot CLI launches after removal of its `--no-remote` flag. Keep
  session syncing disabled through the compatible `--no-remote-export` alias.

## Released in v2.6.0

- Select `--mode changes`, `--mode briefing`, or `--mode tour` for a diff-only
  review, a briefing without tour generation, or a briefing with a guided tour.
  Retain the selected mode on resume and reuse a completed briefing when the
  reviewer explicitly starts a tour later. Keep `--start-tour` compatible.
- Show tour coverage separately from review completion, including a Not covered
  list for omitted and partially covered changes. Group related source ranges
  across files in a focused before/after view with full-file navigation.
- Separate concise stop summaries from expandable detail and captured-source
  notes. Keep Resume tour visible as a floating control while paused, and retain
  the same stop and drafts when returning from source inspection.
- Track source fingerprints, relocate unchanged evidence after line shifts,
  and flag changed, missing or ambiguous evidence as stale. Preserve reading
  metadata and evidence in saved sessions and Markdown/HTML exports.
- Prepare the briefing, tour steps and findings independently after shared
  analysis. Open the briefing when ready while the remaining work continues,
  with progress, failure and retry states.
- Keep Refresh available when GitHub rejects publication because the PR head
  moved. Preserve comments, recover older stuck sessions, and find an existing
  published review before retrying so a lost response does not create duplicates.
- Handle review publication in the browser when no agent is selected.

## Released in v2.5.3

- Remember Split/Unified and Scroll/Wrap globally across repositories, worktrees
  and new or resumed reviews, with separate desktop and mobile preferences.
  Migrate existing choices and keep newer preferences when older sessions reopen.
- Find Kotlin class and type references across repository files without a
  language server, following packages and imports, including aliases. Keep
  unrelated names and lexical shadows separate, and explain when ambiguous or
  unsupported lookups need a fallback. Compiler type inference, dependency
  sources and KMP source-set selection still need a project-aware provider.

## Released in v2.5.2

- Keep the stop-comment form usable after saving, so reviewers can add comments
  on other stops and edit earlier comments without reloading. Preserve drafts
  and allow retry when a save fails.
- Strengthen tour-generation and attached-agent instructions to ground review
  questions in inspected control flow, verify state transitions, and distinguish
  supported behavior from uncertainty instead of inventing a review concern.
- Stabilize Monaco's What changed browser checks by waiting for file navigation
  before clicking the summary control. Capture traces when these checks fail.

## Released in v2.5.1

- Keep Media limited to supplied `--media` files by default and hide its tab
  when none were supplied. Changed PNGs retain their before/after view in Changes.
  Include them in Media with `--media-include-changed-images` or the repository
  setting `media.includeChangedImages`; load these images only when viewed and
  retain the choice across resume.
- Find Kotlin declaration and usage candidates in the current file without
  installing a language server. Respect explicit scopes and shadowing, report
  partial parses, and prioritize selected source in the bounded text fallback.
  Cross-file and type-dependent resolution still need a project-aware provider.
- Prevent Monaco's first click or context-menu click from scrolling the review
  to the previous cursor position. Preserve Shift-click and drag selection in
  split and unified views.

## Released in v2.5.0

- Give Tour, Questions and Comments their own sidebar tabs, preserving drafts,
  reading positions and tour progress. Keep a stop-comment draft attached to its
  original stop when navigating before saving.
- Open a Briefing excerpt's filename in Changes, pause the tour, and return with
  Back to Briefing without losing the reading position or selected evidence.
- Resize the evidence pane beside a presented diagram on desktop or below it on
  narrow screens, with pointer and keyboard controls and remembered dimensions.
- Accept author-stated Briefing context from a text file with `--intent-file`.
- Resolve Kotlin references through an installed `kotlin-lsp --stdio` or
  `kotlin-language-server`, retaining the selected source column and explaining
  name-search fallbacks. Project support depends on the chosen provider; a
  compatible language server must be installed separately.
- Confirm Monaco comment deletion inline with themed Cancel/Delete controls,
  keyboard cancellation and retryable errors.
- Add sidebar screenshots and a README demo video. Stabilize browser checks
  around editor readiness, tab visibility and pending requests during teardown.

## Released in v2.4.0

- Remember the preferred diff renderer across new and resumed reviews, including
  different repositories and browser ports.
- Remove clean, tool-owned PR worktrees when a review finishes. Keep open or
  modified workspaces, and recreate a removed workspace at its recorded revision
  when resuming a completed review.
- Publish live review and attached bridge URLs in the private session lock so
  external tools can reopen a running review. Remove them on shutdown and replace
  stale locks on resume.
- Discover domain vocabulary in `GLOSSARY.md` as well as `CONTEXT.md`, respecting
  the nearest glossary and keeping same-folder glossary files as separate models.
  Show the supported code-analysis languages in About.
- Hide the diagram's duplicate component-details card inside Briefing diagrams.
- Add internal change-fact, caller, import-resolution and Briefing coverage
  analysis, with bounded captured-tree scans and optional matching CodeGraph
  indexes. These helpers are not yet connected to Briefing generation.
- Return promptly from timed-out commands even when a child process keeps an
  output pipe open.

## Released in v2.3.1

- Make Markdown previews follow Split/Unified in both Shiki and Monaco. Unified
  keeps unchanged blocks and list items once; changed list items and table rows
  receive precise highlights instead of coloring the whole container.
- Keep Briefing diagrams expanded in Present when selecting code evidence, with
  the evidence beside the diagram on desktop and below it on narrow screens.
- Show why “Since last review” is unavailable in the comparison-range menu when
  a checkpoint is needed or the tour is active.
- Specify the generated dry-run plan schema and allow up to two correction
  attempts for malformed plans while retaining strict source validation.
- Stabilize browser checks around navigation and suggestion menus, and introduce
  Briefing in the README with fresh screenshots and a dedicated guide.

## Released in v2.3.0

- Install and update release binaries without the GitHub CLI. Publish the
  macOS/Linux and Windows installers with checksums, preserve saved reviews on
  update, and verify installation from the release's own scripts and latest links.

## Released in v2.2.4

- Inspect captured repository source to fill missing Briefing diagram bindings,
  validate exact quotes and element IDs, and explain unavailable evidence.
- Preserve the Briefing reader when opening source across tour phases and
  returning from Changes. Fix Monaco gutter colors and Briefing code spacing.
- Include the Sustainable Use License 1.0 in release packages.

## Released in v2.2.3

- Open saved and newly prepared Briefings in their own tab by default, while
  respecting the automatic Briefing preference.
- End the Briefing with a code-tour action when a tour is available. Open Changes
  at the current stop, including after exiting a tour, without resetting progress.

## Released in v2.2.2

- Use the shared Archify viewers for every supported Briefing map family:
  sequence, architecture, lifecycle, data model and domain. Keep native call
  trees consistent across the live reader, preview and offline export.
- Start with the whole diagram visible. Preserve exact code bindings, selection,
  user zoom and evidence scroll position. Keep saved viewers pinned to their
  Briefing snapshot, with an explicit element-list fallback if unavailable.

## Released in v2.2.1

- Finish outcome-first Briefings with shared code renderer preferences,
  split/unified diffs, scroll/wrap controls, adjustable side panes and a wider
  reading column. Review generated sequences for missing causal steps.
- Allow approval or change requests without an extra summary when inline review
  comments already exist. Stabilize the browser checks used for release.

## Released in v2.2.0

- Add a persistent, outcome-first Briefing alongside Changes. Titles explain the
  concrete outcome; prose, captured code diffs, and diagrams follow one story.
- Keep all implementation excerpts as before-and-after diffs, including diagram
  evidence, questions, and offline exports. Invalid source bindings remain explicit.
- Inspect messages, components, states, entities, relationships, calls, and domain
  concepts through one evidence pane. Diagram and card selection work in both
  directions, with an element-list fallback for ambiguous renderer identities.
- Track the section in view, resize both side panes from their inner edges, and
  remember reading position and inspected evidence for the same saved document.
- Preserve captured question context through regeneration and provide a mobile
  evidence sheet, legacy-session overview, and standalone HTML/Markdown exports.
- Show repository and branch context in the briefing, document GitHub as the
  officially supported pull-request provider, and fix upward Monaco tour scrolling.

## Released in v2.1.5

The v2.1.4 publication was cancelled before release; its fixes are included here.

- Preserve labelled initial and final state-machine transitions in interactive
  lifecycle maps. Explicit boundary nodes also retain states that can either
  exit or continue. Dense event labels use a roomier layout when needed, with
  all arrows and labels preserved and the normal collision checks retained.
- Check labelled lifecycle boundaries with the bundled renderer during package
  verification, so CI and release builds cover the reported fallback case.

- Preserve unchanged What changed panels across Monaco rerenders so Retry clicks,
  focus, and expanded details survive background updates. Add a browser regression
  that forces a rerender between mouse-down and click and verifies actual recovery.
- Skip Monaco browser jobs for documentation-only changes. Application, test, and
  workflow changes still run every browser group, and the required check rejects
  failed, cancelled, or unexpectedly skipped jobs.
- Add a copyable agent installation prompt to the README, covering prerequisites,
  GitHub access, PATH, bundled skills, and setup verification.

## Released in v2.1.3

- Add a Markdown feature catalogue that renders on GitHub, link it from the
  README, and explain how to download and open the interactive HTML catalogue.
- Update the bundled skill to skip findings by default for ordinary tours of
  the user's own or agent-written changes and enable findings for explicitly
  requested PR tours. Explicit requests override either default; direct CLI
  defaults remain unchanged ([PR #17](https://github.com/Mindera/diffcompass/pull/17)).

## Released in v2.1.2

- Point release checks and bundled macOS/Linux/Windows installers directly at
  `Mindera/diffcompass`. Existing installations can upgrade through GitHub's
  redirect from the previous repository address.
- Simplify installation and update instructions, link the interactive feature
  catalogue, refresh README screenshots, and preserve detailed usage and
  contributor instructions in separate guides.
- Pin all CI and release actions to full commit SHAs to meet Mindera's workflow
  policy ([PR #16](https://github.com/Mindera/diffcompass/pull/16)).

## Released in v2.1.1

- Fix Monaco refresh cancellation and bind iframe callbacks to their current
  mount so delayed failures cannot invalidate a replacement editor ([PR #13](https://github.com/Mindera/diffcompass/pull/13)).
- Improve browser checks for editor readiness, review-collapse scrolling and
  discussion reloads, preserve original failure diagnostics, and remove checks
  that only inspect source text ([PR #12](https://github.com/Mindera/diffcompass/pull/12),
  [PR #13](https://github.com/Mindera/diffcompass/pull/13),
  [PR #14](https://github.com/Mindera/diffcompass/pull/14),
  [PR #15](https://github.com/Mindera/diffcompass/pull/15)).
- Include the updated feature guide, availability documentation and research
  history ([PR #11](https://github.com/Mindera/diffcompass/pull/11)).

## Released in v2.1.0

| Change | Delivery | Scope and boundary |
| --- | --- | --- |
| Sequence Code steps and earlier fixes | [PR #3](https://github.com/Mindera/diffcompass/pull/3), `73f9247` | Resizable/collapsible pane, eager saved excerpts, candidate lookup and source return; native Call-flow consolidation, map preferences, optional-guidedViews guard, impact recovery and final-commentary filtering. Overall impact diagnostics still lack export parity. |
| Lifecycle layout and source return | [PR #4](https://github.com/Mindera/diffcompass/pull/4), `e19cd7e` | Branching/looping state maps, collision checks and source-return context with Mermaid fallback. |
| Opt-in Monaco and review interactions | [PR #5](https://github.com/Mindera/diffcompass/pull/5), `57bf907` | Normal Diff renderer selector, Shiki default. Captured source, lazy editors, inline edit drafts and comments/PR threads reuse the session. This is merged app code, beyond the original isolated prototype. |
| GitHub-native suggestions | [PR #7](https://github.com/Mindera/diffcompass/pull/7), `13951a2` | Queue/return saved edits; confirm selected suggestions and head for neutral COMMENT publication. Apply locally remains separate. Exact ranges and durable receipts bound publication/retries. |
| What changed and parser evidence | [PR #6](https://github.com/Mindera/diffcompass/pull/6), `ffc7bf4` | Tour-agent explanations plus collapsed TS/TSX/Kotlin details, source links, tour evidence and separately disclosed explanation/parser export coverage. |
| Phase-anchoring regression checks | [PR #8](https://github.com/Mindera/diffcompass/pull/8), `af709b1` | Tests for existing same-turn geometry correction during delayed image decoding; no production changes. |
| Monaco What changed and draft recovery | [PR #9](https://github.com/Mindera/diffcompass/pull/9), `607e18b` | Same panel in both renderers. New tours require all-file explanation coverage, with at most two repairs; old tours are not backfilled. Refresh/failure retains drafts and old models; stale saves remain blocked. |

Current navigation is **Diagrams → Architecture & design / Blast radius /
Call flows / Sequence diagrams / Data & lifecycle**. v2.0.0 uses Maps.
The per-file **What changed** panel appears in Diff mode outside the guided tour
and proposal previews, in both renderers.

Latest PR #9 reports 962 passing tests, browser/package checks and seven passing
CI checks; it also retains a macOS explorer-height failure reproduced on base.
These are attributed reports, not fresh app tests by the docs agent. Earlier
pointer matrices, badge timeout, socket and navigation failures remain dated
evidence; later successes do not erase them or certify every browser/device.

## Cancelled work

**Decision log was scrapped by the user.** It is not a planned capability or
pending merge. Its earlier implementation, verification and all 17 product
assumptions remain in RESEARCH as historical evidence only.

## Unconfirmed proposals

The [October research notes](RESEARCH.md) mention extracting reusable lessons
from review feedback into agent skills. No current owner or delivery milestone
was confirmed in the December review.

## Prototypes and research

- The [viewer lab](prototypes/diff-viewer/README.md) and
  [language-support probe](prototypes/language-support/README.md) are now in main.
  Monaco's optional app renderer is separate from the lab's historical rollout
  state. The language probe remains research, not a bundled project-aware
  Kotlin/Android/KMP provider.
- A curated provider layer remains incomplete. Highlighting, hover and source-only
  fixtures do not establish compiler-grade IDE support.
- Specialized Shiki fallbacks and device/performance limits remain. Scope-fold
  arrows were dropped; inline context controls remain. See
  [Monaco behavior](docs/features.md#optional-monaco-renderer) and the attributed evidence.
- React Flow, CodeMirror and further provider candidates remain research-only
  alternatives; no new dependency or replacement is promised by this docs work.

## Delivered product refinements

These seven workstreams shipped in v1.1.25. The table records their original scope.

| Workstream | Delivered scope |
| --- | --- |
| Revision-aware re-review | Source checkpoints, revision history, Full change / Since last review, and review-state reconciliation. |
| Needs your attention | Configurable evidence briefing, review cues, effort estimate, and expandable diagrams. |
| Finding lifecycle | Explicit dispositions, reviewer notes, structured evidence, and reassessment after refresh. |
| Symbol Peek | Definitions/usages, navigation trail, and bounded provider discovery with repository-search fallback. |
| Navigation and scoped discussion | Keyboard shortcuts, focus mode, and line/range/stop/review conversations. |
| Adaptive diagrams | Evidence-gated state-machine and data-model views. |
| Issue assessment | Explicit acceptance criteria from one trusted closing issue or a local task, with cited implementation evidence. |

Fetching related issues and older PRs remains outside the current issue-assessment
scope. Revisit it only with an explicit product decision about provider access
and privacy.

## Release hardening backlog

The repository is public under the [Sustainable Use License](LICENSE.md).
[Release installers](docs/adr/0001-gh-free-release-installers.md) download
public assets. The [release workflow](.github/workflows/release.yml) builds
six archives, runs a Windows smoke test and checks published installers on
Linux, macOS and Windows. [v2.9.1 passed all three installation jobs](https://github.com/Mindera/diffcompass/actions/runs/52835128814).

| Item | Remaining work |
| --- | --- |
| Native test coverage | Run the full verification suite on macOS and ARM runners. [CI](.github/workflows/ci.yml) runs the full suite on Ubuntu. |
| macOS distribution | Sign and notarize binaries. |
| Package managers | Decide whether to add a Homebrew channel alongside GitHub Releases. |
| Installer checks | [Fail the release when an asset is missing](docs/solutions/conventions/every-release-carries-the-installer-assets.md) and [check Bash 3.2 compatibility before publication](docs/solutions/conventions/install-sh-stays-bash-3-2-compatible.md). |

## Out of scope

- Hosting repositories or source code on a remote DiffCompass service.
- Multi-user review rooms and real-time reviewer collaboration.
- Autonomous code changes that the reviewer did not request.
