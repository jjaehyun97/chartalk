/* CharTalk 캐릭톡 — UI layer. Uses only the window.CT contract from engine.js. */
(function () {
  'use strict';

  var CT = window.CT;
  var view = document.getElementById('view');
  var tabbar = document.getElementById('tabbar');
  var toastRoot = document.getElementById('toast-root');
  var modalRoot = document.getElementById('modal-root');

  if (!CT || !CT.store || !CT.util) {
    view.innerHTML = '<div class="empty"><div class="empty-ico">⚠️</div><p>앱 엔진을 불러오지 못했어요.</p></div>';
    return;
  }

  var CATEGORIES = ['전체', '로맨스', '판타지', '일상', '미스터리', 'SF', '코미디'];
  var EMOJIS = ['🦊', '🐺', '🐱', '🐉', '🧚', '🧙', '🤖', '👻', '🦄', '🌙', '🌸', '🔥', '❄️', '🎭', '🗡️', '☕', '🎧', '📚', '🕵️', '👑', '🪐', '🍀', '🐰', '🦉'];
  var COLORS = ['#6d4aff', '#c13cff', '#ff4fa3', '#ff7a59', '#f5b740', '#2bb673', '#1fb6c9', '#3d7bff', '#4b4f63', '#8a5a44'];
  var MODELS = [
    ['claude-opus-5-5', 'Claude Opus 5.5 (기본)'],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
    ['claude-haiku-5-5', 'Claude Haiku 5.5']
  ];

  // ---------- state ----------
  var S = {
    route: null,
    q: '',
    cat: '전체',
    chatId: null,
    gen: null,      // { chatId, kind:'new'|'regen', ctrl, text, base, targetId }
    error: null,    // { chatId, kind, text, msgId }
    bannerTimer: null,
    draft: null     // character form draft
  };

  // ---------- helpers ----------
  function esc(s) { return CT.util.escapeHtml(s == null ? '' : String(s)); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function go(hash) { if (location.hash === hash) { render(); } else { location.hash = hash; } }
  // Replace the current history entry (e.g. a submitted form) instead of pushing a new one.
  // Uses an absolute URL built from location.href: in a srcdoc iframe the base URL is the
  // parent's URL, so a fragment-only URL would resolve to the host page.
  function replaceHash(hash) {
    try {
      history.replaceState(null, '', location.href.split('#')[0] + hash);
      S.hadNav = true;
      render();
    } catch (e) { go(hash); }
  }
  function settings() { try { return CT.store.getSettings() || {}; } catch (e) { return {}; } }
  function timeAgo(ts) { try { return CT.util.timeAgo(ts) || ''; } catch (e) { return ''; } }
  function fmtCount(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '만';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + '천';
    return String(n);
  }
  function errMsg(err) {
    if (!err) return '알 수 없는 오류가 발생했어요.';
    return (err && err.message) ? String(err.message) : String(err);
  }
  function safeBg(c) {
    c = String(c || '');
    if (c.length < 200 && /^[#0-9a-zA-Z.,%\s()\-]+$/.test(c) && !/url\s*\(|expression/i.test(c)) return c;
    return '#6d4aff';
  }
  function isSafeImage(v) {
    return typeof v === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/.test(v);
  }
  function avatarHTML(av, size) {
    av = av || {};
    var cls = 'av av-' + (size || 'md');
    var bg = esc(safeBg(av.bg));
    if (av.type === 'image' && isSafeImage(av.value)) {
      return '<div class="' + cls + '" style="background:' + bg + '"><img src="' + esc(av.value) + '" alt="" loading="lazy"></div>';
    }
    var emo = av.type === 'image' ? '' : Array.from(String(av.value || '')).slice(0, 8).join('');
    return '<div class="' + cls + '" style="background:' + bg + '"><span>' + esc(emo || '🙂') + '</span></div>';
  }
  function fillText(text, ch) {
    try { return ch ? CT.prompt.fill(text || '', ch, settings()) : (text || ''); } catch (e) { return text || ''; }
  }
  function rp(text) { return CT.util.formatRP(text == null ? '' : String(text)); }
  function plainPreview(text) {
    return String(text || '').replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim();
  }
  function icon(name) {
    var p = {
      back: '<path d="M15 5l-7 7 7 7"/>',
      more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
      send: '<path d="M4 12 20 4l-6 16-3-7z"/>',
      stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
      regen: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
      left: '<path d="M14 6l-6 6 6 6"/>',
      right: '<path d="M10 6l6 6-6 6"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
      trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
      edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
      copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
      note: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7M9 8h4"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
      chat: '<path d="M4 5h16v11H8l-4 4z"/>'
    }[name] || '';
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg>';
  }

  // Form submit that also works in sandboxed iframes without 'allow-forms' (there the browser
  // blocks submission before the 'submit' event fires). Submit-button clicks — including the
  // synthetic click from pressing Enter in a text field — are handled directly.
  function onSubmit(form, fn) {
    if (!form) return;
    form.addEventListener('submit', function (e) { e.preventDefault(); fn(); });
    form.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('button[type="submit"], input[type="submit"]');
      if (!b || !form.contains(b) || b.disabled) return;
      e.preventDefault();
      fn();
    });
  }

  // ---------- toast ----------
  function toast(msg, type) {
    var el = document.createElement('div');
    el.className = 'toast' + (type ? ' toast-' + type : '');
    el.setAttribute('data-testid', 'toast');
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.textContent = String(msg);
    toastRoot.appendChild(el);
    while (toastRoot.children.length > 3) toastRoot.removeChild(toastRoot.firstChild);
    requestAnimationFrame(function () { el.classList.add('show'); });
    setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 300);
    }, type === 'error' ? 4200 : 2600);
  }

  // ---------- modal / sheet ----------
  var activeModal = null;
  var modalSeq = 0;
  function closeModal() {
    if (!activeModal) return;
    var m = activeModal; activeModal = null;
    m.el.classList.remove('show');
    document.removeEventListener('keydown', m.onKey);
    setTimeout(function () { if (m.el.parentNode) m.el.parentNode.removeChild(m.el); }, 200);
    if (m.onClose) m.onClose();
  }
  function openModal(opts) {
    closeModal();
    var el = document.createElement('div');
    el.className = 'modal-backdrop' + (opts.sheet ? ' is-sheet' : '');
    el.innerHTML = '<div class="modal' + (opts.sheet ? ' sheet' : '') + '" role="dialog" aria-modal="true">' + opts.html + '</div>';
    var titleEl = el.querySelector('.modal-title');
    if (titleEl) {
      modalSeq += 1;
      titleEl.id = 'modal-title-' + modalSeq;
      el.firstChild.setAttribute('aria-labelledby', titleEl.id);
    } else if (opts.label) {
      el.firstChild.setAttribute('aria-label', opts.label);
    }
    modalRoot.appendChild(el);
    var m = { el: el, onClose: opts.onClose, onKey: function (e) { if (e.key === 'Escape') closeModal(); } };
    activeModal = m;
    document.addEventListener('keydown', m.onKey);
    el.addEventListener('click', function (e) {
      if (e.target === el) { closeModal(); return; }
      var c = e.target.closest('[data-close]');
      if (c) closeModal();
    });
    requestAnimationFrame(function () { el.classList.add('show'); });
    if (opts.onMount) opts.onMount(el.firstChild);
    return el.firstChild;
  }
  function confirmModal(title, message, okText, danger) {
    return new Promise(function (resolve) {
      var done = false;
      var box = openModal({
        html: '<h3 class="modal-title">' + esc(title) + '</h3>' +
          (message ? '<p class="modal-text">' + esc(message) + '</p>' : '') +
          '<div class="modal-actions"><button class="btn ghost" data-close>취소</button>' +
          '<button class="btn ' + (danger ? 'danger' : 'primary') + '" data-testid="modal-confirm">' + esc(okText || '확인') + '</button></div>',
        onClose: function () { if (!done) { done = true; resolve(false); } }
      });
      box.querySelector('[data-testid="modal-confirm"]').addEventListener('click', function () {
        done = true; closeModal(); resolve(true);
      });
    });
  }

  // ---------- router ----------
  function parseRoute() {
    var h = (location.hash || '').replace(/^#\/?/, '');
    var parts = h.split('/').filter(Boolean).map(function (p) { try { return decodeURIComponent(p); } catch (e) { return p; } });
    var name = parts[0] || 'home';
    var known = { home: 1, char: 1, chat: 1, chats: 1, create: 1, edit: 1, me: 1 };
    if (!known[name]) name = 'home';
    return { name: name, id: parts[1] || null };
  }

  function render() {
    var r = parseRoute();
    // leaving a chat: stop any running generation
    if (S.gen && !(r.name === 'chat' && r.id === S.gen.chatId)) {
      try { S.gen.ctrl.abort(); } catch (e) { /* ignore */ }
      S.gen = null;
    }
    if (S.bannerTimer) { clearInterval(S.bannerTimer); S.bannerTimer = null; }
    closeModal();
    S.route = r;
    if (r.name !== 'create' && r.name !== 'edit') S.draft = null;

    var tabName = { home: 'home', char: 'home', chats: 'chats', chat: 'chats', create: 'create', edit: 'me', me: 'me' }[r.name];
    $$('.tab', tabbar).forEach(function (t) { t.classList.toggle('active', t.getAttribute('data-tab') === tabName); });
    document.getElementById('app').classList.toggle('in-chat', r.name === 'chat');

    var page = document.createElement('section');
    page.className = 'page page-' + r.name;
    view.innerHTML = '';
    view.appendChild(page);
    try {
      switch (r.name) {
        case 'home': renderHome(page); break;
        case 'char': renderChar(page, r.id); break;
        case 'chat': renderChat(page, r.id); break;
        case 'chats': renderChats(page); break;
        case 'create': renderForm(page, null); break;
        case 'edit': renderForm(page, r.id); break;
        case 'me': renderMe(page); break;
      }
    } catch (err) {
      console.warn(err);
      page.innerHTML = emptyHTML('⚠️', '화면을 표시하는 중 문제가 생겼어요.', '#/home', '홈으로');
    }
    requestAnimationFrame(function () { page.classList.add('enter'); });
    if (r.name !== 'chat') view.scrollTop = 0;
  }

  function headerHTML(title, opts) {
    opts = opts || {};
    return '<header class="topbar">' +
      (opts.back ? '<button class="icon-btn" data-testid="back-btn" aria-label="뒤로">' + icon('back') + '</button>' : '') +
      '<h1 class="topbar-title">' + title + '</h1>' + (opts.right || '') + '</header>';
  }
  function emptyHTML(ico, text, href, label) {
    return '<div class="empty"><div class="empty-ico">' + esc(ico) + '</div><p>' + esc(text) + '</p>' +
      (href ? '<a class="btn primary" href="' + esc(href) + '">' + esc(label) + '</a>' : '') + '</div>';
  }
  function goBack(fallback) {
    if (history.length > 1 && S.hadNav) history.back(); else go(fallback || '#/home');
  }

  // ---------- home ----------
  function charCardHTML(c) {
    var tags = (c.tags || []).slice(0, 3).map(function (t) { return '<span class="tag">#' + esc(t) + '</span>'; }).join('');
    return '<a class="char-card" data-testid="char-card" href="#/char/' + encodeURIComponent(c.id) + '">' +
      '<div class="char-card-top">' + avatarHTML(c.avatar, 'lg') +
      '<span class="count-pill">' + icon('chat') + esc(fmtCount(c.chatCount)) + '</span></div>' +
      '<div class="char-card-body"><div class="char-name">' + esc(c.name) + '</div>' +
      '<div class="char-tagline">' + esc(c.tagline) + '</div>' +
      '<div class="tags">' + tags + '</div></div></a>';
  }

  function renderHome(page) {
    var all = [];
    try { all = CT.store.listCharacters({}) || []; } catch (e) { all = []; }
    var featured = all.filter(function (c) { return c.isPublic !== false; }).slice(0, 4);
    page.innerHTML =
      '<header class="home-head"><div class="brand"><span class="brand-mark">◆</span><span class="brand-en">CharTalk</span><span class="brand-ko">캐릭톡</span></div></header>' +
      '<div class="search"><span class="search-ico">' + icon('search') + '</span>' +
      '<input type="search" data-testid="search-input" placeholder="캐릭터, 태그, 세계관 검색" value="' + esc(S.q) + '" aria-label="캐릭터 검색" autocomplete="off"></div>' +
      '<div class="chips" role="tablist">' + CATEGORIES.map(function (c) {
        return '<button class="chip' + (S.cat === c ? ' active' : '') + '" data-testid="category-chip" data-cat="' + esc(c) + '" role="tab" aria-selected="' + (S.cat === c) + '">' + esc(c) + '</button>';
      }).join('') + '</div>' +
      (featured.length ? '<div class="banner-wrap"><div class="banner-track" id="banner-track">' + featured.map(function (c, i) {
        return '<a class="banner" href="#/char/' + encodeURIComponent(c.id) + '" style="--bbg:' + esc(safeBg(c.avatar && c.avatar.bg)) + '">' +
          '<div class="banner-text"><span class="banner-kicker">' + (i === 0 ? '오늘의 추천' : '지금 뜨는 캐릭터') + '</span>' +
          '<strong>' + esc(c.name) + '</strong><span class="banner-sub">' + esc(c.tagline) + '</span></div>' +
          avatarHTML(c.avatar, 'xl') + '</a>';
      }).join('') + '</div><div class="dots">' + featured.map(function (c, i) { return '<i class="' + (i === 0 ? 'on' : '') + '"></i>'; }).join('') + '</div></div>' : '') +
      '<div class="section-head"><h2 id="grid-title">인기 캐릭터</h2></div>' +
      '<div class="grid" id="char-grid"></div>';

    var input = $('[data-testid="search-input"]', page);
    input.addEventListener('input', function () { S.q = input.value; renderGrid(page); });
    $$('[data-testid="category-chip"]', page).forEach(function (b) {
      b.addEventListener('click', function () {
        S.cat = b.getAttribute('data-cat');
        $$('[data-testid="category-chip"]', page).forEach(function (x) {
          var on = x === b; x.classList.toggle('active', on); x.setAttribute('aria-selected', String(on));
        });
        renderGrid(page);
      });
    });
    setupBanner(page, featured.length);
    renderGrid(page);
  }

  function renderGrid(page) {
    var grid = $('#char-grid', page);
    if (!grid) return;
    var list = [];
    try {
      list = CT.store.listCharacters({ q: S.q.trim(), category: S.cat === '전체' ? '' : S.cat }) || [];
    } catch (e) { list = []; }
    var title = $('#grid-title', page);
    if (title) title.textContent = S.q.trim() ? '검색 결과 ' + list.length + '개' : (S.cat === '전체' ? '인기 캐릭터' : S.cat + ' 인기 캐릭터');
    grid.innerHTML = list.length ? list.map(charCardHTML).join('') :
      '<div class="empty small"><div class="empty-ico">🔍</div><p>조건에 맞는 캐릭터가 없어요.</p><a class="btn ghost" href="#/create">직접 만들어 보기</a></div>';
  }

  function setupBanner(page, n) {
    var track = $('#banner-track', page);
    if (!track || n < 2) return;
    var dots = $$('.dots i', page);
    var idx = 0;
    track.addEventListener('scroll', function () {
      var w = track.clientWidth || 1;
      idx = Math.round(track.scrollLeft / w);
      dots.forEach(function (d, i) { d.classList.toggle('on', i === idx); });
    }, { passive: true });
    S.bannerTimer = setInterval(function () {
      if (!document.body.contains(track)) { clearInterval(S.bannerTimer); S.bannerTimer = null; return; }
      idx = (idx + 1) % n;
      try { track.scrollTo({ left: idx * track.clientWidth, behavior: 'smooth' }); } catch (e) { track.scrollLeft = idx * track.clientWidth; }
    }, 4500);
  }

  // ---------- character detail ----------
  function renderChar(page, id) {
    var c = null;
    try { c = CT.store.getCharacter(id); } catch (e) { c = null; }
    if (!c) {
      page.innerHTML = headerHTML('캐릭터', { back: true }) + emptyHTML('🫥', '캐릭터를 찾을 수 없어요.', '#/home', '홈으로');
      bindBack(page, '#/home');
      return;
    }
    var latest = null;
    try { latest = CT.store.latestChatFor(c.id); } catch (e) { latest = null; }
    var tags = (c.tags || []).map(function (t) { return '<span class="tag">#' + esc(t) + '</span>'; }).join('');
    page.innerHTML = headerHTML('', { back: true }) +
      '<div class="detail-hero" style="--bbg:' + esc(safeBg(c.avatar && c.avatar.bg)) + '">' + avatarHTML(c.avatar, 'xxl') +
      '<h2 class="detail-name">' + esc(c.name) + '</h2>' +
      '<div class="detail-meta">@' + esc(c.creator || '익명') + ' · ' + esc(c.category || '기타') + ' · 대화 ' + esc(fmtCount(c.chatCount)) + '</div>' +
      '<p class="detail-tagline">' + esc(c.tagline) + '</p><div class="tags center">' + tags + '</div></div>' +
      '<div class="detail-actions">' +
      (latest ? '<button class="btn primary block" data-testid="continue-chat">이어서 대화</button>' +
        '<button class="btn ghost block" data-testid="start-chat">새로 대화 시작</button>'
        : '<button class="btn primary block" data-testid="start-chat">대화 시작</button>') +
      '</div>' +
      (c.description ? '<section class="card"><h3>소개</h3><p class="prewrap">' + esc(c.description) + '</p></section>' : '') +
      (c.scenario ? '<section class="card"><h3>세계관 · 상황</h3><p class="prewrap">' + esc(fillText(c.scenario, c)) + '</p></section>' : '') +
      '<section class="card"><h3>첫 인사 미리보기</h3><div class="greet-preview"><div class="bubble bubble-ai rp">' + rp(fillText(c.greeting, c)) + '</div></div></section>' +
      (c.isMine ? '<div class="detail-owner"><a class="btn ghost" data-testid="edit-char" href="#/edit/' + encodeURIComponent(c.id) + '">' + icon('edit') + ' 수정</a>' +
        '<button class="btn danger-ghost" data-testid="delete-char">' + icon('trash') + ' 삭제</button></div>' : '');

    bindBack(page, '#/home');
    var start = $('[data-testid="start-chat"]', page);
    start.addEventListener('click', function () {
      try {
        var chat = CT.store.createChat(c.id);
        go('#/chat/' + encodeURIComponent(chat.id));
      } catch (e) { toast(errMsg(e), 'error'); }
    });
    var cont = $('[data-testid="continue-chat"]', page);
    if (cont) cont.addEventListener('click', function () { go('#/chat/' + encodeURIComponent(latest.id)); });
    var del = $('[data-testid="delete-char"]', page);
    if (del) del.addEventListener('click', function () {
      confirmModal('캐릭터 삭제', '“' + c.name + '” 캐릭터를 삭제할까요? 되돌릴 수 없어요.', '삭제', true).then(function (ok) {
        if (!ok) return;
        try { CT.store.deleteCharacter(c.id); toast('캐릭터를 삭제했어요'); go('#/home'); } catch (e) { toast(errMsg(e), 'error'); }
      });
    });
  }

  function bindBack(page, fallback) {
    var b = $('[data-testid="back-btn"]', page);
    if (b) b.addEventListener('click', function () { goBack(fallback); });
  }

  // ---------- chat ----------
  function getChatSafe(id) { try { return CT.store.getChat(id); } catch (e) { return null; } }
  function getCharSafe(id) { try { return CT.store.getCharacter(id); } catch (e) { return null; } }

  function renderChat(page, chatId) {
    var chat = getChatSafe(chatId);
    if (!chat) {
      page.innerHTML = headerHTML('대화', { back: true }) + emptyHTML('💬', '대화를 찾을 수 없어요.', '#/chats', '대화 목록');
      bindBack(page, '#/chats');
      return;
    }
    if (S.error && S.error.chatId !== chatId) S.error = null;
    S.chatId = chatId;
    var c = getCharSafe(chat.charId) || { name: '알 수 없는 캐릭터', avatar: { type: 'emoji', value: '❔', bg: '#4b4f63' } };
    page.innerHTML =
      '<header class="topbar chat-top">' +
      '<button class="icon-btn" data-testid="back-btn" aria-label="뒤로">' + icon('back') + '</button>' +
      '<a class="chat-who" href="#/char/' + encodeURIComponent(chat.charId) + '">' + avatarHTML(c.avatar, 'sm') +
      '<span class="chat-who-text"><strong>' + esc(c.name) + '</strong><small id="chat-status">' + esc(c.tagline || '') + '</small></span></a>' +
      '<button class="icon-btn" data-testid="chat-menu" aria-label="대화 메뉴">' + icon('more') + '</button></header>' +
      '<div class="chat-scroll" id="chat-scroll"><div class="chat-list" id="chat-list"></div></div>' +
      '<form class="composer" id="composer" autocomplete="off">' +
      '<textarea data-testid="chat-input" id="chat-input" rows="1" placeholder="' + esc(c.name) + '에게 메시지 보내기" aria-label="메시지 입력" maxlength="4000"></textarea>' +
      '<button type="submit" class="send-btn" data-testid="send-btn" id="send-btn" aria-label="전송">' + icon('send') + '</button>' +
      '<button type="button" class="send-btn stop" data-testid="stop-btn" id="stop-btn" aria-label="중지" hidden>' + icon('stop') + '</button>' +
      '</form>';

    bindBack(page, '#/chats');
    $('[data-testid="chat-menu"]', page).addEventListener('click', function () { openChatMenu(chatId); });

    var input = $('#chat-input', page);
    var form = $('#composer', page);
    function autosize() {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 140) + 'px';
    }
    input.addEventListener('input', autosize);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        submit();
      }
    });
    onSubmit(form, submit);
    $('#stop-btn', page).addEventListener('click', function () {
      if (S.gen) { try { S.gen.ctrl.abort(); } catch (e) { /* ignore */ } }
    });
    function submit() {
      if (S.gen) return;
      var text = input.value.trim();
      if (!text) { input.focus(); return; }
      try {
        CT.chat.sendUser(chatId, text);
      } catch (e) { toast(errMsg(e), 'error'); return; }
      input.value = '';
      autosize();
      S.error = null;
      renderMessages(true);
      runGen('new');
    }

    var list = $('#chat-list', page);
    list.addEventListener('click', onMsgClick);
    list.addEventListener('contextmenu', function (e) {
      var m = e.target.closest('.msg[data-id]');
      if (!m || S.gen) return;
      e.preventDefault();
      openMsgMenu(m.getAttribute('data-id'));
    });
    bindLongPress(list);

    renderMessages(true);
    updateComposer();
    // A user message without a reply (e.g. after a reload/stop) — offer nothing automatic; user can resend via retry.
  }

  function bindLongPress(list) {
    var timer = null;
    list.addEventListener('touchstart', function (e) {
      var m = e.target.closest('.msg[data-id]');
      if (!m || e.target.closest('button')) return;
      timer = setTimeout(function () { timer = null; if (!S.gen) openMsgMenu(m.getAttribute('data-id')); }, 550);
    }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach(function (ev) {
      list.addEventListener(ev, function () { if (timer) { clearTimeout(timer); timer = null; } }, { passive: true });
    });
  }

  function currentChar() {
    var chat = getChatSafe(S.chatId);
    return chat ? getCharSafe(chat.charId) : null;
  }

  function msgText(m) {
    var v = m.variants || [];
    var i = Math.max(0, Math.min(v.length - 1, m.sel || 0));
    return v[i] == null ? '' : String(v[i]);
  }

  function assistantBubble(c, inner, opts) {
    opts = opts || {};
    return '<div class="msg msg-ai' + (opts.cls ? ' ' + opts.cls : '') + '"' + (opts.testid !== false ? ' data-testid="msg-assistant"' : '') +
      (opts.id ? ' data-id="' + esc(opts.id) + '"' : '') + '>' +
      avatarHTML(c && c.avatar, 'sm') +
      '<div class="msg-body"><div class="msg-name">' + esc(c ? c.name : '') + '</div>' + inner + '</div></div>';
  }

  function renderMessages(scrollBottom) {
    var list = document.getElementById('chat-list');
    if (!list) return;
    var chat = getChatSafe(S.chatId);
    if (!chat) return;
    var c = getCharSafe(chat.charId);
    var msgs = chat.messages || [];
    var g = (S.gen && S.gen.chatId === S.chatId) ? S.gen : null;
    if (g && g.kind === 'new') msgs = msgs.slice(0, g.base);
    var lastAiIdx = -1;
    for (var k = msgs.length - 1; k >= 0; k--) { if (msgs[k].role === 'assistant') { lastAiIdx = k; break; } }
    var lastIdx = msgs.length - 1;

    var html = '<div class="chat-intro">' + avatarHTML(c && c.avatar, 'lg') + '<strong>' + esc(c ? c.name : '') + '</strong>' +
      '<span>' + esc(c ? c.tagline : '') + '</span><small>AI가 생성한 가상의 캐릭터와의 대화예요.</small></div>';
    if (chat.summary) html += '<div class="sys-note">이전 대화는 요약되어 기억되고 있어요.</div>';

    msgs.forEach(function (m, i) {
      if (m.role === 'user') {
        var errHere = S.error && S.error.chatId === S.chatId && S.error.kind === 'new' && i === lastIdx && !g;
        html += '<div class="msg msg-me" data-testid="msg-user" data-id="' + esc(m.id) + '">' +
          '<div class="msg-body"><div class="bubble bubble-me rp">' + rp(msgText(m)) + '</div>' +
          '<div class="msg-tools right"><button class="tool" data-testid="msg-menu" data-act="menu" aria-label="메시지 메뉴">' + icon('more') + '</button></div>' +
          '</div></div>';
        if (i === lastIdx && !g && !errHere) {
          html += assistantBubble(c, '<div class="msg-tools"><button class="tool pill" data-testid="reply-btn" data-act="retry">' + icon('regen') + ' 답변 받기</button></div>',
            { cls: 'awaiting', testid: false });
        }
        if (errHere) {
          html += assistantBubble(c, '<div class="bubble bubble-ai is-error" role="alert">' + esc(S.error.text) + '</div>' +
            '<div class="msg-tools"><button class="tool pill" data-act="retry">' + icon('regen') + ' 다시 시도</button></div>',
            { cls: 'has-error', testid: false });
        }
        return;
      }
      var streaming = g && g.kind === 'regen' && g.targetId === m.id;
      var text = streaming ? g.text : fillText(msgText(m), c);
      var n = (m.variants || []).length;
      var sel = Math.max(0, Math.min(n - 1, m.sel || 0));
      var isErr = S.error && S.error.chatId === S.chatId && S.error.msgId === m.id && !g;
      var tools = '';
      if (!g) {
        if (n > 1) {
          tools += '<button class="tool" data-testid="variant-prev" data-act="prev" aria-label="이전 버전"' + (sel <= 0 ? ' disabled' : '') + '>' + icon('left') + '</button>' +
            '<span class="variant-label" data-testid="variant-label">' + (sel + 1) + '/' + n + '</span>' +
            '<button class="tool" data-testid="variant-next" data-act="next" aria-label="다음 버전"' + (sel >= n - 1 ? ' disabled' : '') + '>' + icon('right') + '</button>';
        }
        if (i === lastAiIdx && i === lastIdx && i > 0) {
          tools += '<button class="tool" data-testid="regen-btn" data-act="regen" aria-label="다시 생성">' + icon('regen') + '</button>';
        }
        tools += '<button class="tool" data-testid="msg-menu" data-act="menu" aria-label="메시지 메뉴">' + icon('more') + '</button>';
      }
      var inner = '<div class="bubble bubble-ai rp' + (isErr ? ' is-error-mark' : '') + (streaming ? ' streaming' : '') + '"' + (streaming ? ' id="stream-bubble"' : '') + '>' +
        (streaming && !text ? typingHTML() : rp(text)) + '</div>' +
        (isErr ? '<div class="msg-error" role="alert">' + esc(S.error.text) + ' <button class="tool pill" data-act="retry-regen">' + icon('regen') + ' 다시 시도</button></div>' : '') +
        '<div class="msg-tools">' + tools + '</div>';
      html += assistantBubble(c, inner, { id: m.id });
    });

    if (g && g.kind === 'new') {
      html += assistantBubble(c, '<div class="bubble bubble-ai rp streaming" id="stream-bubble">' + (g.text ? rp(g.text) : typingHTML()) + '</div>', { cls: 'pending' });
    }
    list.innerHTML = html;
    if (scrollBottom) scrollToBottom(true);
  }

  function typingHTML() { return '<span class="typing" aria-label="입력 중"><i></i><i></i><i></i></span>'; }

  function isNearBottom() {
    var sc = document.getElementById('chat-scroll');
    if (!sc) return true;
    return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 140;
  }
  function scrollToBottom(force) {
    var sc = document.getElementById('chat-scroll');
    if (!sc) return;
    if (force || isNearBottom()) sc.scrollTop = sc.scrollHeight;
  }

  function updateStreamBubble() {
    var b = document.getElementById('stream-bubble');
    if (!b || !S.gen) return;
    var stick = isNearBottom();
    b.innerHTML = S.gen.text ? rp(S.gen.text) + '<span class="caret"></span>' : typingHTML();
    if (stick) scrollToBottom(true);
  }

  function updateComposer() {
    var send = document.getElementById('send-btn');
    var stop = document.getElementById('stop-btn');
    var status = document.getElementById('chat-status');
    var busy = !!(S.gen && S.gen.chatId === S.chatId);
    if (send) send.hidden = busy;
    if (stop) stop.hidden = !busy;
    if (status) {
      var c = currentChar();
      status.textContent = busy ? '입력 중…' : (c ? (c.tagline || '') : '');
      status.classList.toggle('typing-status', busy);
    }
  }

  function runGen(kind) {
    var chatId = S.chatId;
    if (S.gen || !chatId) return;
    var chat = getChatSafe(chatId);
    if (!chat) return;
    var msgs = chat.messages || [];
    var targetId = null;
    if (kind === 'regen') {
      for (var i = msgs.length - 1; i >= 0; i--) { if (msgs[i].role === 'assistant') { targetId = msgs[i].id; break; } }
      if (!targetId) return;
    }
    var ctrl = new AbortController();
    var g = { chatId: chatId, kind: kind, ctrl: ctrl, text: '', base: msgs.length, targetId: targetId };
    S.gen = g;
    S.error = null;
    renderMessages(true);
    updateComposer();
    var fn = kind === 'regen' ? CT.chat.regenerate : CT.chat.generate;
    var p;
    try {
      p = Promise.resolve(fn.call(CT.chat, chatId, {
        signal: ctrl.signal,
        onDelta: function (full) {
          if (S.gen !== g) return;
          g.text = full == null ? '' : String(full);
          updateStreamBubble();
        }
      }));
    } catch (e) { p = Promise.reject(e); }
    p.then(function (res) {
      if (res && res.stopped) toast('답변을 중지했어요');
    }, function (err) {
      if (ctrl.signal.aborted) { toast('답변을 중지했어요'); return; }
      var text = errMsg(err);
      S.error = { chatId: chatId, kind: kind, text: text, msgId: kind === 'regen' ? targetId : null };
      if (kind === 'new') {
        // If the engine left an assistant message, mark it instead of adding a placeholder.
        var ch = getChatSafe(chatId);
        var last = ch && ch.messages && ch.messages[ch.messages.length - 1];
        if (last && last.role === 'assistant' && ch.messages.length > g.base) S.error.msgId = last.id;
      }
      toast(text, 'error');
    }).then(function () {
      if (S.gen === g) S.gen = null;
      if (S.route && S.route.name === 'chat' && S.route.id === chatId) {
        var stick = isNearBottom();
        renderMessages(stick);
        updateComposer();
      }
    });
  }

  function onMsgClick(e) {
    var btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    var act = btn.getAttribute('data-act');
    var msgEl = btn.closest('.msg');
    var id = msgEl && msgEl.getAttribute('data-id');
    if (act === 'retry') { S.error = null; runGen('new'); return; }
    if (act === 'retry-regen') { S.error = null; runGen('regen'); return; }
    if (S.gen) return;
    if (act === 'regen') { runGen('regen'); return; }
    if (act === 'menu' && id) { openMsgMenu(id); return; }
    if ((act === 'prev' || act === 'next') && id) {
      var chat = getChatSafe(S.chatId);
      var m = chat && (chat.messages || []).filter(function (x) { return x.id === id; })[0];
      if (!m) return;
      var n = (m.variants || []).length;
      var idx = (m.sel || 0) + (act === 'prev' ? -1 : 1);
      if (idx < 0 || idx >= n) return;
      try { CT.chat.selectVariant(S.chatId, id, idx); } catch (err) { toast(errMsg(err), 'error'); }
      S.error = null;
      var stick = isNearBottom();
      renderMessages(stick);
    }
  }

  function findMsg(id) {
    var chat = getChatSafe(S.chatId);
    if (!chat) return null;
    return (chat.messages || []).filter(function (x) { return x.id === id; })[0] || null;
  }

  function openMsgMenu(id) {
    var m = findMsg(id);
    if (!m) return;
    var sheet = openModal({
      sheet: true,
      label: '메시지 메뉴',
      html: '<div class="sheet-handle"></div><div class="sheet-preview">' + esc(plainPreview(msgText(m)).slice(0, 80)) + '</div>' +
        '<button class="sheet-item" data-testid="menu-edit">' + icon('edit') + '<span>수정</span></button>' +
        '<button class="sheet-item" data-testid="menu-copy">' + icon('copy') + '<span>복사</span></button>' +
        '<button class="sheet-item danger" data-testid="menu-delete">' + icon('trash') + '<span>여기서부터 삭제</span></button>' +
        '<button class="sheet-item muted" data-close>닫기</button>'
    });
    $('[data-testid="menu-edit"]', sheet).addEventListener('click', function () { closeModal(); openEditMsg(id); });
    $('[data-testid="menu-copy"]', sheet).addEventListener('click', function () {
      closeModal();
      var c = currentChar();
      var text = m.role === 'assistant' ? fillText(msgText(m), c) : msgText(m);
      copyText(text).then(function () { toast('메시지를 복사했어요'); }, function () {
        showTextModal('메시지 복사', '이 환경에서는 자동 복사가 막혀 있어요. 아래 내용을 직접 선택해 복사하세요.', text);
      });
    });
    $('[data-testid="menu-delete"]', sheet).addEventListener('click', function () {
      confirmModal('메시지 삭제', '이 메시지와 그 이후의 모든 메시지가 삭제돼요.', '삭제', true).then(function (ok) {
        if (!ok) return;
        try { CT.chat.rewindFrom(S.chatId, id); S.error = null; toast('메시지를 삭제했어요'); } catch (e) { toast(errMsg(e), 'error'); }
        renderMessages(false);
      });
    });
  }

  function openEditMsg(id) {
    var m = findMsg(id);
    if (!m) return;
    var box = openModal({
      html: '<h3 class="modal-title">메시지 수정</h3>' +
        '<textarea class="field-input tall" data-testid="edit-input" maxlength="8000" aria-label="메시지 내용"></textarea>' +
        '<div class="modal-actions"><button class="btn ghost" data-close>취소</button><button class="btn primary" data-testid="edit-save">저장</button></div>'
    });
    var ta = $('textarea', box);
    ta.value = msgText(m);
    setTimeout(function () { try { ta.focus(); } catch (e) { /* ignore */ } }, 50);
    $('[data-testid="edit-save"]', box).addEventListener('click', function () {
      var v = ta.value.trim();
      if (!v) { toast('내용을 입력해 주세요', 'error'); return; }
      try { CT.chat.editMessage(S.chatId, id, v); toast('수정했어요'); } catch (e) { toast(errMsg(e), 'error'); }
      closeModal();
      renderMessages(false);
    });
  }

  function openChatMenu(chatId) {
    var chat = getChatSafe(chatId);
    if (!chat) return;
    var sheet = openModal({
      sheet: true,
      label: '대화 메뉴',
      html: '<div class="sheet-handle"></div>' +
        '<button class="sheet-item" data-testid="new-chat">' + icon('plus') + '<span>새 대화 시작</span></button>' +
        '<button class="sheet-item" data-testid="memory-btn">' + icon('note') + '<span>대화 메모 (장기 기억)</span></button>' +
        '<button class="sheet-item" data-testid="char-info">' + icon('info') + '<span>캐릭터 정보</span></button>' +
        '<button class="sheet-item muted" data-close>닫기</button>'
    });
    $('[data-testid="new-chat"]', sheet).addEventListener('click', function () {
      closeModal();
      if (S.gen) { try { S.gen.ctrl.abort(); } catch (e) { /* ignore */ } }
      try {
        var nc = CT.store.createChat(chat.charId);
        toast('새 대화를 시작했어요');
        go('#/chat/' + encodeURIComponent(nc.id));
      } catch (e) { toast(errMsg(e), 'error'); }
    });
    $('[data-testid="memory-btn"]', sheet).addEventListener('click', function () { closeModal(); openMemory(chatId); });
    $('[data-testid="char-info"]', sheet).addEventListener('click', function () { closeModal(); go('#/char/' + encodeURIComponent(chat.charId)); });
  }

  function openMemory(chatId) {
    var chat = getChatSafe(chatId);
    if (!chat) return;
    var box = openModal({
      html: '<h3 class="modal-title">대화 메모</h3>' +
        '<p class="modal-text">캐릭터가 이 대화에서 항상 기억할 내용을 적어 두세요. (예: 우리는 어릴 적 친구, 내 고양이 이름은 보리)</p>' +
        '<textarea class="field-input tall" data-testid="memory-input" maxlength="4000" placeholder="장기 기억 메모" aria-label="대화 메모"></textarea>' +
        (chat.summary ? '<details class="summary-box"><summary>자동 요약 보기</summary><p class="prewrap">' + esc(chat.summary) + '</p></details>' : '') +
        '<div class="modal-actions"><button class="btn ghost" data-close>취소</button><button class="btn primary" data-testid="memory-save">저장</button></div>'
    });
    var ta = $('[data-testid="memory-input"]', box);
    ta.value = chat.memory || '';
    $('[data-testid="memory-save"]', box).addEventListener('click', function () {
      var fresh = getChatSafe(chatId);
      if (!fresh) { closeModal(); return; }
      fresh.memory = ta.value;
      try { CT.store.saveChat(fresh); toast('메모를 저장했어요'); } catch (e) { toast(errMsg(e), 'error'); }
      closeModal();
    });
  }

  // Permissions-policy check (sandboxed / cross-origin iframes usually block clipboard & downloads).
  function policyAllows(feature) {
    try {
      var pol = document.permissionsPolicy || document.featurePolicy;
      if (pol && typeof pol.allowsFeature === 'function') return !!pol.allowsFeature(feature);
    } catch (e) { /* ignore */ }
    return true;
  }
  function isEmbedded() {
    try { return window.top !== window.self; } catch (e) { return true; }
  }
  function showTextModal(title, message, text) {
    var box = openModal({
      html: '<h3 class="modal-title">' + esc(title) + '</h3><p class="modal-text">' + esc(message) + '</p>' +
        '<textarea class="field-input tall" data-testid="export-text" readonly aria-label="' + esc(title) + ' 내용"></textarea>' +
        '<div class="modal-actions"><button class="btn primary" data-close>닫기</button></div>'
    });
    var ta = $('textarea', box);
    ta.value = text;
    setTimeout(function () { try { ta.focus(); ta.select(); } catch (e) { /* ignore */ } }, 50);
    return box;
  }
  function copyText(text) {
    return new Promise(function (resolve, reject) {
      function fallback() {
        try {
          var ta = document.createElement('textarea');
          ta.value = text; ta.setAttribute('readonly', '');
          ta.style.position = 'fixed'; ta.style.opacity = '0'; ta.style.left = '-9999px';
          document.body.appendChild(ta); ta.select();
          var ok = document.execCommand('copy');
          document.body.removeChild(ta);
          ok ? resolve() : reject(new Error('copy failed'));
        } catch (e) { reject(e); }
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText && policyAllows('clipboard-write')) {
          navigator.clipboard.writeText(text).then(resolve, fallback);
        } else fallback();
      } catch (e) { fallback(); }
    });
  }

  // ---------- chats list ----------
  function renderChats(page) {
    var chats = [];
    try { chats = CT.store.listChats() || []; } catch (e) { chats = []; }
    var items = chats.map(function (ch) {
      var c = getCharSafe(ch.charId);
      var msgs = ch.messages || [];
      var last = msgs[msgs.length - 1];
      var prev = last ? (last.role === 'user' ? '나: ' : '') + plainPreview(last.role === 'assistant' ? fillText(msgText(last), c) : msgText(last)) : '대화를 시작해 보세요';
      return '<div class="chat-item" data-testid="chat-list-item" data-id="' + esc(ch.id) + '">' +
        '<a class="chat-item-main" href="#/chat/' + encodeURIComponent(ch.id) + '">' + avatarHTML(c && c.avatar, 'md') +
        '<div class="chat-item-text"><div class="chat-item-row"><strong>' + esc(c ? c.name : (ch.title || '삭제된 캐릭터')) + '</strong>' +
        '<time>' + esc(timeAgo(ch.updatedAt)) + '</time></div>' +
        '<p>' + esc(prev.slice(0, 90)) + '</p></div></a>' +
        '<button class="icon-btn subtle" data-act="del" aria-label="대화 삭제">' + icon('trash') + '</button></div>';
    }).join('');
    page.innerHTML = headerHTML('채팅') +
      (chats.length ? '<div class="chat-items">' + items + '</div>' : emptyHTML('💬', '아직 나눈 대화가 없어요. 마음에 드는 캐릭터를 찾아 말을 걸어 보세요!', '#/home', '캐릭터 둘러보기'));
    $$('[data-act="del"]', page).forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.closest('.chat-item').getAttribute('data-id');
        confirmModal('대화 삭제', '이 대화를 삭제할까요? 되돌릴 수 없어요.', '삭제', true).then(function (ok) {
          if (!ok) return;
          try { CT.store.deleteChat(id); toast('대화를 삭제했어요'); } catch (e) { toast(errMsg(e), 'error'); }
          if (S.route && S.route.name === 'chats') render();
        });
      });
    });
  }

  // ---------- create / edit ----------
  function blankDraft() {
    return {
      name: '', avatar: { type: 'emoji', value: EMOJIS[0], bg: COLORS[0] }, tagline: '', description: '',
      personality: '', scenario: '', greeting: '', examples: '', category: '일상', tags: '', isPublic: true
    };
  }

  function renderForm(page, editId) {
    var orig = null;
    if (editId) {
      orig = getCharSafe(editId);
      if (!orig || !orig.isMine) {
        page.innerHTML = headerHTML('캐릭터 수정', { back: true }) + emptyHTML('🔒', '수정할 수 있는 캐릭터가 아니에요.', '#/home', '홈으로');
        bindBack(page, '#/home');
        return;
      }
    }
    var d = S.draft && S.draft._for === (editId || '') ? S.draft : null;
    if (!d) {
      d = orig ? {
        name: orig.name || '', avatar: Object.assign({ type: 'emoji', value: '🙂', bg: COLORS[0] }, orig.avatar || {}),
        tagline: orig.tagline || '', description: orig.description || '', personality: orig.personality || '',
        scenario: orig.scenario || '', greeting: orig.greeting || '', examples: orig.examples || '',
        category: orig.category || '일상', tags: (orig.tags || []).join(', '), isPublic: orig.isPublic !== false
      } : blankDraft();
      d._for = editId || '';
      S.draft = d;
    }

    function field(key, label, opts) {
      opts = opts || {};
      var tid = opts.testid ? ' data-testid="' + opts.testid + '"' : '';
      var req = opts.req ? '<em class="req">*</em>' : '';
      var ctl = opts.area
        ? '<textarea class="field-input' + (opts.tall ? ' tall' : '') + '" name="' + key + '" id="f-' + key + '"' + tid + ' maxlength="' + (opts.max || 2000) + '" placeholder="' + esc(opts.ph || '') + '">' + esc(d[key]) + '</textarea>'
        : '<input class="field-input" name="' + key + '" id="f-' + key + '"' + tid + ' maxlength="' + (opts.max || 60) + '" placeholder="' + esc(opts.ph || '') + '" value="' + esc(d[key]) + '">';
      return '<label class="field" for="f-' + key + '"><span class="field-label">' + label + req + '</span>' + ctl +
        (opts.hint ? '<span class="field-hint">' + opts.hint + '</span>' : '') + '</label>';
    }

    page.innerHTML = headerHTML(editId ? '캐릭터 수정' : '캐릭터 만들기', { back: !!editId }) +
      '<form class="create-form" data-testid="create-form" novalidate>' +
      '<section class="card preview-card"><h3>미리보기</h3><div id="char-preview"></div></section>' +
      '<section class="card"><h3>아바타</h3>' +
      '<div class="avatar-edit"><div id="avatar-current"></div><div class="avatar-pick">' +
      '<div class="emoji-grid">' + EMOJIS.map(function (e) { return '<button type="button" class="emoji-opt" data-emoji="' + esc(e) + '">' + esc(e) + '</button>'; }).join('') + '</div>' +
      '<div class="color-row">' + COLORS.map(function (c) { return '<button type="button" class="color-opt" data-color="' + esc(c) + '" style="background:' + esc(c) + '" aria-label="배경색 ' + esc(c) + '"></button>'; }).join('') + '</div>' +
      '<label class="btn ghost small upload-btn">이미지 업로드<input type="file" accept="image/*" id="avatar-file" hidden></label>' +
      '</div></div></section>' +
      '<section class="card">' +
      field('name', '이름', { req: 1, testid: 'field-name', ph: '예) 달빛 서점의 루아', max: 30 }) +
      field('tagline', '한줄소개', { req: 1, testid: 'field-tagline', ph: '캐릭터를 한 문장으로', max: 60 }) +
      '<label class="field" for="f-category"><span class="field-label">카테고리</span><select class="field-input" id="f-category" name="category" data-testid="field-category">' +
      CATEGORIES.slice(1).map(function (c) { return '<option value="' + esc(c) + '"' + (d.category === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      field('tags', '태그', { testid: 'field-tags', ph: '쉼표로 구분 (예: 다정함, 학교, 비밀)', max: 120 }) +
      '</section><section class="card">' +
      field('description', '상세 설명', { area: 1, ph: '외모, 배경, 관계 등', max: 3000 }) +
      field('personality', '성격 · 말투', { area: 1, testid: 'field-personality', ph: '예) 장난기 많고 반말을 쓴다. 문장 끝에 "~지롱"을 붙인다.', max: 2000 }) +
      field('scenario', '세계관 · 상황', { area: 1, testid: 'field-scenario', ph: '대화가 시작되는 장소와 상황', max: 2000 }) +
      field('greeting', '첫 인사', { req: 1, area: 1, tall: 1, testid: 'field-greeting', ph: '*문을 열며* "어서 와, {{user}}!"', max: 2000, hint: '*행동*은 기울임으로 표시돼요. {{user}}는 내 닉네임, {{char}}는 캐릭터 이름으로 바뀌어요.' }) +
      field('examples', '예시 대화', { area: 1, ph: '{{user}}: 안녕?\n{{char}}: *손을 흔들며* "안녕!"', max: 3000 }) +
      '<label class="switch-row"><span><strong>공개</strong><small>홈 탐색에 노출돼요</small></span><input type="checkbox" id="f-public"' + (d.isPublic ? ' checked' : '') + '><i class="switch"></i></label>' +
      '</section>' +
      '<div class="form-actions"><button type="submit" class="btn primary block" data-testid="save-char">' + (editId ? '수정 저장' : '캐릭터 저장') + '</button></div>' +
      '</form>';

    bindBack(page, editId ? '#/char/' + encodeURIComponent(editId) : '#/home');
    var form = $('form', page);

    function paintAvatar() {
      $('#avatar-current', page).innerHTML = avatarHTML(d.avatar, 'xl');
      $$('.emoji-opt', page).forEach(function (b) { b.classList.toggle('on', d.avatar.type === 'emoji' && b.getAttribute('data-emoji') === d.avatar.value); });
      $$('.color-opt', page).forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-color') === d.avatar.bg); });
    }
    function paintPreview() {
      var tags = splitTags(d.tags);
      var fake = { name: d.name || '이름', tagline: d.tagline || '한줄소개', avatar: d.avatar, tags: tags };
      var greet = d.greeting ? fillText(d.greeting, { name: d.name || '캐릭터', avatar: d.avatar }) : '';
      $('#char-preview', page).innerHTML =
        '<div class="pv-row">' + avatarHTML(fake.avatar, 'lg') + '<div><div class="char-name">' + esc(fake.name) + '</div>' +
        '<div class="char-tagline">' + esc(fake.tagline) + '</div><div class="tags">' +
        tags.slice(0, 4).map(function (t) { return '<span class="tag">#' + esc(t) + '</span>'; }).join('') + '</div></div></div>' +
        (greet ? '<div class="bubble bubble-ai rp pv-greet">' + rp(greet) + '</div>' : '');
    }
    paintAvatar(); paintPreview();

    form.addEventListener('input', function (e) {
      var t = e.target;
      if (t.name && Object.prototype.hasOwnProperty.call(d, t.name)) { d[t.name] = t.value; paintPreview(); }
      if (t.id === 'f-public') d.isPublic = t.checked;
    });
    form.addEventListener('change', function (e) {
      if (e.target.id === 'f-category') d.category = e.target.value;
      if (e.target.id === 'f-public') d.isPublic = e.target.checked;
    });
    $$('.emoji-opt', page).forEach(function (b) {
      b.addEventListener('click', function () { d.avatar = { type: 'emoji', value: b.getAttribute('data-emoji'), bg: d.avatar.bg || COLORS[0] }; paintAvatar(); paintPreview(); });
    });
    $$('.color-opt', page).forEach(function (b) {
      b.addEventListener('click', function () { d.avatar = Object.assign({}, d.avatar, { bg: b.getAttribute('data-color') }); paintAvatar(); paintPreview(); });
    });
    $('#avatar-file', page).addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      if (!/^image\//.test(f.type)) { toast('이미지 파일만 올릴 수 있어요', 'error'); return; }
      Promise.resolve(CT.util.resizeImage(f, 256)).then(function (url) {
        if (!isSafeImage(url)) throw new Error('이미지를 처리하지 못했어요');
        d.avatar = { type: 'image', value: url, bg: d.avatar.bg || COLORS[0] };
        paintAvatar(); paintPreview();
      }).catch(function (err) { toast(errMsg(err), 'error'); });
      e.target.value = '';
    });

    onSubmit(form, function () {
      var missing = [];
      if (!d.name.trim()) missing.push(['name', '이름']);
      if (!d.tagline.trim()) missing.push(['tagline', '한줄소개']);
      if (!d.greeting.trim()) missing.push(['greeting', '첫 인사']);
      $$('.field-input', form).forEach(function (x) { x.classList.remove('invalid'); });
      if (missing.length) {
        missing.forEach(function (m) { var el = $('#f-' + m[0], form); if (el) el.classList.add('invalid'); });
        var first = $('#f-' + missing[0][0], form);
        if (first) { try { first.focus(); first.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (x) { /* ignore */ } }
        toast(missing.map(function (m) { return m[1]; }).join(', ') + '을(를) 입력해 주세요', 'error');
        return;
      }
      var s = settings();
      var payload = {
        name: d.name.trim(), avatar: d.avatar, tagline: d.tagline.trim(), description: d.description.trim(),
        personality: d.personality.trim(), scenario: d.scenario.trim(), greeting: d.greeting.trim(),
        examples: d.examples.trim(), category: d.category, tags: splitTags(d.tags), isPublic: !!d.isPublic
      };
      if (orig) { payload = Object.assign({}, orig, payload); }
      else { payload.creator = (s.persona && s.persona.name) || '나'; }
      try {
        var saved = CT.store.saveCharacter(payload);
        S.draft = null;
        toast(orig ? '캐릭터를 수정했어요' : '캐릭터를 만들었어요!');
        replaceHash('#/char/' + encodeURIComponent(saved.id));
      } catch (err) { toast(errMsg(err), 'error'); }
    });
  }

  function splitTags(s) {
    var seen = {};
    return String(s || '').split(/[,，#]/).map(function (t) { return t.trim(); }).filter(function (t) {
      if (!t || seen[t]) return false; seen[t] = 1; return true;
    }).slice(0, 10);
  }

  // ---------- me ----------
  function maskKey(k) {
    k = String(k || '');
    if (!k) return '';
    if (k.length <= 10) return '••••••';
    return k.slice(0, 7) + '••••••' + k.slice(-4);
  }

  var MODE_LABEL = { server: '서버 AI 모드', claude: 'Claude API 모드 (내 키)', offline: '오프라인 데모 모드' };
  function renderMe(page) {
    var s = settings();
    var srv = CT.server && CT.server.info();
    var persona = s.persona || {};
    var mine = [];
    try { mine = (CT.store.listCharacters({}) || []).filter(function (c) { return c.isMine; }); } catch (e) { mine = []; }
    function opt(v, label, cur) { return '<option value="' + esc(v) + '"' + (cur === v ? ' selected' : '') + '>' + esc(label) + '</option>'; }

    page.innerHTML = headerHTML('마이') +
      '<section class="card profile-card"><div class="profile-av">' + esc((persona.name || '나').slice(0, 1)) + '</div>' +
      '<div><strong>' + esc(persona.name || '이름 없는 여행자') + '</strong><small>' + esc(MODE_LABEL[s.mode] || MODE_LABEL.offline) + '</small></div></section>' +
      '<form id="settings-form" novalidate>' +
      '<section class="card"><h3>나의 페르소나</h3>' +
      '<label class="field"><span class="field-label">닉네임</span><input class="field-input" data-testid="persona-name" id="persona-name" maxlength="20" placeholder="캐릭터가 부를 이름" value="' + esc(persona.name || '') + '"></label>' +
      '<label class="field"><span class="field-label">자기소개</span><textarea class="field-input" data-testid="persona-bio" id="persona-bio" maxlength="1000" placeholder="예) 20대 대학생, 고양이를 좋아함">' + esc(persona.bio || '') + '</textarea>' +
      '<span class="field-hint">대화에서 {{user}}의 설정으로 사용돼요.</span></label></section>' +
      '<section class="card"><h3>AI 설정</h3>' +
      '<label class="field"><span class="field-label">모드</span><select class="field-input" data-testid="mode-select" id="mode-select">' +
      (srv && srv.ai ? opt('server', '서버 AI (키 없이 바로 사용 · 추천)', s.mode)
        : s.mode === 'server' ? opt('server', '서버 AI (연결 확인 중…)', s.mode) : '') +
      opt('claude', '내 Claude API 키 사용', s.mode) + opt('offline', '오프라인 데모 (AI 없이 규칙 기반)', s.mode || 'offline') + '</select>' +
      '<span class="field-hint">' + (srv && srv.ai ? '서버 AI 모드는 실제 AI(Claude)가 답해요. API 키가 필요 없어요.' : '실제 AI 답변을 받으려면 Claude API 키가 필요해요. 오프라인 데모는 미리 만든 문장으로만 답해요.') + '</span></label>' +
      '<div id="claude-opts"' + (s.mode === 'offline' ? ' class="dim"' : '') + '>' +
      '<label class="field" id="key-field"' + (s.mode === 'claude' ? '' : ' hidden') + '><span class="field-label">API 키</span><input class="field-input" type="password" data-testid="apikey-input" id="apikey-input" autocomplete="off" spellcheck="false" placeholder="' +
      esc(s.apiKey ? '저장됨: ' + maskKey(s.apiKey) : 'sk-ant-...') + '">' +
      '<span class="field-hint warn">⚠️ API 키는 이 브라우저의 localStorage에 저장돼요. 공용 기기에서는 사용하지 마세요.' +
      (s.apiKey ? ' <button type="button" class="link-btn" id="clear-key">키 삭제</button>' : '') + '</span></label>' +
      '<label class="field"><span class="field-label">모델</span><select class="field-input" data-testid="model-select" id="model-select">' +
      MODELS.map(function (m) { return opt(m[0], m[1], s.model || 'claude-opus-5-5'); }).join('') + '</select></label>' +
      '<div class="two-col"><label class="field"><span class="field-label">답변 길이</span><select class="field-input" data-testid="length-select" id="length-select">' +
      opt('short', '짧게', s.length || 'normal') + opt('normal', '보통', s.length || 'normal') + opt('long', '길게', s.length || 'normal') + '</select></label>' +
      '<label class="field"><span class="field-label">사고 깊이(effort)</span><select class="field-input" data-testid="effort-select" id="effort-select">' +
      opt('low', '낮음 (빠름)', s.effort || 'low') + opt('medium', '보통', s.effort || 'low') + opt('high', '높음', s.effort || 'low') + '</select></label></div>' +
      '</div>' +
      '<button type="submit" class="btn primary block" data-testid="settings-save">설정 저장</button></section></form>' +
      '<section class="card"><div class="card-head"><h3>내 캐릭터</h3><a class="link-btn" href="#/create">+ 새로 만들기</a></div>' +
      (mine.length ? '<div class="mine-list">' + mine.map(function (c) {
        return '<a class="mine-item" data-testid="my-char-item" href="#/char/' + encodeURIComponent(c.id) + '">' + avatarHTML(c.avatar, 'sm') +
          '<span><strong>' + esc(c.name) + '</strong><small>' + esc(c.tagline) + '</small></span>' +
          (c.isPublic === false ? '<em class="badge">비공개</em>' : '') + '</a>';
      }).join('') + '</div>' : '<p class="muted">아직 만든 캐릭터가 없어요.</p>') + '</section>' +
      '<section class="card"><h3>데이터</h3><div class="data-actions">' +
      '<button type="button" class="btn ghost" data-testid="export-btn">내보내기</button>' +
      '<label class="btn ghost">가져오기<input type="file" accept="application/json,.json" data-testid="import-input" hidden></label>' +
      '<button type="button" class="btn danger-ghost" data-testid="reset-btn">초기화</button></div>' +
      '<p class="field-hint">모든 데이터는 이 기기에만 저장돼요.</p></section>' +
      '<p class="footnote">CharTalk 캐릭톡 · 모든 캐릭터는 가상의 인물이며 AI가 생성한 응답은 사실과 다를 수 있어요.</p>';

    var modeSel = $('#mode-select', page);
    var form = $('#settings-form', page);
    form.addEventListener('input', function () { form.dataset.dirty = '1'; });
    form.addEventListener('change', function () { form.dataset.dirty = '1'; });
    modeSel.addEventListener('change', function () {
      form.dataset.modeTouched = '1';
      $('#claude-opts', page).classList.toggle('dim', modeSel.value === 'offline');
      $('#key-field', page).hidden = modeSel.value !== 'claude';
    });
    var clearKey = $('#clear-key', page);
    if (clearKey) clearKey.addEventListener('click', function () {
      try { CT.store.saveSettings({ apiKey: '' }); toast('API 키를 삭제했어요'); render(); } catch (e) { toast(errMsg(e), 'error'); }
    });
    onSubmit($('#settings-form', page), function () {
      var keyIn = $('#apikey-input', page).value.trim();
      var cur = settings();
      var patch = {
        persona: { name: $('#persona-name', page).value.trim(), bio: $('#persona-bio', page).value.trim() },
        mode: modeSel.value,
        model: $('#model-select', page).value,
        length: $('#length-select', page).value,
        effort: $('#effort-select', page).value
      };
      if (keyIn) patch.apiKey = keyIn;
      // 모드를 실제로 바꿨을 때만 '직접 고름'으로 기억한다(닉네임만 저장해도 고정되지 않게).
      if (patch.mode !== cur.mode) { patch.modeChosen = true; patch.serverDowngraded = false; }
      try {
        CT.store.saveSettings(patch);
        var finalKey = keyIn || cur.apiKey;
        if (patch.mode === 'claude' && !finalKey) toast('Claude 모드를 쓰려면 API 키가 필요해요', 'error');
        else toast('설정을 저장했어요');
        render();
      } catch (err) { toast(errMsg(err), 'error'); }
    });

    $('[data-testid="export-btn"]', page).addEventListener('click', function () {
      var json;
      try { json = CT.store.exportAll(); } catch (e) { toast(errMsg(e), 'error'); return; }
      var ok = false;
      // Sandboxed viewers (no persistent storage, or embedded in another page) often block
      // downloads silently — always offer the copyable text there too.
      var limited = !(CT.storage && CT.storage.persistent) || isEmbedded();
      try {
        var blob = new Blob([json], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = 'chartalk-backup-' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
        ok = true;
      } catch (e) { ok = false; }
      if (ok && !limited) toast('백업 파일을 내려받았어요');
      else {
        showTextModal('데이터 내보내기',
          (ok ? '이 환경에서는 파일 다운로드가 막혀 있을 수 있어요. ' : '') + '아래 내용을 복사해 .json 파일로 보관하세요.', json);
      }
    });
    $('[data-testid="import-input"]', page).addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        confirmModal('데이터 가져오기', '현재 데이터가 파일 내용으로 바뀔 수 있어요. 계속할까요?', '가져오기').then(function (ok) {
          if (!ok) return;
          try { CT.store.importAll(String(reader.result || '')); toast('데이터를 가져왔어요'); render(); }
          catch (err) { toast('가져오기 실패: ' + errMsg(err), 'error'); }
        });
      };
      reader.onerror = function () { toast('파일을 읽지 못했어요', 'error'); };
      reader.readAsText(f);
    });
    $('[data-testid="reset-btn"]', page).addEventListener('click', function () {
      confirmModal('데이터 초기화', '내 캐릭터, 대화, 설정이 모두 삭제되고 처음 상태로 돌아가요.', '초기화', true).then(function (ok) {
        if (!ok) return;
        try { CT.store.resetAll(); S.q = ''; S.cat = '전체'; S.error = null; toast('초기화했어요'); go('#/home'); }
        catch (err) { toast(errMsg(err), 'error'); }
      });
    });
  }

  // ---------- boot ----------
  window.addEventListener('hashchange', function () { S.hadNav = true; render(); });
  // In-app links are fragment-only (href="#/..."). Inside a srcdoc iframe the document's base URL
  // is the parent page's URL, so letting the browser follow them would navigate the whole frame
  // away to the host page. Route them ourselves instead.
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest && e.target.closest('a[href^="#"]');
    if (!a) return;
    var href = a.getAttribute('href');
    if (!href || href === '#') return;
    e.preventDefault();
    go(href);
  });
  try {
    CT.events.on('change', function () {
      if (S.route && S.route.name === 'chats' && !activeModal) render();
    });
  } catch (e) { /* events optional */ }
  window.addEventListener('error', function (e) {
    if (e && e.message && /ResizeObserver/.test(e.message)) return;
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    if (r && r.name === 'AbortError') { e.preventDefault(); return; }
    console.warn('unhandled', r);
    e.preventDefault();
    toast(errMsg(r), 'error');
  });

  if (!location.hash || location.hash === '#' || location.hash === '#/') {
    try { history.replaceState(null, '', location.href.split('#')[0] + '#/home'); } catch (e) { location.hash = '#/home'; }
  }
  render();
  // 같은 출처의 CharTalk 서버가 있으면 AI 모드를 켠다(정적 호스팅이면 조용히 오프라인 유지).
  function runDetect() {
    if (!(CT.server && CT.server.detect) || CT.server.info()) return;
    CT.server.detect().then(function (info) {
      if (!(info && info.ai && S.route && S.route.name === 'me' && !activeModal)) return;
      var form = document.getElementById('settings-form');
      if (form && form.dataset.dirty) {
        // 사용자가 입력 중이면 화면을 다시 그리지 않고 모드 선택지만 갱신한다.
        var sel = document.getElementById('mode-select');
        var cur = sel && sel.querySelector('option[value="server"]');
        if (sel && !cur) {
          var o = document.createElement('option');
          o.value = 'server'; o.textContent = '서버 AI (키 없이 바로 사용 · 추천)';
          sel.insertBefore(o, sel.firstChild);
        } else if (cur) cur.textContent = '서버 AI (키 없이 바로 사용 · 추천)';
        if (sel && !form.dataset.modeTouched) {
          sel.value = CT.store.getSettings().mode;
          var co = document.getElementById('claude-opts'), kf = document.getElementById('key-field');
          if (co) co.classList.toggle('dim', sel.value === 'offline');
          if (kf) kf.hidden = sel.value !== 'claude';
        }
        return;
      }
      render();
    }).catch(function () { /* ignore */ });
  }
  runDetect();
  // 첫 확인이 연결 실패였다면(서버 재시작 중 등) 마이 화면에 들어오거나 온라인이 될 때 다시 확인한다.
  window.addEventListener('hashchange', function () { if (/^#\/me/.test(location.hash)) runDetect(); });
  window.addEventListener('online', runDetect);
})();
