/* ToBeHeroX client — vanilla JS, no dependencies. All user text goes through textContent. */
(function () {
  'use strict';

  var PT = (window.PT = {});

  /* ---------- URL / room code ---------- */

  PT.params = new URLSearchParams(location.search);
  PT.roomCode = normalizeCode(PT.params.get('code') || PT.params.get('c') || '');

  function normalizeCode(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }
  PT.normalizeCode = normalizeCode;

  /* ---------- API ---------- */

  function ApiError(status, message) {
    this.name = 'ApiError';
    this.status = status;
    this.message = message;
  }
  ApiError.prototype = Object.create(Error.prototype);
  PT.ApiError = ApiError;

  function httpHint(status) {
    if (status === 0) return 'Network unreachable. Check your connection and try again.';
    if (status === 401) return 'Sign in first to continue.';
    if (status === 402) return 'No Miracle tokens available — buy one Miracle first, or file your free action.';
    if (status === 403) return 'Not allowed in this room — wrong role or the room is closed.';
    if (status === 404) return 'Room not found. Double-check the room code.';
    if (status === 409) return 'That action no longer applies — the room moved on. State refreshed.';
    if (status === 410) return 'This room is closed.';
    if (status === 503) return 'Purchases are unavailable right now.';
    return 'Request failed (' + status + '). Please try again.';
  }
  PT.httpHint = httpHint;

  function request(method, path, body) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(
      function (res) {
        return res.text().then(function (text) {
          var data = null;
          if (text) {
            try { data = JSON.parse(text); } catch (e) { data = null; }
          }
          if (!res.ok) {
            var msg = (data && typeof data.error === 'string' && data.error) || httpHint(res.status);
            throw new ApiError(res.status, msg);
          }
          return data;
        });
      },
      function () {
        throw new ApiError(0, httpHint(0));
      }
    );
  }

  /* Mirrors the server's field limits so a payload never gets a doomed 400. */
  PT.LIMITS = {
    characterCount: { min: 2, max: 14 },
    plot: { min: 20, max: 1200 },
    character: { name: { min: 1, max: 40 }, description: { min: 10, max: 300 } },
    actionText: { min: 1, max: 500 },
    MIRACLE_WINDOW_LIMIT: 2, // at most two Miracle suggestions per character per ten pages
  };
  PT.artStyleLabel = function (style) {
    return { 'graphic-novel': 'Graphic novel · ink & muted color', manga: 'Japanese manga · monochrome & screentone', manhwa: 'Korean manhwa · color webtoon' }[style] || 'Graphic novel · ink & muted color';
  };

  PT.register = function (username, password) {
    return request('POST', '/api/auth/register', { username: username, password: password });
  };
  PT.login = function (username, password) {
    return request('POST', '/api/auth/login', { username: username, password: password });
  };
  PT.me = function () {
    return request('GET', '/api/auth/me');
  };
  PT.logout = function () {
    return request('POST', '/api/auth/logout');
  };
  PT.signInLink = function (target) {
    return '/?next=' + encodeURIComponent(target);
  };
  PT.createRoom = function (characterCount, plot, artStyle) {
    return request('POST', '/api/rooms', { characterCount: characterCount, plot: plot, artStyle: artStyle });
  };
  PT.joinRoom = function (code, nickname, character) {
    return request('POST', '/api/rooms/' + encodeURIComponent(code) + '/join', {
      nickname: nickname,
      character: character,
    });
  };
  PT.getState = function (code) {
    return request('GET', '/api/rooms/' + encodeURIComponent(code));
  };
  PT.action = function (code, type, extra) {
    var body = { type: type };
    if (extra) { Object.keys(extra).forEach(function (k) { body[k] = extra[k]; }); }
    return request('POST', '/api/rooms/' + encodeURIComponent(code) + '/action', body);
  };
  /* Purchases are room- and seat-bound; the server chooses the Stripe Price. */
  PT.offer = function (code) {
    return request('GET', '/api/rooms/' + encodeURIComponent(code) + '/offer');
  };
  PT.checkout = function (code, currency) {
    return request('POST', '/api/rooms/' + encodeURIComponent(code) + '/checkout', { currency: currency });
  };
  PT.purchase = function (code, sessionId) {
    return request('GET', '/api/rooms/' + encodeURIComponent(code) + '/purchase?session_id=' + encodeURIComponent(sessionId));
  };

  PT.joinLink = function (code) {
    return location.origin + '/room.html?c=' + encodeURIComponent(code);
  };
  PT.qrSrc = function (code) {
    return '/api/rooms/' + encodeURIComponent(code) + '/qr';
  };

  /* ---------- Remembered room codes (shortcuts only; account grants access) ---------- */

  var RECENT_KEY = 'plotTax.rooms.v1';

  function safeStore(fn, fallback) {
    try { return fn(); } catch (e) { return fallback; }
  }

  PT.recentRooms = {
    all: function () {
      return safeStore(function () {
        var raw = localStorage.getItem(RECENT_KEY);
        var obj = raw ? JSON.parse(raw) : {};
        return obj && typeof obj === 'object' ? obj : {};
      }, {});
    },
    remember: function (code, role) {
      safeStore(function () {
        var obj = PT.recentRooms.all();
        obj[code] = { role: role, at: Date.now() };
        localStorage.setItem(RECENT_KEY, JSON.stringify(obj));
      }, null);
    },
    forget: function (code) {
      safeStore(function () {
        var obj = PT.recentRooms.all();
        delete obj[code];
        localStorage.setItem(RECENT_KEY, JSON.stringify(obj));
      }, null);
    },
  };

  /* ---------- Live connection: WebSocket + GET snapshot fallback ---------- */

  /**
   * connect(code, { onState(state), onStatus(kind), onClose(err), onUnauth(err), onForbidden(err) })
   * kind: 'live' | 'syncing' | 'offline'. Snapshots arrive via WS {state}; a periodic
   * GET refresh covers missed broadcasts and acts as fallback when WS is down.
   */
  PT.connect = function (code, handlers) {
    var ws = null;
    var stopped = false;
    var attempt = 0;
    var lastVersion = -1;
    var reconnectTimer = null;
    var pollTimer = null;

    function applyState(st) {
      if (!st || typeof st !== 'object') return;
      if (typeof st.version === 'number') {
        if (st.version < lastVersion) return;
        lastVersion = st.version;
      }
      handlers.onState(st);
    }

    function pull() {
      return PT.getState(code).then(
        function (data) {
          if (stopped) return;
          attempt = 0;
          if (handlers.onStatus) handlers.onStatus('live');
          if (data && data.state) applyState(data.state);
        },
        function (err) {
          if (stopped) return;
          if (err instanceof ApiError && err.status === 410) {
            stopped = true;
            teardown();
            if (handlers.onClose) handlers.onClose(err);
            return;
          }
          if (err instanceof ApiError && err.status === 403) {
            stopped = true;
            teardown();
            if (handlers.onForbidden) handlers.onForbidden(err);
            return;
          }
          if (err instanceof ApiError && err.status === 401) {
            stopped = true;
            teardown();
            if (handlers.onUnauth) handlers.onUnauth(err);
            return;
          }
          if (handlers.onStatus) handlers.onStatus('offline');
          if (handlers.onError) handlers.onError(err);
        }
      );
    }

    function openSocket() {
      if (stopped) return;
      var proto = location.protocol === 'https:' ? 'wss' : 'ws';
      var url = proto + '://' + location.host + '/api/rooms/' + encodeURIComponent(code) + '/live';
      try {
        ws = new WebSocket(url);
      } catch (e) {
        scheduleReconnect();
        return;
      }
      ws.onopen = function () {
        attempt = 0;
        if (handlers.onStatus) handlers.onStatus('live');
        pull(); // refetch on (re)connect: never trust missed broadcasts
      };
      ws.onmessage = function (ev) {
        var msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        if (!msg) return;
        var st = msg.state ? msg.state : (typeof msg.version === 'number' ? msg : null);
        if (st) applyState(st);
      };
      ws.onclose = function () {
        ws = null;
        if (stopped) return;
        attempt += 1;
        if (handlers.onStatus) handlers.onStatus('syncing');
        scheduleReconnect();
      };
      ws.onerror = function () {
        if (ws) { try { ws.close(); } catch (e) { /* already closed */ } }
      };
    }

    function scheduleReconnect() {
      if (stopped || reconnectTimer) return;
      var delay = Math.min(15000, 800 * Math.pow(2, attempt - 1)) + Math.random() * 400;
      reconnectTimer = setTimeout(function () {
        reconnectTimer = null;
        openSocket();
      }, delay);
    }

    function teardown() {
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (ws) {
        var sock = ws;
        ws = null;
        sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
        try { sock.close(); } catch (e) { /* noop */ }
      }
    }

    openSocket();
    pull();
    pollTimer = setInterval(function () {
      if (stopped) return;
      var wsDown = !ws || ws.readyState !== 1;
      if (wsDown) pull(); // fallback GET while the socket is down
    }, 5000);

    return {
      refresh: function () { return pull(); },
      close: function () { stopped = true; teardown(); },
    };
  };

  /* ---------- DOM helpers ---------- */

  PT.el = function (tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'text') node.textContent = String(v);
        else if (k === 'class') node.className = v;
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(v));
      });
    }
    (Array.isArray(children) ? children : children !== undefined && children !== null ? [children] : [])
      .filter(function (c) { return c !== null && c !== undefined && c !== false; })
      .forEach(function (c) {
        node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
      });
    return node;
  };

  PT.setText = function (node, text) {
    if (node) node.textContent = text == null ? '' : String(text);
  };

  PT.setStatus = function (node, message, kind) {
    if (!node) return;
    node.textContent = message || '';
    node.classList.remove('status--error', 'status--ok', 'status--info');
    if (message) {
      node.classList.remove('sr-only');
      node.classList.add('status--' + (kind || 'info'));
    } else {
      node.classList.add('sr-only');
    }
  };

  PT.setConn = function (wrap, kind) {
    if (!wrap) return;
    wrap.className = 'conn conn--' + kind;
    var label = wrap.querySelector('.conn__label');
    if (label) {
      label.textContent = kind === 'live' ? 'Live' : kind === 'syncing' ? 'Reconnecting…' : 'Offline — retrying';
    }
  };

  /* ---------- State formatting ---------- */

  PT.PHASE_LABEL = {
    lobby: 'Lobby',
    collecting: 'Collecting actions',
    published: 'Page published',
    closed: 'Room closed',
  };

  PT.phaseLabel = function (phase) {
    return PT.PHASE_LABEL[phase] || phase || '—';
  };

  /** One anonymous action line ({text, miracle}) as a list item. Never shows senders. */
  PT.actionItem = function (action) {
    var a = action || {};
    return PT.el('li', { class: 'action-item' }, [
      PT.el('span', { class: 'action-item__text', text: String(a.text || '') }),
      a.miracle ? PT.el('span', { class: 'pill pill--miracle', text: 'miracle' }) : null,
    ]);
  };

  /** Published page actions as a list. */
  PT.renderActions = function (host, actions) {
    host.textContent = '';
    var list = Array.isArray(actions) ? actions : [];
    if (!list.length) {
      host.appendChild(PT.el('p', { class: 'muted', text: 'Nothing on this page yet.' }));
      return;
    }
    host.appendChild(PT.el('ul', { class: 'actions' }, list.map(PT.actionItem)));
  };

  /**
   * Story track: every published page, newest first. Keep existing details and
   * images across live state updates so reading position and loaded art survive.
   */
  PT.renderStoryTrack = function (host, state) {
    var hist = Array.isArray(state.history) ? state.history : [];
    if (!hist.length) {
      host.textContent = '';
      return false;
    }
    var existing = {};
    Array.prototype.forEach.call(host.children, function (node) {
      if (node.dataset.page) existing[node.dataset.page] = node;
    });
    var code = PT.roomCode;
    hist.slice().reverse().forEach(function (entry, i) {
      var page = Number(entry.page);
      if (!Number.isSafeInteger(page) || page < 1) return;
      var key = String(page);
      var details = existing[key];
      if (!details) {
        var body = PT.el('div');
        PT.renderActions(body, entry.actions);
        details = PT.el('details', { dataset: { page: key }, open: i === 0 && state.phase === 'published' && page === state.page }, [
          PT.el('summary', null, [
            PT.el('span', { text: 'Page ' + key }),
            PT.el('span', { class: 'comic-page__badge', text: ' · illustration queued' }),
          ]),
          body,
          PT.el('figure', { class: 'comic-page' }, [
            PT.el('figcaption', { class: 'comic-page__status', role: 'status', 'aria-live': 'polite' }),
          ]),
        ]);
      }
      var figure = details.querySelector('.comic-page');
      var status = figure.querySelector('.comic-page__status');
      var badge = details.querySelector('.comic-page__badge');
      var comicStatus = entry.comicStatus || 'pending';
      if (figure.dataset.status !== comicStatus) {
        figure.dataset.status = comicStatus;
        var image = figure.querySelector('img');
        if (image) image.remove();
        if (comicStatus === 'ready') {
          status.textContent = 'Four-panel illustration ready';
          badge.textContent = ' · illustration ready';
          var art = PT.el('img', {
            class: 'comic-page__image',
            alt: 'Four-panel comic illustration for published page ' + key,
            loading: 'lazy',
            decoding: 'async',
          });
          art.onerror = function () {
            if (!art.isConnected) return;
            art.hidden = true;
            status.textContent = 'Illustration could not be loaded. Reload to try again.';
            badge.textContent = ' · image unavailable';
          };
          art.src = '/api/rooms/' + encodeURIComponent(code) + '/comic?page=' + encodeURIComponent(key);
          figure.appendChild(art);
        } else if (comicStatus === 'generating') {
          status.textContent = 'Illustrating this page…';
          badge.textContent = ' · illustrating';
        } else if (comicStatus === 'error') {
          status.textContent = 'The illustration could not be made. Published actions remain available above.';
          badge.textContent = ' · illustration unavailable';
        } else {
          status.textContent = 'Illustration queued';
          badge.textContent = ' · illustration queued';
        }
      }
      if (host.children[i] !== details) host.insertBefore(details, host.children[i] || null);
      delete existing[key];
    });
    Object.keys(existing).forEach(function (key) { existing[key].remove(); });
    return true;
  };

  PT.announce = function (node, message) {
    if (!node || !message) return;
    // Screen-reader announcements: replace text to retrigger.
    node.textContent = '';
    setTimeout(function () { node.textContent = message; }, 30);
  };
})();
