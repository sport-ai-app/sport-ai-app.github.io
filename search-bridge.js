#!/usr/bin/env node
'use strict';

/**
 * Sport AI Local Web Search Bridge (zero external dependencies)
 * Runs on http://127.0.0.1:1235 with CORS enabled so https://sport-ai-app.github.io
 * can search the live internet (DuckDuckGo + Google News RSS + Wikipedia) and read web pages.
 */

const http = require('http');
const PORT = Number(process.env.PORT || 1235);
const HOST = '127.0.0.1';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(res, status, data) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function decodeHtml(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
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

async function fetchWithTimeout(url, options = {}, ms = 7000) {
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

async function searchDuckDuckGoHtml(query) {
  const body = new URLSearchParams({ q: query, kl: 'ru-ru' }).toString();
  const res = await fetchWithTimeout(
    'https://html.duckduckgo.com/html/',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: 'https://html.duckduckgo.com/'
      },
      body
    },
    7500
  );
  if (!res.ok) return [];
  const html = await res.text();
  const results = [];

  const blocks = html.split(/class="result\s+results_links/i).slice(1);
  for (const block of blocks) {
    const linkMatch = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!linkMatch) continue;
    const url = cleanDdgUrl(linkMatch[1]);
    const title = decodeHtml(linkMatch[2]);
    const snipMatch = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i);
    const snippet = snipMatch ? decodeHtml(snipMatch[1]) : '';
    if (url && /^https?:\/\//i.test(url) && title) {
      results.push({ title, url, snippet, source: 'web' });
    }
    if (results.length >= 6) break;
  }
  return results;
}

async function searchGoogleNewsRss(query) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ru&gl=RU&ceid=RU:ru`;
  const res = await fetchWithTimeout(url, {}, 6000);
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
    const desc = decodeHtml((item.match(/<description>([\s\S]*?)<\/description>/i) || [])[1]);
    if (title && link) {
      results.push({
        title,
        url: link,
        snippet: pubDate ? `[${pubDate}] ${desc}` : desc,
        source: 'news'
      });
    }
    if (results.length >= 4) break;
  }
  return results;
}

async function searchWikipedia(query, lang = 'ru') {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&srlimit=2&utf8=1&format=json`;
  const res = await fetchWithTimeout(url, {}, 5000);
  if (!res.ok) return [];
  const json = await res.json();
  const items = json?.query?.search || [];
  return items.map((it) => ({
    title: `${it.title} — Wikipedia (${lang.toUpperCase()})`,
    url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(it.title.replace(/ /g, '_'))}`,
    snippet: decodeHtml(it.snippet),
    source: 'wiki'
  }));
}

async function readPage(targetUrl) {
  const res = await fetchWithTimeout(targetUrl, {}, 8000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtml(titleMatch[1]) : targetUrl;
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ');
  const text = decodeHtml(cleaned).slice(0, 6000);
  return { title, url: targetUrl, text };
}

async function runCombinedSearch(query) {
  const [ddgRes, newsRes, wikiRu] = await Promise.allSettled([
    searchDuckDuckGoHtml(query),
    searchGoogleNewsRss(query),
    searchWikipedia(query, 'ru')
  ]);

  const combined = [];
  const seen = new Set();

  const pushUnique = (list, limit) => {
    let added = 0;
    for (const item of list || []) {
      const key = (item.url || '').split('#')[0];
      if (!key || seen.has(key)) continue;
      seen.add(key);
      combined.push(item);
      added++;
      if (added >= limit) break;
    }
  };

  if (ddgRes.status === 'fulfilled') pushUnique(ddgRes.value, 5);
  if (newsRes.status === 'fulfilled') pushUnique(newsRes.value, 3);
  if (wikiRu.status === 'fulfilled') pushUnique(wikiRu.value, 2);

  if (combined.length < 3) {
    try {
      const wikiEn = await searchWikipedia(query, 'en');
      pushUnique(wikiEn, 2);
    } catch {}
  }

  return combined.slice(0, 7);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    setCors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  const parsed = new URL(req.url, `http://${HOST}:${PORT}`);

  if (parsed.pathname === '/health') {
    return sendJson(res, 200, { ok: true, service: 'sport-ai-search-bridge' });
  }

  if (parsed.pathname === '/search') {
    const q = (parsed.searchParams.get('q') || '').trim();
    if (!q) return sendJson(res, 400, { error: 'Missing query parameter q' });
    try {
      console.log(`[search] ${q}`);
      const results = await runCombinedSearch(q);
      return sendJson(res, 200, { query: q, results });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Search failed', results: [] });
    }
  }

  if (parsed.pathname === '/read') {
    const targetUrl = (parsed.searchParams.get('url') || '').trim();
    if (!/^https?:\/\//i.test(targetUrl)) {
      return sendJson(res, 400, { error: 'Invalid URL' });
    }
    try {
      console.log(`[read] ${targetUrl}`);
      const page = await readPage(targetUrl);
      return sendJson(res, 200, page);
    } catch (err) {
      return sendJson(res, 500, { error: err.message || 'Read failed' });
    }
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`Sport AI Search Bridge running at http://${HOST}:${PORT}`);
  console.log('Keep this window open while using Web Search in https://sport-ai-app.github.io');
});
