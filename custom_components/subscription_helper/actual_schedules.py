"""Read scheduled expenses and map supported recurrences to subscriptions."""

from datetime import date
import json

PERIODS = {
    ("weekly", 1): "weekly",
    ("monthly", 1): "monthly",
    ("monthly", 3): "quarterly",
    ("monthly", 6): "semiannual",
    ("monthly", 12): "yearly",
    ("yearly", 1): "yearly",
}


def read_schedules(session, today):
    from actual.queries import get_accounts, get_payees, get_schedules

    schedules = get_schedules(session)
    if not schedules:
        return {}
    accounts = {account.id: account.name for account in get_accounts(session)}
    payees = {payee.id: payee for payee in get_payees(session)}
    result = {}
    for schedule in schedules:
        try:
            row = scheduled_expense(schedule, accounts, payees, today)
        except (ValueError, TypeError, KeyError, OverflowError):
            continue
        if row is not None:
            result[row["id"]] = row
    return result


def scheduled_expense(schedule, accounts, payees, today):
    from actual.schedules import Schedule

    if schedule.rule is None or schedule.rule.conditions_op not in (None, "and"):
        return None
    conditions = json.loads(schedule.rule.conditions or "[]")
    fields = {condition["field"]: condition for condition in conditions}
    if len(fields) != len(conditions):
        return None
    payee = payees.get(fields.get("description", {}).get("value"))
    if payee and payee.transfer_acct:
        return None
    name = (schedule.name or (payee and payee.name) or "").strip()
    if not name:
        return None
    amount = fields["amount"]
    cents = amount["value"]
    outflow = (amount.get("options") or {}).get("outflow")
    if amount["op"] not in ("is", "isapprox") or type(cents) is not int:
        return None
    if not cents or (cents > 0 and not outflow) or (amount.get("options") or {}).get("inflow"):
        return None

    value = fields["date"]["value"]
    if isinstance(value, str):
        upcoming = date.fromisoformat(value)
        period = "none"
    else:
        recurrence = Schedule.model_validate(value)
        if recurrence.interval < 1:
            return None
        next_dates = recurrence.xafter(today)
        if not next_dates:
            return None
        upcoming = next_dates[0]
        anchor = recurrence.start
        period = PERIODS.get((recurrence.frequency.value, recurrence.interval))
        if (recurrence.skip_weekend or recurrence.end_mode.value != "never"
                or any(pattern.type.value != "day" or pattern.value != anchor.day
                       for pattern in recurrence.patterns)):
            period = None

    if upcoming < today:
        return None
    return {
        "id": schedule.id,
        "name": name,
        "payee": payee.name if payee else "",
        "account": accounts.get(fields.get("acct", {}).get("value"), ""),
        "cents": abs(cents),
        "date": upcoming.isoformat(),
        "billing_period": period,
    }
