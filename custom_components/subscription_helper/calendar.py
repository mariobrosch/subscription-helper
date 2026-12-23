from datetime import timedelta

from homeassistant.components.calendar import CalendarEntity, CalendarEvent
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from .dashboard import CHANGE_SIGNAL
from .schedule import cancellation_deadline, next_payment_date, payments


class SubscriptionCalendar(CalendarEntity):
    _attr_name = "Subscriptions"
    _attr_unique_id = "subscription_helper_calendar"
    _attr_should_poll = False

    def __init__(self, manager):
        self.manager = manager

    async def async_added_to_hass(self):
        self.async_on_remove(async_dispatcher_connect(
            self.hass, CHANGE_SIGNAL, self.async_write_ha_state
        ))

    def events(self, first, last):
        events = []
        for record in self.manager.records():
            if record["archived"]:
                continue
            deadline = cancellation_deadline(record)
            if deadline and first <= deadline <= last:
                events.append(self.make_event(record, deadline, "Opzegdeadline", "cancellation"))
            events.extend(self.make_event(record, day, "Betaling", "payment")
                          for day in payments(record, first, last))
        return sorted(events, key=lambda event: (event.start, event.summary))

    @staticmethod
    def make_event(record, day, label, kind):
        return CalendarEvent(
            start=day, end=day + timedelta(days=1), summary=f"{label} · {record['name']}",
            description=kind, uid=f"{record['id']}-{kind}-{day}",
        )

    @property
    def event(self):
        today = dt_util.now().date()
        upcoming = []
        for record in self.manager.records():
            if record["archived"]:
                continue
            deadline = cancellation_deadline(record)
            if deadline and deadline >= today:
                upcoming.append(self.make_event(record, deadline, "Opzegdeadline", "cancellation"))
            if payment := next_payment_date(record, today):
                upcoming.append(self.make_event(record, payment, "Betaling", "payment"))
        return min(upcoming, key=lambda event: (event.start, event.summary), default=None)

    async def async_get_events(self, hass, start_date, end_date):
        if end_date <= start_date:
            return []
        first = dt_util.as_local(start_date).date()
        last = dt_util.as_local(end_date - timedelta(microseconds=1)).date()
        return self.events(first, last)
