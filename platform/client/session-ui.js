/* Shared session lifecycle. The cookie is HttpOnly; only display metadata is read here. */
(function installSessionUI() {
  if (typeof window === 'undefined') return;
  if (window.CDISession) return;
  const storageKey = 'cet_auth_session';
  const reconnectIcon = '<svg class="cdi-session-action-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 10a6 6 0 1 1 4 4l-3 3H8v3l-1 1H3v-4z"/><circle cx="17" cy="7" r="1.25" fill="currentColor" stroke="none"/></svg>';
  const reconnectLabel = '<span class="cdi-session-action-label">Se reconnecter</span>';
  let active = null, locked = false, configured = false, timer = 0, revision = 0, attempt = 0;
  let callbacks = {}, dialog = null, previousFocus = null;
  function metadata(value) {
    if (!value || typeof value.email !== 'string' || !value.email || typeof value.sessionId !== 'string' || !value.sessionId || !Number.isFinite(value.expiresAt)) return null;
    return {email: value.email.trim().toLowerCase(), expiresAt: value.expiresAt, sessionId: value.sessionId};
  }
  function stored() {
    try { const value = JSON.parse(localStorage.getItem(storageKey) || 'null'); return metadata(value?.budgets); } catch { return null; }
  }
  // The last account stores only display metadata and a small local raster portrait.
  function recentAccount() {
    try {
      const value = JSON.parse(localStorage.getItem('cdi-last-account-v1') || 'null');
      if (!value || typeof value.email !== 'string' || value.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) return null;
      const photo = typeof value.photo === 'string' && value.photo.length <= 32768 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value.photo) ? value.photo : '';
      return {email: value.email.toLowerCase(), name: typeof value.name === 'string' ? value.name.trim().slice(0, 180) : '', photo};
    } catch { return null; }
  }
  function fillAvatar(avatar, session) {
    const recent = recentAccount();
    const account = recent?.email === session.email ? recent : null;
    const parts = (account?.name || session.email.split('@')[0]).split(/[\s._-]+/).filter(Boolean);
    avatar.textContent = parts.slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase('fr-FR') || '?';
    if (account?.photo) {
      const photo = document.createElement('img');
      photo.alt = ''; photo.width = 34; photo.height = 34;
      photo.hidden = true;
      photo.addEventListener('load', () => { photo.hidden = false; }, {once: true});
      photo.addEventListener('error', () => photo.remove(), {once: true});
      photo.src = account.photo;
      avatar.append(photo);
    }
  }
  function persist(session) {
    try { localStorage.setItem(storageKey, JSON.stringify({email: session.email, t: Math.min(Date.now(), session.expiresAt - 8 * 3600000), budgets: session})); sessionStorage.removeItem('cdi-budgets-session'); } catch {}
  }
  function event(name, detail = {}) { window.dispatchEvent(new CustomEvent(name, {detail: {...detail, source: 'cdi-session-ui'}})); }
  function forgetPrivateNavigation() {
    try { for (const key of ['cdinnov-recents','cdinnov-quick-links']) localStorage.removeItem(key); } catch {}
  }
  function check() { if (active && !locked && active.expiresAt <= Date.now()) expire({sessionId: active.sessionId, reason: 'timeout'}); }
  function schedule() { clearTimeout(timer); if (active && !locked) timer = setTimeout(check, Math.min(2147483647, Math.max(0, active.expiresAt - Date.now()))); }
  function close() {
    if (dialog) { dialog.close(); dialog.remove(); dialog = null; }
    document.body.classList.remove('cdi-session-locked');
    if (previousFocus?.isConnected) previousFocus.focus();
    previousFocus = null;
  }
  function accept(value, options = {}) {
    const session = metadata(value);
    if (!session || session.expiresAt <= Date.now()) throw new Error('Connexion invalide. Réessayez.');
    const previous = active, wasLocked = locked;
    if (previous && previous.email !== session.email) {forgetPrivateNavigation();callbacks.onAccountChange?.(session, previous);}
    active = session; locked = false; revision++; attempt++;
    if (options.persist !== false) persist(session);
    close(); schedule();
    callbacks.onRestored?.(session, previous);
    event('cdinnov-session-restored', {...session, resumed: wasLocked});
    return session;
  }
  function show() {
    if (dialog || !document.body) return;
    previousFocus = document.activeElement;
    dialog = document.createElement('dialog'); dialog.id = 'cdi-session-dialog'; dialog.className = 'cdi-session-dialog';
    dialog.setAttribute('aria-labelledby', 'cdi-session-title'); dialog.setAttribute('aria-describedby', 'cdi-session-description');
    dialog.innerHTML = `
      <div class="cdi-session-icon" aria-hidden="true">
        <svg width="30" height="30" viewBox="0 0 32 32" fill="none">
          <path fill="currentColor" d="M13.04 5.2a3.42 3.42 0 0 1 5.92 0l11 18.8a3.43 3.43 0 0 1-2.96 5.16H5A3.43 3.43 0 0 1 2.04 24Z"/>
          <path d="M16 11.8v6.8m0 4.5v.1" stroke="var(--session-mark)" stroke-width="2.7" stroke-linecap="round"/>
        </svg>
      </div>
      <h2 id="cdi-session-title">Session expirée</h2>
      <p id="cdi-session-description">Reconnectez-vous pour reprendre votre travail.</p>
      <button class="cdi-session-primary" type="button" data-reconnect>
        <span class="cdi-session-avatar" aria-hidden="true"></span>
        <span class="cdi-session-action">${reconnectIcon}${reconnectLabel}</span>
      </button>
      <form hidden>
        <label for="cdi-session-email">Adresse e-mail</label>
        <div class="cdi-session-field">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 6.8 5a2 2 0 0 0 2.4 0L20 7"/></svg>
          <input id="cdi-session-email" name="username" type="email" autocomplete="username" required>
        </div>
        <label for="cdi-session-password">Mot de passe</label>
        <div class="cdi-session-field">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v1.5"/></svg>
          <input id="cdi-session-password" name="password" type="password" autocomplete="current-password" required>
        </div>
        <p class="cdi-session-error" role="alert" hidden></p>
        <button class="cdi-session-primary" type="submit"><span class="cdi-session-action">${reconnectIcon}${reconnectLabel}</span></button>
      </form>`;
    fillAvatar(dialog.querySelector('.cdi-session-avatar'), active);
    const form = dialog.querySelector('form'), email = dialog.querySelector('#cdi-session-email'), password = dialog.querySelector('#cdi-session-password');
    email.value = active?.email || '';
    const reconnect = dialog.querySelector('[data-reconnect]');
    reconnect.addEventListener('click', () => { reconnect.hidden = true; form.hidden = false; password.focus(); });
    dialog.addEventListener('cancel', e => e.preventDefault());
    form.addEventListener('submit', async e => {
      e.preventDefault(); const currentDialog = dialog, requestAttempt = ++attempt;
      const error = form.querySelector('[role=alert]'), button = form.querySelector('button'), label = button.querySelector('.cdi-session-action-label');
      error.hidden = true; button.disabled = true; label.textContent = 'Connexion…'; email.readOnly = true; password.readOnly = true;
      try {
        if (!callbacks.reconnect) throw new Error('Rechargez la page pour vous reconnecter.');
        const session = await callbacks.reconnect(email.value.trim().toLowerCase(), password.value);
        if (requestAttempt !== attempt || dialog !== currentDialog) return;
        password.value = ''; accept(session);
      } catch (failure) {
        if (requestAttempt !== attempt || dialog !== currentDialog) return;
        error.textContent = failure?.message || 'Connexion impossible. Réessayez.'; error.hidden = false; password.value = ''; password.focus();
      } finally {
        if (dialog === currentDialog) { button.disabled = false; label.textContent = 'Se reconnecter'; email.readOnly = false; password.readOnly = false; }
      }
    });
    document.body.append(dialog); document.body.classList.add('cdi-session-locked'); dialog.showModal(); reconnect.focus();
  }
  function expire(options = {}) {
    if (!active || locked || options.sessionId && options.sessionId !== active.sessionId) return false;
    locked = true; revision++; attempt++; clearTimeout(timer);
    callbacks.onExpired?.(active);
    event('cdinnov-session-expired', {...active, reason: options.reason || 'unauthorized'});
    show(); return true;
  }
  function logout(options = {}) {
    const previous = active; active = null; locked = false; revision++; attempt++; clearTimeout(timer);
    forgetPrivateNavigation();
    if (options.persist !== false) try { localStorage.removeItem(storageKey); sessionStorage.removeItem('cdi-budgets-session'); } catch {}
    close(); callbacks.onLogout?.(previous); event('cdinnov-session-logout', previous || {});
  }
  function configure(options = {}) {
    configured = true;
    callbacks = {...callbacks, ...options};
    // Remove the former JavaScript-readable bearer session on upgrade.
    try {
      sessionStorage.removeItem('cdi-budgets-session');
      const old = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (old?.budgets?.token) { const safe = metadata(old.budgets); if (safe) persist(safe); else localStorage.removeItem(storageKey); }
    } catch {}
    if (!active) { active = stored(); if (active) { schedule(); check(); } }
    return window.CDISession;
  }
  window.CDISession = {configure, read: () => {check(); return locked ? null : active || storedValid();}, current: () => active, recentAccount, accept, expire, logout, generation: () => revision, isExpired: () => locked};
  function storedValid() { const value = stored(); return value && value.expiresAt > Date.now() ? value : null; }
  window.addEventListener('cdinnov-session-expired', e => { if (e.detail?.source !== 'cdi-session-ui') expire(e.detail || {}); });
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  window.addEventListener('storage', e => {
    // Embedded budget frames delegate authentication to the portal. Importing
    // the shared API must not create a second modal inside those frames.
    if (!configured) return;
    if (e.key !== storageKey && e.key !== null) return;
    const next = stored();
    if (!next) { if (active) logout({persist: false}); return; }
    if (next.sessionId === active?.sessionId) { check(); return; }
    if (next.expiresAt <= Date.now()) { if (!active) active = next; expire({sessionId: next.sessionId, reason: 'timeout'}); return; }
    accept(next, {persist: false});
  });
})();
