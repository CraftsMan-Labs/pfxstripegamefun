/* Host console: seat characters, start once full, publish anonymous pages, advance. */
(function () {
  'use strict';

  var code = PT.roomCode;

  var authView = document.getElementById('auth-view');
  var authTitle = document.getElementById('auth-title');
  var authHint = document.getElementById('auth-hint');
  var loginForm = document.getElementById('host-login-form');
  var loginStatus = document.getElementById('host-login-status');
  var consoleView = document.getElementById('console-view');
  var banner = document.getElementById('phase-banner');
  var runHint = document.getElementById('run-hint');
  var controlStatus = document.getElementById('control-status');
  var startBtn = document.getElementById('start-btn');
  var publishBtn = document.getElementById('publish-btn');
  var nextBtn = document.getElementById('next-btn');
  var closeBtn = document.getElementById('close-btn');
  var invitePanel = document.getElementById('invite-panel');
  var castPanel = document.getElementById('cast-panel');
  var castList = document.getElementById('cast-list');
  var historyPanel = document.getElementById('history-panel');
  var historyEl = document.getElementById('history');
  var connWrap = document.getElementById('conn');

  function showAuth(title, hint, recoverable) {
    consoleView.hidden = true;
    authView.hidden = false;
    loginForm.hidden = !recoverable;
    PT.setText(authTitle, title);
    PT.setText(authHint, hint);
  }

  if (!code) {
    showAuth('No room code', 'Open a room from the entry page first — this console needs a room to run.');
    return;
  }
  loginForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    PT.setStatus(loginStatus, 'Recovering session…', 'info');
    PT.recoverHost(code, document.getElementById('host-login-password').value).then(
      function () {
        PT.recentRooms.remember(code, 'host');
        location.reload();
      },
      function (err) { PT.setStatus(loginStatus, err.message || 'Could not recover this room.', 'error'); }
    );
  });

  document.getElementById('hud-code').textContent = code;
  document.getElementById('big-code').textContent = code;
  document.getElementById('join-url').textContent = PT.joinLink(code);
  document.getElementById('qr-img').src = PT.qrSrc(code);

  document.getElementById('copy-link').addEventListener('click', function () {
    var status = document.getElementById('copy-status');
    var url = PT.joinLink(code);
    function fallback() {
      var box = document.createElement('textarea');
      box.value = url;
      document.body.appendChild(box);
      box.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(box);
      PT.setStatus(status, ok ? 'Link copied.' : url, ok ? 'ok' : 'info');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(
        function () { PT.setStatus(status, 'Link copied.', 'ok'); },
        fallback
      );
    } else fallback();
  });

  var conn = PT.connect(code, {
    onStatus: function (kind) { PT.setConn(connWrap, kind); },
    onState: render,
    onUnauth: function () {
      showAuth('No host session here', 'Enter the host password to recover room ' + code + '. Use a separate browser profile for player seats.', true);
    },
    onClose: function () {
      renderClosed();
    },
  });

  var lastPhase = null;

  function render(st) {
    if (!st || !st.self) return;
    if (st.self.role !== 'host') {
      conn.close();
      showAuth('You are seated as a character', 'This browser joined room ' + code + ' as a character, not as the host. Use another profile for the host.');
      authView.querySelector('a.btn').href = '/room.html?code=' + encodeURIComponent(code);
      authView.querySelector('a.btn').textContent = 'Open my seat view';
      return;
    }
    authView.hidden = true;
    consoleView.hidden = false;

    var phase = st.phase;
    var need = Number(st.characterCount) || 0;
    var joined = Number(st.joined) || 0;
    var submitted = Number(st.submitted) || 0;

    PT.setText(document.getElementById('hud-page'), phase === 'lobby' ? '' : 'page ' + st.page);
    PT.setText(document.getElementById('hud-phase'), PT.phaseLabel(phase));
    PT.setText(document.getElementById('hud-seats-count'), joined + '/' + need);

    banner.className = 'banner';
    if (phase === 'lobby') {
      PT.setText(banner, 'Lobby — ' + joined + ' of ' + need + ' characters seated. The story starts only once every seat is taken.');
      PT.setText(runHint, 'One player holds a secret role the room cannot see; it stays hidden even from you, the host.');
    } else if (phase === 'collecting') {
      var missing = Math.max(0, need - submitted);
      PT.setText(banner, 'Page ' + st.page + ' is open — every character files one free action (plus optional miracles).');
      PT.setText(runHint, missing > 0
        ? 'Waiting on ' + missing + ' more ' + (missing === 1 ? 'action' : 'actions') + ' before you can publish. Published pages carry no names.'
        : 'All ' + need + ' actions are in. Publish the page when you are ready.');
    } else if (phase === 'published') {
      PT.setText(banner, 'Page ' + st.page + ' published — the room now reads everyone’s actions without senders.');
      PT.setText(runHint, 'Next page reopens collection for a fresh round of actions.');
    } else if (phase === 'closed') {
      renderClosed();
      return;
    }

    startBtn.hidden = phase !== 'lobby';
    startBtn.disabled = joined !== need;
    invitePanel.hidden = phase !== 'lobby';
    publishBtn.hidden = phase !== 'collecting';
    publishBtn.disabled = submitted !== need;
    nextBtn.hidden = phase !== 'published';
    closeBtn.hidden = phase === 'closed';

    PT.setText(document.getElementById('room-plot'), st.plot || '');
    PT.setText(document.getElementById('room-art-style'), 'Art style · ' + PT.artStyleLabel(st.artStyle));

    var cast = Array.isArray(st.characters) ? st.characters : [];
    castPanel.hidden = !cast.length;
    castList.textContent = '';
    cast.forEach(function (c) {
      if (!c) return;
      castList.appendChild(PT.el('div', { class: 'sheet' }, [
        PT.el('p', { class: 'sheet__head' }, [PT.el('span', { class: 'sheet__name', text: String(c.name || 'Unnamed') })]),
        PT.el('p', { class: 'sheet__line', text: String(c.description || '') }),
      ]));
    });

    historyPanel.hidden = !PT.renderStoryTrack(historyEl, st);

    if (lastPhase && lastPhase !== phase) PT.announce(controlStatus, PT.phaseLabel(phase));
    lastPhase = phase;
  }

  function renderClosed() {
    consoleView.hidden = false;
    authView.hidden = true;
    banner.className = 'banner banner--quiet';
    PT.setText(banner, 'This room is closed. The pages you published stay readable here.');
    PT.setText(runHint, '');
    startBtn.hidden = publishBtn.hidden = nextBtn.hidden = closeBtn.hidden = true;
  }

  function run(type, confirmMessage) {
    if (confirmMessage && !window.confirm(confirmMessage)) return;
    PT.setStatus(controlStatus, '…', 'info');
    PT.action(code, type).then(
      function () {
        PT.setStatus(controlStatus, '', null);
        conn.refresh();
      },
      function (err) {
        PT.setStatus(controlStatus, err.message || 'That did not go through.', 'error');
        conn.refresh();
      }
    );
  }

  startBtn.addEventListener('click', function () { run('start'); });
  publishBtn.addEventListener('click', function () { run('publish'); });
  nextBtn.addEventListener('click', function () { run('next'); });
  closeBtn.addEventListener('click', function () {
    run('close', 'Close this room for everyone? Published pages stay readable, but nothing more can be filed.');
  });
})();
