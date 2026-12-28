# Budgetkompis engineering log

## Result

The five signed-in pages measured on a throttled mobile profile displayed their largest content 46–54% sooner. Loading the month index on desktop, including background requests, took 18 SQL statements and zero writes, down from 244 statements and 24 writes. The initial paint was later on several pages and the index still took longer to open from the dashboard. The detailed tables include these trade-offs.

The most important privacy fix removes user password hashes from monthly page payloads. The most important integrity fixes protect payments, savings and scenarios when two people edit at the same time. Review [verification and follow-up](#verification-and-follow-up) before any release.

[Home-screen follow-up](#home-screen-payment-follow-up) · [Payment follow-up](#payment-latency-follow-up) · [Timing tables](#final-measurements) · [Screenshots](docs/verification/README.md) · [Measurements](docs/verification/measurements.json) · [Plan](PLANS.md)

## Home-screen payment follow-up

On 2026-12-28 a phone user reported a late check mark or “Sparar…” persisting after `66ba085`. A slow linked expense held up unrelated expenses in the Next.js server action queue. Leaving a changed month also triggered a second request to the destination. The initial local benchmark of isolated taps had missed this sequence.

### Measurements

The [samples and methods](docs/verification/home-screen-payments.json) use the same local build profile and synthetic January 2027 budget as the earlier comparison. In the matched test with 35 ms added to database responses, ordinary single saves were effectively unchanged. Values are medians over 12 clicks after four warm-ups.

| Metric | `66ba085` | Updated |
| --- | ---: | ---: |
| Mobile click to changed check state | 12.45 ms | 13.00 ms |
| Mobile click to two animation frames | 27.55 ms | 26.10 ms |
| Mobile click to save confirmation | 107.7 ms | 106.7 ms |
| Desktop click to save confirmation | 62.9 ms | 65.2 ms |
| SQL statements per ordinary save | 1 | 1 |
| Typical decoded response | 257 bytes | 182 bytes |

Two consecutive clicks exposed the issue. With 90 ms added to each database response, an ordinary expense selected immediately after an annual saving waited **2,910 ms** for confirmation. The updated row finished in **231 ms** while the annual saving continued. Its check changed in 12 and 16 ms respectively. The next visit to the month list fetched it once instead of twice. The trip to that list and back used 18 SQL statements instead of 23. In these single traces the list still appeared later (911 → 1,448 ms). Connection warm-up and prefetch timing varied.

Linked work still costs more. A separate simulation reducing the database response delay from 90 to 2 ms on the updated code brought four annual-saving confirmations from 2.33–4.41 s to 0.68–0.77 s. The second ordinary expense in the two-click sequence took 105 ms. These are local experiments. The only live pre-release check was anonymous deployment and login metadata. It showed function region `iad1`. The update requests `fra1` for proximity to Swedish users and the local connection's region hint. The production database location and timings remain unverified. No database or schema changes are required.

### Changes and checks

- Independent expenses can save concurrently through a same-origin JSON endpoint. It reads the actor from the session, bounds the request body and uses the existing conditional update. A miss writes nothing and invokes the full server action. Linked savings, Swish and loans retain their checks and synchronization. Reusing an already-loaded savings entry avoids extra queries.
- Rapid changes on one row still follow receipt order. The client checks the response before trusting the new state. An ordinary request times out after 15 seconds. A stalled server action gets an explicit status check in a new tab after 16 seconds. The row stays protected until a late response arrives. Quick saves have no "Sparar…" label. A closed app can still lose an unsent queued change.
- Receipts remain inside the signed-in layout for history navigation. Only a stale row or the next month's carry-over comparison needs a new read. The hidden summary calculation is deferred. The launcher and favicon use the existing brand asset.
- Chrome in standalone mode with a 375 × 812 emulated touch display recorded nine freeze/resume pairs. During the ninth, the app was frozen while the saving label was visible. The label cleared after resume and the confirmed mark survived reload. This does not cover physical iOS or Android devices.
- Independent reviews, production build, lint, type check, 285 tests in 25 files, local PostgreSQL integration, backup round-trip, and desktop/mobile browser journeys passed. Cases include a held row with another save and undo, a bad response, a 16-second delayed full action with no duplicate submission, concurrent household edits, navigation during a save and the following month's balance after Back.

### Deployment check

The owner authorized automatic deployment through GitHub. GitHub recorded a successful Vercel Production deployment of `41c2156` on 2026-12-28. Two anonymous checks of the public login page returned HTTP 200 and `arn1::fra1`, previously `arn1::iad1`. The [response header](https://vercel.com/docs/headers/response-headers#x-vercel-id) and [region list](https://vercel.com/docs/regions) place the function in Frankfurt. This confirms the public route's location. It gives no measurement of a signed-in payment on the user's connection.

Both icon files returned HTTP 200. The existing explicit SVG metadata suppressed automatic discovery of the Apple icon. The follow-up declares the 180 × 180 PNG explicitly and checks the rendered link and PNG dimensions in the mobile journey.

## Payment latency follow-up

On 2026-12-28 the user reported a loading indicator when marking an expense paid. This section compares the version pushed to GitHub at `7263545` with the subsequent local changes. The original review below has its own baseline at `335d2f2`.

The check was already optimistic. While it was visible, the old row inserted a spinner, hid its pencil, and waited for the server to rebuild the month. For a standard expense that cost 20 SQL statements and a decoded response of about 41 kB. Database execution itself took about a millisecond in the delayed lab. The elapsed time included repeated trips to the database, page rendering and client processing.

### Results on the same local household

| Chrome profile | Database connection | Median until save confirmed, before → after | Median to two animation frames, before → after |
| --- | --- | ---: | ---: |
| Desktop | Direct | 27.2 → 15.3 ms | 8.0 → 9.5 ms |
| Mobile | Direct | 118.5 → 117.2 ms | 26.4 → 26.1 ms |
| Desktop | 35 ms added on database responses | 478.7 → 62.9 ms | 9.1 → 8.6 ms |
| Mobile | 35 ms added on database responses | 523.3 → 107.7 ms | 26.2 → 27.6 ms |

- In the delayed runs one ordinary save fell from 20 SQL statements to one, with exactly one write in both versions. The decoded server action body fell from 40,649 to 257 bytes. The spinner and missing pencil occurred in all 12 samples per device before the change and in none afterward.
- Six clicks on different rows, paced at 165 ms each, took a median 3.06 → 1.01 seconds on mobile and 3.07 → 1.01 seconds on desktop with the delayed database. The test includes all six input intervals, so the floor is about 0.99 seconds. Four rounds per device. The client can keep accepting taps while saves complete.
- The new shared payment state and summary cost about 2.7 kB of compressed JS on the month route (172,122 → 174,867 bytes). With the direct database, five fresh loads per screen gave the same median mobile LCP for expenses (412 ms) and summary (396 ms) on both versions. Median CLS stayed zero.
- [Screenshots of a pending payment](docs/verification/README.md#marking-one-persons-share-as-paid) and [individual samples](docs/verification/payments.json) accompany this comparison.

**Method.** Both local production builds used the January 2027 fixture and browser profiles described below. Each single-save run alternated paying and undoing the two shares of Matkonto. Discard four warm-ups and measure 12 successive actions per profile from the click timestamp until the row clears `aria-busy`. Two frames after `aria-pressed` changes approximate visual feedback. SQL excludes monitoring and transaction control. A loopback proxy added a 35 ms delay to incoming PostgreSQL data only for the delayed series. Chrome's mobile network throttling was active in both mobile series. Timing noise is visible in the direct and delayed samples. These measurements do not establish production latency or Vercel region placement.

### Implementation and regression checks

- One conditional Prisma update verifies the signed-in member, editable month, row version, name, amount, payer, split, payment dates and absence of linked records or Swish references. It returns the saved row in the same statement. A mismatch falls back to the full serializable workflow. Both paths use the same share, replay and undo rules. Linked savings, loan schedules and Swish retain their full synchronization and refresh.
- Both tabs read the same projected payments and run the existing calculations. The server receipt supplies the next edit version only when the reviewed snapshot matches. Navigation invalidates cached month data once on departure after a lightweight save. This can add a request to the destination. An independent review and browser testing caught stale data on re-entry, including a return to the same month before the original response arrived.
- A slow save shows “Sparar…” in the mobile header or desktop sidebar after 600 ms. Failed writes roll back and show an accessible error even after changing tabs. The in-memory queue is scoped to the signed-in session. There is no offline queue that survives a closed browser.
- Production build, type check, lint, 266 tests in 24 files, PostgreSQL integration and backup tests, and both full Chrome journeys passed. Coverage includes delayed responses, latest edit versions, back navigation, dropped connections, overlapping writes, forged or stale selections, another household and a locked month. The held-request view had no axe violations in the tested tags. Checked 320, 375 and 430 px mobile widths at 100%, 125% and 155% root text sizes.

## Baseline and scope

- The working tree began clean on `main` at `335d2f2`. The only application in this repository is Budgetkompis. Commerce journeys from the brief do not exist here. See [PLANS.md](PLANS.md) for the corresponding real journeys and priorities.
- Next.js App Router 16.2.2, React 19.2.4, TypeScript, Auth.js credentials, Prisma 6.19.3 and PostgreSQL. There are no external tracking scripts, remote fonts or product images in the application.
- Initial verification passed 49 tests in 8 files and ESLint. The unmodified production build passed after running outside the Windows sandbox, which could not create Turbopack's Prisma junction. The baseline build took 2.4 seconds for compilation and 5.8 seconds for TypeScript. Browser and HTTP measurements are reported separately.
- Test setup uses separate loopback ports for the web app and PostgreSQL 17.12. All connection and authentication settings for tests are supplied explicitly. No production service, real user records or payment system is part of the test.
- Independent code reviews identified possible overexposure of user fields, unnecessary queries and writes, inaccessible month history, a mismatched period in the summary, stale shared-payment state and incomplete backup restoration. These findings guide verification.

## Measurement protocol

The original production build served one isolated test household with two members, 18 months, 432 regular expenses, three annual goals, a 12-installment loan, three financing comparisons (60, 120 and 240 months), a test scenario and spending entries. Warm-up generated the expected savings and loan rows. The January 2027 view then had 28 expenses. The final measurements used the same household. Browser and database tests created their own records.

- Use Chrome 159 on the same host, fresh browser contexts per sample and an already authenticated synthetic session. Report medians of five production loads. Desktop is 1366 × 900. Mobile is 375 × 812, touch enabled, CPU throttled 4×, 50 ms added latency and 8/1.5 Mbit/s down/up. Wait for network idle plus 650 ms to include background prefetch. Use Resource Timing and PerformanceObserver for requests, compressed JS, paint, layout shifts and long tasks. JS heap samples are approximate.
- Separately request the complete authenticated document seven times after a warm-up. Measure median elapsed HTTP time, decoded HTML bytes, and per-request SQL and writes with pg_stat_statements in the disposable cluster. Exclude monitoring queries and transaction control. This separates the requested page from work triggered by links.
- For interaction timing, start on the dashboard and follow Months → January → Expenses → Unpaid five times per profile. Measure from the click timestamp until two animation frames after the destination is detected, with 330 ms between steps. Require the month index heading, the detail tab, the selection button and the disappearance of a paid rent row while the unpaid groceries remain. An earlier check could match a January link already on the dashboard. Discarded that trace and repeated both builds, restoring the baseline from the original commit and its lockfile in an isolated folder. The longest Event Timing interaction per run is a lab sample. There is no field INP or real-user percentile in this exercise.
- Use an axe-core scan plus manual keyboard, screenshot and journey review. Browser dimensions are emulations. They do not measure hardware on a physical phone.

## Final measurements

Each pair gives the original value first and the final value second. Values are from local production builds using the same synthetic household. The [machine-readable results](docs/verification/measurements.json) include individual LCP and navigation samples, page medians, database counts and accessibility totals.

### Page rendering

Largest Contentful Paint (LCP) tracks when the main content appeared. First Contentful Paint (FCP) includes the old loading screen. Load marks the browser load event. Long-task excess is the sum of time above 50 ms per long task during the observation window. Times in this table are in milliseconds.

| Screen | Desktop LCP | Mobile LCP | Mobile FCP | Mobile load | Mobile long-task excess |
| --- | ---: | ---: | ---: | ---: | ---: |
| Login | 48 → 56 | 332 → 348 | 332 → 348 | 561.8 → 586.8 | 130 → 134 |
| Dashboard | 380 → 100 | 824 → 404 | 300 → 404 | 585.6 → 610.1 | 164 → 157 |
| Month index | 364 → 72 | 736 → 348 | 272 → 348 | 601.7 → 586.9 | 140 → 171 |
| Month summary | 360 → 84 | 740 → 400 | 264 → 400 | 621.8 → 624.6 | 203 → 168 |
| Expenses | 376 → 92 | 900 → 416 | 296 → 416 | 707.5 → 642.8 | 260 → 171 |
| Loans | 380 → 96 | 792 → 416 | 276 → 416 | 597.8 → 631.7 | 154 → 162 |

The five signed-in screens showed their main content earlier. Removing the intermediate loading screens delays the first paint. On the desktop dashboard, time to first byte rose from 5.6 to 26.4 ms while the browser waited for the actual data. Load times and main-thread blocking were mixed. Cumulative layout shift was zero in every measured load of both builds.

### Direct requests

Each row covers one authenticated document request after warm-up, excluding link prefetch. SQL and write counts are per request. Decoded HTML includes the server component payload.

| Screen | HTTP ms | HTML bytes | SQL | Writes |
| --- | ---: | ---: | ---: | ---: |
| Dashboard | 35.3 → 17.4 | 43,604 → 35,652 | 47 → 16 | 12 → 0 |
| Month index | 17.3 → 11.8 | 62,027 → 53,486 | 5 → 5 | 0 → 0 |
| Month summary | 28.1 → 14.9 | 173,276 → 71,354 | 21 → 13 | 0 → 0 |
| Expenses | 27 → 16 | 173,802 → 86,643 | 21 → 13 | 0 → 0 |
| Loans | 30.2 → 16.6 | 136,460 → 30,656 | 20 → 10 | 4 → 0 |
| Annual budget | 31.9 → 19.6 | 72,277 → 62,927 | 29 → 14 | 12 → 0 |
| Household | 12 → 10.7 | 36,035 → 24,447 | 6 → 5 | 0 → 0 |
| More | 9.9 → 10.6 | 37,363 → 28,683 | 4 → 4 | 0 → 0 |
| Playground | 15.6 → 12.2 | 38,302 → 28,737 | 11 → 8 | 0 → 0 |
| Scenario | 14.5 → 13 | 50,625 → 39,316 | 10 → 7 | 0 → 0 |

The two monthly responses each had 28 occurrences of the password-hash field at baseline. All ten updated documents had zero. Automatic savings and installment synchronization still repairs missing or outdated rows. Unchanged visits produced no writes.

### Browser traffic and memory

Desktop medians include first-party background activity. Compressed JavaScript is the sum of encoded script response bodies. Transfer is total first-party network traffic, including the document, scripts, styles, icons and prefetched data.

| Screen | Requests | Compressed JS bytes | Transfer bytes | SQL | Writes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Login | 14 → 15 | 158,186 → 157,992 | 175,608 → 176,202 | 0 → 0 | 0 → 0 |
| Dashboard | 26 → 18 | 198,337 → 168,557 | 255,853 → 200,047 | 102 → 21 | 24 → 0 |
| Month index | 40 → 19 | 198,337 → 175,509 | 307,451 → 206,925 | 244 → 18 | 24 → 0 |
| Month summary | 25 → 16 | 198,337 → 172,077 | 258,159 → 198,166 | 102 → 13 | 24 → 0 |
| Expenses | 25 → 16 | 198,337 → 172,077 | 258,255 → 199,186 | 102 → 13 | 24 → 0 |
| Loans | 30 → 15 | 176,194 → 166,303 | 242,824 → 188,387 | 102 → 10 | 28 → 0 |

The index went from 23 to 2 background server component requests (407,832 → 37,252 decoded bytes). The desktop summary mounted 308 elements, down from 1,127. Its approximate JS heap fell from 7.0 to 4.5 MB. The mobile expense view went from 1,127 to 353 elements and from about 6.6 to 4.6 MB of JS heap.

### Moving through the app

Each navigation column records the time to the destination in ms. The interaction column is the median of the slowest Event Timing sample on each four-click walk. SQL starts after the dashboard has settled. The separate dashboard row above includes its prefetch work.

| Device | To index | Open January | Show expenses | Unpaid filter | Interaction | SQL | Writes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 40 → 48.8 | 55.8 → 42.7 | 33.3 → 42 | 21.9 → 30.5 | 32 → 24 | 142 → 13 | 0 → 0 |
| Mobile | 244.7 → 281 | 311.6 → 204.6 | 172.4 → 148.6 | 70.8 → 61.8 | 128 → 64 | 197 → 13 | 12 → 0 |

With prefetch completely disabled on the dashboard, the mobile month index appeared after 372 ms. The final implementation prefetches only the read-only index for an existing household. The index, in turn, warms only the active month. This trades five additional dashboard SQL reads for faster access to the index. The final index transition was still 36 ms slower than the original on mobile. Opening January took 107 ms less. Three short desktop steps took about 9 ms longer each. Switching tabs mounts content when the URL selects it. No network request is needed to search or filter a loaded list.

## What the baseline showed

- The desktop month index requested 23 background server-component resources (407,832 decoded bytes). Loading the page including prefetch ran 244 SQL statements and 24 writes. The summary mounted 1,127 DOM elements, including the inactive expense tab.
- The test month response included a password-hash field 28 times. No values were saved in the report. The initial customer-facing pages had unnamed controls and links, missing mobile headings, a clipped More page and a filter dialog hidden behind bottom navigation. The list stopped at 8 of 18 months. Household and person differences on the summary used different periods.

## First implementation and review

- Narrowed database selections, removed complete user records from view queries, removed the unused dashboard detail read and stopped rewriting up-to-date savings links and loan expenses. Replaced eager route prefetching and hand-rolled navigation timers with link status. Kept fast in-page tab changes and deferred unvisited panels.
- Fixed mismatched monthly breakdowns and added unpaid amounts, a category breakdown, linked adjacent months and archive pagination. Reworked shared expense updates and search, hidden selection feedback, exact split totals and Swish history. Replaced overlay divs with native dialogs, labelled icon actions, added keyboard navigation and preserved tab-specific return paths.
- Added atomic invite registration and redemption, explicit backup replacement confirmation, private export responses and additive version 1 backup fields. A local PostgreSQL export/import test passed, including rollback, recurring references, overrides, partial annual contributions and locked loan history. Old backups cannot recreate information never recorded.
- Updated Next.js, Auth.js, React, PostCSS, Zod, Vitest and affected tooling. Removed the unused Prisma auth adapter. Prisma 6.19.3 remains unchanged. Scoped overrides update the two affected dependencies of its configuration package. The original production-only npm audit reported 15 findings. After updates the full audit reported zero. Prisma validation, lint, production build and 116 tests passed at this checkpoint.

## Second review and integration checkpoint

- Independent reviewers identified stale Swish and goal submissions, recurring edits resetting a later payment, an invitation lost on sign-in, partial backups affecting omitted months and loan adjustments overwriting recorded payments. Updated the service checks and form payloads. Competing financing choices now claim one undecided comparison before creating expenses. A stale annual settlement cannot settle the following year. Unchanged payment retries retain timestamps and do not recalculate a loan.
- Ran real PostgreSQL tests for two simultaneous invite acceptances, different shares updated concurrently, exact split arithmetic, changed totals rejected atomically, cross-household access, locked budgets, copied expenses, yearly settlements, partial payments and two financing decisions racing. Both the household suite and the backup/restore suite passed. Expected serialization conflicts were retried by the application. No test uses the application's default database URL.
- Added a standalone Chrome journey test using a separate loopback production server and generated accounts. It covers registration failure and retry, invitation, household membership, income, notes, repeated expense submission, history navigation, search, payment status, Swish selection with hidden rows, copy, lock, backup, sign-out and sign-in. Both profiles passed. Shift+Tab escaped the first version of the native dialog in Chrome. Fixed the boundary handling and re-tested focus return.
- Scanned 16 screens at each width with axe-core and visually inspected the screenshots. Removed the floating control that covered individual expense actions, made destructive confirmations explicit, and exposed active tab state in adjacent-month links. The new spending chart uses larger labels with separate positions, a native date slider and an explanation of the reference amount.
- Traced an intermediate regression to several nested loading screens. The response reached Chrome in 24 ms while the visible summary waited about 350 ms. Retaining the outgoing page with link feedback removed this delay. The intermediate desktop summary LCP dropped from 376 to 88 ms with the loading boundaries removed. After tuning a single active-month prefetch and rendering offscreen rows progressively, the desktop index-to-month transition went from 824 ms in the intermediate version to 46 ms. The original baseline and the final pass are kept separate. The final navigation table uses the corrected destination checks for both builds.
- Used the framework's [link status](https://nextjs.org/docs/app/api-reference/functions/use-link-status) and [native history integration](https://nextjs.org/docs/app/getting-started/linking-and-navigating). The [Next.js Server Action size limit](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverActions) is now 4 MiB to allow larger backups. The import form checks a 4,000,000-byte limit before submitting and the action enforces it again. It rejects ambiguous file-plus-text submissions. The registration check accounts for the [bcrypt.js UTF-8 byte limit](https://github.com/dcodeIO/bcrypt.js). The byte limit applies only to registration. Existing passwords can still be used to log in.

## Additional review and stress tests

- Independent reviews and real two-session tests exposed several stale-edit cases. Versioned expense, income, note, scenario and annual goal changes now check the reviewed record when writing. Payment changes preserve the other member's share and date. Saving, undoing and re-paying the same share in another session cannot silently clear the new payment. Failed changes remain visible while the user corrects them.
- An older month with a missing income record now shows the same zero balance in the form and in the previous period's per-person breakdown. Viewing it creates no records. A user can fill the gap without overwriting a partner's concurrent entry. A backfilled month's rent no longer copies back to its source, and a converted one-off survives updates or deletion of the original recurring expense. The month picker follows the latest earlier month until the user chooses a source.
- Reproduced a savings error with two goals, one partial share and a separate deposit. The dashboard used to subtract those deposits from an already recalculated plan. It now uses the same plan as the expense rows and sums only the outstanding amounts. The database test checks 30.01 kr plus 80.01 kr equals 110.02 kr remaining. Closing a goal shows what will be released, requires confirmation, and rejects a stale version. Renaming a linked bill preserves the recorded contribution after closure.
- Exercised both financing decisions, a variable rate, extra repayment, schedule details, an actual budget month generated from a Playground scenario, destructive cancellation and confirmed deletion in both layouts. Rechecked a native dialog, focus restoration, date slider and pagination manually in the browser. Confirmed income, loan and expense forms keep their öre precision.
- Checked 16 pages and nine dialogs at ten viewport and font combinations. Cases included 320 × 640, phone landscape, tablet, desktop and 130% and 200% root text sizes. Fixed wrapping, form grid minimum widths, dialog scrolling, tab layout and payment badges. All 250 checks passed the repeat sweep.
- A separate retention run opened all panels and searched for the last of 28 rows, then cycled the four tabs and an Escape-closed filter dialog 180 times on each profile. The intermediate icon URL had required revalidation on every tab change (8,964 response bytes in 12 switches). With one versioned SVG, Chrome served all 720 icon lookups per profile from the disk cache and recorded zero additional network bytes. On the final build both profiles retained 1,143 elements and zero open dialogs. The listener counts stayed at 474 on desktop and 475 on mobile. Post-collection heap rose from about 5.6 to 6.6 MB over these 720 history entries. The test checks for accumulating controls and listeners. Other memory leaks are still possible.
- Removed runtime Prisma imports from browser calculations and the unused class-merging dependency. Verified the lockfile with an isolated clean install, validated Prisma, and ran the development seed twice in a disposable schema. The second run left the existing records unchanged. Test entry points check an explicit local test database URL before any database import.

## Final review findings

- Failed registration and login now return an inline message. Name and email stay in the mounted form, the password clears and no credentials are added to the URL. A 320 × 550 test initially found the error 124 pixels above the visible area. The message now receives focus and was fully visible at y = 238. The login link follows an edited or cleared invitation. When a signed-in user arrives with a code, the join form is first visually and in keyboard order.
- Two final reviewers independently found a race involving a rapid second click on a shared bill. In the reproducing browser test, a partner replaced a payment after the first person loaded the page. A queued undo then cleared the new timestamp. Confirmations now compare the reviewed date before sending an undo on the other share. The server distinguishes a new write from a request that found the desired state already present. A double tap cannot silently reverse another member's payment or an ambiguous retry. The app keeps the confirmed status and asks for review. Both cases passed in two browser sessions, as did a normal rapid undo and a deliberately dropped response.
- Numeric forms accept decimal comma and decimal point, reject malformed amounts and keep the rest of the form populated for correction. The Swedish labels and summaries display öre when relevant. Existing monetary units, share rounding and loan terms remain in place.
- The final check also exercised signed-out access, private export rejection, a missing public page, a missing month, a malformed month and a missing scenario. Invalid links returned a Swedish 404 with a route back into the application.

## How the final design works

- The dashboard keeps the dark background and the mint and lilac member colors. It places spending, the day’s guideline and the pay period together. Desktop keeps the most-used tools visible in the sidebar. Mobile keeps the main destinations in a bottom bar and puts creation controls in the relevant section.
- The month index exposes the full history, eight months per page. Users can return to the active month from any page, check the lock state before entering, and change months while staying on the same tab. The summary shows both how much is unpaid and how many expenses remain. The comparison identifies the previous month.
- Expense search uses all rows immediately, including those outside the viewport. The first six rows render up front. Scrolling loads ten more at a time and the keyboard fallback can reveal the rest. During the 28-entry test, pressing Enter and then Tab reached the first newly shown payment on each profile. The narrower layout fits fewer rows at once and shows names, two-person actions and exact amounts.
- Registration, monthly income, recurring expenses, annual goals, loans and Playground use the same accessible input and dialog conventions. A shared payment can no longer be submitted with a filtered-out selection. The review shows whose share is included, the exact total and that recording a Swish ID does not move money.
- The document title identifies the current section. Private paths default to no indexing, including invitation links. The clean login page can be indexed. No tracking script, external font, analytics or consent change was added.

See the [six before-and-after screenshot pairs](docs/verification/README.md) for dashboard, expense list, summary and financing changes.

## Verification and follow-up

| Check | Result on the revised application |
| --- | --- |
| Production build, TypeScript, ESLint, whitespace | Passed. The last rebuild produced the same 23 JavaScript and CSS chunk names and sizes as the measured build. |
| Unit and component tests | 264 passed in 24 files, up from 49 in 8 files |
| PostgreSQL integration | Passed shared household, monthly, scenario, savings, loan and backup suites. Intentional write conflicts exercised the transaction retries. |
| Desktop and mobile Chrome journeys | Passed with two synthetic accounts per profile, including a failed login, an invalid invitation, a lost response and repeated taps on both shares. A nine-month run reached the second page, locked and unlocked there, then returned to the active month. |
| Automated accessibility | All 16 screens on both profiles returned HTTP 200 without client errors. The original scan found 51 unnamed buttons and 8 unnamed links per profile, plus 14 missing headings on mobile. The repeat scan found no violations on these 32 views or 22 open dialogs with axe-core 4.14.1, WCAG 2.0 and 2.1 A/AA tags and best practices. |
| Layout | 380 checks across 16 pages and 22 dialogs, each at ten viewport and font combinations. No failures in the tested controls, headings, page widths and dialog bounds. |
| Installation and dependencies | Clean lockfile install, Prisma generation and validation, and two local seed runs passed. The full npm audit returned zero known vulnerabilities at the time of the check. |

The [setup and test commands](README.md#test) use an explicit local test database. The test scripts create their own households. The test suite requires an installed Chromium-based browser. The tests used no production data, real payments or orders. The user subsequently requested a push of the initial work to GitHub. Commit `7263545` was verified on `origin/main`. The external deployment was not checked.

1. **Review past exposure before release.** If the old version was ever deployed, establish which users could access affected responses and follow the applicable incident process. Local synthetic tests cannot establish whether any production hash was viewed. The fix is in the workspace.
2. **Verify real devices and field performance.** Check Safari on a physical phone, screen reader navigation, a cold application start and a remote database in a non-production environment. The lab results do not establish real-user Core Web Vitals. Use existing consent and measurement controls if gathering field data.
3. **Plan for larger backups.** The current restore form accepts up to 4,000,000 bytes. A larger backup needs a separate restore path. An older version 1 backup cannot recover links or timestamps never included in the file. Rehearse restores on a separate database before using an older export.
4. **Keep the scope explicit.** This project has no store or checkout. Product variants, carts, payment authorizations and conversions require a separate storefront and test environment.
