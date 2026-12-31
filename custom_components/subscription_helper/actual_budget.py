"""Read Actual Budget expenses and store manually confirmed links."""

from asyncio import Lock
from datetime import timedelta
from decimal import Decimal
from tempfile import TemporaryDirectory
from time import monotonic
from urllib.parse import urlsplit

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .actual_schedules import read_schedules
from .const import DOMAIN
from .payment_suggestions import (
    historical_matches, recurrence_key, suggestions, unknown_recurrences, within_tolerance,
)

from .schedule import validate

ACTUAL_DOMAIN = "actualbudget"
DEFAULT_TOLERANCE = 5


def server_url(value):
    """Validate the URL before persisting a connection."""
    value = value.strip().rstrip("/")
    try:
        parts = urlsplit(value)
        if (
            parts.scheme in ("https", "http")
            and parts.hostname and not parts.username and parts.password is None
            and not parts.query and not parts.fragment
        ):
            _ = parts.port
            return value
    except ValueError:
        pass
    raise vol.Invalid("Enter an HTTP or HTTPS server URL")


def read_budget(settings, today):
    """Read expenses and schedules from a temporary copy of the budget."""
    from actual import Actual
    from actual.queries import get_transactions

    with TemporaryDirectory(prefix="subscription-actual-") as directory:
        with Actual(
            base_url=settings["url"],
            password=settings["password"],
            file=settings["budget"],
            encryption_password=settings.get("encryption_password") or None,
            data_dir=directory,
            cert=settings.get("cert"),
        ) as actual:
            transactions = get_transactions(
                actual.session,
                start_date=today - timedelta(days=365),
                end_date=today + timedelta(days=1),
                transfer=False,
            )
            booked = [
                tx for tx in transactions
                if tx.amount is not None and not (tx.pending or tx.starting_balance_flag)
            ]

            def describe(tx):
                return {
                    "date": tx.get_date().isoformat(),
                    "payee": (tx.payee.name if tx.payee else tx.imported_description) or "",
                    "account": tx.account.name if tx.account else "",
                }

            rows = {
                tx.id: {**describe(tx), "id": tx.id, "cents": -tx.amount}
                for tx in booked if tx.amount < 0
            }
            latest = sorted(
                booked, key=lambda tx: (tx.get_date(), tx.sort_order or 0), reverse=True
            )[:5]
            recent = [{**describe(tx), "cents": tx.amount} for tx in latest]
            return rows, recent, read_schedules(actual.session, today)


class ActualPayments:
    """Manage a dashboard-wide Actual connection and subscription payments."""

    def __init__(self, hass):
        self.hass = hass
        self.store = Store(hass, 1, f"{DOMAIN}.actual", private=True)
        self.settings = {}
        self.links = {}
        self.ignored = set()
        self.unlinked = set()
        self.expenses = {}
        self.recent = []
        self.scheduled = {}
        self.last_fetch = None
        self.last_sync = None
        self.source_revision = None
        self.lock = Lock()

    async def load(self):
        data = await self.store.async_load() or {}
        self.settings = data.get("settings", {})
        self.links = data.get("links", {})
        self.ignored = {tuple(key) for key in data.get("ignored", [])}
        self.unlinked = set(data.get("unlinked", []))

    async def save(self, settings, links, *, ignored=None, unlinked=None):
        ignored = self.ignored if ignored is None else ignored
        unlinked = self.unlinked if unlinked is None else unlinked
        await self.store.async_save({
            "settings": settings, "links": links, "ignored": sorted(ignored),
            "unlinked": sorted(unlinked),
        })
        self.settings = settings
        self.links = links
        self.ignored = ignored
        self.unlinked = unlinked

    async def read(self, settings):
        return await self.hass.async_add_executor_job(
            read_budget, settings, dt_util.now().date()
        )

    def actual_entries(self):
        return [
            entry for entry in self.hass.config_entries.async_entries(ACTUAL_DOMAIN)
            if entry.disabled_by is None and all(entry.data.get(key) for key in ("endpoint", "file", "password"))
        ]

    def resolve_settings(self, settings):
        if "entry_id" not in settings:
            return settings, None
        entry = next((entry for entry in self.actual_entries()
                      if entry.entry_id == settings["entry_id"]), None)
        if entry is None:
            raise ValueError("Selected Actual Budget integration is unavailable")
        data = entry.data
        cert = (data.get("cert") or "").strip()
        return {
            "url": data["endpoint"],
            "budget": data["file"],
            "password": data["password"],
            "encryption_password": data.get("encrypt_password"),
            "cert": False if data.get("skip_validate_cert") or cert.upper() == "SKIP" else cert or None,
        }, entry.modified_at

    def record_fetch(self, expenses, recent, scheduled, revision):
        self.expenses = expenses
        self.recent = recent
        self.scheduled = scheduled
        self.source_revision = revision
        self.last_fetch = monotonic()
        self.last_sync = dt_util.utcnow().isoformat()

    async def configure(self, settings):
        async with self.lock:
            resolved, revision = self.resolve_settings(settings)
            expenses, recent, scheduled = await self.read(resolved)
            await self.save(settings, self.links)
            self.record_fetch(expenses, recent, scheduled, revision)

    async def fetch(self, force=False):
        if not self.settings:
            return "unconfigured"
        try:
            settings, revision = self.resolve_settings(self.settings)
            if (force or self.last_fetch is None or revision != self.source_revision
                    or monotonic() - self.last_fetch >= 300):
                expenses, recent, scheduled = await self.read(settings)
                self.record_fetch(expenses, recent, scheduled, revision)
        except Exception:
            self.expenses = {}
            self.scheduled = {}
            self.last_fetch = None
            return "unavailable"
        return "ready"

    def suggestions(self, dashboard):
        expenses = {tx_id: tx for tx_id, tx in self.expenses.items() if tx_id not in self.unlinked}
        return suggestions(dashboard.records(), self.links, expenses, dt_util.now().date())

    async def link_recurring_payments(self, dashboard):
        expenses = {tx_id: tx for tx_id, tx in self.expenses.items() if tx_id not in self.unlinked}
        tolerance = self.settings.get("tolerance", DEFAULT_TOLERANCE)
        links = dict(self.links)
        for record, tx in suggestions(dashboard.records(), links, expenses, dt_util.now().date()):
            if within_tolerance(tx["cents"], record["amount"], tolerance):
                record_id = record["id"]
                links[record_id] = links.get(record_id, {}) | {tx["id"]: tx}
        if links == self.links:
            return False
        await self.save(self.settings, links)
        return True

    def unknown_recurrences(self, dashboard):
        return unknown_recurrences(
            dashboard.records(), self.links, self.expenses, dt_util.now().date(), self.ignored
        )

    def find_unknown_recurrence(self, dashboard, tx_id):
        return next((tx for tx in self.unknown_recurrences(dashboard) if tx["id"] == tx_id), None)

    def public_payment(self, payment, amount):
        expected = int(Decimal(amount) * 100) if amount is not None else None
        return dict(payment, difference_cents=None if expected is None else payment["cents"] - expected)

    def history(self, record):
        return [
            self.public_payment(payment, record["amount"])
            for payment in sorted(
                self.links.get(record["id"], {}).values(),
                key=lambda payment: (payment["date"], payment["id"]),
                reverse=True,
            )
        ]

    def register(self, dashboard):
        prefix = f"{DOMAIN}/actual_"

        @websocket_api.websocket_command({vol.Required("type"): prefix + "settings"})
        @websocket_api.require_admin
        def settings(hass, connection, msg):
            connection.send_result(msg["id"], {
                "url": self.settings.get("url", ""),
                "budget": self.settings.get("budget", ""),
                "entry_id": self.settings.get("entry_id"),
                "configured": bool(self.settings),
                "tolerance": self.settings.get("tolerance", DEFAULT_TOLERANCE),
                "entries": [
                    {"id": entry.entry_id, "title": entry.title}
                    for entry in self.actual_entries()
                ],
            })

        @websocket_api.websocket_command({vol.Required("type"): prefix + "recent"})
        @websocket_api.require_admin
        @websocket_api.async_response
        async def recent(hass, connection, msg):
            async with self.lock:
                state = await self.fetch()
                connection.send_result(msg["id"], {
                    "state": state,
                    "transactions": self.recent if state == "ready" else [],
                })

        percent = vol.All(vol.Any(int, float), vol.Range(min=0, max=100))

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "set_tolerance",
            vol.Required("tolerance"): percent,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def set_tolerance(hass, connection, msg):
            async with self.lock:
                if not self.settings:
                    connection.send_error(msg["id"], "unconfigured", "No active connection")
                    return
                await self.save(self.settings | {"tolerance": msg["tolerance"]}, self.links)
            connection.send_result(msg["id"])

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "configure",
            vol.Optional("tolerance"): percent,
            vol.Required("url"): server_url,
            vol.Required("budget"): vol.All(str, vol.Strip, vol.Length(min=1)),
            vol.Required("password"): vol.All(str, vol.Length(min=1)),
            vol.Optional("encryption_password"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def configure(hass, connection, msg):
            settings = {key: msg[key] for key in ("url", "budget", "password", "encryption_password") if key in msg}
            await configure_connection(connection, msg, settings)

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "configure_entry",
            vol.Optional("tolerance"): percent,
            vol.Required("entry_id"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def configure_entry(hass, connection, msg):
            await configure_connection(connection, msg, {"entry_id": msg["entry_id"]})

        async def configure_connection(connection, msg, settings):
            message_id = msg["id"]
            settings["tolerance"] = msg.get("tolerance", self.settings.get("tolerance", DEFAULT_TOLERANCE))
            try:
                await self.configure(settings)
            except Exception:
                connection.send_error(message_id, "actual_connection_failed", "Unable to read Actual Budget")
                return
            connection.send_result(message_id)

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "transactions",
            vol.Required("record_id"): str,
            vol.Optional("refresh", default=True): bool,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def transactions(hass, connection, msg):
            record_id = msg["record_id"]
            async with self.lock:
                record = next((record for record in dashboard.records() if record["id"] == record_id), None)
                if record is None:
                    connection.send_error(msg["id"], "not_found", "Subscription no longer exists")
                    return
                state = await self.fetch(force=msg["refresh"])
                linked = {tx_id for payments in self.links.values() for tx_id in payments}
                available = [tx for tx in self.expenses.values() if tx["id"] not in linked]
                connection.send_result(msg["id"], {
                    "state": state, "transactions": available, "history": self.history(record),
                    "historical_matches": [
                        self.public_payment(tx, record["amount"])
                        for tx in historical_matches(record, self.links, available)
                        if tx["id"] not in self.unlinked
                    ],
                    "last_sync": self.last_sync,
                })

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "suggestions",
            vol.Optional("refresh", default=False): bool,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def list_suggestions(hass, connection, msg):
            async with self.lock:
                state = await self.fetch(force=msg["refresh"])
                changed = state == "ready" and await self.link_recurring_payments(dashboard)
                result = [
                    dict(self.public_payment(tx, record["amount"]),
                         record_id=record["id"], name=record["name"], expected=record["amount"])
                    for record, tx in self.suggestions(dashboard)
                ] if state == "ready" else []
                unknown = self.unknown_recurrences(dashboard) if state == "ready" else []
                imported = dashboard.imported_schedule_ids()
                scheduled = sorted(
                    (item for item in self.scheduled.values() if item["id"] not in imported),
                    key=lambda item: (item["date"], item["name"]),
                ) if state == "ready" else []
            if changed:
                await dashboard.refresh()
            connection.send_result(msg["id"], {
                "tolerance": self.settings.get("tolerance", DEFAULT_TOLERANCE),
                "state": state, "suggestions": result, "unknown": unknown, "scheduled": scheduled,
                "records": dashboard.public_records() if changed else None,
                "last_sync": self.last_sync,
            })

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "import_schedule",
            vol.Required("schedule_id"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def import_schedule(hass, connection, msg):
            from .dashboard import entry_options

            schedule_id = msg["schedule_id"]
            async with self.lock:
                state = await self.fetch()
                item = self.scheduled.get(schedule_id)
                if (state != "ready" or item is None or item["billing_period"] is None
                        or schedule_id in dashboard.imported_schedule_ids()):
                    connection.send_error(msg["id"], "not_available", "Scheduled payment is no longer available")
                    return
                record = validate({
                    "name": item["name"],
                    "provider": item["payee"],
                    "amount": Decimal(item["cents"]) / 100,
                    "billing_period": item["billing_period"],
                    "payment_date": item["date"],
                    "auto_renew": item["billing_period"] != "none",
                })
                entry = await dashboard.create_record(entry_options(record) | {"actual_schedule_id": schedule_id})
            await dashboard.refresh()
            connection.send_result(msg["id"], entry.entry_id)

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "ignore_recurrence",
            vol.Required("transaction_id"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def ignore_recurrence(hass, connection, msg):
            async with self.lock:
                transaction = self.find_unknown_recurrence(dashboard, msg["transaction_id"])
                if transaction is None:
                    connection.send_error(msg["id"], "not_available", "Suggestion no longer available")
                    return
                ignored = self.ignored | {recurrence_key(transaction)}
                await self.save(self.settings, self.links, ignored=ignored)
            connection.send_result(msg["id"])

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "add_subscription",
            vol.Required("transaction_id"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def add_subscription(hass, connection, msg):
            from .dashboard import entry_options

            tx_id = msg["transaction_id"]
            async with self.lock:
                transaction = self.find_unknown_recurrence(dashboard, tx_id)
                if transaction is None:
                    connection.send_error(msg["id"], "not_available", "Suggestion no longer available")
                    return
                record = validate({
                    "name": transaction["payee"],
                    "provider": transaction["payee"],
                    "amount": Decimal(transaction["cents"]) / 100,
                    "billing_period": transaction["billing_period"],
                    "payment_date": transaction["date"],
                    "auto_renew": True,
                })
                entry = await dashboard.create_record(entry_options(record))
                payment = self.expenses[tx_id]
                try:
                    await self.save(self.settings, self.links | {entry.entry_id: {tx_id: payment}})
                except Exception:
                    await hass.config_entries.async_remove(entry.entry_id)
                    raise
            await dashboard.refresh()
            connection.send_result(msg["id"], entry.entry_id)

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "link",
            vol.Required("record_id"): str,
            vol.Required("transaction_id"): str,
            vol.Required("linked"): bool,
            vol.Optional("suggested", default=False): bool,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def link(hass, connection, msg):
            record_id = msg["record_id"]
            tx_id = msg["transaction_id"]
            async with self.lock:
                if not any(record["id"] == record_id for record in dashboard.records()):
                    connection.send_error(msg["id"], "not_found", "Subscription no longer exists")
                    return
                payments = dict(self.links.get(record_id, {}))
                if msg["linked"]:
                    if msg.get("suggested") and not any(
                        record["id"] == record_id and tx["id"] == tx_id
                        for record, tx in self.suggestions(dashboard)
                    ):
                        connection.send_error(msg["id"], "not_available", "Suggestion no longer available")
                        return
                    transaction = self.expenses.get(tx_id)
                    if transaction is None or any(
                        tx_id in other for owner, other in self.links.items() if owner != record_id
                    ):
                        connection.send_error(msg["id"], "not_available", "Transaction no longer available")
                        return
                    payments[tx_id] = transaction
                else:
                    payments.pop(tx_id, None)
                links = dict(self.links)
                if payments:
                    links[record_id] = payments
                else:
                    links.pop(record_id, None)
                unlinked = self.unlinked - {tx_id} if msg["linked"] else self.unlinked | {tx_id}
                await self.save(self.settings, links, unlinked=unlinked)
            connection.send_result(msg["id"])

        @websocket_api.websocket_command({
            vol.Required("type"): prefix + "ignore_payment",
            vol.Required("record_id"): str,
            vol.Required("transaction_id"): str,
        })
        @websocket_api.require_admin
        @websocket_api.async_response
        async def ignore_payment(hass, connection, msg):
            tx_id = msg["transaction_id"]
            async with self.lock:
                if (not any(record["id"] == msg["record_id"] for record in dashboard.records())
                        or tx_id not in self.expenses
                        or any(tx_id in payments for payments in self.links.values())):
                    connection.send_error(msg["id"], "not_available", "Transaction no longer available")
                    return
                await self.save(self.settings, self.links, unlinked=self.unlinked | {tx_id})
            connection.send_result(msg["id"])

        for command in (settings, recent, set_tolerance, configure, configure_entry, transactions, list_suggestions,
                        link, add_subscription, ignore_recurrence, import_schedule, ignore_payment):
            websocket_api.async_register_command(self.hass, command)
