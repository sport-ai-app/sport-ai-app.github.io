#!/usr/bin/env node
'use strict';

/**
 * Zero-dependency MCP (Model Context Protocol) Internet Suite over stdio.
 * Works in LM Studio & LM Studio Bionic (PC + iPhone) without API keys or npm packages.
 *
 * Tools:
 *   1. web_search    — DuckDuckGo + Google News RSS + Wikipedia + GitHub + Reddit
 *   2. read_webpage  — Clean main-content reader for any http/https URL
 *   3. read_youtube  — Extracts YouTube metadata + subtitles/transcript with timestamps
 *   4. get_weather   — Live current weather + 5-day forecast via Open-Meteo
 *   5. get_rates     — Live fiat currency & crypto exchange rates + conversion
 */

const readline = require('readline');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const WMO_RU = {
  0: 'Ясно',
  1: 'Преимущественно ясно',
  2: 'Переменная облачность',
  3: 'Пасмурно',
  45: 'Туман',
  48: 'Изморозь / туман',
  51: 'Слабая морось',
  53: 'Морось',
  55: 'Сильная морось',
  56: 'Ледяная морось',
  57: 'Сильная ледяная морось',
  61: 'Небольшой дождь',
  63: 'Дождь',
  65: 'Сильный дождь',
  66: 'Ледяной дождь',
  67: 'Сильный ледяной дождь',
  71: 'Небольшой снег',
  73: 'Снег',
  75: 'Сильный снег',
  77: 'Снежная крупа',
  80: 'Небольшой ливень',
  81: 'Ливень',
  82: 'Сильный ливень',
  85: 'Снегопад',
  86: 'Сильный снегопад',
  95: 'Гроза',
  96: 'Гроза с небольшим градом',
  99: 'Гроза с градом'
};

function decodeHtml(str, preserveNewlines = false) {
  let s = String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

  if (preserveNewlines) {
    s = s
      .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|blockquote|br)[^>]*>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } else {
    s = s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return s;
}

function cleanDdgUrl(rawUrl) {
  if (!rawUrl) return '';
  let u = rawUrl.trim();
  if (u.startsWith('//')) u = 'https:' + u;
  try {
    const parsed = new URL(u);
    const uddg = parsed.searchParams.get('uddg');
    if (uddg) return decodeURIComponent(uddg);
    return parsed.href;
  } catch {
    return u;
  }
}

async function fetchWithTimeout(url, options = {}, ms = 8500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
        ...(options.headers || {})
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

/* ===========================
 * 1. WEB SEARCH (DDG + News + Wiki + GitHub + Reddit)
 * =========================== */

async function searchDuckDuckGoInstant(query, maxResults = 5) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    query
  )}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetchWithTimeout(url, {}, 6000);
  if (!res.ok) return [];
  const data = await res.json();
  const out = [];
  if (data.AbstractText && data.AbstractURL) {
    out.push({
      title: data.Heading || query,
      url: data.AbstractURL,
      snippet: data.AbstractText,
      tag: 'Web'
    });
  }
  for (const item of data.RelatedTopics || []) {
    if (item.Text && item.FirstURL) {
      out.push({
        title: item.Text.slice(0, 80),
        url: item.FirstURL,
        snippet: item.Text,
        tag: 'Web'
      });
    }
    if (out.length >= maxResults) break;
  }
  return out;
}

async function searchStackOverflow(query, limit = 3) {
  const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(
    query
  )}&site=stackoverflow&pagesize=${limit}`;
  const res = await fetchWithTimeout(url, {}, 5500);
  if (!res.ok) return [];
  const json = await res.json();
  return (json.items || []).map((q) => ({
    title: `${decodeHtml(q.title)} (score ${q.score}, ${q.answer_count} answers)`,
    url: q.link,
    snippet: `Tags: ${(q.tags || []).join(', ')}${q.is_answered ? ' · Answered' : ''}`,
    tag: 'StackOverflow'
  }));
}

async function searchDuckDuckGoHtml(query, maxResults = 6) {
  const [instant, news] = await Promise.allSettled([
    searchDuckDuckGoInstant(query, maxResults),
    searchGoogleNewsRss(query, maxResults)
  ]);
  const out = [];
  if (instant.status === 'fulfilled') out.push(...instant.value);
  if (news.status === 'fulfilled') out.push(...news.value);
  return out.slice(0, maxResults);
}

async function searchGoogleNewsRss(query, maxResults = 4) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ru&gl=RU&ceid=RU:ru`;
  const res = await fetchWithTimeout(url, {}, 6500);
  if (!res.ok) return [];
  const xml = await res.text();
  const results = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRegex.exec(xml)) !== null) {
    const item = m[1];
    const title = decodeHtml((item.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = decodeHtml((item.match(/<link>([\s\S]*?)<\/link>/i) || [])[1]);
    const pubDate = decodeHtml((item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    const source = decodeHtml((item.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1]);
    const desc = decodeHtml((item.match(/<description>([\s\S]*?)<\/description>/i) || [])[1]);
    if (title && link) {
      const meta = [pubDate, source].filter(Boolean).join(' · ');
      results.push({
        title,
        url: link,
        snippet: meta ? `[${meta}] ${desc}` : desc,
        tag: 'News'
      });
    }
    if (results.length >= maxResults) break;
  }
  return results;
}

async function searchWikipedia(query, lang = 'ru', limit = 2) {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&srlimit=${limit}&utf8=1&format=json`;
  const res = await fetchWithTimeout(url, {}, 5000);
  if (!res.ok) return [];
  const json = await res.json();
  const items = json?.query?.search || [];
  return items.map((it) => ({
    title: `${it.title} — Wikipedia (${lang.toUpperCase()})`,
    url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(it.title.replace(/ /g, '_'))}`,
    snippet: decodeHtml(it.snippet),
    tag: 'Wiki'
  }));
}

async function searchGitHub(query, limit = 5) {
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
    query
  )}&sort=stars&order=desc&per_page=${limit}`;
  const res = await fetchWithTimeout(
    url,
    { headers: { Accept: 'application/vnd.github+json' } },
    6500
  );
  if (!res.ok) return [];
  const json = await res.json();
  return (json.items || []).map((repo) => ({
    title: `${repo.full_name} (★ ${repo.stargazers_count}${repo.language ? ' · ' + repo.language : ''})`,
    url: repo.html_url,
    snippet: [
      repo.description || '',
      repo.updated_at ? `Updated: ${repo.updated_at.slice(0, 10)}` : ''
    ]
      .filter(Boolean)
      .join(' | '),
    tag: 'GitHub'
  }));
}

async function searchHackerNews(query, limit = 4) {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(
    query
  )}&tags=story&hitsPerPage=${limit}`;
  const res = await fetchWithTimeout(url, {}, 5500);
  if (!res.ok) return [];
  const json = await res.json();
  return (json.hits || []).map((h) => ({
    title: `${h.title} (▲${h.points || 0}, 💬${h.num_comments || 0})`,
    url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
    snippet: [
      h.created_at ? `[${h.created_at.slice(0, 10)}]` : '',
      `Discussion: https://news.ycombinator.com/item?id=${h.objectID}`
    ]
      .filter(Boolean)
      .join(' '),
    tag: 'HN'
  }));
}

async function searchReddit(query, limit = 5) {
  // Try Reddit JSON first; if blocked, use Bing RSS + HackerNews community discussions
  try {
    const url = `https://www.reddit.com/search.json?q=${encodeURIComponent(
      query
    )}&sort=relevance&limit=${limit}&raw_json=1`;
    const res = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': 'node:sport-ai-mcp:v2.0', Accept: 'application/json' } },
      4500
    );
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('json')) {
      const json = await res.json();
      const children = json?.data?.children || [];
      const parsed = children
        .map((c) => c.data)
        .filter(Boolean)
        .map((p) => {
          const dateStr = p.created_utc
            ? new Date(p.created_utc * 1000).toISOString().slice(0, 10)
            : '';
          const body = (p.selftext || '').replace(/\s+/g, ' ').trim().slice(0, 260);
          return {
            title: `[r/${p.subreddit}] ${p.title} (↑${p.score}, 💬${p.num_comments})`,
            url: `https://www.reddit.com${p.permalink}`,
            snippet: [dateStr ? `[${dateStr}]` : '', body].filter(Boolean).join(' '),
            tag: 'Reddit'
          };
        });
      if (parsed.length) return parsed;
    }
  } catch {}

  const [hn, so] = await Promise.allSettled([
    searchHackerNews(query, limit),
    searchStackOverflow(query, Math.min(3, limit))
  ]);
  const out = [];
  if (hn.status === 'fulfilled') out.push(...hn.value);
  if (so.status === 'fulfilled') out.push(...so.value);
  return out.slice(0, limit);
}

async function runWebSearch(query, maxResults = 6, source = 'all') {
  const src = String(source || 'all').toLowerCase();
  const combined = [];
  const seen = new Set();
  const add = (list, limit) => {
    let n = 0;
    for (const item of list || []) {
      const key = (item.url || '').split('#')[0];
      if (!key || seen.has(key)) continue;
      seen.add(key);
      combined.push(item);
      n++;
      if (n >= limit) break;
    }
  };

  if (src === 'github') {
    add(await searchGitHub(query, maxResults), maxResults);
  } else if (src === 'reddit') {
    add(await searchReddit(query, maxResults), maxResults);
  } else if (src === 'news') {
    add(await searchGoogleNewsRss(query, maxResults), maxResults);
  } else if (src === 'wiki') {
    const [ru, en] = await Promise.allSettled([
      searchWikipedia(query, 'ru', 3),
      searchWikipedia(query, 'en', 3)
    ]);
    if (ru.status === 'fulfilled') add(ru.value, 3);
    if (en.status === 'fulfilled') add(en.value, 3);
  } else if (src === 'web') {
    add(await searchDuckDuckGoHtml(query, maxResults), maxResults);
  } else {
    // 'all': smart combined search
    const looksTech =
      /\b(github|repo|linux|arch|windows|error|bug|fix|driver|nvidia|rtx|cuda|python|js|node|react|api|docker|reddit|llama|llm|gguf)\b/i.test(
        query
      );

    const tasks = [
      searchDuckDuckGoHtml(query, 5),
      searchGoogleNewsRss(query, 3),
      searchWikipedia(query, 'ru', 2)
    ];
    if (looksTech) {
      tasks.push(searchReddit(query, 3));
      tasks.push(searchGitHub(query, 3));
    }

    const settled = await Promise.allSettled(tasks);
    if (settled[0]?.status === 'fulfilled') add(settled[0].value, 4);
    if (settled[1]?.status === 'fulfilled') add(settled[1].value, 3);
    if (settled[3]?.status === 'fulfilled') add(settled[3].value, 2);
    if (settled[4]?.status === 'fulfilled') add(settled[4].value, 2);
    if (settled[2]?.status === 'fulfilled') add(settled[2].value, 2);

    if (combined.length < 3) {
      try {
        add(await searchWikipedia(query, 'en', 2), 2);
      } catch {}
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  if (!combined.length) {
    return `Current date: ${today}\nNo results found for "${query}" (source: ${src}).`;
  }

  const lines = [`Current date: ${today}`, `Query: "${query}" (source: ${src})`, ''];
  combined.slice(0, maxResults).forEach((r, idx) => {
    lines.push(`[${idx + 1}] (${r.tag || 'Web'}) ${r.title}`);
    lines.push(`URL: ${r.url}`);
    if (r.snippet) lines.push(`Snippet: ${r.snippet}`);
    lines.push('');
  });
  return lines.join('\n');
}

/* ===========================
 * 2. READ WEBPAGE
 * =========================== */

async function runReadWebpage(targetUrl) {
  if (!/^https?:\/\//i.test(targetUrl)) {
    throw new Error('URL must start with http:// or https://');
  }
  const res = await fetchWithTimeout(targetUrl, {}, 9500);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtml(titleMatch[1]) : targetUrl;

  // Prefer <article> or <main> if large enough
  let bodyHtml = html;
  const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  if (articleMatch && articleMatch[1].length > 400) {
    bodyHtml = articleMatch[1];
  } else if (mainMatch && mainMatch[1].length > 400) {
    bodyHtml = mainMatch[1];
  }

  const stripped = bodyHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ');

  const text = decodeHtml(stripped, true).slice(0, 9000);
  return `Title: ${title}\nURL: ${targetUrl}\n\n${text}`;
}

/* ===========================
 * 3. READ YOUTUBE (metadata + subtitles/transcript)
 * =========================== */

function extractYouTubeId(input) {
  const s = String(input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').slice(0, 11);
    }
    const v = u.searchParams.get('v');
    if (v) return v.slice(0, 11);
    const m = u.pathname.match(/\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})/);
    if (m) return m[1];
  } catch {}
  const fallback = s.match(/(?:v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/);
  return fallback ? fallback[1] : null;
}

function formatSec(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function extractJsonAfter(text, marker) {
  const idx = text.indexOf(marker);
  if (idx === -1) return null;
  const start = text.indexOf('{', idx + marker.length);
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(start, i + 1));
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
}

async function fetchYouTubePlayer(videoId) {
  // Fetch watch page first to grab fresh INNERTUBE_API_KEY (+ fallback metadata)
  const watchRes = await fetchWithTimeout(
    `https://www.youtube.com/watch?v=${videoId}&hl=ru`,
    { headers: { Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+917' } },
    8500
  );
  if (!watchRes.ok) throw new Error(`YouTube HTTP ${watchRes.status}`);
  const html = await watchRes.text();

  const keyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
  if (keyMatch) {
    try {
      const pRes = await fetchWithTimeout(
        `https://www.youtube.com/youtubei/v1/player?key=${keyMatch[1]}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip'
          },
          body: JSON.stringify({
            videoId,
            context: {
              client: {
                clientName: 'ANDROID',
                clientVersion: '20.10.38'
              }
            }
          })
        },
        8000
      );
      if (pRes.ok) {
        const pData = await pRes.json();
        if (pData?.videoDetails?.title) return pData;
      }
    } catch {}
  }

  // Fallback: brace-balanced ytInitialPlayerResponse from watch HTML
  const parsed =
    extractJsonAfter(html, 'var ytInitialPlayerResponse =') ||
    extractJsonAfter(html, 'ytInitialPlayerResponse =');
  if (parsed?.videoDetails?.title) return parsed;
  throw new Error('Could not parse YouTube video metadata');
}

function pickBestCaptionTrack(tracks) {
  if (!Array.isArray(tracks) || !tracks.length) return null;
  const prefs = ['ru', 'en'];
  // Prefer manual captions first, then auto-generated
  for (const lang of prefs) {
    const manual = tracks.find(
      (t) => (t.languageCode || '').startsWith(lang) && t.kind !== 'asr'
    );
    if (manual) return manual;
  }
  for (const lang of prefs) {
    const auto = tracks.find((t) => (t.languageCode || '').startsWith(lang));
    if (auto) return auto;
  }
  return tracks[0];
}

async function fetchTranscriptText(track) {
  const baseUrl = track.baseUrl;
  if (!baseUrl) return '';

  const res = await fetchWithTimeout(baseUrl, {}, 8500);
  if (!res.ok) return '';
  const body = await res.text();
  if (!body) return '';

  // Format 1: timedtext XML format="3" (<p t="ms" d="ms">...)
  const segments = [];
  let lastBucket = -1;
  const pRegex = /<p[^>]*\bt="(\d+)"[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = pRegex.exec(body)) !== null) {
    const sec = Math.floor(Number(m[1]) / 1000);
    const txt = decodeHtml(m[2]);
    if (!txt) continue;
    const bucket = Math.floor(sec / 60);
    if (bucket !== lastBucket) {
      segments.push(`\n[${formatSec(sec)}] ${txt}`);
      lastBucket = bucket;
    } else {
      segments.push(txt);
    }
  }
  if (segments.length) {
    return segments.join(' ').replace(/\s+\n/g, '\n').trim();
  }

  // Format 2: classic XML timedtext (<text start="sec">...)
  const textRegex = /<text[^>]*\bstart="([^"]+)"[^>]*>([\s\S]*?)<\/text>/gi;
  while ((m = textRegex.exec(body)) !== null) {
    const sec = Math.floor(Number(m[1]) || 0);
    const txt = decodeHtml(m[2]);
    if (!txt) continue;
    const bucket = Math.floor(sec / 60);
    if (bucket !== lastBucket) {
      segments.push(`\n[${formatSec(sec)}] ${txt}`);
      lastBucket = bucket;
    } else {
      segments.push(txt);
    }
  }
  return segments.join(' ').replace(/\s+\n/g, '\n').trim();
}

async function runReadYouTube(urlOrId) {
  const videoId = extractYouTubeId(urlOrId);
  if (!videoId) throw new Error('Не удалось распознать ID видео YouTube из ссылки.');

  const player = await fetchYouTubePlayer(videoId);
  const vd = player.videoDetails || {};
  const micro = player.microformat?.playerMicroformatRenderer || {};
  const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];

  const title = vd.title || 'Unknown title';
  const author = vd.author || 'Unknown channel';
  const length = vd.lengthSeconds ? formatSec(vd.lengthSeconds) : '—';
  const views = vd.viewCount ? Number(vd.viewCount).toLocaleString('ru-RU') : '—';
  const publishDate = micro.publishDate || micro.uploadDate || '';
  const description = (vd.shortDescription || '').slice(0, 1000);

  let transcript = '';
  let captionLang = '';
  const chosen = pickBestCaptionTrack(tracks);
  if (chosen) {
    captionLang = chosen.languageCode || '';
    try {
      transcript = await fetchTranscriptText(chosen);
    } catch {}
  }

  const out = [
    `YouTube Video: ${title}`,
    `Channel: ${author}`,
    `Duration: ${length} | Views: ${views}${publishDate ? ' | Published: ' + publishDate : ''}`,
    `URL: https://www.youtube.com/watch?v=${videoId}`,
    ''
  ];

  if (description) {
    out.push('Description:');
    out.push(description);
    out.push('');
  }

  if (transcript) {
    out.push(`Transcript (${captionLang || 'auto'}):`);
    out.push(transcript.slice(0, 12000));
    if (transcript.length > 12000) {
      out.push('\n...[transcript truncated for length]');
    }
  } else {
    out.push('Transcript: субтитры для этого видео недоступны (используй название и описание выше).');
  }

  return out.join('\n');
}

/* ===========================
 * 4. WEATHER (Open-Meteo, keyless)
 * =========================== */

async function runGetWeather(city) {
  const q = String(city || '').trim();
  if (!q) throw new Error('Укажите название города.');

  const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    q
  )}&count=1&language=ru&format=json`;
  const geoRes = await fetchWithTimeout(geoUrl, {}, 6500);
  if (!geoRes.ok) throw new Error(`Geocoding HTTP ${geoRes.status}`);
  const geo = await geoRes.json();
  const place = geo?.results?.[0];
  if (!place) return `Город «${q}» не найден. Попробуй уточнить название.`;

  const wxUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=5`;

  const wxRes = await fetchWithTimeout(wxUrl, {}, 6500);
  if (!wxRes.ok) throw new Error(`Weather HTTP ${wxRes.status}`);
  const wx = await wxRes.json();
  const cur = wx.current || {};
  const daily = wx.daily || {};

  const locationLabel = [place.name, place.admin1, place.country].filter(Boolean).join(', ');
  const cond = WMO_RU[cur.weather_code] || `Код погоды ${cur.weather_code}`;

  const lines = [
    `Погода: ${locationLabel}`,
    `Обновлено: ${cur.time || ''} (${wx.timezone || ''})`,
    `Сейчас: ${cur.temperature_2m}°C (ощущается как ${cur.apparent_temperature}°C), ${cond}`,
    `Влажность: ${cur.relative_humidity_2m}% · Ветер: ${cur.wind_speed_10m} км/ч`,
    '',
    'Прогноз на 5 дней:'
  ];

  const dates = daily.time || [];
  for (let i = 0; i < dates.length; i++) {
    const dCond = WMO_RU[daily.weather_code?.[i]] || '—';
    const tMin = daily.temperature_2m_min?.[i];
    const tMax = daily.temperature_2m_max?.[i];
    const rain = daily.precipitation_probability_max?.[i];
    lines.push(
      `- ${dates[i]}: ${tMin}°C .. ${tMax}°C, ${dCond}${rain != null ? ` (осадки ${rain}%)` : ''}`
    );
  }

  return lines.join('\n');
}

/* ===========================
 * 5. CURRENCY & CRYPTO RATES (keyless)
 * =========================== */

async function runGetRates(amount = 1, from = '', to = '') {
  const [fiatRes, cryptoRes] = await Promise.allSettled([
    fetchWithTimeout('https://open.er-api.com/v6/latest/USD', {}, 6500).then((r) =>
      r.ok ? r.json() : null
    ),
    fetchWithTimeout(
      'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,the-open-network,solana&vs_currencies=usd,rub&include_24hr_change=true',
      {},
      6500
    ).then((r) => (r.ok ? r.json() : null))
  ]);

  const fiat = fiatRes.status === 'fulfilled' ? fiatRes.value : null;
  const crypto = cryptoRes.status === 'fulfilled' ? cryptoRes.value : null;
  const rates = fiat?.rates || {};

  const lines = [`Актуальные курсы (дата: ${new Date().toISOString().slice(0, 10)})`];
  if (fiat?.time_last_update_utc) {
    lines.push(`Обновление фиата: ${fiat.time_last_update_utc}`);
  }
  lines.push('');

  // Optional direct conversion
  const fromCode = String(from || '').trim().toUpperCase();
  const toCode = String(to || '').trim().toUpperCase();
  const amt = Number(amount) || 1;
  if (fromCode && toCode && rates[fromCode] && rates[toCode]) {
    const converted = (amt / rates[fromCode]) * rates[toCode];
    lines.push(`Конвертация: ${amt} ${fromCode} = ${converted.toFixed(2)} ${toCode}`);
    lines.push('');
  }

  if (rates.RUB) {
    lines.push('Валюты:');
    const rub = rates.RUB;
    lines.push(`- 1 USD = ${rub.toFixed(2)} RUB`);
    if (rates.EUR) lines.push(`- 1 EUR = ${(rub / rates.EUR).toFixed(2)} RUB (1 EUR = ${(1 / rates.EUR).toFixed(4)} USD)`);
    if (rates.CNY) lines.push(`- 1 CNY = ${(rub / rates.CNY).toFixed(2)} RUB`);
    if (rates.GBP) lines.push(`- 1 GBP = ${(rub / rates.GBP).toFixed(2)} RUB`);
    if (rates.KZT) lines.push(`- 100 KZT = ${((100 * rub) / rates.KZT).toFixed(2)} RUB`);
    if (rates.UAH) lines.push(`- 1 USD = ${rates.UAH.toFixed(2)} UAH`);
    lines.push('');
  }

  if (crypto) {
    lines.push('Криптовалюты:');
    const map = [
      ['bitcoin', 'BTC'],
      ['ethereum', 'ETH'],
      ['the-open-network', 'TON'],
      ['solana', 'SOL']
    ];
    for (const [id, sym] of map) {
      const c = crypto[id];
      if (!c) continue;
      const chg =
        typeof c.usd_24h_change === 'number'
          ? ` (${c.usd_24h_change >= 0 ? '+' : ''}${c.usd_24h_change.toFixed(2)}% за 24ч)`
          : '';
      const rubPart = c.rub ? ` · ${Math.round(c.rub).toLocaleString('ru-RU')} RUB` : '';
      lines.push(`- ${sym}: $${Number(c.usd).toLocaleString('en-US')}${rubPart}${chg}`);
    }
  }

  return lines.join('\n').trim();
}

/* ===========================
 * MCP TOOLS MANIFEST & DISPATCH
 * =========================== */

const TOOLS = [
  {
    name: 'web_search',
    description:
      'Search the live internet (DuckDuckGo web, Google News, Wikipedia, GitHub repos, Reddit discussions). Use source="github" or source="reddit" for developer/tech/community questions, source="news" for breaking news, or source="all" (default).',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query in Russian or English.'
        },
        source: {
          type: 'string',
          enum: ['all', 'web', 'news', 'github', 'reddit', 'wiki'],
          description: 'Optional source filter (default: "all").'
        },
        max_results: {
          type: 'number',
          description: 'Maximum results to return (default 6, max 10).'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'read_webpage',
    description: 'Fetch a webpage by URL and extract its clean readable main text content.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Full http:// or https:// URL to read.'
        }
      },
      required: ['url']
    }
  },
  {
    name: 'read_youtube',
    description:
      'Fetch a YouTube video\'s metadata (title, channel, duration, views, description) and full subtitle transcript with timestamps so you can summarize or answer questions about the video.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'YouTube video URL (youtube.com/watch?v=..., youtu.be/..., shorts/...) or 11-char video ID.'
        }
      },
      required: ['url']
    }
  },
  {
    name: 'get_weather',
    description: 'Get live current weather and a 5-day forecast for any city.',
    inputSchema: {
      type: 'object',
      properties: {
        city: {
          type: 'string',
          description: 'City name in Russian or English (e.g., "Москва", "Киев", "London").'
        }
      },
      required: ['city']
    }
  },
  {
    name: 'get_rates',
    description:
      'Get live exchange rates for major fiat currencies (USD, EUR, RUB, CNY, GBP, UAH, KZT) and cryptocurrencies (BTC, ETH, TON, SOL), and optionally convert an amount between two fiat currencies.',
    inputSchema: {
      type: 'object',
      properties: {
        amount: {
          type: 'number',
          description: 'Optional amount to convert (default 1).'
        },
        from: {
          type: 'string',
          description: 'Optional source 3-letter currency code (e.g., "USD").'
        },
        to: {
          type: 'string',
          description: 'Optional target 3-letter currency code (e.g., "RUB").'
        }
      }
    }
  }
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRequest(req) {
  const { id, method, params } = req;
  if (id === undefined || id === null) return;

  try {
    if (method === 'initialize') {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'web-search', version: '2.0.0' }
        }
      });
    }

    if (method === 'ping') {
      return send({ jsonrpc: '2.0', id, result: {} });
    }

    if (method === 'tools/list') {
      return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    }

    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments || {};
      let text = '';

      if (name === 'web_search') {
        const query = String(args.query || '').trim();
        if (!query) throw new Error('Missing required argument: query');
        const max = Math.min(10, Math.max(1, Number(args.max_results) || 6));
        text = await runWebSearch(query, max, args.source || 'all');
      } else if (name === 'read_webpage') {
        const url = String(args.url || '').trim();
        if (!url) throw new Error('Missing required argument: url');
        text = await runReadWebpage(url);
      } else if (name === 'read_youtube') {
        const url = String(args.url || '').trim();
        if (!url) throw new Error('Missing required argument: url');
        text = await runReadYouTube(url);
      } else if (name === 'get_weather') {
        text = await runGetWeather(args.city);
      } else if (name === 'get_rates') {
        text = await runGetRates(args.amount, args.from, args.to);
      } else {
        return send({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${name}` }
        });
      }

      return send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text }] }
      });
    }

    return send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    });
  } catch (err) {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        isError: true,
        content: [{ type: 'text', text: `Error: ${err.message || String(err)}` }]
      }
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleRequest(JSON.parse(trimmed));
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
});
