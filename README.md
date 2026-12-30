<h1 align="center">
  <a href="https://mindera.github.io/diffcompass/"><img src="docs/images/readme-hero.png" width="100%" alt="DiffCompass — Your diff, as a guided tour."></a>
</h1>

<p align="center">
  <strong>Review Git changes with your coding agent in a local browser.</strong><br>
  Follow the code, inspect diagrams and compare UI changes with screenshots and recordings.
</p>

<p align="center">
  <a href="https://github.com/Mindera/diffcompass/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Mindera/diffcompass?label=version&amp;color=6558cf&amp;style=flat"></a>
  <a href="LICENSE.md"><img alt="Sustainable Use License" src="https://img.shields.io/badge/license-Sustainable_Use-257963?style=flat"></a>
  <a href="#install"><img alt="Codex skill" src="https://img.shields.io/badge/Codex-skill-197963?style=flat"></a>
  <a href="#install"><img alt="Claude Code skill" src="https://img.shields.io/badge/Claude_Code-skill-ab5942?style=flat"></a>
  <a href="#install"><img alt="Gemini CLI skill" src="https://img.shields.io/badge/Gemini_CLI-skill-456cc1?style=flat"></a>
  <a href="#install"><img alt="GitHub Copilot CLI skill" src="https://img.shields.io/badge/Copilot_CLI-skill-574e85?style=flat"></a>
</p>

<p align="center">
  <a href="https://mindera.github.io/diffcompass/">Website</a> ·
  <a href="#tutorials">Tutorials</a> ·
  <a href="#install">Install</a> ·
  <a href="#update">Update</a> ·
  <a href="#run">Run</a> ·
  <a href="docs/features.md">Feature catalogue</a> ·
  <a href="#development">Development</a>
</p>

## Tutorials

[Briefing · 40s](docs/media/briefing-evidence.mp4) · [Guided tour · 50s](docs/media/guided-tour.mp4) · [Visual Review · 61s](docs/media/visual-feedback.mp4)

Select a screenshot to open a silent MP4 with on-screen tips. To follow along
with the first two videos, run `bun run demo:retries` from a [source checkout](#development).
The [retry example](examples/retries/) includes a prewritten review and an intentional bug.
Choose **Media → Open visual review** in the same demo to try Saved Trails.

### Navigate a Briefing

A sync worker keeps retrying during shutdown. What makes it stop? Choose
**Read briefing**, open **After** to inspect the timer, then select **Next**.
Click **Waiting** in the lifecycle diagram to see the code behind that state.
Use the outline to jump to the test, **Previous** to go back one section,
and **Summary** to revisit the goal.

[![Briefing with Waiting selected in the retry lifecycle and the abortable timer shown in Evidence](docs/images/briefing-evidence.png)](docs/media/briefing-evidence.mp4)

### Trace a bug across three files

Can a retry limit prevent the first sync? Choose **Open code tour**, expand
**More detail**, then select **Read this step’s code** to compare the policy
with the worker loop. Follow **Next** through the timer and the shutdown test.
In **Findings**, expand **Evidence trail** to see why a blank setting slips
past the test for a missing value.

[![Guided tour showing the retry policy and worker loop together beside the explanation of the blank limit](docs/images/retry-tour.png)](docs/media/guided-tour.mp4)

### Send feedback and compare recordings

At 160% text size, the result clips “Explore more trails”. Mark the button
with **Select area**, describe the fix, then choose **Send feedback**.
The video uses a scripted response to return a corrected capture for approval.
The [Saved Trails demo](examples/visual/README.md) needs an attached agent for corrections.

Switch to **Recordings** and play both clips at half speed. At 1.2 seconds,
the reference already offers Undo while Mirror Lake is still disappearing
in the result. Step forward a frame and choose **Mark time** to pin feedback.

[![Synchronized Saved Trails recordings at 1.2 seconds showing the delayed removal of Mirror Lake in the result](docs/images/visual-feedback.png)](docs/media/visual-feedback.mp4)

For a wider overview, [watch the checkout demo with sound](docs/media/diffcompass-demo.mp4)
or explore the website’s [interactive examples](https://mindera.github.io/diffcompass/#story).

## Review options

For UI work, [Visual Review](examples/visual/README.md) opens reference and
result captures side by side. Request additional configurations, inspect the checks
for each case and mark areas for correction. The [implementing agent](skills/diffcompass/VISUAL.md)
returns fresh captures to the same case. In a code review, choose **Media → Open
visual review** to inspect a running comparison for the same worktree inside Media.
Switch to Changes and back without losing drafts. The **Feedback tracker**
shows which requests the agent has picked up and which updates are ready
to verify. Approving or cancelling the comparison leaves the code review open.
Visual Review also runs on its own without a code review.

After an update, the first review you open shows **What’s new** for all
releases since the last version you opened. Revisit the release history
from **Settings → What’s new** in a code review.

Both modes share the **System**, **Light** or **Dark** theme choice across local
ports. Change it in code review settings or in the Visual Review header
(**Configurations** on phones). An existing tab picks up changes when it regains
focus. The theme leaves the reference and result captures unchanged.

Pull request integration is officially supported and tested only with GitHub.
GitLab, Bitbucket, and other hosting providers have not been tested and are not
officially supported.

Explore the **[feature catalogue](docs/features.md)** directly on GitHub for
features, entry points, and screenshots. Prefer the interactive version? Open the
[HTML catalogue file](docs/feature-showcase.html), click **Download raw file**,
then open the downloaded `.html` file in your browser. GitHub displays its source;
the downloaded catalogue includes its images and works offline.

## Narrative Briefing

Understand the change before walking through its files. The **Briefing** tab
starts with what becomes possible, then explains how the implementation achieves
it through prose, inline source excerpts, and interactive diagrams.

- **Read with the code in view.** Each passage shows the lines it cites, labeled
  with their file, line numbers, and version. When a passage cites both versions
  together, it shows a split or unified diff of those excerpts, even when the
  implementation moved between files. In Unified view, a same-file comparison
  has one filename with **Before** and **After** line links. A passage citing
  just one revision also shows Git’s addition and deletion markers when its
  cited lines changed. Gaps between cited ranges are marked.
  Click **Before** or **After** to read the saved file in the Evidence pane
  with the cited lines highlighted in Monaco or Shiki. One revision fills the
  pane. Open both to see Before above After. Each revision scrolls independently.
  Close either revision to give the other the full pane. **Open full file**
  opens a larger dialog.
- **Inspect a diagram.** Select a component, relationship, or sequence message to
  see its captured source evidence. **Present** expands the diagram and keeps
  that evidence beside it when you select an element.
- **Ask in context.** Attach a passage, quotation, or diagram element to a question
  without losing your place in the story.

![Expanded Briefing diagram beside code evidence for the receipt formatter](docs/images/briefing-present.png)

Use **Open in Changes** to inspect the cited source and **Back to Briefing** to
return to the story. Reading and inspecting a Briefing does not advance the tour
or mark files reviewed. Briefing-only reviews prepare the shared analysis,
diagrams, and source-backed story without generating tour stops or findings.
You can explicitly start a tour later, reusing the completed Briefing and analysis.

With **Briefing + tour** and `--open`, DiffCompass opens the browser as soon as
the Briefing and its source evidence are ready. It then prepares the tour stops
and any requested findings while you read. **Tour the code** becomes available
when the first stop is ready. You can track progress and retry preparation
from the Briefing.
Interrupted preparation can resume from saved analysis without discarding the
completed Briefing.
The review sidebar has separate **Tour**, **Questions**, and **Comments** tabs,
with drafts and reading positions retained when you switch between them.

Tour stops start with a short summary and optional **More detail**, with **Key**,
**Normal**, or **Supporting context** priority. **Read this step’s code** brings
related before/after ranges together, including code from different files. Open
a full file to explore or comment, then return to the same stop. Grounded notes
include inspectable source quotes; most stops need none.

**Not covered** lists changed blocks outside the tour, including partial coverage,
generated files, and binary changes. It does not mark files reviewed. Content
fingerprints follow unchanged blocks when line numbers shift and flag changed,
missing, or ambiguous evidence as out of date. Older tours without fingerprints
remain readable with an explicit unverified label. See the
[guided reading guide](docs/guided-reading.md) for limits and saved-session behavior.

![Related code from two files beside a concise tour explanation](docs/images/tour-reading.png)

Briefing shares the Shiki/Monaco, Split/Unified, and Scroll/Wrap preferences with
Changes. These choices follow you across repositories and resumed reviews, with
separate layout and wrapping preferences for desktop and mobile.
Resize or collapse the evidence pane, choose **Wide briefing**, and
export an offline HTML reader with its diagrams and saved evidence.

See the [Briefing guide](docs/briefing.md) for saved reading state, regeneration,
source validation, mobile behavior, and export details.

*The screenshots in this section use the checkout demo with prewritten review content.*

## Install

Release binaries support macOS, Linux and Windows on Intel/AMD and ARM; Bun is not
required. The installer downloads the
[latest release](https://github.com/Mindera/diffcompass/releases/latest), verifies
its checksum, and installs the bundled skill for Codex, Claude Code, Gemini CLI and
GitHub Copilot CLI. Restart your agent afterwards so it discovers the skill.

### macOS and Linux

```sh
curl -fsSL https://github.com/Mindera/diffcompass/releases/latest/download/install.sh | bash
```

The command is installed to `~/.local/bin` by default. If that directory is not
already on your PATH, add this to your shell startup file (`~/.zshrc` or
`~/.bashrc`) and run it in your current terminal:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

### Windows PowerShell

```powershell
irm https://github.com/Mindera/diffcompass/releases/latest/download/install.ps1 | iex
```

### Windows Command Prompt

```bat
powershell -c "irm https://github.com/Mindera/diffcompass/releases/latest/download/install.ps1 | iex"
```

On Windows the installer adds its command directory to your user PATH. Open a new
terminal after installation.

### Check the installation

```sh
diffcompass --version
diffcompass doctor
```

### Install a specific version or the binary only

Write the version with or without the leading `v`. On macOS and Linux:

```sh
curl -fsSL https://github.com/Mindera/diffcompass/releases/latest/download/install.sh | bash -s -- --version vX.Y.Z
curl -fsSL https://github.com/Mindera/diffcompass/releases/latest/download/install.sh | bash -s -- --minimal
```

In PowerShell:

```powershell
& ([scriptblock]::Create((irm https://github.com/Mindera/diffcompass/releases/latest/download/install.ps1))) -Version vX.Y.Z
& ([scriptblock]::Create((irm https://github.com/Mindera/diffcompass/releases/latest/download/install.ps1))) -Minimal
```

`--minimal` and `-Minimal` install the command without the agent skills. Each
release also lists `install.sh` and `install.ps1` in its `checksums.txt`, so you
can verify a downloaded script before running it.

### Requirements

| Requirement | Needed for |
| --- | --- |
| Git | Every review. |
| [GitHub CLI (`gh`)](https://cli.github.com/) | Optional. Needed only to review GitHub pull requests. |
| Codex, Claude Code, Gemini CLI or GitHub Copilot CLI | Agent-led reviews: install and sign in to one of them. Any other agent CLI can run tours through the [custom adapter](docs/agent-adapters.md#custom-agent). |

### Install with your agent

Copy this prompt into your coding agent:

```text
Install the latest DiffCompass release on this machine.

1. Detect my OS and shell, then run the matching command:
   macOS or Linux:
   curl -fsSL https://github.com/Mindera/diffcompass/releases/latest/download/install.sh | bash
   Windows PowerShell:
   irm https://github.com/Mindera/diffcompass/releases/latest/download/install.ps1 | iex
   Windows Command Prompt:
   powershell -c "irm https://github.com/Mindera/diffcompass/releases/latest/download/install.ps1 | iex"
2. Make sure diffcompass is on PATH in this terminal and future terminals. Change
   only the shell configuration that needs it, without duplicating entries.
3. Run diffcompass --version and diffcompass doctor, and fix any setup problem
   they report. Tell me the installed version and whether I need a new terminal
   or to restart my agent to load the skill.
```

## Update

Once installed with the release installer above, run this from any directory:

```sh
diffcompass update
diffcompass --version
```

Use the lowercase command **`diffcompass`**. Updates reuse the bundled installer to
download the latest release and verify its checksum. No clone, Bun installation or
GitHub CLI is needed. Saved reviews are preserved, and binary-only installs stay
binary-only.

Installs at v2.2.4 or earlier need a signed-in GitHub CLI (`gh`) for one last
`diffcompass update`; without it, re-run the install command above, or run
`diffcompass update --version vX.Y.Z` with the latest version.

If the command is missing, check PATH or run the installer above. If a download
fails, check that this machine can reach `https://github.com`. Development installs
made with Bun should use the release installer once to get this setup.

| Task | Command |
| --- | --- |
| Install a specific release | `diffcompass update --version vX.Y.Z` |
| Return to the previously installed version | `diffcompass rollback` |
| Preview removal | `diffcompass uninstall --dry-run` |
| Uninstall and keep saved reviews | `diffcompass uninstall --yes` |

## Run

From the repository you want to review:

```sh
diffcompass --base origin/main --open
```

Use `--repo /path/to/repository` to review another checkout. The setup screen lets
you choose your agent and model. For a GitHub pull request, use its number in that
repository or its full URL:

```sh
diffcompass pr 123 --open
diffcompass pr https://github.com/OWNER/REPOSITORY/pull/123 --open
```

### Choose your review experience

To use the agent you are already chatting with, ask it:

> Use the diffcompass skill to review the changes in this repository.

The [bundled skill](skills/diffcompass/SKILL.md) asks which experience you want:

- **Diff only:** explore changes and leave comments, with no briefing or tour.
- **Briefing only:** read the explanation, diagrams, and source evidence without
  a guided tour.
- **Briefing + tour:** read the briefing, then follow the guided code walkthrough.

You can also type a custom answer to describe what you want. If you already chose
a mode in your request, the agent uses it without asking again. It stays connected
for questions and comments in every mode; resuming a review keeps its saved mode.

Agents pass the corresponding flag explicitly:

| Flag | Experience |
| --- | --- |
| `--mode changes` | Open the diff immediately, with no generated briefing or tour. |
| `--mode briefing` | Prepare the briefing and its source evidence, without tour steps or findings. |
| `--mode tour` | Prepare the briefing and guided tour, with findings when enabled. |

All three work with `--attached --open` and `diffcompass pr`. For example,
`diffcompass --attached --mode briefing --open` prepares only a briefing while
the attached agent serves its prompts. `--start-tour` remains an alias for
`--mode tour`. New attached launches with `--open` default to tour; resumed
sessions retain their saved mode. Start tour later to extend a briefing-only
review without regenerating its completed briefing.

![Current guided tour highlighting a demo change with its explanation and tour navigation](docs/images/guided-tour.png)

*This screenshot shows the checkout demo with prewritten review content.*

The browser runs locally on `127.0.0.1`. Keep the tokenized review URL private.
See `diffcompass --help` for launch options and the
[usage and configuration guide](docs/usage.md) for saved sessions, comparison
bases, and repository defaults.

## Development

```sh
bun install --frozen-lockfile
bun run fixture --open
bun run verify
```

See the [development guide](docs/development.md) for running from source,
browser fixtures, verification, and release builds. The [roadmap](ROADMAP.md)
tracks delivery status; [research notes](RESEARCH.md) retain detailed evidence
and historical decisions.

## License

[Sustainable Use License 1.0](LICENSE.md). Free to use and modify for your own internal business,
non-commercial or personal purposes, and to share free of charge for non-commercial purposes. You may
not sell it or offer it as a paid service, and modified copies must say they were modified.
