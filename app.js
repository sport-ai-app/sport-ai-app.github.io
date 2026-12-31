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
    maxTokens: 4096
  };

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

      models = list.map((m) => m.id).filter(Boolean);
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

  async function streamAssistantReply(chat) {
    const baseUrl = normalizeBaseUrl(settings.apiUrl);
    const chosenModel = el.modelSelect.value || settings.model || (models[0] || '');

    const assistantMsg = {
      role: 'assistant',
      content: '',
      reasoning: '',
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

    const apiMessages = [];
    if (settings.systemPrompt && settings.systemPrompt.trim()) {
      apiMessages.push({ role: 'system', content: settings.systemPrompt.trim() });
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
  renderChatList();
  renderMessages();
  updateSendBtnDisabled();
  fetchModels(false);
})();
