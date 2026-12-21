# Standalone agent adapter contract

DiffCompass supports Codex, Claude Code, Gemini CLI, and GitHub Copilot CLI.
An adapter is eligible for the picker only when its executable is present on
`PATH`. Authentication remains owned by that CLI.

Every standalone adapter must satisfy the following contract:

1. Launch processes with an argument vector, never through a shell.
2. Run with read-only repository access. Disable write, shell, network, MCP,
   extension, or remote capabilities when the CLI exposes those controls.
3. Return only the assistant's final text; tool output, reasoning, diagnostics,
   and reviewer-controlled content must not be promoted to an answer.
4. Preserve a stable conversation identifier and persist it with the review so
   explanations and follow-up questions resume the same session.
5. Respect cancellation and the shared 15-minute turn timeout.
6. Discover models from the installed CLI when a machine-readable or help
   catalog exists. Otherwise expose only documented aliases or the CLI default,
   and say so in the picker.
7. Fail closed on malformed output, unavailable requested models or reasoning
   levels, empty answers, and mismatched persisted continuations.
8. Never run hooks, MCP servers, or helper commands configured by the reviewed
   checkout. The branch author controls those files.

The tour prompt includes the complete Git patch. This is intentional: an
adapter does not need shell access to reconstruct the comparison, and all
agents receive the same diff evidence.

## Custom agent

Any other CLI (for example Grok) can serve as the standalone agent. Set
`DIFFCOMPASS_CUSTOM_AGENT_COMMAND` to the command, optionally with
`DIFFCOMPASS_CUSTOM_AGENT_LABEL` for the picker name, then select it with
`--agent custom` or `"agent": "custom"` in `.diffcompass.json`:

```sh
export DIFFCOMPASS_CUSTOM_AGENT_COMMAND='grok --prompt-stdin'
diffcompass pr 12 --agent custom
```

The command is split into an argument vector and run without a shell. The
prompt, followed by the complete review diff inside `<review-diff>` tags, is
written to stdin; the final answer is read from stdout. Turns are stateless and
there is no model catalog. DiffCompass cannot restrict the command's tools, so
the command itself must be read-only. The diff is sent to that provider.

## Claude Code

Every turn passes `--setting-sources user`, because `--print` otherwise
[trusts the checkout](https://code.claude.com/docs/en/permissions#what-runs-before-you-trust-a-folder).
Project settings and skills do not load, so keep login settings in user settings.
Use Claude Code 2.1.314 or later.

## Gemini CLI

Gemini runs headlessly with streaming JSON and `--approval-mode plan`. The init
event supplies the resumable session ID; later turns use `--resume`. Gemini does
not expose an authenticated headless model catalog, so the picker offers its
documented `auto`, `pro`, `flash`, and `flash-lite` routing aliases.
See the official [Gemini CLI reference](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/cli-reference.md)
and [headless-mode reference](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/headless.md).

## GitHub Copilot CLI

Copilot uses an exact UUID with `--session-id` for every turn. Its available
tools are restricted to `view`, `glob`, and `grep`, with explicit denials for
writes, shell commands, and URLs. Built-in MCP, repository instructions,
experimental features, automatic updates, and remote export are disabled.
Session history syncing stays disabled with `--no-remote-export`, the compatible
alias of `--sync-session=off`. Do not pass `--no-remote`: current Copilot releases
reject that removed flag before running a prompt; remote control is managed in
interactive sessions instead.
The complete patch is written to a private temporary `review.diff` file. The
prompt asks Copilot to read it with `view`, and `--add-dir` grants access only to
that file's dedicated directory. Keep `--disallow-temp-dir` for read-only turns
and remove the directory after the process ends, including on errors. Do not
send patches with `--attachment`: it accepts images and native documents, not
plain-text diff files.
Models are parsed from `copilot help`; failure to parse that catalog leaves only
the `auto` model.
See GitHub's official [Copilot CLI command reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference).
