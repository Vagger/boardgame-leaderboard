'use strict';
(async function initializeAccount() {
  const status = $('account-status');
  const browserData = JSON.parse(JSON.stringify({room:state, leagues}));
  let sessionInfo;
  const inviteToken = typeof location !== 'undefined' ? new URLSearchParams(location.hash.slice(1)).get('invite') : null;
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
  async function loadData(resetView = true) {
    const [room, savedLeagues] = await Promise.all([api('/api/data/room'), api('/api/data/leagues')]);
    revisions.room = room.revision; revisions.leagues = savedLeagues.revision;
    state = room.value; leagues = savedLeagues.value;
    if (resetView) { activeLeagueId = null; view = 'overview'; }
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
      status.textContent = `Signed in as ${sessionInfo.user.name}. Invited members can view shared leagues.`;
      $('sign-out').hidden = false;
      await loadData(); cloudWriter = write;
      accountActions = {
        userId:sessionInfo.user.id,
        createLeague:async (name, endDate) => {
          if (saving) throw Error('Wait for the current save to finish.');
          saving = true;
          try {
            await api('/api/leagues', {method:'POST', body:JSON.stringify({name,endDate})});
            await loadData(false);
          } finally { saving = false; }
        },
        setProfile:async (id, gender, avatarId, color) => {
          if (saving) throw Error('Wait for the current save to finish.');
          saving = true;
          try {
            await api(`/api/leagues/${encodeURIComponent(id)}/participant/profile`, {method:'POST', body:JSON.stringify({gender,avatarId,color})});
            await loadData(false);
          } finally { saving = false; }
        },
        setGender:async (id, gender) => {
          if (saving) throw Error('Wait for the current save to finish.');
          saving = true;
          try {
            await api(`/api/leagues/${encodeURIComponent(id)}/participant/gender`, {method:'POST', body:JSON.stringify({gender})});
            await loadData(false);
          } finally { saving = false; }
        },
        users:query => api('/api/users?q=' + encodeURIComponent(query)),
        invite:id => api(`/api/leagues/${encodeURIComponent(id)}/invites`, {method:'POST', body:'{}'}),
        addParticipant:async (id, userId, gender, avatarId, color) => {
          if (saving) throw Error('Wait for the current save to finish.');
          saving = true;
          try {
            await api(`/api/leagues/${encodeURIComponent(id)}/participants`, {method:'POST', body:JSON.stringify({userId,gender,avatarId,color})});
            await loadData(false);
          } finally { saving = false; }
        }
      };
      render();
      if (inviteToken) {
        let invitedLeague;
        try { invitedLeague = await api(`/api/invites/${encodeURIComponent(inviteToken)}`); }
        catch (error) {
          status.textContent = error.message;
          storageLabel('● Saved to your account');
          document.body.classList.remove('account-loading');
          return;
        }
        status.textContent = 'You have a league invitation. Join to add yourself and see the league on your dashboard.';
        const invitation = document.createElement('form');
        invitation.className = 'league-invitation';
        const label = document.createElement('label');
        label.htmlFor = 'invite-gender'; label.textContent = 'Gender';
        const gender = document.createElement('select');
        gender.id = 'invite-gender'; gender.required = true;
        gender.innerHTML = '<option value="" disabled selected>Choose male or female</option><option value="male">Male</option><option value="female">Female</option>';
        const colors = document.createElement('div');
        colors.innerHTML = colorPicker('invite');
        const portraits = document.createElement('div');
        portraits.innerHTML = avatarPicker('invite', null, null, DEFAULT_PARTICIPANT_COLOR, invitedLeague);
        gender.onchange = () => { portraits.innerHTML = avatarPicker('invite', selectedAvatar('invite'), gender.value, selectedColor('invite'), invitedLeague); };
        colors.onchange = () => { portraits.innerHTML = avatarPicker('invite', selectedAvatar('invite'), gender.value, selectedColor('invite'), invitedLeague); };
        const join = document.createElement('button');
        join.type = 'submit'; join.className = 'button primary'; join.textContent = 'Accept league invitation';
        invitation.append(label, gender, portraits, colors, join);
        $('account-panel').appendChild(invitation);
        invitation.onsubmit = async event => {
          event.preventDefault();
          if (!invitation.reportValidity()) return;
          if (saving) { toast('Wait for the current save to finish.'); return; }
          saving = true; join.disabled = true;
          try {
            await api(`/api/invites/${encodeURIComponent(inviteToken)}/accept`, {method:'POST', body:JSON.stringify({gender:gender.value,avatarId:selectedAvatar('invite'),color:selectedColor('invite')})});
            await loadData(); history.replaceState(null, '', location.pathname + location.search);
            invitation.remove(); status.textContent = 'Invitation accepted. The league is on your dashboard.';
            toast('You joined the league.');
          } catch (error) { toast(error.message); join.disabled = false; }
          finally { saving = false; }
        };
      }
      storageLabel('● Saved to your account');
      document.body.classList.remove('account-loading');
      if (!inviteToken) promptMissingProfile();
      return;
    }
    cloudWriter = null; document.body.classList.remove('account-loading');
    if (!sessionInfo.clientId) {
      status.textContent = 'Google sign-in is being set up. You can continue saving in this browser.'; return;
    }
    status.textContent = inviteToken ? 'Sign in with Google to accept your league invitation. Your invitation will be kept while you sign in.' : 'Sign in with Google to save across devices. Until then, changes stay in this browser.';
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
