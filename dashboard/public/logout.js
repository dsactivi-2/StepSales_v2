// Knopf „Abmelden“ der eigenen Anmeldung (#830). Der Server sagt über /api/me, ob es ihn gibt; mit Cloudflare Access
// allein bleibt er verborgen. Beendet wird die Sitzung bei WorkOS über die Adresse, die der Server nennt.
(async () => {
  const button = document.getElementById('logout');
  try {
    const me = await fetch('/api/me', { redirect: 'manual', cache: 'no-store' });
    if (!me.ok || !(await me.json()).logout) return;
  } catch { return; }
  button.hidden = false;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const response = await fetch('/auth/logout', {
        method: 'POST', redirect: 'manual', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      if (!response.ok) throw new Error(String(response.status));
      location.assign((await response.json()).url);
    } catch {
      button.disabled = false;
      button.dataset.i18n = 'app.logoutFailed';
      button.textContent = t('app.logoutFailed');
    }
  });
})();
