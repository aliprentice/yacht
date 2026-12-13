const CORE_ONLY = { claude: 1 };
const WEIGHT = { openai: 0.71, gemini: 0.19, claude: 0.07, perplexity: 0.03 };

const ENGINES = ['openai', 'perplexity', 'gemini', 'claude'];
const KEYNAME = { openai: 'OPENAI_API_KEY', perplexity: 'PERPLEXITY_API_KEY', gemini: 'GEMINI_API_KEY', claude: 'ANTHROPIC_API_KEY' };
const LABEL = { sol: 'ChatGPT paid (Sol)', luna: 'ChatGPT (Luna test)', flashlite: 'Gemini (Flash-Lite test)', openai54: 'ChatGPT (gpt-5.4 test)', openai: 'ChatGPT', perplexity: 'Perplexity', gemini: 'Gemini', claude: 'Claude' };

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function usageOf(u) { u = u || {}; return { inp: u.input_tokens || u.prompt_tokens || 0, out: u.output_tokens || u.completion_tokens || 0, s: (u.server_tool_use && u.server_tool_use.web_search_requests) || 0, cached: (u.input_tokens_details && u.input_tokens_details.cached_tokens) || u.cache_read_input_tokens || 0, reason: (u.output_tokens_details && u.output_tokens_details.reasoning_tokens) || 0 }; }
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
function domainOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
function cite(url, domain) { return { url: url || '', domain: (domain || domainOf(url) || '').replace(/^www\./, '').toLowerCase() }; }

async function postJSON(url, headers, body, name) {
  const r = await fetch(url, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers), body: JSON.stringify(body) });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch (e) { throw new Error(name + ' ' + r.status + ' not JSON: ' + t.slice(0, 200)); }
  if (!r.ok) throw new Error(name + ' ' + r.status + ' ' + t.slice(0, 300));
  return j;
}

const ASK = {
  openai: async function (env, q) {
    const model = env.OPENAI_MODEL || 'gpt-5.5';
    const effort = env.OPENAI_EFFORT || 'low';
    const maxCalls = parseInt(env.OPENAI_MAX_SEARCHES || '3', 10) || 0;
    const j = await postJSON('https://api.openai.com/v1/responses', { authorization: 'Bearer ' + env.OPENAI_API_KEY }, Object.assign({ model: model, input: q, tools: [{ type: 'web_search' }] }, effort ? { reasoning: { effort: effort } } : {}, maxCalls ? { max_tool_calls: maxCalls } : {}), 'openai');
    let text = '', cites = [];
    for (const it of (j.output || [])) if (it.type === 'message') for (const c of (it.content || [])) if (c.type === 'output_text') { text += c.text || ''; for (const a of (c.annotations || [])) if (a.url) cites.push(cite(a.url)); }
    if (!text && j.output_text) text = j.output_text;
    const nSearch = (j.output || []).filter(function (it) { return it.type === 'web_search_call'; }).length;
    const u = j.usage || {};
    return { text: text, cites: cites, model: (j.model || model) + (effort ? ' effort ' + effort : '') + (maxCalls ? ' max ' + maxCalls : ''), usage: { input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0, input_tokens_details: u.input_tokens_details, output_tokens_details: u.output_tokens_details, server_tool_use: { web_search_requests: nSearch } } };
  },
  perplexity: async function (env, q) {
    const effort = env.PERPLEXITY_EFFORT || 'low';
    const j = await postJSON('https://api.perplexity.ai/v1/agent', { authorization: 'Bearer ' + env.PERPLEXITY_API_KEY }, { input: q, effort: effort }, 'perplexity');
    let text = '', ann = [];
    const byId = {}, order = [];
    function addResults(list) { for (const r of (list || [])) { if (!r || !r.url) continue; const id = r.id == null ? null : String(r.id); if (id !== null && !(id in byId)) byId[id] = r.url; order.push(r.url); } }
    for (const it of (j.output || [])) {
      if (it.type === 'message') for (const c of (it.content || [])) if (c.type === 'output_text') { text += c.text || ''; for (const x of (c.annotations || [])) if (x.url) ann.push(x.url); }
      if (it.type === 'search_results') addResults(it.results);
    }
    if (!order.length) addResults(j.search_results);
    if (!text && j.output_text) text = j.output_text;
    // Count only sources the answer actually cites: markers like [web:3], [3] or [web:1, web:4]
    const used = {}, cites = [];
    const re = /\[((?:\s*(?:web:)?\d+\s*,?)+)\]/g; let m;
    while ((m = re.exec(text))) { const ids = m[1].match(/\d+/g) || []; for (const id of ids) { const u = byId[id]; if (u && !used[u]) { used[u] = 1; cites.push(cite(u)); } } }
    for (const u of ann) if (!used[u]) { used[u] = 1; cites.push(cite(u)); }
    const u = j.usage || {};
    return { text: text, cites: cites, model: (j.model || 'perplexity') + ' effort ' + effort, usage: { input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0, server_tool_use: { web_search_requests: Object.keys(byId).length ? (j.output || []).filter(function (it) { return it.type === 'search_results'; }).length : 0 } } };
  },
  gemini: async function (env, q) {
    const model = env.GEMINI_MODEL || 'gemini-3.5-flash';
    const j = await postJSON('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', { 'x-goog-api-key': env.GEMINI_API_KEY }, { contents: [{ parts: [{ text: q }] }], tools: [{ google_search: {} }], generationConfig: { thinkingConfig: { thinkingLevel: env.GEMINI_THINKING || 'low' } } }, 'gemini');
    const cand = (j.candidates || [])[0] || {};
    const text = ((cand.content || {}).parts || []).map(function (p) { return p.text || ''; }).join('');
    const chunks = ((cand.groundingMetadata || {}).groundingChunks || []);
    const cites = chunks.filter(function (c) { return c.web; }).map(function (c) { return cite(c.web.uri, c.web.domain || c.web.title); });
    const um = j.usageMetadata || {}; const gm = cand.groundingMetadata || {};
    return { text: text, cites: cites, model: j.modelVersion || model, usage: { input_tokens: (um.promptTokenCount || 0) + (um.toolUsePromptTokenCount || 0), output_tokens: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0), server_tool_use: { web_search_requests: (gm.webSearchQueries || []).length } } };
  },
  claude: async function (env, q) {
    const model = env.CLAUDE_MODEL || 'claude-sonnet-5-5';
    const j = await postJSON('https://api.anthropic.com/v1/messages', anthHdr(env), claudeParams(env, q), 'claude');
    return claudeParse(j, model);
  }
};

async function extractBrands(env, category, text) {
  const sys = 'You read an answer that an AI assistant gave to a business buyer asking about superyacht suppliers in one product category. List every company or brand the answer puts forward as a supplier, manufacturer or service provider in that category, in the order they first appear. Use the brand name as written, without legal suffixes such as Ltd, GmbH or S.r.l. Do not list shipyards, yachts, magazines, websites or AI tools unless the answer presents them as suppliers in this category. Reply with JSON only and no other words, starting with { and ending with }, even when there are no brands ({"brands": []}), in the form {"brands": ["Name", "Name"]}.';
  const j = await postJSON('https://api.anthropic.com/v1/messages', { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, { model: env.EXTRACT_MODEL || 'claude-haiku-5-5', max_tokens: 2500, system: sys, messages: [{ role: 'user', content: 'Category: ' + category + '\n\nAnswer:\n' + text.slice(0, 14000) }] }, 'extract');
  const t = (j.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('');
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('extract: no JSON in reply');
  const o = JSON.parse(m[0]);
  const out = Array.isArray(o.brands) ? o.brands.filter(function (x) { return typeof x === 'string' && x.trim(); }) : [];
  out.usage = j.usage || {};
  return out;
}

function matchBrand(brands, raw) {
  const n = norm(raw); if (!n) return null;
  for (const b of brands) {
    let names = [b.name]; try { names = names.concat(JSON.parse(b.aliases || '[]')); } catch (e) {}
    for (const nm of names) {
      const k = norm(nm); if (!k) continue;
      if (k === n) return b.id;
      if (k.length >= 4 && n.length >= 4 && (n.indexOf(k) === 0 || k.indexOf(n) === 0)) return b.id;
    }
  }
  return null;
}

ASK.openai54 = function (env, q) { return ASK.openai(Object.assign({}, env, { OPENAI_MODEL: 'gpt-5.4' }), q); };
ASK.sol = function (env, q) { return ASK.openai(Object.assign({}, env, { OPENAI_MODEL: env.SOL_MODEL || 'gpt-5.6-sol' }), q); };
ASK.luna = function (env, q) { return ASK.openai(Object.assign({}, env, { OPENAI_MODEL: 'gpt-5.6-luna' }), q); };
ASK.flashlite = function (env, q) { return ASK.gemini(Object.assign({}, env, { GEMINI_MODEL: 'gemini-3.5-flash-lite' }), q); };

async function processJob(env, job) {
  const claimed = await env.DB.prepare("UPDATE jobs SET status='running', attempts=attempts+1, updated_at=datetime('now') WHERE id=? AND status='pending'").bind(job.id).run();
  if (!claimed.meta.changes) return;
  try {
    const p = await env.DB.prepare('SELECT p.text, p.category_id, c.name AS cname FROM prompts p JOIN categories c ON c.id = p.category_id WHERE p.id = ?').bind(job.prompt_id).first();
    const res = (await batchedAnswer(env, job)) || await ASK[job.engine](env, p.text);
    if (!res.text || !res.text.trim()) throw new Error(job.engine + ': empty answer');
    const names = await extractBrands(env, p.cname, res.text);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM citations WHERE answer_id IN (SELECT id FROM answers WHERE job_id = ?)').bind(job.id),
      env.DB.prepare('DELETE FROM mentions WHERE answer_id IN (SELECT id FROM answers WHERE job_id = ?)').bind(job.id),
      env.DB.prepare('DELETE FROM answers WHERE job_id = ?').bind(job.id)
    ]);
    const U = usageOf(res.usage), X = usageOf(names.usage);
    const ins = await env.DB.prepare('INSERT INTO answers (job_id, run_id, prompt_id, engine, model, text, in_tok, out_tok, searches, x_in, x_out, cached_tok, reason_tok) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(job.id, job.run_id, job.prompt_id, job.engine, res.model || '', res.text, U.inp, U.out, U.s, X.inp, X.out, U.cached, U.reason).run();
    const aid = ins.meta.last_row_id;
    const stmts = [];
    const seenUrl = {};
    for (const c of res.cites) { if (!c.url || seenUrl[c.url]) continue; seenUrl[c.url] = 1; stmts.push(env.DB.prepare('INSERT INTO citations (answer_id, run_id, url, domain) VALUES (?,?,?,?)').bind(aid, job.run_id, c.url, c.domain)); }
    const brands = (await env.DB.prepare('SELECT id, name, aliases FROM brands WHERE category_id = ?').bind(p.category_id).all()).results;
    const used = {}; let pos = 0;
    for (const raw of names) {
      const nn = norm(raw); if (!nn || used['n' + nn]) continue; used['n' + nn] = 1;
      const bid = matchBrand(brands, raw);
      if (bid && used['b' + bid]) continue;
      if (bid) used['b' + bid] = 1;
      pos++;
      stmts.push(env.DB.prepare('INSERT INTO mentions (answer_id, run_id, engine, brand_id, raw_name, position, norm) VALUES (?,?,?,?,?,?,?)').bind(aid, job.run_id, job.engine, bid, raw.trim(), pos, nn));
      if (!bid) stmts.push(env.DB.prepare('INSERT INTO candidates (category_id, norm, raw_name) VALUES (?,?,?) ON CONFLICT(category_id, norm) DO UPDATE SET seen = seen + 1').bind(p.category_id, nn, raw.trim()));
    }
    stmts.push(env.DB.prepare('DELETE FROM batch_results WHERE job_id = ?').bind(job.id));
    stmts.push(env.DB.prepare("UPDATE jobs SET status='done', error=NULL, updated_at=datetime('now') WHERE id=?").bind(job.id));
    await env.DB.batch(stmts);
  } catch (e) {
    const emsg = String((e && e.message) || e).slice(0, 500);
    if (/ 429 /.test(emsg) || /location is not supported/i.test(emsg)) await env.DB.prepare("UPDATE jobs SET status = 'pending', attempts = MAX(attempts - 1, 0), error = ?, updated_at = datetime('now') WHERE id = ?").bind(emsg, job.id).run();
    else await env.DB.prepare("UPDATE jobs SET status = CASE WHEN attempts >= 3 THEN 'error' ELSE 'pending' END, error = ?, updated_at = datetime('now') WHERE id = ?").bind(emsg, job.id).run();
  }
}

// ---- Claude batch mode (Anthropic Message Batches, 50% off). Used for every run unless its label contains '[realtime]' (ali approved 11 Dec). ----
const CLAUDE_BATCH = true;
const BATCH_RUNS = "SELECT id FROM runs WHERE status='running' AND COALESCE(label,'') NOT LIKE '%[realtime]%'";
function anthHdr(env) { return { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }; }
function claudeParams(env, q) {
  const model = env.CLAUDE_MODEL || 'claude-sonnet-5-5';
  return { model: model, max_tokens: 2000, messages: [{ role: 'user', content: q }], tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }] };
}
function claudeParse(j, model) {
  let text = '', cites = [];
  for (const b of (j.content || [])) if (b.type === 'text') { text += b.text || ''; for (const c of (b.citations || [])) if (c.url) cites.push(cite(c.url)); }
  return { text: text, cites: cites, model: j.model || model, usage: j.usage || {} };
}
async function claudeBatchStep(env) {
  if (!CLAUDE_BATCH || !env.ANTHROPIC_API_KEY) return;
  const H = anthHdr(env);
  await env.DB.prepare("UPDATE jobs SET batch_id=NULL WHERE status='pending' AND batch_id LIKE 'claim%' AND updated_at < datetime('now','-10 minutes')").run();
  // 1. collect finished batches
  const open = (await env.DB.prepare("SELECT DISTINCT batch_id FROM jobs WHERE status='batched' AND batch_id LIKE 'msgbatch%'").all()).results;
  for (const o of open) {
    const bid = o.batch_id;
    const r = await fetch('https://api.anthropic.com/v1/messages/batches/' + bid, { headers: H });
    if (!r.ok) continue;
    const b = await r.json();
    if (b.processing_status !== 'ended' || !b.results_url) continue;
    const rr = await fetch(b.results_url, { headers: H });
    if (!rr.ok) continue;
    const lines = (await rr.text()).split('\n');
    const stmts = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      let x; try { x = JSON.parse(line); } catch (e) { continue; }
      const jid = parseInt(String(x.custom_id || '').slice(1), 10);
      if (!jid) continue;
      if (x.result && x.result.type === 'succeeded' && x.result.message) {
        const body = claudeParse(x.result.message, x.result.message.model || '');
        stmts.push(env.DB.prepare('INSERT OR REPLACE INTO batch_results (job_id, body) VALUES (?,?)').bind(jid, JSON.stringify(body)));
        stmts.push(env.DB.prepare("UPDATE jobs SET status='pending', updated_at=datetime('now') WHERE id=? AND status='batched'").bind(jid));
      } else {
        const why = 'batch ' + ((x.result && x.result.type) || 'unknown') + ': ' + JSON.stringify((x.result && x.result.error) || '').slice(0, 200);
        stmts.push(env.DB.prepare("UPDATE jobs SET status='pending', batch_id='realtime', error=?, updated_at=datetime('now') WHERE id=? AND status='batched'").bind(why, jid));
      }
    }
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
    // anything in this batch with no result line goes to the normal route
    await env.DB.prepare("UPDATE jobs SET status='pending', batch_id='realtime', updated_at=datetime('now') WHERE status='batched' AND batch_id=?").bind(bid).run();
  }
  // 2. submit new claude jobs from batch runs
  const token = 'claim' + Date.now() + Math.floor(Math.random() * 1e6);
  await env.DB.prepare("UPDATE jobs SET batch_id=?, updated_at=datetime('now') WHERE id IN (SELECT id FROM jobs WHERE status='pending' AND engine='claude' AND batch_id IS NULL AND run_id IN (" + BATCH_RUNS + ") ORDER BY id LIMIT 2000)").bind(token).run();
  const claimed = (await env.DB.prepare("SELECT j.id, p.text FROM jobs j JOIN prompts p ON p.id = j.prompt_id WHERE j.batch_id = ?").bind(token).all()).results;
  if (!claimed.length) return;
  const requests = claimed.map(function (c) { return { custom_id: 'j' + c.id, params: claudeParams(env, c.text) }; });
  let bid = null;
  try {
    const j = await postJSON('https://api.anthropic.com/v1/messages/batches', H, { requests: requests }, 'claude-batch');
    bid = j.id;
  } catch (e) {
    await env.DB.prepare("UPDATE jobs SET batch_id='realtime', error=? WHERE batch_id=?").bind(String((e && e.message) || e).slice(0, 300), token).run();
    return;
  }
  await env.DB.prepare("UPDATE jobs SET status='batched', batch_id=?, updated_at=datetime('now') WHERE batch_id=? AND status='pending'").bind(bid, token).run();
}
async function batchedAnswer(env, job) {
  if (job.engine !== 'claude' || !job.batch_id || job.batch_id.indexOf('msgbatch') !== 0) return null;
  const row = await env.DB.prepare('SELECT body FROM batch_results WHERE job_id = ?').bind(job.id).first();
  if (!row) return null;
  try { return JSON.parse(row.body); } catch (e) { return null; }
}
// ---- end Claude batch mode ----

async function tick(env, n) {
  const active = await env.DB.prepare("SELECT id FROM runs WHERE status = 'running' LIMIT 1").first();
  if (!active) return 0;
  await env.DB.prepare("UPDATE jobs SET status='pending' WHERE status='running' AND updated_at < datetime('now','-10 minutes')").run();
  try { await claudeBatchStep(env); } catch (e) {}
  // Store returned Claude batch answers straight away (up to 40 a tick, 10 at a time) instead of 5 a minute with the rest (ali approved 12 Dec).
  if (CLAUDE_BATCH) {
    const ready = (await env.DB.prepare("SELECT j.* FROM jobs j WHERE j.status='pending' AND j.engine='claude' AND j.batch_id LIKE 'msgbatch%' AND EXISTS (SELECT 1 FROM batch_results b WHERE b.job_id = j.id) ORDER BY j.id LIMIT 40").all()).results;
    for (let i = 0; i < ready.length; i += 10) await Promise.all(ready.slice(i, i + 10).map(function (j) { return processJob(env, j); }));
  }
  const jobs = (await env.DB.prepare("SELECT * FROM jobs WHERE status='pending'" + (CLAUDE_BATCH ? " AND NOT (engine='claude' AND (batch_id IS NULL OR batch_id LIKE 'claim%') AND run_id IN (" + BATCH_RUNS + "))" : "") + " ORDER BY id LIMIT ?").bind(n).all()).results;
  await Promise.all(jobs.map(function (j) { return processJob(env, j); }));
  await env.DB.prepare("UPDATE runs SET status='done' WHERE status='running' AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.run_id = runs.id AND jobs.status IN ('pending','running','batched'))").run();
  return jobs.length;
}

async function createRun(env, cat, limit, label) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is needed: it is also used to recognise brands.');
  const engines = ENGINES.filter(function (e) { return env[KEYNAME[e]]; });
  const prompts = (await env.DB.prepare('SELECT id, core FROM prompts WHERE category_id = ? AND active = 1 ORDER BY n LIMIT ?').bind(cat, limit || 1000).all()).results;
  if (!prompts.length) throw new Error('No questions found for category ' + cat);
  const r = await env.DB.prepare('INSERT INTO runs (category_id, label, prompt_limit) VALUES (?,?,?)').bind(cat, label || '', prompts.length).run();
  const rid = r.meta.last_row_id;
  const stmts = [];
  for (const p of prompts) for (const e of engines) if (!CORE_ONLY[e] || p.core) stmts.push(env.DB.prepare('INSERT INTO jobs (run_id, prompt_id, engine) VALUES (?,?,?)').bind(rid, p.id, e));
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return { run: rid, jobs: stmts.length, engines: engines };
}

const CSS = 'body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:1000px;margin:32px auto;padding:0 16px;color:#1d1d1f;line-height:1.45}table{border-collapse:collapse;width:100%;margin:10px 0 26px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e6e6e6;font-size:14px;vertical-align:top}th{background:#f5f5f5;font-weight:600}.n{text-align:right}.tag{background:#e7f1fb;color:#1a4f8b;border-radius:10px;padding:1px 8px;font-size:12px;white-space:nowrap}.muted{color:#666;font-size:13px}button{padding:6px 12px;margin:2px 4px 2px 0;cursor:pointer}form{display:inline}h1{font-size:24px;margin-bottom:4px}h2{font-size:18px;margin-top:30px}pre{white-space:pre-wrap;background:#fafafa;border:1px solid #eee;padding:10px;font-size:13px}.err{color:#a02020}';
function page(title, body, indexable) { return new Response('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + (indexable ? '' : '<meta name="robots" content="noindex">') + '<title>' + esc(title) + '</title><style>' + CSS + '</style></head><body>' + body + '</body></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }); }

async function leagueData(env, runId) {
  const run = await env.DB.prepare('SELECT r.*, c.name AS cname FROM runs r JOIN categories c ON c.id = r.category_id WHERE r.id = ?').bind(runId).first();
  if (!run) return null;
  const tot = (await env.DB.prepare('SELECT COUNT(*) AS n FROM answers WHERE run_id = ?').bind(runId).first()).n;
  const perEngine = (await env.DB.prepare('SELECT engine, COUNT(*) AS n FROM answers WHERE run_id = ? GROUP BY engine').bind(runId).all()).results;
  const rows = (await env.DB.prepare("SELECT b.id, b.name, b.kind, b.note, b.exhibitor, b.booth, COUNT(DISTINCT m.answer_id) AS ans, SUM(CASE WHEN m.position = 1 THEN 1 ELSE 0 END) AS firsts, AVG(m.position) AS avgpos, COUNT(DISTINCT CASE WHEN m.engine='openai' THEN m.answer_id END) AS e_openai, COUNT(DISTINCT CASE WHEN m.engine='perplexity' THEN m.answer_id END) AS e_perplexity, COUNT(DISTINCT CASE WHEN m.engine='gemini' THEN m.answer_id END) AS e_gemini, COUNT(DISTINCT CASE WHEN m.engine='claude' THEN m.answer_id END) AS e_claude FROM mentions m JOIN brands b ON b.id = m.brand_id WHERE m.run_id = ? GROUP BY b.id ORDER BY ans DESC, firsts DESC, avgpos ASC").bind(runId).all()).results;
  const missing = (await env.DB.prepare('SELECT name, booth FROM brands WHERE category_id = ? AND exhibitor = 1 AND id NOT IN (SELECT DISTINCT brand_id FROM mentions WHERE run_id = ? AND brand_id IS NOT NULL) ORDER BY name').bind(run.category_id, runId).all()).results;
  const domains = (await env.DB.prepare("SELECT domain, COUNT(DISTINCT answer_id) AS n FROM citations WHERE run_id = ? AND domain <> '' GROUP BY domain ORDER BY n DESC LIMIT 15").bind(runId).all()).results;
  const unmatched = (await env.DB.prepare('SELECT COUNT(*) AS n FROM mentions WHERE run_id = ? AND brand_id IS NULL').bind(runId).first()).n;
  const nE = {}; for (const pe of perEngine) nE[pe.engine] = pe.n;
  let wsum = 0; for (const e in nE) wsum += (WEIGHT[e] || 0);
  for (const r of rows) { let s = 0; for (const e in nE) if (nE[e]) s += (WEIGHT[e] || 0) * (r['e_' + e] || 0) / nE[e]; r.score = wsum ? s / wsum : 0; }
  if (perEngine.length > 1) rows.sort(function (a, b) { return b.score - a.score || b.ans - a.ans; });
  return { run: run, tot: tot, perEngine: perEngine, rows: rows.filter(function (r) { return r.kind !== 'adjacent'; }), adjacent: rows.filter(function (r) { return r.kind === 'adjacent'; }), missing: missing, domains: domains, unmatched: unmatched };
}

function leagueTable(d, limit) {
  const rows = limit ? d.rows.slice(0, limit) : d.rows;
  let h = '<table><tr><th>#</th><th>Brand</th><th class="n">AI visibility score</th><th class="n">Answers naming it</th><th class="n">Named first</th><th class="n">Avg position</th>';
  for (const e of ENGINES) h += '<th class="n">' + LABEL[e] + '</th>';
  h += '</tr>';
  rows.forEach(function (r, i) {
    const pct = d.tot ? Math.round(100 * r.ans / d.tot) : 0;
    h += '<tr><td>' + (i + 1) + '</td><td>' + esc(r.name) + (r.exhibitor ? ' <span class="tag">METSTRADE ' + esc(r.booth || '') + '</span>' : '') + '</td><td class="n"><b>' + Math.round(100 * (r.score || 0)) + '</b></td><td class="n">' + r.ans + ' (' + pct + '%)</td><td class="n">' + (r.firsts || 0) + '</td><td class="n">' + (r.avgpos ? Number(r.avgpos).toFixed(1) : '') + '</td>';
    for (const e of ENGINES) h += '<td class="n">' + (r['e_' + e] || 0) + '</td>';
    h += '</tr>';
  });
  return h + '</table><p class="muted">AI visibility score: the share of answers naming the brand on each assistant, weighted by how widely that assistant is used (ChatGPT 71%, Gemini 19%, Claude 7%, Perplexity 3%), out of 100. The four assistants cover about 95% of AI assistant use. Microsoft Copilot is not included because there is no public way to run these questions on it. Google AI Overviews cannot be queried directly, so Gemini stands in for Google.</p>';
}

function authed(req, env) {
  if (!env.ADMIN_KEY) return false;
  const h = req.headers.get('authorization') || '';
  if (h.indexOf('Basic ') !== 0) return false;
  let dec = ''; try { dec = atob(h.slice(6)); } catch (e) { return false; }
  return dec.slice(dec.indexOf(':') + 1) === env.ADMIN_KEY;
}

function csvCell(v) { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }

async function adminPage(env, msg) {
  const runs = (await env.DB.prepare("SELECT r.id, r.category_id, r.label, r.created_at, r.status, SUM(j.status='done') AS done, SUM(j.status='pending') AS pending, SUM(j.status='running') AS running, SUM(j.status='error') AS err, COUNT(j.id) AS total FROM runs r LEFT JOIN jobs j ON j.run_id = r.id GROUP BY r.id ORDER BY r.id DESC LIMIT 20").all()).results;
  const cands = (await env.DB.prepare("SELECT * FROM candidates WHERE status = 'pending' ORDER BY seen DESC, raw_name LIMIT 100").all()).results;
  const errs = (await env.DB.prepare('SELECT id, run_id, engine, status, error FROM jobs WHERE error IS NOT NULL ORDER BY id DESC LIMIT 10').all()).results;
  const cats = (await env.DB.prepare('SELECT * FROM categories ORDER BY name').all()).results;
  let h = '<h1>AI visibility tracker: admin</h1>';
  if (msg) h += '<p><b>' + esc(msg) + '</b></p>';
  const leads = (await env.DB.prepare('SELECT * FROM checks ORDER BY created_at DESC LIMIT 50').all()).results;
  h += '<h2>Free checks (latest ' + leads.length + ')</h2>' + (leads.length ? '<table><tr><th>When</th><th>Company</th><th>Sells</th><th>Email</th><th class="n">Named</th><th>Wants report</th><th class="n">Cost $</th></tr>' + leads.map(function (l) { return '<tr><td>' + esc(String(l.created_at).slice(0, 16)) + '</td><td><a href="/check/r/' + esc(l.id) + '">' + esc(l.company) + '</a></td><td>' + esc(l.product) + '</td><td>' + esc(l.email || '') + '</td><td class="n">' + (l.named == null ? '' : l.named + '/3') + '</td><td>' + (l.interest ? 'yes' : '') + '</td><td class="n">' + (l.cost_usd == null ? '' : l.cost_usd) + '</td></tr>'; }).join('') + '</table>' : '<p class="muted">None yet.</p>');
  let lds = []; try { lds = (await env.DB.prepare('SELECT * FROM leads ORDER BY id DESC LIMIT 50').all()).results; } catch (e) {}
  h += '<h2>Plan requests and category votes (latest ' + lds.length + ')</h2>' + (lds.length ? '<table><tr><th>When</th><th>Type</th><th>Plan or category</th><th>Company</th><th>Email</th><th>Website</th><th>Note</th></tr>' + lds.map(function (l) { return '<tr><td>' + esc(String(l.created_at).slice(0, 16)) + '</td><td>' + esc(l.kind) + '</td><td>' + esc(l.value || '') + '</td><td>' + esc(l.company || '') + '</td><td>' + esc(l.email || '') + '</td><td>' + esc(l.website || '') + '</td><td>' + esc(l.note || '') + '</td></tr>'; }).join('') + '</table>' : '<p class="muted">None yet.</p>');
  h += '<p class="muted">Keys set: ' + ENGINES.map(function (e) { return LABEL[e] + (env[KEYNAME[e]] ? ' yes' : ' <span class="err">no</span>'); }).join(' &middot; ') + ' &middot; Admin key yes. Jobs are processed two a minute automatically.</p>';
  h += '<h2>Start a run</h2>';
  for (const c of cats) h += '<form method="post" action="/admin/run"><input type="hidden" name="cat" value="' + esc(c.id) + '"><input type="hidden" name="limit" value="5"><button>' + esc(c.name) + ': test run, 5 questions</button></form><form method="post" action="/admin/run"><input type="hidden" name="cat" value="' + esc(c.id) + '"><input type="hidden" name="limit" value="1000"><button>' + esc(c.name) + ': full run, all questions</button></form>';
  h += ' <form method="post" action="/admin/tick"><button>Process the next 2 jobs now</button></form>';
  h += '<h2>Runs</h2><table><tr><th>Run</th><th>Category</th><th>Started (UTC)</th><th>Status</th><th class="n">Done</th><th class="n">Waiting</th><th class="n">Errors</th><th>View</th></tr>';
  for (const r of runs) h += '<tr><td>' + r.id + '</td><td>' + esc(r.category_id) + '</td><td>' + esc(r.created_at) + '</td><td>' + esc(r.status) + '</td><td class="n">' + (r.done || 0) + ' / ' + r.total + '</td><td class="n">' + ((r.pending || 0) + (r.running || 0)) + '</td><td class="n">' + (r.err || 0) + '</td><td><a href="/admin/league?run=' + r.id + '">League</a> &middot; <a href="/admin/answers?run=' + r.id + '">Answers</a> &middot; <a href="/admin/export.csv?run=' + r.id + '">CSV</a></td></tr>';
  h += '</table>';
  h += '<h2>New brand names to approve (' + cands.length + ')</h2>';
  if (!cands.length) h += '<p class="muted">Nothing waiting.</p>';
  else {
    h += '<table><tr><th>Name as the AI wrote it</th><th>Category</th><th class="n">Times seen</th><th>Action</th></tr>';
    for (const c of cands) {
      const brands = (await env.DB.prepare('SELECT id, name FROM brands WHERE category_id = ? ORDER BY name').bind(c.category_id).all()).results;
      h += '<tr><td>' + esc(c.raw_name) + '</td><td>' + esc(c.category_id) + '</td><td class="n">' + c.seen + '</td><td>'
        + '<form method="post" action="/admin/candidate"><input type="hidden" name="id" value="' + c.id + '"><input type="hidden" name="act" value="approve"><button>Add as new brand</button></form>'
        + '<form method="post" action="/admin/candidate"><input type="hidden" name="id" value="' + c.id + '"><input type="hidden" name="act" value="alias"><select name="brand">' + brands.map(function (b) { return '<option value="' + b.id + '">' + esc(b.name) + '</option>'; }).join('') + '</select><button>Same as</button></form>'
        + '<form method="post" action="/admin/candidate"><input type="hidden" name="id" value="' + c.id + '"><input type="hidden" name="act" value="reject"><button>Not a supplier</button></form></td></tr>';
    }
    h += '</table>';
  }
  if (errs.length) { h += '<h2>Recent errors</h2><table><tr><th>Job</th><th>Run</th><th>Assistant</th><th>Status</th><th>Error</th></tr>'; for (const e of errs) h += '<tr><td>' + e.id + '</td><td>' + e.run_id + '</td><td>' + esc(LABEL[e.engine] || e.engine) + '</td><td>' + esc(e.status) + '</td><td class="err">' + esc(e.error) + '</td></tr>'; h += '</table>'; }
  h += '<p class="muted">Public pages: <a href="/league/stabilisers">/league/stabilisers</a> &middot; <a href="/league/decking">/league/decking</a> &middot; <a href="/league/lighting">/league/lighting</a> &middot; <a href="/league/brokerage">/league/brokerage</a> &middot; <a href="/league/tenders">/league/tenders</a> &middot; <a href="/league">/league/</a> &middot; <a href="/admin/sources">Sources by month</a></p>';
  return page('AI tracker admin', h);
}

const SRC_TYPE = { 'obmagazine.media': 'Trade press', 'boatinternational.com': 'Trade press', 'superyachttimes.com': 'Trade press', 'superyachtnews.com': 'Trade press', 'dockwalk.com': 'Trade press', 'superyachtpartners.com': 'Trade press', 'yachtingmagazine.com': 'Trade press', 'thesuperyachtlife.com': 'Trade press', 'metstrade.com': 'Directory / show', 'yachting-pages.com': 'Directory / show', 'superyachtservicesguide.com': 'Directory / show', 'nauticexpo.com': 'Directory / show', 'yotspot.com': 'Directory / show', 'youtube.com': 'Video', 'en.wikipedia.org': 'Reference' };
async function adminSources(env, csv) {
  const runs = (await env.DB.prepare("SELECT r.id, r.category_id AS cat, c.name AS cname, substr(r.created_at, 1, 7) AS ym, (SELECT COUNT(*) FROM answers a WHERE a.run_id = r.id) AS n FROM runs r JOIN categories c ON c.id = r.category_id WHERE COALESCE(r.label, '') NOT LIKE '%test%' AND EXISTS (SELECT 1 FROM answers a WHERE a.run_id = r.id) ORDER BY (r.label = 'monthly') DESC, r.id DESC").all()).results;
  const pick = {};
  for (const r of runs) { const k = r.ym + '|' + r.cat; if (!pick[k]) pick[k] = r; }
  let use = Object.keys(pick).map(function (k) { return pick[k]; });
  if (!use.length) return page('Sources by month', '<p><a href="/admin">&larr; Admin</a></p><p>No runs yet.</p>');
  const allMonths = Array.from(new Set(use.map(function (r) { return r.ym; }))).sort();
  const months = csv ? allMonths : allMonths.slice(-6);
  use = use.filter(function (r) { return months.indexOf(r.ym) >= 0; });
  const byId = {}; for (const r of use) byId[r.id] = r;
  const ids = use.map(function (r) { return r.id; });
  const stmt = env.DB.prepare('SELECT run_id, domain, COUNT(DISTINCT answer_id) AS n FROM citations WHERE run_id IN (' + ids.map(function () { return '?'; }).join(',') + ') GROUP BY run_id, domain');
  const rows = (await stmt.bind.apply(stmt, ids).all()).results;
  const latest = months[months.length - 1], prev = months.length > 1 ? months[months.length - 2] : null;
  const tot = {}, cnt = {}, catCnt = {}, cats = [];
  for (const r of use) { tot[r.ym] = (tot[r.ym] || 0) + r.n; if (r.ym === latest) cats.push({ id: r.cat, name: r.cname, n: r.n }); }
  for (const x of rows) {
    const r = byId[x.run_id]; if (!r || !x.domain) continue;
    cnt[x.domain] = cnt[x.domain] || {}; cnt[x.domain][r.ym] = (cnt[x.domain][r.ym] || 0) + x.n;
    if (r.ym === latest) { catCnt[x.domain] = catCnt[x.domain] || {}; catCnt[x.domain][r.cat] = x.n; }
  }
  if (csv) {
    const lines = ['month,category,run,website,type,answers_citing,answers_in_run'];
    for (const x of rows) { const r = byId[x.run_id]; if (!r) continue; lines.push([r.ym, r.cname, r.id, x.domain, SRC_TYPE[x.domain] || '', x.n, r.n].map(csvCell).join(',')); }
    return new Response(lines.join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="sources-by-month.csv"' } });
  }
  function pct(n, d) { return d ? Math.round(n / d * 1000) / 10 : 0; }
  const doms = Object.keys(cnt).sort(function (a, b) { return ((cnt[b][latest] || 0) - (cnt[a][latest] || 0)) || a.localeCompare(b); }).slice(0, 40);
  cats.sort(function (a, b) { return a.name.localeCompare(b.name); });
  let h = '<p><a href="/admin">&larr; Admin</a></p><h1>Sources by month</h1>';
  h += '<p class="muted">The websites the assistants cite, counted as answers citing each site at least once, and as a share of that month&#39;s answers. Each month uses that month&#39;s monthly run per category, or before monthly runs began, the latest full run that is not a test. ' + months.map(function (m) { return esc(m) + ': ' + (tot[m] || 0) + ' answers'; }).join(' &middot; ') + '. <a href="/admin/sources.csv">Download every month (CSV)</a></p>';
  h += '<h2>Month by month (top 40)</h2><table><tr><th>Website</th><th>Type</th>' + months.map(function (m) { return '<th class="n">' + esc(m) + '</th>'; }).join('') + '<th class="n">Change</th></tr>';
  for (const d of doms) {
    h += '<tr><td>' + esc(d) + '</td><td>' + esc(SRC_TYPE[d] || '') + '</td>';
    for (const m of months) { const n = cnt[d][m] || 0; h += '<td class="n">' + (n ? n + ' <span class="muted">(' + pct(n, tot[m]) + '%)</span>' : '&ndash;') + '</td>'; }
    let ch = '&ndash;';
    if (prev) { const diff = Math.round((pct(cnt[d][latest] || 0, tot[latest]) - pct(cnt[d][prev] || 0, tot[prev])) * 10) / 10; ch = (diff > 0 ? '+' : '') + diff + ' pts'; }
    h += '<td class="n">' + ch + '</td></tr>';
  }
  h += '</table><h2>' + esc(latest) + ' by category</h2><table><tr><th>Website</th>' + cats.map(function (c) { return '<th class="n">' + esc(c.name) + ' <span class="muted">(' + c.n + ' answers)</span></th>'; }).join('') + '</tr>';
  for (const d of doms) { h += '<tr><td>' + esc(d) + '</td>' + cats.map(function (c) { const n = (catCnt[d] || {})[c.id] || 0; return '<td class="n">' + (n ? n + ' <span class="muted">(' + pct(n, c.n) + '%)</span>' : '&ndash;') + '</td>'; }).join('') + '</tr>'; }
  h += '</table><p class="muted">Change compares each site&#39;s share with the previous month, in percentage points, so months with different numbers of questions compare fairly.</p>';
  return page('Sources by month', h);
}

async function buyTable(env, runId) {
  const den = (await env.DB.prepare('SELECT a.engine, COUNT(*) AS n, SUM(COALESCE(p.weight, 1)) AS w FROM answers a JOIN prompts p ON p.id = a.prompt_id WHERE a.run_id = ? GROUP BY a.engine').bind(runId).all()).results;
  const num = (await env.DB.prepare("SELECT b.id, b.name, b.exhibitor, m.engine, COUNT(*) AS n, SUM(COALESCE(p.weight, 1)) AS w FROM (SELECT DISTINCT answer_id, brand_id, engine FROM mentions WHERE run_id = ? AND brand_id IS NOT NULL) m JOIN brands b ON b.id = m.brand_id AND b.kind = 'maker' JOIN answers a ON a.id = m.answer_id JOIN prompts p ON p.id = a.prompt_id GROUP BY b.id, m.engine").bind(runId).all()).results;
  const dn = {}, dw = {}; let ws = 0;
  for (const d of den) { dn[d.engine] = d.n; dw[d.engine] = d.w; ws += WEIGHT[d.engine] || 0; }
  const S = {};
  for (const r of num) { if (!dn[r.engine] || !ws) continue; const x = S[r.id] || (S[r.id] = { name: r.name, ex: r.exhibitor, eq: 0, buy: 0 }); x.eq += (WEIGHT[r.engine] || 0) * r.n / dn[r.engine] / ws; x.buy += (WEIGHT[r.engine] || 0) * r.w / dw[r.engine] / ws; }
  const arr = Object.keys(S).map(function (k) { return S[k]; });
  const eqO = arr.slice().sort(function (a, b) { return b.eq - a.eq; });
  arr.sort(function (a, b) { return b.buy - a.buy; });
  const tiers = (await env.DB.prepare('SELECT COALESCE(p.weight, 1) AS w, COUNT(DISTINCT p.id) AS n FROM answers a JOIN prompts p ON p.id = a.prompt_id WHERE a.run_id = ? GROUP BY COALESCE(p.weight, 1) ORDER BY w DESC').bind(runId).all()).results;
  let h = '<h2>Buying-questions score</h2><p class="muted">The same score with each question weighted by buying value: shortlist questions count 3, compare questions 2, research questions 1. This run: ' + tiers.map(function (x) { return x.n + ' questions at weight ' + x.w; }).join(', ') + '. The public league stays on equal weights.</p>';
  h += '<table><tr><th>#</th><th>Brand</th><th class="n">Buying score</th><th class="n">Equal score</th><th class="n">Equal rank</th><th class="n">Move</th></tr>';
  arr.slice(0, 25).forEach(function (r, i) { const er = eqO.indexOf(r) + 1; const mv = er - (i + 1); h += '<tr><td>' + (i + 1) + '</td><td>' + esc(r.name) + (r.ex ? ' <span class="tag">exhibitor</span>' : '') + '</td><td class="n">' + Math.round(r.buy * 100) + '</td><td class="n">' + Math.round(r.eq * 100) + '</td><td class="n">' + er + '</td><td class="n">' + (mv > 0 ? '+' + mv : (mv === 0 ? '&ndash;' : mv)) + '</td></tr>'; });
  return h + '</table>';
}

async function resolveCandidate(env, f) {
  const c = await env.DB.prepare('SELECT * FROM candidates WHERE id = ?').bind(Number(f.get('id'))).first();
  if (!c) return 'Not found';
  const act = f.get('act');
  let bid = null;
  if (act === 'approve') {
    const r = await env.DB.prepare('INSERT INTO brands (category_id, name, aliases, exhibitor) VALUES (?,?,?,0)').bind(c.category_id, c.raw_name, '[]').run();
    bid = r.meta.last_row_id;
  } else if (act === 'alias') {
    bid = Number(f.get('brand'));
    const b = await env.DB.prepare('SELECT aliases FROM brands WHERE id = ?').bind(bid).first();
    let al = []; try { al = JSON.parse(b.aliases || '[]'); } catch (e) {}
    if (al.indexOf(c.raw_name) < 0) al.push(c.raw_name);
    await env.DB.prepare('UPDATE brands SET aliases = ? WHERE id = ?').bind(JSON.stringify(al), bid).run();
  } else {
    await env.DB.prepare("UPDATE candidates SET status = 'rejected' WHERE id = ?").bind(c.id).run();
    return 'Marked as not a supplier: ' + c.raw_name;
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE candidates SET status = ?, brand_id = ? WHERE id = ?').bind(act === 'approve' ? 'approved' : 'alias', bid, c.id),
    env.DB.prepare('UPDATE mentions SET brand_id = ? WHERE brand_id IS NULL AND norm = ? AND run_id IN (SELECT id FROM runs WHERE category_id = ?)').bind(bid, c.norm, c.category_id)
  ]);
  return (act === 'approve' ? 'Added ' : 'Linked ') + c.raw_name;
}


// ---- Free AI check (/check) ----
const CK_CSS = 'body{font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;color:#0E1A24;background:#F6F7F6;line-height:1.5}.top{background:#0E1A24;color:#fff;padding:18px 24px}.top a{color:#fff;text-decoration:none;font-weight:700}.top span{color:#C9D3DB;font-size:14px}.wrap{max-width:760px;margin:0 auto;padding:32px 20px 64px}h1{font-size:30px;line-height:1.15;margin:0 0 10px}h2{font-size:20px;margin:0 0 10px}p{margin:0 0 12px}.muted{color:#4A5A66;font-size:14px}.card{background:#fff;border-radius:14px;padding:20px 22px;margin:14px 0;box-shadow:0 1px 2px rgba(14,26,36,.06)}label{display:block;font-weight:600;font-size:15px;margin:14px 0 6px}input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #C9D3DB;border-radius:10px;font-size:16px}button{background:#0B6E99;color:#fff;border:0;border-radius:10px;padding:14px 22px;font-size:16px;font-weight:700;cursor:pointer;margin-top:18px;min-height:48px}.chip{display:inline-block;padding:3px 10px;border-radius:999px;font-size:13px;font-weight:700}.yes{background:#0B6E99;color:#fff}.no{background:#F6D2BC;color:#6B2A08}.big{font-size:44px;font-weight:700;line-height:1.1}.lock{background:#0E1A24;color:#fff}.lock li{margin:6px 0;color:#D5DEE5}.lock .muted{color:#C9D3DB}.lock input{border-color:#4A5A66}.err{color:#a02020;font-weight:600}a{color:#0B6E99}.lock a{color:#8FD0EC}';
function ckPageOld(title, body, indexable, refresh) {
  return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + (indexable ? '' : '<meta name="robots" content="noindex">') + (refresh ? '<meta http-equiv="refresh" content="' + refresh + '">' : '') + '<title>' + esc(title) + '</title><style>' + CK_CSS + '</style></head><body><div class="top"><a href="/">YachtingSignals</a> <span>&middot; which suppliers the AI assistants recommend</span></div><div class="wrap">' + body + '</div></body></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
const CK_EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
function ckForm(msg) {
  return '<h1>Does ChatGPT recommend your company?</h1><p>Buyers now ask ChatGPT for supplier shortlists. Tell us your company and what you sell, and we will ask free ChatGPT three buyer questions, with web search on, and show you whether it named you and who it named instead.</p>' + (msg ? '<p class="err">' + esc(msg) + '</p>' : '') +
    '<form method="post" action="/check" class="card"><label for="company">Company name</label><input id="company" name="company" required maxlength="80" autocomplete="organization">' +
    '<label for="product">What you sell</label><input id="product" name="product" required maxlength="80" placeholder="e.g. gyro stabilisers, yacht tenders, teak decking, crew placement">' +
    '<label for="website">Your website (optional, helps us spot you)</label><input id="website" name="website" maxlength="120" placeholder="example.com">' +
    '<label for="email">Email (optional, if you would like the full report later)</label><input id="email" name="email" type="email" maxlength="120" autocomplete="email">' +
    '<button type="submit">Run my free check</button></form>' +
    '<p class="muted">Takes about a minute. Up to three free checks a day. We keep what you enter and the answers so we can show your result; your email is only used to send you results.</p>';
}
function ckQuestions(product) {
  const p = product.trim();
  return [
    'Who are the leading suppliers of ' + p + ' for superyachts?',
    'Which suppliers of ' + p + ' should a superyacht shipyard or refit project manager shortlist?',
    'Which companies supplying ' + p + ' do superyacht captains and project managers recommend in the Mediterranean?'
  ];
}
function ckKeys(company, website) {
  const keys = [];
  const words = String(company || '').toLowerCase().split(/[\s,.]+/).filter(function (w) { return w && ['ltd', 'limited', 'llc', 'inc', 'gmbh', 'srl', 'bv', 'sas', 'sarl', 'spa', 'plc', 'sa', 'ag', 'oy', 'ab', 'as'].indexOf(w) < 0; });
  const c = norm(words.join(' ')); if (c.length >= 3) keys.push(c);
  const full = norm(company); if (full.length >= 3 && keys.indexOf(full) < 0) keys.push(full);
  const w = String(website || '').trim();
  if (w) { const d = domainOf(/^https?:/i.test(w) ? w : 'https://' + w).split('.')[0]; const dn = norm(d); if (dn.length >= 4 && keys.indexOf(dn) < 0) keys.push(dn); }
  return keys;
}
function ckFind(names, keys) {
  for (let i = 0; i < names.length; i++) {
    const k = norm(names[i]); if (!k) continue;
    for (const key of keys) { if (k === key || (key.length >= 5 && k.indexOf(key) >= 0) || (k.length >= 5 && key.indexOf(k) >= 0)) return i; }
  }
  return -1;
}
async function ckRun(env, c) {
  const keys = ckKeys(c.company, c.website);
  let cost = 0;
  const out = await Promise.all(ckQuestions(c.product).map(async function (q) {
    try {
      const a = await ASK.openai(env, q);
      const u = usageOf(a.usage);
      cost += Math.max(0, u.inp - u.cached) * 0.2e-6 + u.cached * 0.02e-6 + u.out * 1.2e-6 + u.s * 0.01;
      let names = [];
      try { names = await extractBrands(env, c.product, a.text || ''); cost += 0.001; } catch (e) {}
      const doms = []; for (const x of (a.cites || [])) if (x.domain && doms.indexOf(x.domain) < 0) doms.push(x.domain);
      return { q: q, names: names.slice(0, 20), pos: ckFind(names, keys) + 1, sites: doms.length, doms: doms.slice(0, 15), model: a.model || '' };
    } catch (e) { return { q: q, error: String((e && e.message) || e).slice(0, 200) }; }
  }));
  const ok = out.filter(function (r) { return !r.error; });
  const named = ok.filter(function (r) { return r.pos > 0; }).length;
  await env.DB.prepare('UPDATE checks SET status = ?, result = ?, named = ?, cost_usd = ? WHERE id = ?').bind(ok.length ? 'done' : 'error', JSON.stringify(out), named, Math.round(cost * 10000) / 10000, c.id).run();
}
function ckTopRival(r) {
  const counts = {}, label = {}, canon = [];
  for (const x of r) {
    if (x.error || !x.names) continue;
    const seen = {};
    x.names.forEach(function (n, i) {
      if (i === x.pos - 1) return;
      const k = norm(n); if (!k) return;
      let c = null;
      for (const ck of canon) { if (ck === k || (ck.length >= 5 && k.indexOf(ck) === 0) || (k.length >= 5 && ck.indexOf(k) === 0)) { c = ck; break; } }
      if (!c) { c = k; canon.push(k); label[k] = n; }
      if (!seen[c]) { seen[c] = 1; counts[c] = (counts[c] || 0) + 1; }
    });
  }
  let best = null; for (const ck of canon) if (!best || counts[ck] > counts[best]) best = ck;
  return best ? { name: label[best], n: counts[best] } : null;
}
function ckTopSite(r, keys) {
  const counts = {}, order = [];
  for (const x of r) {
    if (x.error) continue;
    const seen = {};
    (x.doms || []).forEach(function (d) { if (seen[d]) return; seen[d] = 1; if (!(d in counts)) { counts[d] = 0; order.push(d); } counts[d]++; });
  }
  let best = null;
  for (const d of order) { if (keys.indexOf(norm(d.split('.')[0])) >= 0) continue; if (!best || counts[d] > counts[best]) best = d; }
  return best ? { domain: best, n: counts[best], total: order.length } : null;
}
function ckResult(c) {
  let r = []; try { r = JSON.parse(c.result || '[]'); } catch (e) {}
  const ok = r.filter(function (x) { return !x.error; });
  const named = ok.filter(function (x) { return x.pos > 0; }).length;
  let h = '<p class="muted">Free check for</p><h1>' + esc(c.company) + '</h1><p class="muted">' + esc(c.product) + ' &middot; asked of free ChatGPT, with web search on, on ' + esc(String(c.created_at).slice(0, 10)) + '</p>';
  const verdict = named === 0 ? 'When a buyer asks ChatGPT these questions, you are not on its shortlist. ChatGPT carries about 71% of AI assistant use, so this is the gap that costs you most.'
    : (named < ok.length ? 'You are on some of ChatGPT&#39;s shortlists but not all of them. ChatGPT carries about 71% of AI assistant use, so each missing answer matters.'
    : 'ChatGPT named you every time. A full report shows whether that holds on Gemini, Claude and Perplexity, and whether it holds month to month.');
  h += '<div class="card"><div class="big">' + named + ' of ' + ok.length + '</div><p>ChatGPT answers that named ' + esc(c.company) + '.</p><p class="muted">' + verdict + '</p></div>';
  const rival = ckTopRival(r), site = ckTopSite(r, ckKeys(c.company, c.website));
  if (rival || site) {
    h += '<div class="card"><h2>At a glance</h2>';
    if (rival) h += '<p><b>' + esc(rival.name) + '</b> was named in ' + rival.n + ' of ' + ok.length + ' answers. You were named in ' + named + '.</p>';
    if (site) h += '<p>The website ChatGPT relied on most: <b>' + esc(site.domain) + '</b>, cited in ' + site.n + ' of ' + ok.length + ' answers. Being covered there is one of the quickest ways onto its shortlist.' + (site.total > 1 ? ' The other ' + (site.total - 1) + ' websites it read are in the full report.' : '') + '</p>';
    h += '</div>';
  }
  for (const x of r) {
    h += '<div class="card"><p><b>&ldquo;' + esc(x.q) + '&rdquo;</b></p>';
    if (x.error) { h += '<p class="muted">ChatGPT did not answer this question, so it is not counted.</p></div>'; continue; }
    if (!x.names.length) { h += '<p class="muted">ChatGPT gave no supplier names for this question.</p></div>'; continue; }
    h += x.pos > 0 ? '<p><span class="chip yes">Named, #' + x.pos + ' of ' + x.names.length + '</span></p>' : '<p><span class="chip no">Not named</span> <span class="muted">' + x.names.length + ' suppliers named</span></p>';
    if (x.pos > 1) { const above = x.names.slice(0, x.pos - 1); h += '<p>Ranked above you: ' + esc(above.slice(0, 5).join(', ')) + (above.length > 5 ? ' and ' + (above.length - 5) + ' more' : '') + '</p>'; }
    else { const others = x.names.filter(function (n, i) { return i !== x.pos - 1; }).slice(0, 3); const rest = x.names.length - others.length - (x.pos > 0 ? 1 : 0); if (others.length) h += '<p>' + (x.pos === 1 ? 'You were named first. Also named: ' : 'Named instead: ') + esc(others.join(', ')) + (rest > 0 ? ' and ' + rest + ' more' : '') + '</p>'; }
    h += '<p class="muted">In the full report: the ' + (x.sites === 1 ? 'website' : x.sites + ' websites') + ' ChatGPT read for this answer' + (x.pos > 0 ? ', and exactly how it described you' : ', and where to get listed') + '.</p></div>';
  }
  h += '<div class="card lock" id="report"><h2>What a full report adds</h2><ul>' +
    '<li>The websites each assistant trusted for every answer, so you know where to get listed</li>' +
    '<li>How the AI describes your company, word for word, with errors flagged</li>' +
    '<li>Gemini, Claude and Perplexity as well as ChatGPT</li>' +
    '<li>Up to 100 buyer questions in your category, not 3</li>' +
    '<li>Your rank against competitors</li></ul>' +
    '<p class="muted">' + 'Leave your email and we will send you the full report for your category.' + (named < ok.length ? ' Missing from an answer that matters? We can write the content for that gap. <a href="/visibility-fix">Speak to us</a>, our rates are very reasonable.' : '') + '</p>';
  if (c.interest) h += '<p><b>Thank you. We will email the full report to ' + esc(c.email) + '.</b></p>';
  else h += '<form method="post" action="/check/r/' + esc(c.id) + '/report"><label for="email">Send me the full report</label><input id="email" name="email" type="email" required maxlength="120" value="' + esc(c.email || '') + '" placeholder="you@company.com"><button type="submit">Send me the report</button></form>';
  h += '</div><p class="muted">Answers come from ChatGPT&#39;s official connection and can differ slightly from what a signed-in user sees. <a href="/check">Check another company</a> &middot; <a href="/league">See the leagues</a></p>';
  return h;
}
async function ckStart(req, env) {
  const f = await req.formData();
  const company = String(f.get('company') || '').trim().slice(0, 80);
  const product = String(f.get('product') || '').trim().slice(0, 80);
  const website = String(f.get('website') || '').trim().slice(0, 120);
  const email = String(f.get('email') || '').trim().slice(0, 120);
  if (company.length < 2 || product.length < 3) return ckPage('Free check', ckForm('Please enter your company name and what you sell.'), true);
  if (email && !CK_EMAIL.test(email)) return ckPage('Free check', ckForm('That email address does not look right.'), true);
  const hb = await crypto.subtle.digest('SHA-256', new TextEncoder().encode((req.headers.get('cf-connecting-ip') || '') + '|ys'));
  const ip = Array.from(new Uint8Array(hb)).slice(0, 8).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  const mine = (await env.DB.prepare("SELECT COUNT(*) AS n FROM checks WHERE ip = ? AND created_at > datetime('now','-1 day')").bind(ip).first()).n;
  if (mine >= 3) return ckPage('Free check', ckForm('You have used your three free checks for today. Please come back tomorrow.'), true);
  const all = (await env.DB.prepare("SELECT COUNT(*) AS n FROM checks WHERE created_at > datetime('now','-1 day')").first()).n;
  if (all >= 150) return ckPage('Free check', ckForm('The free check is very busy today. Please try again tomorrow.'), true);
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  await env.DB.prepare('INSERT INTO checks (id, company, product, website, email, ip) VALUES (?,?,?,?,?,?)').bind(id, company, product, website, email, ip).run();
  return Response.redirect(new URL(req.url).origin + '/check/r/' + id, 303);
}
function ckWait(id, company) {
  return ckPage('Asking ChatGPT', '<h1>Asking ChatGPT about ' + esc(company) + '&hellip;</h1><p>Three buyer questions are going to free ChatGPT now, with web search on. It usually takes one to two minutes. This page updates on its own: please keep it open.</p><p class="muted" id="t">Working&hellip;</p><script>(function(){var u="/check/r/' + id + '";var s=Date.now();setInterval(function(){var el=document.getElementById("t");if(el)el.textContent="Working… "+Math.round((Date.now()-s)/1000)+" seconds";},1000);function poll(){fetch(u+"?state=1",{cache:"no-store"}).then(function(r){return r.text();}).then(function(t){if(t.indexOf("done")===0||t.indexOf("error")===0)location.replace(u);else setTimeout(poll,4000);}).catch(function(){setTimeout(poll,4000);});}fetch(u+"?go=1",{cache:"no-store"}).catch(function(){});setTimeout(poll,4000);})();</script><noscript><meta http-equiv="refresh" content="10"></noscript>');
}
async function ckShow(req, env, url) {
  const parts = url.pathname.split('/');
  const id = parts[3] || '';
  let c = await env.DB.prepare('SELECT * FROM checks WHERE id = ?').bind(id).first();
  if (!c) return ckPage('Not found', '<h1>Check not found</h1><p><a href="/check">Run a free check</a></p>');
  if (parts[4] === 'report' && req.method === 'POST') {
    const f = await req.formData();
    const email = String(f.get('email') || '').trim().slice(0, 120);
    if (CK_EMAIL.test(email)) await env.DB.prepare('UPDATE checks SET email = ?, interest = 1 WHERE id = ?').bind(email, id).run();
    return Response.redirect(url.origin + '/check/r/' + id + '#report', 303);
  }
  await env.DB.prepare("UPDATE checks SET status = 'pending' WHERE id = ? AND status = 'running' AND created_at < datetime('now','-4 minutes')").bind(id).run();
  c = await env.DB.prepare('SELECT * FROM checks WHERE id = ?').bind(id).first();
  if (url.searchParams.get('state') === '1') return new Response(String(c.status), { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
  if (c.status === 'pending' && url.searchParams.get('go') !== '1') return ckWait(id, c.company);
  if (c.status === 'pending') {
    const claimed = await env.DB.prepare("UPDATE checks SET status = 'running' WHERE id = ? AND status = 'pending'").bind(id).run();
    if (claimed.meta.changes) {
      try { await ckRun(env, c); } catch (e) { await env.DB.prepare("UPDATE checks SET status = 'error' WHERE id = ?").bind(id).run(); }
      return new Response('done', { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
    }
  }
  if (c.status === 'running' || c.status === 'pending') return ckWait(id, c.company);
  if (c.status === 'error') return ckPage('Free check', '<h1>Sorry, ChatGPT did not answer</h1><p>The check could not finish this time. <a href="/check">Please try again</a>.</p>');
  return ckPage('Free check: ' + c.company, ckResult(c));
}

// ---- Public site: shared look (19 Nov 2026) ----
const SITE_CSS = '.sect{display:flex;flex-wrap:wrap;gap:10px}.sect a{display:inline-flex;align-items:center;gap:8px;background:#fff;color:var(--sea2);border:2px solid var(--sea);border-radius:999px;padding:10px 18px;font-weight:800;text-decoration:none;min-height:46px}.sect a:hover{background:var(--sea);color:#fff}.demo{background:#fff;border-radius:20px;overflow:hidden;box-shadow:0 1px 2px rgba(31,50,64,.06),0 18px 48px rgba(31,50,64,.14);max-width:420px;margin-left:auto}.demo .bar0{display:flex;align-items:center;gap:6px;padding:12px 16px;background:#F3F6F8;border-bottom:1px solid #E6ECEF}.demo .bar0 i{width:10px;height:10px;border-radius:50%;background:#D5DDE2}.demo .bar0 span{margin-left:10px;font-size:13px;font-weight:700;color:var(--muted)}.demo .body{padding:20px 20px 8px}.bub.q{background:var(--sea);color:#fff;border-radius:18px 18px 4px 18px;padding:12px 16px;margin:0 0 16px 40px;font-size:15px;line-height:1.4}.ans .who{display:flex;align-items:center;gap:8px;font-weight:800;font-size:13px;color:var(--muted);margin-bottom:8px}.ans .dot{width:22px;height:22px;border-radius:50%;background:var(--ink)}.ans ol{list-style:none;margin:0;padding:0}.ans li{display:flex;align-items:center;gap:12px;padding:9px 0;border-bottom:1px solid #EEF1F3;font-weight:700;font-size:16px}.ans li b{flex:0 0 26px;height:26px;border-radius:50%;background:var(--mist);color:var(--sea2);display:flex;align-items:center;justify-content:center;font-size:13px}.ans li.more{font-weight:600;font-size:13px;color:var(--muted);border:0}.ans .you{display:flex;align-items:center;gap:12px;border:2px dashed var(--coral);border-radius:12px;padding:9px 12px;margin:10px 0 0;color:var(--coral);font-weight:800;text-decoration:none}.ans .you:hover{background:#FBEDE6}.ans .you b{flex:0 0 26px;height:26px;border-radius:50%;background:#FBEDE6;display:flex;align-items:center;justify-content:center;font-size:13px}.demo .cap{padding:12px 20px 18px;font-size:13px;color:var(--muted);line-height:1.45}:root{--ink:#1F3240;--body:#3A4A56;--muted:#4A5A66;--sea:#1F7A99;--sea2:#1F6E8A;--mist:#E6F1F4;--bg:#FBF8F3;--line:#ECE4D8;--coral:#A8462C}' +
  '*{box-sizing:border-box}body{margin:0;font-family:"Nunito Sans",system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg);line-height:1.55;font-size:16px}' +
  'a{color:var(--sea)}a:hover{color:#165C74}h1,h2,.serif{font-family:Fraunces,Georgia,serif;font-weight:600;line-height:1.12;margin:0 0 12px}h1{font-size:clamp(32px,5vw,52px)}h2{font-size:clamp(26px,3.4vw,32px)}h3{font-size:19px;font-weight:700;margin:0 0 8px}p{margin:0 0 12px}' +
  '.hd{background:#fff;border-bottom:1px solid var(--line);padding:12px 20px}.hd nav{max-width:1120px;margin:0 auto;display:flex;flex-wrap:wrap;gap:8px 24px;justify-content:space-between;align-items:center}' +
  '.logo{font-family:Fraunces,Georgia,serif;font-weight:700;font-size:22px;color:var(--ink);text-decoration:none}.nav{display:flex;flex-wrap:wrap;gap:4px 22px;align-items:center}.nav a{color:var(--body);text-decoration:none;font-weight:700;padding:10px 0}' +
  'button,.btn,.nav a.cta{display:inline-block;background:var(--sea);color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px;border:0;font-size:16px;cursor:pointer;min-height:46px;font-family:inherit;text-align:center}.nav a.cta{padding:10px 20px;min-height:0;color:#fff}button:hover,.btn:hover,.nav a.cta:hover{background:#165C74;color:#fff}form button{margin-top:16px}.row button{margin-top:0}' +
  '.wrap{max-width:1120px;margin:0 auto;padding:0 20px}.narrow{max-width:760px;margin:0 auto;padding:40px 20px 24px}' +
  '.hero{background:var(--mist);padding:60px 20px 100px}.hero>.in{max-width:1120px;margin:0 auto;display:flex;flex-wrap:wrap;gap:40px;align-items:flex-start}.hero-l{flex:999 1 520px;min-width:0}.hero-r{flex:1 1 320px;min-width:0}' +
  '.eyebrow{font-size:13px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--sea);margin:0 0 14px}.lead{font-size:19px;color:var(--body);max-width:640px}' +
  '.card{background:#fff;border-radius:20px;padding:22px 24px;margin:14px 0;box-shadow:0 1px 2px rgba(31,50,64,.05),0 6px 24px rgba(31,50,64,.06)}' +
  '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:20px}.grid4{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:20px}' +
  'label{display:block;font-weight:700;font-size:14px;color:var(--body);margin:12px 0 6px}input,select,textarea{width:100%;padding:12px;border:1px solid #C9D6DD;border-radius:12px;font-size:16px;font-family:inherit;color:var(--ink);background:#fff}' +
  '.row{display:flex;flex-wrap:wrap;gap:0 12px;align-items:flex-end}.row>div{flex:1 1 200px}.muted{color:var(--muted);font-size:14px}.err{color:#A02020;font-weight:700}.ok{background:#E3F1E8;color:#1E5631;border-radius:12px;padding:12px 16px;font-weight:700}' +
  '.chip{display:inline-block;padding:3px 10px;border-radius:999px;font-size:13px;font-weight:700}.yes{background:var(--sea);color:#fff}.no{background:#F6D9C8;color:#7A2E12}.big{font-family:Fraunces,Georgia,serif;font-size:44px;font-weight:700;line-height:1.1}' +
  '.lock{background:var(--sea2);color:#fff}.lock li{margin:6px 0}.lock .muted{color:#E3EEF2}.lock a{color:#fff}.lock label{color:#fff}.lock input{border-color:#fff}.lock button{background:#fff;color:var(--sea2)}' +
  'section.s{margin:72px 0}.stats{margin-top:-48px;position:relative}.stat .n{font-family:Fraunces,Georgia,serif;font-size:34px;font-weight:700}.stat .t{color:var(--body);font-size:15px}' +
  '.tbl{overflow-x:auto}table.lg{width:100%;min-width:600px;border-collapse:collapse;font-size:15px}table.lg th{text-align:left;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.05em;padding:10px 8px;border-bottom:1px solid #DDE3E7}table.lg td{padding:11px 8px;border-bottom:1px solid #EEF1F3}table.lg .n{text-align:right;font-variant-numeric:tabular-nums}' +
  '.bar{display:flex;align-items:center;gap:10px}.bar .tr{flex:1;height:10px;background:#EEF1F3;border-radius:5px;overflow:hidden;min-width:60px}.bar .fl{height:100%;border-radius:5px;background:var(--sea)}.bar .fl.nx{background:#E9B38F}.bar b{width:30px;text-align:right;font-variant-numeric:tabular-nums}' +
  '.key{display:inline-flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:14px;color:var(--muted)}.sw{width:14px;height:14px;border-radius:4px;display:inline-block;background:var(--sea)}.sw.nx{background:#E9B38F;margin-left:12px}' +
  '.steps>div{border-top:3px solid var(--sea);padding-top:14px}.step{font-weight:800;color:var(--sea);margin-bottom:6px}.pledge{background:#F3EADB;border-radius:18px;padding:18px 22px;margin-top:24px}' +
  '.price{display:flex;flex-direction:column;gap:10px;padding:28px;margin:0}.price ul{margin:0;padding-left:18px;flex:1;color:var(--body)}.price li{margin:5px 0}.amt{font-family:Fraunces,Georgia,serif;font-size:44px;font-weight:700;line-height:1}.amt span{font-family:"Nunito Sans",sans-serif;font-size:16px;font-weight:600;color:var(--muted)}' +
  '.tag{font-weight:800;font-size:15px;color:var(--sea)}.feat{background:var(--sea2);color:#fff}.feat ul,.feat .tag{color:#fff}.feat .amt span,.feat .muted{color:#E3EEF2}.feat .btn{background:#fff;color:var(--sea2)}.pro{border:2px solid var(--sea)}.fix .tag{color:var(--coral)}.fix .btn{background:#fff;color:var(--coral);border:2px solid #C4573A}.fix .btn:hover{background:#FBEDE6}' +
  '.badge{font-size:12px;font-weight:800;background:#fff;color:var(--sea2);padding:4px 10px;border-radius:999px}' +
  '.pills{display:flex;flex-wrap:wrap;gap:10px;border:0;padding:0;margin:0}.pills legend{font-weight:700;font-size:14px;color:var(--body);margin-bottom:10px}.pills label{display:inline-flex;align-items:center;gap:8px;border:1px solid #D8CFC2;border-radius:999px;padding:9px 16px;font-weight:600;background:#fff;margin:0;color:var(--ink);font-size:15px}.pills input{width:auto;margin:0}' +
  'details{border-bottom:1px solid var(--line);padding:16px 0}summary{font-weight:700;cursor:pointer;font-size:17px}details p{margin:10px 0 0;color:var(--body)}.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}' +
  '.ft{background:#1F4E63;color:#DCE8EE;padding:44px 20px 28px;margin-top:80px;font-size:14px}.ft a{color:#fff}.ft .cols{display:flex;flex-wrap:wrap;gap:28px 56px;justify-content:space-between}.ft .col{display:flex;flex-direction:column;gap:4px}.ft .hdr{color:#fff;font-weight:700;margin-bottom:4px}.ft .legal{border-top:1px solid #3A6A80;margin-top:28px;padding-top:18px;color:#C9DAE2;font-size:13px}';
const GTM_ID = 'GTM-T8KBR82H';
const GTM_HEAD = '<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag("js",new Date());dataLayer.push({"gtm.start":new Date().getTime(),event:"gtm.js"});</script><script async src="https://www.googletagmanager.com/gtm.js?id=' + GTM_ID + '"></script>';
const GTM_BODY = '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=' + GTM_ID + '" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>';
const SITE_HEAD = '<header class="hd"><nav aria-label="Main"><a class="logo" href="/">YachtingSignals</a><div class="nav"><a href="/league">Leagues</a><a href="/#how">How it works</a><a href="/#pricing">Pricing</a><a class="cta" href="/check">Free AI check</a></div></nav></header>';
const SITE_FOOT = '<footer class="ft"><div class="wrap" style="padding:0"><div class="cols"><div class="col" style="max-width:380px"><div class="serif" style="font-size:21px;color:#fff;font-weight:700">YachtingSignals</div><div>Which suppliers the AI assistants recommend. An independent monthly measurement, not a paid ranking.</div><a href="mailto:hello@yachtingsignals.com" style="font-weight:700">hello@yachtingsignals.com</a></div>' +
  '<div class="cols"><div class="col"><div class="hdr">Leagues</div><!--LEAGUE_LINKS--><span>More categories soon</span></div><div class="col"><div class="hdr">For suppliers</div><a href="/check">Free AI check</a><a href="/#pricing">Pricing</a><a href="/#how">How it works</a><a href="/insights">Insights</a><a href="/about">About</a></div><div class="col"><div class="hdr">Legal</div><a href="/privacy">Privacy</a></div></div></div>' +
  '<div class="legal">YachtingSignals is a trading name of TENFEET LTD, company number 09894030. Registered office: 128 City Road, London, EC1V 2NX. &copy; 2026 TENFEET LTD.</div></div></footer>';

// League links: built from active categories that have a public run, so new leagues appear in the footer and homepage automatically.
let LIVE_LEAGUES = null, LIVE_AT = 0;
const DEFAULT_LEAGUES = [{ id: 'stabilisers', name: 'Stabilisers' }, { id: 'decking', name: 'Decking and flooring' }, { id: 'lighting', name: 'Lighting' }, { id: 'brokerage', name: 'Brokerage and charter' }, { id: 'tenders', name: 'Tenders and limo tenders' }];
async function liveLeagueList(env) {
  const out = [];
  for (const c of (await env.DB.prepare("SELECT id, name FROM categories WHERE active = 1 ORDER BY (id = 'stabilisers') DESC, name").all()).results) { if (await publicRun(env, c.id)) out.push(c); }
  LIVE_LEAGUES = out; LIVE_AT = Date.now();
  return out;
}
function leagueLinks() { return (LIVE_LEAGUES && LIVE_LEAGUES.length ? LIVE_LEAGUES : DEFAULT_LEAGUES).map(function (c) { return '<a href="/league/' + esc(c.id) + '">' + esc(c.name) + '</a>'; }).join(''); }
function sitePage(title, body, o) {
  o = o || {};
  return new Response('<!doctype html><html lang="en"><head>' + GTM_HEAD + '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + (o.noindex ? '<meta name="robots" content="noindex">' : '') + (o.refresh ? '<meta http-equiv="refresh" content="' + o.refresh + '">' : '') + '<title>' + esc(title) + '</title>' + (o.desc ? '<meta name="description" content="' + esc(o.desc) + '">' : '') +
    '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Nunito+Sans:opsz,wght@6..12,400;6..12,600;6..12,700;6..12,800&display=swap" rel="stylesheet">' +
    (o.ld ? '<script type="application/ld+json">' + o.ld + '</script>' : '') + '<style>' + SITE_CSS + (o.css || '') + '</style></head><body>' + GTM_BODY + SITE_HEAD + body + SITE_FOOT.replace('<!--LEAGUE_LINKS-->', leagueLinks()) + '</body></html>', { status: o.status || 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
function ckPage(title, body, indexable, refresh) { return sitePage(title, '<main class="narrow">' + body + '</main>', { noindex: !indexable, refresh: refresh }); }
async function ipHash(req) { const hb = await crypto.subtle.digest('SHA-256', new TextEncoder().encode((req.headers.get('cf-connecting-ip') || '') + '|ys')); return Array.from(new Uint8Array(hb)).slice(0, 8).map(function (b) { return b.toString(16).padStart(2, '0'); }).join(''); }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function fmtDate(s, noDay) { const d = new Date(String(s).replace(' ', 'T') + 'Z'); if (isNaN(d)) return String(s).slice(0, 10); return (noDay ? '' : d.getUTCDate() + ' ') + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
async function publicRun(env, cat) {
  return await env.DB.prepare("SELECT id FROM runs WHERE category_id = ? AND status = 'done' AND EXISTS (SELECT 1 FROM answers WHERE answers.run_id = runs.id) AND (label = 'monthly' OR (COALESCE(label,'') NOT LIKE '%test%' AND NOT EXISTS (SELECT 1 FROM runs r2 WHERE r2.category_id = runs.category_id AND r2.label = 'monthly' AND r2.status = 'done' AND EXISTS (SELECT 1 FROM answers a2 WHERE a2.run_id = r2.id)))) ORDER BY (label = 'monthly') DESC, id DESC LIMIT 1").bind(cat).first();
}
function engList(d) { return d.perEngine.filter(function (e) { return e.n > 0 && ENGINES.indexOf(e.engine) >= 0; }).sort(function (a, b) { return (WEIGHT[b.engine] || 0) - (WEIGHT[a.engine] || 0); }); }
function engNames(d) { const l = engList(d).map(function (e) { return LABEL[e.engine]; }); return l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l.join(''); }
async function nQuestions(env, runId) { return (await env.DB.prepare('SELECT COUNT(DISTINCT prompt_id) AS n FROM answers WHERE run_id = ?').bind(runId).first()).n; }
function pubTable(d, limit) {
  const es = engList(d), rows = limit ? d.rows.slice(0, limit) : d.rows;
  let h = '<div class="tbl"><table class="lg"><thead><tr><th style="width:36px">#</th><th>Brand</th><th style="min-width:180px">AI visibility score</th>';
  for (const e of es) h += '<th class="n">' + esc(LABEL[e.engine]) + '</th>';
  h += '<th class="n">Named first</th></tr></thead><tbody>';
  rows.forEach(function (r, i) {
    const s = Math.round(100 * (r.score || 0));
    h += '<tr><td class="muted">' + (i + 1) + '</td><td><b>' + esc(r.name) + '</b></td><td><div class="bar"><div class="tr"><div class="fl' + (r.exhibitor ? '' : ' nx') + '" style="width:' + s + '%"></div></div><b>' + s + '</b></div></td>';
    for (const e of es) h += '<td class="n">' + (r['e_' + e.engine] || 0) + '/' + e.n + '</td>';
    h += '<td class="n">' + (r.firsts || 0) + '</td></tr>';
  });
  return h + '</tbody></table></div><p class="key" style="margin:12px 0 0"><span class="sw"></span>METSTRADE 2026 exhibitor <span class="sw nx"></span>Not exhibiting</p>';
}
const SCORE_NOTE = 'AI visibility score: the share of answers naming the brand on each assistant, weighted by how widely that assistant is used (ChatGPT 71%, Gemini 19%, Claude 7%, Perplexity 3%), out of 100. Together these four cover about 95% of AI assistant use. Microsoft Copilot is left out because there is no public way to run these questions on it, and Gemini stands in for Google&rsquo;s AI Overviews.';
async function leaguePage(env, cat) {
  if (!cat) {
    const cats = (await env.DB.prepare('SELECT id, name FROM categories WHERE active = 1 ORDER BY name').all()).results;
    let h = '<main class="wrap" style="padding-top:44px"><p class="eyebrow">League tables</p><h1>Who the AI assistants recommend</h1><p class="lead">Every month we ask ChatGPT, Gemini, Claude and Perplexity the same buyer questions for each category, with web search on, and publish the top 30. Nobody pays to be in a league.</p>';
    for (const c of cats) { if (await publicRun(env, c.id)) h += '<div class="card"><h3 style="margin:0"><a href="/league/' + esc(c.id) + '">' + esc(c.name) + '</a></h3></div>'; }
    h += '<div class="card"><h3>Is your company on ChatGPT&rsquo;s shortlist?</h3><a class="btn" href="/check">Run my free check</a></div></main>';
    return sitePage('League tables: who the AI assistants recommend | YachtingSignals', h, { desc: 'Monthly league tables of the superyacht suppliers ChatGPT, Gemini, Claude and Perplexity recommend to buyers.' });
  }
  const c = await env.DB.prepare('SELECT * FROM categories WHERE id = ?').bind(cat).first();
  if (!c || !c.active) return notFoundPage();
  const last = await publicRun(env, cat);
  let h = '<main class="wrap" style="padding-top:44px"><p class="eyebrow">League table</p><h1>Who the AI assistants recommend: ' + esc(c.name) + '</h1>';
  if (!last) return sitePage(c.name + ' | YachtingSignals', h + '<p>No results yet.</p></main>', { noindex: true });
  const d = await leagueData(env, last.id);
  const nQ = await nQuestions(env, last.id);
  h += '<p class="muted ys-dateline" style="font-size:14px;margin:-6px 0 14px">Updated <time datetime="' + esc(String(d.run.created_at || '').slice(0, 10)) + '">' + fmtDate(d.run.created_at) + '</time> &middot; Refreshed monthly</p>';
  h += '<p class="lead">The top ' + Math.min(30, d.rows.length) + ' brands from ' + d.tot + ' answers: ' + nQ + ' buyer questions asked of ' + engNames(d) + ' on ' + fmtDate(d.run.created_at) + ', with web search on. ' + (cat === 'brokerage' ? 'The questions are written the way a yacht buyer, seller or charter client would ask them.' : cat === 'tenders' ? 'The questions are written the way a yacht owner, captain or new-build project manager would ask them.' : 'The questions are written the way a shipyard buyer, naval architect or refit manager would ask them.') + '</p>';
  h += '<div class="card" style="padding:26px">' + pubTable(d, 30) + '</div>';
  h += '<div class="grid" style="margin-top:20px"><div class="card"><h3>How the score works</h3><p class="muted" style="margin:0">' + SCORE_NOTE + '</p></div><div class="card"><h3>Is your company on ChatGPT&rsquo;s shortlist?</h3><p style="color:var(--body)">Run a free check: three buyer questions on free ChatGPT, with web search on. It takes about a minute.</p><a class="btn" href="/check">Run my free check</a></div></div></main>';
  const ld = { '@context': 'https://schema.org', '@type': 'ItemList', name: 'Superyacht ' + c.name.toLowerCase() + ': brands most recommended by AI assistants, ' + fmtDate(d.run.created_at, true), itemListOrder: 'https://schema.org/ItemListOrderDescending', numberOfItems: Math.min(30, d.rows.length), itemListElement: d.rows.slice(0, 30).map(function (r, i) { return { '@type': 'ListItem', position: i + 1, name: r.name }; }) };
  return sitePage(leagueTitle(c.name), h, { desc: 'Which superyacht ' + c.name.toLowerCase() + ' brands ChatGPT, Gemini, Claude and Perplexity recommend to buyers, measured monthly by YachtingSignals.', ld: JSON.stringify(ld).replace(/</g, '\\u003c') });
}
function leagueTitle(n) { n = String(n || ''); if (/^[A-Z][a-z]/.test(n)) n = n.charAt(0).toLowerCase() + n.slice(1); n = n.replace(/\b(hvac)\b/gi, 'HVAC'); if (/^yacht /i.test(n)) n = n.slice(6); let t = 'Superyacht ' + n + ': AI league table | YachtingSignals'; if (t.length > 65) t = 'Superyacht ' + n + ' AI league | YachtingSignals'; if (t.length > 65) t = 'Superyacht ' + n + ' | YachtingSignals'; return t; }
function notFoundPage() { return sitePage('Page not found | YachtingSignals', '<main class="narrow"><h1>Page not found</h1><p><a href="/">Go to the homepage</a></p></main>', { status: 404, noindex: true }); }
// ===================== SERVICE SALES PAGES =====================
// STRIPE PAYMENT LINKS: paste each Stripe Payment Link between the quotes, e.g. 'https://buy.stripe.com/abc123'.
// While a link is empty, its Buy button jumps to the request form on the same offer page (#request), so no button is ever broken.
const STRIPE_LINKS = {
  report_december: '', // Monthly report, December offer: GBP 10 a month (shown until 31 December 2026)
  report_monthly: '',  // Monthly report, normal price: GBP 20 a month (used from 1 January 2027)
  report_yearly: '',   // Monthly report, yearly: GBP 100 a year for December 2026 sign-ups (December offer), GBP 200 a year founding price from 1 January 2027
  pro: '',             // Pro: GBP 79 a month, up to 150 questions (extra languages GBP 30 a month each)
  fix: ''              // Content for your gaps: no public price since 9 Dec 2026, quoted on request
};
// December offer on the monthly report: 50% off, shown until the end of 31 December 2026 (UK time), then the page goes back to GBP 20 by itself.
const DEC_OFFER_END = Date.UTC(2027, 0, 1);
function decOffer() { return false; } // December offer withdrawn 9 Dec 2026 (ali). Was: Date.now() < DEC_OFFER_END
const PLAN_PAGE = { report: 'pro', pro: 'pro', fix: 'visibility-fix' };
const PAGE_PLAN = { 'monthly-report': 'report', 'pro': 'pro', 'visibility-fix': 'fix' };
function buyHref(key, plan) { const l = STRIPE_LINKS[key]; return l ? l : '/' + (PLAN_PAGE[plan] || 'pro') + '#request'; }
function reportBuyKey() { return decOffer() ? 'report_december' : 'report_monthly'; }

const SALES_CSS = '.sp-hero{background:var(--mist);padding:52px 20px 64px}.sp-hero>.in{max-width:1120px;margin:0 auto;display:flex;flex-wrap:wrap;gap:36px 48px;align-items:flex-start}.sp-l{flex:999 1 520px;min-width:0}.sp-r{flex:1 1 320px;min-width:0}' +
  '.sp-crumb{font-size:14px;margin:0 0 18px;color:var(--muted)}.sp-crumb a{color:var(--muted)}.sp-ticks{list-style:none;padding:0;margin:22px 0 0;display:grid;gap:10px}.sp-ticks li{display:flex;gap:12px;align-items:flex-start;color:var(--body);font-size:17px}.sp-ticks li:before{content:"";flex:0 0 22px;height:22px;margin-top:2px;border-radius:50%;background:var(--sea) url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27%3E%3Cpath d=%27M6 12.5l4 4 8-9%27 fill=%27none%27 stroke=%27%23fff%27 stroke-width=%273%27 stroke-linecap=%27round%27 stroke-linejoin=%27round%27/%3E%3C/svg%3E") center/14px no-repeat}' +
  '.buy{background:#fff;border-radius:22px;padding:28px;box-shadow:0 1px 2px rgba(31,50,64,.06),0 18px 48px rgba(31,50,64,.14);display:flex;flex-direction:column;gap:12px}.buy .tag{margin:0}.buy .amt{font-size:52px}.buy .was{font-size:20px;color:var(--muted);text-decoration:line-through;font-family:"Nunito Sans",sans-serif;font-weight:700;margin-right:6px}' +
  '.buy .btn{width:100%;font-size:18px;padding:15px 22px;min-height:54px}.buy .alt{font-size:14px;text-align:center;margin:0}.buy .small{font-size:14px;color:var(--muted);margin:0;display:grid;gap:6px}.buy .small span:before{content:"\\2713";color:var(--sea);font-weight:800;margin-right:8px}' +
  '.offer-flag{align-self:flex-start;background:var(--coral);color:#fff;font-weight:800;font-size:13px;letter-spacing:.04em;text-transform:uppercase;padding:6px 12px;border-radius:999px}.offer-note{background:#FBEDE6;color:#7A2E12;border-radius:12px;padding:10px 14px;font-size:14px;font-weight:700;margin:0}' +
  '.feat-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:18px;margin-top:22px}.fc{background:#fff;border-radius:18px;padding:22px 24px;box-shadow:0 1px 2px rgba(31,50,64,.05),0 6px 24px rgba(31,50,64,.06)}.fc .ic{width:40px;height:40px;border-radius:12px;background:var(--mist);color:var(--sea2);display:flex;align-items:center;justify-content:center;font-weight:800;font-family:Fraunces,Georgia,serif;font-size:19px;margin-bottom:12px}.fc p{color:var(--body);margin:0}' +
  '.sp-sec{margin:64px 0}.sp-sec>p.sub{color:var(--body);max-width:760px}.quote{border-left:4px solid var(--sea);background:#fff;border-radius:0 18px 18px 0;padding:18px 22px;margin:0;color:var(--body)}.quote b{color:var(--ink)}' +
  '.cta-band{background:var(--sea2);color:#fff;border-radius:24px;padding:36px 32px;display:flex;flex-wrap:wrap;gap:20px 40px;align-items:center;justify-content:space-between;margin:64px 0 0}.cta-band h2{color:#fff;margin:0 0 6px}.cta-band p{color:#E3EEF2;margin:0}.cta-band .btn{background:#fff;color:var(--sea2);font-size:18px;padding:14px 28px}.cta-band .btn:hover{background:var(--mist);color:var(--sea2)}' +
  '.plans3{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:14px;margin-top:18px}.plans3 a{display:block;background:#fff;border:2px solid var(--line);border-radius:16px;padding:16px 18px;text-decoration:none;color:var(--ink)}.plans3 a:hover{border-color:var(--sea)}.plans3 a.on{border-color:var(--sea);background:var(--mist)}.plans3 b{display:block;font-size:16px}.plans3 span{color:var(--muted);font-size:14px}' +
  '.faq{max-width:820px}.sp-who{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:18px;margin-top:18px}';

function spTicks(a) { return '<ul class="sp-ticks">' + a.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul>'; }
function spFeat(a) { return '<div class="feat-grid">' + a.map(function (f, i) { return '<div class="fc"><div class="ic">' + (i + 1) + '</div><h3>' + f[0] + '</h3><p>' + f[1] + '</p></div>'; }).join('') + '</div>'; }
function spFaq(a) { return '<div class="faq">' + a.map(function (q) { return '<details><summary>' + q[0] + '</summary><p>' + q[1] + '</p></details>'; }).join('') + '</div>'; }
function spPlans(on) {
  const r = decOffer() ? '&pound;10 a month in December' : '&pound;20 a month';
  const all = [['pro', 'Pro', '&pound;79 a month'], ['visibility-fix', 'Content for your gaps', 'Very reasonable rates, just ask'], ['check', 'Free check', '3 questions on ChatGPT, free']];
  return '<section class="sp-sec"><h2>Compare the options</h2><div class="plans3">' + all.filter(function (p) { return !(on === 'pro' && p[0] === 'check'); }).map(function (p) { return '<a href="/' + p[0] + '"' + (p[0] === on ? ' class="on" aria-current="page"' : '') + '><b>' + p[1] + '</b><span>' + p[2] + '</span></a>'; }).join('') + '</div></section>';
}
const SP_RUN_FINDINGS = '<div class="sp-who">' +
  '<p class="quote"><b>Each assistant tells a different story.</b> In the December 2026 brokerage run, Y.CO was named in 20 of 35 Claude answers but only 16 of 100 on ChatGPT, the assistant most buyers use.</p>' +
  '<p class="quote"><b>ChatGPT reads your own website.</b> Its six most-cited sources were the brokers&rsquo; own sites, led by Fraser and Burgess. Claude&rsquo;s top sources were Wikipedia and yachtsforkings.com, Gemini&rsquo;s was yachtmann.com.</p>' +
  '<p class="quote"><b>Where the buyer is changes the answer.</b> Denison Yachting was 9th overall but named first 11 times, including by three assistants for Fort Lauderdale.</p></div>';
const SP_HOW = '<div class="grid steps" style="margin-top:18px">' +
  '<div><div class="step">1 &middot; Ask</div><p style="color:var(--body)">On the 1st of each month, the same buyer questions in your category go to ChatGPT, Gemini, Claude and Perplexity, with web search on and no chat history.</p></div>' +
  '<div><div class="step">2 &middot; Record</div><p style="color:var(--body)">Every brand named is recorded in order, with every website the assistant cited.</p></div>' +
  '<div><div class="step">3 &middot; Score</div><p style="color:var(--body)">Brands are scored out of 100, weighted by real use: ChatGPT 71%, Gemini 19%, Claude 7%, Perplexity 3%.</p></div></div>';
const SP_PLEDGE = '<div class="pledge"><b>Nobody pays to be in the league.</b> Rankings come only from what the assistants say. Paying customers get their own report and help with their gaps, never a place in the table.</div>';

let SP_MSG = '';
function planFormSection(k, msg) {
  const p = PLANS[k];
  return '<section class="sp-sec" id="request" style="scroll-margin-top:20px"><h2>' + p.head + '</h2><p class="sub">' + p.line + '</p><div style="max-width:640px">' + (msg ? '<p class="err">' + esc(msg) + '</p>' : '') +
    '<form method="post" action="/start" class="card" style="position:relative"><input type="hidden" name="plan" value="' + k + '">' + HP +
    '<label for="s-company">Company name</label><input id="s-company" name="company" required maxlength="80" autocomplete="organization"><label for="s-email">Work email</label><input id="s-email" name="email" type="email" required maxlength="120" autocomplete="email"><label for="s-website">Website</label><input id="s-website" name="website" maxlength="120" placeholder="example.com">' + (k === 'report' ? '<label for="s-billing">How would you like to pay?</label><select id="s-billing" name="billing"><option value="monthly">Monthly: ' + (decOffer() ? '&pound;10 a month (December offer)' : '&pound;20 a month') + '</option><option value="yearly">Yearly: ' + (decOffer() ? '&pound;100 a year (December offer)' : '&pound;200 a year') + '</option></select>' : '') + '<label for="s-note">Anything we should know? (optional)</label><textarea id="s-note" name="note" rows="3" maxlength="600"></textarea><button type="submit">' + p.cta + '</button></form>' +
    '<p class="muted">We will email you a secure payment link and confirm the details before anything starts. Nothing is charged until you pay that link. ' + (k === 'pro' ? 'Not useful in your first month? Tell us and you don&rsquo;t pay.' : 'Not sure yet? <a href="/check">Run the free check first</a>.') + '</p></div>' +
    (k === 'report' ? '<script>if(location.hash==="#yearly"){var b=document.getElementById("s-billing");b.value="yearly";document.getElementById("request").scrollIntoView()}</script>' : '') +
    (msg ? '<script>document.getElementById("request").scrollIntoView()</script>' : '') + '</section>';
}
function salesShell(slug, title, desc, hero, buy, rest) {
  if (PAGE_PLAN[slug]) { const form = planFormSection(PAGE_PLAN[slug], SP_MSG); const qi = rest.indexOf('<h2>Questions</h2>'); const ce = qi >= 0 ? rest.indexOf('</section>', qi) : -1; rest = ce >= 0 ? rest.slice(0, ce + 10) + form + rest.slice(ce + 10) : rest + form; }
  if (PAGE_PLAN[slug]) rest = rest.replace(/<div class="cta-band">[\s\S]*?<\/a><\/div>/, ''); // the form is on the page now, so the buy banner under it is not needed
  const body = '<section class="sp-hero"><div class="in"><div class="sp-l"><p class="sp-crumb"><a href="/">Home</a> &rsaquo; <a href="/#pricing">Pricing</a></p>' + hero + '</div><div class="sp-r">' + buy + '</div></div></section><main class="wrap">' + rest + spPlans(slug) + '</main>';
  return sitePage(title, body, { desc: desc, css: SALES_CSS });
}

function salesReport() {
  const dec = decOffer();
  const buy = '<div class="buy">' + (dec ? '<span class="offer-flag">December offer &middot; 50% off</span>' : '') + '<span class="tag">Monthly report</span>' +
    '<div class="amt">' + (dec ? '<span class="was">&pound;20</span>&pound;10' : '&pound;20') + '<span> / month</span></div>' +
    (dec ? '<p class="offer-note">&pound;10 a month instead of &pound;20, for new sign-ups in December 2026, fixed for 12 months.</p>' : '<p class="muted" style="margin:0">Founding price, fixed for 12 months.</p>') +
    '<a class="btn" id="buy" href="' + esc(buyHref(reportBuyKey(), 'report')) + '">Buy the monthly report</a>' +
    '<p class="alt">Prefer yearly? <a href="' + esc(STRIPE_LINKS.report_yearly || '/monthly-report#yearly') + '" style="font-weight:700">' + (dec ? '&pound;100 a year, December offer' : '&pound;200 a year, founding price') + '</a></p>' +
    '<p class="small"><span>Cancel at any time</span><span>ChatGPT, Gemini, Claude and Perplexity</span><span>New results on the 1st of every month</span></p></div>';
  const hero = '<p class="eyebrow">Monthly report</p><h1>See where AI puts you, every month</h1><p class="lead">When a captain, shipyard or owner asks ChatGPT for a supplier, it names a shortlist. The monthly report shows whether you are on it, who is named instead, and what each assistant says about you.</p>' +
    spTicks(['Your rank and AI visibility score, and how it moved', 'Every buyer question, with your result on each assistant', 'Who was named instead of you, and the websites the AI trusts']);
  const rest = '<section class="sp-sec"><h2>What&rsquo;s in every report</h2><p class="sub">The same buyer questions are asked every month, so movement in your rank is real, not noise.</p>' + spFeat([
    ['Your rank and score', 'Your place in your category and your AI visibility score out of 100, with the change since last month.'],
    ['Every buyer question', 'Each question we asked, with whether ChatGPT, Gemini, Claude and Perplexity named you and in what position.'],
    ['Who was named instead', 'For the questions where you were missing, the brands the assistants put on the shortlist.'],
    ['What the AI says about you', 'How each assistant describes your company and products, with errors flagged so you can correct them.'],
    ['The websites the AI trusts', 'The sites each assistant cited in your category, including how often your own site was used.'],
    ['Your quickest wins', 'The few changes most likely to get you named more often, weighted to ChatGPT because most buyers use it.']]) + '</section>' +
    '<section class="sp-sec"><h2>Why one check is not enough</h2><p class="sub">From our own 1 December 2026 brokerage run (100 buyer questions, 335 answers):</p>' + SP_RUN_FINDINGS + '</section>' +
    '<section class="sp-sec"><h2>How it works</h2>' + SP_HOW + SP_PLEDGE + '</section>' +
    '<section class="sp-sec"><h2>Questions</h2>' + spFaq([
      ['Which assistants do you check?', 'ChatGPT, Gemini, Claude and Perplexity, each with web search on and no chat history, using the model its free app gives most people. Together they cover about 95% of AI assistant use.'],
      ['When do I get my report?', 'The questions are asked on the 1st of every month. Before your first report we confirm your category and the competitors you care about.'],
      (dec ? ['What is the December offer?', 'Sign up for the monthly report in December 2026 and pay &pound;10 a month instead of &pound;20, fixed for 12 months. Prefer to pay yearly? It is &pound;100 for the year instead of &pound;200.'] : ['Is there a yearly price?', 'Yes. The founding price is &pound;200 a year.']),
      ['Can I cancel?', 'Yes. The monthly report can be cancelled at any time.'],
      ['Does paying change my place in the league?', 'No. Rankings come only from what the assistants say. You get your own report and help with your gaps, never a place in the table.'],
      ['I want my own search terms and other countries.', 'That is <a href="/pro">Pro</a>, &pound;79 a month: up to 150 questions of your own on any market, country, product or service, with recommendations, a content gap analysis and draft content.']]) + '</section>' +
    '<div class="cta-band"><div><h2>Get your first report</h2><p>' + (dec ? 'December offer: &pound;10 a month instead of &pound;20, fixed for 12 months, or &pound;100 a year instead of &pound;200.' : '&pound;20 a month, or &pound;200 a year.') + ' Cancel at any time.</p></div><a class="btn" href="' + esc(buyHref(reportBuyKey(), 'report')) + '">Buy the monthly report</a></div>';
  return salesShell('monthly-report', 'Monthly AI visibility report for yacht suppliers | YachtingSignals', 'A monthly report showing where your superyacht business ranks in ChatGPT, Gemini, Claude and Perplexity, who is named instead and what the AI says about you.', hero, buy, rest);
}

// ---- Pro page v2 (13 Dec 2026, ali approved). Sample data: stabilisers run 46 (5 Dec) and free vs paid test run 63 (13 Dec). ----
const PRO_SITES = [['boatinternational.com', 44, 6], ['superyachtpartners.com', 37, 8], ['gyrogale.com', 34, 3], ['obmagazine.media', 24, 6], ['dockwalk.com', 20, 7], ['soundingsonline.com', 20, 3]];
const PRO_SIG = [['Seakeeper', 186], ['Quantum', 164], ['Naiad', 163], ['CMC Marine', 133], ['Humphree', 119]];
const PRO_FREE = ['Quantum', 'Naiad', 'CMC Marine', 'Sleipner', 'Humphree', 'ABT-TRAC'];
const PRO_PAID = ['Quantum', 'Naiad', 'CMC Marine', 'ABT-TRAC', 'Fincantieri', 'Isotta Fraschini', 'SKF', 'Humphree', 'Sleipner', 'Kongsberg'];
const PRO_CSS = '.guar{background:#E3F1E8;color:#1E5631;border-radius:12px;padding:10px 14px;font-size:14px;font-weight:700;margin:0}' +
  '.pv-proof{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:14px 24px;background:#fff;border-radius:20px;padding:22px 24px;margin-top:28px;box-shadow:0 1px 2px rgba(31,50,64,.05),0 6px 24px rgba(31,50,64,.06)}.pv-proof b{display:block;font-family:Fraunces,Georgia,serif;font-size:30px;line-height:1.1}.pv-proof span{color:var(--body);font-size:15px}' +
  '.rep{background:#fff;border-radius:24px;box-shadow:0 1px 2px rgba(31,50,64,.06),0 18px 48px rgba(31,50,64,.12);overflow:hidden;margin-top:22px}.rep .top{background:var(--sea2);color:#fff;padding:18px 24px;display:flex;flex-wrap:wrap;gap:8px 24px;justify-content:space-between;align-items:baseline}.rep .top b{font-family:Fraunces,Georgia,serif;font-size:22px}.rep .top span{color:#E3EEF2;font-size:14px}' +
  '.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:1px;background:var(--line)}.tile{background:#fff;padding:22px 24px}.tile p{color:var(--body)}.tile h3 i{font-style:normal;font-size:12px;font-weight:800;padding:3px 10px;border-radius:999px;background:var(--mist);color:var(--sea2)}.tile.act{background:#FFF6EC}.tile.act h3 i{background:var(--coral);color:#fff}.tile .bt{font-family:Fraunces,Georgia,serif;font-size:22px;line-height:1.25;margin:4px 0 10px;color:var(--ink)}' +
  '.bars{display:grid;gap:8px;margin-top:6px}.br{display:grid;grid-template-columns:minmax(0,11em) 1fr auto;gap:10px;align-items:center;font-size:14px}.br .tr{height:12px;background:#EEF1F3;border-radius:6px;overflow:hidden;position:relative}.br .fl{position:absolute;top:0;bottom:0;left:0;background:#E9B38F;border-radius:6px}.br .yo{position:absolute;top:0;bottom:0;left:0;background:var(--sea);border-radius:6px}.br em{font-style:normal;color:var(--muted);white-space:nowrap}' +
  '.bkey{font-size:13px;color:var(--muted);display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px}.bkey i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}' +
  '.mv{list-style:none;padding:0;margin:6px 0 0;display:grid;gap:8px}.mv li{display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid #EEF1F3;padding-bottom:8px;font-weight:700}.mv li span{color:var(--muted);font-weight:600}.mv li.me{color:var(--coral)}' +
  '.paste{background:var(--bg);border:1px dashed #C9D6DD;border-radius:12px;padding:12px 14px;font-size:15px;margin:8px 0 0}.rep .note{font-size:13px;color:var(--muted);padding:14px 24px;border-top:1px solid var(--line);margin:0}' +
  '.vs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:18px;margin-top:22px}.vs>div{background:#fff;border-radius:20px;padding:22px 24px;box-shadow:0 1px 2px rgba(31,50,64,.05),0 6px 24px rgba(31,50,64,.06)}.vs ol{margin:8px 0 0;padding-left:22px}.vs li{padding:3px 0}.vs li.nw{color:var(--coral);font-weight:800}.vs .paid{border:2px solid var(--coral)}.why{background:#F3EADB;border-radius:18px;padding:18px 22px;margin-top:18px;color:var(--body)}' +
  '.groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:18px;margin-top:22px}.grp{background:#fff;border-radius:20px;padding:24px;box-shadow:0 1px 2px rgba(31,50,64,.05),0 6px 24px rgba(31,50,64,.06)}.grp h3{font-family:Fraunces,Georgia,serif;font-size:26px;color:var(--sea2)}.grp ul{margin:0;padding:0;list-style:none;display:grid;gap:14px}.grp li b{display:block}.grp li span{color:var(--body);font-size:15px}' +
  '.pro-band{background:var(--sea2);color:#fff;border-radius:24px;padding:32px;display:flex;flex-wrap:wrap;gap:20px 40px;align-items:center;justify-content:space-between}.pro-band h2{color:#fff;margin:0 0 6px}.pro-band p{color:#E3EEF2;margin:0}.pro-band .btn{background:#fff;color:var(--sea2);font-size:18px;padding:14px 28px}' +
  '.pbox{display:flex;flex-wrap:wrap;gap:28px 48px;background:#fff;border:2px solid var(--sea);border-radius:24px;padding:32px;margin-top:22px}.pbox>div{flex:1 1 300px}.pbox ul{margin:0;padding-left:20px;color:var(--body)}.pbox li{margin:6px 0}.pbox .amt{margin:8px 0}.pbox .btn{width:100%}.pbox .alt2{font-size:14px;text-align:center;margin:10px 0 0;color:var(--muted)}' +
  '.sticky{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid var(--line);padding:10px 16px;display:none;align-items:center;justify-content:space-between;gap:12px;box-shadow:0 -6px 24px rgba(31,50,64,.1);z-index:5}.sticky .btn{padding:10px 22px;min-height:44px}' +
  '@media(max-width:760px){.sticky{display:flex}.ft{padding-bottom:90px}.br{grid-template-columns:minmax(0,8.5em) 1fr auto}}';

function salesPro() {
  const go = esc(buyHref('pro', 'pro'));
  const buy = '<div class="buy"><span class="tag">Pro</span><div class="amt">&pound;79<span> / month</span></div><p class="muted" style="margin:0">For yacht suppliers, dealers and yards who want AI to name them.</p>' +
    '<a class="btn" id="buy" href="' + go + '">Start Pro</a>' +
    '<p class="guar">Not useful in your first month? Tell us and you don&rsquo;t pay.</p>' +
    '<p class="small"><span>ChatGPT, Gemini, Claude and Perplexity</span><span>Cancel at any time</span><span>New results on the 1st of every month</span></p>' +
    '<p class="alt">Any market, in English. Other languages &pound;30 a month each</p></div>';
  const hero = '<p class="eyebrow">Pro</p><h1>Buyers ask AI who to buy from. Make sure it names you.</h1><p class="lead">When ChatGPT recommends a rival, that enquiry is gone. Pro shows you where it happens, and gives you a clear fix every month to win those buyers back.</p>' +
    spTicks(['Up to 150 questions of your own, local ones included', 'The websites AI cites where you&rsquo;re missing', 'Your fix of the month: the one change most likely to win you more mentions', '3 ready-to-paste answers for the questions you&rsquo;re missing', 'An alert when a rival overtakes you', 'Which brands AI recommends in your category, before each season', 'A real person on hand to answer questions and improve your results with you']);
  const max = PRO_SITES[0][1];
  const sites = PRO_SITES.map(function (s) { return '<div class="br"><span>' + s[0] + '</span><div class="tr"><div class="fl" style="width:' + Math.round(s[1] / max * 100) + '%"></div><div class="yo" style="width:' + Math.round(s[2] / max * 100) + '%"></div></div><em>' + s[2] + ' of ' + s[1] + '</em></div>'; }).join('');
  const sig = PRO_SIG.map(function (b, i) { return '<li>' + (i + 1) + '. ' + b[0] + ' <span>' + b[1] + ' answers</span></li>'; }).join('');
  const vfree = PRO_FREE.map(function (n) { return '<li>' + n + '</li>'; }).join('');
  const vpaid = PRO_PAID.map(function (n) { return '<li' + (PRO_FREE.indexOf(n) >= 0 ? '' : ' class="nw"') + '>' + n + '</li>'; }).join('');
  const rest = '<style>' + PRO_CSS + '</style>' +
    '<div class="pv-proof"><div><b>19</b><span>yachting categories tracked</span></div><div><b>1,580</b><span>buyer questions asked</span></div><div><b>9,700+</b><span>AI answers recorded so far</span></div><div><b>4</b><span>assistants: ChatGPT, Gemini, Claude, Perplexity</span></div></div>' +
    '<section class="sp-sec"><h2>What lands in your inbox each month</h2><p class="sub">Seeing your rank once is interesting. Knowing what to change is what moves it. This is a real sample from our stabilisers run.</p>' +
    '<div class="rep"><div class="top"><b>Your Pro report &middot; December 2026</b><span>Stabilisers &middot; you are 11th &middot; named on 24 of 100 questions</span></div><div class="tiles">' +
    '<div class="tile act"><h3><i>Fix of the month</i></h3><p class="bt">Get into Boat International&rsquo;s stabiliser coverage.</p><p style="margin:0">AI cited boatinternational.com in 44 answers this month. You were named in only 6 of them. Gemini, Perplexity and Claude all lean on it.</p></div>' +
    '<div class="tile"><h3><i>Sites AI trusts</i></h3><div class="bars">' + sites + '</div><div class="bkey"><span><i style="background:#E9B38F"></i>Answers citing the site</span><span><i style="background:var(--sea)"></i>Of those, answers naming you</span></div></div>' +
    '<div class="tile"><h3><i>Rival alert</i></h3><p style="margin:0 0 6px">Three rivals moved above you since last month.</p><ul class="mv"><li>Smartgyro <span>9th &rarr; 7th</span></li><li>Quick Gyro <span>10th &rarr; 9th</span></li><li>Mitsubishi ARG <span>11th &rarr; 10th</span></li><li class="me">You <span>8th &rarr; 11th</span></li></ul></div>' +
    '<div class="tile"><h3><i>Ready to paste</i></h3><p style="margin:0">Buyers asked: <b>&ldquo;Is it worth combining a gyro with fin stabilisers?&rdquo;</b> AI named three rivals and not you. Add this to your FAQ page:</p><p class="paste">For many yachts over about 20 metres, yes. A gyro steadies the boat at anchor and at low speed; fins add control once under way. We size both to your hull and set them up to work as one system.</p></div>' +
    '<div class="tile"><h3><i>What AI says about you</i></h3><p style="margin:0">Every answer that names you is checked for wrong products, old details, negative claims and mix-ups with other firms. In one client run, AI confused three companies with the same name and sent buyers to the wrong one.</p></div>' +
    '<div class="tile"><h3><i>Buying signal</i></h3><p style="margin:0 0 6px">The stabiliser brands AI recommends most this month. For dealers and yards deciding what to stock and fit.</p><ul class="mv">' + sig + '</ul></div>' +
    '</div><p class="note">Sample from our 5 December 2026 stabilisers run (100 buyer questions, 330 answers). The company is a real gyro maker; we&rsquo;ve hidden its name. Rank changes compare against the 1 December run. Every fix and answer is checked by a person before it is sent.</p></div></section>' +
    '<section class="sp-sec"><h2>Paying ChatGPT users see a different shortlist</h2><p class="sub">Same question, same day. Buyers asked: <b>&ldquo;Which manufacturers supply zero-speed fin stabiliser systems for 40-60m superyacht new builds?&rdquo;</b></p>' +
    '<div class="vs"><div><span class="tag">Free ChatGPT</span><ol>' + vfree + '</ol></div><div class="paid"><span class="tag" style="color:var(--coral)">Paid ChatGPT</span><ol>' + vpaid + '</ol></div></div>' +
    '<div class="why"><b>Why they differ.</b> Paid ChatGPT runs on a bigger model that searches more and often reads twice as many web pages before it answers. The leaders stay the same, but the names below them change. If you&rsquo;re not the market leader, that&rsquo;s where you win or lose buyers, so Pro tracks both on your top 50 questions.</div>' +
    '<p class="muted" style="font-size:13px;margin-top:10px">From our 13 December 2026 test. Names in coral appear only in the paid answer.</p></section>' +
    '<section class="sp-sec"><h2>What you get every month</h2><div class="groups">' +
    '<div class="grp"><h3>See</h3><ul><li><b>Up to 150 questions of your own</b><span>Your markets, products and services, including local ones like &ldquo;yacht refit in Palma&rdquo;.</span></li><li><b>Who is named instead</b><span>Every question, on all four assistants, with the rivals named in your place.</span></li><li><b>Paid ChatGPT next to free</b><span>On your top 50 questions: whether paying users see a different shortlist.</span></li></ul></div>' +
    '<div class="grp"><h3>Fix</h3><ul><li><b>Your fix of the month</b><span>One clear job, usually an hour or two: get listed on a site AI trusts, or add one answer to your site. Chosen because it&rsquo;s the change most likely to get you named more next month.</span></li><li><b>Sites you&rsquo;re missing</b><span>The publications and sites AI cites when it names your rivals.</span></li><li><b>3 ready-to-paste answers</b><span>FAQ answers or product lines for questions where you&rsquo;re missing.</span></li></ul></div>' +
    '<div class="grp"><h3>Watch</h3><ul><li><b>Rival alerts</b><span>An email when a competitor overtakes you.</span></li><li><b>What AI says about you</b><span>Wrong facts and negative claims, flagged.</span></li><li><b>A real person</b><span>Ask us anything. We refine your questions, answers and content with you, not just send a report.</span></li><li><b>Buying signal</b><span>Which brands AI recommends in your category, before boat shows and the Med season.</span></li></ul></div>' +
    '</div></section>' +
    '<div class="pro-band"><div><h2>Start Pro</h2><p>&pound;79 a month. Your first report within a week of agreeing your questions. Not useful in month one? You don&rsquo;t pay.</p></div><a class="btn" href="' + go + '">Start Pro</a></div>' +
    '<section class="sp-sec"><h2>Who Pro is for</h2><div class="sp-who">' +
    '<div class="fc"><h3>Suppliers selling abroad</h3><p>The shortlist buyers see changes by market and language.</p></div>' +
    '<div class="fc"><h3>Brands with named products</h3><p>See what AI says when buyers compare your models with a rival&rsquo;s.</p></div>' +
    '<div class="fc"><h3>Service firms in one region</h3><p>Local questions are where a small yard or broker can beat the big names.</p></div>' +
    '<div class="fc"><h3>Dealers and refit yards</h3><p>Know which brands AI recommends before you stock or fit them.</p></div></div></section>' +
    '<section class="sp-sec" id="price"><h2>One plan, everything included</h2><div class="pbox"><div><span class="tag">Pro</span><div class="amt">&pound;79<span> / month</span></div><p class="muted">Less than one day of an agency&rsquo;s time, every month.</p><p class="guar" style="margin:12px 0">Not useful in your first month? Tell us and you don&rsquo;t pay.</p><a class="btn" href="' + go + '">Start Pro</a><p class="alt2">Cancel at any time. Any market in English; other languages &pound;30 a month each.</p></div>' +
    '<div><ul><li>Up to 150 questions of your own, on your markets, local ones included</li><li>Your rank and score on ChatGPT, Gemini, Claude and Perplexity</li><li>Your fix of the month</li><li>The websites AI cites where you&rsquo;re missing</li><li>3 ready-to-paste answers a month</li><li>Rival alerts</li><li>What AI says about you, checked monthly</li><li>Buying signal for your category</li><li>Paid ChatGPT next to free, on your top 50 questions</li><li>A real person to answer questions and improve your results</li></ul></div></div></section>' +
    '<section class="sp-sec"><h2>How it works</h2><div class="grid steps" style="margin-top:18px">' +
    '<div><div class="step">1 &middot; Agree your questions</div><p style="color:var(--body)">Up to 150, written with you: your products, your markets, how your buyers ask.</p></div>' +
    '<div><div class="step">2 &middot; We ask every month</div><p style="color:var(--body)">On the 1st, all four assistants answer with web search on. We record every brand and every site cited.</p></div>' +
    '<div><div class="step">3 &middot; You get your to-do list</div><p style="color:var(--body)">We check it, then send your report, your fix, your answers and any alerts.</p></div></div>' + SP_PLEDGE + '</section>' +
    '<section class="sp-sec"><h2>Questions</h2>' + spFaq([
      ['Who writes my questions?', 'We do, with your input. We agree up to 150 with you before the first run.'],
      ['What if AI already names us?', 'Then Pro shows where you&rsquo;re slipping, which rivals are closing in, and the sites that keep you there.'],
      ['What if it&rsquo;s not for us?', 'If the first month isn&rsquo;t useful, just tell us and you don&rsquo;t pay for it. No forms, no small print.'],
      ['Can I cancel?', 'Yes, at any time.'],
      ['Which markets are included?', 'Any market you sell into: your 150 questions cover them, asked in English. Questions in another language, such as French or Italian, are &pound;30 a month per language.'],
      ['Does paying change my place in the league?', 'No. Rankings come only from what the assistants say.'],
      ['How are answers scored?', 'Each brand is scored out of 100, weighted by how many people use each assistant: ChatGPT 71%, Gemini 19%, Claude 7%, Perplexity 3%.']]) + '</section>' +
    '<div class="sticky"><b>Pro &pound;79/mo</b><a class="btn" href="' + go + '">Start Pro</a></div>';
  return salesShell('pro', 'Pro AI visibility for yacht suppliers | YachtingSignals', 'Pro, 79 pounds a month: your own 150 buyer questions tracked on ChatGPT, Gemini, Claude and Perplexity, the sites AI cites where you are missing, a fix each month, rival alerts and ready-to-paste answers.', hero, buy, rest);
}

function salesFix() {
  const buy = '<div class="buy"><span class="tag" style="color:var(--coral)">Visibility fix</span><div class="amt" style="font-size:34px">Just ask</div><p class="muted" style="margin:0">We can write the content for your gaps. Speak to us: our rates are very reasonable.</p>' +
    '<a class="btn" id="buy" href="' + esc(buyHref('fix', 'fix')) + '">Speak to us</a>' +
    '<p class="small"><span>Content for the questions AI misses you on</span><span>One page rewritten, ready to paste</span><span>Re-checked on the next two monthly runs</span></p></div>';
  const hero = '<p class="eyebrow">Visibility fix</p><h1>AI doesn&rsquo;t name you for a question that matters? We fix that page.</h1><p class="lead">Pick one buyer question. We fix the one page that should answer it. Next month&rsquo;s report shows if it worked.</p>' +
    spTicks(['One named buyer question, like &ldquo;best stabilisers for a 40m yacht&rdquo;', 'The page that should answer it, rewritten and ready to paste', 'The sites AI cites for that question, and how to get on them']);
  const rest = '<section class="sp-sec"><h2>What you get</h2>' + spFeat([
    ['The question you are missing from', 'One buyer question where rivals are named and you are not, with who AI names instead.'],
    ['That one page, fixed', 'The page rewritten to say plainly what you do, for which yachts, in the words buyers use.'],
    ['Where AI looks for the answer', 'The sites the assistants cited for that question, and how to get listed on them.'],
    ['Proof, not promises', 'We ask the question again on the next two monthly runs and show what moved.']]) + '</section>' +
    '<section class="sp-sec"><h2>Why your own pages matter</h2><p class="sub">From our own 1 December 2026 brokerage run (100 buyer questions, 335 answers):</p><div class="sp-who"><p class="quote"><b>ChatGPT reads your own website.</b> Its six most-cited sources were the brokers&rsquo; own sites, led by Fraser and Burgess. What your pages say is what the biggest assistant repeats.</p><p class="quote"><b>Where the buyer is changes the answer.</b> Denison Yachting was 9th overall but named first 11 times, including by three assistants for Fort Lauderdale.</p></div></section>' +
    '<section class="sp-sec"><h2>How it works</h2><div class="grid steps" style="margin-top:18px">' +
    '<div><div class="step">1 &middot; Pick the question</div><p style="color:var(--body)">One question where AI names your rivals, not you. We help you choose.</p></div>' +
    '<div><div class="step">2 &middot; Fix the page</div><p style="color:var(--body)">You get the page rewritten, ready to paste, plus the sites to approach.</p></div>' +
    '<div><div class="step">3 &middot; Measure</div><p style="color:var(--body)">Next month&rsquo;s report shows if it worked.</p></div></div>' +
    '<div class="pledge"><b>An honest promise.</b> The fix promises the work and an honest measurement, not a ranking: assistants change, and new text can take one or two monthly runs to be picked up.</div></section>' +
    '<section class="sp-sec"><h2>Questions</h2>' + spFaq([
      ['Which question do you fix?', 'One you choose, where AI names your rivals and not you. Not sure which? We suggest the one closest to a sale.'],
      ['Do I need Pro first?', 'No. We re-check your question on the next two monthly runs. <a href="/pro">Pro</a> then tracks up to 150 questions of your own.'],
      ['Who makes the changes on my website?', 'You or your web team. We write the page ready to paste.'],
      ['Can you guarantee I will be named?', 'No. Nobody can promise what an assistant will say. We promise the work and an honest re-check.'],
      ['What does it cost?', 'Speak to us. Our rates are very reasonable, and we agree the price before any work starts.']]) + '</section>' +
    '<div class="cta-band"><div><h2>Fix the question that costs you work</h2><p>We can write the content for your gaps. Speak to us: our rates are very reasonable.</p></div><a class="btn" href="' + esc(buyHref('fix', 'fix')) + '">Speak to us</a></div>';
  return salesShell('visibility-fix', 'Visibility fix: get named for the buyer question you miss | YachtingSignals', 'AI does not name you for a buyer question that matters? We write the content for your gaps, at very reasonable rates, and the next monthly runs show if it worked.', hero, buy, rest);
}
// =================== END SERVICE SALES PAGES ===================

// =================== PRICE COMPARISON (added 5 Dec 2026) ===================
// Competitor prices checked on each provider's own pricing page on CMP_CHECKED. Re-check before changing.
const CMP_CHECKED = '5 December 2026';
const CMP_CSS = '.q3{background:#fff;border:2px solid var(--line);border-left:5px solid var(--sea);border-radius:16px;padding:20px 24px}.q3 h3{margin:0 0 10px;font-size:19px}.q3 ol{margin:0 0 12px;padding-left:22px;color:var(--body)}.q3 li{margin:6px 0}.q3 p{margin:0;color:var(--body)}' +
  'table.cmp tr.us td{background:var(--mist)}table.cmp td{vertical-align:top}table.cmp td:first-child{font-weight:700;white-space:nowrap}table.cmpf{min-width:960px;font-size:14px}.cmp-src{font-size:14px;color:var(--muted)}.cmp-src a{color:var(--muted)}';
// q3Box(): '3 questions to ask any AI visibility provider' box, PARKED 5 Dec 2026 (ali found it unclear); not shown anywhere.
function q3Box() {
  return '<div class="q3"><h3>3 questions to ask any AI visibility provider</h3><ol><li>Which of my pages does AI cite today?</li><li>Which placements actually got cited?</li><li>How often am I named against my top 3 rivals?</li></ol><p>Our league data answers all three. <a href="/check" style="font-weight:700">Try the free check</a></p></div>';
}
function cmpReportPrice() { return decOffer() ? '&pound;10/mo in December (then &pound;20)' : '&pound;20/mo'; }
function homeCompare() {
  const rows = [
    ['YachtingSignals', 'Pro &pound;79/mo &middot; free check', '<b>Up to 100 per category.</b> Pro adds up to 150 of your own', 'We do, with your input'],
    ['Otterly.AI', '$29/mo', '15', 'You'],
    ['Peec AI', '$95/mo', '50', 'You'],
    ['Semrush AI Visibility', '$99/mo', '25', 'You'],
    ['BeFound.ai', '$394/mo', 'Not stated', 'They do'],
    ['Carl Henry Global aiVIP', '&euro;495 fix to &euro;4,950 sprint', 'Not stated', 'Not stated'],
    ['GEO agencies', 'About $500&ndash;5,000/mo', 'Varies', 'The agency']];
  return '<section class="s" id="compare"><style>' + CMP_CSS + '</style><h2>How we compare on price</h2><p style="color:var(--body);max-width:760px">Up to 100 yachting buyer questions per category, written for you. Tools at this price track 15&ndash;50, and you write them.</p>' +
    '<div class="card" style="padding:18px;margin-top:18px"><div class="tbl"><table class="lg cmp"><thead><tr><th>Provider</th><th>Price from</th><th>Questions tracked</th><th>Who writes them</th></tr></thead><tbody>' +
    rows.map(function (r, i) { return '<tr' + (i === 0 ? ' class="us"' : '') + '>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') +
    '</tbody></table></div></div><p class="muted" style="margin-top:12px">Entry plans. List prices from each provider&rsquo;s own site, checked ' + CMP_CHECKED + '.</p>' +
    '<p style="margin-top:14px"><a class="btn" href="/compare">See the full comparison</a></p></section>';
}
function comparePage() {
  const rows = [
    ['YachtingSignals', 'Yachting AI visibility reports, plus content for your gaps', 'Free check. Pro &pound;79/mo (up to 150 prompts, with recommendations, content gap analysis and draft content), extra languages &pound;30/mo each. Content for your gaps on request.', 'We write the questions, with your input.', 'ChatGPT, Gemini, Claude, Perplexity. Monthly.', 'Yes. A public monthly league per category.', 'Yes, as a service.'],
    ['Otterly.AI', 'Self-serve tracking tool', 'Lite $29/mo (15 prompts). Standard $189 (100). Premium $489 (400).', 'You', 'You pick the engines. More engines means fewer prompts.', 'No', 'No'],
    ['Peec AI', 'Self-serve tracking tool', 'Starter $95/mo (50 prompts). Pro $245 (150). Advanced $495 (350).', 'You', '3 engines from a list of 9. Claude is not on the list below Enterprise.', 'No', 'No'],
    ['Semrush AI Visibility Toolkit', 'Tracking inside an SEO suite', '$99/mo (25 prompts). 50 more prompts $60/mo.', 'You', 'ChatGPT and Google AI Mode for prompt tracking.', 'No', 'No'],
    ['Ahrefs Brand Radar', 'AI tracking add-on to an SEO suite', 'Ahrefs plan from $129/mo, plus Brand Radar AI from $199/mo. Own-prompt packs from $50/mo.', 'Ahrefs data, plus your own prompts in the packs', 'Google, ChatGPT, Gemini, Perplexity, Claude', 'No', 'No'],
    ['Profound', 'Enterprise tracking platform', 'Custom quote. Its $399 and $499 plans closed to new customers in September 2026.', 'You, with their team', 'Up to 10 engines', 'No', 'Not as a listed plan'],
    ['BeFound.ai', 'Done-for-you service, any industry', '$394/mo or $3,940/yr.', 'They do, for your type of business', 'ChatGPT, Gemini, Perplexity, Claude. Daily.', 'No marine focus stated', 'Yes: 16 AI-written articles a month and technical site fixes'],
    ['Carl Henry Global aiVIP', 'AI visibility consultancy with a yachting offer', 'Free scan. Fix from &euro;495. Toolkits from &euro;750&ndash;995. 30-day sprint &euro;2,500. 90-day sprint &euro;4,950.', 'Not stated', 'Not stated', 'Yes, a yachting page', 'Yes: fixes, toolkits and sprints'],
    ['GEO agencies', 'Done-for-you retainers', 'About $500&ndash;5,000/mo for small businesses, often with a 3&ndash;6 month minimum.', 'The agency', 'Varies', 'Rarely', 'Yes: content and outreach']];
  const hero = '<p class="eyebrow">Compare</p><h1>How YachtingSignals compares on price and service</h1><p class="lead">Tracking tools make you write the questions. Agencies charge thousands. Here is who does what, and for how much.</p><p class="muted">Prices checked on each provider&rsquo;s own site on ' + CMP_CHECKED + '.</p>';
  const li = function (a) { return '<ul class="sp-ticks">' + a.map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul>'; };
  const body = '<section class="sp-hero"><div class="in"><div class="sp-l"><p class="sp-crumb"><a href="/">Home</a> &rsaquo; <a href="/#pricing">Pricing</a> &rsaquo; Compare</p>' + hero + '</div></div></section><main class="wrap">' +
    '<section class="sp-sec"><h2>Side by side</h2><div class="card" style="padding:18px"><div class="tbl"><table class="lg cmp cmpf"><thead><tr><th>Provider</th><th>What it is</th><th>Price</th><th>Who writes the questions</th><th>Assistants covered</th><th>Yachting-specific</th><th>Fix work included</th></tr></thead><tbody>' +
    rows.map(function (r, i) { return '<tr' + (i === 0 ? ' class="us"' : '') + '>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') +
    '</tbody></table></div></div></section>' +
    '<section class="sp-sec"><h2>How we compared</h2>' + li(['List prices before tax, monthly billing, in each provider&rsquo;s own currency.', 'Read from each provider&rsquo;s own pricing page on ' + CMP_CHECKED + '. Agency ranges come from published pricing guides.', 'What you get at each price, not every add-on.', 'Prices change often. Check the provider&rsquo;s site before you buy.']) + '</section>' +
    '<section class="sp-sec"><h2>Where we are different</h2>' + li(['No setup. Buyer questions written for each superyacht category.', 'Your rivals are already in the table, so you see who took your place.', 'The yachting sites AI trusts, listed for your category.', 'Small-business price. Monthly plans cancel any time.', 'All four main assistants on every question, no per-engine add-ons.']) + '</section>' +
    '<section class="sp-sec"><h2>Sources</h2><p class="cmp-src">' + [['Otterly.AI', 'https://otterly.ai/pricing'], ['Peec AI', 'https://peec.ai/pricing'], ['Semrush', 'https://www.semrush.com/kb/1493-ai-visibility-toolkit'], ['Ahrefs', 'https://ahrefs.com/pricing'], ['Profound', 'https://www.tryprofound.com/pricing'], ['BeFound.ai', 'https://www.befound.ai/pricing'], ['Carl Henry Global aiVIP', 'https://carlhenryglobal.com/en/aivip/ai-visibility-yachting'], ['Agency pricing guide (Nutshell)', 'https://www.nutshell.com/blog/geo-costs']].map(function (s) { return '<a href="' + s[1] + '" rel="nofollow noopener" target="_blank">' + s[0] + '</a>'; }).join(' &middot; ') + '</p></section>' +
    '<section class="sp-sec" id="start" style="scroll-margin-top:20px"><h2>Get started</h2><p class="sub">Pick a service. We reply with the next step, usually the same day.</p><div style="max-width:640px">' +
    '<form method="post" action="/start" class="card" style="position:relative">' + HP +
    '<label for="c-plan">Which service?</label><select id="c-plan" name="plan"><option value="pro">Pro, &pound;79/mo</option><option value="fix">Content for my gaps</option><option value="unsure">Not sure yet</option></select>' +
    '<label for="c-company">Company name</label><input id="c-company" name="company" required maxlength="80" autocomplete="organization"><label for="c-email">Work email</label><input id="c-email" name="email" type="email" required maxlength="120" autocomplete="email"><label for="c-website">Website</label><input id="c-website" name="website" maxlength="120" placeholder="example.com"><label for="c-note">Anything we should know? (optional)</label><textarea id="c-note" name="note" rows="3" maxlength="600"></textarea><button type="submit">Get started</button></form>' +
    '<p class="muted">Nothing is charged until you pay a link we send. Want to look first? <a href="/check">Run the free check</a>.</p></div></section>' +
    
    '<div class="cta-band"><div><h2>See where AI puts you</h2><p>Free: 3 buyer questions on ChatGPT, in about a minute.</p></div><a class="btn" href="/check">Run the free check</a></div>' + spPlans('') + '</main>';
  return sitePage('AI visibility tools compared for yacht suppliers | YachtingSignals', body, { desc: 'YachtingSignals compared with Otterly, Peec AI, Semrush, Ahrefs, Profound, BeFound.ai, Carl Henry Global aiVIP and GEO agencies on price and service. Prices checked ' + CMP_CHECKED + '.', css: SALES_CSS + CMP_CSS });
}
// =================== END PRICE COMPARISON ===================

const PLANS = {
  report: { name: 'Monthly report', get price() { return decOffer() ? '&pound;10 a month, December offer' : '&pound;20 a month'; }, head: 'Get the monthly report', get line() { return 'Every month: your rank and AI visibility score, every buyer question with your result on each assistant, the websites each one trusts, and how it describes you. ' + (decOffer() ? 'December offer for new sign-ups: &pound;10 a month instead of &pound;20, fixed for 12 months, or &pound;100 a year instead of &pound;200.' : 'Founding price &pound;20 a month, fixed for 12 months, or &pound;200 a year.'); }, cta: 'Request the monthly report' },
  pro: { name: 'Pro', price: '&pound;79 a month', head: 'Start Pro', line: 'Tell us who you are. We reply within one working day with your payment link and a first draft of your questions. Any market in English; other languages &pound;30 a month each.', cta: 'Start Pro' },
  unsure: { name: 'Not sure yet', price: '', head: 'Get started', line: '', cta: 'Get started' },
  fix: { name: 'Content for your gaps', price: '', head: 'Speak to us about content for your gaps', line: 'Tell us the questions where AI names your rivals and not you. We write the content for those gaps, at very reasonable rates, and re-check them on the next monthly runs.', cta: 'Speak to us' }
};
const HP = '<div class="hp" aria-hidden="true"><label for="hp">Leave this empty</label><input id="hp" name="hp" tabindex="-1" autocomplete="off"></div>';
function planPage(planKey, msg) {
  const k = PLANS[planKey] && planKey !== 'report' ? planKey : 'pro'; // monthly report withdrawn 9 Dec 2026
  SP_MSG = msg || ''; let res; try { res = k === 'pro' ? salesPro() : k === 'fix' ? salesFix() : salesReport(); } finally { SP_MSG = ''; }
  return res;
}
function planPageOld(planKey, msg) {
  const k = PLANS[planKey] ? planKey : 'report', p = PLANS[k];
  const h = '<p class="eyebrow">' + p.name + ' &middot; ' + p.price + '</p><h1>' + p.head + '</h1><p class="lead">' + p.line + '</p>' + (msg ? '<p class="err">' + esc(msg) + '</p>' : '') +
    '<form method="post" action="/start" class="card" style="position:relative"><input type="hidden" name="plan" value="' + k + '">' + HP +
    '<label for="s-company">Company name</label><input id="s-company" name="company" required maxlength="80" autocomplete="organization"><label for="s-email">Work email</label><input id="s-email" name="email" type="email" required maxlength="120" autocomplete="email"><label for="s-website">Website</label><input id="s-website" name="website" maxlength="120" placeholder="example.com"><label for="s-note">Anything we should know? (optional)</label><textarea id="s-note" name="note" rows="3" maxlength="600"></textarea><button type="submit">' + p.cta + '</button></form>' +
    '<p class="muted">We will email you a secure payment link and confirm the details before anything starts. Nothing is charged until you pay that link. Not sure yet? <a href="/check">Run the free check first</a>.</p>';
  return sitePage(p.head + ' | YachtingSignals', '<main class="narrow">' + h + '</main>', { noindex: true });
}
async function planPost(req, env) {
  const f = await req.formData();
  const k = String(f.get('plan') || ''); if (!PLANS[k]) return planPage('pro', 'Please choose a plan.');
  if (String(f.get('hp') || '')) return sitePage('Thank you', '<main class="narrow"><h1>Thank you</h1></main>', { noindex: true });
  const company = String(f.get('company') || '').trim().slice(0, 80), email = String(f.get('email') || '').trim().slice(0, 120), website = String(f.get('website') || '').trim().slice(0, 120), note = ((k === 'report' && f.get('billing') ? 'Billing: ' + (String(f.get('billing')) === 'yearly' ? 'yearly' : 'monthly') + '. ' : '') + String(f.get('note') || '').trim()).slice(0, 640);
  if (company.length < 2 || !CK_EMAIL.test(email)) return planPage(k, 'Please enter your company name and a valid email address.');
  const ip = await ipHash(req);
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM leads WHERE ip = ? AND created_at > datetime('now','-1 day')").bind(ip).first()).n;
  if (n < 10) await env.DB.prepare('INSERT INTO leads (kind, value, email, company, website, note, ip) VALUES (?,?,?,?,?,?,?)').bind('plan', k, email, company, website, note, ip).run();
  return sitePage('Thank you | YachtingSignals', '<main class="narrow"><p class="eyebrow">' + PLANS[k].name + '</p><h1>Thank you, ' + esc(company) + '</h1><p class="lead">We have your request. We will email ' + esc(email) + ' with a secure payment link and confirm the details before anything starts.</p><p><a class="btn" href="/check">Run a free check while you wait</a></p></main>', { noindex: true });
}
function privacyPage() {
  const h = '<h1>Privacy</h1><p class="muted">Last updated 23 November 2026</p>' +
    '<p>YachtingSignals is run by TENFEET LTD (company number 09894030, 128 City Road, London, EC1V 2NX). This page explains what we collect through this website and why.</p>' +
    '<h3>What we collect</h3><p>When you run a free check, we keep the company name, what you sell, your website and email if you give them, and the answers ChatGPT gave. When you request a plan, we keep what you enter in the form. We also keep a one-way scrambled version of your IP address to stop the forms being overused; we cannot turn it back into your address.</p>' +
    '<h3>Why</h3><p>To show you your result, to reply to your request, and to email you about the report you asked about. We do not sell your details or use them for anything else.</p>' +
    '<h3>Who else handles it</h3><p>The site and its database run on Cloudflare. For the free check, the product you sell is sent to OpenAI as part of the questions, and the answers are read by Anthropic&rsquo;s Claude to pick out the brand names. Fonts are loaded from Google Fonts, which sees your IP address when the page loads. We use Google Analytics, loaded through Google Tag Manager, to count visits and see which pages are used; it sets cookies on your device. We do not use it for advertising or remarketing.</p>' +
    '<h3>Your choices</h3><p>You can ask to see, correct or delete what we hold about you at any time by emailing <a href="mailto:hello@yachtingsignals.com">hello@yachtingsignals.com</a>. You can also complain to the UK Information Commissioner&rsquo;s Office (ico.org.uk).</p>';
  return sitePage('Privacy | YachtingSignals', '<main class="narrow">' + h + '</main>');
}
function stat(n, t) { return '<div class="stat"><div class="n">' + n + '</div><div class="t">' + t + '</div></div>'; }
// Homepage "AI recommends" articles section (3 Dec 2026). One button per live ai-recommends-<league> article, in league order; new ones appear when published.
async function recommendsSection(env, live) {
  let rows = [];
  try { rows = (await env.DB.prepare("SELECT slug, substr(COALESCE(updated_at, published_at), 1, 10) AS d FROM articles WHERE status = 'live' AND (slug LIKE 'ai-recommends-%' OR slug = 'ai-cited-sources-superyacht')").all()).results; } catch (e) { return ''; }
  const have = {}; for (const r of rows) have[r.slug] = 1;
  const btn = function (slug, label) { return '<a href="/insights/' + esc(slug) + '">' + esc(label) + ' <span aria-hidden="true">&rarr;</span></a>'; };
  let b = ''; const done = {};
  for (const c of live) { const sl = 'ai-recommends-' + c.id; if (have[sl]) { b += btn(sl, c.name); done[sl] = 1; } }
  for (const r of rows) if (!done[r.slug] && r.slug.indexOf('ai-recommends-') === 0) { const x = r.slug.slice(14).replace(/-/g, ' '); b += btn(r.slug, x.charAt(0).toUpperCase() + x.slice(1)); }
  if (!b) return '';
  let mx = ''; for (const r of rows) if (r.d && r.d > mx) mx = r.d;
  const MON = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const upd = mx ? Number(mx.slice(8, 10)) + ' ' + MON[Number(mx.slice(5, 7)) - 1] + ' ' + mx.slice(0, 4) : '';
  if (have['ai-cited-sources-superyacht']) b += btn('ai-cited-sources-superyacht', 'Websites AI trusts');
  try { const gd = await env.DB.prepare("SELECT 1 AS x FROM articles WHERE status = 'live' AND slug = 'google-ai-search-guidance-yachting'").first(); if (gd) b += btn('google-ai-search-guidance-yachting', 'Guide: Google\u2019s AI search advice for yachting'); } catch (e) {}
  return '<section class="s" id="ai-recommends"><p class="eyebrow">Insights</p><h2>What AI recommends in each category</h2><p style="color:var(--body);max-width:760px">The AI verdict on every category: who is winning, who is missing and why. See where you stand before your competitors do.</p><p class="muted" style="margin:0">Updated monthly' + (upd ? '. Latest: ' + upd : '') + '.</p><div class="sect" style="margin-top:18px">' + b + '</div><p style="margin:16px 0 0"><a href="/insights" style="font-weight:700">All insights &rarr;</a></p></section>';
}
async function homePage(env, url) {
  const cat = 'brokerage'; const catLabel = 'brokerage and charter';
  const last = await publicRun(env, cat);
  const d = last ? await leagueData(env, last.id) : null;
  const es = d ? engList(d) : [], nE = es.length, nQ = d ? await nQuestions(env, last.id) : 0;
  const live = await liveLeagueList(env);
  let h = '<section class="hero"><div class="in"><div class="hero-l"><p class="eyebrow">AI visibility for superyacht suppliers</p><h1>When buyers ask AI for a yacht supplier, are you the answer?</h1>' +
    '<p class="lead">We show where your brand stands in ChatGPT, Gemini, Claude and Perplexity, and how to move up.</p>';
  if (live.length) h += '<p class="eyebrow" style="margin:28px 0 10px;font-size:12px">This month&rsquo;s league tables</p><div class="sect">' + live.map(function (c) { return '<a href="/league/' + esc(c.id) + '">' + esc(c.name) + ' <span aria-hidden="true">&rarr;</span></a>'; }).join('') + '</div>';
  h += '<p style="margin:22px 0 0"><a href="#check" style="font-weight:700">Is your company on the list? Run a free check &rarr;</a></p></div><div class="hero-r">' +
    '<div class="demo"><div class="bar0"><i></i><i></i><i></i><span>ChatGPT</span></div><div class="body">' +
    '<div class="bub q">Who are the best superyacht brokers in Monaco?</div>' +
    '<div class="ans"><div class="who"><span class="dot"></span>ChatGPT</div><ol><li><b>1</b>Burgess</li><li><b>2</b>Edmiston</li><li><b>3</b>Camper &amp; Nicholsons</li><li><b>4</b>Y.CO</li><li class="more">+ 5 more named</li></ol><a class="you" href="#check"><b>?</b>Where is your brand? Check free &rarr;</a></div></div>' +
    '<div class="cap">Real answer from free ChatGPT, web search on, 1 December 2026. We ask questions like this every month and score who gets named.</div></div>';
  h += '</div></div></section><div class="wrap">';
  if (d && nE > 1) {
    const agree = (await env.DB.prepare("SELECT COUNT(*) AS n FROM (SELECT a.prompt_id FROM mentions m JOIN answers a ON a.id = m.answer_id WHERE m.run_id = ? AND m.position = 1 AND m.brand_id IS NOT NULL GROUP BY a.prompt_id HAVING COUNT(DISTINCT a.engine) = ? AND COUNT(DISTINCT m.brand_id) = 1)").bind(last.id, nE).first()).n;
    const shared = (await env.DB.prepare("SELECT COUNT(*) AS n FROM (SELECT c.domain FROM citations c JOIN answers a ON a.id = c.answer_id WHERE c.run_id = ? AND c.domain <> '' GROUP BY c.domain HAVING COUNT(DISTINCT a.engine) = ?)").bind(last.id, nE).first()).n;
    let lead = null; for (const r of d.rows) if (!lead || (r.firsts || 0) > (lead.firsts || 0)) lead = r;
    const all = ({ 2: 'both', 3: 'all three', 4: 'all four' })[nE] || 'all ' + nE;
    h += '<div class="card stats grid4" style="padding:24px 28px">' + stat(agree + ' of ' + nQ, 'buyer questions where ' + all + ' assistants named the same brand first') + (lead ? stat((lead.firsts || 0) + ' of ' + d.tot, 'answers name ' + esc(lead.name) + ' first. Being listed is not being recommended') : '') + stat(String(shared), 'websites trusted by ' + all + ' assistants. Each one reads different sources') + stat('1st', 'of every month: the same questions, asked again, so movement is real') + '</div>';
  }
  if (d) {
    h += '<section class="s card" id="league" style="padding:30px"><div style="display:flex;flex-wrap:wrap;gap:4px 24px;justify-content:space-between;align-items:baseline"><h2>Who the AI assistants recommend: ' + catLabel + '</h2><span class="muted">Run ' + fmtDate(d.run.created_at) + ' &middot; ' + nQ + ' buyer questions &middot; ' + d.tot + ' answers</span></div><p style="color:var(--body);max-width:780px">Ranked by AI visibility score: how often each assistant names the brand, weighted by how many people use that assistant. The columns on the right show how many answers named it on each one.</p>' + pubTable(d, 10) + '<p style="margin:14px 0 0"><a href="/league/' + cat + '" style="font-weight:700">Full league and method</a> &middot; ' + live.filter(function (c) { return c.id !== cat; }).map(function (c, i) { return '<a href="/league/' + esc(c.id) + '" style="font-weight:700">' + (i === 0 ? 'Also live: ' : '') + esc(c.name.toLowerCase()) + '</a> &middot; '; }).join('') + '<a href="/league">All leagues</a></p></section>';
  }
  h += '<section class="s"><h2>What the December 2026 brokerage run showed</h2><div class="grid" style="margin-top:18px">' +
    '<div class="card" style="margin:0"><h3>Each assistant tells a different story</h3><p style="color:var(--body);margin:0">Y.CO is named in 20 of 35 Claude answers but only 16 of 100 on ChatGPT, the assistant most buyers use. Checking one assistant gives you only part of the picture.</p></div>' +
    '<div class="card" style="margin:0"><h3>ChatGPT reads your own website</h3><p style="color:var(--body);margin:0">ChatGPT&rsquo;s six most-cited sources are the brokers&rsquo; own sites, led by Fraser and Burgess. Claude&rsquo;s top sources are Wikipedia and yachtsforkings.com, Gemini&rsquo;s is yachtmann.com. What your pages say is what the biggest assistant repeats.</p></div>' +
    '<div class="card" style="margin:0"><h3>Where the buyer is changes the answer</h3><p style="color:var(--body);margin:0">Denison Yachting is 9th overall but named first 11 times, including by three assistants for Fort Lauderdale. Ask ChatGPT for boutique Monaco brokers and none of the top 10 appear.</p></div></div></section>';
  h += await recommendsSection(env, live);
  h += '<section class="s" id="how"><h2>How it works</h2><div class="grid steps" style="margin-top:18px">' +
    '<div><div class="step">1 &middot; Ask</div><p style="color:var(--body)">On the 1st of each month, the same set of buyer questions in each category goes to the main AI assistants, with web search on and no chat history.</p></div>' +
    '<div><div class="step">2 &middot; Record</div><p style="color:var(--body)">Every brand named is recorded in order, with every website the assistant cited. Each assistant runs on the model its free app gives most people.</p></div>' +
    '<div><div class="step">3 &middot; Score</div><p style="color:var(--body)">Brands are scored out of 100, weighted by real use: ChatGPT 71%, Gemini 19%, Claude 7%, Perplexity 3%. Together these cover about 95% of AI assistant use.</p></div></div>' +
    '<div class="pledge"><b>Nobody pays to be in the league.</b> Rankings come only from what the assistants say. Paying customers get their own report and help with their gaps, never a place in the table.</div></section>';
  h += '<section class="s" id="pricing"><h2>Simple pricing</h2><p style="color:var(--body);max-width:760px">Not sure yet? <a href="#check" style="font-weight:700">Start with the free check</a>. Pro can be cancelled at any time.</p><div class="grid" style="margin-top:22px;align-items:stretch">' +
    '<div class="card price pro"><span class="tag">Pro</span><div class="amt">&pound;79<span> / month</span></div><p class="muted" style="margin:0">For suppliers who want AI to name them when buyers ask.</p><ul><li>Up to 150 questions of your own, local ones included</li><li>The websites AI cites where you&rsquo;re missing</li><li>Your fix of the month, plus 3 ready-to-paste answers</li><li>Rival alerts, and what AI says about you</li><li>Paid ChatGPT next to free on your top 50 questions</li><li>A real person to answer questions and improve your results</li></ul><a class="btn" href="/pro">See what you get with Pro</a></div>' +
    '<div class="card price fix"><span class="tag">Content for your gaps</span><div class="amt" style="font-size:34px">Just ask</div><p class="muted" style="margin:0">We can write the content for your gaps. Speak to us: our rates are very reasonable.</p><ul><li>One buyer question where AI names rivals, not you</li><li>The page that should answer it, rewritten and ready to paste</li><li>The sites AI cites for that question, and how to get on them</li><li>Next month&rsquo;s report shows if it worked</li></ul><a class="btn" href="/visibility-fix">Speak to us</a></div></div>' +
    '<p class="muted" style="margin-top:16px">The fix promises the work and an honest measurement, not a ranking: assistants change, and new text can take one or two monthly runs to be picked up.</p></section>';
  h += homeCompare();
  h += '<section class="s card" id="check" style="padding:30px"><div style="display:flex;flex-wrap:wrap;gap:20px 40px"><div style="flex:1 1 280px"><h2 style="font-size:28px">Free check: does ChatGPT recommend you?</h2><p style="color:var(--body);margin:0">We ask free ChatGPT 3 buyer questions about what you sell, with web search on, and show you whether you are named. About a minute. No sign-up, no card.</p></div>' +
    '<form method="post" action="/check" style="flex:2 1 420px"><div class="row"><div><label for="hc-company">Company name</label><input id="hc-company" name="company" required maxlength="80" autocomplete="organization"></div><div><label for="hc-product">What you sell</label><input id="hc-product" name="product" required maxlength="80" placeholder="e.g. gyro stabilisers"></div></div>' +
    '<div class="row"><div><label for="hc-website">Website (optional)</label><input id="hc-website" name="website" maxlength="120" placeholder="example.com"></div><div style="flex:0 0 auto;margin-top:12px"><button type="submit">Run my free check</button></div></div></form></div></section>';
  h += '<section class="s"><h2>Questions</h2><div class="grid" style="gap:0 40px">' +
    '<details><summary>Is this the same as SEO?</summary><p>Related, but not the same. Google ranks pages; an AI assistant reads a handful of pages and writes its own shortlist. You can rank well on Google and still be missing from ChatGPT&rsquo;s answer.</p></details>' +
    '<details><summary>Why these assistants?</summary><p>ChatGPT, Gemini, Claude and Perplexity together cover about 95% of AI assistant use. Microsoft Copilot has no public way to run these questions, so it is left out, and Gemini stands in for Google&rsquo;s AI Overviews.</p></details>' +
    '<details><summary>Why do results move from month to month?</summary><p>Assistants search the web fresh each time and their models change. The report records the model behind every answer and only treats a movement as real once it holds for two months.</p></details>' +
    '<details><summary>Can I pay to move up the league?</summary><p>No. The league shows only what the assistants say. Content for your gaps helps you improve what they read about you, and the next monthly runs show whether it worked.</p></details></div></section></div>';
  return sitePage("YachtingSignals: superyacht suppliers AI assistants recommend", h, { desc: "Monthly league tables of which superyacht suppliers ChatGPT, Gemini, Claude and Perplexity recommend. Free check: does ChatGPT recommend your company?", ld: "{\"@context\":\"https://schema.org\",\"@graph\":[{\"@type\":\"Organization\",\"@id\":\"https://yachtingsignals.com/#org\",\"name\":\"YachtingSignals\",\"alternateName\":[\"Yachting Signals\",\"yachtingsignals.com\"],\"url\":\"https://yachtingsignals.com/\",\"description\":\"Independent monthly measurement of which superyacht suppliers ChatGPT, Gemini, Claude and Perplexity recommend, with AI visibility reports for suppliers.\",\"sameAs\":[\"https://github.com/aliprentice/yacht\"]},{\"@type\":\"WebSite\",\"@id\":\"https://yachtingsignals.com/#site\",\"name\":\"YachtingSignals\",\"url\":\"https://yachtingsignals.com/\",\"publisher\":{\"@id\":\"https://yachtingsignals.com/#org\"}}]}" });
}

// Sitemap: the public pages, plus one league page per active category that has published results.
// lastmod for a league is the date its latest public run finished (last answer); static pages carry none (no honest date to give).
async function sitemapXml(env) {
  const base = 'https://yachtingsignals.com';
  const urls = [{ loc: base + '/' }, { loc: base + '/league' }, { loc: base + '/check' }, { loc: base + '/privacy' }, { loc: base + '/pro' }, { loc: base + '/visibility-fix' }, { loc: base + '/compare' }, { loc: base + '/about' }];
  const cats = (await env.DB.prepare('SELECT id FROM categories WHERE active = 1 ORDER BY name').all()).results;
  for (const c of cats) {
    const run = await publicRun(env, c.id);
    if (!run) continue;
    const r = await env.DB.prepare('SELECT substr(MAX(created_at), 1, 10) AS d FROM answers WHERE run_id = ?').bind(run.id).first();
    urls.push({ loc: base + '/league/' + encodeURIComponent(c.id), lastmod: r && r.d });
  }
  urls.push({ loc: base + '/insights' });
  try { for (const a of (await env.DB.prepare("SELECT slug, substr(COALESCE(updated_at, published_at),1,10) AS d FROM articles WHERE status = 'live'").all()).results) urls.push({ loc: base + '/insights/' + encodeURIComponent(a.slug), lastmod: a.d }); } catch (e) {}
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(function (u) { return '<url><loc>' + esc(u.loc) + '</loc>' + (u.lastmod ? '<lastmod>' + u.lastmod + '</lastmod>' : '') + '</url>'; }).join('\n') + '\n</urlset>\n';
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}

// ---- IndexNow (Bing etc.): key file at /<key>.txt, daily ping of changed sitemap URLs, /admin/indexnow?all=1 to resend all. Log: D1 indexnow_log.
const INDEXNOW_KEY = 'ac5adf12d3da4ac79ecbb3d36ba819d8';
async function indexNowRun(env, all) {
  const xml = await (await sitemapXml(env)).text();
  const items = [];
  xml.replace(/<url><loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?<\/url>/g, function (_, l, d) { items.push({ loc: l.replace(/&amp;/g, '&'), d: d || '' }); return ''; });
  let since = '';
  if (!all) { const last = await env.DB.prepare('SELECT substr(at, 1, 10) AS d FROM indexnow_log WHERE status BETWEEN 200 AND 299 ORDER BY id DESC LIMIT 1').first(); since = last ? last.d : ''; }
  const list = items.filter(function (u) { return !since || (u.d && u.d >= since); }).map(function (u) { return u.loc; });
  if (!list.length) return { n: 0, status: 0, note: 'nothing changed' };
  const res = env.BING_API_KEY ? await fetch('https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlBatch?apikey=' + encodeURIComponent(env.BING_API_KEY), { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ siteUrl: 'https://yachtingsignals.com/', urlList: list.slice(0, 100) }) }) : await fetch('https://www.bing.com/indexnow', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host: 'yachtingsignals.com', key: INDEXNOW_KEY, keyLocation: 'https://yachtingsignals.com/' + INDEXNOW_KEY + '.txt', urlList: list.slice(0, 10000) }) });
  const note = (await res.text()).slice(0, 300);
  await env.DB.prepare('INSERT INTO indexnow_log (n, status, note, urls) VALUES (?, ?, ?, ?)').bind(list.length, res.status, note, list.join('\n')).run();
  return { n: list.length, status: res.status, note: note };
}
async function indexNowDaily(env) {
  // With BING_API_KEY set, submissions go through Bing's Webmaster URL Submission API (IndexNow from Cloudflare IPs got 429 on 5 Dec 2026).
  const one = await env.DB.prepare('SELECT id, urls FROM indexnow_log WHERE status = -1 ORDER BY id LIMIT 1').first();
  if (one) { const u = one.urls || 'https://yachtingsignals.com/'; const res = await fetch('https://www.bing.com/indexnow?url=' + encodeURIComponent(u) + '&key=' + INDEXNOW_KEY); await env.DB.prepare('UPDATE indexnow_log SET status = ?, note = ?, n = 1, at = datetime(\'now\') WHERE id = ?').bind(res.status, ('single GET: ' + (await res.text())).slice(0, 300), one.id).run(); return; }
  const any = await env.DB.prepare('SELECT id FROM indexnow_log LIMIT 1').first();
  if (any && new Date().getUTCMinutes() !== 7) return;
  if (await env.DB.prepare("SELECT id FROM indexnow_log WHERE status BETWEEN 200 AND 299 AND at > datetime('now', '-23 hours') LIMIT 1").first()) return;
  if (await env.DB.prepare("SELECT id FROM indexnow_log WHERE at > datetime('now', '-50 minutes') LIMIT 1").first()) return;
  await indexNowRun(env, false);
}

const app = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (!LIVE_LEAGUES || Date.now() - LIVE_AT > 300000) { try { await liveLeagueList(env); } catch (e) {} }
      if (path === '/robots.txt') return new Response('User-agent: *\nAllow: /\nDisallow: /admin\n\nSitemap: https://yachtingsignals.com/sitemap.xml\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
      if (path === '/sitemap.xml') return await sitemapXml(env);
      if (path === '/' + INDEXNOW_KEY + '.txt') return new Response(INDEXNOW_KEY, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
      if (path === '/') return await homePage(env, url);
      if (path === '/monthly-report') return Response.redirect(url.origin + '/pro', 301); // monthly report withdrawn 9 Dec 2026 (ali: reports are lead gen only)
      if (path === '/pro') return salesPro();
      if (path === '/visibility-fix') return salesFix();
      if (path === '/compare') return comparePage();
      if (path === '/about') return aboutPage();
      if (path === '/start') return req.method === 'POST' ? await planPost(req, env) : Response.redirect(url.origin + '/' + (PLAN_PAGE[url.searchParams.get('plan')] || 'pro') + '#request', 301);
      if (path === '/privacy') return privacyPage();
      if (path === '/check' && req.method === 'POST') return await ckStart(req, env);
      if (path === '/check') return ckPage('Does ChatGPT recommend your company? Free check | YachtingSignals', ckForm(''), true);
      if (path.indexOf('/check/r/') === 0) return await ckShow(req, env, url);
      if (path === '/insights') return await insightsIndex(env);
      if (path.indexOf('/insights/') === 0) return await insightsArticle(env, decodeURIComponent(path.split('/')[2] || ''), url.searchParams.get('preview') === INSIGHTS_PREVIEW_KEY);
      if (path === '/llms.txt') return await llmsTxt(env);
      if (path === '/league') return await leaguePage(env, '');
      if (path.indexOf('/league/') === 0) return await leaguePage(env, decodeURIComponent(path.split('/')[2] || ''));
      if (path.indexOf('/admin') === 0) {
        if (!authed(req, env)) return new Response('Login needed', { status: 401, headers: { 'www-authenticate': 'Basic realm="AI tracker admin"' } });
        if (path === '/admin/indexnow') return new Response(JSON.stringify(await indexNowRun(env, url.searchParams.get('all') === '1'), null, 2), { headers: { 'content-type': 'application/json; charset=utf-8' } });
        if (req.method === 'POST') {
          const f = await req.formData();
          let msg = '';
          if (path === '/admin/run') { const r = await createRun(env, f.get('cat'), Number(f.get('limit')), ''); msg = 'Run ' + r.run + ' started: ' + r.jobs + ' questions to ask (' + r.engines.map(function (e) { return LABEL[e]; }).join(', ') + ').'; }
          else if (path === '/admin/tick') { const n = await tick(env, 2); msg = 'Processed ' + n + ' job(s).'; }
          else if (path === '/admin/candidate') { msg = await resolveCandidate(env, f); }
          return adminPage(env, msg);
        }
        if (path === '/admin' || path === '/admin/') return adminPage(env, '');
        const runId = Number(url.searchParams.get('run'));
        if (path === '/admin/insights') return await adminInsights(env);
        if (path.indexOf('/admin/insights/') === 0) return await insightsArticle(env, decodeURIComponent(path.split('/')[3] || ''), true);
        if (path === '/admin/sources') return await adminSources(env, false);
        if (path === '/admin/sources.csv') return await adminSources(env, true);
        if (path === '/admin/league') {
          const d = await leagueData(env, runId);
          if (!d) return page('Not found', 'Run not found');
          let h = '<p><a href="/admin">&larr; Admin</a></p><h1>' + esc(d.run.cname) + ': run ' + d.run.id + '</h1><p class="muted">' + d.tot + ' answers (' + d.perEngine.map(function (e) { return LABEL[e.engine] + ' ' + e.n; }).join(', ') + '). ' + d.unmatched + ' brand mentions waiting for approval are not counted yet.</p>';
          h += '<h2>League table</h2>' + leagueTable(d, 0);
          h += await buyTable(env, runId);
          h += '<h2>Also named: not stabiliser makers (' + d.adjacent.length + ')</h2><p class="muted">Named by the AIs in stabiliser answers but not stabiliser makers. Not ranked; each one took a place a stabiliser maker could have had.</p>' + (d.adjacent.length ? '<table><tr><th>Company</th><th>What they actually do</th><th class="n">Answers naming it</th></tr>' + d.adjacent.map(function (r) { return '<tr><td>' + esc(r.name) + '</td><td>' + esc(r.note || '') + '</td><td class="n">' + r.ans + '</td></tr>'; }).join('') + '</table>' : '<p>None.</p>');
          h += '<h2>METSTRADE exhibitors not named in any answer (' + d.missing.length + ')</h2><p>' + (d.missing.length ? d.missing.map(function (m) { return esc(m.name) + ' <span class="tag">' + esc(m.booth || '') + '</span>'; }).join(' &nbsp; ') : 'None: every exhibitor was named at least once.') + '</p>';
          h += '<h2>Websites the AIs cite most</h2><table><tr><th>Website</th><th class="n">Answers citing it</th></tr>' + d.domains.map(function (x) { return '<tr><td>' + esc(x.domain) + '</td><td class="n">' + x.n + '</td></tr>'; }).join('') + '</table>';
          return page('Run ' + d.run.id, h);
        }
        if (path === '/admin/answers') {
          const rows = (await env.DB.prepare('SELECT a.id, a.engine, a.model, a.text, p.n FROM answers a JOIN prompts p ON p.id = a.prompt_id WHERE a.run_id = ? ORDER BY p.n, a.engine').bind(runId).all()).results;
          let h = '<p><a href="/admin">&larr; Admin</a></p><h1>Answers, run ' + runId + '</h1>';
          for (const a of rows) {
            const ms = (await env.DB.prepare('SELECT m.raw_name, m.position, b.name FROM mentions m LEFT JOIN brands b ON b.id = m.brand_id WHERE m.answer_id = ? ORDER BY m.position').bind(a.id).all()).results;
            const cs = (await env.DB.prepare('SELECT DISTINCT domain FROM citations WHERE answer_id = ?').bind(a.id).all()).results;
            h += '<h2>Question ' + a.n + ': ' + esc(LABEL[a.engine]) + ' <span class="muted">' + esc(a.model) + '</span></h2><p><b>Brands found:</b> ' + (ms.map(function (m) { return esc(m.name || (m.raw_name + ' (waiting)')); }).join(', ') || 'none') + '<br><b>Sources:</b> ' + (cs.map(function (c) { return esc(c.domain); }).join(', ') || 'none') + '</p><pre>' + esc(a.text) + '</pre>';
          }
          return page('Answers', h);
        }
        if (path === '/admin/export.csv') {
          const rows = (await env.DB.prepare('SELECT a.run_id, a.engine, a.model, p.n, m.position, m.raw_name, b.name AS brand, b.exhibitor FROM mentions m JOIN answers a ON a.id = m.answer_id JOIN prompts p ON p.id = a.prompt_id LEFT JOIN brands b ON b.id = m.brand_id WHERE a.run_id = ? ORDER BY p.n, a.engine, m.position').bind(runId).all()).results;
          const lines = ['run,assistant,model,question,position,name_as_written,brand,exhibitor'].concat(rows.map(function (r) { return [r.run_id, LABEL[r.engine], r.model, r.n, r.position, r.raw_name, r.brand || '', r.exhibitor ? 'yes' : ''].map(csvCell).join(','); }));
          return new Response(lines.join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="run-' + runId + '.csv"' } });
        }
        return page('Not found', 'Not found');
      }
      return notFoundPage();
    } catch (e) {
      if (path.indexOf('/admin') === 0) return page('Error', '<h1>Something went wrong</h1><pre>' + esc((e && e.message) || e) + '</pre>');
      return sitePage('Back shortly | YachtingSignals', '<main class="narrow" style="padding-top:44px"><h1>Back shortly</h1><p>The league tables are being updated. Please try again in a few hours.</p><p><a href="/check">The free AI check</a> may also be unavailable until then.</p></main>', { status: 503, noindex: true });
    }
  },
  async scheduled(event, env, ctx) {
    if (event.cron === '0 3 1 * *') {
      const cats = (await env.DB.prepare('SELECT id FROM categories WHERE active = 1').all()).results;
      for (const c of cats) { try { await createRun(env, c.id, 1000, 'monthly'); } catch (e) {} }
      return;
    }
    try { await indexNowDaily(env); } catch (e) {}
    await tick(env, 5);
  }
};

// ---- Outreach report pages (/r/<slug>), private links, noindex. Data: outreach_pages table + the league run in D1.
const YR_ENG = ['openai', 'gemini', 'claude', 'perplexity'];
const YR_EN = { openai: 'ChatGPT', gemini: 'Gemini', claude: 'Claude', perplexity: 'Perplexity' };
const YR_CATN = { stabilisers: 'superyacht stabilisers', decking: 'superyacht decking and flooring', lighting: 'superyacht lighting', brokerage: 'superyacht brokerage and charter', tenders: 'superyacht tenders and limo tenders', watermakers: 'superyacht watermakers', glazing: 'superyacht glazing and windows', passerelles: 'superyacht passerelles and gangways', refit: 'superyacht refit and repair yards', interiors: 'superyacht interiors and furniture', avit: 'superyacht AV, IT and automation', hvac: 'superyacht air conditioning and HVAC', paint: 'superyacht paint and coatings', refit: 'superyacht refit and repair yards', interiors: 'superyacht interiors and furniture', avit: 'superyacht AV, IT and automation', hvac: 'superyacht air conditioning and HVAC', paint: 'superyacht paint and coatings', 'island-yachts': 'yacht charters and yacht sales in the Bahamas', yachtsblue: 'yacht brokerage, new build advisory and refit in Florida', nicholson: 'crewed yacht charter, yacht sales and management worldwide', asiayacht: 'yacht sales, Southeast Asia charter and yacht management in Hong Kong and Asia', mantaray: 'hydrofoil boats, efficient day boats and hydrofoil craft and systems for professional use', krm: 'superyacht refit and rebuild yards in Turkey and the Eastern Mediterranean', stationsat: 'yacht and maritime satellite connectivity, crew internet and maritime IT' };
const YR_CATS = { stabilisers: 'Stabilisers', decking: 'Decking & flooring', lighting: 'Lighting', brokerage: 'Brokerage & charter', tenders: 'Tenders & limo tenders', watermakers: 'Watermakers', glazing: 'Glazing & windows', passerelles: 'Passerelles & gangways', refit: 'Refit & repair', interiors: 'Interiors & furniture', avit: 'AV, IT & automation', hvac: 'HVAC & air conditioning', paint: 'Paint & coatings', refit: 'Refit & repair', interiors: 'Interiors & furniture', avit: 'AV, IT & automation', hvac: 'HVAC & air conditioning', paint: 'Paint & coatings', 'island-yachts': 'Bahamas charter & sales', yachtsblue: 'Florida brokerage & new build advisory', nicholson: 'Worldwide charter, sales & management', asiayacht: 'Hong Kong & Asia sales, charter & management', mantaray: 'Hydrofoil boats & foil systems', krm: 'Turkey & East Med refit yards', stationsat: 'Maritime connectivity & IT' };
const YR_RUNDATE = { 12: '18 November 2026', 15: '21 November 2026', 16: '21 November 2026', 17: '22 November 2026', 18: '24 November 2026', 19: '25 November 2026', 20: '28 November 2026', 21: '28 November 2026', 38: '4 December 2026', 39: '4 December 2026', 40: '4 December 2026', 41: '4 December 2026', 42: '4 December 2026', 44: '4 December 2026', 45: '4 December 2026', 50: '7 December 2026', 51: '8 December 2026', 52: '9 December 2026', 57: '10 December 2026', 58: '10 December 2026' };
const YR_CSS = `:root{--bg:#FBF8F3;--fg:#1F3240;--muted:#4E5F6C;--line:#E4DDD2;--card:#FFFFFF;--hero:#1F3240;--hero2:#2B4556;--herofg:#FFFFFF;--herosub:#C9D3DB;--accent:#1F7A99;--eyebrow:#8FD0EC;--yes:#1D6B4F;--yesbg:#DDF0E7;--no:#8A4B1B;--nobg:#F6E6D8;--na:#6B7780;
--display:'Fraunces',Georgia,serif;--body:'Nunito Sans',system-ui,-apple-system,sans-serif}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#121C24;--fg:#E7EDF1;--muted:#A9B7C1;--line:#2B3A46;--card:#1A2731;--hero:#0B141B;--hero2:#1E3140;--herofg:#FFFFFF;--herosub:#B8C6D0;--accent:#7CC4E0;--eyebrow:#8FD0EC;--yes:#9BE0BF;--yesbg:#183A2D;--no:#F1BE93;--nobg:#3E2A1B;--na:#8996A0;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#121C24;--fg:#E7EDF1;--muted:#A9B7C1;--line:#2B3A46;--card:#1A2731;--hero:#0B141B;--hero2:#1E3140;--herofg:#FFFFFF;--herosub:#B8C6D0;--accent:#7CC4E0;--eyebrow:#8FD0EC;--yes:#9BE0BF;--yesbg:#183A2D;--no:#F1BE93;--nobg:#3E2A1B;--na:#8996A0;color-scheme:dark}
body{background:var(--bg);color:var(--fg);font-family:var(--body);font-size:16px;line-height:1.55}
a{color:var(--accent)}
.wrap{max-width:1080px;margin:0 auto;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
.top{background:var(--hero);color:var(--herofg);padding-block:18px}
.top .wrap{display:flex;flex-wrap:wrap;gap:8px 16px;justify-content:space-between;align-items:baseline}
.brand{font-family:var(--display);font-weight:600;font-size:18px}
.meta{font-size:14px;color:var(--herosub)}
.hero{background:var(--hero);color:var(--herofg);padding-block:36px 56px}
.hero .wrap{display:flex;flex-direction:column;gap:16px}
.eyebrow{margin:0;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--eyebrow)}
h1{margin:0;font-family:var(--display);font-size:clamp(34px,5vw,54px);line-height:1.05;text-wrap:balance}
.lede{margin:0;font-size:18px;line-height:1.6;color:var(--herosub);max-width:68ch}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-top:8px}
.stat{background:var(--hero2);border-radius:12px;padding:18px}
.stat b{display:block;font-family:var(--display);font-size:38px;font-weight:700;line-height:1.1;font-variant-numeric:tabular-nums}
.stat span{font-size:15px;color:var(--herosub)}
main .wrap{display:flex;flex-direction:column;gap:44px;padding-block:44px}
section{display:flex;flex-direction:column;gap:14px;min-width:0}
h2{margin:0;font-family:var(--display);font-size:27px;line-height:1.2;text-wrap:balance}
.sub{margin:0;color:var(--muted);max-width:72ch}
.engines{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.eng{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;display:flex;flex-direction:column;gap:6px}
.eng h3{margin:0;font-size:16px}
.eng .n{font-family:var(--display);font-size:32px;font-weight:700;font-variant-numeric:tabular-nums}
.eng .n small{font-family:var(--body);font-size:15px;font-weight:600;color:var(--muted)}
.bar{height:8px;border-radius:4px;background:var(--line);overflow:hidden}.bar i{display:block;height:100%;background:var(--accent)}
.eng p{margin:0;font-size:14px;color:var(--muted)}
.quotes{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px}
blockquote{margin:0;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;display:flex;flex-direction:column;gap:10px}
blockquote p{margin:0;font-family:var(--display);font-size:18px;line-height:1.45}
blockquote footer{font-size:13px;color:var(--muted)}
.tbl{overflow-x:auto;border:1px solid var(--line);border-radius:12px;background:var(--card)}
table{border-collapse:collapse;width:100%;font-size:14px;min-width:720px}
th,td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:700}
td.c,th.c{text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums}
tr:last-child td{border-bottom:0}
.pill{display:inline-block;min-width:34px;padding:2px 8px;border-radius:999px;font-weight:700;font-size:13px}
.y{background:var(--yesbg);color:var(--yes)}.x{color:var(--na)}
.key{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:14px;color:var(--muted);margin:0}
.wins{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:14px;counter-reset:w}
.win{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;display:flex;flex-direction:column;gap:8px}
.win h3{margin:0;font-size:17px}.win p{margin:0;font-size:15px;color:var(--muted)}
.win .num{font-family:var(--display);font-size:22px;font-weight:700;color:var(--accent)}
.offer{background:var(--hero);color:var(--herofg);border-radius:14px;padding:26px;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:20px}
.offer h3{margin:0 0 6px;font-family:var(--display);font-size:22px}.offer p{margin:0;color:var(--herosub);font-size:15px}
.fine{font-size:13px;color:var(--muted);max-width:90ch;margin:0}
.next{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px 26px}
.next h2{margin-top:0}.next ol{margin:0;padding-left:22px}.next li{margin:0 0 8px}.next li:last-child{margin-bottom:0}
ul.plain{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:4px}
@media print{body{background:#fff}.tbl{overflow:visible}table{min-width:0}section,.win,blockquote,.eng,tr{break-inside:avoid}main .wrap{padding-block:28px;gap:30px}}`;
function yrTm(n) { return n === 1 ? 'once' : `${n} times`; }
function yrEsc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;'); }
function yrOrd(n) { n = Math.trunc(n); const t = n % 100; const s = (t >= 10 && t <= 20) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'); return n + s; }
function yrRound(x) { const f = Math.floor(x), d = x - f; if (d > 0.5) return f + 1; if (d < 0.5) return f; return f % 2 === 0 ? f : f + 1; }
function yrRe(s) { return s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&'); }
const YR_W = /[\p{L}\p{N}_]/u;
function yrWordRe(n) {
  const a = Array.from(n), first = YR_W.test(a[0]), last = YR_W.test(a[a.length - 1]);
  return new RegExp((first ? '(?<![\\p{L}\\p{N}_])' : '(?<=[\\p{L}\\p{N}_])') + yrRe(n) + (last ? '(?![\\p{L}\\p{N}_])' : '(?=[\\p{L}\\p{N}_])'), 'iu');
}
function yrStripChars(s, chars) { let a = 0, b = s.length; while (a < b && chars.includes(s[a])) a++; while (b > a && chars.includes(s[b - 1])) b--; return s.slice(a, b); }
function yrClean(s) {
  s = s.replace(/\(\[[^\]]*\]\([^)]*\)\)/g, '');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/https?:\/\/\S+/g, '');
  s = s.replace(/\[(?:web:)?\d+\]/g, '');
  s = s.split('**').join('').split('__').join('').split('`').join('');
  s = s.trim().replace(/^[#>\-\*\d\.\s]+/, '');
  s = yrStripChars(s.replace(/\s+/g, ' '), ' |;:-');
  return s;
}
function yrQuotes(names, answerIds, texts, ANS) {
  const out = [];
  const plain = names.map(n => new RegExp(yrRe(n), 'i')), word = names.map(yrWordRe);
  for (const aid of answerIds) {
    const t = texts[aid]; if (!t) continue;
    const a = ANS[aid]; let parts = [];
    for (const line of t.split('\n')) {
      if (line.includes('|')) {
        const cells = line.split('|').filter(c => c.trim());
        if (plain.some(r => r.test(line))) {
          const cs = cells.slice(0, 3).map(yrClean).filter(Boolean);
          if (cs.length) parts.push(cs[0] + (cs.length > 1 ? ': ' + cs.slice(1).join('; ') : ''));
        }
      } else parts = parts.concat(line.split(/(?<=[.!?])\s+/));
    }
    for (const p of parts) {
      const c = yrClean(p), len = Array.from(c).length;
      if (len < 60 || len > 230) continue;
      if (!word.some(r => r.test(c))) continue;
      if ((c.match(/,/g) || []).length > 6) continue;
      out.push([a.engine, a.prompt_id, c]); break;
    }
  }
  const chosen = [], used = new Set();
  for (const e of YR_ENG.concat(YR_ENG)) {
    for (const q of out) if (q[0] === e && !used.has(q[1]) && !chosen.some(x => x[2] === q[2])) { chosen.push(q); used.add(q[1]); break; }
    if (chosen.length >= 3) break;
  }
  return chosen.slice(0, 3);
}
// d: {answers:[{id,prompt_id,engine}], mentions:[{answer_id,brand_id,position}], cites:[{answer_id,domain}], brands:{id:{name,aliases,kind}}, prompts:{id:{n,text,weight}}, texts:{id:text}}
function yrCompute(m, d) {
  const B = d.brands, P = d.prompts, bid = m.brand_id, lid = m.leader_id;
  const ment = new Map(); for (const x of d.mentions) { if (!ment.has(x.answer_id)) ment.set(x.answer_id, []); ment.get(x.answer_id).push(x); }
  const cites = new Map(); for (const c of d.cites) { const dm = c.domain.toLowerCase().replace(/^www\./, ''); if (!cites.has(c.answer_id)) cites.set(c.answer_id, []); cites.get(c.answer_id).push(dm); }
  const ANS = {}; const nE = {}; for (const a of d.answers) { ANS[a.id] = a; nE[a.engine] = (nE[a.engine] || 0) + 1; }
  const total = d.answers.length;
  const kind = b => (B[b] || {}).kind;
  const grid = new Map(), top3 = {};
  for (const a of d.answers) {
    const ms = (ment.get(a.id) || []).slice().sort((x, y) => x.position - y.position);
    const pos = new Map();
    for (const x of ms) if (x.brand_id && !pos.has(x.brand_id)) pos.set(x.brand_id, x.position);
    grid.set(a.prompt_id + '|' + a.engine, { aid: a.id, pid: a.prompt_id, e: a.engine, pos });
    if (a.engine === 'openai') {
      const seen = [];
      for (const x of ms) if (x.brand_id && !seen.includes(x.brand_id) && kind(x.brand_id) === 'maker') seen.push(x.brand_id);
      top3[a.prompt_id] = seen.slice(0, 3).map(b => B[b].name);
    }
  }
  const place = (pos, b) => { if (!pos.has(b)) return 0; const order = [...pos.entries()].sort((x, y) => x[1] - y[1]).map(x => x[0]); return order.indexOf(b) + 1; };
  const G = [...grid.values()];
  const myAns = G.filter(g => g.pos.has(bid)).map(g => g.aid);
  const ldAns = G.filter(g => g.pos.has(lid)).length;
  const first = G.filter(g => place(g.pos, bid) === 1).length, ldFirst = G.filter(g => place(g.pos, lid) === 1).length;
  const perE = {}, perLd = {};
  for (const e of YR_ENG) { perE[e] = G.filter(g => g.e === e && g.pos.has(bid)).length; perLd[e] = G.filter(g => g.e === e && g.pos.has(lid)).length; }
  const prompts = [...new Set(d.answers.map(a => a.prompt_id))].sort((x, y) => P[x].n - P[y].n);
  const qrows = prompts.map(p => {
    const cells = YR_ENG.map(e => { const g = grid.get(p + '|' + e); return g ? place(g.pos, bid) : null; });
    let rivals = 0; for (const e of YR_ENG) { const g = grid.get(p + '|' + e); if (g) for (const b of g.pos.keys()) if (kind(b) === 'maker') rivals++; }
    return { n: P[p].n, q: P[p].text, w: P[p].weight, cells, top: top3[p] || [], rivals };
  });
  const isNamed = q => q.cells.some(c => c);
  const missed = qrows.filter(q => !isNamed(q));
  const missedKey = missed.slice().sort((a, b) => (b.w - a.w) || (b.rivals - a.rivals)).slice(0, 6);
  const sl = qrows.filter(q => q.w === 3), slNamed = sl.filter(isNamed);
  let ownC = 0, ldC = 0;
  for (const a of d.answers) for (const c of (cites.get(a.id) || [])) { if (m.own && (c === m.own || c.endsWith('.' + m.own))) ownC++; if (m.ld_dom && c === m.ld_dom) ldC++; }
  const brand = B[bid]; const names = [brand.name].concat(JSON.parse(brand.aliases || '[]'));
  const qAns = myAns.slice().sort((x, y) => YR_ENG.indexOf(ANS[x].engine) - YR_ENG.indexOf(ANS[y].engine));
  const quotes = yrQuotes(names, qAns, d.texts, ANS);
  const ratio = e => perE[e] / Math.max(1, nE[e] || 1);
  let best = YR_ENG[0]; for (const e of YR_ENG) if (ratio(e) > ratio(best)) best = e;
  const withN = YR_ENG.filter(e => nE[e]); let worst = withN[0]; for (const e of withN) if (ratio(e) < ratio(worst)) worst = e;
  return { cat: m.cat, run: m.run_id, nm: m.nm, rank: m.rank, score: m.score, ans: myAns.length, first, total, nq: prompts.length,
    leader: B[lid].name, ld_score: m.ld_score, ld_ans: ldAns, ld_first: ldFirst, per_e: perE, per_e_ld: perLd, nE,
    missed: missed.length, sl: sl.length, sl_named: slNamed.length, own: m.own, own_c: ownC, ld_dom: m.ld_dom, ld_c: ldC,
    pubs: JSON.parse(m.pubs || '[]'), best_e: best, worst_e: worst, qrows, missedKey, quotes, P };
}
function yrHeadline(b, i) {
  let s = `${b} is named in ${i.ans} of ${i.total} AI answers to ${i.nq} buyer questions about ${YR_CATN[i.cat]}, which puts you ${yrOrd(i.rank)} of ${i.nm} brands. `;
  s += i.rank === 1 ? `The next brand, ${i.leader}, is named in ${i.ld_ans}. ` : `The category leader, ${i.leader}, is named in ${i.ld_ans}. `;
  const pe = i.per_e, ne = i.nE, be = i.best_e;
  if (pe.openai === 0) s += `ChatGPT, which handles about 7 in 10 AI searches, did not name you in any of its ${ne.openai} answers. `;
  else if (pe.openai / ne.openai < pe[be] / ne[be] / 2) s += `You do far better on ${YR_EN[be]} (${pe[be]} of ${ne[be]}) than on ChatGPT (${pe.openai} of ${ne.openai}), and ChatGPT carries most of the traffic. `;
  else s += `ChatGPT names you in ${pe.openai} of its ${ne.openai} answers. `;
  if (i.sl) s += `On the ${i.sl} shortlist questions, where a buyer asks who to call, you appear on ${i.sl_named}.`;
  return s;
}
function yrWins(i) {
  const w = [], mk = i.missedKey;
  if (mk.length) {
    const q = mk[0];
    w.push(['Answer the questions you are missing', `None of the four assistants named you when asked: “${q.q}” They named ${q.top.slice(0, 3).join(', ') || 'other brands'} instead. A plain page on your own site that answers this question directly, with facts the AI can quote, is the quickest way in. You were missing from ${i.missed} of ${i.nq} questions in total.`]);
  }
  if (i.own) {
    if (i.own_c === 0) w.push(['Get your own site read', `In ${i.total} answers the assistants never cited ${i.own}. ` + (i.ld_dom && i.ld_c ? `They cited ${i.ld_dom} ${yrTm(i.ld_c)}. ` : '') + "When the AI cannot find a clear page about what you make and for which yachts, it falls back on other brands' sites and on articles."]);
    else w.push(['Give the AI more to quote from your site', `The assistants cited ${i.own} ${yrTm(i.own_c)} in ${i.total} answers` + (i.ld_dom && i.ld_c ? `, against ${i.ld_c} for ${i.ld_dom}` : '') + '. Pages that name yacht sizes, projects and specifications give them more to quote.']);
  }
  if (i.pubs.length) w.push(['Get into the articles they read', `In the answers that named other brands but not you, the assistants read ${i.pubs.slice(0, 3).map(p => p[0]).join(', ')} most often. A mention or a guide in those publications puts you into the sources the AI already trusts.`]);
  const pe = i.per_e, ne = i.nE, e = i.worst_e, be = i.best_e;
  w.push([`Close the gap on ${YR_EN[e]}`, `${YR_EN[e]} named you in ${pe[e]} of ${ne[e]} answers, against ${pe[be]} of ${ne[be]} on ${YR_EN[be]}. ` + (e === 'openai' ? 'ChatGPT is the one most buyers use, so this gap matters most.' : 'Each assistant reads different sources, so a gap here usually means a missing listing or article it relies on.')]);
  return w.slice(0, 4);
}
function yrCell(c) { if (c === null) return '<td class="c x">–</td>'; if (c === 0) return '<td class="c x">·</td>'; return `<td class="c"><span class="pill y">${yrOrd(c)}</span></td>`; }
// returns [headHtml, bodyHtml]
function yrRender(m, i) {
  const b = m.bname, cat = i.cat, pe = i.per_e, ne = i.nE, pl = i.per_e_ld, L = yrEsc(i.leader);
  const head = [`<title>${yrEsc(b)} AI visibility report</title>`,
    '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=Nunito+Sans:opsz,wght@6..12,400;6..12,600;6..12,700&display=swap">',
    `<style>\n${YR_CSS}\n</style>`].join('\n');
  const h = [`<header class="top"><div class="wrap"><span class="brand">YachtingSignals</span><span class="meta">Private report · ${yrEsc(YR_CATS[cat])} · ${yrEsc((YR_RUNDATE[m.run_id] || '1 November 2026').replace(/^\d+ /, ''))}</span></div></header>`,
    `<div class="hero"><div class="wrap"><p class="eyebrow">Prepared for ${yrEsc(m.company)}</p><h1>How the AI assistants rank ${yrEsc(b)}</h1><p class="lede">${yrEsc(yrHeadline(b, i))}</p>`,
    '<div class="stats">',
    `<div class="stat"><b>${yrOrd(i.rank)}</b><span>of ${i.nm} brands the AIs named</span></div>`,
    `<div class="stat"><b>${yrRound(i.score)}<small style="font-size:18px"> / 100</small></b><span>AI visibility score (${L} ${yrRound(i.ld_score)})</span></div>`,
    `<div class="stat"><b>${i.ans}</b><span>of ${i.total} answers name you (${L} ${i.ld_ans})</span></div>`,
    `<div class="stat"><b>${i.first}</b><span>answers name you first (${L} ${i.ld_first})</span></div>`,
    '</div></div></div><main><div class="wrap">'];
  h.push("<section><h2>Your results on each assistant</h2><p class=\"sub\">How many of each assistant's answers named you. The score weights them by how many people use each one: ChatGPT 71%, Gemini 19%, Claude 7%, Perplexity 3%.</p><div class=\"engines\">");
  for (const e of YR_ENG) {
    if (!ne[e]) continue;
    const pct = yrRound(100 * pe[e] / ne[e]);
    h.push(`<div class="eng"><h3>${YR_EN[e]}</h3><div class="n">${pe[e]} <small>of ${ne[e]} answers</small></div><div class="bar" role="img" aria-label="${pct}%"><i style="width:${pct}%"></i></div><p>${L}: ${pl[e]} of ${ne[e]}</p></div>`);
  }
  h.push('</div></section>');
  if (i.quotes.length) {
    h.push("<section><h2>How the AI describes you</h2><p class=\"sub\">Lines taken from this month's answers, word for word.</p><div class=\"quotes\">");
    for (const [e, pid, q] of i.quotes) {
      let qq = i.P[pid].text; if (Array.from(qq).length >= 90) { const c = Array.from(qq).slice(0, 87).join(''); const k = c.lastIndexOf(' '); qq = (k >= 0 ? c.slice(0, k) : c) + '…'; }
      h.push(`<blockquote><p>“${yrEsc(q)}”</p><footer>${YR_EN[e]} · asked “${yrEsc(qq)}”</footer></blockquote>`);
    }
    h.push('</div></section>');
  }
  if (i.missedKey.length) {
    h.push(`<section><h2>Questions where you were not named</h2><p class="sub">You were missing from all four assistants on ${i.missed} of the ${i.nq} questions. These are the ones that matter most, starting with shortlist questions where a buyer asks who to call.</p><div class="tbl"><table><thead><tr><th>Buyer question</th><th>Named first by ChatGPT</th></tr></thead><tbody>`);
    for (const q of i.missedKey) h.push(`<tr><td>${yrEsc(q.q)}</td><td>${yrEsc(q.top.join(' · ') || 'No brand named')}</td></tr>`);
    h.push('</tbody></table></div></section>');
  }
  const named = i.qrows;
  if (named.length) {
    h.push('<section><h2>Every question we asked, and who answered</h2><p class="key"><span><span class="pill y">3rd</span> your place among the brands in that answer</span><span>· not named</span></p><div class="tbl"><table><thead><tr><th class="c">#</th><th>Buyer question</th>' + YR_ENG.map(e => `<th class="c">${YR_EN[e]}</th>`).join('') + "<th>ChatGPT's top 3</th></tr></thead><tbody>");
    for (const q of named) h.push(`<tr><td class="c">${q.n}</td><td>${yrEsc(q.q)}</td>` + q.cells.map(yrCell).join('') + `<td>${yrEsc(q.top.join(' · '))}</td></tr>`);
    h.push('</tbody></table></div></section>');
  }
  h.push('<section><h2>The websites the AI trusts here</h2>');
  if (i.own) h.push(`<p class="sub">Your site, ${yrEsc(i.own)}, was cited ${yrTm(i.own_c)} across all ${i.total} answers` + (i.ld_dom ? `; ${yrEsc(i.ld_dom)} was cited ${yrTm(i.ld_c)}.` : '.') + '</p>');
  if (i.pubs.length) h.push('<p class="sub">Sites read most often in the answers that named other brands but not you:</p><ul class="plain">' + i.pubs.map(p => `<li><b>${yrEsc(p[0])}</b>, in ${p[1]} answers</li>`).join('') + '</ul>');
  h.push('</section>');
  const isPro = /-pro-/.test(String(m.slug || ''));
  if (isPro) {
    h.push(`<section class="next"><h2>These are your ${i.nq} questions. Pro takes you to 150.</h2><p>This report covers ${i.nq} buyer questions written for ${yrEsc(m.company)}. With Pro you get up to 150, on any market, country, product or service you choose, and we build your AI visibility around them, including any promotions you need.</p><ul class="plain"><li><b>Up to 150 questions of your own</b>, asked of ChatGPT, Gemini, Claude and Perplexity every month.</li><li><b>Any market, country, product or service</b>, new launches and promotions included.</li><li><b>Your quickest wins</b>: the few changes most likely to get you named, and which to do first.</li><li><b>Recommendations, a content gap analysis and draft content</b>, so you know what to change and have the words ready.</li><li><b>A real person to talk to</b>: ask questions, change your questions, or talk through your results or content at any time.</li></ul><p>Want to see where Pro would take you? Reply to the message you received or write to <a href="mailto:ali@yachtingsignals.com">ali@yachtingsignals.com</a>.</p></section>`);
  } else {
    h.push('<section><h2>Your quickest wins</h2><div class="wins">');
    yrWins(i).forEach(([t, txt], k) => h.push(`<div class="win"><span class="num">${k + 1}</span><h3>${yrEsc(t)}</h3><p>${yrEsc(txt)}</p></div>`));
    h.push('</div></section>');
  }
  h.push("<section class=\"offer\"><div><h3>Pro, £79 a month</h3><p>Your rank, score and every answer each month, plus up to 150 questions of your own on any market, country, product or service, your quickest wins, recommendations, a content gap analysis and draft content. And a real person to talk to about your questions, results or content at any time.</p></div><div><h3>Content for your gaps</h3><p>We can write the content for your gaps too. Speak to us: our rates are very reasonable.</p></div></section>");
  h.push("<section class=\"next\"><h2>Next steps if you're interested</h2><ol><li><b>Reply or email.</b> Reply to the message you received, or write to <a href=\"mailto:ali@yachtingsignals.com\">ali@yachtingsignals.com</a>. A one-line \"interested\" is enough.</li><li><b>We agree what to track.</b> We confirm your category, the competitors you care about and the search terms your buyers use (up to 150 of your own on Pro).</li><li><b>You start Pro.</b> £79 a month. Each monthly report shows your rank, every question and who was named instead.</li><li><b>Optional: content for your gaps.</b> We can write it for you. Speak to us: our rates are very reasonable.</li></ol></section>");
  h.push(`<p class="fine">Prepared from ${i.nq} buyer questions asked of ChatGPT, Gemini, Claude and Perplexity with web search on, on ${YR_RUNDATE[i.run]} (${i.total} answers). Quotes are taken from the AI's answers, not from ${yrEsc(b)}, and YachtingSignals has not checked them. Results come from the assistants' official connections and can differ slightly from what a signed-in user sees. </p>`);
  h.push(`<p class="fine">Questions, or want Pro or content for your gaps? Reply to the message you received or write to <b>ali@yachtingsignals.com</b>. See the full league at <a href="https://yachtingsignals.com/league/${cat}">yachtingsignals.com/league/${cat}</a>. <a href="https://yachtingsignals.com/privacy">Privacy</a>.</p>`);
  h.push('</div></main>');
  return [head, h.join('\n')];
}
async function yrLoad(env, m) {
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a).all().then(r => r.results);
  const run = m.run_id;
  const [answers, mentions, cites, brands, prompts] = await Promise.all([
    q('SELECT id, prompt_id, engine FROM answers WHERE run_id = ? ORDER BY id', run),
    q('SELECT answer_id, brand_id, position FROM mentions WHERE run_id = ? AND brand_id IS NOT NULL ORDER BY id', run),
    q('SELECT answer_id, domain FROM citations WHERE run_id = ? ORDER BY id', run),
    q('SELECT id, name, aliases, kind FROM brands WHERE id IN (SELECT DISTINCT brand_id FROM mentions WHERE run_id = ? AND brand_id IS NOT NULL) OR id = ? OR id = ?', run, m.brand_id, m.leader_id),
    q('SELECT id, n, text, weight FROM prompts WHERE id IN (SELECT DISTINCT prompt_id FROM answers WHERE run_id = ?)', run)]);
  const texts = {};
  for (const r of await q('SELECT a.id, a.text FROM answers a WHERE a.run_id = ? AND a.id IN (SELECT answer_id FROM mentions WHERE run_id = ? AND brand_id = ?)', run, run, m.brand_id)) texts[r.id] = r.text;
  const B = {}; for (const b of brands) B[b.id] = b; const P = {}; for (const p of prompts) P[p.id] = p;
  return { answers, mentions, cites, brands: B, prompts: P, texts };
}
// preview = true (?preview=1): our own checks, left out of the view counter and Analytics.
async function outreachPage(env, slug, ctx, preview) {
  const hdr = { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex, nofollow, noarchive', 'cache-control': 'private, no-store', 'referrer-policy': 'strict-origin-when-cross-origin' };
  let m = null;
  try { m = await env.DB.prepare('SELECT * FROM outreach_pages WHERE slug = ?').bind(slug).first(); } catch (e) { m = null; }
  if (!m) return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Report not found</title></head><body style="font-family:system-ui,sans-serif;padding:40px 16px;max-width:640px;margin:0 auto"><h1>Report not found</h1><p>This link may be mistyped. Write to ali@yachtingsignals.com and we will send it again.</p><p><a href="/">YachtingSignals</a></p></body></html>', { status: 404, headers: hdr });
  const d = await yrLoad(env, m);
  const [head, body] = yrRender(m, yrCompute(m, d));
  if (!preview) try { const p = env.DB.prepare("UPDATE outreach_pages SET views = views + 1, last_view = datetime('now') WHERE slug = ?").bind(slug).run(); if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p; } catch (e) {}
  return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex, nofollow, noarchive">' + (preview ? '' : GTM_HEAD) + head + '</head><body style="margin:0">' + (preview ? '' : GTM_BODY) + body + '</body></html>', { headers: hdr });
}

// One address per page: https, no www, no trailing slash. Public pages also name it in a canonical tag.

// ---- About page (/about), added 5 Dec 2026 (ali approved). LinkedIn and call links to add later.
function aboutPage() {
  const h = '<main class="wrap" style="padding-top:44px;max-width:760px"><p class="eyebrow">About</p><h1>We ask the AI assistants what your buyers ask. Then we publish what they say.</h1>' +
    '<p class="lead">YachtingSignals tracks which superyacht suppliers ChatGPT, Gemini, Claude and Perplexity recommend, every month, in every category we cover.</p>' +
    '<h2>Who runs it</h2><p>YachtingSignals is run by Ali Prentice from Roquefort-les-Pins, close to Antibes and the French Riviera, the heart of the yachting industry. My background is many years in analytics and improving conversion rates.</p>' +
    '<p>I started it because buyers now ask an AI assistant for a shortlist before they call anyone, and nobody in yachting could see who was on that list. Companies also need to see where their content has gaps, and how to get recognised and found in AI search results.</p>' +
    '<h2>What we measure</h2><ul><li>Up to 100 buyer questions per category, written the way an owner, captain, shipyard or broker would ask them.</li><li>The same questions go to ChatGPT, Gemini, Claude and Perplexity, with web search on.</li><li>We record every brand named, in order, and every website each assistant cites.</li><li>Since November 2026 we have tracked 14 categories and collected nearly 6,000 answers.</li></ul>' +
    '<h2>What we don&rsquo;t do</h2><ul><li>Nobody pays to be in a league, and nobody can pay to move up one.</li><li>We don&rsquo;t sell ads or sponsored placements.</li><li>Clients get their own report. The public leagues use the same method for everyone.</li></ul>' +
    '<h2>Why trust the numbers</h2><p>Every league page shows the date of its run and how many answers it is built on. Each article explains how we measured it. Assistants change their answers from month to month, so we re-run every category monthly and show the date at the top.</p>' +
    '<div class="card" style="margin-top:28px"><h3>Get in touch</h3><p style="color:var(--body)"><a href="mailto:ali@yachtingsignals.com" style="font-weight:700">ali@yachtingsignals.com</a></p><a class="btn" href="/league">See the leagues</a> <a class="btn" href="/check">Run my free check</a></div></main>';
  const ld = { '@context': 'https://schema.org', '@type': 'AboutPage', name: 'About YachtingSignals', url: CANON_BASE + '/about', mainEntity: { '@type': 'Organization', name: 'YachtingSignals', url: CANON_BASE, founder: { '@type': 'Person', name: 'Ali Prentice', jobTitle: 'Founder', address: { '@type': 'PostalAddress', addressLocality: 'Roquefort-les-Pins', addressCountry: 'FR' } } } };
  return sitePage('About YachtingSignals: who runs it and how we measure', h, { desc: 'Who runs YachtingSignals, what we measure each month across ChatGPT, Gemini, Claude and Perplexity, and why nobody can pay to be in a league.', ld: JSON.stringify(ld).replace(/</g, '\\u003c') });
}
// Private preview of draft articles without admin login: /insights/<slug>?preview=<key>. Drafts stay noindex. Change the key to revoke.
const INSIGHTS_PREVIEW_KEY = '28d9f63d588f106077';
// ---- Insights articles (/insights). Articles live in D1 table `articles`; status 'draft' or 'live'.
// Publish: UPDATE articles SET status='live', published_at=datetime('now') WHERE slug=?  (no deploy needed)
// Drafts are viewable only behind admin login at /admin/insights/<slug>.
async function insightsIndex(env) {
  let rows = [];
  try { rows = (await env.DB.prepare("SELECT slug, title, description, substr(published_at,1,10) AS d FROM articles WHERE status = 'live' ORDER BY published_at DESC").all()).results; } catch (e) { rows = []; }
  let h = '<main class="wrap" style="padding-top:44px"><p class="eyebrow">Insights</p><h1>What the AI assistants say about superyacht suppliers</h1><p class="lead">Findings from our monthly runs: the same buyer questions asked of ChatGPT, Gemini, Claude and Perplexity, with web search on.</p>';
  if (!rows.length) h += '<div class="card"><p style="margin:0">First articles coming soon. Meanwhile, see the <a href="/league">league tables</a>.</p></div>';
  for (const r of rows) h += '<div class="card"><h3 style="margin:0 0 6px"><a href="/insights/' + esc(r.slug) + '">' + esc(r.title) + '</a></h3><p class="muted" style="margin:0">' + esc(r.d || '') + (r.description ? ' &middot; ' + esc(r.description) : '') + '</p></div>';
  h += '</main>';
  return sitePage('Insights: what AI recommends in yachting | YachtingSignals', h, { desc: 'Data from monthly runs of buyer questions on ChatGPT, Gemini, Claude and Perplexity: which superyacht suppliers and websites the AI assistants recommend.' });
}
function insightsLd(a) {
  return JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', headline: a.title, description: a.description || '', datePublished: a.published_at || a.updated_at, dateModified: a.updated_at, mainEntityOfPage: CANON_BASE + '/insights/' + a.slug, author: { '@type': 'Organization', name: 'YachtingSignals', url: CANON_BASE }, publisher: { '@type': 'Organization', name: 'YachtingSignals', url: CANON_BASE } }).replace(/</g, '\\u003c');
}
async function insightsArticle(env, slug, admin) {
  let a = null;
  try { a = await env.DB.prepare('SELECT * FROM articles WHERE slug = ?' + (admin ? '' : " AND status = 'live'")).bind(slug).first(); } catch (e) { a = null; }
  if (!a) return notFoundPage();
  const banner = a.status !== 'live' ? '<div class="card" style="background:#fff4d6;margin-bottom:16px"><strong>Draft preview.</strong> Not public. Publish with: UPDATE articles SET status=\'live\', published_at=datetime(\'now\') WHERE slug=\'' + esc(a.slug) + '\'</div>' : '';
  let runD = '';
  if (a.run_id) { try { const rr = await env.DB.prepare('SELECT created_at FROM runs WHERE id = ?').bind(a.run_id).first(); if (rr && rr.created_at) runD = fmtDate(rr.created_at); } catch (e) {} }
  const dl = '<p class="muted ys-dateline" style="font-size:14px;margin:-6px 0 18px">Updated <time datetime="' + esc(String(a.updated_at || '').slice(0, 10)) + '">' + fmtDate(a.updated_at) + '</time>' + (runD ? ' &middot; Data from our run of ' + runD + ' &middot; Refreshed after each monthly run' : '') + '</p>';
  let abody = String(a.body || ''); const hk = abody.indexOf('</h1>'); abody = hk >= 0 ? abody.slice(0, hk + 5) + dl + abody.slice(hk + 5) : dl + abody;
  return sitePage(a.title + ' | YachtingSignals', '<main class="wrap" style="padding-top:44px">' + banner + abody + '</main>', { desc: a.description, ld: insightsLd(a), noindex: a.status !== 'live' });
}
async function adminInsights(env) {
  let rows = [];
  try { rows = (await env.DB.prepare('SELECT slug, title, status, updated_at FROM articles ORDER BY updated_at DESC').all()).results; } catch (e) { rows = []; }
  let h = '<h1>Insights articles</h1><table><tr><th>Status</th><th>Title</th><th>Updated</th></tr>';
  for (const r of rows) h += '<tr><td>' + esc(r.status) + '</td><td><a href="/admin/insights/' + esc(r.slug) + '">' + esc(r.title) + '</a></td><td>' + esc(r.updated_at) + '</td></tr>';
  return page('Insights admin', h + '</table>');
}
async function llmsTxt(env) {
  let t = '# YachtingSignals\n\n> Independent monthly measurement of which superyacht suppliers ChatGPT, Gemini, Claude and Perplexity recommend to buyers. The same buyer questions are asked of each assistant with web search on; every brand named and every website cited is recorded. Nobody pays to be in a league.\n\n## League tables\n\n';
  for (const c of (LIVE_LEAGUES && LIVE_LEAGUES.length ? LIVE_LEAGUES : DEFAULT_LEAGUES)) t += '- [' + c.name + '](' + CANON_BASE + '/league/' + c.id + ')\n';
  let rows = [];
  try { rows = (await env.DB.prepare("SELECT slug, title, description FROM articles WHERE status = 'live' ORDER BY published_at DESC").all()).results; } catch (e) { rows = []; }
  if (rows.length) { t += '\n## Insights\n\n'; for (const r of rows) t += '- [' + r.title + '](' + CANON_BASE + '/insights/' + r.slug + ')' + (r.description ? ': ' + r.description : '') + '\n'; }
  t += '\n## For suppliers\n\n- [Free AI check](' + CANON_BASE + '/check): three buyer questions on free ChatGPT for your company\n- [Pricing](' + CANON_BASE + '/#pricing)\n- [Pro](' + CANON_BASE + '/pro): 79 pounds a month; up to 150 questions of your own on any market, product or service, with recommendations, content gap analysis and draft content\n- [Visibility fix](' + CANON_BASE + '/visibility-fix): content for your gaps, at very reasonable rates on request; we write the pages that should get you named for buyer questions you miss\n- [Compare](' + CANON_BASE + '/compare): prices and services of AI visibility tools and agencies compared with YachtingSignals\n';
  return new Response(t, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

const CANON_BASE = 'https://yachtingsignals.com';
// ===== VISIT AND CLICK TRACKING (events table, added 2 Dec 2026) =====
const EV_PAGES = { '/': 1, '/monthly-report': 1, '/pro': 1, '/visibility-fix': 1, '/compare': 1, '/about': 1, '/start': 1, '/check': 1 };
const EV_BOT = /bot|crawl|spider|slurp|headless|preview|scan|python|curl|wget|httpclient|go-http|java\/|axios|node-fetch|okhttp|facebookexternalhit|embedly|lighthouse|pingdom|uptime|monitor|proofpoint|mimecast|barracuda|validator|feed|fetch|phantom|selenium|puppeteer|playwright/i;
function evBot(req) { const ua = req.headers.get('user-agent') || ''; return (!ua || EV_BOT.test(ua) || !req.headers.get('accept-language')) ? 1 : 0; }
function evOwner(req) { return /(?:^|;\s*)ys_owner=1/.test(req.headers.get('cookie') || '') ? 1 : 0; }
function evFrom(req) { const r = req.headers.get('referer') || ''; if (!r) return ''; try { const u = new URL(r); return /(^|\.)yachtingsignals\.com$/.test(u.hostname) ? (u.pathname + u.search).slice(0, 120) : u.hostname.slice(0, 80); } catch (e) { return ''; } }
async function evLog(req, env, kind, path, target, label, plan, from) {
  try {
    const ip = await ipHash(req);
    await env.DB.prepare('INSERT INTO events (kind, path, target, label, plan, from_path, country, bot, owner, ip, ua) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind(kind, String(path || '').slice(0, 160), String(target || '').slice(0, 160), String(label || '').slice(0, 80), String(plan || '').slice(0, 30), String(from || '').slice(0, 160), (req.cf && req.cf.country) || '', evBot(req), evOwner(req), ip, (req.headers.get('user-agent') || '').slice(0, 160)).run();
  } catch (e) {}
}
async function evBeacon(req, env) {
  try {
    const t = (await req.text()).slice(0, 1000);
    const d = JSON.parse(t);
    const ip = await ipHash(req);
    const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'click' AND ip = ? AND created_at > datetime('now','-1 day')").bind(ip).first()).n;
    if (n < 300) await evLog(req, env, 'click', d.p, d.t, d.l, '', evFrom(req));
  } catch (e) {}
  return new Response(null, { status: 204 });
}
function evClient() {
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a,button,input[type=submit]');
    if (!a) return;
    var t = '';
    if (a.tagName === 'A') {
      var u; try { u = new URL(a.getAttribute('href') || '', location.href); } catch (x) { return; }
      if (u.host === location.host) { if (!/^\/(monthly-report|pro|visibility-fix|start|check)\/?$/.test(u.pathname)) return; t = u.pathname + u.search; }
      else if (/stripe\.com$/.test(u.hostname)) t = 'stripe:' + u.pathname; else return;
    } else {
      if (!a.form || (a.type && a.type !== 'submit')) return;
      t = 'submit:' + (a.form.getAttribute('action') || location.pathname);
    }
    var d = JSON.stringify({ t: t, p: location.pathname + location.search, l: (a.textContent || a.value || '').replace(/\s+/g, ' ').trim().slice(0, 60) });
    try { if (navigator.sendBeacon) navigator.sendBeacon('/e', new Blob([d], { type: 'text/plain' })); else fetch('/e', { method: 'POST', body: d, keepalive: true }); } catch (x) {}
  }, true);
}
const EV_JS = '<script>(' + evClient.toString() + ')();</script>';
function evInject(res) {
  if (!res || res.status !== 200 || (res.headers.get('content-type') || '').indexOf('text/html') !== 0) return res;
  return new HTMLRewriter().on('body', { element(e) { e.append(EV_JS, { html: true }); } }).transform(res);
}
async function evAdmin(env, url) {
  const days = Math.max(1, Math.min(365, Number(url.searchParams.get('days')) || 7));
  const since = "datetime('now','-" + days + " days')";
  const q = async function (sql) { return (await env.DB.prepare(sql).all()).results; };
  const clicks = await q("SELECT target, path, SUM(bot=0 AND owner=0) AS people, SUM(owner=1) AS you, SUM(bot=1) AS bots FROM events WHERE kind='click' AND created_at > " + since + " GROUP BY target, path ORDER BY people DESC, you DESC");
  const views = await q("SELECT path, plan, SUM(bot=0 AND owner=0) AS people, SUM(owner=1) AS you, SUM(bot=1) AS bots FROM events WHERE kind='view' AND created_at > " + since + " GROUP BY path, plan ORDER BY path, plan");
  const recent = await q("SELECT created_at, kind, path, target, label, from_path, country, bot, owner FROM events WHERE bot=0 AND owner=0 ORDER BY id DESC LIMIT 50");
  const leads = await q("SELECT COUNT(*) AS n FROM leads WHERE created_at > " + since);
  const tbl = function (rows, cols) { return '<table><tr>' + cols.map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr>' + (rows.length ? rows.map(function (r) { return '<tr>' + cols.map(function (c) { return '<td>' + esc(String(r[c] == null ? '' : r[c])) + '</td>'; }).join('') + '</tr>'; }).join('') : '<tr><td colspan="' + cols.length + '">None yet</td></tr>') + '</table>'; };
  let h = '<p><a href="/admin">&larr; Admin</a></p><h1>Clicks and visits: last ' + days + ' days</h1><p>Show: <a href="?days=1">1 day</a> · <a href="?days=7">7 days</a> · <a href="?days=30">30 days</a> · <a href="?days=365">all</a></p>';
  h += '<p class="muted">"people" excludes bots and your own browser (any browser that has opened /admin is marked as you). Plan request forms sent in this period: <b>' + leads[0].n + '</b>.</p>';
  h += '<h2>Button clicks</h2>' + tbl(clicks, ['target', 'path', 'people', 'you', 'bots']);
  h += '<h2>Page visits</h2>' + tbl(views, ['path', 'plan', 'people', 'you', 'bots']);
  h += '<h2>Latest 50 events from people</h2>' + tbl(recent, ['created_at', 'kind', 'path', 'target', 'label', 'from_path', 'country']);
  return page('Clicks and visits', h);
}
// ===== END TRACKING =====

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const read = req.method === 'GET' || req.method === 'HEAD';
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const ours = url.hostname === 'yachtingsignals.com' || url.hostname === 'www.yachtingsignals.com';
    if (read && ours && (url.protocol !== 'https:' || url.hostname !== 'yachtingsignals.com' || path !== url.pathname)) return Response.redirect(CANON_BASE + path + url.search, 301);
    if (path === '/e' && req.method === 'POST') return evBeacon(req, env);
    if (read && /^\/r\/[a-z0-9-]{3,120}$/.test(path)) return evInject(await outreachPage(env, path.slice(3), ctx, url.searchParams.has('preview')));
    let res = (path === '/admin/clicks' && authed(req, env)) ? await evAdmin(env, url) : await app.fetch(req, env, ctx);
    if (ours && req.method === 'GET' && res.status === 200 && EV_PAGES[path]) ctx.waitUntil(evLog(req, env, 'view', path, '', '', url.searchParams.get('plan') || '', evFrom(req)));
    if (path.indexOf('/admin') === 0) { if (res.status === 200) { res = new Response(res.body, res); res.headers.append('set-cookie', 'ys_owner=1; Path=/; Max-Age=31536000; Secure; SameSite=Lax'); } return res; }
    const m = path.match(/^(?:\/$|\/check$|\/privacy$|\/monthly-report$|\/pro$|\/visibility-fix$|\/compare$|\/about$|\/league(?:\/[^\/]+|$)|\/insights(?:\/[^\/]+|$))/);
    if (!read || res.status !== 200) return res;
    let rw = new HTMLRewriter();
    if (m) rw = rw.on('head', { element(e) { e.append('<link rel="canonical" href="' + CANON_BASE + esc(m[0]) + '">', { html: true }); } });
    return evInject(rw.transform(res));
  },
  async scheduled(event, env, ctx) { return app.scheduled(event, env, ctx); }
};
