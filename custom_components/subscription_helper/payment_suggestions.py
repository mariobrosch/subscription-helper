"""Suggest expenses for recurring subscriptions with confirmed payment history."""

from collections import Counter, defaultdict
from datetime import date, timedelta
from decimal import Decimal
from itertools import islice

from .schedule import payments


def normalize_payee(value):
    return " ".join(value.split()).casefold()


def merchant(payment):
    return normalize_payee(payment["payee"]), payment["account"]


def within_tolerance(cents, amount, percent):
    """Compare booked and expected amounts without rounding the limit."""
    if amount is None:
        return False
    expected = Decimal(amount) * 100
    return expected > 0 and abs(cents - expected) * 100 <= expected * Decimal(str(percent))


def suggestions(records, links, expenses, today):
    linked = {tx_id for history in links.values() for tx_id in history}
    cutoff = today - timedelta(days=90)
    recent = [(date.fromisoformat(tx["date"]), tx) for tx in expenses.values()
              if tx["id"] not in linked and cutoff.isoformat() <= tx["date"] <= today.isoformat()]
    proposed = []
    owners = Counter()
    for record in records:
        history = links.get(record["id"])
        if not history or record["archived"] or record["billing_period"] == "none":
            continue
        latest = max(history.values(), key=lambda tx: (tx["date"], tx["id"]))
        merchant_key = merchant(latest)
        if not merchant_key[0]:
            continue
        last_paid = date.fromisoformat(latest["date"])
        tolerance = timedelta(days=2 if record["billing_period"] == "weekly" else 5)
        schedule = dict(record, auto_renew=True, payment_date=record["payment_date"] or latest["date"])
        end = date.fromisoformat(record["end_date"]) if record.get("end_date") and not record["auto_renew"] else date.max
        due_dates = list(payments(schedule, max(last_paid, cutoff) - tolerance, today + tolerance))
        previous_due = min((due for due in due_dates if abs(due - last_paid) <= tolerance),
                           key=lambda due: abs(due - last_paid), default=last_paid)
        expected = int(Decimal(record["amount"]) * 100) if record["amount"] is not None else None
        candidates = []
        for booked, tx in recent:
            if booked <= last_paid or booked > end or merchant(tx) != merchant_key:
                continue
            due = min(due_dates, key=lambda day: abs(day - booked), default=None)
            if due is None or due <= previous_due or abs(due - booked) > tolerance:
                continue
            rank = (-due.toordinal(), abs(due - booked), abs(tx["cents"] - expected) if expected is not None else 0)
            candidates.append((rank, tx))
            owners[tx["id"]] += 1
        candidates.sort(key=lambda candidate: candidate[0])
        if candidates and (len(candidates) == 1 or candidates[0][0] != candidates[1][0]):
            proposed.append((record, candidates[0][1]))
    return sorted(((record, tx) for record, tx in proposed if owners[tx["id"]] == 1),
                  key=lambda item: item[1]["date"], reverse=True)


def historical_matches(record, links, available):
    """Find unlinked expenses for review using a known merchant or payee and amount."""
    history = links.get(record["id"], {}).values()
    merchants = {merchant(tx) for tx in history if normalize_payee(tx["payee"])}
    labels = {normalize_payee(record[key]) for key in ("name", "provider")} - {""}
    expected = int(Decimal(record["amount"]) * 100) if record["amount"] is not None else None
    matches = (
        tx for tx in available
        if merchant(tx) in merchants
        or (not merchants and tx["cents"] == expected and normalize_payee(tx["payee"]) in labels)
    )
    return sorted(matches, key=lambda tx: (tx["date"], tx["id"]), reverse=True)


def recurrence_key(payment):
    return (*merchant(payment), payment["cents"])


def unknown_recurrences(records, links, expenses, today, ignored=()):
    """Suggest one current fixed-amount pattern per unknown payee."""
    known = {
        label for record in records
        for value in (record["name"], record["provider"])
        if (label := normalize_payee(value))
    }
    linked = {tx_id for history in links.values() for tx_id in history}
    known.update(merchant(tx)[0] for history in links.values() for tx in history.values())

    groups = defaultdict(list)
    for tx in expenses.values():
        key = recurrence_key(tx)
        payee = key[0]
        if payee and payee not in known and tx["id"] not in linked and key not in ignored:
            groups[key].append(tx)

    patterns = defaultdict(list)
    for (payee, _, _), group in groups.items():
        if len(group) < 3:
            continue
        latest = sorted(group, key=lambda tx: tx["date"])[-3:]
        first, middle, last = (date.fromisoformat(tx["date"]) for tx in latest)
        if not first < middle < last <= today:
            continue
        for period, margin, horizon in (("weekly", 1, 8), ("monthly", 4, 35), ("quarterly", 5, 97)):
            if (today - last).days > horizon:
                continue
            schedule = {"payment_date": first.isoformat(), "billing_period": period, "auto_renew": True}
            tolerance = timedelta(days=margin)
            due = list(islice(payments(schedule, first + timedelta(days=1), last + tolerance), 2))
            if len(due) == 2 and all(abs(booked - expected) <= tolerance
                                     for booked, expected in zip((middle, last), due)):
                patterns[payee].append(dict(latest[-1], billing_period=period))
                break

    return sorted((matches[0] for matches in patterns.values() if len(matches) == 1),
                  key=lambda tx: (tx["date"], tx["payee"]), reverse=True)
