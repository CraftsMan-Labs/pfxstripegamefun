/* Player seat: join as a character, file anonymous page actions, keep a private diary. */
(function () {
  'use strict';

  var L = PT.LIMITS;
  var code = PT.roomCode;

  var joinView = document.getElementById('join-view');
  var signInView = document.getElementById('sign-in-view');
  var signInLink = document.getElementById('sign-in-link');
  signInLink.href = PT.signInLink('/room.html?code=' + encodeURIComponent(code));
  var joinReason = document.getElementById('join-reason');
  var joinForm = document.getElementById('join-form');
  var joinStatus = document.getElementById('join-status');
  var playView = document.getElementById('play-view');
  var banner = document.getElementById('phase-banner');
  var collectNote = document.getElementById('collect-note');
  var waitNote = document.getElementById('wait-note');
  var actPanel = document.getElementById('act-panel');
  var rolePanel = document.getElementById('role-panel');
  var sabotageWrap = document.getElementById('sabotage-wrap');
  var actionText = document.getElementById('action-text');
  var actionSubmit = document.getElementById('action-submit');
  var actionStatus = document.getElementById('action-status');
  var miracleText = document.getElementById('miracle-text');
  var miracleSubmit = document.getElementById('miracle-submit');
  var miracleStatus = document.getElementById('miracle-status');
  var miracleNote = document.getElementById('miracle-note');
  var sabotageText = document.getElementById('sabotage-text');
  var sabotageSubmit = document.getElementById('sabotage-submit');
  var sabotageStatus = document.getElementById('sabotage-status');
  var designPanel = document.getElementById('design-panel');
  var designPill = document.getElementById('design-status');
  var designFrame = document.getElementById('design-frame');
  var designImg = document.getElementById('design-image');
  var designNote = document.getElementById('design-note');
  var buyBtn = document.getElementById('buy-btn');
  var buyStatus = document.getElementById('buy-status');
  var diaryList = document.getElementById('diary-list');
  var liveRegion = document.getElementById('live-region');
  var connWrap = document.getElementById('conn');

  function showJoin(reason) {
    signInView.hidden = true;
    playView.hidden = true;
    joinView.hidden = false;
    if (reason) PT.setText(joinReason, reason);
    if (code && !document.getElementById('join-code').value) document.getElementById('join-code').value = code;
  }

  function showSignIn() {
    playView.hidden = true;
    joinView.hidden = true;
    signInView.hidden = false;
  }

  /* ---------- Join form (also the QR landing target: /room.html?c=CODE) ---------- */

  joinForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var joinCode = PT.normalizeCode(document.getElementById('join-code').value);
    var nickname = document.getElementById('join-nickname').value.trim().replace(/\s+/g, ' ');
    var charName = document.getElementById('join-char-name').value.trim().replace(/\s+/g, ' ');
    var charDesc = document.getElementById('join-char-desc').value.trim().replace(/\s+/g, ' ');

    if (!joinCode) { PT.setStatus(joinStatus, 'Enter the room code.', 'error'); return; }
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
    PT.joinRoom(joinCode, nickname, { name: charName, description: charDesc }).then(
      function () {
        PT.recentRooms.remember(joinCode, 'guest');
        location.href = '/room.html?code=' + encodeURIComponent(joinCode);
      },
      function (err) {
        // Server messages cover room started/full and closed rooms.
        PT.setStatus(joinStatus, err.message || 'Could not join.', 'error');
      }
    );
  });

  document.getElementById('hud-code').textContent = code || '——';

  /* ---------- Live view ---------- */

  var conn = null;
  var filed = {}; // optimistic "already filed" flags, keyed page:type — the server is still the authority (409 on duplicates)
  var currentPage = 1; // last rendered page, for optimistic filing keys
  var lastPhase = null;

  function boot() {
    conn = PT.connect(code, {
      onStatus: function (kind) { PT.setConn(connWrap, kind); },
      onState: render,
      onUnauth: showSignIn,
      onForbidden: function () {
        showJoin('Your account has no seat in room ' + code + ' yet. Take one with your own character sheet.');
      },
      onClose: function () {
        renderClosed();
      },
    });
  }

  function render(st) {
    if (!st || !st.self) return;
    if (st.self.role === 'host') {
      location.replace('/host.html?code=' + encodeURIComponent(code));
      return;
    }
    signInView.hidden = true;
    playView.hidden = false;

    var self = st.self;
    var phase = st.phase;
    var page = Number(st.page) || 1;
    currentPage = page;
    var need = Number(st.characterCount) || 0;
    var joined = Number(st.joined) || 0;
    var submitted = Number(st.submitted) || 0;
    var credits = typeof self.credits === 'number' ? self.credits : 0;
    var spent = typeof self.spentThisWindow === 'number' ? self.spentThisWindow : 0;
    var diary = Array.isArray(self.diary) ? self.diary : [];
    diary.forEach(function (d) {
      filed[d.page + ':' + (d.kind === 'action' ? 'submit' : d.kind)] = true;
    });

    PT.setText(document.getElementById('hud-page'), phase === 'lobby' ? '' : 'page ' + page);
    PT.setText(document.getElementById('hud-phase'), PT.phaseLabel(phase));
    PT.setText(document.getElementById('hud-credits-count'), String(credits));
    PT.setText(document.getElementById('room-art-style'), 'Art style · ' + PT.artStyleLabel(st.artStyle));
    PT.setText(document.getElementById('char-name-label'), (self.character && self.character.name) || 'character');
    renderDesign(self);

    banner.className = 'banner';
    waitNote.hidden = true;
    actPanel.hidden = phase === 'closed';

    var collecting = phase === 'collecting';
    actionSubmit.disabled = !collecting || Boolean(filed[page + ':submit']);
    miracleSubmit.disabled = !collecting || Boolean(filed[page + ':miracle']) || credits < L.MIRACLE_COST || spent >= L.MIRACLE_WINDOW_CREDITS;
    sabotageWrap.hidden = !self.roleAssigned || !self.imposter;
    sabotageSubmit.disabled = !collecting || !self.sabotageAvailable || Boolean(filed[page + ':sabotage']);
    [actionText, miracleText, sabotageText].forEach(function (t) { t.disabled = !collecting; });

    if (phase === 'lobby') {
      PT.setText(banner, 'Seated — waiting for the host to start. ' + joined + ' of ' + need + ' characters so far.');
      PT.setText(collectNote, 'Once the story starts you file one free action per page. The host publishes everything without names — the room will not know it was you.');
      waitNote.hidden = false;
      PT.setText(waitNote, 'Nothing to file yet. Pages appear below as the host publishes them.');
    } else if (collecting) {
      PT.setText(banner, 'Page ' + page + ' is open — ' + submitted + ' of ' + need + ' characters have filed their action.');
      PT.setText(collectNote, 'One free action per character per page. The host publishes everything without names — the room will not know it was you.');
    } else if (phase === 'published') {
      PT.setText(banner, 'Page ' + page + ' is published below — every action anonymous.');
      PT.setText(collectNote, 'The host will open page ' + (page + 1) + ' when everyone has finished reading.');
      waitNote.hidden = false;
      PT.setText(waitNote, 'Nothing left to file on this page. The next one opens with the host.');
    } else if (phase === 'closed') {
      renderClosed();
      return;
    }

    rolePanel.hidden = !self.roleAssigned;
    if (self.roleAssigned) {
      PT.setText(document.getElementById('role-copy'), self.imposter
        ? 'You are the secret imposter. Only you know it — not even the host. You can file one anonymous disruption per ten pages once the story starts.'
        : 'You are a regular character. Another player is the secret imposter; their identity stays hidden from you and the host.');
    }

    // Miracle affordance copy tracks the wallet and the ten-page cap.
    if (!collecting || filed[page + ':miracle']) PT.setText(miracleNote, '');
    else if (spent >= L.MIRACLE_WINDOW_CREDITS) PT.setText(miracleNote, 'Miracle budget for this ten-page block is spent — it refreshes with the next block.');
    else if (credits < L.MIRACLE_COST) PT.setText(miracleNote, 'A miracle costs ' + L.MIRACLE_COST + ' credits and you have ' + credits + '. Buy a pack below.');
    else PT.setText(miracleNote, 'Costs ' + L.MIRACLE_COST + ' of your ' + credits + ' credits; at most two miracles per ten pages.');

    // Private diary, newest first; it also restores filed buttons after reload.
    diaryList.textContent = '';
    diary.slice().reverse().forEach(function (d) {
      if (!d) return;
      diaryList.appendChild(PT.el('li', { class: 'diary__entry' }, [
        PT.el('span', { class: 'diary__page', text: 'Page ' + (Number(d.page) || '?') }),
        d.kind !== 'action' ? PT.el('span', { class: 'pill pill--miracle', text: d.kind === 'sabotage' ? 'secret disruption' : 'miracle' }) : null,
        PT.el('span', { class: 'diary__text', text: String(d.text || '') }),
      ]));
    });
    if (!diary.length) diaryList.appendChild(PT.el('li', { class: 'muted', text: 'Empty so far — your filed actions land here first.' }));

    PT.setText(document.getElementById('wallet-note'),
      credits + ' credit' + (credits === 1 ? '' : 's') + ' · ' + spent + '/' + L.MIRACLE_WINDOW_CREDITS + ' used in this ten-page block');

    PT.setText(document.getElementById('room-plot'), st.plot || '');

    var cast = Array.isArray(st.characters) ? st.characters : [];
    document.getElementById('cast-panel').hidden = !cast.length;
    var castList = document.getElementById('cast-list');
    castList.textContent = '';
    cast.forEach(function (c) {
      if (!c) return;
      castList.appendChild(PT.el('div', { class: 'sheet' }, [
        PT.el('p', { class: 'sheet__head' }, [PT.el('span', { class: 'sheet__name', text: String(c.name || 'Unnamed') })]),
        PT.el('p', { class: 'sheet__line', text: String(c.description || '') }),
      ]));
    });

    document.getElementById('history-panel').hidden = !PT.renderStoryTrack(document.getElementById('history'), st);

    if (lastPhase && lastPhase !== phase) PT.announce(liveRegion, PT.phaseLabel(phase));
    lastPhase = phase;
  }

  function renderClosed() {
    joinView.hidden = true;
    playView.hidden = false;
    banner.className = 'banner banner--quiet';
    PT.setText(banner, 'This room is closed. Published pages and your diary stay readable.');
    actPanel.hidden = true;
    sabotageWrap.hidden = true;
  }

  /* ---------- Character design (own sheet only) ---------- */

  // Only the same-origin sheet endpoint may load as an image — never a raw Comfy link.
  var DESIGN_URL_RE = /^\/api\/rooms\/[^/?#\\]+\/design$/;
  var designShown = null; // last rendered status|url|message key, so WS pushes do not churn the img src

  function renderDesign(self) {
    var d = self.design && typeof self.design === 'object' ? self.design : null;
    if (!d) {
      // Seats are not all filled yet (or this seat is the host): nothing to show.
      designPanel.hidden = true;
      designFrame.hidden = true;
      designImg.removeAttribute('src');
      designShown = null;
      PT.setText(designNote, '');
      return;
    }
    designPanel.hidden = false;
    var status = String(d.status || '');
    var url = status === 'ready' && typeof d.url === 'string' && DESIGN_URL_RE.test(d.url) ? d.url : null;
    var message = typeof d.message === 'string' ? d.message.slice(0, 300) : '';
    var key = status + '|' + (url || '') + '|' + message;
    if (key === designShown) return;
    designShown = key;

    // Any status change drops the old picture first: never show a stale sheet for another state.
    designFrame.hidden = true;
    designImg.removeAttribute('src');
    designPill.className = 'pill';
    designNote.className = 'status';

    if (status === 'pending') {
      PT.setText(designPill, 'queued');
      PT.setStatus(designNote, 'Every seat is filled — your character sheet is queued for the studio. The story does not wait for it.', 'info');
    } else if (status === 'generating') {
      designPill.classList.add('pill--design-active');
      PT.setText(designPill, 'painting');
      PT.setStatus(designNote, 'The studio is painting your character sheet now. It will appear here when it is done.', 'info');
    } else if (status === 'ready' && url) {
      designPill.classList.add('pill--design-ready');
      PT.setText(designPill, 'ready');
      var name = (self.character && self.character.name) || 'your character';
      designImg.alt = 'Multi-view character design sheet for ' + name;
      designFrame.hidden = false;
      // Cache-bust so a regenerated sheet can never render as the previous image.
      designImg.src = url + '?v=' + Date.now();
      designImg.onload = function () { PT.setStatus(designNote, 'Your character, as the studio sees them.', 'ok'); };
      designImg.onerror = function () { PT.setStatus(designNote, 'The sheet failed to load — reload the page to try again.', 'error'); };
    } else if (status === 'ready') {
      // Ready but without a usable same-origin URL: say so instead of guessing.
      designPill.classList.add('pill--design-ready');
      PT.setText(designPill, 'ready');
      PT.setStatus(designNote, 'Your sheet is ready but could not be displayed here — reload the page to try again.', 'error');
    } else {
      designPill.classList.add('pill--design-error');
      PT.setText(designPill, 'trouble');
      PT.setStatus(designNote, message || 'The studio could not paint this portrait. The story continues without it.', 'error');
    }
  }

  /* ---------- Actions ---------- */

  function file(kind, textarea, statusEl) {
    var pageAtSubmit = currentPage;
    var text = textarea.value.trim().replace(/\s+/g, ' ');
    if (text.length < L.actionText.min || text.length > L.actionText.max) {
      PT.setStatus(statusEl, 'An action must be ' + L.actionText.min + '–' + L.actionText.max + ' characters.', 'error');
      return;
    }
    PT.setStatus(statusEl, 'Filing…', 'info');
    PT.action(code, kind, { text: text }).then(
      function () {
        filed[pageAtSubmit + ':' + kind] = true;
        textarea.value = '';
        PT.setStatus(statusEl, 'Filed — it is in your private diary and will be published without your name.', 'ok');
        conn.refresh();
      },
      function (err) {
        PT.setStatus(statusEl, err.message || 'That did not go through.', 'error');
        conn.refresh();
      }
    );
  }


  actionSubmit.addEventListener('click', function () { file('submit', actionText, actionStatus); });
  miracleSubmit.addEventListener('click', function () { file('miracle', miracleText, miracleStatus); });
  sabotageSubmit.addEventListener('click', function () { file('sabotage', sabotageText, sabotageStatus); });

  /* ---------- Credit purchase (real Stripe Checkout or an honest "unavailable") ---------- */

  buyBtn.addEventListener('click', function () {
    buyBtn.disabled = true;
    PT.setStatus(buyStatus, 'Starting checkout…', 'info');
    PT.checkout(code).then(
      function (data) {
        if (data && typeof data.url === 'string' && data.url.indexOf('https://checkout.stripe.com/') === 0) {
          PT.setStatus(buyStatus, 'Opening Stripe Checkout…', 'ok');
          location.href = data.url; // the only success signal is the real hosted page
          return;
        }
        buyBtn.disabled = false;
        PT.setStatus(buyStatus, 'The payment provider returned no checkout link. Nothing was charged.', 'error');
      },
      function (err) {
        if (err.status === 503) {
          // Purchases unconfigured/offline: stay disabled, say so plainly.
          PT.setStatus(buyStatus, 'Credit purchases are unavailable right now — try again later. Nothing was charged.', 'error');
        } else {
          buyBtn.disabled = false;
          PT.setStatus(buyStatus, (err.message || 'Could not start checkout.') + ' Nothing was charged.', 'error');
        }
      }
    );
  });

  PT.me().then(function () {
    if (!code) {
      showJoin('No room code here yet — type the one your host shared (or scan their QR again).');
      document.getElementById('join-code').focus();
    } else boot();
  }, function (err) {
    if (err.status === 401) showSignIn();
    else {
      showSignIn();
      PT.setText(signInView.querySelector('.card__hint'), err.message || 'Could not check your account. Try again.');
    }
  });
})();
