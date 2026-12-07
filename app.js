/* 시약 구매 일괄 검색 — 검색 화면 (GitHub Pages). 업체 사이트 읽기는 크롬 확장(읽기 도우미)이 맡음 */
(function () {
  const PAGE_VER = '1.0.0';   // 화면 버전 (index.html의 ?v= 와 같이 올리기)
  const $ = s => document.querySelector(s);
  const CAS_RE = /^\d{2,7}-\d{2}-\d$/;
  const PUG = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug';
  const VENDORS = window.VENDORS || [];
  const SET = window.SETTINGS || {};

  const state = { q: '', vendors: [], searchId: 0, open: {}, view: 'compare' };

  /* ================= 검색할 업체 선택 (이 PC에 기억) ================= */
  let picked = {};
  try { picked = JSON.parse(localStorage.getItem('rs_picked') || '{}'); } catch (e) {}
  const isPicked = v => picked[v.id] !== false;
  function renderPick() {
    const html = VENDORS.map(v =>
      '<label class="vp' + (isPicked(v) ? '' : ' off') + '"><input type="checkbox" data-id="' + v.id + '"' + (isPicked(v) ? ' checked' : '') + '>' +
      esc(v.name) + (v.mode === 'link' ? ' <small>링크</small>' : '') + '</label>').join('');
    document.querySelectorAll('.vp-list').forEach(el => { el.innerHTML = html; });
    document.querySelectorAll('.vp-list input').forEach(cb => {
      cb.onchange = () => {
        picked[cb.dataset.id] = cb.checked;
        try { localStorage.setItem('rs_picked', JSON.stringify(picked)); } catch (e) {}
        renderPick();
      };
    });
  }
  let candList = [];

  /* ================= 공통 ================= */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = n => (n == null ? '' : Number(n).toLocaleString('ko-KR'));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const fillUrl = (tpl, q) => tpl.split('{q}').join(encodeURIComponent(q));
  const countIn = (s, q) => (q ? String(s).toLowerCase().split(q.toLowerCase()).length - 1 : 0);

  /* ================= 업체 사이트 읽기: 크롬 확장(읽기 도우미)에게 부탁 =================
   * 이 화면은 GitHub Pages에 있어서 업체 사이트를 직접 읽을 수 없어요.
   * 각 PC에 설치한 '읽기 도우미' 확장이 대신 열어 읽고 결과(HTML)를 돌려줍니다.
   */
  const NEED_EXT = '1.0.0';          // 이 화면이 필요로 하는 확장 최소 버전
  const EXT = { ok: false, version: '', waiters: {} };
  let reqSeq = 0;
  const verLt = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
  window.addEventListener('message', e => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || d.rsx !== 'from-ext') return;
    if (d.type === 'hello') { EXT.ok = true; EXT.version = d.version || ''; showExtState(); return; }
    const w = EXT.waiters[d.id];
    if (!w) return;
    delete EXT.waiters[d.id];
    if (d.ok) w.res(d.data);
    else { const er = new Error(d.error || '읽기 실패'); if (d.timeout) er.name = 'AbortError'; w.rej(er); }
  });
  function extCall(msg, timeoutMs) {
    return new Promise((res, rej) => {
      if (!EXT.ok) return rej(new Error('읽기 도우미(크롬 확장)가 연결되어 있지 않아요'));
      const id = 'r' + (++reqSeq);
      EXT.waiters[id] = { res, rej };
      window.postMessage(Object.assign({ rsx: 'to-ext', id: id }, msg), location.origin);
      setTimeout(() => { if (EXT.waiters[id]) { delete EXT.waiters[id]; const er = new Error('시간 초과'); er.name = 'AbortError'; rej(er); } }, timeoutMs);
    });
  }
  function showExtState() {
    const bar = $('#extNotice'), ver = $('#extVer');
    if (ver) ver.textContent = EXT.ok ? ' · 확장 v' + EXT.version : ' · 확장 없음';
    if (!bar) return;
    if (!EXT.ok) {
      bar.innerHTML = '⚠ <b>읽기 도우미(크롬 확장)가 연결되어 있지 않아요.</b> 업체 사이트를 읽으려면 이 PC에 확장을 설치해야 해요. ' +
        '설치했다면 이 화면을 새로고침(F5) 해 보세요. 구조 검색·CAS 확인(PubChem)은 확장 없이도 돼요.';
      bar.classList.remove('hidden');
    } else if (verLt(EXT.version, NEED_EXT)) {
      bar.innerHTML = '⚠ <b>읽기 도우미(크롬 확장)를 새 버전으로 바꿔 주세요.</b> 지금 v' + esc(EXT.version) + ', 필요한 버전 v' + NEED_EXT + ' 이상이에요.';
      bar.classList.remove('hidden');
    } else bar.classList.add('hidden');
  }
  window.postMessage({ rsx: 'to-ext', type: 'hello' }, location.origin);
  setTimeout(showExtState, 1500);

  // 1) 바로 읽기
  function fetchPage(url, body) {
    return extCall({ type: 'fetch', url: url, body: body == null ? null : body }, (SET.fetchTimeoutMs || 20000) + 5000);
  }

  // 2) 백그라운드 탭에 열어 다 뜬 뒤 읽기 (+ 화면 위 노란 안내 띠)
  const openTabs = new Map();
  let tabSeq = 0;
  async function renderPage(url, q, useForm, v) {
    const key = ++tabSeq;
    openTabs.set(key, (v && v.name) || '업체');
    showTabNotice();
    try {
      return await extCall({ type: 'render', url: url, q: q, useForm: !!useForm, clickText: (v && v.clickText) || '', waitMs: SET.renderWaitMs || 15000 }, 180000);
    } finally {
      openTabs.delete(key);
      showTabNotice();
    }
  }
  function showTabNotice() {
    const box = $('#tabNotice');
    if (!box) return;
    if (openTabs.size) {
      const names = Array.from(new Set(openTabs.values())).join(', ');
      box.innerHTML = '⏳ <b>' + esc(names) + '</b> 사이트를 읽느라 브라우저 위쪽에 탭이 잠깐 열려 있어요. 다 읽으면 <b>저절로 닫히니 닫지 말아 주세요.</b>';
      box.classList.remove('hidden');
    } else box.classList.add('hidden');
  }

  // 검색창 방식 사이트의 검색 양식(form) 구조를 진단용으로 기록
  async function describeForms(url) {
    try {
      const p = await fetchPage(url);
      const doc = new DOMParser().parseFromString(p.html, 'text/html');
      return Array.from(doc.forms).slice(0, 6).map(f =>
        (f.getAttribute('method') || 'get') + ' ' + (f.getAttribute('action') || '') + ' [' +
        Array.from(f.elements).filter(x => x.name).map(x => x.name + (x.type === 'hidden' ? '=' + x.value : '')).join(', ') + ']'
      ).join(' / ') || '(양식 없음)';
    } catch (e) { return '양식 읽기 실패: ' + (e.message || e); }
  }

  /* ================= 업체 하나 검색 ================= */

  async function runVendor(v, q) {
    const isCas = CAS_RE.test(q);
    const url = fillUrl(v.url, q);
    const o = { id: v.id, name: v.name, link: fillUrl(v.linkUrl || v.url, q), status: 'loading', msg: '검색 중…', items: [], steps: [], snippet: '', finalUrl: '' };
    if (v.mode === 'link') { o.status = 'link'; o.msg = '사이트에서 확인'; return o; }
    if (v.casOnly && !isCas) { o.status = 'link'; o.msg = 'CAS로만 조회돼요'; return o; }

    const tryStep = async (label, fn) => {
      const t0 = Date.now(), st = { via: label };
      try {
        const page = await fn();
        st.code = page.code; st.len = page.html.length; st.hits = countIn(page.html, q);
        if (page.form) st.form = page.form;
        if (page.note) st.note = page.note;
        o.finalUrl = page.url;
        // 로그인 화면으로 넘어감 (예: BLD는 로그인 안 한 상태로 제품을 많이 보면 로그인을 요구)
        if ((/\/(user|member|account)\/(login|signin)|[\/?&](login|signin)(\.html|\.php|\.asp)?([?#]|$)/i.test(page.url || '') && !/login|signin/i.test(fillUrl(v.url, q))) ||
            /<title>[^<]{0,20}\b(login|sign\s*in)\b/i.test(page.html.slice(0, 5000))) {
          o.needLogin = true; st.note = (st.note ? st.note + ' / ' : '') + '로그인 화면으로 넘어감';
        }
        o.items = page.code < 400 ? window.Parsers.parsePage(v, page.html, q, page.url) : [];
        st.parsed = o.items.length;
        o.noResult = page.code < 400 && !o.items.length && (o.items.emptyTable || window.Parsers.looksEmpty(page.html) || /<title>\s*404\b/i.test(page.html.slice(0, 5000)));
        if (!o.items.length && page.code < 400) o.tables = window.Parsers.describeTables(page.html);
        if (v.parser === 'sigma' && page.code < 400) o.tables = window.Parsers.describeSigma(page.html, q);
        if (o.noResult) st.noResult = true;
        o.snippet = makeSnippet(page.html, q);
      } catch (e) {
        st.err = (e && e.name === 'AbortError') ? '시간 초과' : String((e && e.message) || e);
      }
      st.ms = Date.now() - t0;
      o.steps.push(st);
      return st;
    };

    let last;
    if (v.mode === 'post') {
      const body = fillUrl(v.body || '', q);
      last = await tryStep('검색 요청', () => fetchPage(url, body));
      if (o.items.length && v.pages > 1) await morePages(v, url, q, o, body);
      if (!o.items.length && !o.noResult && v.renderUrl) last = await tryStep('화면 열어 읽기', () => renderPage(fillUrl(v.renderUrl, q), q, false));
    }
    if (v.mode === 'fetch' || v.mode === 'auto') {
      last = await tryStep('바로 읽기', () => fetchPage(url));
      if (last.code === 404) { o.noResult = true; last.noResult = true; }   // 제품 페이지 없음
      if (o.items.length && v.pages > 1) await morePages(v, url, q, o);
    }
    if (v.mode === 'render' || (v.mode === 'auto' && !o.items.length && !o.noResult && !o.needLogin)) last = await tryStep('화면 열어 읽기', () => renderPage(url, q, false, v));
    if (v.mode === 'form') {
      o.forms = await describeForms(url);
      last = await tryStep('검색창 입력', () => renderPage(url, q, true, v));
    }

    // 제품명 정리 (예: '온라인 판매 금지 품목', '택배불가' 문구 지우기)
    const strips = (SET.nameStrip || []).map(p => new RegExp(p, 'gi'));
    o.items.forEach(it => { strips.forEach(re => { it.name = String(it.name || '').replace(re, ' '); }); it.name = it.name.replace(/\s+/g, ' ').replace(/[\s_,(-]+$/, '').trim(); });
    // 가격·용량 없이 페이지 제목만 읽힌 줄(예: '제품 검색', '제품찾기') 빼기
    const nBefore = o.items.length;
    o.items = o.items.filter(it => it.price != null || it.sizeTxt || !/^(제품\s*(검색|찾기|정보|목록)|검색\s*결과|상품\s*검색|search|products?)$/i.test(String(it.name || '').trim()));
    if (nBefore && !o.items.length) o.noResult = true;
    // 혼합물·표준용액 빼기 (이름·순도 기준)
    if (SET.excludeName && o.items.length) {
      const re = new RegExp(SET.excludeName, 'i'), before = o.items.length;
      o.items = o.items.filter(it => !re.test((it.name || '') + ' ' + (it.purity || '')));
      if (o.items.length !== before) o.steps.push({ via: '혼합물 제외', code: 200, len: 0, hits: 0, parsed: o.items.length, ms: 0, note: (before - o.items.length) + '건 제외' });
      if (!o.items.length && before) o.noResult = true;
    }
    // 용량을 못 읽은 제품 빼기 (시그마: 관련 없는 혼합 제품이 대부분)
    if (v.dropNoSize && o.items.length) {
      const before = o.items.length;
      o.items = o.items.filter(it => it.sizeTxt);
      if (o.items.length !== before) o.steps.push({ via: '용량 없는 제품 제외', code: 200, len: 0, hits: 0, parsed: o.items.length, ms: 0, note: (before - o.items.length) + '건 제외' });
      if (!o.items.length && before) o.noResult = true;
    }
    if (o.items.length) o.firstRow = o.items[0].raw || '';

    // 직접 검색하는 업체의 브랜드는 다른 판매처 결과에서 뺌 (예: 덕산의 Sigma·TCI 제품)
    if (v.excludeIfPicked && o.items.length) {
      const before = o.items.length;
      Object.keys(v.excludeIfPicked).forEach(vid => {
        const other = VENDORS.find(x => x.id === vid);
        if (!other || !isPicked(other)) return;
        const re = new RegExp(v.excludeIfPicked[vid], 'i');
        o.items = o.items.filter(it => !re.test(it.brand || '') && !re.test(it.cat || '') );
      });
      if (o.items.length !== before) o.steps.push({ via: '중복 제외', code: 200, len: 0, hits: 0, parsed: o.items.length, ms: 0, note: (before - o.items.length) + '건 제외 (직접 검색하는 업체 브랜드)' });
      if (!o.items.length) { o.noResult = true; o.dupOnly = true; }
    }
    if (o.items.length) { o.status = 'ok'; o.msg = o.items.length + '건'; }
    else if (o.needLogin) { o.status = 'error'; o.msg = '로그인 필요'; o.err = '사이트가 로그인을 요구해요. 이 버튼을 눌러 크롬에서 로그인하면 다음 검색부터 읽혀요.'; }
    else if (o.noResult) { o.status = 'none'; o.msg = '0건'; }
    else if (last && last.err) { o.status = 'error'; o.msg = /시간 초과/.test(last.err) ? '시간 초과' : '접속 실패'; o.err = last.err; }
    else if (last && last.code >= 400) { o.status = 'error'; o.msg = '차단/오류 (' + last.code + ')'; }
    else { o.status = 'empty'; o.msg = '자동으로 못 읽음'; }
    if (o.finalUrl && v.mode === 'form') o.link = o.finalUrl;
    if (v.linkUrl) o.link = fillUrl(v.linkUrl, q);
    return o;
  }

  // 여러 페이지로 나뉜 결과: 2페이지부터 차례로 읽고, 새 제품이 없으면 멈춤
  async function morePages(v, url, q, o, body) {
    const key = it => [it.cat, it.sizeTxt, it.price, it.name].join('|');
    const seen = new Set(o.items.map(key));
    const t0 = Date.now();
    let pagesRead = 1;
    for (let p = 2; p <= v.pages; p++) {
      const pp = (v.pageParam || 'page') + '=' + p;
      const u = body != null ? url : url + (url.indexOf('?') >= 0 ? '&' : '?') + pp;
      let items = [];
      try {
        const page = await fetchPage(u, body != null ? body + '&' + pp : undefined);
        if (page.code >= 400) break;
        items = window.Parsers.parsePage(v, page.html, q, page.url);
      } catch (e) { break; }
      const fresh = items.filter(it => !seen.has(key(it)));
      if (!fresh.length) break;
      fresh.forEach(it => { seen.add(key(it)); o.items.push(it); });
      pagesRead++;
    }
    o.steps.push({ via: '다음 페이지', code: 200, len: 0, hits: 0, parsed: o.items.length, ms: Date.now() - t0, note: pagesRead + '페이지까지 읽음' });
  }

  // 진단용: 스크립트·스타일을 뺀 뒤 검색어가 나오는 곳 최대 3군데 주변을 잘라 둠
  function makeSnippet(html, q) {
    const h = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<svg[\s\S]*?<\/svg>/gi, '<svg/>').replace(/\s+/g, ' ');
    const low = h.toLowerCase(), ql = String(q).toLowerCase();
    const parts = [];
    let from = 0, lastEnd = -1;
    while (parts.length < 3) {
      const i = low.indexOf(ql, from);
      if (i < 0) break;
      if (i > lastEnd) {
        const st = Math.max(0, i - 1200, lastEnd), en = i + 1200;
        parts.push(h.slice(st, en));
        lastEnd = en;
      }
      from = i + ql.length;
    }
    // 가격(₩·$)이 처음 나오는 곳 주변도 담음 — 가격 줄 모양 확인용
    const pi = h.search(/[₩￦]\s?\d/);
    if (pi >= 0) parts.push('[가격 주변] ' + h.slice(Math.max(0, pi - 1500), pi + 1500));
    return parts.length ? parts.join(' ...... ') : h.slice(0, 2500);
  }

  /* ================= 전체 검색 ================= */

  async function runVendors(q) {
    const id = ++state.searchId;
    state.q = q;
    state.open = {};
    const list = VENDORS.filter(isPicked);
    if (!list.length) { alert('검색할 업체를 하나 이상 골라 주세요.'); return; }
    state.vendors = list.map(v => ({ id: v.id, name: v.name, link: fillUrl(v.linkUrl || v.url, q), status: 'loading', msg: '검색 중…', items: [], steps: [] }));
    $('#results').classList.remove('hidden');
    renderResults();

    await Promise.all(list.map(async (v, i) => {
      let r;
      try { r = await runVendor(v, q); }
      catch (e) { r = { id: v.id, name: v.name, link: fillUrl(v.url, q), status: 'error', msg: '오류', items: [], steps: [{ via: '-', err: String(e) }] }; }
      if (id !== state.searchId) return;
      r.items.forEach(it => { it.vendor = v.name; it.vid = v.id; it.vendorLink = r.link; if (v.itemLink === 'search') it.url = r.link; });
      state.vendors[i] = r;
      renderResults();
    }));
    if (id === state.searchId) { renderDiag(); renderBreakNotice(); }
  }

  /* ================= PubChem ================= */

  async function pugJson(url, opt) {
    try {
      const r = await fetch(url, opt);
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
  }

  async function resolveCompound(input, kind, mode) {
    let j;
    const maxN = SET.structMax || 200;
    if (kind === 'smiles') {
      let path = '/compound/smiles/cids/JSON';
      if (mode === 'sub') path = '/compound/fastsubstructure/smiles/cids/JSON?MaxRecords=' + maxN;
      if (mode === 'sim') path = '/compound/fastsimilarity_2d/smiles/cids/JSON?Threshold=90&MaxRecords=' + maxN;
      j = await pugJson(PUG + path, { method: 'POST', body: new URLSearchParams({ smiles: input }) });
    } else {
      j = await pugJson(PUG + '/compound/name/' + encodeURIComponent(input) + '/cids/JSON');
    }
    let cids = ((j && j.IdentifierList && j.IdentifierList.CID) || []).filter(c => c > 0);
    cids = kind === 'smiles' ? cids.slice(0, maxN) : cids.slice(0, 12);
    if (!cids.length) return [];
    // 성질(이름·분자식·분자량)은 한 번에 모두 받아서 분자량 순으로 정렬
    const props = await pugJson(PUG + '/compound/cid/property/Title,IUPACName,MolecularFormula,MolecularWeight/JSON',
      { method: 'POST', body: new URLSearchParams({ cid: cids.join(',') }) });
    const pMap = {};
    ((props && props.PropertyTable && props.PropertyTable.Properties) || []).forEach(p => (pMap[p.CID] = p));
    let list = cids.map(cid => {
      const p = pMap[cid] || {};
      return {
        cid, title: p.Title || p.IUPACName || ('CID ' + cid), formula: p.MolecularFormula || '',
        mw: p.MolecularWeight || '', cas: '', casLoaded: false,
        img: PUG + '/compound/cid/' + cid + '/PNG?image_size=200x200',
        page: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid
      };
    });
    if (kind === 'smiles') list.sort((x, y) => (parseFloat(x.mw) || 1e9) - (parseFloat(y.mw) || 1e9));
    // CAS(동의어)는 화면에 보일 만큼만 먼저 받음 — 나머지는 '더 보기'를 누를 때
    await fillCas(list.slice(0, kind === 'smiles' ? (SET.structPage || 24) : 12));
    return list;
  }

  async function fillCas(list) {
    const need = list.filter(c => !c.casLoaded);
    if (!need.length) return;
    const syns = await pugJson(PUG + '/compound/cid/synonyms/JSON', { method: 'POST', body: new URLSearchParams({ cid: need.map(c => c.cid).join(',') }) });
    const sMap = {};
    ((syns && syns.InformationList && syns.InformationList.Information) || []).forEach(s => {
      sMap[s.CID] = (s.Synonym || []).find(x => CAS_RE.test(x) && validCas(x)) || '';
    });
    need.forEach(c => { c.cas = sMap[c.cid] || ''; c.casLoaded = true; });
  }

  function validCas(cas) {
    const d = cas.replace(/-/g, '');
    const body = d.slice(0, -1).split('').reverse();
    return body.reduce((s, c, i) => s + (+c) * (i + 1), 0) % 10 === +d.slice(-1);
  }

  renderPick();

  /* ================= 화면: 탭 ================= */
  document.querySelectorAll('.tabs button').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
      ['text', 'struct', 'diag'].forEach(t => $('#tab-' + t).classList.toggle('hidden', t !== b.dataset.tab));
    };
  });

  /* ================= 화면: CAS·이름 검색 ================= */
  $('#btnSearch').onclick = doSearch;
  $('#q').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });

  async function doSearch() {
    const q = $('#q').value.trim();
    if (!q) return;
    $('#compound').innerHTML = '';
    if (CAS_RE.test(q) && !validCas(q) && !doSearch.force) { await showBadCas(q); return; }
    doSearch.force = false;
    if (CAS_RE.test(q)) {
      runVendors(q);
      resolveCompound(q, 'text').then(list => { if (list[0] && state.q === q) renderCompound(list[0], ''); });
    } else if (/[가-힣]/.test(q)) {
      runVendors(q);
    } else {
      $('#compound').innerHTML = '<p class="msg">PubChem에서 CAS 찾는 중…</p>';
      $('#results').classList.remove('hidden');
      const list = await resolveCompound(q, 'text');
      const c = list.find(x => x.cas);
      if (c) { renderCompound(c, '"' + q + '" → CAS ' + c.cas + ' 로 검색했어요'); runVendors(c.cas); }
      else { $('#compound').innerHTML = '<p class="msg">PubChem에서 CAS를 못 찾아 이름 그대로 검색했어요.</p>'; runVendors(q); }
    }
  }

  /* ---------- 잘못된 CAS 번호: 알려주고 맞는 번호 후보 보여주기 ---------- */
  function casFix(q) {
    const d = q.replace(/-/g, '');
    const body = d.slice(0, -1);
    const chk = s => s.split('').reverse().reduce((a, c, i) => a + (+c) * (i + 1), 0) % 10;
    const fmt = digits => digits.slice(0, -3) + '-' + digits.slice(-3, -1) + '-' + digits.slice(-1);
    const out = [];
    const add = (digits, why) => { const c = fmt(digits); if (c !== q && !out.some(o => o.cas === c) && validCas(c)) out.push({ cas: c, why: why }); };
    add(body + chk(body), '마지막 확인 숫자만 고침');
    // 이웃한 두 숫자가 바뀐 경우
    for (let i = 0; i < d.length - 1; i++) {
      if (d[i] === d[i + 1]) continue;
      const a = d.split(''); [a[i], a[i + 1]] = [a[i + 1], a[i]];
      add(a.join(''), '두 숫자 순서가 바뀐 경우');
    }
    // 숫자 하나를 잘못 친 경우
    for (let i = 0; i < d.length - 1; i++) for (let k = 0; k <= 9; k++) {
      if (String(k) === d[i] || (i === 0 && k === 0)) continue;
      add(d.slice(0, i) + k + d.slice(i + 1), '숫자 하나가 틀린 경우');
    }
    return out;
  }
  async function casName(cas) {
    try {
      const r = await fetch('https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/' + encodeURIComponent(cas) + '/property/Title/JSON');
      if (!r.ok) return '';
      const j = await r.json();
      return (j.PropertyTable && j.PropertyTable.Properties[0] && j.PropertyTable.Properties[0].Title) || '';
    } catch (e) { return ''; }
  }
  async function showBadCas(q) {
    state.searchId++;
    $('#results').classList.remove('hidden');
    ['#statusLine', '#compare', '#groups', '#count'].forEach(sel => { const e = $(sel); if (e) e.innerHTML = ''; });
    const box = $('#compound');
    box.innerHTML = '<div class="badcas"><b>"' + esc(q) + '"는 올바른 CAS 번호가 아니에요.</b> (CAS 번호 마지막 숫자는 앞 숫자들로 계산되는 확인 숫자인데, 맞지 않아요)' +
      '<div class="msg">맞는 번호 후보를 PubChem에서 찾는 중…</div></div>';
    const cands = casFix(q);
    const first = cands[0];
    // 확인 숫자만 고친 번호 + 순서 바뀐 번호 + 숫자 하나 틀린 번호 중 실제로 있는 물질만 (최대 25개 확인)
    const checked = await Promise.all(cands.slice(0, 25).map(async c => Object.assign(c, { name: await casName(c.cas) })));
    const found = checked.filter(c => c.name);
    const btn = c => '<button type="button" class="cas-sug" data-cas="' + esc(c.cas) + '"><b>' + esc(c.cas) + '</b> ' + esc(c.name) + '</button>';
    box.innerHTML = '<div class="badcas"><b>"' + esc(q) + '"는 올바른 CAS 번호가 아니에요.</b> (CAS 번호 마지막 숫자는 앞 숫자들로 계산되는 확인 숫자인데, 맞지 않아요)' +
      (found.length ? '<div class="sug-t">혹시 이 번호인가요? 누르면 바로 검색해요.</div><div class="sug-list">' + found.slice(0, 6).map(btn).join('') + '</div>'
        : '<div class="msg">비슷한 번호 중 PubChem에 있는 물질을 못 찾았어요. 번호를 다시 확인해 주세요.</div>') +
      '<div class="sug-foot"><button type="button" class="link-btn" id="casForce">그래도 이 번호로 검색</button></div></div>';
    box.querySelectorAll('.cas-sug').forEach(b => b.onclick = () => { $('#q').value = b.dataset.cas; doSearch(); });
    $('#casForce').onclick = () => { doSearch.force = true; doSearch(); };
  }

  // PubChem 구조 그림의 흰 여백을 잘라내서 크게 보이게
  async function trimmedImage(url) {
    try {
      const blob = await (await fetch(url)).blob();
      const bmp = await createImageBitmap(blob);
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const cx = cv.getContext('2d');
      cx.drawImage(bmp, 0, 0);
      const d = cx.getImageData(0, 0, cv.width, cv.height).data;
      let x0 = cv.width, y0 = cv.height, x1 = -1, y1 = -1;
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
        const i = (y * cv.width + x) * 4;
        if (d[i + 3] > 20 && (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) return url;
      const pad = 12, w = x1 - x0 + 1 + pad * 2, h = y1 - y0 + 1 + pad * 2;
      const out = document.createElement('canvas');
      out.width = w; out.height = h;
      const ox = out.getContext('2d');
      ox.fillStyle = '#fff'; ox.fillRect(0, 0, w, h);
      ox.drawImage(cv, x0, y0, x1 - x0 + 1, y1 - y0 + 1, pad, pad, x1 - x0 + 1, y1 - y0 + 1);
      return out.toDataURL('image/png');
    } catch (e) { return url; }
  }

  function showZoom(src) {
    let z = document.getElementById('zoom');
    if (!z) {
      z = document.createElement('div'); z.id = 'zoom'; z.className = 'zoom';
      z.onclick = () => z.classList.add('hidden');
      document.body.appendChild(z);
    }
    z.innerHTML = '<img src="' + esc(src) + '" alt=""><p>아무 곳이나 누르면 닫혀요</p>';
    z.classList.remove('hidden');
  }

  function renderCompound(c, note) {
    const big = String(c.img).replace(/image_size=\d+x\d+/, 'image_size=500x500');
    $('#compound').innerHTML =
      '<div class="compound"><img class="struct" src="' + esc(c.img) + '" alt="" title="누르면 크게 보기">' +
      '<div><div class="t">' + esc(c.title) + '</div>' +
      '<div class="s">CAS ' + esc(c.cas || '-') + ' · ' + esc(c.formula) + ' · MW ' + esc(c.mw) +
      ' · <a href="' + esc(c.page) + '" target="_blank">PubChem ↗</a></div>' +
      (note ? '<div class="s">' + esc(note) + '</div>' : '') + '</div></div>';
    const img = $('#compound img.struct');
    trimmedImage(big).then(src => { if (img && img.isConnected) { img.src = src; img.onclick = () => showZoom(src); } });
  }

  /* ================= 결과: 업체별로 접고 펴기 ================= */
  $('#onlyPrice').onchange = renderResults;
  $('#sortKey').onchange = renderResults;
  $('#btnExpandAll').onclick = () => { state.vendors.forEach(v => { if (v.items.length) state.open[v.id] = true; }); renderResults(); };
  $('#btnCollapseAll').onclick = () => { state.open = {}; renderResults(); };

  function sortItems(items) {
    const k = $('#sortKey').value;
    return items.slice().sort((a, b) => {
      const x = a[k], y = b[k];
      if (x == null || x === '') return 1;
      if (y == null || y === '') return -1;
      if (typeof x === 'number') return x - y;
      return String(x).localeCompare(String(y), 'ko');
    });
  }

  // 접었을 때 보여줄 용량 요약: 작은 것부터, 중복 없이
  function sizeSummary(items) {
    const m = new Map();
    items.forEach(it => { if (it.sizeTxt && !m.has(it.sizeTxt)) m.set(it.sizeTxt, it.qty == null ? 1e12 : it.qty); });
    const arr = [...m.entries()].sort((a, b) => a[1] - b[1]).map(e => e[0]);
    if (!arr.length) return '';
    return arr.slice(0, 8).join(', ') + (arr.length > 8 ? ' 외 ' + (arr.length - 8) + '개' : '');
  }

  // g(mL)당 단가: 체크했을 때만 보임 (이 PC에 기억)
  try { $('#showUnit').checked = localStorage.getItem('rs_unit') === '1'; } catch (e) {}
  const applyUnit = () => $('#results').classList.toggle('no-unit', !$('#showUnit').checked);
  $('#showUnit').onchange = () => { try { localStorage.setItem('rs_unit', $('#showUnit').checked ? '1' : '0'); } catch (e) {} applyUnit(); };
  applyUnit();

  document.querySelectorAll('#viewSeg button').forEach(b => {
    b.onclick = () => {
      state.view = b.dataset.v;
      document.querySelectorAll('#viewSeg button').forEach(x => x.classList.toggle('on', x === b));
      renderResults();
    };
  });

  /* ---------- 비교표: 줄 = 브랜드·판매처·제품, 칸 = 용량 ---------- */
  const colKeyOf = it => (it.qty != null ? it.unitBase + ':' + it.qty : it.sizeTxt ? 'x:' + it.sizeTxt : 'none');
  // 비교표 줄 순서: vendors.js 의 SETTINGS.rowOrder (덕산은 자체 제품/수입품으로 나눔)
  function rowRank(it) {
    const order = SET.rowOrder || [];
    let k = it.vid;
    if (k === 'duksan') k = /^(DSP|DS|덕산|DUKSAN)/i.test(it.brand || '') || !it.brand ? 'duksan-own' : 'duksan-import';
    const i = order.indexOf(k);
    return i < 0 ? order.length : i;
  }

  function renderCompare() {
    const items = [];
    state.vendors.forEach(v => v.items.forEach(it => items.push(it)));
    if (!items.length) {
      const pending = state.vendors.some(v => v.status === 'loading');
      $('#compare').innerHTML = '<p class="msg">' + (pending ? '검색 중이에요…' : '표에 넣을 제품이 없어요.') + '</p>';
      return;
    }
    // 용량 칸: g 먼저, mL 다음, 그 외. 같은 단위끼리 작은 것부터
    const colMap = new Map();
    items.forEach(it => {
      const key = colKeyOf(it);
      if (!colMap.has(key)) colMap.set(key, it.sizeTxt ? { key: key, label: it.sizeTxt, base: it.unitBase || '기타', qty: it.qty }
        : { key: key, label: '용량 미확인', base: '미확인', qty: null });
    });
    const order = { g: 0, mL: 1, '기타': 2, '미확인': 3 };
    const cols = [...colMap.values()].sort((a, b) => (order[a.base] - order[b.base]) || ((a.qty == null ? 1e12 : a.qty) - (b.qty == null ? 1e12 : b.qty)));
    const colKey = colKeyOf;

    // 줄: 판매처 + 브랜드 + 제품명 + 순도
    const rowMap = new Map();
    items.forEach(it => {
      const brand = it.brand || it.vendor;
      const name = String(it.name || '').replace(/\s+/g, ' ').trim();
      const key = [it.vendor, brand, name.toLowerCase(), it.purity || ''].join('|');
      if (!rowMap.has(key)) rowMap.set(key, { vendor: it.vendor, vid: it.vid, brand: brand, name: name, purity: it.purity || '', cells: {}, best: null, rank: rowRank(it) });
      const r = rowMap.get(key), ck = colKey(it);
      const cur = r.cells[ck];
      if (!cur || (it.priceKrw != null && (cur.priceKrw == null || it.priceKrw < cur.priceKrw))) r.cells[ck] = it;
      if (it.unit != null && (!r.best || it.unit < r.best.unit)) r.best = it;
    });
    const rows = [...rowMap.values()].sort((a, b) =>
      (a.rank - b.rank) || a.name.localeCompare(b.name, 'ko') || String(a.purity).localeCompare(String(b.purity), 'ko'));

    // 용량 칸마다 가장 싼 단가, 단위별 전체 최저/최고 (막대 길이용)
    const colBest = {}, colCnt = {};
    rows.forEach(r => cols.forEach(c => {
      const it = r.cells[c.key];
      if (it && it.priceKrw != null) {
        colCnt[c.key] = (colCnt[c.key] || 0) + 1;
        if (colBest[c.key] == null || it.priceKrw < colBest[c.key]) colBest[c.key] = it.priceKrw;
      }
    }));
    const range = {};
    rows.forEach(r => { if (!r.best) return; const b = r.best.unitBase; range[b] = range[b] || { min: Infinity, max: 0 }; range[b].min = Math.min(range[b].min, r.best.unit); range[b].max = Math.max(range[b].max, r.best.unit); });

    const priceTxt = it => it.cur === 'USD' ? '$' + fmt(it.price) : fmt(it.price) + '원';
    const legend = '<div class="cmp-legend bottom"><span class="tag-best">최저가</span> 같은 용량을 파는 곳 중 가장 쌈 &nbsp; ' +
      '<span class="stk in">재고 있음</span> <span class="stk out">재고 없음</span> <span class="stk etc">문의·납기</span> &nbsp; 칸을 누르면 제품 페이지가 열려요</div>';
    let html = '<div class="cmp-wrap"><table class="cmp"><thead><tr><th class="lbl">브랜드 · 판매처</th><th>제품명 · 순도</th>';
    // g·mL·기타·미확인이 바뀌는 첫 칸에 굵은 세로선
    cols.forEach((c, i) => { c.gstart = i === 0 || cols[i - 1].base !== c.base; });
    const gs = c => (c.gstart ? ' gstart' : '');
    html += cols.map(c => '<th class="' + (c.base === '미확인' ? 'nosize' : '') + gs(c) + '">' + esc(c.base === '미확인' ? '용량 미확인' : c.label) + '</th>').join('');
    html += '<th class="unitcol gstart">최저 단가</th></tr></thead><tbody>';
    rows.forEach((r, ri) => {
      const isTop = r.best && range[r.best.unitBase] && r.best.unit === range[r.best.unitBase].min;
      html += '<tr class="' + (isTop ? 'top' : '') + '">' +
        (bd => '<td class="lbl"><b>' + esc(bd.main) + '</b>' + (bd.sub ? '<small>' + esc(bd.sub) + '</small>' : '') + '</td>')(brandDisp(r.brand, r.vid, r.vendor)) +
        '<td class="pname">' + esc(r.name) + (r.purity ? '<div class="pu">' + esc(r.purity) + '</div>' : '') + '</td>';
      cols.forEach(c => {
        const it = r.cells[c.key];
        if (!it) { html += '<td class="empty' + gs(c) + '">–</td>'; return; }
        const best = it.priceKrw != null && colCnt[c.key] > 1 && it.priceKrw === colBest[c.key];   // 2곳 이상 비교될 때만
        const st = stockInfo(it.stock);
        html += '<td class="cell' + (best ? ' best' : '') + gs(c) + '" data-url="' + esc(it.url || it.vendorLink) + '" title="' + esc((it.cat || '') + (it.stock ? ' · 재고: ' + it.stock : '')) + '">' +
          (best ? '<span class="tag-best">최저가</span>' : '') +
          (it.price != null ? '<div class="p">' + priceTxt(it) + '</div>' : c.base === '미확인' ? '<div class="listed">제품 있음 ↗</div>' : '<div class="p ask">가격 문의</div>') +
          (it.cur === 'USD' ? '<div class="c">≈' + fmt(it.priceKrw) + '원</div>' : '') +
          (it.unit != null ? '<div class="u">' + fmt(it.unit) + '원/' + it.unitBase + '</div>' : '') +
          (st ? '<div class="stk ' + st.cls + '">' + esc(st.txt) + '</div>' : '') + '</td>';
      });
      if (r.best) {
        const rg = range[r.best.unitBase];
        // 막대: 가장 싼 것 = 짧게, 비쌀수록 길게 (로그 비율)
        const w = rg.max > rg.min ? 12 + 88 * Math.log(r.best.unit / rg.min) / Math.log(rg.max / rg.min) : 12;
        html += '<td class="bestcol unitcol gstart"><span class="v">' + (isTop ? '<span class="star">★</span> ' : '') + fmt(r.best.unit) + '원/' + r.best.unitBase + '</span>' +
          ' <small class="sub">(' + esc(r.best.sizeTxt) + ')</small><div class="bar"><i style="width:' + w.toFixed(0) + '%"></i></div></td>';
      } else html += '<td class="bestcol unitcol gstart sub">-</td>';
      html += '</tr>';
    });
    // 결과가 없는 업체: 맨 아래 회색 줄
    const ro = SET.rowOrder || [];
    const rk = id => (ro.indexOf(id) < 0 ? 99 : ro.indexOf(id));
    state.vendors.filter(v => !v.items.length)
      .sort((x, y) => rk(x.id) - rk(y.id))
      .forEach(v => {
        const why = v.msg === '로그인 필요' ? '로그인 필요 — ↗를 눌러 이 사이트에 로그인하면 다음 검색부터 읽혀요' : v.status === 'none' ? '검색결과 없음' : v.status === 'loading' ? '검색 중…' : v.status === 'link' ? '자동 검색 안 함 — 사이트에서 확인' : v.msg;
        html += '<tr class="norow' + (v.status === 'loading' ? ' loading' : '') + '"><td class="lbl"><b>' + esc(v.name) + '</b></td><td class="pname">' + esc(why) +
          ' <a href="' + esc(v.link) + '" target="_blank">↗</a></td><td class="gstart" colspan="' + cols.length + '"></td><td class="unitcol gstart"></td></tr>';
      });
    html += '</tbody></table></div>' + legend + '<p class="cmp-note">가격은 업체 사이트의 판매가(부가세 등 기준은 업체마다 다를 수 있음) · 달러 가격은 원화로 환산 (환율: vendors.js) · 재고 표시가 없는 곳은 사이트에서 재고를 따로 보여주지 않는 곳이에요<span class="unitcol"> · ★ = 전체 최저 단가 · 막대가 짧을수록 쌈</span></p>';
    $('#compare').innerHTML = html;
    document.querySelectorAll('#compare td.cell').forEach(td => { td.onclick = () => window.open(td.dataset.url, '_blank'); });
  }

  // 브랜드 표시: 약어는 풀어 쓰고(SAM→삼전순약 등), 판매처 자체 브랜드면 판매처 이름 하나만
  function brandDisp(brand, vid, vendor) {
    brand = String(brand || '').trim();
    const alias = SET.brandAlias || {};
    const b = alias[brand.toUpperCase()] || alias[brand] || brand;
    const own = ((SET.ownBrands || {})[vid] || []).map(x => String(x).toLowerCase());
    const base = String(vid || '').replace(/-.*/, '');
    const own2 = ((SET.ownBrands || {})[base] || []).map(x => String(x).toLowerCase());
    if (!brand || b === vendor || own.concat(own2).includes(brand.toLowerCase()) || own.concat(own2).includes(String(b).toLowerCase())) return { main: vendor, sub: '' };
    return { main: b, sub: vendor };
  }

  // 업체마다 다른 재고 표기를 있음/없음/기타로 정리
  function stockInfo(s) {
    s = String(s || '').replace(/세부\s*사항/g, '').trim();
    if (!s || s === '-') return null;
    const ship = s.match(/^출고\s*예정\s*(\d{1,2}\/\d{1,2})$/);
    if (ship) return { cls: 'etc', txt: '출고 예정 ' + ship[1] };
    if (/오늘\s*배송|당일\s*(출고|배송)/.test(s)) return { cls: 'in', txt: '재고 있음' };
    const due = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
    if (due && /입고|출고|예정/.test(s)) return { cls: 'etc', txt: '입고 예정 ' + due[1] + '/' + due[2] };
    if (/^(call|문의|재고\s*문의|inquiry|ask)$/i.test(s)) return { cls: 'etc', txt: '재고문의' };
    if (/^(0|0\s*ea|x|n|no|없음|품절|재고\s*없음|out\s*of\s*stock|sold\s*out)$/i.test(s)) return { cls: 'out', txt: '재고 없음' };
    if (/^(o|y|yes|있음|재고\s*있음|in\s*stock|available)$/i.test(s)) return { cls: 'in', txt: '재고 있음' };
    const n = s.match(/^(\d+)\s*(ea|개|병)?\s*(\+)?$/i);
    if (n) return +n[1] > 0 ? { cls: 'in', txt: '재고 ' + n[1] + (n[3] ? '+' : '') } : { cls: 'out', txt: '재고 없음' };
    if (/in\s*stock|재고\s*있|available/i.test(s)) return { cls: 'in', txt: s.length > 14 ? '재고 있음' : s };
    if (/out\s*of|품절|없음/i.test(s)) return { cls: 'out', txt: '재고 없음' };
    return { cls: 'etc', txt: s.length > 14 ? s.slice(0, 14) + '…' : s };
  }

  function renderStatusLine() {
    $('#statusLine').innerHTML = state.vendors.map(v =>
      '<a class="vbtn ' + v.status + '" href="' + esc(v.link) + '" target="_blank" title="' + esc(v.err || (v.name + ' 사이트에서 보기')) + '"><i></i>' +
      '<b>' + esc(v.name) + '</b> <span>' + esc(v.status === 'ok' ? v.items.length + '건' : v.msg) + '</span> <em>↗</em></a>').join('');
  }

  function renderNoneLine() {
    const box = $('#noneLine');
    const done = state.vendors.filter(v => v.status !== 'loading');
    const none = state.vendors.filter(v => v.status === 'none');
    const withItems = state.vendors.filter(v => v.items.length);
    if (done.length === state.vendors.length && !withItems.length) {
      box.className = 'none-line all';
      box.textContent = '"' + state.q + '" 검색 결과가 없어요. 검색한 업체 모두에 해당 제품이 없거나, 자동으로 읽지 못했어요.' +
        (state.vendors.some(v => v.status === 'link') ? ' 링크만 걸린 업체(↗)는 사이트에서 직접 확인해 주세요.' : '');
      return;
    }
    box.className = 'none-line hidden';   // 업체별 0건은 업체 버튼과 비교표 맨 아래 줄에 표시
  }

  function renderResults() {
    renderNoneLine();
    const cmp = state.view === 'compare';
    $('#compare').classList.toggle('hidden', !cmp);
    $('#statusLine').classList.toggle('hidden', !cmp);
    $('#groups').classList.toggle('hidden', cmp);
    ['#btnExpandAll', '#btnCollapseAll', '#sortKey'].forEach(s => $(s).classList.toggle('hidden', cmp));
    document.querySelectorAll('.res-tools .sub').forEach(e => { if (e.textContent === '정렬') e.classList.toggle('hidden', cmp); });
    $('#onlyPrice').parentElement.classList.toggle('hidden', cmp);
    if (cmp) { renderStatusLine(); renderCompare(); }
    renderGroups();
  }

  function renderGroups() {
    const onlyPrice = $('#onlyPrice').checked;
    let total = 0;
    const pending = state.vendors.filter(v => v.status === 'loading').length;
    $('#groups').innerHTML = state.vendors.map(v => {
      const items = sortItems(v.items.filter(it => !onlyPrice || it.price != null));
      total += items.length;
      const units = items.filter(it => it.unit != null).map(it => it);
      const best = units.length ? units.reduce((p, c) => (c.unit < p.unit ? c : p)) : null;
      const open = state.open[v.id] && items.length;
      const cnt = v.status === 'ok' ? items.length + '건' : esc(v.msg);
      const head = '<div class="grp-h" data-id="' + v.id + '">' +
        '<span class="arrow">' + (items.length ? '▶' : '') + '</span><span class="dot"></span>' +
        '<span class="vname">' + esc(v.name) + '</span>' +
        '<span class="cnt">' + cnt + '</span>' +
        '<span class="sizes">' + esc(sizeSummary(items)) + '</span>' +
        (best ? '<span class="best">최저 단가 ' + fmt(best.unit) + '원/' + best.unitBase + '</span>' : '') +
        '<a href="' + esc(v.link) + '" target="_blank" title="사이트에서 보기">↗</a></div>';
      let body = '';
      if (open) {
        body = '<div class="grp-b"><table><thead><tr><th>제품명</th><th>제품번호</th><th>제조사</th><th>순도·등급</th><th>용량</th>' +
          '<th class="num">가격</th><th class="num ucol">단가</th><th>재고</th><th></th></tr></thead><tbody>' +
          items.map(it => {
            let price = '-';
            if (it.price != null) price = it.cur === 'USD' ? '$' + fmt(it.price) + '<div class="conv">≈ ' + fmt(it.priceKrw) + '원</div>' : fmt(it.price) + '원';
            return '<tr><td>' + esc(it.name) + (it.raw && it.raw !== it.name ? '<div class="raw">' + esc(it.raw.slice(0, 160)) + '</div>' : '') + '</td>' +
              '<td>' + esc(it.cat) + '</td><td>' + esc(it.brand || '') + '</td><td>' + esc(it.purity) + '</td><td>' + esc(it.sizeTxt) + '</td>' +
              '<td class="num">' + price + '</td><td class="num ucol">' + (it.unit != null ? fmt(it.unit) + '원/' + it.unitBase : '') + '</td>' +
              '<td>' + esc(it.stock || '') + '</td><td><a href="' + esc(it.url || it.vendorLink) + '" target="_blank">보기 ↗</a></td></tr>';
          }).join('') + '</tbody></table></div>';
      }
      return '<div class="grp ' + v.status + (open ? ' open' : '') + '" title="' + esc(v.err || '') + '">' + head + body + '</div>';
    }).join('');
    $('#count').textContent = '총 ' + total + '건' + (pending ? ' · ' + pending + '곳 검색 중…' : '');
    document.querySelectorAll('#groups .grp-h').forEach(h => {
      h.onclick = e => {
        if (e.target.tagName === 'A') return;
        const id = h.dataset.id;
        state.open[id] = !state.open[id];
        renderResults();
      };
    });
  }

  // 사이트 개편 등으로 검색이 안 되는 업체 알림
  function renderBreakNotice() {
    const bad = state.vendors.filter(v => v.status === 'empty' || v.status === 'error');
    const box = $('#breakNotice');
    if (!bad.length) { box.classList.add('hidden'); return; }
    box.innerHTML = '⚠ <b>' + bad.map(v => esc(v.name) + '(' + esc(v.msg) + ')').join(', ') + '</b> — 검색이 제대로 안 됐어요. ' +
      '업체 홈페이지가 바뀌었거나 일시적인 접속 문제일 수 있어요. 계속 이러면 진단 결과를 Claude에게 보내 주시면 고칠 수 있어요.' +
      '<button class="ghost small-btn" type="button" id="btnBreakCopy">진단 결과 복사</button>';
    box.classList.remove('hidden');
    $('#btnBreakCopy').onclick = () => $('#btnCopy').onclick();
  }

  /* ================= 화면: 구조 검색 ================= */
  // 직접 그린 구조 → SMILES. SMILES 칸을 직접 고치면 그 값을 우선 사용
  let smilesManual = false;
  const mol = new window.MolEditor($('#molEditor'), smi => { $('#smiles').value = smi; smilesManual = false; });
  window.__mol = mol;
  $('#smiles').addEventListener('input', () => { smilesManual = true; });
  const getEditorSmiles = () => Promise.resolve(smilesManual ? '' : mol.toSmiles());
  $('#btnClear').onclick = () => { mol.clear(); $('#smiles').value = ''; smilesManual = false; $('#cands').innerHTML = ''; };

  $('#btnStruct').onclick = async () => {
    let smi = await getEditorSmiles();
    if (!smi) smi = $('#smiles').value.trim();
    if (!smi) { alert('구조를 그리거나 SMILES를 입력해 주세요.'); return; }
    const mode = document.querySelector('input[name=smode]:checked').value;
    $('#btnStruct').disabled = true;
    $('#cands').innerHTML = '<p class="msg">PubChem에서 찾는 중…</p>';
    candList = await resolveCompound(smi, 'smiles', mode);
    $('#btnStruct').disabled = false;
    if (!candList.length) { $('#cands').innerHTML = '<p class="msg">PubChem에서 일치하는 화합물을 찾지 못했어요.</p>'; return; }
    candShown = 0;
    $('#cands').innerHTML = '<p class="cand-info">' + candList.length + '개 찾음' + (candList.length >= (SET.structMax || 200) ? ' (최대 ' + (SET.structMax || 200) + '개까지 가져옴)' : '') + ' · 분자량 낮은 순</p><div class="cand-grid"></div><div class="cand-more"></div>';
    await showMoreCands();
    if (mode === 'exact' && candList.length === 1 && candList[0].cas) pickCand(0);
  };

  let candShown = 0;
  async function showMoreCands() {
    const step = SET.structPage || 24;
    const part = candList.slice(candShown, candShown + step);
    const more = $('#cands .cand-more');
    more.innerHTML = '<p class="msg">불러오는 중…</p>';
    await fillCas(part);
    const start = candShown;
    $('#cands .cand-grid').insertAdjacentHTML('beforeend', part.map((c, k) =>
      '<div class="cand"><img src="' + esc(c.img) + '" alt="" loading="lazy" data-try="0">' +
      '<div class="t">' + esc(c.title) + '</div>' +
      '<div class="s">CAS ' + esc(c.cas || '없음') + '<br>' + esc(c.formula) + ' · MW ' + esc(c.mw) + '</div>' +
      '<div class="row" style="justify-content:center"><button class="primary" type="button" data-i="' + (start + k) + '">이 시약 검색</button></div></div>'
    ).join(''));
    candShown += part.length;
    $('#cands .cand-grid').querySelectorAll('button[data-i]').forEach(b => { b.onclick = () => pickCand(+b.dataset.i); });
    // PubChem은 그림을 한꺼번에 많이 요청하면 일부를 거절함 → 잠시 뒤 다시 받기 (최대 4번)
    $('#cands .cand-grid').querySelectorAll('img[data-try]').forEach(img => {
      img.onerror = () => {
        const t = +img.dataset.try;
        if (t >= 4) return;
        img.dataset.try = t + 1;
        setTimeout(() => { img.src = img.src.replace(/&r=\d+$/, '') + '&r=' + (t + 1); }, 800 + Math.random() * 1500 * (t + 1));
      };
    });
    const left = candList.length - candShown;
    more.innerHTML = left > 0 ? '<button type="button" class="more-btn">더 보기 (' + left + '개 남음)</button>' : '';
    const mb = more.querySelector('button');
    if (mb) mb.onclick = showMoreCands;
  }

  function pickCand(i) {
    const c = candList[i];
    renderCompound(c, c.cas ? '' : 'CAS가 없어 이름으로 검색했어요');
    runVendors(c.cas || c.title);
    $('#results').scrollIntoView({ behavior: 'smooth' });
  }

  /* ================= 화면: 사이트 진단 ================= */
  $('#btnDiag').onclick = () => {
    const q = $('#dq').value.trim() || '108-88-3';
    $('#diagOut').innerHTML = '<p class="msg">검색 중… 끝나면 여기에 결과가 나와요.</p>';
    runVendors(q);
  };

  function renderDiag() {
    if (!state.vendors.length) return;
    const stepTxt = s => s.via + ': ' + (s.err ? '오류 ' + s.err : '응답 ' + s.code + ', 크기 ' + fmt(s.len) + ', 검색어 ' + s.hits + '회, 읽힘 ' + s.parsed + '건') +
      (s.noResult ? ' [검색결과 없음 문구 확인]' : '') + (s.form ? ' [검색창 ' + JSON.stringify(s.form) + ']' : '') + (s.note ? ' [' + s.note + ']' : '') + ' (' + (s.ms / 1000).toFixed(1) + '초)';
    $('#dq').value = state.q;
    $('#diagOut').innerHTML = '<table class="diag"><thead><tr><th>업체</th><th>결과</th><th>읽은 과정</th><th>원문 일부</th></tr></thead><tbody>' +
      state.vendors.map(v => '<tr><td class="vend">' + esc(v.name) + '</td><td>' + esc(v.msg) + '</td>' +
        '<td>' + (v.steps || []).map(s => esc(stepTxt(s))).join('<br>') + '</td>' +
        '<td>' + (v.snippet ? '<details><summary>보기</summary><pre>' + esc(v.snippet) + '</pre></details>' : '') + '</td></tr>'
      ).join('') + '</tbody></table>';
    $('#diagText').value = '[사이트 진단 화면 v' + PAGE_VER + ' / 확장 v' + (EXT.version || '없음') + '] 검색어: ' + state.q + '\n브라우저: ' + navigator.userAgent +
      '\n\n' + state.vendors.map(v => {
      const cfg = VENDORS.find(x => x.id === v.id) || {};
      return '■ ' + v.name + ' (' + cfg.mode + ') → ' + v.msg + '\n설정 URL: ' + fillUrl(cfg.url || '', state.q) +
        (v.finalUrl ? '\n최종 URL: ' + v.finalUrl : '') + (v.forms ? '\n검색 양식: ' + v.forms : '') + '\n' +
        (v.steps || []).map(stepTxt).join('\n') + (v.tables ? '\n' + v.tables : '') + (v.firstRow ? '\n읽은 첫 줄: ' + v.firstRow : '') + '\n원문: ' + (v.snippet || '') + '\n';
    }).join('\n');
  }

  $('#btnCopy').onclick = async () => {
    const ta = $('#diagText');
    if (!ta.value) { alert('먼저 검색이나 진단을 한 번 실행해 주세요.'); return; }
    try { await navigator.clipboard.writeText(ta.value); alert('복사했어요. Claude에게 붙여넣어 주세요.'); }
    catch (e) { ta.classList.remove('hidden'); ta.select(); document.execCommand('copy'); alert('복사했어요. 안 되면 아래 칸에서 Ctrl+C로 복사해 주세요.'); }
  };
})();
