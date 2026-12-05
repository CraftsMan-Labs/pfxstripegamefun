/* Entry page: account access, hosting, and character seats. */
(function () {
  'use strict';

  var L = PT.LIMITS;
  var hostForm = document.getElementById('host-form');
  var hostStatus = document.getElementById('host-status');
  var joinForm = document.getElementById('join-form');
  var joinStatus = document.getElementById('join-status');

  var account = null;
  var accountLoading = document.getElementById('account-loading');
  var signedIn = document.getElementById('account-signed-in');
  var signedOut = document.getElementById('account-signed-out');
  var accountStatus = document.getElementById('account-status');
  var accountPanel = document.getElementById('account-panel');
  var accountTrigger = document.getElementById('entry-account-trigger');
  var workspace = document.getElementById('entry-workspace');
  var contextTitle = document.getElementById('entry-context-title');
  var contextDescription = document.getElementById('entry-context-description');
  var loginForm = document.getElementById('login-form');
  var registerForm = document.getElementById('register-form');
  var hostPath = document.getElementById('entry-host-path');
  var joinPath = document.getElementById('entry-join-path');
  var activePath = null;
  var checkingAccount = true;
  var destination = PT.params.get('next');
  // Never follow an untrusted external or protocol-relative redirect.
  if (!/^\/(?:room|host)\.html\?/.test(destination || '')) destination = null;
  var destinationPath = destination && destination.indexOf('/host.html?') === 0 ? 'host' : 'join';
  var destinationCode = destination && destinationPath === 'join'
    ? new URL(destination, location.origin).searchParams.get('code') || new URL(destination, location.origin).searchParams.get('c')
    : '';

  function showAuth(mode, focus) {
    var registering = mode === 'register';
    loginForm.hidden = registering;
    registerForm.hidden = !registering;
    document.getElementById('entry-login-tab').setAttribute('aria-pressed', String(!registering));
    document.getElementById('entry-register-tab').setAttribute('aria-pressed', String(registering));
    if (focus) (registering ? registerForm : loginForm).elements.username.focus();
  }

  function openWorkspace(path, focus) {
    activePath = path;
    workspace.hidden = false;
    accountPanel.hidden = false;
    accountTrigger.setAttribute('aria-expanded', 'true');
    hostForm.hidden = path !== 'host';
    joinForm.hidden = path !== 'join';
    hostPath.setAttribute('aria-pressed', String(path === 'host'));
    joinPath.setAttribute('aria-pressed', String(path === 'join'));
    PT.setText(contextTitle, path === 'join' ? 'Bring your character' : path === 'host' ? 'Set the scene' : 'Your account');
    PT.setText(contextDescription, path === 'join'
      ? 'Sign in or create an account to take a seat. Your character and room role stay with that account across devices.'
      : path === 'host'
        ? 'Sign in or create an account to host. Your room and role stay with that account across devices.'
        : 'Sign in or create an account, then choose how you want to enter the story.');
    if (focus) {
      contextTitle.focus();
      workspace.scrollIntoView({ block: 'start' });
    }
  }

  hostPath.addEventListener('click', function () { openWorkspace('host', true); });
  joinPath.addEventListener('click', function () { openWorkspace('join', true); });
  accountTrigger.addEventListener('click', function () {
    openWorkspace(activePath, false);
    if (!checkingAccount && !account) showAuth('login', true);
    else {
      contextTitle.focus();
      workspace.scrollIntoView({ block: 'start' });
    }
  });
  document.getElementById('entry-login-tab').addEventListener('click', function () { showAuth('login', true); });
  document.getElementById('entry-register-tab').addEventListener('click', function () { showAuth('register', true); });

  function showAccount(user) {
    checkingAccount = false;
    account = user;
    accountLoading.hidden = true;
    signedIn.hidden = !user;
    signedOut.hidden = Boolean(user);
    accountTrigger.textContent = user ? 'Account: ' + user.username : 'Sign in / create account';
    if (user) PT.setText(document.getElementById('account-name'), user.username);
  }

  function authSubmit(form, action, status) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var username = form.elements.username.value.trim();
      var password = form.elements.password.value;
      var submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      PT.setStatus(status, action === PT.login ? 'Signing in…' : 'Creating your account…', 'info');
      action(username, password).then(function (data) {
        form.elements.password.value = '';
        showAccount(data.user);
        PT.setStatus(status, '', 'info');
        PT.setStatus(accountStatus, 'Signed in as ' + data.user.username + '.', 'ok');
        if (destination && (!activePath || destinationPath === activePath)) {
          location.href = destination;
          return;
        }
        if (activePath) (activePath === 'host' ? document.getElementById('host-count') : document.getElementById('join-code')).focus();
        else hostPath.focus();
      }, function (err) {
        PT.setStatus(status, err.message || 'Could not sign in.', 'error');
      }).then(function () { submit.disabled = false; });
    });
  }
  authSubmit(loginForm, PT.login, document.getElementById('login-status'));
  authSubmit(registerForm, PT.register, document.getElementById('register-status'));
  document.getElementById('logout-btn').addEventListener('click', function () {
    PT.setStatus(accountStatus, 'Signing out…', 'info');
    PT.logout().then(function () {
      showAccount(null);
      showAuth('login', false);
      PT.setStatus(accountStatus, 'Signed out.', 'ok');
    }, function (err) {
      PT.setStatus(accountStatus, err.message || 'Could not sign out.', 'error');
    });
  });
  [
    [loginForm, document.getElementById('login-status')],
    [registerForm, document.getElementById('register-status')],
    [hostForm, hostStatus],
    [joinForm, joinStatus],
  ].forEach(function (pair) {
    pair[0].addEventListener('input', function () {
      if (pair[1].classList.contains('status--error')) PT.setStatus(pair[1], '', 'info');
    });
  });
  PT.me().then(function (data) {
    showAccount(data.user);
    if (destination && !PT.params.has('switch') && (!activePath || destinationPath === activePath)) location.replace(destination);
  }, function (err) {
    showAccount(null);
    if (err.status !== 401) PT.setStatus(accountStatus, err.message || 'Could not check your account.', 'error');
  });

  /* A room link keeps its code visible even before this account signs in. */
  var codeInput = document.getElementById('join-code');
  var initialCode = PT.roomCode || PT.normalizeCode(destinationCode);
  if (initialCode) codeInput.value = initialCode;
  if (destination) openWorkspace(destinationPath, false);
  else if (initialCode) openWorkspace('join', false);
  if (destination || initialCode) requestAnimationFrame(function () { workspace.scrollIntoView({ block: 'start' }); });
  /* Live counter for the base plot box. */
  var plotInput = document.getElementById('host-plot');
  var plotCount = document.getElementById('plot-count');
  function syncPlotCount() { plotCount.textContent = String(plotInput.value.trim().length); }
  plotInput.addEventListener('input', syncPlotCount);
  syncPlotCount();

  hostForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (!account) {
      PT.setStatus(hostStatus, checkingAccount ? 'Checking your sign-in. Please try again in a moment.' : 'Sign in first to host a room.', 'error');
      if (!checkingAccount) showAuth('login', true);
      return;
    }
    var count = parseInt(document.getElementById('host-count').value, 10);
    var artStyle = document.getElementById('host-art-style').value;
    var plot = plotInput.value.trim().replace(/\s+/g, ' ');

    if (!(Number.isInteger(count) && count >= L.characterCount.min && count <= L.characterCount.max)) {
      PT.setStatus(hostStatus, 'Seat a whole number of characters between ' + L.characterCount.min + ' and ' + L.characterCount.max + '.', 'error');
      document.getElementById('host-count').focus();
      return;
    }
    if (plot.length < L.plot.min || plot.length > L.plot.max) {
      PT.setStatus(hostStatus, 'The base plot must be ' + L.plot.min + '–' + L.plot.max + ' characters.', 'error');
      plotInput.focus();
      return;
    }

    var hostSubmit = hostForm.querySelector('button[type="submit"]');
    hostSubmit.disabled = true;
    PT.setStatus(hostStatus, 'Opening the room…', 'info');
    PT.createRoom(count, plot, artStyle).then(
      function (data) {
        var code = (data && data.code) || (data.state && data.state.code);
        if (!code) {
          PT.setStatus(hostStatus, 'Server did not return a room code.', 'error');
          return;
        }
        PT.recentRooms.remember(code, 'host');
        location.href = '/host.html?code=' + encodeURIComponent(code);
      },
      function (err) {
        PT.setStatus(hostStatus, err.message || 'Could not open a room.', 'error');
      }
    ).then(function () { hostSubmit.disabled = false; });
  });

  joinForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var code = PT.normalizeCode(codeInput.value);
    var nickname = document.getElementById('join-nickname').value.trim().replace(/\s+/g, ' ');
    if (!account) {
      PT.setStatus(joinStatus, checkingAccount ? 'Checking your sign-in. Please try again in a moment.' : 'Sign in first to take a seat.', 'error');
      if (!checkingAccount) showAuth('login', true);
      return;
    }
    var charName = document.getElementById('join-char-name').value.trim().replace(/\s+/g, ' ');
    var charDesc = document.getElementById('join-char-desc').value.trim().replace(/\s+/g, ' ');

    if (!code) { PT.setStatus(joinStatus, 'Enter the room code from your host.', 'error'); codeInput.focus(); return; }
    if (!nickname || nickname.length > 24) { PT.setStatus(joinStatus, 'Nickname must be 1–24 characters.', 'error'); document.getElementById('join-nickname').focus(); return; }
    if (!charName || charName.length > L.character.name.max) {
      PT.setStatus(joinStatus, 'Character name must be 1–' + L.character.name.max + ' characters.', 'error');
      document.getElementById('join-char-name').focus();
      return;
    }
    if (charDesc.length < L.character.description.min || charDesc.length > L.character.description.max) {
      PT.setStatus(joinStatus, 'Character description must be ' + L.character.description.min + '–' + L.character.description.max + ' characters.', 'error');
      document.getElementById('join-char-desc').focus();
      return;
    }

    var joinSubmit = joinForm.querySelector('button[type="submit"]');
    joinSubmit.disabled = true;
    PT.setStatus(joinStatus, 'Taking a seat…', 'info');
    PT.joinRoom(code, nickname, { name: charName, description: charDesc }).then(
      function () {
        PT.recentRooms.remember(code, 'guest');
        location.href = '/room.html?code=' + encodeURIComponent(code);
      },
      function (err) {
        // Server messages cover room started/full and closed rooms.
        PT.setStatus(joinStatus, err.message || 'Could not join.', 'error');
      }
    ).then(function () { joinSubmit.disabled = false; });
  });

  /* Recent rooms */
  var section = document.getElementById('recent-section');
  var list = document.getElementById('recent-list');
  var recents = PT.recentRooms.all();
  var codes = Object.keys(recents).sort(function (a, b) {
    return ((recents[b] && recents[b].at) || 0) - ((recents[a] && recents[a].at) || 0);
  });
  if (codes.length) {
    section.hidden = false;
    codes.forEach(function (code) {
      var entry = recents[code] || {};
      var href = entry.role === 'host' ? '/host.html?code=' : '/room.html?code=';
      var roleLabel = entry.role === 'host' ? 'Host console' : 'My seat';
      list.appendChild(
        PT.el('li', null, [
          PT.el('a', { class: 'btn btn--ghost btn--small', href: href + encodeURIComponent(code) }, [
            code + ' · ' + roleLabel,
          ]),
          PT.el('span', { class: 'roster__spacer', style: 'flex:1 1 auto' }),
          PT.el('button', {
            class: 'btn btn--ghost btn--small',
            type: 'button',
            'aria-label': 'Forget room ' + code + ' on this device',
            onclick: function () {
              PT.recentRooms.forget(code);
              location.reload();
            },
          }, ['Forget']),
        ])
      );
    });
  }
})();
