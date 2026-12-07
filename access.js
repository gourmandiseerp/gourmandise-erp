(() => {
  'use strict';
  const settings = window.ERP_CONFIG.supabase;
  const url = settings.url + '/functions/v1/erp-device-access';
  const status = document.getElementById('previewStatus');
  const roleKey = 'gourmandise.erp.role';
  const managerKey = 'gourmandise.erp.manager';
  let busy = false;
  let token = '';

  function readSession(key) {
    try { return sessionStorage.getItem(key) || ''; }
    catch { return ''; }
  }

  async function request(action, fields = {}) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { apikey: settings.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, token, ...fields }),
    });
    const result = await response.json();
    if (!response.ok) {
      const error = Error(result.error || 'Shared saving is unavailable.');
      error.status = response.status;
      error.recount = result.recount;
      throw error;
    }
    return result;
  }

  function open(role, credential) {
    token = credential;
    sessionStorage.setItem(roleKey, role);
    activeRole = role;
    tab = role === 'employee' ? 'Move' : 'Products';
    loginMessage = '';
    render();
    document.getElementById('v').inert = true;
    document.getElementById('nav').inert = true;
    document.getElementById('user').disabled = true;
    status.textContent = 'Loading shared bakery records…';
    const script = document.createElement('script');
    script.src = 'preview.js?v=3';
    script.onerror = () => { status.textContent = 'The shared connection could not load. Refresh and try again.'; };
    document.body.append(script);
  }

  function showLoginMessage(message) {
    loginMessage = '<span class="bad">' + esc(message) + '</span>';
    render();
  }

  async function signIn() {
    if (busy) return;
    busy = true;
    const username = document.getElementById('loginEmail').value.trim();
    const input = document.getElementById('loginPassword');
    const password = input.value;
    input.value = '';
    window.ERPAccess.usernameDraft = username;
    document.getElementById('managementSignIn').disabled = true;
    try {
      const session = await request('sign_in', { username, password });
      sessionStorage.setItem(managerKey, session.token);
      open('management', session.token);
    } catch (error) {
      showLoginMessage(error.message);
    } finally {
      busy = false;
    }
  }

  function employee() {
    if (busy) return;
    try { open('employee', ''); }
    catch { showLoginMessage('Employee access requires browser storage.'); }
  }

  function resetSession() {
    sessionStorage.removeItem(roleKey);
    sessionStorage.removeItem(managerKey);
    token = '';
    activeRole = '';
  }

  function expiredBeforeLoad() {
    resetSession();
    document.getElementById('v').inert = false;
    status.textContent = 'Choose management sign-in or continue as an employee.';
    showLoginMessage('Management access has expired. Sign in again to continue.');
  }

  async function signOut() {
    if (window.ERPPreview?.canSignOut && !window.ERPPreview.canSignOut()) {
      alert('Wait for changes to save. If a save failed, download your unsaved copy and reload.');
      return;
    }
    if (busy) return;
    busy = true;
    try {
      if (activeRole === 'management') await request('sign_out');
    } catch (error) {
      if (error.status !== 401) {
        status.textContent = 'Could not sign out online. Try again.';
        busy = false;
        return;
      }
    }
    resetSession();
    location.reload();
  }

  window.ERPAccess = { signIn, employee, signOut, request, expiredBeforeLoad, usernameDraft: '' };
  try { localStorage.removeItem('gourmandise.erp.device'); } catch {}
  const role = readSession(roleKey);
  const credential = readSession(managerKey);
  if (role === 'management' && credential) open(role, credential);
  else if (role === 'employee') employee();
  else status.textContent = 'Choose management sign-in or continue as an employee.';
})();
