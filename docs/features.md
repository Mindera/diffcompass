# Feature catalogue

[Back to the README](../README.md) · [Usage and configuration](usage.md)

Use this guide to choose a review mode, inspect the evidence behind a change
or send feedback on a screenshot or recording. See the [tutorials](../README.md#tutorials)
for the controls in action and the [roadmap](../ROADMAP.md) for release history.

## Open the interactive HTML catalogue

GitHub renders this Markdown page directly, but displays HTML files as source code.
To use the illustrated, searchable version:

1. Open the [HTML catalogue file](feature-showcase.html).
2. Click **Download raw file** in GitHub's file toolbar.
3. Open the downloaded `.html` file in your browser.

The HTML includes its images and works offline; no server is needed. If you have
cloned the repository, open `docs/feature-showcase.html` from your file manager
(or run `open docs/feature-showcase.html` on macOS from the repository root).
The illustrations use sample code. The [screenshots](#screenshots) show the
retry demo and Saved Trails comparison.

## Browse the features

| Review task | Features |
| --- | --- |
| Start a review | [Review modes](#review-modes), [agent adapters](#agent-adapters), [appearance and release history](#appearance-and-release-history) |
| Understand the change | [Narrative Briefing](#narrative-briefing), [guided walkthrough](#guided-walkthrough), [architecture maps](#architecture-maps), [sequence diagrams and code steps](#sequence-diagrams-and-code-steps), [call flows](#call-flows), [explore impact](#explore-impact), [lifecycle diagrams](#lifecycle-diagrams), [dry runs](#dry-runs) |
| Inspect the source | [Diff and source navigation](#diff-and-source-navigation), [Symbol Peek](#symbol-peek), [What changed](#what-changed), [optional Monaco renderer](#optional-monaco-renderer) |
| Check UI changes | [Review media](#review-media), [Visual Review](#visual-review) |
| Discuss and decide | [Issue assessment](#issue-assessment), [Contextual conversations](#contextual-conversations), [findings and dispositions](#findings-and-dispositions) |
| Revisit and share | [Revision-aware review](#revision-aware-review), [offline review exports](#offline-review-exports), [GitHub suggestions](#github-suggestions) |
| Research | [Language assistance](#language-assistance-research) |

## Start a review

### Review modes

Choose **Diff only** (`--mode changes`) to inspect code immediately,
**Briefing only** (`--mode briefing`) to read a source-backed explanation,
or **Briefing + tour** (`--mode tour`) for a guided walkthrough.
You can start a tour later from a prepared Briefing.
For UI comparisons, see [Visual Review](#visual-review).

### Agent adapters

Ask your current agent to use the DiffCompass skill or select an installed
CLI in the setup screen. Built-in options include Codex, Claude Code, Gemini
CLI and GitHub Copilot CLI. A [custom adapter](agent-adapters.md#custom-agent)
receives the patch and controls its own permissions.

### Appearance and release history

Choose **System**, **Light** or **Dark** in Settings or the Visual Review
header. The theme carries across local reviews without changing capture pixels.
Use **Settings → What’s new** in code review to revisit release notes.

## Understand the change

### Narrative Briefing

Understand the outcome, intent, and design through prose, focused diffs, and diagrams.

**Where:** Briefing.

- Start with the summary. Choose **Read briefing**, then **Next** or **Previous**
  to slide between cards. **Full document** switches to continuous scrolling.
- Select **Before** and **After** to compare saved revisions in the Evidence pane.
  Open the file in Changes and use **Back to Briefing** to return.
- Inspect diagram elements and their captured evidence without advancing the tour.
- Use the same Archify map viewers as Diagrams, including in offline HTML exports.
- Share Shiki/Monaco, split/unified and scroll/wrap preferences with Changes.
- Resize the side panes, collapse or expand evidence, and choose a wider reading column.
- Return to the same saved reading position and inspect evidence without moving a clicked card.
- Attach passages or diagram elements to questions and export the saved story.

Inferred rationale is labelled. Saved documents retain their text until regenerated.
See the [Briefing guide](briefing.md) for evidence and snapshot limits.

### Guided walkthrough

Turn a long diff into an ordered explanation, one source-backed stop at a time.

**Where:** Briefing → Open code tour, or Changes → Start tour.

- Follow an agent-organized route through related changes.
- Expand **More detail** or use **Read this step’s code** to compare related
  excerpts across files. **Resume tour** returns to a paused stop.
- Check **Not covered** for omitted and partially explained changes. Tour coverage
  and reviewed files are tracked separately. See [guided reading](guided-reading.md).
- Explanations must trace behavioral claims through callers, guards, and consumers.
  Review questions are optional: agents must check their premises and explain
  answers already settled by the repository, separating planned behavior from
  implemented behavior.
- Explore freely, then return to your current stop.
- Switch the right pane between **Tour**, **Questions**, and **Comments**. Each
  section gets the full pane; tab switches keep drafts and reading positions.
  Use the arrow keys, Home, or End when a tab has focus.

Use the source anchors to verify the explanation. In the [retry demo](../examples/retries/), follow the first attempt from the tour to a question draft and a saved comment on the same stop.

| Tour | Questions | Comments |
| --- | --- | --- |
| ![Tour showing the first attempt, uncovered changes and related worker code](images/review-tour.png) | ![Draft question about a blank retry limit](images/review-questions.png) | ![Saved comment asking for a blank-limit test on the first stop](images/review-comments.png) |

### Architecture maps

Connect a changed component to the larger system around it.

**Where:** Diagrams → Architecture & design.

- Inspect components and relationships in an interactive diagram.
- Compare Before, Delta, and After when saved evidence supports them.
- Follow source links, zoom, pan, or use the Mermaid fallback.

Maps model the source; they are not execution traces. An incomplete Before view
does not establish that a relationship never existed.

### Sequence diagrams and code steps

Select an interaction and read its code evidence beside the diagram.

**Where:** Diagrams → Sequence diagrams → an existing map → Code steps.

- Select an arrow or a code step to follow the same path.
- Read saved source excerpts immediately; resize or collapse the code pane.
- Return from source with the path and camera intact.

Saved evidence is bounded to 40 valid messages, eight anchors per step, and
20 lines or 8,000 characters per excerpt. Live definition lookups are candidates;
offline exports include saved evidence only.

### Call flows

Compare calls before and after a change in one view.

**Where:** Diagrams → Call flows.

- Inspect Changes, Before, and After, including branches and recursion.
- Follow source evidence and linked simulation scenarios.
- Browse saved call flows together in the native category.

Static call relationships do not prove what happens at runtime.

### Explore impact

Inspect what depends on a changed symbol and the evidence behind those links.

**Where:** Diagrams → Blast radius → select a symbol.

- Browse callers, references, involved files, and related test evidence.
- Follow source links and return to the selected impact view.
- Check provider, confidence, completeness, and result-limit labels.

Structural relationships do not prove runtime impact or test sufficiency.
Overall repair warnings and omission reasons are not yet fully represented in
Markdown and HTML exports.

### Lifecycle diagrams

Follow retries, cancellation, and terminal states through a change.

**Where:** Diagrams → Data & lifecycle → an existing artifact.

- Inspect branching transitions, initial states, and terminal states.
- Follow source and return to the diagram's camera and inspection context.
- Use the Mermaid fallback if native rendering fails.

A lifecycle diagram is a model of the source, not an executed state machine.

### Dry runs

Try an input and inspect a proposed path through the change.

**Where:** Dry runs tab, or a linked Simulate action.

- Edit scenario inputs, mocks, and assumptions before preparing a walkthrough.
- Step through source excerpts, values, branch choices, and outcomes.
- Cancel preparation, retain independent traces, and export prepared results.

Dry runs are agent-produced simulations. They do not execute the reviewed
application, and changed inputs or source can make a trace stale.

## Inspect the source

### Diff and source navigation

Read what changed with enough surrounding code to judge it.

**Where:** Changes → changed file → expand context / full file.

- Switch between split and unified layouts, wrapping, and syntax themes.
- Inspect word-level changes, whitespace, and Before/After source.
- Expand unchanged context and browse the repository without losing your review.

Large diffs use bounded paging. Captured historical source and the current
workspace remain distinct.

### Symbol Peek

Follow a definition or usage without losing your place.

**Where:** Select code → Peek symbol.

- Inspect definition and usage results within the tool's limits.
- Use partial-name suggestions and a navigation trail.
- Use available providers, built-in Kotlin syntax lookup, or repository search.

Monaco calls this **Find references**. Lookups use the current workspace and the
selected symbol's line and column. Without extra setup, Kotlin (`.kt` and `.kts`)
can find same-file declaration and usage candidates for properties, functions
and parameters. The bundled parser respects explicit lexical scopes and
shadowing, excludes comments and plain string text, and distinguishes `this`
members from unknown receivers. Top-level classes, interfaces, objects and type
aliases also have cross-file candidates based on Kotlin packages, explicit
imports (including aliases), qualified names and unambiguous wildcard imports.
Same-named types in different packages stay separate; duplicate declarations
(including expect/actual pairs) need a project-aware provider. Results are
labelled **Kotlin syntax**; unreadable syntax and scan limits are reported.
This does not resolve receiver types, overloads, type-alias expansion, dependency
sources or KMP source sets. Nested and local type lookups still use the fallback.

For project-aware results, Kotlin supports `kotlin-lsp --stdio` or
`kotlin-language-server` on DiffCompass's `PATH`.
The server must support the project's build configuration. See the
[official Kotlin server setup and supported projects](https://github.com/Kotlin/kotlin-lsp)
for compatibility with your project and server version.
When a server is missing or fails, the result explains the reason. Unsupported
lookups use bounded repository text search, prioritizing the selected file,
nearby source, changed files and then the same file extension so unrelated
files cannot exhaust the search before it reaches the selected file.

Provider coverage varies. Search matches are candidates, not guaranteed call
targets or project-aware IntelliSense.

### What changed

Read an explanation of a file's changes, then expand the supporting code evidence.

**Where:** Changes → changed file header → What changed, in Shiki or Monaco.

- Read the tour agent's explanation for the selected comparison.
- Expand TS/TSX/Kotlin parser details and navigate captured Before/After source.
- Follow related tour stops or prepare a follow-up in the existing composer.

New tours require explanations for every changed file; older tours are not
backfilled. Explanations persist with the tour, while parser summaries and ASTs
do not. Coverage does not prove prose correctness, author intent, or runtime
behavior; unsupported grammar, stale source, and export limits stay explicit.

### Optional Monaco renderer

Choose an editor-style diff while keeping the same review and discussions.

**Where:** Changes toolbar → Diff renderer → Monaco. Shiki remains the default.

- Read captured Before/After code with lazy editors and locally bundled assets.
- Use inline comments, review actions, suggestion drafts, and What changed.
- Retain unsaved drafts and their original source through refresh or failures.

Saving a draft against changed source stays blocked. Images, unsupported or large
files, workspace views, and full proposal previews retain Shiki; sequence snippets
are separate. Device and performance limits remain documented in the
[roadmap](../ROADMAP.md).

## Check UI changes

### Review media

Pass an image or MP4 with each `--media` argument. The **Media** tab also
shows running Visual Reviews for the same worktree, even without attachments.
Use `--media-include-changed-images` to include changed PNGs alongside them.
See [review media options](usage.md#review-media).

### Visual Review

Choose **Media → Open visual review** for a running comparison or ask your
agent to start one separately with `--mode visual --attached`.

- Compare reference and result side by side, stacked or overlaid. Inspect
  pixel differences on still images and request another configuration.
- Play recordings in sync, change speed, advance a frame or mark a time range.
- Select an area and **Send feedback**. Use **Feedback tracker** to follow
  requests and inspect a fresh capture before accepting the update.

An attached agent handles new captures and corrections. Approving the comparison
leaves the code review open. See [Saved Trails](../examples/visual/README.md)
for the demo, mobile controls and feedback workflow.

## Discuss and decide

### Issue assessment

On a GitHub PR, compare the change with explicit acceptance criteria from
a supported linked issue or a reviewer task. Check the cited code for each
assessment. A model’s assessment cannot establish that a test actually ran.

### Contextual conversations

Keep a question attached to the code that prompted it.

**Where:** Click or select source → Comment / Ask agent; Conversations.

- Discuss a line, range, stop, or the whole review.
- Quote exact source and add repository context within the tool's limits.
- Reopen threads from source badges and retain them with the session.

Agent replies are review assistance, not the original author's recorded rationale.
A proposed edit requires **Apply** before it changes the reviewed workspace.

### Findings and dispositions

Inspect and resolve review concerns with their supporting evidence.

**Where:** Findings → finding → source / disposition.

- Inspect P0–P3 findings with observations, causal paths, impact, and coverage.
- Record why you accepted a risk, flagged a false positive, deferred a decision or verified a fix.
- Reassess evidence after refresh and optionally publish selected review comments.

With the bundled skill, ordinary branch or working-tree tours skip findings by
default, including tours of code you wrote or had an agent write for you. Ask for
a PR tour to include findings by default, or explicitly ask the agent to enable
or skip them for either kind of tour.

The skill uses `--no-findings` to skip analysis for a session. Direct CLI launches
default to findings enabled, subject to [repository configuration](usage.md#repository-defaults)
for branch tours. New `diffcompass pr` reviews enable findings even when that
configuration disables them, unless you pass `--no-findings`. Resumed sessions
retain their saved setting. A finding is a review claim, not proof; publishing
to GitHub is a separate explicit action.

## Revisit and share

### Revision-aware review

Return after another commit and focus on what needs a second look.

**Where:** Review checkpoints → Full change / Since last review.

- Name checkpoints and browse comparison history.
- Reopen changed files while retaining review state for unchanged files.
- Identify stale annotations and reconcile findings after refresh.

Old evidence remains tied to its original revision; refreshing does not silently
retarget it to newer source. See [sessions and retention](usage.md#sessions-and-retention)
for managing saved reviews.

### Offline review exports

Take the explanation and its evidence into a portable review artifact.

**Where:** Settings → Export → Review report (Markdown) or Interactive review (HTML).

- Share a readable review with selected supported sections.
- Include prepared dry-run traces and saved source evidence where supported.
- Use an offline HTML view with saved sequence Code steps.

An export is a snapshot, not a live repository or resolver. Coverage varies by
feature: impact diagnostics are incomplete, and saved explanations and requested
parser details report separate coverage.

### GitHub suggestions

Offer an exact code replacement in a GitHub review.

**Where:** Saved reviewer edit → Add to GitHub review → Submit suggestions → confirmation.

- Queue or return an eligible saved edit while keeping its replacement intact.
- Confirm selected suggestions and the PR head before publishing a COMMENT review.
- Keep ordinary comments drafted and the tour open; apply locally as a separate choice.

Suggestions require unchanged captured PR source and at most 100 contiguous After
lines within one diff hunk. Unsupported or older proposals stay local. Publication
receipts make retries safe; published suggestions cannot be returned or republished.

## Research

### Language-assistance research

**Status: research prototype, not a production feature.**

The [language-support probe](../prototypes/language-support/README.md) explores a
provider protocol, source-only Kotlin fixtures, and definition/reference results
with explicit source identities. It has no production provider control.

No project-aware Kotlin/Android/KMP provider is bundled. Syntax highlighting and
hover do not establish IntelliSense; source-only fixtures do not verify a real
Android/KMP build. Project import, compiler checking, and provider packaging remain
separate work.

## Screenshots

Select an image to open the corresponding tutorial. The [retry demo](../examples/retries/)
includes both the prewritten code review and the Saved Trails comparison.

[![Briefing with the Waiting state selected and its timer code in Evidence](images/briefing-evidence.png)](media/briefing-evidence.mp4)

[![A guided tour showing the retry limit and its caller](images/retry-tour.png)](media/guided-tour.mp4)

[![Visual Review comparing two recordings at the same moment](images/visual-feedback.png)](media/visual-feedback.mp4)
