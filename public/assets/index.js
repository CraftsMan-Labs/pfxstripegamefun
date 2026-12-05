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
  var loginForm = document.getElementById('login-form');
  var registerForm = document.getElementById('register-form');
  var destination = PT.params.get('next');
  // Never follow an untrusted external or protocol-relative redirect.
  if (!/^\/(?:room|host)\.html\?/.test(destination || '')) destination = null;

  function showAccount(user) {
    account = user;
    accountLoading.hidden = true;
    signedIn.hidden = !user;
    signedOut.hidden = Boolean(user);
    if (user) PT.setText(document.getElementById('account-name'), user.username);
    [hostForm, joinForm].forEach(function (form) {
      form.querySelector('button[type="submit"]').disabled = !user;
    });
  }

  function authSubmit(form, action, status) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var username = form.elements.username.value.trim();
      var password = form.elements.password.value;
      PT.setStatus(status, action === PT.login ? 'Signing in…' : 'Creating your account…', 'info');
      action(username, password).then(function (data) {
        form.elements.password.value = '';
        showAccount(data.user);
        PT.setStatus(status, '', 'info');
        PT.setStatus(accountStatus, 'Signed in as ' + data.user.username + '.', 'ok');
        if (destination) location.href = destination;
      }, function (err) {
        PT.setStatus(status, err.message || 'Could not sign in.', 'error');
      });
    });
  }
  authSubmit(loginForm, PT.login, document.getElementById('login-status'));
  authSubmit(registerForm, PT.register, document.getElementById('register-status'));
  document.getElementById('logout-btn').addEventListener('click', function () {
    PT.setStatus(accountStatus, 'Signing out…', 'info');
    PT.logout().then(function () {
      showAccount(null);
      PT.setStatus(accountStatus, 'Signed out.', 'ok');
    }, function (err) {
      PT.setStatus(accountStatus, err.message || 'Could not sign out.', 'error');
    });
  });
  [hostForm, joinForm].forEach(function (form) { form.querySelector('button[type="submit"]').disabled = true; });
  PT.me().then(function (data) {
    showAccount(data.user);
    if (destination && !PT.params.has('switch')) location.replace(destination);
  }, function (err) {
    showAccount(null);
    if (err.status !== 401) PT.setStatus(accountStatus, err.message || 'Could not check your account.', 'error');
    if (destination) loginForm.elements.username.focus();
  });

  /* Pre-fill code from ?code= or ?c= if someone lands here without a session. */
  var codeInput = document.getElementById('join-code');
  if (PT.roomCode) codeInput.value = PT.roomCode;

  /* Live counter for the base plot box. */
  var plotInput = document.getElementById('host-plot');
  var plotCount = document.getElementById('plot-count');
  function syncPlotCount() { plotCount.textContent = String(plotInput.value.trim().length); }
  plotInput.addEventListener('input', syncPlotCount);
  syncPlotCount();

  hostForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (!account) { PT.setStatus(hostStatus, 'Sign in first to host a room.', 'error'); loginForm.elements.username.focus(); return; }
    var count = parseInt(document.getElementById('host-count').value, 10);
    var artStyle = document.getElementById('host-art-style').value;
    var plot = plotInput.value.trim().replace(/\s+/g, ' ');

    if (!(Number.isInteger(count) && count >= L.characterCount.min && count <= L.characterCount.max)) {
      PT.setStatus(hostStatus, 'Seat a whole number of characters between ' + L.characterCount.min + ' and ' + L.characterCount.max + '.', 'error');
      return;
    }
    if (plot.length < L.plot.min || plot.length > L.plot.max) {
      PT.setStatus(hostStatus, 'The base plot must be ' + L.plot.min + '–' + L.plot.max + ' characters.', 'error');
      return;
    }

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
    );
  });

  joinForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var code = PT.normalizeCode(codeInput.value);
    var nickname = document.getElementById('join-nickname').value.trim().replace(/\s+/g, ' ');
    if (!account) { PT.setStatus(joinStatus, 'Sign in first to take a seat.', 'error'); loginForm.elements.username.focus(); return; }
    var charName = document.getElementById('join-char-name').value.trim().replace(/\s+/g, ' ');
    var charDesc = document.getElementById('join-char-desc').value.trim().replace(/\s+/g, ' ');

    if (!code) { PT.setStatus(joinStatus, 'Enter the room code from your host.', 'error'); return; }
    if (!nickname || nickname.length > 24) { PT.setStatus(joinStatus, 'Nickname must be 1–24 characters.', 'error'); return; }
    if (!charName || charName.length > L.character.name.max) {
      PT.setStatus(joinStatus, 'Character name must be 1–' + L.character.name.max + ' characters.', 'error');
      return;
    }
    if (charDesc.length < L.character.description.min || charDesc.length > L.character.description.max) {
      PT.setStatus(joinStatus, 'Character description must be ' + L.character.description.min + '–' + L.character.description.max + ' characters.', 'error');
      return;
    }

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
    );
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
