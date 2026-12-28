# Budgetkompis visual review

These are unedited Chrome captures from the same synthetic household in local production builds. The original review starts at `335d2f2`. The follow-up on payment feedback starts at `7263545`. Open any image to see the full viewport. [Measurements](measurements.json) and the [engineering log](../../PROGRESS.md) cover the full set of checks.

## Marking one person's share as paid

The browser held the save request for these screenshots. Look at **Matkonto** in the middle of the screen. The first two captures show the row shortly after the tap. Both have a check on the first person's share. The revised row keeps the edit control in place and leaves the status label aligned. Editing stays disabled until the server responds. For a delay beyond 600 ms, the header shows a quiet saving message.

| Before (`7263545`) | After | After, slow connection |
| --- | --- | --- |
| [![Spinner beside Delvis and hidden pencil](mobile-payment-before.png)](mobile-payment-before.png) | [![Check on the first share and no spinner](mobile-payment-after.png)](mobile-payment-after.png) | [![Sparar in the header without obscuring expense controls](mobile-payment-slow.png)](mobile-payment-slow.png) |

## Mobile at 375 × 812

### Finding and editing an expense

The add control now sits beside filtering and selection. It stays clear of the navigation bar. The list shows full names, Swedish currency values including öre, and a count of the matching rows. The larger controls trade some list density for clearer actions.

| Before | After |
| --- | --- |
| [![Original expenses with clipped names and a partly covered add button](mobile-expenses-before.jpg)](mobile-expenses-before.jpg) | [![Updated expenses with search, full names, and a visible add button](mobile-expenses-after.jpg)](mobile-expenses-after.jpg) |

### Reading the daily budget

The pay period and day count are visible. Spending and today's guideline have separate labels. The date marker can be moved by touch or keyboard.

| Before | After |
| --- | --- |
| [![Original Lönepuls with small amounts over the chart](mobile-home-before.jpg)](mobile-home-before.jpg) | [![Updated Lönepuls with the pay period and values above the chart](mobile-home-after.jpg)](mobile-home-after.jpg) |

### Comparing months

The summary links to adjacent months, shows how much remains unpaid, and aligns the household and personal figures to the same period.

| Before | After |
| --- | --- |
| [![Original monthly balances and previous-month discrepancy](mobile-summary-before.jpg)](mobile-summary-before.jpg) | [![Updated summary with month navigation and unpaid amount](mobile-summary-after.jpg)](mobile-summary-after.jpg) |

### Comparing financing options

The saved comparison selector is within reach above the results. The screen distinguishes a calculation from recording a decision in the budget.

| Before | After |
| --- | --- |
| [![Original financing comparison](mobile-loans-before.jpg)](mobile-loans-before.jpg) | [![Updated comparison and costs](mobile-loans-after.jpg)](mobile-loans-after.jpg) |

## Desktop at 1366 × 900

The wider screens give frequent destinations a permanent place in the sidebar. The dashboard separates daily spending from the rest of the monthly budget. Expense controls and totals align across rows.

| Screen | Before | After |
| --- | --- | --- |
| Dashboard | [![Original desktop dashboard](desktop-home-before.jpg)](desktop-home-before.jpg) | [![Updated desktop dashboard](desktop-home-after.jpg)](desktop-home-after.jpg) |
| Expenses | [![Original desktop expenses](desktop-expenses-before.jpg)](desktop-expenses-before.jpg) | [![Updated desktop expenses](desktop-expenses-after.jpg)](desktop-expenses-after.jpg) |
