# Retry a failed sync

From the repository root, run `bun install --frozen-lockfile` and then
`bun run demo:retries`. DiffCompass creates a temporary Git repository with
the original worker on `main` and the proposed changes on `cancel-retries`.
Close the review or press Ctrl+C to remove the temporary repository.

The Briefing, tour and finding are prewritten. You can navigate them without
a model. There is no live agent to answer questions. The interactive diagram
uses the Archify renderer bundled with an installed DiffCompass on your PATH
or the renderer in `DIFFCOMPASS_ARCHIFY_DIR`.

Choose **Media → Open visual review** to try the separate Saved Trails UI
example. Compare screenshots or switch to **Recordings** for synchronized
playback. You can mark areas and send feedback locally. New captures and
corrections need a live agent.

## Try the review

1. In the Briefing, follow the failed sync into **Waiting**. What interrupts
   the wait if the process shuts down?
2. Open the tour and compare [policy.ts](policy.ts) with [worker.ts](worker.ts).
   How many times does the worker call sync for a missing limit? For a blank limit?
3. Check [worker.test.ts](worker.test.ts) and the finding’s evidence trail.
   Run `bun test examples/retries` to see which cases pass.

The sample deliberately leaves the blank-limit bug in place. Reproduce it
from the repository root with Bun.

```sh
bun -e 'import { run } from "./examples/retries/worker.ts";
let calls = 0;
const sync = async () => { calls++; return true; };
const result = await run(sync, new AbortController().signal, "");
console.log({ result, calls });'
```

The worker reports `exhausted` after zero calls. The default applies to
`undefined`, while `Number("")` produces zero. The loop starts at one.
