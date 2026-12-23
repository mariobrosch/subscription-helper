"""Subscription validation, date calculations."""

from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
import re
from urllib.parse import urlsplit

from .const import CONF_STATUS_ICON

PERIOD_MONTHS = {"none": 0, "monthly": 1, "quarterly": 3, "semiannual": 6, "yearly": 12}
PERIODS = {"weekly", *PERIOD_MONTHS}
TEXT_FIELDS = ("name", "category", "management_url", "notes", "provider",
               "payment_method", "account_number", "contract_length", CONF_STATUS_ICON)
DATE_FIELDS = ("payment_date", "end_date", "cancellation_deadline")
FIELDS = {*TEXT_FIELDS, *DATE_FIELDS, "amount", "billing_period", "auto_renew",
          "cancellation_notice_days", "archived"}


def validate(values):
    record = {field: str(values[field]).strip() if values.get(field) is not None else ""
              for field in TEXT_FIELDS}
    if not record["name"]:
        raise ValueError("name_required")
    icon = record[CONF_STATUS_ICON]
    if icon and not re.fullmatch(r"mdi:[a-z0-9]+(?:-[a-z0-9]+)*", icon):
        raise ValueError("invalid_icon")
    for field in DATE_FIELDS:
        value = values.get(field)
        record[field] = date.fromisoformat(value).isoformat() if value else None
    record["billing_period"] = values.get("billing_period", "none")
    if record["billing_period"] not in PERIODS:
        raise ValueError("invalid_period")
    record["auto_renew"] = values.get("auto_renew") is True
    record["archived"] = values.get("archived") is True
    amount = values.get("amount")
    try:
        amount = Decimal(str(amount)) if amount not in ("", None) else None
        if amount is not None and (not amount.is_finite() or not 0 <= amount <= 1_000_000_000):
            raise ValueError("invalid_amount")
        record["amount"] = str(amount.quantize(Decimal("0.01"))) if amount is not None else None
    except InvalidOperation as err:
        raise ValueError("invalid_amount") from err
    notice = values.get("cancellation_notice_days")
    if notice not in ("", None):
        try:
            days = Decimal(str(notice))
        except InvalidOperation as err:
            raise ValueError("invalid_notice") from err
        if not days.is_finite() or not 0 <= days <= 3650 or days != days.to_integral_value():
            raise ValueError("invalid_notice")
        notice = int(days)
    else:
        notice = None
    record["cancellation_notice_days"] = notice
    if record["management_url"]:
        url = urlsplit(record["management_url"])
        if url.scheme not in ("https", "http") or not url.netloc:
            raise ValueError("invalid_url")
    cancellation_deadline(record)
    return record


def cancellation_deadline(record):
    if record["cancellation_deadline"]:
        return date.fromisoformat(record["cancellation_deadline"])
    notice = record["cancellation_notice_days"]
    if record["end_date"] and notice is not None:
        return date.fromisoformat(record["end_date"]) - timedelta(days=notice)
    return None


def payments(record, first, last):
    """Yield scheduled payments in an inclusive date range, using the original day."""
    if not record["payment_date"]:
        return
    anchor = date.fromisoformat(record["payment_date"])
    period = record["billing_period"] if record["auto_renew"] else "none"
    if period == "weekly":
        days_until_start = max(0, (first - anchor).days)
        first_offset = ((days_until_start + 6) // 7) * 7
        for offset in range(first_offset, (last - anchor).days + 1, 7):
            yield anchor + timedelta(days=offset)
        return
    interval = PERIOD_MONTHS[period]
    if not interval:
        if first <= anchor <= last:
            yield anchor
        return
    anchor_month = anchor.year * 12 + anchor.month - 1
    difference = first.year * 12 + first.month - 1 - anchor_month
    month_index = anchor_month + max(0, difference // interval) * interval
    last_month = last.year * 12 + last.month - 1
    while month_index <= last_month:
        year, month = divmod(month_index, 12)
        month += 1
        day = date(year, month, min(anchor.day, monthrange(year, month)[1]))
        if first <= day <= last:
            yield day
        month_index += interval


def next_payment_date(record, today):
    if not record["payment_date"]:
        return None
    anchor = date.fromisoformat(record["payment_date"])
    if anchor >= today:
        return anchor
    horizon = today + timedelta(days=min(366, (date.max - today).days))
    return next(payments(record, today, horizon), None)


def status(record, today):
    if record["archived"]:
        return "archived"
    end = date.fromisoformat(record["end_date"]) if record["end_date"] else None
    if end and end < today and not record["auto_renew"]:
        return "expired"
    deadline = cancellation_deadline(record)
    if deadline and 0 <= (deadline - today).days <= 7:
        return "cancellation_due"
    return "active"
