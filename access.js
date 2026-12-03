(() => {
  'use strict';
  const settings = window.ERP_CONFIG.supabase;
  const url = settings.url + '/functions/v1/erp-device-access';
  const status = document.getElementById('previewStatus');
  const deviceButton = document.getElementById('employeeDeviceButton');
  const roleKey = 'gourmandise.erp.role';
  const managerKey = 'gourmandise.erp.manager';
  const deviceKey = 'gourmandise.erp.device';
  let busy = false;
  let token = '';

  function read(storage, key) {
    try { return window[storage].getItem(key) || ''; }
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
    updateDeviceButton();
    document.getElementById('v').inert = true;
    document.getElementById('nav').inert = true;
    document.getElementById('user').disabled = true;
    status.textContent = 'Loading shared bakery records…';
    const script = document.createElement('script');
    script.src = 'preview.js';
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
    const credential = read('localStorage', deviceKey);
    if (!credential) return showLoginMessage('Ask a manager to sign in and enable employee access on this browser once.');
    try { open('employee', credential); }
    catch { showLoginMessage('Employee access requires browser storage.'); }
  }

  async function toggleDevice() {
    if (busy || activeRole !== 'management') return;
    busy = true;
    deviceButton.disabled = true;
    const currentDevice = read('localStorage', deviceKey);
    try {
      if (currentDevice) {
        await request('revoke_device', { payload: { token: currentDevice } });
        localStorage.removeItem(deviceKey);
        status.textContent = 'Employee access is disabled on this browser.';
      } else {
        const device = await request('approve_device');
        try { localStorage.setItem(deviceKey, device.token); }
        catch (error) {
          await request('revoke_device', { payload: { token: device.token } });
          throw error;
        }
        status.textContent = 'Employee access is enabled. Sign out, then choose Continue as employee.';
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
      deviceButton.disabled = false;
      updateDeviceButton();
    }
  }

  function updateDeviceButton() {
    deviceButton.hidden = activeRole !== 'management';
    deviceButton.textContent = read('localStorage', deviceKey)
      ? 'Disable employee access on this device' : 'Enable employee access on this device';
  }

  function resetSession() {
    sessionStorage.removeItem(roleKey);
    sessionStorage.removeItem(managerKey);
    token = '';
    activeRole = '';
    updateDeviceButton();
  }

  function expiredBeforeLoad() {
    if (activeRole === 'employee') localStorage.removeItem(deviceKey);
    resetSession();
    document.getElementById('v').inert = false;
    status.textContent = 'Choose management sign-in or continue as an employee.';
    showLoginMessage('Access has expired. Sign in or ask a manager to enable this browser.');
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
  deviceButton.addEventListener('click', toggleDevice);
  const role = read('sessionStorage', roleKey);
  const credential = role === 'management' ? read('sessionStorage', managerKey) : read('localStorage', deviceKey);
  if (['management', 'employee'].includes(role) && credential) open(role, credential);
  else status.textContent = 'Choose management sign-in or continue as an employee.';
  updateDeviceButton();
})();
