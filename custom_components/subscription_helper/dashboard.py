"""Dashboard and cancellation reminders for the existing subscription entries."""

from asyncio import Lock
from datetime import timedelta
import logging
from pathlib import Path

import voluptuous as vol

from homeassistant.components import calendar, frontend, panel_custom, persistent_notification, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.const import EVENT_HOMEASSISTANT_STARTED
from homeassistant.core import callback
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_time_change, async_track_time_interval
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .actual_budget import ActualPayments
from .const import DOMAIN
from .schedule import FIELDS, cancellation_deadline, next_payment_date, status, validate

_LOGGER = logging.getLogger(__name__)
ACTUAL_SYNC_INTERVAL = timedelta(minutes=5)

DASHBOARD = f"{DOMAIN}_dashboard"
CHANGE_SIGNAL = f"{DOMAIN}_changed"
FIELD_ALIASES = {
    "name": "subscription_name",
    "amount": "cost",
    "billing_period": "renewal_period",
    "cancellation_notice_days": "cancellation_period",
}


def entry_record(entry):
    options = dict(entry.data) | dict(entry.options)
    values = {field: options.get(FIELD_ALIASES.get(field, field)) for field in FIELDS}
    values["name"] = values["name"] or entry.title
    values["billing_period"] = values["billing_period"] or "none"
    if values["auto_renew"] is None:
        values["auto_renew"] = values["billing_period"] != "none"
    return dict(validate(values), id=entry.entry_id)


def entry_options(record):
    options = {FIELD_ALIASES.get(field, field): value for field, value in record.items()}
    if options["cost"] is not None:
        options["cost"] = float(options["cost"])
    return options


class Dashboard:
    def __init__(self, hass):
        self.hass = hass
        self.store = Store(hass, 1, f"{DOMAIN}.notifications")
        self.sent = {}
        self.actual = ActualPayments(hass)
        self.lock = Lock()

    def records(self):
        for entry in self.hass.config_entries.async_entries(DOMAIN):
            if entry.disabled_by is None:
                yield entry_record(entry)

    def public_records(self):
        today = dt_util.now().date()
        result = []
        for record in self.records():
            deadline = cancellation_deadline(record)
            payment = next_payment_date(record, today)
            history = self.actual.history(record)
            result.append(dict(
                record, last_payment=history[0] if history else None, status=status(record, today),
                next_payment_date=payment.isoformat() if payment else None,
                effective_cancellation_deadline=deadline.isoformat() if deadline else None,
            ))
        return result

    def imported_schedule_ids(self):
        return {
            entry.options.get("actual_schedule_id", entry.data.get("actual_schedule_id"))
            for entry in self.hass.config_entries.async_entries(DOMAIN)
        }

    async def create_record(self, options):
        result = await self.hass.config_entries.flow.async_init(
            DOMAIN, context={"source": "dashboard"}, data=options
        )
        return result["result"]

    async def sync_actual_payments(self, now=None):
        """Fetch and link recurring Actual payments without a dashboard request."""
        async with self.actual.lock:
            state = await self.actual.fetch(force=True)
            changed = state == "ready" and await self.actual.link_recurring_payments(self)
        if changed:
            async_dispatcher_send(self.hass, CHANGE_SIGNAL)
        if state == "ready":
            _LOGGER.info("Actual Budget background sync completed; new links: %s", changed)
        elif state == "unavailable":
            _LOGGER.warning("Actual Budget background sync could not fetch transactions")

    @callback
    def start_actual_sync(self, event=None):
        async_track_time_interval(self.hass, self.sync_actual_payments, ACTUAL_SYNC_INTERVAL)
        self.hass.async_create_background_task(
            self.sync_actual_payments(), f"{DOMAIN} Actual Budget startup sync"
        )

    async def refresh(self, now=None):
        async_dispatcher_send(self.hass, CHANGE_SIGNAL)
        today = dt_util.now().date()
        async with self.lock:
            sent = {}
            for record in self.records():
                if record["archived"]:
                    continue
                deadline = cancellation_deadline(record)
                if deadline is None or not 0 <= (deadline - today).days <= 7:
                    continue
                identifier = f"{DOMAIN}_{record['id']}_{deadline}"
                sent[identifier] = deadline.isoformat()
                if identifier in self.sent:
                    continue
                message = f"{record['name']} · uiterste opzegdatum {deadline:%d-%m-%Y}."
                if record["management_url"]:
                    message += f"\n\nBeheerlink: {record['management_url']}"
                persistent_notification.async_create(
                    self.hass, message, title="Abonnement opzeggen", notification_id=identifier
                )
            if sent != self.sent:
                await self.store.async_save(sent)
                self.sent = sent


async def async_setup_dashboard(hass):
    from .calendar import SubscriptionCalendar

    dashboard = hass.data[DASHBOARD] = Dashboard(hass)
    await dashboard.actual.load()
    dashboard.actual.register(dashboard)
    dashboard.sent = await dashboard.store.async_load() or {}
    await hass.http.async_register_static_paths([
        StaticPathConfig(f"/{DOMAIN}/{name}", str(Path(__file__).with_name(name)), False)
        for name in ("dashboard.js", "dashboard-i18n.js", "sidebar.js")
    ])
    frontend.add_extra_js_url(hass, f"/{DOMAIN}/sidebar.js")
    await panel_custom.async_register_panel(
        hass, frontend_url_path="my-subscriptions", webcomponent_name="my-subscriptions-panel",
        sidebar_title="My Subscriptions", sidebar_icon="mdi:calendar-check-outline",
        module_url=f"/{DOMAIN}/dashboard.js?v=2.0.17-1", require_admin=True,
    )
    await hass.data[calendar.DATA_COMPONENT].async_add_entities([SubscriptionCalendar(dashboard)])
    for command in (ws_list, ws_save, ws_delete):
        websocket_api.async_register_command(hass, command)
    async_track_time_change(hass, dashboard.refresh, hour=0, minute=0, second=0)
    if hass.is_running:
        await dashboard.refresh()
        dashboard.start_actual_sync()
    else:
        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, dashboard.refresh)
        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, dashboard.start_actual_sync)


async def async_refresh_dashboard(hass):
    await hass.data[DASHBOARD].refresh()


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/dashboard_list"})
@websocket_api.require_admin
def ws_list(hass, connection, msg):
    connection.send_result(msg["id"], hass.data[DASHBOARD].public_records())


def get_entry(hass, connection, msg):
    entry = hass.config_entries.async_get_entry(msg["record_id"])
    if entry is not None and entry.domain == DOMAIN and entry.disabled_by is None:
        return entry
    connection.send_error(msg["id"], "not_found", "Subscription no longer exists")
    return None


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/dashboard_save",
    vol.Optional("record_id"): str,
    vol.Required("record"): dict,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save(hass, connection, msg):
    try:
        if set(msg["record"]) - FIELDS:
            raise ValueError("unknown_field")
        record = validate(msg["record"])
    except (ValueError, TypeError, OverflowError):
        connection.send_error(msg["id"], "invalid_record", "Check the subscription fields")
        return
    options = entry_options(record)
    if "record_id" in msg:
        if (entry := get_entry(hass, connection, msg)) is None:
            return
        hass.config_entries.async_update_entry(
            entry, title=record["name"], options=dict(entry.options) | options
        )
    else:
        entry = await hass.data[DASHBOARD].create_record(options)
    await async_refresh_dashboard(hass)
    connection.send_result(msg["id"], entry.entry_id)


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/dashboard_delete", vol.Required("record_id"): str,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete(hass, connection, msg):
    if (entry := get_entry(hass, connection, msg)) is None:
        return
    dashboard = hass.data[DASHBOARD]
    async with dashboard.actual.lock:
        result = await hass.config_entries.async_remove(entry.entry_id)
        if entry.entry_id in dashboard.actual.links:
            links = dict(dashboard.actual.links)
            del links[entry.entry_id]
            await dashboard.actual.save(dashboard.actual.settings, links)
    if not result["require_restart"]:
        await async_refresh_dashboard(hass)
    connection.send_result(msg["id"])
