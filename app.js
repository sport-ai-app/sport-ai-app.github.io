(() => {
  'use strict';

  const STORAGE_KEYS = {
    SETTINGS: 'sportai_settings_v1',
    CHATS: 'sportai_chats_v1',
    ACTIVE_CHAT: 'sportai_active_chat_v1'
  };

  const SYSTEM_PRESETS = {
    sport:
      'Ты — Sport AI, умный и лаконичный локальный ассистент. Отвечай на русском языке чётко, по делу и без лишней воды.',
    general:
      'Ты — полезный и точный ИИ-ассистент. Отвечай на русском языке, если пользователь не просит другой язык.',
    coder:
      'Ты — опытный инженер-программист. Пиши чистый рабочий код с краткими понятными пояснениями на русском языке.'
  };

  const DEFAULT_SETTINGS = {
    apiUrl: 'http://localhost:1234/v1',
    apiKey: 'lm-studio',
    model: '',
    preset: 'sport',
    systemPrompt: SYSTEM_PRESETS.sport,
    temperature: 0.7,
    maxTokens: 4096,
    webSearchEnabled: false,
    searchProvider: 'auto',
    tavilyApiKey: ''
  };

  const SEARCH_BRIDGE_URL = 'http://localhost:1235';

  const $ = (id) => document.getElementById(id);
  const el = {
    appShell: document.querySelector('.app-shell'),
    sidebar: $('sidebar'),
    sidebarBackdrop: $('sidebarBackdrop'),
    openSidebarBtn: $('openSidebarBtn'),
    closeSidebarBtn: $('closeSidebarBtn'),
    toggleSidebarDesktopBtn: $('toggleSidebarDesktopBtn'),
    newChatBtn: $('newChatBtn'),
    quickRefreshBtn: $('quickRefreshBtn'),
    chatList: $('chatList'),
    chatCountLabel: $('chatCountLabel'),
    chatHeaderTitle: $('chatHeaderTitle'),
    openSettingsBtn: $('openSettingsBtn'),
    modelSelect: $('modelSelect'),
    webSearchToggle: $('webSearchToggle'),
    presetSelect: $('presetSelect'),
    statusPill: $('statusPill'),
    statusText: $('statusText'),
    exportChatBtn: $('exportChatBtn'),
    offlineBanner: $('offlineBanner'),
    offlineBannerHint: $('offlineBannerHint'),
    bannerRetryBtn: $('bannerRetryBtn'),
    bannerSettingsBtn: $('bannerSettingsBtn'),
    messagesContainer: $('messagesContainer'),
    welcomeScreen: $('welcomeScreen'),
    messagesList: $('messagesList'),
    attachmentsPreview: $('attachmentsPreview'),
    imageInput: $('imageInput'),
    attachBtn: $('attachBtn'),
    messageInput: $('messageInput'),
    sendBtn: $('sendBtn'),
    sendIcon: $('sendIcon'),
    stopIcon: $('stopIcon'),
    settingsModal: $('settingsModal'),
    closeSettingsBtn: $('closeSettingsBtn'),
    cancelSettingsBtn: $('cancelSettingsBtn'),
    saveSettingsBtn: $('saveSettingsBtn'),
    clearAllChatsBtn: $('clearAllChatsBtn'),
    apiUrlInput: $('apiUrlInput'),
    apiKeyInput: $('apiKeyInput'),
    systemPromptInput: $('systemPromptInput'),
    searchProviderSelect: $('searchProviderSelect'),
    tavilyKeyInput: $('tavilyKeyInput'),
    searchBridgeStatus: $('searchBridgeStatus'),
    tempRange: $('tempRange'),
    tempValue: $('tempValue'),
    maxTokensInput: $('maxTokensInput'),
    maxTokensHint: $('maxTokensHint'),
    testConnectionBtn: $('testConnectionBtn'),
    connectionTestResult: $('connectionTestResult')
  };

  let settings = loadSettings();
  let chats = loadChats();
  let activeChatId = localStorage.getItem(STORAGE_KEYS.ACTIVE_CHAT) || null;
  let models = [];
  let isConnected = false;
  let isStreaming = false;
  let abortController = null;
  let pendingImages = [];

  if (window.marked) {
    marked.setOptions({ gfm: true, breaks: true });
  }

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || '{}');
      return { ...DEFAULT_SETTINGS, ...saved };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings() {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
  }

  function loadChats() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEYS.CHATS) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveChats() {
    try {
      localStorage.setItem(STORAGE_KEYS.CHATS, JSON.stringify(chats));
      if (activeChatId) {
        localStorage.setItem(STORAGE_KEYS.ACTIVE_CHAT, activeChatId);
      } else {
        localStorage.removeItem(STORAGE_KEYS.ACTIVE_CHAT);
      }
    } catch (err) {
      console.warn('Storage write failed:', err);
    }
  }

  function normalizeBaseUrl(url) {
    let cleaned = (url || '').trim().replace(/\/+$/, '');
    if (!cleaned) return DEFAULT_SETTINGS.apiUrl;
    if (!/^https?:\/\//i.test(cleaned)) cleaned = 'http://' + cleaned;
    if (!/\/v1$/i.test(cleaned)) cleaned += '/v1';
    return cleaned;
  }

  function getHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    if (settings.apiKey && settings.apiKey.trim()) {
      headers['Authorization'] = `Bearer ${settings.apiKey.trim()}`;
    }
    return headers;
  }

  function formatRelativeShort(ts) {
    if (!ts) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'now';
    const min = Math.floor(diffSec / 60);
    if (min < 60) return `${min}m`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h`;
    const days = Math.floor(hr / 24);
    return `${days}d`;
  }

  function formatRelativeAgo(ts) {
    if (!ts) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'только что';
    const min = Math.floor(diffSec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    return `${Math.floor(hr / 24)}d ago`;
  }

  // Chats
  function getActiveChat() {
    return chats.find((c) => c.id === activeChatId) || null;
  }

  function createChat(initialTitle = 'Новый разговор') {
    const now = Date.now();
    const chat = {
      id: 'chat_' + now + '_' + Math.random().toString(36).slice(2, 7),
      title: initialTitle,
      createdAt: now,
      updatedAt: now,
      messages: []
    };
    chats.unshift(chat);
    activeChatId = chat.id;
    saveChats();
    renderChatList();
    renderMessages();
    return chat;
  }

  function deleteChat(id) {
    chats = chats.filter((c) => c.id !== id);
    if (activeChatId === id) {
      activeChatId = chats.length ? chats[0].id : null;
    }
    saveChats();
    renderChatList();
    renderMessages();
  }

  function renderChatList() {
    el.chatList.innerHTML = '';
    el.chatCountLabel.textContent = chats.length ? String(chats.length) : '';

    if (!chats.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding: 8px 10px; font-size: 12.5px; color: var(--text-muted);';
      empty.textContent = 'Нет разговоров';
      el.chatList.appendChild(empty);
      return;
    }

    for (const chat of chats) {
      const item = document.createElement('div');
      item.className = 'chat-item' + (chat.id === activeChatId ? ' active' : '');
      item.setAttribute('role', 'listitem');

      const title = document.createElement('span');
      title.className = 'chat-item-title';
      title.textContent = chat.title || 'Без названия';

      const time = document.createElement('span');
      time.className = 'chat-item-time';
      time.textContent = formatRelativeShort(chat.updatedAt || chat.createdAt);

      const delBtn = document.createElement('button');
      delBtn.className = 'chat-item-del';
      delBtn.title = 'Удалить';
      delBtn.setAttribute('aria-label', 'Удалить');
      delBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';

      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteChat(chat.id);
      });

      item.addEventListener('click', () => {
        if (isStreaming) stopStreaming();
        activeChatId = chat.id;
        saveChats();
        renderChatList();
        renderMessages();
        closeMobileSidebar();
      });

      item.append(title, time, delBtn);
      el.chatList.appendChild(item);
    }
  }

  // Markdown + Thinking
  function splitThinking(rawText, separateReasoning = '') {
    let think = separateReasoning || '';
    let answer = rawText || '';

    const thinkRegex = /<think>([\s\S]*?)(?:<\/think>|$)/i;
    const match = answer.match(thinkRegex);
    if (match) {
      const extracted = match[1].trim();
      think = think ? `${think}\n${extracted}` : extracted;
      answer = answer.replace(thinkRegex, '').trimStart();
    }
    return { think: think.trim(), answer };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderMarkdown(mdText, highlightCode = true) {
    if (!mdText) return '';
    if (!window.marked || !window.DOMPurify) {
      return escapeHtml(mdText).replace(/\n/g, '<br>');
    }
    const rawHtml = marked.parse(mdText);
    const clean = DOMPurify.sanitize(rawHtml, { USE_PROFILES: { html: true } });

    const tpl = document.createElement('template');
    tpl.innerHTML = clean;

    tpl.content.querySelectorAll('pre > code').forEach((codeEl) => {
      const pre = codeEl.parentElement;
      const langClass = Array.from(codeEl.classList).find((c) => c.startsWith('language-'));
      const lang = langClass ? langClass.replace('language-', '') : 'text';

      if (highlightCode && window.hljs) {
        try {
          if (lang && hljs.getLanguage(lang)) {
            codeEl.innerHTML = hljs.highlight(codeEl.textContent, { language: lang }).value;
          } else {
            codeEl.innerHTML = hljs.highlightAuto(codeEl.textContent).value;
          }
        } catch {}
      }

      const wrapper = document.createElement('div');
      wrapper.className = 'code-block-wrapper';
      const header = document.createElement('div');
      header.className = 'code-block-header';
      header.innerHTML = `<span>${escapeHtml(lang)}</span><button type="button" class="copy-code-btn" title="Копировать">Копировать</button>`;

      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.append(header, pre);
    });

    return tpl.innerHTML;
  }

  // Messages rendering
  function renderMessages() {
    const chat = getActiveChat();
    el.messagesList.innerHTML = '';
    el.chatHeaderTitle.textContent = chat ? chat.title : 'Новый разговор';

    if (!chat || !chat.messages.length) {
      el.welcomeScreen.classList.remove('hidden');
      return;
    }

    el.welcomeScreen.classList.add('hidden');
    chat.messages.forEach((msg, index) => {
      el.messagesList.appendChild(createMessageNode(msg, index));
    });
    scrollToBottom(true);
  }

  function createMessageNode(msg, index) {
    const row = document.createElement('div');
    row.className = `msg-row ${msg.role}`;
    row.dataset.index = index;

    if (msg.role === 'user') {
      const wrap = document.createElement('div');
      wrap.className = 'msg-user-wrap';

      if (msg.images && msg.images.length) {
        const imgs = document.createElement('div');
        imgs.className = 'msg-images';
        msg.images.forEach((src) => {
          const img = document.createElement('img');
          img.src = src;
          img.alt = 'Изображение';
          imgs.appendChild(img);
        });
        wrap.appendChild(imgs);
      }

      if (msg.content) {
        const bubble = document.createElement('div');
        bubble.className = 'msg-bubble-user';
        bubble.textContent = msg.content;
        wrap.appendChild(bubble);
      }

      row.appendChild(wrap);
      return row;
    }

    const body = document.createElement('div');
    body.className = 'msg-assistant-body';
    updateAssistantBody(body, msg, false);
    row.appendChild(body);
    return row;
  }

  function updateAssistantBody(bodyEl, msg, streamingNow) {
    bodyEl.innerHTML = '';

    if (msg.searching) {
      const line = document.createElement('div');
      line.className = 'search-status-line';
      line.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.22-8.56"/></svg><span>${escapeHtml(msg.searching)}</span>`;
      bodyEl.appendChild(line);
      return;
    }

    if (msg.sources && msg.sources.length) {
      const bar = document.createElement('div');
      bar.className = 'sources-bar';
      msg.sources.forEach((src) => {
        const a = document.createElement('a');
        a.className = 'source-chip';
        a.href = src.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.title = src.title || src.url;
        let host = '';
        try {
          host = new URL(src.url).hostname.replace(/^www\./, '');
        } catch {
          host = src.title || 'link';
        }
        a.innerHTML = `<span class="source-chip-title">${escapeHtml(host)}</span>`;
        bar.appendChild(a);
      });
      bodyEl.appendChild(bar);
    }

    if (msg.error) {
      const err = document.createElement('div');
      err.className = 'error-card';
      err.textContent = msg.error;
      bodyEl.appendChild(err);
      return;
    }

    const { think, answer } = splitThinking(msg.content, msg.reasoning);

    if (think) {
      const details = document.createElement('details');
      details.className = 'think-box';
      if (streamingNow && !answer) details.open = true;

      const summary = document.createElement('summary');
      summary.innerHTML = `
        <svg class="think-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
        <span>${streamingNow && !answer ? 'Рассуждаю...' : 'Ход мыслей'}</span>
      `;
      const thinkBody = document.createElement('div');
      thinkBody.className = 'think-content';
      thinkBody.textContent = think;

      details.append(summary, thinkBody);
      bodyEl.appendChild(details);
    }

    const contentDiv = document.createElement('div');
    contentDiv.className = 'msg-content';

    if (answer) {
      contentDiv.innerHTML = renderMarkdown(answer, !streamingNow);
    } else if (streamingNow && !think) {
      contentDiv.innerHTML = '<span style="color: var(--text-muted)">Печатает...</span>';
    }

    if (streamingNow) {
      const cursor = document.createElement('span');
      cursor.className = 'typing-cursor';
      contentDiv.appendChild(cursor);
    }

    bodyEl.appendChild(contentDiv);

    if (!streamingNow && (answer || think)) {
      const footer = document.createElement('div');
      footer.className = 'msg-footer';

      const copyBtn = document.createElement('button');
      copyBtn.className = 'msg-icon-btn';
      copyBtn.title = 'Копировать';
      copyBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(answer || msg.content || '').then(() => {
          copyBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
          setTimeout(() => {
            copyBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
          }, 1400);
        });
      });

      const regenBtn = document.createElement('button');
      regenBtn.className = 'msg-icon-btn';
      regenBtn.title = 'Повторить ответ';
      regenBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>';
      regenBtn.addEventListener('click', () => regenerateLastResponse());

      footer.append(copyBtn, regenBtn);

      if (msg.timestamp) {
        const timeSpan = document.createElement('span');
        timeSpan.className = 'msg-time';
        timeSpan.textContent = formatRelativeAgo(msg.timestamp);
        footer.appendChild(timeSpan);
      }

      bodyEl.appendChild(footer);
    }
  }

  el.messagesList.addEventListener('click', (e) => {
    const btn = e.target.closest('.copy-code-btn');
    if (!btn) return;
    const code = btn.closest('.code-block-wrapper')?.querySelector('pre code')?.textContent || '';
    navigator.clipboard.writeText(code).then(() => {
      btn.textContent = 'Скопировано';
      setTimeout(() => (btn.textContent = 'Копировать'), 1400);
    });
  });

  function scrollToBottom(force = false) {
    const distFromBottom =
      el.messagesContainer.scrollHeight -
      el.messagesContainer.scrollTop -
      el.messagesContainer.clientHeight;
    if (force || distFromBottom < 160) {
      el.messagesContainer.scrollTop = el.messagesContainer.scrollHeight;
    }
  }

  // Models & LM Studio status
  async function fetchModels(silent = false) {
    const baseUrl = normalizeBaseUrl(settings.apiUrl);
    if (!silent) el.quickRefreshBtn.classList.add('spinning');

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${baseUrl}/models`, {
        headers: getHeaders(),
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const list = Array.isArray(json.data) ? json.data : [];

      const allModels = list.map((m) => m.id).filter(Boolean);
      const chatModels = allModels.filter((id) => !/embed/i.test(id));
      models = chatModels.length ? chatModels : allModels;
      isConnected = true;
      updateConnectionUI(true);
      populateModelSelect();
      return { ok: true, count: models.length };
    } catch (err) {
      isConnected = false;
      updateConnectionUI(false);
      populateModelSelect();
      return { ok: false, error: err };
    } finally {
      el.quickRefreshBtn.classList.remove('spinning');
    }
  }

  function updateConnectionUI(connected) {
    if (connected) {
      el.statusPill.classList.remove('disconnected');
      el.statusPill.classList.add('connected');
      el.statusText.textContent = models.length ? 'Подключено' : 'Нет модели';
      el.offlineBanner.classList.add('hidden');
    } else {
      el.statusPill.classList.remove('connected');
      el.statusPill.classList.add('disconnected');
      el.statusText.textContent = 'Нет связи';
      el.offlineBanner.classList.remove('hidden');
      el.offlineBannerHint.textContent =
        'LM Studio не отвечает. Запусти Local Server с включённым Enable CORS.';
    }
  }

  function populateModelSelect() {
    el.modelSelect.innerHTML = '';
    if (!models.length) {
      const opt = document.createElement('option');
      opt.value = settings.model || '';
      opt.textContent = isConnected
        ? 'Загрузи модель в LM Studio'
        : settings.model || 'Нет модели';
      el.modelSelect.appendChild(opt);
      return;
    }

    models.forEach((id) => {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id;
      el.modelSelect.appendChild(opt);
    });

    if (settings.model && models.includes(settings.model)) {
      el.modelSelect.value = settings.model;
    } else {
      settings.model = models[0];
      el.modelSelect.value = settings.model;
      saveSettings();
    }
  }

  // Messaging & Streaming
  async function sendMessage(overrideText = null) {
    if (isStreaming) {
      stopStreaming();
      return;
    }

    const text = (overrideText !== null ? overrideText : el.messageInput.value).trim();
    const images = pendingImages.map((i) => i.dataUrl);
    if (!text && !images.length) return;

    let chat = getActiveChat();
    if (!chat) {
      chat = createChat(makeChatTitle(text || 'Изображение'));
    } else if (!chat.messages.length) {
      chat.title = makeChatTitle(text || 'Изображение');
    }

    chat.updatedAt = Date.now();
    chat.messages.push({
      role: 'user',
      content: text,
      images,
      timestamp: Date.now()
    });

    if (overrideText === null) {
      el.messageInput.value = '';
      autoResizeTextarea();
    }
    pendingImages = [];
    renderAttachments();

    saveChats();
    renderChatList();
    renderMessages();

    await streamAssistantReply(chat);
  }

  async function regenerateLastResponse() {
    if (isStreaming) return;
    const chat = getActiveChat();
    if (!chat || !chat.messages.length) return;

    if (chat.messages[chat.messages.length - 1].role === 'assistant') {
      chat.messages.pop();
    }
    saveChats();
    renderMessages();
    await streamAssistantReply(chat);
  }

  // Web Search engine (Local Bridge / Tavily / Built-in Browser Search + URL reader)
  async function checkSearchBridge() {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1200);
      const res = await fetch(`${SEARCH_BRIDGE_URL}/health`, { signal: ctrl.signal });
      clearTimeout(t);
      return res.ok;
    } catch {
      return false;
    }
  }

  async function searchViaBridge(query, signal) {
    const res = await fetch(
      `${SEARCH_BRIDGE_URL}/search?q=${encodeURIComponent(query)}`,
      { signal }
    );
    if (!res.ok) throw new Error(`Bridge HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data.results) ? data.results : [];
  }

  async function searchViaTavily(query, signal) {
    if (!settings.tavilyApiKey || !settings.tavilyApiKey.trim()) return [];
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: settings.tavilyApiKey.trim(),
        query,
        max_results: 5,
        search_depth: 'basic'
      }),
      signal
    });
    if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
    const data = await res.json();
    return (data.results || []).map((r) => ({
      title: r.title || r.url,
      url: r.url,
      snippet: (r.content || '').slice(0, 500)
    }));
  }

  async function searchWikipediaBrowser(query, lang, signal) {
    const searchUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=3&utf8=1&format=json&origin=*`;
    const res = await fetch(searchUrl, { signal });
    if (!res.ok) return [];
    const json = await res.json();
    const hits = json?.query?.search || [];
    if (!hits.length) return [];

    const titles = hits.map((h) => h.title).join('|');
    const extractUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exchars=550&titles=${encodeURIComponent(
      titles
    )}&format=json&origin=*`;
    const extRes = await fetch(extractUrl, { signal });
    const extJson = extRes.ok ? await extRes.json() : {};
    const pages = Object.values(extJson?.query?.pages || {});

    return hits.map((h) => {
      const page = pages.find((p) => p.title === h.title);
      const cleanSnippet = (page?.extract || h.snippet || '').replace(/<[^>]+>/g, '').trim();
      return {
        title: `${h.title} — Wikipedia`,
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/ /g, '_'))}`,
        snippet: cleanSnippet.slice(0, 550)
      };
    });
  }

  async function searchDuckDuckGoInstant(query, signal) {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
      query
    )}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    const out = [];
    if (data.AbstractText && data.AbstractURL) {
      out.push({
        title: data.Heading || 'DuckDuckGo',
        url: data.AbstractURL,
        snippet: data.AbstractText
      });
    }
    if (Array.isArray(data.RelatedTopics)) {
      for (const item of data.RelatedTopics) {
        if (item.Text && item.FirstURL) {
          out.push({
            title: item.Text.slice(0, 70),
            url: item.FirstURL,
            snippet: item.Text
          });
        }
        if (out.length >= 3) break;
      }
    }
    return out;
  }

  async function readUrlContent(targetUrl, bridgeAvailable, signal) {
    try {
      if (bridgeAvailable) {
        const res = await fetch(
          `${SEARCH_BRIDGE_URL}/read?url=${encodeURIComponent(targetUrl)}`,
          { signal }
        );
        if (res.ok) {
          const data = await res.json();
          if (data.text) {
            return {
              title: data.title || targetUrl,
              url: targetUrl,
              snippet: data.text.slice(0, 2200)
            };
          }
        }
      }
      const jinaRes = await fetch(`https://r.jina.ai/${targetUrl}`, {
        headers: { Accept: 'text/plain' },
        signal
      });
      if (jinaRes.ok) {
        const txt = await jinaRes.text();
        return {
          title: targetUrl,
          url: targetUrl,
          snippet: txt.slice(0, 2200)
        };
      }
    } catch {}
    return null;
  }

  async function performWebSearch(userQuery, signal) {
    const urlsInQuery = userQuery.match(/https?:\/\/[^\s<>"']+/gi) || [];
    const cleanQuery = userQuery.replace(/https?:\/\/[^\s<>"']+/gi, '').trim() || userQuery;
    const mode = settings.searchProvider || 'auto';

    let bridgeAvailable = false;
    if (mode === 'auto' || mode === 'bridge') {
      bridgeAvailable = await checkSearchBridge();
    }

    const results = [];
    const seen = new Set();
    const addResults = (arr) => {
      for (const item of arr || []) {
        if (!item || !item.url || seen.has(item.url)) continue;
        seen.add(item.url);
        results.push(item);
      }
    };

    for (const u of urlsInQuery.slice(0, 2)) {
      const page = await readUrlContent(u, bridgeAvailable, signal);
      if (page) addResults([page]);
    }

    if (cleanQuery) {
      let searched = false;

      if ((mode === 'bridge' || mode === 'auto') && bridgeAvailable) {
        try {
          addResults(await searchViaBridge(cleanQuery, signal));
          searched = results.length > 0;
        } catch {}
      }

      if (!searched && (mode === 'tavily' || mode === 'auto') && settings.tavilyApiKey?.trim()) {
        try {
          addResults(await searchViaTavily(cleanQuery, signal));
          searched = results.length > 0;
        } catch {}
      }

      if (!searched || mode === 'builtin') {
        const [wikiRu, ddg] = await Promise.allSettled([
          searchWikipediaBrowser(cleanQuery, 'ru', signal),
          searchDuckDuckGoInstant(cleanQuery, signal)
        ]);
        if (ddg.status === 'fulfilled') addResults(ddg.value);
        if (wikiRu.status === 'fulfilled') addResults(wikiRu.value);

        if (results.length < 2) {
          try {
            addResults(await searchWikipediaBrowser(cleanQuery, 'en', signal));
          } catch {}
        }
      }
    }

    return {
      results: results.slice(0, 6),
      usedBridge: bridgeAvailable
    };
  }

  function formatSearchContext(query, results) {
    const today = new Date().toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
    if (!results.length) {
      return `Сегодня ${today}. Поиск в интернете по запросу «${query}» не вернул результатов. Ответь честно на основе своих знаний и предупреди, если нужны свежие данные.`;
    }
    const items = results
      .map(
        (r, i) =>
          `[${i + 1}] ${r.title}\nURL: ${r.url}\nФрагмент: ${r.snippet || '—'}`
      )
      .join('\n\n');
    return `Сегодня ${today}. Ниже актуальные результаты поиска в интернете по запросу пользователя. Используй их для точного ответа и при необходимости ссылайся на источники.\n\n${items}`;
  }

  function syncWebSearchToggleUI() {
    const on = Boolean(settings.webSearchEnabled);
    el.webSearchToggle.classList.toggle('active', on);
    el.webSearchToggle.setAttribute('aria-pressed', String(on));
  }

  async function streamAssistantReply(chat) {
    const baseUrl = normalizeBaseUrl(settings.apiUrl);
    const chosenModel = el.modelSelect.value || settings.model || (models[0] || '');

    const assistantMsg = {
      role: 'assistant',
      content: '',
      reasoning: '',
      sources: [],
      searching: settings.webSearchEnabled ? 'Ищу в интернете...' : '',
      model: chosenModel,
      timestamp: Date.now()
    };
    chat.messages.push(assistantMsg);

    const row = createMessageNode(assistantMsg, chat.messages.length - 1);
    el.messagesList.appendChild(row);
    const bodyEl = row.querySelector('.msg-assistant-body');
    updateAssistantBody(bodyEl, assistantMsg, true);
    scrollToBottom(true);

    setStreamingState(true);
    abortController = new AbortController();

    let webContextNote = '';
    const lastUserMsg = chat.messages[chat.messages.length - 2];
    if (settings.webSearchEnabled && lastUserMsg && lastUserMsg.role === 'user' && lastUserMsg.content) {
      try {
        const searchRes = await performWebSearch(lastUserMsg.content, abortController.signal);
        assistantMsg.sources = searchRes.results.map((r) => ({ title: r.title, url: r.url }));
        webContextNote = formatSearchContext(lastUserMsg.content, searchRes.results);
      } catch (err) {
        if (err.name === 'AbortError') {
          assistantMsg.searching = '';
          assistantMsg.content = '_Остановлено._';
          setStreamingState(false);
          abortController = null;
          updateAssistantBody(bodyEl, assistantMsg, false);
          saveChats();
          return;
        }
      }
    }

    assistantMsg.searching = '';
    updateAssistantBody(bodyEl, assistantMsg, true);

    const apiMessages = [];
    if (settings.systemPrompt && settings.systemPrompt.trim()) {
      apiMessages.push({ role: 'system', content: settings.systemPrompt.trim() });
    }
    if (webContextNote) {
      apiMessages.push({ role: 'system', content: webContextNote });
    }

    for (let i = 0; i < chat.messages.length - 1; i++) {
      const m = chat.messages[i];
      if (m.error) continue;
      if (m.role === 'user' && m.images && m.images.length) {
        const parts = [];
        if (m.content) parts.push({ type: 'text', text: m.content });
        m.images.forEach((dataUrl) => {
          parts.push({ type: 'image_url', image_url: { url: dataUrl } });
        });
        apiMessages.push({ role: 'user', content: parts });
      } else {
        apiMessages.push({ role: m.role, content: m.content || '' });
      }
    }

    const payload = {
      messages: apiMessages,
      temperature: Number(settings.temperature),
      max_tokens: Number(settings.maxTokens),
      stream: true
    };
    if (chosenModel) payload.model = chosenModel;

    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(payload),
        signal: abortController.signal
      });

      if (!res.ok) {
        let detail = '';
        try {
          const errJson = await res.json();
          detail = errJson.error?.message || JSON.stringify(errJson);
        } catch {
          detail = await res.text();
        }
        throw new Error(`Ошибка сервера (${res.status}): ${detail || res.statusText}`);
      }

      if (!isConnected) {
        isConnected = true;
        updateConnectionUI(true);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let lastRender = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (dataStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed.choices?.[0]?.delta;
            if (!delta) continue;

            const reasoningChunk = delta.reasoning || delta.reasoning_content || '';
            if (reasoningChunk) {
              assistantMsg.reasoning += reasoningChunk;
            }
            if (delta.content) {
              assistantMsg.content += delta.content;
            }
            if (parsed.model && !assistantMsg.model) {
              assistantMsg.model = parsed.model;
            }
          } catch {}
        }

        const now = performance.now();
        if (now - lastRender > 75) {
          updateAssistantBody(bodyEl, assistantMsg, true);
          scrollToBottom(false);
          lastRender = now;
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        if (!assistantMsg.content && !assistantMsg.reasoning) {
          assistantMsg.content = '_Остановлено._';
        }
      } else {
        assistantMsg.error =
          err.message && err.message !== 'Failed to fetch'
            ? err.message
            : 'Не удалось связаться с LM Studio. Проверь, что сервер запущен и включён Enable CORS.';
        isConnected = false;
        updateConnectionUI(false);
      }
    } finally {
      assistantMsg.timestamp = Date.now();
      chat.updatedAt = Date.now();
      setStreamingState(false);
      abortController = null;
      updateAssistantBody(bodyEl, assistantMsg, false);
      saveChats();
      renderChatList();
      scrollToBottom(false);
    }
  }

  function stopStreaming() {
    if (abortController) abortController.abort();
  }

  function setStreamingState(active) {
    isStreaming = active;
    el.sendBtn.classList.toggle('streaming', active);
    el.sendIcon.classList.toggle('hidden', active);
    el.stopIcon.classList.toggle('hidden', !active);
    el.sendBtn.title = active ? 'Остановить' : 'Отправить';
    updateSendBtnDisabled();
  }

  function updateSendBtnDisabled() {
    if (isStreaming) {
      el.sendBtn.disabled = false;
      return;
    }
    el.sendBtn.disabled = !el.messageInput.value.trim() && !pendingImages.length;
  }

  function makeChatTitle(text) {
    const clean = text.replace(/\s+/g, ' ').trim();
    return clean.length > 36 ? clean.slice(0, 36) + '…' : clean;
  }

  // Attachments
  function handleFiles(fileList) {
    Array.from(fileList || []).forEach((file) => {
      if (!file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        pendingImages.push({ dataUrl: reader.result, name: file.name });
        renderAttachments();
        updateSendBtnDisabled();
      };
      reader.readAsDataURL(file);
    });
  }

  function renderAttachments() {
    el.attachmentsPreview.innerHTML = '';
    if (!pendingImages.length) {
      el.attachmentsPreview.classList.add('hidden');
      return;
    }
    el.attachmentsPreview.classList.remove('hidden');
    pendingImages.forEach((img, idx) => {
      const box = document.createElement('div');
      box.className = 'attachment-thumb';
      box.innerHTML = `<img src="${img.dataUrl}" alt="${escapeHtml(img.name)}" /><button type="button" class="attachment-remove" aria-label="Удалить">×</button>`;
      box.querySelector('.attachment-remove').addEventListener('click', () => {
        pendingImages.splice(idx, 1);
        renderAttachments();
        updateSendBtnDisabled();
      });
      el.attachmentsPreview.appendChild(box);
    });
  }

  function autoResizeTextarea() {
    el.messageInput.style.height = 'auto';
    el.messageInput.style.height = Math.min(el.messageInput.scrollHeight, 180) + 'px';
    updateSendBtnDisabled();
  }

  // Sidebar controls
  function openMobileSidebar() {
    if (window.innerWidth <= 820) {
      el.sidebar.classList.add('open');
      el.sidebarBackdrop.classList.add('visible');
    } else {
      el.appShell.classList.remove('sidebar-collapsed');
    }
  }

  function closeMobileSidebar() {
    el.sidebar.classList.remove('open');
    el.sidebarBackdrop.classList.remove('visible');
  }

  // Settings Modal
  function openSettings() {
    el.apiUrlInput.value = settings.apiUrl;
    el.apiKeyInput.value = settings.apiKey;
    el.systemPromptInput.value = settings.systemPrompt;
    el.searchProviderSelect.value = settings.searchProvider || 'auto';
    el.tavilyKeyInput.value = settings.tavilyApiKey || '';
    el.searchBridgeStatus.textContent = 'проверка...';
    checkSearchBridge().then((online) => {
      el.searchBridgeStatus.textContent = online ? 'мост онлайн' : 'мост выкл';
      el.searchBridgeStatus.style.color = online ? 'var(--green)' : 'var(--text-muted)';
    });
    el.tempRange.value = settings.temperature;
    el.tempValue.textContent = settings.temperature;
    el.maxTokensInput.value = settings.maxTokens;
    el.maxTokensHint.textContent = settings.maxTokens;
    el.connectionTestResult.className = 'field-hint';
    el.connectionTestResult.innerHTML =
      'LM Studio: <code>http://localhost:1234/v1</code> · Ollama: <code>http://localhost:11434/v1</code>.';
    el.settingsModal.classList.remove('hidden');
  }

  function closeSettings() {
    el.settingsModal.classList.add('hidden');
  }

  function syncPresetDropdown() {
    const matchKey = Object.keys(SYSTEM_PRESETS).find(
      (k) => SYSTEM_PRESETS[k].trim() === (settings.systemPrompt || '').trim()
    );
    el.presetSelect.value = matchKey || 'custom';
  }

  function exportCurrentChat() {
    const chat = getActiveChat();
    if (!chat || !chat.messages.length) return;
    const lines = [`# ${chat.title}\n`];
    chat.messages.forEach((m) => {
      lines.push(`${m.role === 'user' ? '## Вы' : '## Sport AI'}\n\n${m.content || ''}\n`);
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(chat.title || 'sport-ai').replace(/[^\wа-яА-ЯёЁ-]+/g, '_')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Events
  el.openSidebarBtn.addEventListener('click', openMobileSidebar);
  el.closeSidebarBtn.addEventListener('click', closeMobileSidebar);
  el.sidebarBackdrop.addEventListener('click', closeMobileSidebar);
  el.toggleSidebarDesktopBtn.addEventListener('click', () => {
    el.appShell.classList.toggle('sidebar-collapsed');
  });

  el.newChatBtn.addEventListener('click', () => {
    if (isStreaming) stopStreaming();
    activeChatId = null;
    saveChats();
    renderChatList();
    renderMessages();
    el.messageInput.focus();
    closeMobileSidebar();
  });

  el.quickRefreshBtn.addEventListener('click', () => fetchModels(false));

  el.modelSelect.addEventListener('change', () => {
    settings.model = el.modelSelect.value;
    saveSettings();
  });

  el.webSearchToggle.addEventListener('click', () => {
    settings.webSearchEnabled = !settings.webSearchEnabled;
    saveSettings();
    syncWebSearchToggleUI();
  });

  el.presetSelect.addEventListener('change', () => {
    const key = el.presetSelect.value;
    if (SYSTEM_PRESETS[key]) {
      settings.preset = key;
      settings.systemPrompt = SYSTEM_PRESETS[key];
      saveSettings();
    } else if (key === 'custom') {
      openSettings();
    }
  });

  el.statusPill.addEventListener('click', openSettings);
  el.openSettingsBtn.addEventListener('click', () => {
    closeMobileSidebar();
    openSettings();
  });
  el.bannerRetryBtn.addEventListener('click', () => fetchModels(false));
  el.bannerSettingsBtn.addEventListener('click', openSettings);
  el.exportChatBtn.addEventListener('click', exportCurrentChat);

  el.attachBtn.addEventListener('click', () => el.imageInput.click());
  el.imageInput.addEventListener('change', () => {
    handleFiles(el.imageInput.files);
    el.imageInput.value = '';
  });

  el.messageInput.addEventListener('input', autoResizeTextarea);
  el.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  el.messageInput.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) handleFiles(files);
  });

  const composerCard = el.messageInput.closest('.composer-card');
  if (composerCard) {
    composerCard.addEventListener('dragover', (e) => {
      e.preventDefault();
      composerCard.style.borderColor = 'var(--accent)';
    });
    composerCard.addEventListener('dragleave', () => {
      composerCard.style.borderColor = '';
    });
    composerCard.addEventListener('drop', (e) => {
      e.preventDefault();
      composerCard.style.borderColor = '';
      if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
    });
  }

  el.sendBtn.addEventListener('click', () => sendMessage());

  el.closeSettingsBtn.addEventListener('click', closeSettings);
  el.cancelSettingsBtn.addEventListener('click', closeSettings);
  el.settingsModal.addEventListener('click', (e) => {
    if (e.target === el.settingsModal) closeSettings();
  });

  el.tempRange.addEventListener('input', () => {
    el.tempValue.textContent = el.tempRange.value;
  });

  el.maxTokensInput.addEventListener('input', () => {
    el.maxTokensHint.textContent = el.maxTokensInput.value;
  });

  el.testConnectionBtn.addEventListener('click', async () => {
    const prevUrl = settings.apiUrl;
    const prevKey = settings.apiKey;
    settings.apiUrl = normalizeBaseUrl(el.apiUrlInput.value);
    settings.apiKey = el.apiKeyInput.value.trim();

    el.connectionTestResult.className = 'field-hint';
    el.connectionTestResult.textContent = 'Проверяю...';

    const res = await fetchModels(true);
    if (res.ok) {
      el.connectionTestResult.className = 'field-hint ok';
      el.connectionTestResult.textContent = `Подключено. Найдено моделей: ${res.count}.`;
    } else {
      el.connectionTestResult.className = 'field-hint err';
      el.connectionTestResult.textContent = 'Нет ответа. Проверь Local Server и Enable CORS в LM Studio.';
      settings.apiUrl = prevUrl;
      settings.apiKey = prevKey;
    }
  });

  el.saveSettingsBtn.addEventListener('click', () => {
    settings.apiUrl = normalizeBaseUrl(el.apiUrlInput.value);
    settings.apiKey = el.apiKeyInput.value.trim();
    settings.systemPrompt = el.systemPromptInput.value.trim();
    settings.searchProvider = el.searchProviderSelect.value || 'auto';
    settings.tavilyApiKey = el.tavilyKeyInput.value.trim();
    settings.temperature = Number(el.tempRange.value);
    settings.maxTokens = Number(el.maxTokensInput.value);
    saveSettings();
    syncPresetDropdown();
    closeSettings();
    fetchModels(false);
  });

  el.clearAllChatsBtn.addEventListener('click', () => {
    if (!confirm('Удалить всю историю разговоров?')) return;
    chats = [];
    activeChatId = null;
    saveChats();
    renderChatList();
    renderMessages();
    closeSettings();
  });

  document.querySelectorAll('[data-server-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      el.apiUrlInput.value = btn.dataset.serverUrl;
    });
  });

  // Init
  syncPresetDropdown();
  syncWebSearchToggleUI();
  renderChatList();
  renderMessages();
  updateSendBtnDisabled();
  fetchModels(false);
})();
