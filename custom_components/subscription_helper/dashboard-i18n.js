const english = {
  "title": "My Subscriptions",
  "add": "Add subscription",
  "editTitle": "Edit subscription",
  "activeSubscriptions": "Active subscriptions",
  "monthlyTotal": "Estimated per month",
  "nextPayment": "Next payment",
  "subscriptions": "Subscriptions",
  "showArchive": "Show archived",
  "columns": "Columns",
  "moveUp": "Move up",
  "moveDown": "Move down",
  "resetColumns": "Reset columns",
  "subscription": "Subscription",
  "amountHeading": "Amount",
  "deadline": "Cancellation deadline",
  "statusHeading": "Status",
  "edit": "Edit",
  "empty": "There are no subscriptions to show.",
  "loadError": "Could not load subscriptions.",
  "saveError": "Could not save the change. Check the fields and try again.",
  "delete": "Delete",
  "restore": "Restore",
  "archive": "Archive",
  "cancel": "Cancel",
  "save": "Save",
  "deleteConfirm": "Delete subscription “{name}”?",
  "iconHint": "Choose an icon or enter an MDI name, such as mdi:music",
  "fields": {
    "name": "Name",
    "provider": "Provider",
    "status_icon": "Icon",
    "amount": "Amount (€)",
    "billing_period": "Billing period",
    "payment_date": "Payment date",
    "end_date": "Contract end date",
    "cancellation_deadline": "Cancellation deadline",
    "cancellation_notice_days": "Notice period (days)",
    "category": "Category",
    "management_url": "Management link",
    "payment_method": "Payment method",
    "account_number": "Account or contract number",
    "contract_length": "Contract length",
    "notes": "Notes",
    "auto_renew": "Automatically renew"
  },
  "periods": {
    "none": "None",
    "weekly": "Weekly",
    "monthly": "Monthly",
    "quarterly": "Quarterly",
    "semiannual": "Every six months",
    "yearly": "Yearly"
  },
  "statuses": {
    "active": "Active",
    "cancellation_due": "Cancellation deadline approaching",
    "expired": "Expired",
    "archived": "Archived"
  },
  "icons": {
    "video": "Video",
    "music": "Music",
    "cloud": "Cloud",
    "insurance": "Insurance",
    "phone": "Phone",
    "energy": "Energy",
    "sport": "Sports",
    "gaming": "Gaming",
    "news": "News"
  }
};

const dutch = {
  "title": "Mijn abonnementen",
  "add": "Abonnement toevoegen",
  "editTitle": "Abonnement bewerken",
  "activeSubscriptions": "Actieve abonnementen",
  "monthlyTotal": "Omgerekend per maand",
  "nextPayment": "Volgende betaling",
  "subscriptions": "Abonnementen",
  "showArchive": "Toon archief",
  "columns": "Kolommen",
  "moveUp": "Omhoog",
  "moveDown": "Omlaag",
  "resetColumns": "Standaardkolommen herstellen",
  "subscription": "Abonnement",
  "amountHeading": "Bedrag",
  "deadline": "Opzegdeadline",
  "statusHeading": "Status",
  "edit": "Bewerken",
  "empty": "Er staan nog geen abonnementen in dit overzicht.",
  "loadError": "Kan de abonnementen niet laden.",
  "saveError": "De wijziging kon niet worden opgeslagen. Controleer de invoer en probeer opnieuw.",
  "delete": "Verwijderen",
  "restore": "Herstellen",
  "archive": "Archiveren",
  "cancel": "Annuleren",
  "save": "Opslaan",
  "deleteConfirm": "Abonnement ‘{name}’ verwijderen?",
  "iconHint": "Kies een icoon of vul een mdi-naam in, bijvoorbeeld mdi:music",
  "fields": {
    "name": "Naam",
    "provider": "Aanbieder",
    "status_icon": "Icoon",
    "amount": "Bedrag (€)",
    "billing_period": "Betaalfrequentie",
    "payment_date": "Betaaldatum",
    "end_date": "Einddatum contract",
    "cancellation_deadline": "Uiterste opzegdatum",
    "cancellation_notice_days": "Opzegtermijn (dagen)",
    "category": "Categorie",
    "management_url": "Beheerlink",
    "payment_method": "Betaalmethode",
    "account_number": "Account- of contractnummer",
    "contract_length": "Contractduur",
    "notes": "Notitie",
    "auto_renew": "Automatisch verlengen"
  },
  "periods": {
    "none": "Geen",
    "weekly": "Wekelijks",
    "monthly": "Maandelijks",
    "quarterly": "Per kwartaal",
    "semiannual": "Halfjaarlijks",
    "yearly": "Jaarlijks"
  },
  "statuses": {
    "active": "Actief",
    "cancellation_due": "Opzegdeadline nabij",
    "expired": "Verlopen",
    "archived": "Gearchiveerd"
  },
  "icons": {
    "video": "Video",
    "music": "Muziek",
    "cloud": "Cloud",
    "insurance": "Verzekering",
    "phone": "Telefonie",
    "energy": "Energie",
    "sport": "Sport",
    "gaming": "Gaming",
    "news": "Nieuws"
  }
};

const translations = new Map([["en", english], ["nl", dutch]]);

export function subscriptionLocale(hass) {
  const language = hass?.language || hass?.locale?.language;
  try {
    return Intl.getCanonicalLocales(language)[0] || "en";
  } catch {
    return "en";
  }
}

export function subscriptionTranslations(locale) {
  return translations.get(locale.split("-")[0]) || english;
}
