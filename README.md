# Subscription Helper for Home Assistant

[![HACS custom integration](https://img.shields.io/badge/HACS-Custom-orange.svg)](https://hacs.xyz/)

Track subscriptions, recurring costs, payment dates, and cancellation deadlines in Home Assistant. The **My Subscriptions** sidebar dashboard includes a monthly cost estimate, the next scheduled payment, and a table you can sort and customize. The integration also provides a shared calendar and sensors for automations.

[Actual Budget](https://actualbudget.org/) is optional. Connect it to compare recorded payments with expected costs and find recurring expenses that might belong in your subscription list.

![My Subscriptions dashboard showing monthly costs, payment suggestions, possible missing subscriptions, and the subscription table](docs/screenshots/dashboard.png)

Screenshots use sample subscriptions and transactions.

## Installation

Subscription Helper 2.x requires Home Assistant **2026.12.0 or later**. Use an administrator account to open the dashboard and manage subscriptions. The dashboard and sidebar title follow your Home Assistant profile language. The interface supports English and Dutch, with English as the fallback.

### Install through HACS

1. Open **HACS** and choose **Custom repositories** from the top-right menu.
2. Add [mariobrosch/subscription-helper](https://github.com/mariobrosch/subscription-helper) and select **Integration** as the category.
3. Search for **Subscription Helper**, open it, and select **Download**.
4. Restart Home Assistant.

### Install manually

1. Download the repository and copy the `custom_components/subscription_helper` folder into your Home Assistant configuration directory. The resulting path should be `<config>/custom_components/subscription_helper/manifest.json`.
2. Restart Home Assistant.

### Set up or upgrade

- **New installation.** Go to **Settings → Devices & services → Add integration**, select **Subscription Helper**, and create the first subscription. Then open **My Subscriptions** from the sidebar to manage your list.
- **Upgrading from 1.x.** Back up Home Assistant, update the integration, and restart. Existing subscriptions are migrated in place and keep their sensor IDs. The `subscription_helper.update_options` action remains available. Enter payment dates in the dashboard if you want to schedule payments for existing subscriptions. The legacy end date remains the contract end date. To return to 1.x, restore your pre-upgrade backup.

## Manage subscriptions

Select **Add subscription** in **My Subscriptions**. Only the name is required. Select **Edit** on an existing row to update its details, archive it, or delete it.

| Setting | How it is used |
| --- | --- |
| **Amount (€)** and **Billing period** | Enter the amount charged per billing period. The dashboard supports weekly, monthly, quarterly, every six months, yearly, and no recurring interval. The monthly estimate normalizes recurring amounts to a monthly cost. Weekly amounts are estimated at 52 payments per year. |
| **Payment date** and **Automatically renew** | Set the first date you want the schedule to use. With automatic renewal enabled, payments recur on the chosen interval. Weekly schedules repeat every seven days. Month-based schedules keep the original day and use the month's last day when needed. With automatic renewal off, the payment date schedules a single event. |
| **Contract end date** | Drives the end-date sensors. It also provides the date from which a cancellation deadline can be calculated. |
| **Cancellation deadline** and **Notice period (days)** | A deadline you enter takes precedence. Otherwise, when you enter both a contract end date and a notice period, the integration subtracts the notice period from the end date. |
| **Provider**, **Category**, and **Icon** | Add context to subscription rows. Categories are free text. For an icon, search the Home Assistant icon picker for an MDI icon such as `mdi:music`. |
| **Management link**, **Payment method**, **Account or contract number**, **Contract length**, and **Notes** | Store information you need when reviewing, renewing, or cancelling a subscription. |

![Editing a monthly subscription with its payment date, contract end date, and cancellation notice period](docs/screenshots/subscription-editor.png)

Use **Columns** to show, hide, or reorder fields, and click a column heading to sort. Column and sorting preferences are saved in the current browser for your Home Assistant user. Use **Show archived** to find archived subscriptions and **Restore** to return one to the active list. Archived subscriptions are omitted from the active overview, calendar, and reminders. Their sensors remain available to automations.

### Calendar and reminders

Open the shared **Subscriptions** calendar in Home Assistant to see all-day events for scheduled payments and cancellation deadlines. Calendar events currently use the Dutch labels `Betaling` (payment) and `Opzegdeadline` (cancellation deadline).

Home Assistant creates a persistent notification seven days before a cancellation deadline. If Home Assistant was offline, it can still create the reminder when it comes back online during that seven-day window, including on the deadline itself. When you enter a management link, the reminder includes it.

## Connect Actual Budget

Use the dashboard, calendar, and reminders on their own or connect an Actual Budget server for payment matching. The payment suggestion section appears once a budget is connected.

1. Open **My Subscriptions → Actual Budget**.
2. Choose **Use an existing integration** and select a configured **Actual Budget** integration in Home Assistant. My Subscriptions reads its connection details from Home Assistant and saves the selected integration and matching preference.
3. For a standalone server, choose **Connect manually**. Enter the **Actual server URL**, **budget name or Sync ID**, and **Actual server password**. For an encrypted budget, also enter the **budget encryption password**.
4. Set **Maximum difference for automatic linking (%)** for all subscriptions. The default is **5%**, including for existing connections after upgrading. Enter **0** for exact matches.
5. Select **Save**. Home Assistant checks that it can read the budget before saving the connection.

Reopen **Actual Budget** to see up to five recent booked transactions from the past year, including income and expenses. Each entry shows the payee, date, account and signed amount. Transfers, pending transactions and opening balances are excluded. The preview can reuse data for up to five minutes. Select **Refresh** under **Payment suggestions** before reopening the dialog to fetch the latest data.

The dashboard uses Home Assistant’s configured currency to format amounts, with EUR as the fallback. This setting only affects how amounts are displayed. Changing the currency leaves the numeric amounts unchanged and does not apply exchange rates.

Use an Actual budget in the same currency as the dashboard, and make sure the Actual server is reachable from Home Assistant. The integration reads transactions from the past year into memory using a temporary local budget copy. Connection details, payment links, and ignored patterns are stored in Home Assistant. Linking, unlinking, adding, and ignoring proposals have no effect on the transactions saved in Actual Budget.

![Actual Budget setup with the server URL, budget identifier, and password fields](docs/screenshots/actual-budget-settings.png)

### Link an existing payment

1. Select **Actual payments** next to a subscription.
2. Search by transaction details such as the date, payee, account, or amount. Choose an expense and select **Link payment**.
3. Review the linked payment history in the same window. Select **Unlink** to remove a match.

A subscription can have multiple linked payments. Each expense can be linked to one subscription. The table shows the latest linked payment, with the amount captured at linking compared against the subscription's current configured amount. A positive difference means the recorded charge was higher. The difference is available when you set an expected amount for the subscription.

Open a subscription’s **Actual payments** dialog to review suggested payments from the past year. Suggestions match the payee and account of a linked payment or, before any payments are linked, the subscription name or provider and the exact amount. Select **Link payment** beside a suggestion to confirm it. You can also search manually in the same dialog.

![Actual payments dialog with linked history and a searchable expense selected for linking](docs/screenshots/link-actual-payment.png)

### Confirm a payment suggestion

Once you link a payment for a recurring subscription, **Payment suggestions** looks for a recent expense from the same payee and account near a scheduled billing date. If there is no payment date, the most recent linked payment anchors the schedule. The amount helps rank candidates, so a charge can still be suggested after a price change. Ambiguous matches are left for manual linking.

For a €20 subscription with a 5% limit, a matching charge from €19 through €21 links automatically. A €22 charge is 10% higher and requires confirmation.

1. Look for the orange **Review payment** button in the subscription row. Select it to jump to the matching proposal. The **Payment suggestions** count includes only payments awaiting confirmation.
2. Under **Manual confirmation required**, compare the payee, date, paid amount and expected amount. For a positive subscription price, the dashboard also shows the percentage difference and your configured limit.
3. Select **Confirm match** if the payment belongs to this subscription. The count updates and the warning clears when there are no more proposals for that row. To change the expected price, select **Edit** separately.

### Add or ignore a possible missing subscription

**Possible missing subscriptions** looks for three recent expenses from the same payee and account with the same amount, paid at weekly, monthly, or quarterly intervals. Known payees and ambiguous patterns are skipped.

- **Add subscription** creates a recurring subscription using the payee, amount, billing interval, and most recent payment date. It links the most recent expense automatically.
- **Ignore** hides the proposal and remembers the payee, account, and amount. A new expense with the same pattern stays out of the suggestions after reloading. You can still find the expense when linking a payment manually.

### Import a scheduled payment

**Scheduled payments in Actual Budget** lists upcoming expenses with a fixed or estimated amount. Select **Add subscription** to copy the name, amount, and payment schedule into My Subscriptions. One-time payments and simple weekly, monthly, quarterly, six-month, and yearly schedules can be imported. Custom recurrences and schedules with an occurrence limit or weekend adjustment can be reviewed in the list. An imported schedule disappears from the list to prevent duplicate imports. The import copies the schedule into a My Subscriptions entry.

## Home Assistant entities and automations

Each subscription creates a **Days remaining** sensor and a **Status** sensor. Use the actual entity IDs shown under **Settings → Devices & services → Entities** in your configuration.

| Entity | Meaning |
| --- | --- |
| `sensor.<subscription>_days_remaining` | Days until the contract end date. The value is negative after that date and unknown when there is no end date. |
| `sensor.<subscription>_status` | `active`, `expiring_soon` when the end date is within seven days, or `expired` after the end date. |

The status sensor exposes `end_date`, `cost`, `renewal_period`, `provider`, `cancellation_period`, and `payment_method` when those values are set. The status sensor tracks the contract end date. The dashboard and built-in reminders also track the cancellation deadline.

### Update a subscription from an automation

Use `subscription_helper.update_options` to update an existing subscription. Identify it with `entity_id` (either sensor) or `config_entry_id`. Include only the fields you want to change.

| Field | Value |
| --- | --- |
| `end_date` | Contract end date in `YYYY-MM-DD` format |
| `cost` | Amount per billing period in the configured currency |
| `renewal_period` | `none`, `weekly`, `monthly`, or `yearly`. Use the dashboard editor for quarterly or six-month billing. |
| `provider` | Provider name |
| `cancellation_period` | Notice period in days |
| `payment_method` | Payment method |
| `account_number` | Account or contract reference |
| `notes` | Subscription notes |

Run this example from **Developer Tools → Actions** or use it as an action in an automation.

```yaml
action: subscription_helper.update_options
data:
  entity_id: sensor.northstar_music_status
  end_date: "2027-01-31"
  cost: 12.99
```

### Notify when a contract is about to end

This automation uses the status sensor to send a separate notification about the contract end date. Replace the sample sensor and notification action with yours.

```yaml
alias: Notify when a subscription is expiring
triggers:
  - trigger: state
    entity_id: sensor.northstar_music_status
    to: expiring_soon
actions:
  - action: notify.mobile_app_your_phone
    data:
      title: Subscription ending soon
      message: >
        Northstar Music ends on {{ state_attr(trigger.entity_id, 'end_date') }}.
```

You can apply Home Assistant labels to subscription entities to group related sensors in automations. You can also add sensors to a regular dashboard with an **Entities** card.

```yaml
type: entities
title: Subscription status
entities:
  - sensor.northstar_music_status
  - sensor.northstar_music_days_remaining
```

## Troubleshooting

| Issue | What to check |
| --- | --- |
| The sidebar entry is missing | Confirm that Subscription Helper is installed and has at least one configured entry. Restart Home Assistant, use an administrator account, and reload the frontend if you recently updated. |
| The Actual Budget connection fails | Check that Home Assistant can reach the server URL, that the name or Sync ID selects the intended budget, and that the server and encryption passwords are correct. |
| A payment is missing from manual search | Search by payee, date, account, or amount. The picker shows eligible expenses from the past year, and narrows the list as you type. An expense already linked to a subscription appears in its linked history. |
| No recurring expense suggestions appear | Check that the budget is connected and select **Refresh**. Payment matches need a previously linked expense and a compatible billing date. Possible missing subscriptions need three recent expenses with a consistent amount and interval. |
| A cancellation reminder is missing | Confirm the subscription is unarchived and its cancellation deadline is within the reminder window. You can enter the deadline directly or calculate it from the end date and notice period. |

## Support and license

Report bugs and request features in [GitHub Issues](https://github.com/mariobrosch/subscription-helper/issues). Include your Home Assistant and Subscription Helper versions and remove any private account details from logs or screenshots.

Thanks to [@danbloor](https://github.com/danbloor) for suggesting that the dashboard use Home Assistant’s currency, and to [@krzysiek2788](https://github.com/krzysiek2788), [@mariobrosch](https://github.com/mariobrosch), and everyone who has reported issues or suggested improvements.

Released under the [MIT License](LICENSE).
