/* Host console: seat characters, start once full, publish anonymous pages, advance. */
(function () {
  'use strict';

  var code = PT.roomCode;

  var authView = document.getElementById('auth-view');
  var authTitle = document.getElementById('auth-title');
  var authHint = document.getElementById('auth-hint');
  var consoleView = document.getElementById('console-view');
  var banner = document.getElementById('phase-banner');
  var connectionNote = document.getElementById('console-connection-note');
  var progressNote = document.getElementById('progress-note');
  var runPanel = document.getElementById('run-panel');
  var closePanel = document.getElementById('close-panel');
  var runHint = document.getElementById('run-hint');
  var controlStatus = document.getElementById('control-status');
  var startBtn = document.getElementById('start-btn');
  var publishBtn = document.getElementById('publish-btn');
  var nextBtn = document.getElementById('next-btn');
  var closeBtn = document.getElementById('close-btn');
  var invitePanel = document.getElementById('invite-panel');
  var castPanel = document.getElementById('cast-panel');
  var castList = document.getElementById('cast-list');
  var historyEl = document.getElementById('history');
  var connWrap = document.getElementById('conn');

  function showAuth(title, hint, signedOut) {
    consoleView.hidden = true;
    authView.hidden = false;
    document.getElementById('host-sign-in').hidden = !signedOut;
    PT.setText(authTitle, title);
    PT.setText(authHint, hint);
  }

  if (!code) {
    showAuth('No room code', 'Open a room from the entry page first — this console needs a room to run.', false);
    return;
  }

  document.getElementById('hud-code').textContent = code;
  document.getElementById('host-sign-in').href = PT.signInLink('/host.html?code=' + encodeURIComponent(code));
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
    onStatus: function (kind) {
      PT.setConn(connWrap, kind);
      connectionNote.hidden = kind === 'live';
      if (kind === 'syncing') PT.setText(connectionNote, 'Live updates are reconnecting. Room checks continue in the background.');
      else if (kind === 'offline') PT.setText(connectionNote, 'The latest room check failed. Counts may be out of date; the console is retrying automatically.');
    },
    onState: render,
    onUnauth: function () {
      showAuth('Sign in to host', 'Sign in to the account that created room ' + code + ' to recover your host controls.', true);
    },
    onForbidden: function () {
      showAuth('Not this room’s host', 'Only the account that created room ' + code + ' can run it. Switch to the creator account if this is your room.', true);
      var link = document.getElementById('host-sign-in');
      link.textContent = 'Switch account';
      link.href = PT.signInLink('/host.html?code=' + encodeURIComponent(code)) + '&switch=1';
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
      showAuth('You are seated as a character', 'This account holds a character seat in room ' + code + ', not host controls.', false);
      document.getElementById('host-back').href = '/room.html?code=' + encodeURIComponent(code);
      document.getElementById('host-back').textContent = 'Open my seat view';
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
    if (lastPhase && lastPhase !== phase) PT.setStatus(controlStatus, '', null);

    banner.className = 'banner console-phase';
    PT.setText(document.getElementById('invite-kicker'), phase === 'lobby' ? '01 / Gather the cast' : 'Room access');
    PT.setText(document.getElementById('invite-title'), phase === 'lobby' ? 'Invite your characters' : 'Return to this room');
    PT.setText(document.getElementById('invite-hint'), phase === 'lobby'
      ? 'Show the code or QR on the stage, or send the link. Each player signs in with their own account and makes one character sheet. The story starts when every seat is filled.'
      : 'Already seated players can sign in with the same account to return. New characters cannot join after the story starts.');
    consoleView.classList.toggle('console-shell--play', phase !== 'lobby' && phase !== 'closed');
    invitePanel.classList.toggle('console-invite--quiet', phase !== 'lobby');
    if (lastPhase !== phase) {
      if (phase === 'lobby' && runPanel.previousElementSibling !== invitePanel) runPanel.before(invitePanel);
      else if (phase !== 'lobby' && runPanel.nextElementSibling !== invitePanel) runPanel.after(invitePanel);
    }
    if (phase === 'lobby') {
      PT.setText(banner, 'Lobby — ' + joined + ' of ' + need + ' characters seated.');
      PT.setText(progressNote, joined + ' / ' + need + ' seats filled');
      PT.setText(runHint, joined === need
        ? 'The cast is complete. Start when everyone is ready. One player’s secret role is hidden even from you.'
        : 'Waiting for ' + (need - joined) + ' more ' + (need - joined === 1 ? 'character' : 'characters') + '. Start becomes available once every seat is filled. Secret roles stay private.');
    } else if (phase === 'collecting') {
      var missing = Math.max(0, need - submitted);
      PT.setText(banner, 'Page ' + st.page + ' is open for free actions.');
      PT.setText(progressNote, submitted + ' / ' + need + ' free actions filed');
      PT.setText(runHint, missing > 0
        ? 'Waiting for ' + missing + ' more ' + (missing === 1 ? 'action' : 'actions') + '. The host publishes manually once all are in; there is no automatic skip.'
        : 'All free actions are in. Publish the page when you are ready; it will show the writing without sender names.');
    } else if (phase === 'published') {
      PT.setText(banner, 'Page ' + st.page + ' has been published for the room to read.');
      PT.setText(progressNote, 'Page ' + st.page + ' published · ' + submitted + ' / ' + need + ' free actions received');
      PT.setText(runHint, 'Open the next page when the room is ready for another round of actions.');
    } else if (phase === 'closed') {
      renderClosed();
    }

    runPanel.hidden = phase === 'closed';
    invitePanel.hidden = phase === 'closed';
    closePanel.hidden = phase === 'closed';
    startBtn.hidden = phase !== 'lobby';
    startBtn.disabled = joined !== need;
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

    if (!PT.renderStoryTrack(historyEl, st)) {
      historyEl.appendChild(PT.el('p', { class: 'muted console-story__empty',
        text: phase === 'closed' ? 'This room closed before any pages were published.' : 'No published pages yet. When every character files an action, you can publish the first page here.' }));
    }
    lastPhase = phase;
  }

  function renderClosed() {
    consoleView.hidden = false;
    authView.hidden = true;
    banner.className = 'banner banner--quiet console-phase';
    PT.setText(banner, 'This room is closed. The pages you published stay readable here.');
    PT.setText(document.getElementById('hud-phase'), PT.phaseLabel('closed'));
    runPanel.hidden = invitePanel.hidden = closePanel.hidden = true;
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
