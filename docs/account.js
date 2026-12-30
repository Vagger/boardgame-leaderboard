'use strict';
(async function initializeAccount() {
  const status = $('account-status');
  const browserData = JSON.parse(JSON.stringify({room:state, leagues}));
  let sessionInfo;
  let saving = false;
  const revisions = {};
  const blockedWriter = async () => { throw Error('Account data is unavailable. Reload before editing.'); };
  cloudWriter = blockedWriter;
  document.body.classList.add('account-loading');
  $('account-retry').onclick = () => location.reload();
  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options, credentials:'same-origin', cache:'no-store',
      headers:{'Content-Type':'application/json', 'X-CSRF-Token':sessionInfo?.csrf || '', ...options.headers}
    });
    let body;
    try { body = await response.json(); } catch {
      const error = Error('The server did not respond. Please reload.');
      error.status = response.status; throw error;
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 409) {
        cloudWriter = blockedWriter;
        status.textContent = response.status === 401 ? 'Your session expired. Reload to sign in again.' : body.error;
        $('account-retry').hidden = false;
      }
      const error = Error(body.error || 'Could not save. Please try again.');
      error.status = response.status; throw error;
    }
    return body;
  }
  function storageLabel(label) { $('storage-status').textContent = label; }
  function showImport() {
    $('import-browser').hidden = state.players.length || state.games.length || leagues.length || !(browserData.room.players.length || browserData.room.games.length || browserData.leagues.length);
  }
  async function loadData() {
    const [room, savedLeagues] = await Promise.all([api('/api/data/room'), api('/api/data/leagues')]);
    revisions.room = room.revision; revisions.leagues = savedLeagues.revision;
    state = room.value; leagues = savedLeagues.value;
    activeLeagueId = null; view = 'overview';
    render(); showImport();
  }
  async function write(kind, value) {
    if (saving) throw Error('A save is already in progress. Please wait and try again.');
    saving = true; storageLabel('Saving to your account…');
    try {
      const result = await api(`/api/data/${kind}`, {method:'PUT', body:JSON.stringify({revision:revisions[kind], value})});
      revisions[kind] = result.revision;
      storageLabel('● Saved to your account');
      $('import-browser').hidden = true;
    } catch (error) { storageLabel('Save failed — changes were not saved'); throw error; }
    finally { saving = false; }
  }
  $('sign-out').onclick = async () => {
    if (saving) { toast('Wait for the current save to finish.'); return; }
    try {
      await api('/api/logout', {method:'POST', body:'{}'});
      window.google?.accounts.id.disableAutoSelect();
      location.reload();
    } catch (error) { toast(error.message); }
  };
  $('import-browser').onclick = async () => {
    if (saving || !confirm('Copy this browser’s leagues, players, and games into your empty account? The browser copy will be kept.')) return;
    saving = true; $('import-browser').disabled = true;
    try {
      await api('/api/import', {method:'POST', body:JSON.stringify(browserData)});
      await loadData(); storageLabel('● Saved to your account');
      toast('Browser data imported. Your original browser copy is unchanged.');
    } catch (error) { toast(error.message); }
    finally { saving = false; $('import-browser').disabled = false; }
  };
  try {
    sessionInfo = await api('/api/session');
    if (sessionInfo.user) {
      status.textContent = `Signed in as ${sessionInfo.user.name}. Your room and leagues are private to your account.`;
      $('sign-out').hidden = false;
      await loadData(); cloudWriter = write;
      storageLabel('● Saved to your account');
      document.body.classList.remove('account-loading'); return;
    }
    cloudWriter = null; document.body.classList.remove('account-loading');
    if (!sessionInfo.clientId) {
      status.textContent = 'Google sign-in is being set up. You can continue saving in this browser.'; return;
    }
    status.textContent = 'Sign in with Google to save across devices. Until then, changes stay in this browser.';
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client'; script.async = true;
    script.onerror = () => { status.textContent = 'Google sign-in could not load. Check your connection or browser settings, then reload.'; $('account-retry').hidden = false; };
    script.onload = () => {
      google.accounts.id.initialize({
        client_id:sessionInfo.clientId, nonce:sessionInfo.nonce, auto_select:false,
        callback:async result => {
          cloudWriter = blockedWriter; status.textContent = 'Signing in…';
          try { await api('/api/login/google', {method:'POST', body:JSON.stringify({credential:result.credential})}); location.reload(); }
          catch (error) { status.textContent = error.message; $('account-retry').hidden = false; }
        }
      });
      google.accounts.id.renderButton($('google-signin'), {type:'standard', theme:'outline', size:'large', text:'continue_with'});
    };
    document.head.appendChild(script);
  } catch (error) {
    if (error.status === 404) {
      cloudWriter = null; document.body.classList.remove('account-loading');
      status.textContent = 'Local mode: data is saved in this browser. Run the Python account backend to sign in.';
    } else {
      status.textContent = 'Could not load your account. Reload to try again.';
      storageLabel('Account unavailable'); $('account-retry').hidden = false;
    }
  }
})();
