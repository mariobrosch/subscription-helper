const fields = [
  ["name", "Naam", "text"], ["provider", "Aanbieder", "text"],
  ["status_icon", "Icoon", "icon"],
  ["amount", "Bedrag (€)", "number"], ["billing_period", "Betaalfrequentie", "period"],
  ["payment_date", "Betaaldatum", "date"], ["end_date", "Einddatum contract", "date"],
  ["cancellation_deadline", "Uiterste opzegdatum", "date"],
  ["cancellation_notice_days", "Opzegtermijn (dagen)", "number"],
  ["category", "Categorie", "text"], ["management_url", "Beheerlink", "url"],
  ["payment_method", "Betaalmethode", "text"], ["account_number", "Account- of contractnummer", "text"],
  ["contract_length", "Contractduur", "text"], ["notes", "Notitie", "textarea"],
  ["auto_renew", "Automatisch verlengen", "checkbox"]
];
const iconSuggestions = {
  "mdi:play-circle-outline": "Video", "mdi:music": "Muziek", "mdi:cloud-outline": "Cloud",
  "mdi:shield-check-outline": "Verzekering", "mdi:cellphone": "Telefonie",
  "mdi:lightning-bolt-outline": "Energie", "mdi:dumbbell": "Sport",
  "mdi:gamepad-variant-outline": "Gaming", "mdi:newspaper-variant-outline": "Nieuws"
};
const periods = {none: "Geen", weekly: "Wekelijks", monthly: "Maandelijks", quarterly: "Per kwartaal",
  semiannual: "Halfjaarlijks", yearly: "Jaarlijks"};
const monthlyFactors = {weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, semiannual: 1 / 6, yearly: 1 / 12};
const statuses = {active: "Actief", cancellation_due: "Opzegdeadline nabij",
  expired: "Verlopen", archived: "Gearchiveerd"};
const escape = (value) => String(value ?? "").replace(/[&<>"']/g,
  (character) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[character]);
const money = new Intl.NumberFormat("nl-NL", {style: "currency", currency: "EUR"});
const date = new Intl.DateTimeFormat("nl-NL", {day: "numeric", month: "short", year: "numeric", timeZone: "UTC"});
const showDate = (value) => value ? date.format(new Date(value)) : "—";

class MySubscriptionsPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: "open"});
    this.records = [];
    this.showArchived = false;
  }

  set hass(hass) {
    this.client = hass;
    if (this.started) return;
    this.started = true;
    this.render();
    this.load();
  }

  async load() {
    try {
      this.records = await this.client.callWS({type: "subscription_helper/dashboard_list"});
      this.error = "";
    } catch {
      this.error = "Kan de abonnementen niet laden.";
    }
    this.render();
  }

  render() {
    const active = this.records.filter((record) => !record.archived && record.status !== "expired");
    const monthly = active.reduce((sum, record) => {
      const factor = monthlyFactors[record.billing_period];
      return factor && record.amount !== null ? sum + Number(record.amount) * factor : sum;
    }, 0);
    const payments = active.filter((record) => record.next_payment_date)
      .sort((left, right) => left.next_payment_date.localeCompare(right.next_payment_date));
    const visible = this.records.filter((record) => this.showArchived || !record.archived)
      .sort((left, right) => (left.next_payment_date || "9999").localeCompare(right.next_payment_date || "9999")
        || left.name.localeCompare(right.name, "nl"));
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
        .scroll { overflow:auto; }
        table { border-collapse:collapse; width:100%; text-align:left; }
        th, td { padding:12px 16px; border-top:1px solid var(--divider-color); }
        th { font-size:12px; color:var(--secondary-text-color); white-space:nowrap; }
        td:first-child { min-width:125px; overflow-wrap:anywhere; }
        .subscription-name { display:flex; align-items:center; gap:8px; }
        .subscription-name ha-icon { flex:none; --mdc-icon-size:20px; }
        td small { display:block; margin-top:4px; }
        .empty, .error { padding:16px; }
        .error { color:var(--error-color,#b00020); }
        dialog { box-sizing:border-box; padding:20px; color:inherit; width:min(660px,calc(100% - 24px)); max-height:90dvh; }
        dialog::backdrop { background:#0008; }
        form { margin-top:16px; }
        .fields { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
        label { display:grid; gap:5px; font-size:13px; }
        label.check { display:flex; align-items:center; }
        input:not([type=checkbox]), select, textarea { box-sizing:border-box; width:100%; padding:10px; border-radius:8px;
          border:1px solid var(--divider-color); color:inherit; background:var(--primary-background-color); font:inherit; }
        .actions { margin-top:16px; justify-content:flex-end; }
        @media(max-width:500px) { .fields { grid-template-columns:1fr; } }
      </style>
      <main>
        <header><h1>Mijn abonnementen</h1><button class="primary" data-add>Abonnement toevoegen</button></header>
        <div class="stats">
          <article><small>Actieve abonnementen</small><strong>${active.length}</strong></article>
          <article><small>Omgerekend per maand</small><strong>${money.format(monthly)}</strong></article>
          <article><small>Volgende betaling</small><strong>${showDate(payments[0]?.next_payment_date)}</strong>
            <small>${escape(payments[0]?.name)}</small></article>
        </div>
        <section class="list">
          <div class="list-title"><h2>Abonnementen</h2><label class="check">
            <input data-archived type="checkbox" ${this.showArchived ? "checked" : ""}> Toon archief</label></div>
          ${this.error ? `<p class="error" role="alert">${escape(this.error)}</p>` : ""}
          ${visible.length ? `<div class="scroll"><table><thead><tr><th>Abonnement</th><th>Bedrag</th>
            <th>Volgende betaling</th><th>Opzegdeadline</th><th>Status</th><th></th></tr></thead>
            <tbody>${visible.map((record) => `<tr>
              <td><div class="subscription-name">${record.status_icon ? `<ha-icon icon="${escape(record.status_icon)}" aria-hidden="true"></ha-icon>` : ""}<strong>${escape(record.name)}</strong></div><small>${escape(record.provider || record.category)}</small></td>
              <td>${record.amount === null ? "—" : money.format(Number(record.amount))}
                <small>${periods[record.billing_period]}</small></td>
              <td>${showDate(record.next_payment_date)}</td>
              <td>${showDate(record.effective_cancellation_deadline)}</td>
              <td>${statuses[record.status]}</td><td><button data-edit="${escape(record.id)}">Bewerken</button></td>
            </tr>`).join("")}</tbody></table></div>` : '<p class="empty secondary">Er staan nog geen abonnementen in dit overzicht.</p>'}
        </section>
        <dialog aria-labelledby="editor-title"></dialog>
      </main>`;
    this.shadowRoot.querySelector("[data-add]").onclick = () => this.edit();
    this.shadowRoot.querySelector("[data-archived]").onchange = (event) => {
      this.showArchived = event.target.checked;
      this.render();
    };
    for (const button of this.shadowRoot.querySelectorAll("[data-edit]")) {
      button.onclick = () => this.edit(this.records.find((record) => record.id === button.dataset.edit));
    }
  }

  edit(record) {
    const dialog = this.shadowRoot.querySelector("dialog");
    dialog.innerHTML = `<h2 id="editor-title">${record ? "Abonnement bewerken" : "Abonnement toevoegen"}</h2>
      <form><div class="fields">${fields.map(([name, label, type]) => {
        if (type === "period") return `<label>${label}<select name="${name}">${Object.entries(periods).map(
          ([key, text]) => `<option value="${key}">${text}</option>`).join("")}</select></label>`;
        if (type === "icon") return `<label>${label}<input name="${name}" type="text"
          list="subscription-icons" placeholder="mdi:music" pattern="mdi:[a-z0-9]+(?:-[a-z0-9]+)*"
          title="Kies een icoon of vul een mdi-naam in, bijvoorbeeld mdi:music">
          <datalist id="subscription-icons">${Object.entries(iconSuggestions).map(
            ([icon, description]) => `<option value="${icon}" label="${description}"></option>`).join("")}</datalist></label>`;
        if (type === "textarea") return `<label>${label}<textarea name="${name}" rows="2"></textarea></label>`;
        if (type === "checkbox") return `<label class="check"><input name="${name}" type="checkbox">${label}</label>`;
        return `<label>${label}<input name="${name}" type="${type}" ${name === "name" ? "required autofocus" : ""}
          ${type === "number" ? `min="0" step="${name === "amount" ? "0.01" : "1"}"` : ""}></label>`;
      }).join("")}</div><p class="error" role="alert" hidden></p>
      <div class="actions">${record ? `<button type="button" data-delete>Verwijderen</button>
        <button type="button" data-archive>${record.archived ? "Herstellen" : "Archiveren"}</button>` : ""}
        <button type="button" data-close>Annuleren</button><button type="submit" class="primary">Opslaan</button></div></form>`;
    const form = dialog.querySelector("form");
    const error = form.querySelector(".error");
    for (const [name, , type] of fields) {
      const input = form.elements.namedItem(name);
      if (type === "checkbox") input.checked = !!record?.[name];
      else if (record?.[name] != null) input.value = record[name];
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
        dialog.close();
        await this.load();
      } catch {
        error.textContent = "De wijziging kon niet worden opgeslagen. Controleer de invoer en probeer opnieuw.";
        error.hidden = false;
        buttons.forEach((button) => { button.disabled = false; });
      }
    };
    form.onsubmit = (event) => { event.preventDefault(); save(); };
    form.querySelector("[data-close]").onclick = () => dialog.close();
    if (record) {
      form.querySelector("[data-archive]").onclick = () => save(!record.archived);
      form.querySelector("[data-delete]").onclick = () => {
        if (window.confirm(`Abonnement ‘${record.name}’ verwijderen?`)) {
          run({type: "subscription_helper/dashboard_delete", record_id: record.id});
        }
      };
    }
    dialog.showModal();
  }
}

if (!customElements.get("my-subscriptions-panel")) {
  customElements.define("my-subscriptions-panel", MySubscriptionsPanel);
}
