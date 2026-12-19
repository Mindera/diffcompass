/*
 * Illustrative analyses for the "How it works" section.
 * Each case walks the same five steps: capture, brief, diagram, tour, ask.
 * Diff lines: { t: "add" | "del" | "ctx", n: line number, s: source,
 *               stop: part of the current tour stop, flag: finding priority }
 */
window.DIFFCOMPASS_CASES = [
  {
    id: "feature",
    label: "Feature",
    lang: "ts",
    title: "Discounted checkout",
    meta: "TypeScript · 2 files · +17 −1",
    file: "src/cart.ts",
    counts: ["+11", "−1"],
    command: "diffcompass --base origin/main --open",
    diagramTab: "Architecture",
    lines: [
      { t: "ctx", n: 3, s: "  quantity: number;" },
      { t: "ctx", n: 4, s: "}" },
      { t: "del", n: 6, s: "export function total(items: Item[]): number {" },
      { t: "add", n: 6, s: "export interface Discount {" },
      { t: "add", n: 7, s: "  percentage: number;" },
      { t: "add", n: 8, s: "}" },
      { t: "add", n: 10, s: "export function subtotal(items: Item[]): number {", stop: true },
      { t: "ctx", n: 11, s: "  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);", stop: true },
      { t: "ctx", n: 12, s: "}", stop: true },
      { t: "add", n: 14, s: "export function total(items: Item[], discount?: Discount): number {" },
      { t: "add", n: 15, s: "  const amount = subtotal(items);" },
      { t: "add", n: 16, s: "  if (!discount) return amount;" },
      { t: "add", n: 17, s: "  return amount - amount * discount.percentage;", flag: "P1" },
      { t: "add", n: 18, s: "}" }
    ],
    brief: {
      kicker: "fixture/checkout · Briefing",
      title: "Show the discounted total on the receipt",
      body: "Checkout previously returned an undiscounted number. It can now apply a fractional percentage and produce receipt text such as “Total: 18.00”.",
      cite: ["src/cart.ts · diff", "+5 −1"]
    },
    diagram: {
      kicker: "Architecture · How checkout components fit together",
      svg: "arch",
      evidence: "<span class=\"mono\">src/receipt.ts:3–5</span> bound to the captured Git tree"
    },
    tour: {
      phase: "Phase 1 · Calculate a discounted total",
      stop: "Keep the original calculation reusable",
      body: "The old total calculation now has its own name, so full-price and discounted totals share the same arithmetic.",
      next: "Apply the optional discount",
      at: 2, of: 5
    },
    ask: {
      q: "Why is the percentage finding high priority?",
      a: "A common input such as <code>20</code> turns a €100 subtotal into −€1,900. The ambiguity affects the core result, not only its presentation.",
      finding: ["P1", "Percentage units are ambiguous"]
    },
    steps: [
      "The branch adds a discount type and a receipt formatter. DiffCompass captures both trees before the agent writes a word.",
      "The Briefing leads with the outcome: receipts can show a discounted total. Then it shows how the existing sum became a reusable <code>subtotal</code>.",
      "An architecture map places the new receipt formatter between the checkout caller and cart totals. Each box links to its source.",
      "Stop 2 of 5 reads the extracted <code>subtotal</code> on its own before the discount logic that depends on it.",
      "You ask about line 17. The agent explains the units problem, and the P1 finding records the evidence and waits for your decision."
    ]
  },
  {
    id: "bugfix",
    label: "Bug fix",
    lang: "go",
    title: "Retries that ignore cancellation",
    meta: "Go · 3 files · +24 −6",
    file: "internal/sync/worker.go",
    counts: ["+7", "−2"],
    command: "diffcompass pr 482 --open",
    diagramTab: "Lifecycle",
    lines: [
      { t: "ctx", n: 41, s: "func (w *Worker) Run(ctx context.Context) error {" },
      { t: "del", n: 42, s: "\tfor {" },
      { t: "add", n: 42, s: "\tfor attempt := 0; attempt < w.maxAttempts; attempt++ {", flag: "P2" },
      { t: "ctx", n: 43, s: "\t\terr := w.sync(ctx)" },
      { t: "ctx", n: 44, s: "\t\tif err == nil {" },
      { t: "ctx", n: 45, s: "\t\t\treturn nil" },
      { t: "ctx", n: 46, s: "\t\t}" },
      { t: "del", n: 47, s: "\t\ttime.Sleep(time.Second)" },
      { t: "add", n: 47, s: "\t\tselect {", stop: true },
      { t: "add", n: 48, s: "\t\tcase <-ctx.Done():", stop: true },
      { t: "add", n: 49, s: "\t\t\treturn ctx.Err()", stop: true },
      { t: "add", n: 50, s: "\t\tcase <-time.After(w.backoff(attempt)):", stop: true },
      { t: "add", n: 51, s: "\t\t}", stop: true },
      { t: "ctx", n: 52, s: "\t}" },
      { t: "add", n: 53, s: "\treturn ErrRetriesExhausted" },
      { t: "ctx", n: 54, s: "}" }
    ],
    brief: {
      kicker: "acme/ledger · PR #482 · Briefing",
      title: "Stop retrying once the sync is cancelled",
      body: "Sync workers used to retry forever, sleeping through shutdown. They now stop as soon as the context ends and give up after a bounded number of attempts with backoff.",
      cite: ["internal/sync/worker.go · diff", "+7 −2"]
    },
    diagram: {
      kicker: "Lifecycle · Worker run states",
      svg: "lifecycle",
      evidence: "<span class=\"mono\">worker.go:47–51</span> transition <b>Waiting → Cancelled</b>"
    },
    tour: {
      phase: "Phase 1 · Respect cancellation",
      stop: "Cancellation wins over the backoff timer",
      body: "The <code>select</code> returns as soon as the context ends, instead of sleeping through a fixed second.",
      next: "Bound the number of attempts",
      at: 1, of: 4
    },
    ask: {
      q: "What happens if maxAttempts is zero?",
      a: "The loop body never runs, so <code>Run</code> returns <code>ErrRetriesExhausted</code> without calling <code>sync</code> once. The config default is 5, but an empty environment value parses to 0.",
      finding: ["P2", "Zero maxAttempts skips the sync entirely"]
    },
    steps: [
      "A pull request touches the worker, its config and a test. DiffCompass fetches the PR head and captures the exact comparison.",
      "The Briefing names the bug it fixes: shutdown hung while a worker slept between retries. Then it explains the two-part fix.",
      "A lifecycle diagram shows the new terminal states, <b>Cancelled</b> and <b>Exhausted</b>, and which lines create each transition.",
      "The first stop reads the <code>select</code> on its own, because the rest of the change only makes sense once cancellation is reliable.",
      "You probe an edge case. The agent traces it through the config parser and records a P2 finding with the path it followed."
    ]
  },
  {
    id: "refactor",
    label: "Refactor",
    lang: "py",
    title: "Centralised VAT rates",
    meta: "Python · 4 files · +31 −19",
    file: "billing/invoice.py",
    counts: ["+3", "−3"],
    command: "diffcompass --base origin/main --open",
    diagramTab: "Impact",
    lines: [
      { t: "add", n: 1, s: "from billing.tax import rate_for" },
      { t: "ctx", n: 2, s: "" },
      { t: "ctx", n: 3, s: "def invoice_total(lines, region):", stop: true },
      { t: "ctx", n: 4, s: "    net = sum(l.price * l.qty for l in lines)", stop: true },
      { t: "del", n: 5, s: "    rate = 0.23 if region == \"PT\" else 0.20", stop: true },
      { t: "del", n: 6, s: "    return round(net * (1 + rate), 2)", stop: true },
      { t: "add", n: 5, s: "    return round(net * (1 + rate_for(region)), 2)", stop: true, flag: "P1" },
      { t: "ctx", n: 7, s: "" },
      { t: "ctx", n: 8, s: "def quote_total(lines, region):" },
      { t: "del", n: 9, s: "    rate = 0.23 if region == \"PT\" else 0.20" },
      { t: "add", n: 9, s: "    rate = rate_for(region)" },
      { t: "ctx", n: 10, s: "    return round(sum_lines(lines) * (1 + rate), 2)" }
    ],
    brief: {
      kicker: "acme/billing · Briefing",
      title: "Keep VAT rates in one place",
      body: "Invoices and quotes each hard-coded their own VAT rates. Both now ask <code>billing.tax.rate_for</code>, so a rate change lands once. Totals for regions in the table are unchanged.",
      cite: ["billing/invoice.py · diff", "+3 −3"]
    },
    diagram: {
      kicker: "Blast radius · rate_for",
      svg: "impact",
      evidence: "3 callers · 2 test files · <span class=\"mono\">refunds.py</span> not migrated"
    },
    tour: {
      phase: "Phase 1 · One source of truth",
      stop: "Invoices delegate the rate lookup",
      body: "The inline conditional is gone; the invoice total now depends only on <code>rate_for</code>.",
      next: "Quotes follow the same path",
      at: 1, of: 3
    },
    ask: {
      q: "Is this really behaviour-preserving?",
      a: "For the regions in the table, yes. An unknown region used to fall back to 20%; <code>rate_for</code> now raises <code>KeyError</code>. That's a behaviour change for any invoice outside the table.",
      finding: ["P1", "Unknown regions now raise instead of defaulting"]
    },
    steps: [
      "A refactor spread across four files. DiffCompass captures them together, so moved code can be followed by content, not line numbers.",
      "The Briefing states the technical outcome without inventing a user benefit: one table of rates instead of copies in each module.",
      "The impact view puts <code>rate_for</code> at the centre with its callers and tests, and flags a module that still computes its own rate.",
      "The stop shows the deleted conditional and its replacement together, so the change in fallback behaviour is visible.",
      "“Pure refactor” is a claim. You ask, and the agent finds the one input where behaviour changed, recorded as a P1 with evidence."
    ]
  },
  {
    id: "api",
    label: "API change",
    lang: "kt",
    title: "Token refresh on 401",
    meta: "Kotlin · 2 files · +14 −2",
    file: "api/ApiClient.kt",
    counts: ["+5", "−1"],
    command: "diffcompass pr 1207 --open",
    diagramTab: "Sequence",
    lines: [
      { t: "ctx", n: 22, s: "suspend fun <T> call(request: Request<T>): T {" },
      { t: "del", n: 23, s: "    return http.execute(request).body()" },
      { t: "add", n: 23, s: "    val response = http.execute(request.withToken(tokens.current()))" },
      { t: "add", n: 24, s: "    if (response.status != 401) return response.body()", stop: true },
      { t: "add", n: 25, s: "    val fresh = auth.refresh(tokens.current())", stop: true, flag: "P1" },
      { t: "add", n: 26, s: "    tokens.store(fresh)", stop: true },
      { t: "add", n: 27, s: "    return http.execute(request.withToken(fresh)).body()" },
      { t: "ctx", n: 28, s: "}" }
    ],
    brief: {
      kicker: "acme/mobile · PR #1207 · Briefing",
      title: "Retry once with a fresh token after a 401",
      body: "An expired access token used to surface as an error screen. The client now refreshes the token and repeats the request once, so sessions survive token expiry.",
      cite: ["api/ApiClient.kt · diff", "+5 −1"]
    },
    diagram: {
      kicker: "Sequence · Request with an expired token",
      svg: "sequence",
      evidence: "Message <b>refresh(token)</b> → <span class=\"mono\">ApiClient.kt:25</span>"
    },
    tour: {
      phase: "Phase 1 · Recover from expiry",
      stop: "Refresh only on 401",
      body: "Every other status returns straight away. Only a 401 triggers a refresh, and the new token is stored before the retry.",
      next: "The retry happens exactly once",
      at: 2, of: 3
    },
    ask: {
      q: "What if two calls get a 401 at the same time?",
      a: "Both refresh independently. With rotating refresh tokens the second refresh uses a token that was just invalidated and fails, which signs the user out. Serialising <code>refresh</code> behind a mutex avoids it.",
      finding: ["P1", "Concurrent 401s refresh twice"]
    },
    steps: [
      "A pull request on the mobile client. DiffCompass reviews it from its number and keeps the PR head it captured.",
      "The Briefing explains what the user sees differently: an expired token no longer ends the session.",
      "A sequence diagram follows one request through the client, the API and the auth service. Each arrow links to the line that sends it.",
      "The stop isolates the guard and the refresh, the three lines that decide whether a second request happens.",
      "You ask about concurrency. The agent explains the race with rotating tokens and suggests a fix you can apply or leave."
    ]
  }
];
