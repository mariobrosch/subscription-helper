import {subscriptionLocale, subscriptionTranslations} from "./dashboard-i18n.js?v=2.0.27";

const fields = [
  ["name", "text"], ["provider", "text"], ["status_icon", "icon"], ["amount", "number"],
  ["billing_period", "period"], ["payment_date", "date"], ["end_date", "date"],
  ["cancellation_deadline", "date"], ["cancellation_notice_days", "number"],
  ["category", "text"], ["management_url", "url"], ["payment_method", "text"],
  ["account_number", "text"], ["contract_length", "text"], ["notes", "textarea"],
  ["auto_renew", "checkbox"]
];
const monthlyFactors = {weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, yearly: 1 / 12};
const escape = (value) => String(value ?? "").replace(/[&<>"']/g,
  (character) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[character]);
const columnTypes = {
  name: "name", amount: "amount", next_payment_date: "date",
  effective_cancellation_deadline: "date", status: "status",
  provider: "text", category: "text", billing_period: "period",
  payment_date: "date", end_date: "date", cancellation_notice_days: "number",
  payment_method: "text", contract_length: "text",
};
const columnKeys = Object.keys(columnTypes);
const defaultColumns = columnKeys.slice(0, 5);
const defaultSort = {column: "next_payment_date", descending: false};

function normalizeColumns(saved) {
  const order = Array.isArray(saved?.order) ? saved.order : columnKeys;
  const visible = Array.isArray(saved?.visible) ? saved.visible : defaultColumns;
  const columns = [...new Set([...order, ...columnKeys].filter((key) => columnKeys.includes(key)))];
  const shown = columns.filter((key) => visible.includes(key));
  const selected = shown.length ? shown : defaultColumns;
  const sort = selected.includes(saved?.sort?.column) ? saved.sort
    : selected.includes(defaultSort.column) ? defaultSort : {column: selected[0], descending: false};
  return {order: columns, visible: selected, sort};
}

class MySubscriptionsPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: "open"});
    this.records = [];
    this.showArchived = false;
    this.columns = normalizeColumns();
  }

  set hass(hass) {
    this.client = hass;
    const locale = subscriptionLocale(hass);
    const configuredCurrency = hass.config?.currency;
    const currency = /^[a-z]{3}$/i.test(configuredCurrency) ? configuredCurrency.toUpperCase() : "EUR";
    const key = `subscription-helper:table:${hass.user?.id || "default"}`;
    const firstRender = this.locale === undefined;
    if (key !== this.preferenceKey) {
      this.preferenceKey = key;
      try {
        this.columns = normalizeColumns(JSON.parse(localStorage.getItem(key)));
      } catch {
        this.columns = normalizeColumns();
      }
    } else if (locale === this.locale && currency === this.currency) {
      return;
    }
    this.locale = locale;
    this.currency = currency;
    this.money = new Intl.NumberFormat(locale, {style: "currency", currency});
    this.text = subscriptionTranslations(locale);
    this.render();
    if (firstRender) this.load();
  }

  updateColumns(values, focusSelector) {
    this.columns = normalizeColumns(values);
    try {
      localStorage.setItem(this.preferenceKey, JSON.stringify(this.columns));
    } catch {
      // The current layout still works if browser storage is unavailable.
    }
    this.render();
    if (focusSelector) this.shadowRoot.querySelector(focusSelector)?.focus();
  }

  columnLabel(key) {
    const t = this.text;
    return {
      name: t.subscription, amount: t.amountHeading, next_payment_date: t.nextPayment,
      effective_cancellation_deadline: t.deadline, status: t.statusHeading,
    }[key] || t.fields[key];
  }

  columnValue(record, key) {
    const value = record[key];
    switch (columnTypes[key]) {
      case "amount":
      case "number": return value == null || value === "" ? null : Number(value);
      case "period": return this.text.periods[value];
      case "status": return this.text.statuses[value];
      default: return value;
    }
  }

  renderCell(record, key, money, showDate) {
    const value = this.columnValue(record, key);
    switch (columnTypes[key]) {
      case "name":
        return `<div class="subscription-name">${record.status_icon ? `<ha-icon icon="${escape(record.status_icon)}" aria-hidden="true"></ha-icon>` : ""}<strong>${escape(value)}</strong></div><small>${escape(record.provider || record.category)}</small>`;
      case "amount":
        return `${value == null ? "—" : money.format(value)}<small>${escape(this.text.periods[record.billing_period])}</small>`;
      case "date": return showDate(value);
      default: return escape(value == null || value === "" ? "—" : value);
    }
  }

  async load({keepDialogOpen = false} = {}) {
    try {
      this.records = await this.client.callWS({type: "subscription_helper/dashboard_list"});
      this.loadFailed = false;
    } catch {
      this.loadFailed = true;
    }
    const dialog = this.shadowRoot.querySelector("dialog");
    if (keepDialogOpen && dialog?.open) {
      dialog.addEventListener("close", () => this.render(), {once: true});
    } else {
      this.render();
    }
    await this.loadSuggestions();
  }

  render() {
    const t = this.text;
    const money = this.money;
    const date = new Intl.DateTimeFormat(this.locale, {
      day: "numeric", month: "short", year: "numeric", timeZone: "UTC"
    });
    const showDate = (value) => value ? date.format(new Date(value)) : "—";
    const active = this.records.filter((record) => !record.archived && record.status !== "expired");
    const monthly = active.reduce((sum, record) => {
      const factor = monthlyFactors[record.billing_period];
      return factor && record.amount !== null ? sum + Number(record.amount) * factor : sum;
    }, 0);
    const payments = active.filter((record) => record.next_payment_date)
      .sort((left, right) => left.next_payment_date.localeCompare(right.next_payment_date));
    const settingsOpen = this.shadowRoot.querySelector("details[data-columns]")?.open;
    const {order, visible: columns, sort} = this.columns;
    const collator = new Intl.Collator(this.locale, {numeric: true});
    const visible = this.records.filter((record) => this.showArchived || !record.archived)
      .sort((left, right) => {
        const a = this.columnValue(left, sort.column);
        const b = this.columnValue(right, sort.column);
        const emptyA = a == null || a === "";
        const emptyB = b == null || b === "";
        if (emptyA !== emptyB) return emptyA ? 1 : -1;
        const result = emptyA ? 0 : typeof a === "number" ? a - b : collator.compare(a, b);
        return (sort.descending ? -result : result) || collator.compare(left.name, right.name);
      });
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; min-height:100%; color:var(--primary-text-color); background:var(--primary-background-color);
          font-family:var(--paper-font-body1_-_font-family, system-ui, sans-serif); }
        main { box-sizing:border-box; max-width:1100px; margin:auto; padding:24px clamp(16px,5vw,56px) 48px; }
        header, .actions, .list-title { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; }
        h1 { font-size:clamp(23px,4vw,36px); letter-spacing:-.03em; margin:0; }
        h2 { font-size:18px; margin:0; } p { margin:0; }
        button { font:inherit; font-weight:600; color:inherit; background:var(--card-background-color);
          border:1px solid var(--divider-color); border-radius:10px; padding:10px 14px; cursor:pointer; }
        .primary { background:var(--primary-color); border-color:var(--primary-color); color:var(--text-primary-color,#fff); }
        button:disabled { opacity:.55; cursor:wait; }
        .stats { display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:12px; margin:24px 0; }
        .stats article, .list, dialog { background:var(--card-background-color); border:1px solid var(--divider-color); border-radius:16px; }
        .stats article { padding:16px; display:grid; gap:6px; }
        .stats strong { font-size:21px; overflow-wrap:anywhere; }
        small, .secondary { color:var(--secondary-text-color); }
        .list-title { padding:16px; }
        .suggestions { margin-bottom:16px; container-type:inline-size; }
        .suggestions .list-title { padding:8px 16px; gap:8px 12px; }
        .review-count, .review-warning { background:#ffedd5; color:#903800; font-weight:600;
          display:inline-block; padding:3px 9px; border-radius:12px; font-size:13px; }
        .review-warning { margin-bottom:5px; border-radius:5px; }
        button.review-warning { margin:5px 0 0; border:1px solid #fb923c; }
        button.review-warning[hidden] { display:none; }
        .review-detail { display:block; margin-top:4px; font-weight:600; }
        .suggestion-heading { display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 12px; }
        [data-refresh-suggestions] { padding:6px 12px; }
        .suggestion-content { display:grid; gap:12px; padding:0 16px 16px; }
        .suggestion-content h3, .suggestion-content ul { margin:0; }
        .suggestion-content .error { padding:0; }
        .suggestion-content ul { display:grid; gap:8px; padding:0; list-style:none; }
        .suggestion-content li { display:grid; grid-template-columns:minmax(0, 1fr) auto; align-items:center; gap:8px 16px; }
        .suggestion-content li > span { min-width:0; overflow-wrap:anywhere; }
        .suggestion-content li > button, .suggestion-actions { justify-self:end; }
        .suggestion-actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; }
        @container (max-width:480px) {
          .suggestion-content li { grid-template-columns:minmax(0, 1fr); }
        }
        [data-actual-settings] time:not([hidden]) { display:block; margin-top:2px; font-size:11px; font-weight:400;
          color:var(--secondary-text-color); }
        .table-tools { display:flex; flex-wrap:wrap; align-items:center; gap:16px; }
        details[data-columns] { padding:8px 12px; border:1px solid var(--divider-color); border-radius:10px; }
        details summary { cursor:pointer; font-weight:600; }
        .column-settings { display:grid; gap:6px; margin-top:10px; }
        .column-setting { display:flex; align-items:center; justify-content:space-between; gap:12px; }
        .column-setting button { padding:4px 8px; }
        th button { background:none; border:0; border-radius:4px; padding:2px; text-align:left; }
        th button:hover { color:var(--primary-color); }
        .scroll { overflow:auto; }
        table { border-collapse:collapse; width:100%; text-align:left; }
        th, td { padding:12px 16px; border-top:1px solid var(--divider-color); }
        th { font-size:12px; color:var(--secondary-text-color); white-space:nowrap; }
        td:first-child { min-width:125px; overflow-wrap:anywhere; }
        .subscription-name { display:flex; align-items:center; gap:8px; }
        .subscription-name ha-icon { flex:none; --mdc-icon-size:20px; }
        td small, [data-recent] small { display:block; margin-top:4px; }
        .empty, .error { padding:16px; }
        .error { color:var(--error-color,#b00020); }
        dialog { box-sizing:border-box; padding:20px; color:inherit; width:min(660px,calc(100% - 24px)); max-height:90dvh; }
        dialog::backdrop { background:#0008; }
        [data-payment-summary] { margin-top:16px; }
        [data-payment-summary] .stats { margin:12px 0 16px; }
        [data-payment-history] { margin:12px 0; }
        .payment-list { list-style:none; padding:0; }
        .payment-list li { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center;
          gap:12px; margin-block:8px; }
        .payment-list li > span { overflow-wrap:anywhere; }
        .payment-list .suggestion-actions { max-width:100%; }
        @media (max-width:480px) {
          .payment-list li { grid-template-columns:minmax(0,1fr); gap:4px; }
        }
        form { margin-top:16px; }
        fieldset { border:0; margin:12px 0 0; padding:0; min-width:0; }
        .fields { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
        label { display:grid; gap:5px; font-size:13px; }
        label.check { display:flex; align-items:center; }
        input:not([type=checkbox]), select, textarea { box-sizing:border-box; width:100%; padding:10px; border-radius:8px;
          border:1px solid var(--divider-color); color:inherit; background:var(--primary-background-color); font:inherit; }
        .actions { margin-top:16px; justify-content:flex-end; }
        @media(max-width:500px) { .fields { grid-template-columns:1fr; } }
      </style>
      <main>
        <header><h1>${escape(t.title)}</h1><div class="table-tools"><button data-actual-settings>Actual Budget<time data-actual-sync hidden></time></button><button class="primary" data-add>${escape(t.add)}</button></div></header>
        <div class="stats">
          <article><small>${escape(t.activeSubscriptions)}</small><strong>${active.length}</strong></article>
          <article><small>${escape(t.monthlyTotal)}</small><strong>${money.format(monthly)}</strong></article>
          <article><small>${escape(t.nextPayment)}</small><strong>${showDate(payments[0]?.next_payment_date)}</strong>
            <small>${escape(payments[0]?.name)}</small></article>
        </div>
        <section class="list suggestions" data-suggestions hidden></section>
        <section class="list">
          <div class="list-title"><h2>${escape(t.subscriptions)}</h2><div class="table-tools"><label class="check">
            <input data-archived type="checkbox" ${this.showArchived ? "checked" : ""}> ${escape(t.showArchive)}</label>
            <details data-columns ${settingsOpen ? "open" : ""}>
              <summary>${escape(t.columns)}</summary>
              <div class="column-settings">
                ${order.map((key, index) => {
                  const checked = columns.includes(key);
                  const label = escape(this.columnLabel(key));
                  return `<div class="column-setting"><label class="check"><input type="checkbox" data-column="${key}"
                    ${checked ? "checked" : ""} ${checked && columns.length === 1 ? "disabled" : ""}> ${label}</label>
                    <div><button data-move="up" data-key="${key}" aria-label="${escape(t.moveUp)}: ${label}" ${index === 0 ? "disabled" : ""}>↑</button>
                    <button data-move="down" data-key="${key}" aria-label="${escape(t.moveDown)}: ${label}" ${index === order.length - 1 ? "disabled" : ""}>↓</button></div></div>`;
                }).join("")}
                <button data-reset-columns>${escape(t.resetColumns)}</button>
              </div>
            </details></div></div>
          ${this.loadFailed ? `<p class="error" role="alert">${escape(t.loadError)}</p>` : ""}
          ${visible.length ? `<div class="scroll"><table><thead><tr>
            ${columns.map((key) => {
              const sorted = sort.column === key;
              const direction = sort.descending ? "descending" : "ascending";
              return `<th scope="col" ${sorted ? `aria-sort="${direction}"` : ""}><button data-sort="${key}">
                ${escape(this.columnLabel(key))}${sorted ? ` <span aria-hidden="true">${sort.descending ? "↓" : "↑"}</span>` : ""}</button></th>`;
            }).join("")}<th></th></tr></thead>
            <tbody>${visible.map((record) => `<tr>
              ${columns.map((key, index) => `<td>${this.renderCell(record, key, money, showDate)}
                ${index === 0 ? `<button hidden class="review-warning" data-review="${escape(record.id)}">${escape(t.actual.review)}</button>` : ""}</td>`).join("")}
              <td><button data-edit="${escape(record.id)}">${escape(t.edit)}</button>
                <button data-payments="${escape(record.id)}">${escape(t.actual.payments)}</button>
                ${record.last_payment ? `<small>${escape(t.actual.lastPayment)} · ${escape(this.paymentLabel(record.last_payment))}</small>` : ""}</td>
            </tr>`).join("")}</tbody></table></div>` : `<p class="empty secondary">${escape(t.empty)}</p>`}
        </section>
        <dialog aria-labelledby="editor-title"></dialog>
      </main>`;
    this.renderSuggestions();
    this.renderActualSync();
    this.shadowRoot.querySelector("[data-actual-settings]").onclick = () => this.configureActual();
    for (const button of this.shadowRoot.querySelectorAll("[data-payments]")) {
      button.onclick = () => this.showPayments(button.dataset.payments);
    }
    this.shadowRoot.querySelector("[data-add]").onclick = () => this.edit();
    this.shadowRoot.querySelector("[data-archived]").onchange = (event) => {
      this.showArchived = event.target.checked;
      this.render();
    };
    for (const button of this.shadowRoot.querySelectorAll("[data-sort]")) {
      const column = button.dataset.sort;
      button.onclick = () => this.updateColumns({...this.columns,
        sort: {column, descending: sort.column === column && !sort.descending}}, `[data-sort="${column}"]`);
    }
    for (const checkbox of this.shadowRoot.querySelectorAll("[data-column]")) {
      const key = checkbox.dataset.column;
      checkbox.onchange = () => this.updateColumns({...this.columns, visible: checkbox.checked
        ? [...columns, key] : columns.filter((column) => column !== key)}, `[data-column="${key}"]`);
    }
    for (const button of this.shadowRoot.querySelectorAll("[data-move]")) {
      const {key, move} = button.dataset;
      button.onclick = () => {
        const reordered = [...order];
        const from = reordered.indexOf(key);
        const to = from + (move === "up" ? -1 : 1);
        [reordered[from], reordered[to]] = [reordered[to], reordered[from]];
        const focusMove = to === 0 ? "down" : to === order.length - 1 ? "up" : move;
        this.updateColumns({...this.columns, order: reordered}, `[data-key="${key}"][data-move="${focusMove}"]`);
      };
    }
    this.shadowRoot.querySelector("[data-reset-columns]").onclick = () => this.updateColumns(undefined, "[data-reset-columns]");
    for (const button of this.shadowRoot.querySelectorAll("[data-edit]")) {
      button.onclick = () => this.edit(this.records.find((record) => record.id === button.dataset.edit));
    }
  }

  async loadSuggestions(refresh = false) {
    const request = Symbol();
    this.suggestionRequest = request;
    this.suggestionsLoading = true;
    this.renderSuggestions();
    let result;
    try {
      result = await this.actualCommand("suggestions", {refresh});
    } catch {
      result = {state: "unavailable", suggestions: []};
    }
    if (this.suggestionRequest !== request) return;
    this.suggestionsLoading = false;
    this.suggestionResult = result;
    this.updateActualSync(result);
    if (result.records) {
      this.records = result.records;
      this.render();
    }
    this.renderSuggestions();
  }

  updateActualSync(result) {
    if (result.state === "unconfigured") this.actualLastSync = null;
    else if (result.last_sync) this.actualLastSync = result.last_sync;
    this.renderActualSync();
  }

  renderActualSync() {
    const time = this.shadowRoot.querySelector("[data-actual-sync]");
    if (!time) return;
    time.hidden = !this.actualLastSync;
    if (time.hidden) return;
    const formatted = new Intl.DateTimeFormat(this.locale, {
      dateStyle: "short", timeStyle: "short",
    }).format(new Date(this.actualLastSync));
    time.dateTime = this.actualLastSync;
    time.textContent = `${this.text.actual.lastSync} · ${formatted}`;
  }

  renderSuggestions() {
    const section = this.shadowRoot.querySelector("[data-suggestions]");
    if (!section) return;
    const {actual: t} = this.text;
    const result = this.suggestionResult;
    section.hidden = !this.suggestionsLoading && (!result || result.state === "unconfigured");
    const matches = new Map((result?.state === "ready" && !this.suggestionsLoading
      ? result.suggestions : []).map((payment, index) => [payment.record_id, index]));
    for (const button of this.shadowRoot.querySelectorAll("[data-review]")) {
      const index = matches.get(button.dataset.review);
      button.hidden = index === undefined;
      button.onclick = () => {
        const target = section.querySelector(`[data-confirm="${index}"]`);
        target?.closest("li").scrollIntoView({block: "center"});
        target?.focus({preventScroll: true});
      };
    }
    if (section.hidden) return;
    const money = this.money;
    const ready = !this.suggestionsLoading && result?.state === "ready";
    const pending = ready ? result.suggestions.length : 0;
    const hasSuggestions = ready && (result.suggestions.length || result.unknown.length || result.scheduled.length);
    const status = this.suggestionsLoading ? t.loading
      : !ready ? t.connectionError : hasSuggestions ? "" : t.emptySuggestions;
    section.innerHTML = `
      <div class="list-title">
        <div class="suggestion-heading"><h2>${escape(t.suggestions)}</h2>
          ${pending ? `<span class="review-count" role="status">${escape(t.pendingCount.replace("{count}", pending))}</span>` : ""}
          ${status ? `<p class="secondary" role="status">${escape(status)}</p>` : ""}</div>
        <button data-refresh-suggestions ${this.suggestionsLoading ? "disabled" : ""}>${escape(t.refresh)}</button>
      </div>
      ${hasSuggestions || this.suggestionError ? `<div class="suggestion-content">
        ${this.suggestionError ? `<p class="error" role="alert">${escape(t.suggestionError)}</p>` : ""}
        ${ready ? `
          ${result.suggestions.length ? `<ul>${result.suggestions.map((payment, index) =>
            `<li><span><span class="review-warning">${escape(t.manualReview)}</span><br>
              <strong>${escape(payment.name)}</strong> · ${escape(this.paymentLabel(payment))}
              ${payment.expected == null ? "" : ` · ${escape(t.expected)} ${escape(money.format(payment.expected))}`}
              ${this.reviewDetail(payment, result.tolerance)}</span>
              <button type="button" class="primary" data-confirm="${index}">${escape(t.confirm)}</button></li>`
          ).join("")}</ul>` : ""}
          ${result.unknown.length ? `<h3>${escape(t.unknown)}</h3><ul>${result.unknown.map((payment, index) =>
            `<li><span>${escape(this.paymentLabel(payment))} · ${escape(this.text.periods[payment.billing_period])}</span>
              <div class="suggestion-actions">
                <button type="button" data-ignore="${index}">${escape(t.ignore)}</button>
                <button type="button" class="primary" data-create="${index}">${escape(this.text.add)}</button>
              </div></li>`
          ).join("")}</ul>` : ""}
          ${result.scheduled.length ? `<h3>${escape(t.scheduled)}</h3><ul>${result.scheduled.map((payment, index) =>
            `<li><span><strong>${escape(payment.name)}</strong> · ${escape(this.paymentLabel({...payment, payee: ""}))}
              · ${escape(payment.billing_period === null ? t.unsupportedSchedule
                : payment.billing_period === "none" ? t.oneOff : this.text.periods[payment.billing_period])}</span>
              ${payment.billing_period === null ? "" : `<button type="button" class="primary" data-import-schedule="${index}">
                ${escape(this.text.add)}</button>`}</li>`
          ).join("")}</ul>` : ""}` : ""}
      </div>` : ""}`;
    section.querySelector("[data-refresh-suggestions]").onclick = () => {
      this.suggestionError = false;
      this.loadSuggestions(true);
    };
    for (const button of section.querySelectorAll("[data-confirm], [data-create], [data-ignore], [data-import-schedule]")) {
      button.disabled = !!this.confirmingSuggestion;
      button.onclick = async () => {
        if (this.confirmingSuggestion) return;
        this.confirmingSuggestion = true;
        this.suggestionError = false;
        this.renderSuggestions();
        try {
          if (button.hasAttribute("data-ignore")) {
            const payment = result.unknown[Number(button.dataset.ignore)];
            await this.actualCommand("ignore_recurrence", {transaction_id: payment.id});
            await this.loadSuggestions();
            return;
          }
          if (button.hasAttribute("data-import-schedule")) {
            const payment = result.scheduled[Number(button.dataset.importSchedule)];
            await this.actualCommand("import_schedule", {schedule_id: payment.id});
          } else if (button.hasAttribute("data-create")) {
            const payment = result.unknown[Number(button.dataset.create)];
            await this.actualCommand("add_subscription", {transaction_id: payment.id});
          } else {
            const payment = result.suggestions[Number(button.dataset.confirm)];
            await this.actualCommand("link", {
              record_id: payment.record_id, transaction_id: payment.id, linked: true, suggested: true,
            });
          }
          await this.load();
        } catch {
          this.suggestionError = true;
        } finally {
          this.confirmingSuggestion = false;
          this.renderSuggestions();
          this.shadowRoot.querySelector("[data-refresh-suggestions]")?.focus();
        }
      };
    }
  }

  actualCommand(action, fields = {}) {
    return this.client.callWS({type: `subscription_helper/actual_${action}`, ...fields});
  }

  reviewDetail(payment, tolerance) {
    const expected = Math.round(Number(payment.expected) * 100);
    if (!(expected > 0) || payment.difference_cents == null || tolerance == null) return "";
    const format = (ratio, signDisplay) => ratio.toLocaleString(this.locale, {
      style: "percent", maximumFractionDigits: 2, signDisplay,
    });
    const detail = this.text.actual.deviation
      .replace("{change}", format(payment.difference_cents / expected, "exceptZero"))
      .replace("{limit}", format(tolerance / 100, "auto"));
    return `<span class="review-detail">${escape(detail)}</span>`;
  }

  paymentLabel(payment) {
    const money = this.money;
    const date = new Intl.DateTimeFormat(this.locale, {dateStyle: "medium", timeZone: "UTC"});
    const difference = payment.difference_cents;
    const label = difference == null ? "" : ` · ${this.text.actual.difference} ${difference > 0 ? "+" : ""}${money.format(difference / 100)}`;
    return [date.format(new Date(payment.date)), payment.payee, payment.account,
      money.format(payment.cents / 100)].filter(Boolean).join(" · ") + label;
  }

  async configureActual() {
    const {actual: t, cancel, save} = this.text;
    const dialog = this.shadowRoot.querySelector("dialog");
    dialog.innerHTML = `<h2 id="editor-title">Actual Budget</h2>
      <p>${escape(t.budgetCurrency.replace("{currency}", this.currency))}</p>
      <form>
      <label>${escape(t.connectionMethod)}
        <select name="method" disabled>
          <option value="integration">${escape(t.useIntegration)}</option>
          <option value="manual">${escape(t.manualConnection)}</option>
        </select>
      </label>
      <fieldset data-integration hidden disabled>
        <label>${escape(t.integration)}<select name="entry_id" required></select></label>
      </fieldset>
      <fieldset data-manual hidden disabled><div class="fields">
        <label>${escape(t.url)}<input name="url" type="url" required placeholder="https://actual.example.com"></label>
        <label>${escape(t.budget)}<input name="budget" required></label>
        <label>${escape(t.password)}<input name="password" type="password" autocomplete="off" required></label>
        <label>${escape(t.encryption)}<input name="encryption_password" type="password" autocomplete="off"></label>
      </div></fieldset>
      <label>${escape(t.tolerance)}
        <input name="tolerance" type="number" min="0" max="100" step="0.01" required>
      </label>
      <section data-recent hidden>
        <h3>${escape(t.recent)}</h3>
        <div aria-live="polite">${escape(t.loading)}</div>
      </section>
      <p class="error" role="alert" hidden></p>
      <div class="actions"><button type="button" data-close>${escape(cancel)}</button>
      <button type="submit" class="primary" disabled>${escape(save)}</button></div></form>`;
    const form = dialog.querySelector("form");
    const error = form.querySelector(".error");
    const submit = form.querySelector("[type=submit]");
    const method = form.elements.namedItem("method");
    const entry = form.elements.namedItem("entry_id");
    const integrationFields = form.querySelector("[data-integration]");
    const manualFields = form.querySelector("[data-manual]");
    const recent = form.querySelector("[data-recent]");
    let active;
    let sameConnection = false;
    const syncMethod = () => {
      const manual = method.value === "manual";
      integrationFields.hidden = integrationFields.disabled = manual;
      manualFields.hidden = manualFields.disabled = !manual;
      sameConnection = !!active?.configured && (manual
        ? !active.entry_id && ["url", "budget"].every((key) => form.elements.namedItem(key).value === active[key])
        : entry.value === active.entry_id);
      recent.hidden = !sameConnection;
      form.elements.namedItem("password").required = !sameConnection
        || !!form.elements.namedItem("encryption_password").value;
      submit.disabled = !manual && !entry.value;
    };
    method.onchange = entry.onchange = manualFields.oninput = syncMethod;
    form.querySelector("[data-close]").onclick = () => dialog.close();
    form.onsubmit = async (event) => {
      event.preventDefault();
      error.hidden = true;
      submit.disabled = true;
      try {
        const {method, ...settings} = Object.fromEntries(new FormData(form));
        settings.tolerance = Number(settings.tolerance);
        if (sameConnection && !settings.password && !settings.encryption_password) {
          await this.actualCommand("set_tolerance", {tolerance: settings.tolerance});
        } else {
          await this.actualCommand(method === "manual" ? "configure" : "configure_entry", settings);
        }
        if (form.isConnected) dialog.close();
        await this.loadSuggestions();
      } catch {
        error.textContent = t.connectionError;
        error.hidden = false;
      } finally {
        syncMethod();
      }
    };
    dialog.showModal();
    try {
      const settings = await this.actualCommand("settings");
      form.elements.namedItem("url").value = settings.url;
      form.elements.namedItem("budget").value = settings.budget;
      entry.replaceChildren(new Option(t.selectIntegration, ""));
      for (const candidate of settings.entries) entry.add(new Option(candidate.title, candidate.id));
      if (settings.entry_id && settings.entries.some(({id}) => id === settings.entry_id)) {
        entry.value = settings.entry_id;
      } else if (!settings.configured && settings.entries.length === 1) {
        entry.value = settings.entries[0].id;
      }
      method.options[0].disabled = !settings.entries.length && !settings.entry_id;
      method.value = settings.entry_id || (!settings.configured && settings.entries.length)
        ? "integration" : "manual";
      form.elements.namedItem("tolerance").value = settings.tolerance;
      active = settings;
      method.disabled = false;
      syncMethod();
      if (!settings.configured || !form.isConnected) return;
      const content = recent.querySelector("div");
      try {
        const {state, transactions} = await this.actualCommand("recent");
        if (!form.isConnected) return;
        if (state !== "ready" || !transactions.length) {
          content.textContent = state === "ready" ? t.noRecent : t.connectionError;
          return;
        }
        const date = new Intl.DateTimeFormat(this.locale, {dateStyle: "medium", timeZone: "UTC"});
        content.innerHTML = `<ul class="payment-list">${transactions.map((tx) => {
          const details = [date.format(new Date(tx.date)), tx.account].filter(Boolean).join(" · ");
          return `<li><span>${escape(tx.payee)}<small>${escape(details)}</small></span>
            <strong>${escape(this.money.format(tx.cents / 100))}</strong></li>`;
        }).join("")}</ul>`;
      } catch {
        content.textContent = t.connectionError;
      }
    } catch {
      error.textContent = t.connectionError;
      error.hidden = false;
    }
  }

  showDismissibleDialog(dialog) {
    const isOutsideDialog = (event) => {
      if (event.target !== dialog) return false;
      const {left, top, right, bottom} = dialog.getBoundingClientRect();
      return event.clientX < left || event.clientX > right
        || event.clientY < top || event.clientY > bottom;
    };
    let pointerStartedOutside = false;
    const trackPointer = (event) => { pointerStartedOutside = isOutsideDialog(event); };
    const closeFromBackdrop = (event) => {
      if (pointerStartedOutside && isOutsideDialog(event)) dialog.close();
      pointerStartedOutside = false;
    };
    dialog.addEventListener("pointerdown", trackPointer);
    dialog.addEventListener("click", closeFromBackdrop);
    dialog.addEventListener("close", () => {
      dialog.removeEventListener("pointerdown", trackPointer);
      dialog.removeEventListener("click", closeFromBackdrop);
    }, {once: true});
    dialog.showModal();
  }

  async showPayments(recordId) {
    const {actual: t, cancel} = this.text;
    const record = this.records.find((item) => item.id === recordId);
    const dialog = this.shadowRoot.querySelector("dialog");
    dialog.innerHTML = `<h2 id="editor-title">${escape(t.payments)} · ${escape(record.name)}</h2>
      <div data-payment-summary hidden>
        <label>${escape(t.statsPeriod)}
          <select data-payment-period>
            <option value="year">${escape(t.statsPastYear)}</option>
            <option value="all">${escape(t.statsAllTime)}</option>
          </select>
        </label>
        <div class="stats" role="status">
          <article><small>${escape(t.statsCount)}</small><strong data-payment-count></strong></article>
          <article><small>${escape(t.statsTotal)}</small><strong data-payment-total></strong></article>
        </div>
      </div>
      <p class="error" role="alert" hidden></p><div data-content role="status">${escape(t.loading)}</div>
      <div class="actions"><button type="button" data-close>${escape(cancel)}</button></div>`;
    const content = dialog.querySelector("[data-content]");
    const error = dialog.querySelector(".error");
    const close = dialog.querySelector("[data-close]");
    const summary = dialog.querySelector("[data-payment-summary]");
    const period = summary.querySelector("[data-payment-period]");
    const count = summary.querySelector("[data-payment-count]");
    const total = summary.querySelector("[data-payment-total]");
    const number = new Intl.NumberFormat(this.locale);
    let busy = false;
    let changed = false;
    const refreshDashboard = () => {
      if (!changed) return;
      changed = false;
      this.load({keepDialogOpen: true});
    };
    close.onclick = () => dialog.close();
    dialog.addEventListener("close", () => {
      if (!busy) refreshDashboard();
    }, {once: true});
    this.showDismissibleDialog(dialog);

    const updatePayments = async (refresh, focusIndex) => {
      const result = await this.actualCommand("transactions", {record_id: recordId, refresh});
      this.updateActualSync(result);
      if (!content.isConnected || !dialog.open) return;
      const searchTerm = content.querySelector("[data-search]")?.value ?? "";
      const historyOpen = content.querySelector("[data-payment-history]")?.open;
      const visiblePaymentButtons = "button:not(details:not([open]) button)";
      const scrollTop = dialog.scrollTop;
      const matches = result.historical_matches ?? [];
      const updateSummary = () => {
        const now = new Date();
        const year = now.getFullYear();
        const month = now.getMonth();
        const day = now.getDate();
        const lastDayOfStartMonth = new Date(Date.UTC(year - 1, month + 1, 0)).getUTCDate();
        const from = new Date(Date.UTC(year - 1, month, Math.min(day, lastDayOfStartMonth)))
          .toISOString().slice(0, 10);
        const through = new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
        const payments = period.value === "all" ? result.history
          : result.history.filter(({date}) => date >= from && date <= through);
        count.textContent = number.format(payments.length);
        total.textContent = this.money.format(payments.reduce((sum, payment) => sum + payment.cents, 0) / 100);
      };
      period.onchange = updateSummary;
      updateSummary();
      summary.hidden = false;
      content.innerHTML = `
        ${result.state === "ready" ? `
        <h3>${escape(t.historicalMatches)}</h3>
        ${matches.length ? `<ul class="payment-list">${matches.map((payment) =>
          `<li><span>${escape(this.paymentLabel(payment))}</span>
            <div class="suggestion-actions">
              <button type="button" data-ignore-history="${escape(payment.id)}">${escape(t.ignore)}</button>
              <button type="button" data-link-history="${escape(payment.id)}">${escape(t.link)}</button>
            </div></li>`
        ).join("")}</ul>` : `<p>${escape(t.noHistoricalMatches)}</p>`}
        ` : ""}
        <details data-payment-history ${historyOpen ? "open" : ""}>
          <summary>${escape(t.history)}</summary>
        ${result.history.length ? `<ul class="payment-list">${result.history.map((payment) =>
          `<li><span>${escape(this.paymentLabel(payment))}</span>
            <div class="suggestion-actions"><button type="button" data-unlink="${escape(payment.id)}">${escape(t.unlink)}</button></div></li>`
        ).join("")}</ul>` : `<p>${escape(t.noPayments)}</p>`}
        </details>
        ${result.state === "ready" ? `
        <form>
          <label>${escape(t.search)}<input type="search" data-search></label>
          <label>${escape(t.transaction)}<select name="transaction_id" required></select></label>
          <div class="actions"><button class="primary" type="submit">${escape(t.link)}</button></div>
        </form>` : `<p>${escape(result.state === "unconfigured" ? t.configureFirst : t.connectionError)}</p>`}`;
      const changePayment = async (action, transactionId, fields = {}) => {
        if (busy) return;
        busy = true;
        const buttons = Array.from(content.querySelectorAll(visiblePaymentButtons));
        const focusIndex = buttons.indexOf(this.shadowRoot.activeElement);
        const enabled = buttons.filter((button) => !button.disabled);
        enabled.forEach((button) => { button.disabled = true; });
        error.hidden = true;
        try {
          await this.actualCommand(action, {record_id: recordId, transaction_id: transactionId, ...fields});
          changed = true;
          await updatePayments(false, focusIndex);
        } catch {
          error.textContent = t.linkError;
          error.hidden = false;
          enabled.forEach((button) => { button.disabled = false; });
          buttons[focusIndex]?.focus({preventScroll: true});
        } finally {
          busy = false;
          if (!dialog.open || !content.isConnected) refreshDashboard();
        }
      };
      for (const button of content.querySelectorAll("[data-unlink]")) {
        button.onclick = () => changePayment("link", button.dataset.unlink, {linked: false});
      }
      for (const button of content.querySelectorAll("[data-link-history]")) {
        button.onclick = () => changePayment("link", button.dataset.linkHistory, {linked: true});
      }
      for (const button of content.querySelectorAll("[data-ignore-history]")) {
        button.onclick = () => changePayment("ignore_payment", button.dataset.ignoreHistory);
      }
      const form = content.querySelector("form");
      if (form) {
        const search = form.querySelector("[data-search]");
        const select = form.elements.namedItem("transaction_id");
        const submit = form.querySelector("[type=submit]");
        const items = result.transactions.map((transaction) => ({
          id: transaction.id, label: this.paymentLabel(transaction),
        }));
        const filter = () => {
          const term = search.value.trim().toLocaleLowerCase(this.locale);
          const matches = items.filter(({label}) => label.toLocaleLowerCase(this.locale).includes(term));
          select.replaceChildren(new Option(matches.length ? t.select : t.noResults, ""));
          for (const {id, label} of matches.slice(0, 100)) select.add(new Option(label, id));
          submit.disabled = true;
        };
        search.oninput = filter;
        select.onchange = () => { submit.disabled = !select.value; };
        form.onsubmit = (event) => {
          event.preventDefault();
          if (!submit.disabled) changePayment("link", select.value, {linked: true});
        };
        search.value = searchTerm;
        filter();
      }
      if (focusIndex >= 0) {
        const buttons = content.querySelectorAll(`${visiblePaymentButtons}:not(:disabled)`);
        (buttons[focusIndex] ?? buttons[buttons.length - 1]
          ?? content.querySelector("[data-search]"))?.focus({preventScroll: true});
      }
      dialog.scrollTop = scrollTop;
    };

    try {
      await updatePayments(true);
    } catch {
      content.textContent = t.connectionError;
    }
  }

  edit(record) {
    const t = this.text;
    const dialog = this.shadowRoot.querySelector("dialog");
    dialog.innerHTML = `<h2 id="editor-title">${escape(record ? t.editTitle : t.add)}</h2>
      <form><div class="fields">${fields.map(([name, type]) => {
        const label = escape(t.fields[name].replace("{currency}", this.currency));
        if (type === "period") return `<label>${label}<select name="${name}">${Object.entries(t.periods).map(
          ([key, text]) => `<option value="${key}">${escape(text)}</option>`).join("")}</select></label>`;
        if (type === "icon") return `<label data-icon-field>${label}<input name="${name}" type="text"
          placeholder="mdi:music" pattern="mdi:[a-z0-9]+(?:-[a-z0-9]+)*" title="${escape(t.iconHint)}"></label>`;
        if (type === "textarea") return `<label>${label}<textarea name="${name}" rows="2"></textarea></label>`;
        if (type === "checkbox") return `<label class="check"><input name="${name}" type="checkbox">${label}</label>`;
        return `<label>${label}<input name="${name}" type="${type}" ${name === "name" ? "required autofocus" : ""}
          ${type === "number" ? `min="0" step="${name === "amount" ? "0.01" : "1"}"` : ""}></label>`;
      }).join("")}</div><p class="error" role="alert" hidden></p>
      <div class="actions">${record ? `<button type="button" data-delete>${escape(t.delete)}</button>
        <button type="button" data-archive>${escape(record.archived ? t.restore : t.archive)}</button>` : ""}
        <button type="button" data-close>${escape(t.cancel)}</button><button type="submit" class="primary">${escape(t.save)}</button></div></form>`;
    const form = dialog.querySelector("form");
    const error = form.querySelector(".error");
    for (const [name, type] of fields) {
      const input = form.elements.namedItem(name);
      if (type === "checkbox") input.checked = !!record?.[name];
      else if (record?.[name] != null) input.value = record[name];
    }
    const icon = form.elements.namedItem("status_icon");
    const mountIconSelector = () => {
      if (!icon.isConnected || !customElements.get("ha-form")) return;
      const picker = document.createElement("ha-form");
      picker.hass = this.client;
      picker.schema = [{name: "status_icon", selector: {icon: {}}}];
      picker.computeLabel = () => t.fields.status_icon;
      picker.data = {status_icon: icon.value};
      picker.addEventListener("value-changed", (event) => {
        picker.data = event.detail.value;
        icon.value = picker.data.status_icon ?? "";
      });
      icon.type = "hidden";
      icon.closest("[data-icon-field]").replaceWith(picker, icon);
    };
    // Load the form on fresh panel visits, keeping the text field if unavailable.
    if (customElements.get("ha-form")) {
      mountIconSelector();
    } else {
      window.loadCardHelpers?.().then(async (helpers) => {
        const card = helpers.createCardElement({type: "button", entity: "sun.sun"});
        await card.constructor.getConfigElement?.();
        mountIconSelector();
      }).catch(() => {});
    }
    const save = async (archive = !!record?.archived) => {
      if (!form.reportValidity()) return;
      const values = Object.fromEntries(new FormData(form));
      values.auto_renew = form.elements.namedItem("auto_renew").checked;
      values.archived = archive;
      await run({type: "subscription_helper/dashboard_save", record: values, ...(record && {record_id: record.id})});
    };
    const run = async (command) => {
      const buttons = Array.from(form.querySelectorAll("button"));
      buttons.forEach((button) => { button.disabled = true; });
      error.hidden = true;
      try {
        await this.client.callWS(command);
        if (form.isConnected && dialog.open) dialog.close();
        await this.load({keepDialogOpen: true});
      } catch {
        error.textContent = t.saveError;
        error.hidden = false;
        buttons.forEach((button) => { button.disabled = false; });
      }
    };
    form.onsubmit = (event) => { event.preventDefault(); save(); };
    form.querySelector("[data-close]").onclick = () => dialog.close();
    if (record) {
      form.querySelector("[data-archive]").onclick = () => save(!record.archived);
      form.querySelector("[data-delete]").onclick = () => {
        if (window.confirm(t.deleteConfirm.replace("{name}", () => record.name))) {
          run({type: "subscription_helper/dashboard_delete", record_id: record.id});
        }
      };
    }
    this.showDismissibleDialog(dialog);
  }
}

if (!customElements.get("my-subscriptions-panel")) {
  customElements.define("my-subscriptions-panel", MySubscriptionsPanel);
}
