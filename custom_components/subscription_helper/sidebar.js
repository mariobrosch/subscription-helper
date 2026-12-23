import {subscriptionLocale, subscriptionTranslations} from "./dashboard-i18n.js";

const panelPath = "my-subscriptions";

function localizeSidebar(app) {
  if (typeof app.provideHass !== "function" || typeof app._updateHass !== "function") return;

  // Home Assistant passes the current browser session's language and panels to
  // provideHass consumers, including after a profile change or panels refresh.
  app.provideHass({
    set hass(hass) {
      const panel = hass?.panels?.[panelPath];
      if (!panel || panel.title === subscriptionTranslations(subscriptionLocale(hass)).title) return;
      queueMicrotask(() => {
        const current = app.hass;
        const panels = current?.panels;
        const currentPanel = panels?.[panelPath];
        if (!currentPanel) return;
        const title = subscriptionTranslations(subscriptionLocale(current)).title;
        if (currentPanel.title !== title) {
          app._updateHass({panels: {...panels, [panelPath]: {...currentPanel, title}}});
        }
      });
    }
  });
}

customElements.whenDefined("home-assistant").then(() => {
  const app = document.querySelector("home-assistant");
  if (app) {
    localizeSidebar(app);
    return;
  }
  const observer = new MutationObserver(() => {
    const mounted = document.querySelector("home-assistant");
    if (mounted) {
      observer.disconnect();
      localizeSidebar(mounted);
    }
  });
  observer.observe(document.documentElement, {childList: true, subtree: true});
});
