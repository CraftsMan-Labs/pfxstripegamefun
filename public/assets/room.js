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
  var connectionNote = document.getElementById('play-connection-note');
  var nextStep = document.getElementById('play-next-step');
  var taskKicker = document.getElementById('play-task-kicker');
  var actionForm = document.getElementById('play-action-form');
  var extras = document.getElementById('play-extras');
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
  var sabotageRule = document.getElementById('sabotage-rule');
  var designPanel = document.getElementById('design-panel');
  var designPill = document.getElementById('design-status');
  var designFrame = document.getElementById('design-frame');
  var designImg = document.getElementById('design-image');
  var designNote = document.getElementById('design-note');
  var buyBtn = document.getElementById('buy-btn');
  var buyStatus = document.getElementById('buy-status');
  var offerWrap = document.getElementById('miracle-offer');
  var currencySelect = document.getElementById('miracle-currency');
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
  var roomPhase = null;
  var offerLoaded = false;
  var offerPrices = [];
  var checkoutBusy = false;
  var purchaseStarted = false;

  function boot() {
    conn = PT.connect(code, {
      onStatus: function (kind) {
        PT.setConn(connWrap, kind);
        connectionNote.hidden = kind === 'live';
        if (kind === 'syncing') PT.setText(connectionNote, 'Live updates are reconnecting. Room checks continue in the background.');
        else if (kind === 'offline') PT.setText(connectionNote, 'The latest room check failed. This view may be out of date; keep your draft until filing is confirmed. Retrying automatically.');
      },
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
    if (!offerLoaded && st.phase !== 'closed') loadOffer();
    if (!purchaseStarted) {
      purchaseStarted = true;
      handleCheckoutReturn();
    }

    var self = st.self;
    var phase = st.phase;
    roomPhase = phase;
    updateBuyAvailability();
    var page = Number(st.page) || 1;
    if (page !== currentPage) {
      [actionStatus, miracleStatus, sabotageStatus].forEach(function (status) { PT.setStatus(status, '', null); });
    }
    currentPage = page;
    var need = Number(st.characterCount) || 0;
    var joined = Number(st.joined) || 0;
    var submitted = Number(st.submitted) || 0;
    var miracles = typeof self.miracles === 'number' ? self.miracles : 0;
    var spent = typeof self.spentThisWindow === 'number' ? self.spentThisWindow : 0;
    var diary = Array.isArray(self.diary) ? self.diary : [];
    diary.forEach(function (d) {
      filed[d.page + ':' + (d.kind === 'action' ? 'submit' : d.kind)] = true;
    });

    PT.setText(document.getElementById('hud-page'), phase === 'lobby' ? '' : 'page ' + page);
    PT.setText(document.getElementById('hud-phase'), PT.phaseLabel(phase));
    PT.setText(document.getElementById('hud-miracles-count'), String(miracles));
    PT.setText(document.getElementById('room-art-style'), 'Art style · ' + PT.artStyleLabel(st.artStyle));
    PT.setText(document.getElementById('char-name-label'), (self.character && self.character.name) || 'character');
    renderDesign(self);

    banner.className = 'banner play-phase';
    waitNote.hidden = true;
    actPanel.hidden = phase === 'closed' || phase === 'published';

    var collecting = phase === 'collecting';
    PT.setText(taskKicker, collecting ? 'The current page' : 'Your seat');
    actionForm.hidden = !collecting;
    extras.hidden = !collecting;
    actionSubmit.disabled = !collecting || Boolean(filed[page + ':submit']);
    miracleSubmit.disabled = !collecting || Boolean(filed[page + ':miracle']) || miracles < 1 || spent >= L.MIRACLE_WINDOW_LIMIT;
    sabotageWrap.hidden = !self.roleAssigned || !self.imposter;
    sabotageSubmit.disabled = !collecting || !self.sabotageAvailable || Boolean(filed[page + ':sabotage']);
    [actionText, miracleText, sabotageText].forEach(function (t) { t.disabled = !collecting; });

    if (phase === 'lobby') {
      PT.setText(banner, 'Seated — ' + joined + ' of ' + need + ' characters are here.');
      PT.setText(nextStep, joined < need
        ? 'Waiting for ' + (need - joined) + ' more ' + (need - joined === 1 ? 'character' : 'characters') + ' and then the host to start.'
        : 'All seats are filled. Waiting for the host to start.');
      PT.setText(collectNote, 'When the host opens page one, you can file one free action. Published actions do not show sender names, but your writing may identify you.');
      waitNote.hidden = false;
      PT.setText(waitNote, 'Nothing to file yet. The host starts the story once the cast is complete.');
    } else if (collecting) {
      PT.setText(banner, 'Page ' + page + ' is open — ' + submitted + ' of ' + need + ' free actions filed.');
      PT.setText(nextStep, filed[page + ':submit']
        ? submitted === need ? 'Your free action is filed. Everyone is in; the host can publish when ready.' : 'Your free action is filed. Waiting for ' + (need - submitted) + ' more before the host can publish.'
        : 'Write your one free action for page ' + page + '.');
      PT.setText(collectNote, 'The host publishes the room’s filed actions without sender names. Your words may still reveal you.');
      if (filed[page + ':submit']) {
        waitNote.hidden = false;
        PT.setText(waitNote, 'Your free action is in. The host can publish when every character has filed.');
      }
    } else if (phase === 'published') {
      PT.setText(banner, 'Page ' + page + ' is published. Read the actions below; the host opens page ' + (page + 1) + ' when the room is ready.');
    } else if (phase === 'closed') {
      renderClosed();
    }

    rolePanel.hidden = !self.roleAssigned;
    if (self.roleAssigned) {
      PT.setText(document.getElementById('role-copy'), self.imposter
        ? 'You are the secret imposter. Only you know it — not even the host. You can file one anonymous disruption per ten pages once the story starts.'
        : 'You are a regular character. Another player is the secret imposter; their identity stays hidden from you and the host.');
    }

    // Miracle and disruption affordances explain eligibility without revealing either to the room.
    if (filed[page + ':miracle']) PT.setText(miracleNote, 'You already suggested a miracle on this page. Suggestions are not guaranteed story outcomes.');
    else if (!collecting) PT.setText(miracleNote, 'Miracles can be suggested on an open page with one token and room in your two-per-ten-page limit.');
    else if (spent >= L.MIRACLE_WINDOW_LIMIT) PT.setText(miracleNote, 'You have suggested two miracles in this ten-page block. The limit resets with the next block.');
    else if (miracles < 1) PT.setText(miracleNote, 'You have no Miracle tokens. One paid Miracle funds one optional suggestion; buying one does not guarantee the story will use it.');
    else PT.setText(miracleNote, 'One of your ' + miracles + ' Miracle token' + (miracles === 1 ? '' : 's') + ' is used when you file this suggestion. ' + spent + '/2 suggested in this ten-page block; story outcomes are not guaranteed.');
    if (filed[page + ':sabotage']) PT.setText(sabotageRule, 'You already filed a disruption on this page. It remains a suggestion, not automatic canon.');
    else if (!self.sabotageAvailable) PT.setText(sabotageRule, 'Your disruption for this ten-page block has been used. It becomes available again in the next block.');
    else PT.setText(sabotageRule, 'Only your role lets you file this. A disruptive suggestion is not automatic canon; the room can ignore it.');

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
      miracles + ' Miracle token' + (miracles === 1 ? '' : 's') + ' · ' + spent + '/' + L.MIRACLE_WINDOW_LIMIT + ' suggestions in this ten-page block');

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

    var historyEl = document.getElementById('history');
    if (!PT.renderStoryTrack(historyEl, st)) {
      historyEl.appendChild(PT.el('p', { class: 'muted play-story__empty',
        text: phase === 'closed' ? 'This room closed before any pages were published.' : 'No published pages yet. After everyone files, the host can publish the first page here.' }));
    }

    if (lastPhase && lastPhase !== phase) PT.announce(liveRegion, PT.phaseLabel(phase));
    lastPhase = phase;
  }

  function renderClosed() {
    joinView.hidden = true;
    playView.hidden = false;
    banner.className = 'banner banner--quiet play-phase';
    PT.setText(banner, 'This room is closed. Published pages and your diary stay readable.');
    PT.setText(document.getElementById('hud-phase'), PT.phaseLabel('closed'));
    actPanel.hidden = true;
    sabotageWrap.hidden = true;
    roomPhase = 'closed';
    updateBuyAvailability();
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
      PT.setStatus(statusEl, 'Your text must be ' + L.actionText.min + '–' + L.actionText.max + ' characters.', 'error');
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

  /* ---------- Room-bound Miracle purchase ---------- */

  function updateBuyAvailability() {
    var available = roomPhase !== 'closed' && offerPrices.length > 0;
    offerWrap.hidden = !available;
    currencySelect.disabled = !available || checkoutBusy;
    buyBtn.disabled = !available || checkoutBusy;
    buyBtn.hidden = roomPhase === 'closed';
    if (roomPhase === 'closed' && !PT.params.has('checkout')) {
      PT.setStatus(buyStatus, 'This room is closed; Miracle purchases are unavailable.', 'info');
    }
  }

  function loadOffer() {
    offerLoaded = true;
    if (!PT.params.has('checkout')) PT.setStatus(buyStatus, 'Checking Miracle prices…', 'info');
    PT.offer(code).then(function (data) {
      var prices = data && data.offer && data.offer.prices;
      offerPrices = Array.isArray(prices) ? prices.filter(function (price) {
        return price && typeof price.currency === 'string' && /^[a-z]{3}$/i.test(price.currency) &&
          Number.isSafeInteger(price.amount) && price.amount >= 0;
      }) : [];
      currencySelect.textContent = '';
      offerPrices.forEach(function (price) {
        var currency = price.currency.toLowerCase();
        var formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase() });
        var divisor = Math.pow(10, formatter.resolvedOptions().maximumFractionDigits);
        currencySelect.appendChild(PT.el('option', {
          value: currency, text: formatter.format(price.amount / divisor) + ' (' + currency.toUpperCase() + ')'
        }));
      });
      updateBuyAvailability();
      if (!PT.params.has('checkout')) PT.setStatus(buyStatus, roomPhase === 'closed'
        ? 'This room is closed; Miracle purchases are unavailable.'
        : offerPrices.length ? 'Choose a currency and review the price before buying 1 Miracle.'
          : 'Miracle purchases are unavailable right now. Your free action is unaffected.',
      roomPhase === 'closed' || offerPrices.length ? 'info' : 'error');
    }, function (err) {
      offerPrices = [];
      updateBuyAvailability();
      if (!PT.params.has('checkout')) PT.setStatus(buyStatus, (err.message || 'Could not load Miracle prices.') +
        ' Miracle purchases are unavailable; your free action is unaffected.', 'error');
    });
  }

  function checkPurchase(sessionId) {
    PT.purchase(code, sessionId).then(function (data) {
      var status = data && data.status;
      if (status === 'confirmed') {
        PT.setStatus(buyStatus, 'Payment confirmed. Your Miracle token is shown in your balance once the room refreshes.', 'ok');
        conn.refresh();
      } else if (status === 'pending') {
        if (data.refundRequired) {
          PT.setStatus(buyStatus, data.message || 'The room closed after payment. Contact support for a refund.', 'error');
        } else {
          PT.setStatus(buyStatus, 'Payment is still pending confirmation. No Miracle token is available yet.', 'info');
          setTimeout(function () { checkPurchase(sessionId); }, 3000);
        }
      } else if (status === 'canceled') {
        PT.setStatus(buyStatus, 'Checkout was canceled. Nothing was charged and no Miracle token was added.', 'info');
      } else if (status === 'refunded') {
        PT.setStatus(buyStatus, 'This payment was refunded. Any unused Miracle token from this purchase has been removed.', 'info');
        conn.refresh();
      } else {
        PT.setStatus(buyStatus, 'Could not verify this checkout. No Miracle token was added here.', 'error');
      }
    }, function (err) {
      PT.setStatus(buyStatus, 'Could not verify the checkout: ' + (err.message || 'Try reloading this page.') +
        ' No Miracle token was added here.', 'error');
      if (err.status === 0 || err.status >= 500) {
        setTimeout(function () { checkPurchase(sessionId); }, 3000);
      }
    });
  }

  function handleCheckoutReturn() {
    var result = PT.params.get('checkout');
    var sessionId = PT.params.get('session_id');
    if (result === 'cancel') {
      PT.setStatus(buyStatus, 'Checkout was canceled. Nothing was charged and no Miracle token was added.', 'info');
      conn.refresh();
    } else if (result === 'success') {
      if (!sessionId) {
        PT.setStatus(buyStatus, 'Checkout returned without a session ID. Payment cannot be verified here; no token was added.', 'error');
        return;
      }
      PT.setStatus(buyStatus, 'Checking payment with the server… No Miracle token is available until confirmation.', 'info');
      checkPurchase(sessionId);
    }
  }

  buyBtn.addEventListener('click', function () {
    var currency = currencySelect.value;
    if (roomPhase === 'closed' || checkoutBusy || !offerPrices.some(function (price) { return price.currency.toLowerCase() === currency; })) return;
    checkoutBusy = true;
    updateBuyAvailability();
    PT.setStatus(buyStatus, 'Starting checkout for 1 Miracle…', 'info');
    PT.checkout(code, currency).then(function (data) {
      if (data && typeof data.url === 'string' && /^https:\/\/checkout\.stripe\.com\//.test(data.url) &&
          typeof data.sessionId === 'string' && data.sessionId) {
        PT.setStatus(buyStatus, 'Opening Stripe Checkout. Payment is not confirmed yet.', 'info');
        location.href = data.url;
        return;
      }
      checkoutBusy = false;
      updateBuyAvailability();
      PT.setStatus(buyStatus, 'The payment provider returned no valid checkout link. Nothing was charged.', 'error');
    }, function (err) {
      checkoutBusy = false;
      if (err.status === 503 || err.status === 410) offerPrices = [];
      updateBuyAvailability();
      PT.setStatus(buyStatus, (err.message || 'Could not start checkout.') + ' Nothing was charged.', 'error');
    });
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
