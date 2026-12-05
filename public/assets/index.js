/* Entry page: host opens a room (password + seat count + base plot); players join as characters. */
(function () {
  'use strict';

  var L = PT.LIMITS;
  var hostForm = document.getElementById('host-form');
  var hostStatus = document.getElementById('host-status');
  var joinForm = document.getElementById('join-form');
  var joinStatus = document.getElementById('join-status');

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
    var password = document.getElementById('host-password').value;
    var count = parseInt(document.getElementById('host-count').value, 10);
    var artStyle = document.getElementById('host-art-style').value;
    var plot = plotInput.value.trim().replace(/\s+/g, ' ');

    if (!password) { PT.setStatus(hostStatus, 'Enter the host password.', 'error'); return; }
    if (!(Number.isInteger(count) && count >= L.characterCount.min && count <= L.characterCount.max)) {
      PT.setStatus(hostStatus, 'Seat a whole number of characters between ' + L.characterCount.min + ' and ' + L.characterCount.max + '.', 'error');
      return;
    }
    if (plot.length < L.plot.min || plot.length > L.plot.max) {
      PT.setStatus(hostStatus, 'The base plot must be ' + L.plot.min + '–' + L.plot.max + ' characters.', 'error');
      return;
    }

    PT.setStatus(hostStatus, 'Opening the room…', 'info');
    PT.createRoom(password, count, plot, artStyle).then(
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
    var password = document.getElementById('join-password').value;
    var charName = document.getElementById('join-char-name').value.trim().replace(/\s+/g, ' ');
    var charDesc = document.getElementById('join-char-desc').value.trim().replace(/\s+/g, ' ');

    if (!code) { PT.setStatus(joinStatus, 'Enter the room code from your host.', 'error'); return; }
    if (!nickname || nickname.length > 24) { PT.setStatus(joinStatus, 'Nickname must be 1–24 characters.', 'error'); return; }
    if (!password) { PT.setStatus(joinStatus, 'Enter the room password.', 'error'); return; }
    if (!charName || charName.length > L.character.name.max) {
      PT.setStatus(joinStatus, 'Character name must be 1–' + L.character.name.max + ' characters.', 'error');
      return;
    }
    if (charDesc.length < L.character.description.min || charDesc.length > L.character.description.max) {
      PT.setStatus(joinStatus, 'Character description must be ' + L.character.description.min + '–' + L.character.description.max + ' characters.', 'error');
      return;
    }

    PT.setStatus(joinStatus, 'Taking a seat…', 'info');
    PT.joinRoom(code, password, nickname, { name: charName, description: charDesc }).then(
      function () {
        PT.recentRooms.remember(code, 'guest');
        location.href = '/room.html?code=' + encodeURIComponent(code);
      },
      function (err) {
        // Server messages cover wrong password, room started/full, and closed rooms.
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
