# Budgetkompis improvement plan

## Scope and guardrails

The supplied workspace at `335d2f2` contains a Swedish, two-person household budget application. The repository has no product catalog, variants, shopping cart, order, checkout or payment processor. The work here follows the existing application and its customer journeys. Recording a Swish reference only updates a household ledger. No money changes hands.

- Use only a disposable loopback PostgreSQL cluster, local builds, test credentials and synthetic households. No production connections, deployments, real payments or orders.
- Preserve access boundaries, two member slots, Swedish formatting, amounts in öre, pay cycles, custom shares, locked periods, recurring charges, annual plans and loan terms.
- Retain the dark monochrome identity, direct language and short mobile flows. No analytics, consent or third-party script changes.
- Keep pre-existing changes intact. Do not commit generated output, credentials, database files or user data.

## Priorities

| Priority | Journey and evidence | Acceptance check |
| --- | --- | --- |
| P0 | A detailed expense includes the complete updating user relation. Inspect what crosses into browser responses. | No password hashes or unnecessary user records reach the client, including hidden tabs. Private exports are uncached. |
| P0 | A shared expense can have simultaneous edits from two people. A local queue can replay stale values. | Changing one share cannot undo the other. Rapid edits, failures, partial payments and refreshes reconcile correctly. |
| P0 | Two-member onboarding and backup import have multiple related writes. | Invalid invites leave no account, concurrent joins respect capacity, failed imports are atomic, supported records survive a round trip. |
| P1 | The month view mixes two periods in one breakdown. Months disappear after row eight. | Household and individual figures use the same period. All months are reachable. Search, filters and actions preserve context. |
| P1 | Home loads unused month details. Full prefetch and automatic schedule synchronization can perform work for unvisited pages. Loan comparisons ship unused schedules. | Measure production-mode navigation, HTML, JS, requests and SQL on identical fixtures. Eliminate redundant work without caching private data across requests or skipping repairs. |
| P1 | Dialogs, tabs, optimistic feedback, authentication and small screens affect frequent tasks. | Keyboard and screen reader labels, focus return, escape, error recovery, tap targets, readable amounts, useful empty states and no clipped controls. |
| P2 | Review secondary routes and maintenance risks. | Consistent page titles, private indexing policy, useful 404/error/loading states, focused tests and no unwanted dependencies. |

## Verification cycle

1. Capture the baseline on the unmodified production build. Exercise the public screens, authenticated dashboard, month overview and detail, annual goals, loans, household, More, Playground and scenario detail. Record desktop and mobile screenshots.
2. Address the highest-impact privacy, data integrity and navigation problems. Add targeted regression coverage alongside the fixes.
3. Measure with the same data, browser, viewport and build settings. Separate laboratory timings from field Core Web Vitals. Inspect request counts, transfer sizes, SQL reads and writes, interaction traces and layout stability.
4. Review the rendered result at narrow and wide widths. Exercise successful and rejected actions with test data, dual sessions, history navigation and keyboard-only interaction.
5. Have independent reviewers recheck the changes. Resolve findings, repeat the critical checks, run the full tests, lint, type check and production build. Summarize evidence and open limitations in [PROGRESS.md](PROGRESS.md).

## Follow-up from the payment latency report

The user reported a visible wait on an everyday paid/unpaid toggle after `7263545`. Prioritize this interaction separately from page speed.

1. Measure the visual check, the time the row stays busy, SQL calls and the response size. Repeat with a direct test database and controlled database latency.
2. Keep the row and balances responsive. Save an ordinary expense in one guarded statement. Preserve the full validation and synchronization path for conflicts, loans, annual savings and Swish.
3. Hold and drop real requests in the local browser tests. Cover navigation during a save, partner changes, retries, locks, authorization, edit versions and accessible feedback. Compare the same profiles again and record the results in [PROGRESS.md](PROGRESS.md#payment-latency-follow-up).

## Home-screen payment follow-up

After `66ba085`, the reported symptom was a late check mark or a lingering “Sparar…” on a phone launched from its home screen.

1. Reproduce ordinary expenses, annual savings and loans in a throttled mobile production build. Distinguish the tap, the visible check and confirmation. Include a second expense while a slow one is in flight.
2. Remove cross-row waiting while keeping the order of changes to the same expense. Verify membership, locks, linked contributions, changed shares, errors and late responses. Revisit cached months, including the following month's balance comparison.
3. Check background and resume in standalone mode. Record controlled latency comparisons in [the log](PROGRESS.md#home-screen-payment-follow-up).
4. The owner subsequently authorized a GitHub push and a public region check. Use only anonymous login-page metadata and deployment status for that check. Keep all ledger activity on the local test database.

## Outcome

The P0 through P2 work above is implemented for Budgetkompis. Review passes covered onboarding, budget periods, shared payments, data boundaries, financing, annual savings, Playground and client interactions. The [engineering log](PROGRESS.md) tracks the experiments, verification results and remaining limits. The [visual comparison](docs/verification/README.md) shows the original and updated product with the same synthetic household.

Commerce flows remain outside the scope of this repository. A storefront review would require the corresponding application and its test checkout.
