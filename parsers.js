/*
 * 사이트 HTML → 제품 목록
 * 기본 방식: 검색어(CAS 등)가 들어간 글자에서 출발해, 그 제품 한 개만 감싸는 가장 큰 칸(줄/카드)까지 올라가서
 *           그 칸 안의 제품명·링크·용량·가격·순도를 읽는다.
 */
(function () {
  const SIZE_RE = /(\d+(?:\.\d+)?)\s*(kg|mg|g|ml|ltr|lt|l|ul|μl|ea)(?![a-z\/])/gi;
  const KRW_RE = /(?:₩|￦|KRW)\s*([\d,]{3,})|([\d,]{3,})\s*(?:원|₩|￦)/gi;
  const USD_RE = /(?:\$|USD)\s*([\d,]+(?:\.\d{1,2})?)/gi;
  const LABEL_PRICE_RE = /(?:판매가|소비자가|가격|단가|price)\s*[:：|]?\s*([\d,]{4,})/gi;
  const BLOCK = /^(TD|TH|TR|LI|DIV|P|BR|DD|DT|H1|H2|H3|H4|H5|H6|UL|OL|TABLE|SECTION|ARTICLE)$/;

  function parsePage(vendor, html, q, pageUrl) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // 가격 표가 있으면 먼저 (시그마도 '가격 보기'를 펼친 뒤엔 표로 읽음)
    const t = parseTables(doc, q, pageUrl);
    if (t.length) return t;
    if (vendor.parser === 'sigma') {
      const c = parseSigmaChips(doc, html, q, pageUrl);
      if (c.length) return c;
    }
    if (vendor.priceRows) {
      const pr = parsePriceRows(doc, q, pageUrl);
      if (pr.length) return pr;
    }
    if (vendor.parser === 'sigma') {
      const s = parseSigma(doc, html, q, pageUrl);
      if (s.length) return s;
    }
    const g = parseGeneric(doc, q, pageUrl);
    if (!g.length && t.emptyTable) g.emptyTable = true;
    return g;
  }

  /* ---------- 가격이 적힌 줄을 기준으로 읽기 (표가 아닌 화면용: 시그마 '가격 보기' 펼침 등) ---------- */
  const PRICE_TXT = /(?:₩|￦|\$)\s?\d[\d,]*(?:\.\d+)?/;
  function parsePriceRows(doc, q, pageUrl) {
    const root = doc.body;
    if (!root) return [];
    root.querySelectorAll('script,style,noscript,template,svg,header,nav,footer').forEach(e => e.remove());
    const FOLLOW = 4; // Node.DOCUMENT_POSITION_FOLLOWING
    const before = (a, b) => !!(a.compareDocumentPosition(b) & FOLLOW) && !a.contains(b);
    // 화면 안내용 제목(제품명이 아님)
    const GENERIC = /^(크기\s*선택|가격|보기\s*변경|제품\s*번호|설명|비교|SDS|빠른\s*보기|이 그룹|필터|적용된)/;
    const heads = Array.from(root.querySelectorAll('h1,h2,h3,h4,[class*="title"],[class*="Title"]'))
      .filter(h => { const t = clean(h.textContent); return !GENERIC.test(t) && okName(t, q); });
    const prodLinks = Array.from(root.querySelectorAll('a[href*="/product/"]')).filter(a => clean(a.textContent).length >= 3 && clean(a.textContent).length < 30);

    const priceEls = new Set();
    const w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) if (PRICE_TXT.test(n.nodeValue) && n.parentElement) priceEls.add(n.parentElement);
    const cntP = el => (el.textContent.match(/(?:₩|￦|\$)\s?\d/g) || []).length;
    // 가격 하나만 품은 가장 큰 칸 = 한 줄 (용량 타일 하나, 또는 선택된 SKU 안내 칸)
    const rows = new Set();
    priceEls.forEach(el => {
      let c = el;
      while (c.parentElement && c.parentElement !== root && cntP(c.parentElement) === 1 && c.parentElement.textContent.length < 600) c = c.parentElement;
      rows.add(c);
    });

    const recs = [];
    rows.forEach(row => {
      const text = blockText(row);
      if (text.length > 600) return;
      const sm = [...(text + ' ').matchAll(SIZE_RE)][0];
      const catM = text.match(/\b([A-Z0-9]{2,}[A-Z0-9.]*-[A-Z0-9.]+)\b/i);
      if (!sm && !catM) return;
      const p = findPrices(text)[0];
      // 이 줄이 속한 제품: 앞에 있는 가장 가까운 제품번호 링크, 그 앞의 가장 가까운 제품 제목
      let link = null;
      prodLinks.forEach(a => { if (before(a, row)) link = a; });
      let name = '';
      const anchor = link || row;
      heads.forEach(h => { if (before(h, anchor) && !h.contains(row)) name = clean(h.textContent); });
      let desc = '', url = '', group = link ? link.getAttribute('href') : name;
      if (link) {
        const pre = clean(link.textContent);
        let r = link.closest('tr') || link;
        if (r === link) while (r.parentElement && r.parentElement !== root && !/(?:₩|￦|\$)\s?\d/.test(r.parentElement.textContent) && r.parentElement.textContent.length < 200) r = r.parentElement;
        desc = clean(blockText(r).replace(pre, '').replace(/가격\s*(보기|숨기기)/g, '').replace(/\|/g, ' ').replace(/\bSDS\b/g, '')).slice(0, 80);
        try { url = new URL(link.getAttribute('href') || '', pageUrl).href; } catch (e) {}
      }
      const stockM = text.match(/(오늘\s*배송\s*가능|당일\s*(출고|배송)|재고\s*있음|재고\s*없음|품절|in\s*stock|out\s*of\s*stock|(예상\s*)?입고일?\s*[^|]{0,24}?\d{1,2}\s*월\s*\d{1,2}\s*일|[^|]{0,20}출고\s*예정|재고\s*문의)/i);
      recs.push({ group: group, size: sm, price: p, cat: catM ? catM[1] : '', stock: stockM ? clean(stockM[0]) : '', name: name, desc: desc, url: url, text: text });
    });

    // 같은 제품 안에서: 용량 타일(용량+가격)과 선택된 SKU 칸(SKU+재고+가격)이 같은 가격이면 하나로 합침
    recs.forEach(r => {
      if (!r.cat) return;
      const tile = recs.find(o => o !== r && !o.cat && !o.dropped && o.group === r.group && o.price && r.price && o.price.val === r.price.val);
      if (tile) { tile.cat = r.cat; tile.stock = tile.stock || r.stock; tile.size = tile.size || r.size; r.dropped = true; }
    });
    const out = [], seen = new Set();
    recs.forEach(r => {
      if (r.dropped) return;
      const key = r.group + '|' + (r.size ? r.size[0].toLowerCase().replace(/\s/g, '') : r.cat) + '|' + (r.price ? r.price.val : '');
      if (seen.has(key)) return;
      seen.add(key);
      out.push(finish({
        name: [r.name, r.desc].filter(Boolean).join(', ') || r.cat, url: r.url || pageUrl, cat: r.cat, brand: '',
        purity: pickPurity(r.desc || r.name), stock: r.stock, raw: r.text.slice(0, 300)
      }, r.size, r.price));
    });
    return out.slice(0, 80);
  }

  /* ---------- 시그마: 용량 칩(data-testid="srp-sku-chip-제품번호-용량") 기준으로 읽기 ---------- */
  const SIGMA_BRAND = { sial: 'Sigma-Aldrich', aldrich: 'Aldrich', sigma: 'Sigma', supelco: 'Supelco', mm: 'Merck', sigald: 'Sigma-Aldrich', fluka: 'Fluka', mrck: 'Merck', mda: 'Merck', millipore: 'Millipore' };
  function sigmaBrand(k) {
    if (SIGMA_BRAND[k]) return SIGMA_BRAND[k];
    const b = k.replace(/preferredpartner$/i, '').replace(/(llc|inc|ltd|gmbh)$/i, '');
    return ({ chemscene: 'ChemScene', ambeed: 'Ambeed', aablocks: 'AA Blocks', combiblocks: 'Combi-Blocks', apolloscientific: 'Apollo Scientific', synthonix: 'Synthonix' })[b] || (b.charAt(0).toUpperCase() + b.slice(1));
  }
  const PRICE_ANY = /(?:₩|￦|\$)\s?\d/;
  const MAT_RE = /^[A-Z0-9.]{3,}-[\d.]+\s*[A-Z]{1,3}$/i;            // 236306-5ML 같은 SKU 번호
  const RECO_RE = /^(추천\s*제품|관련\s*제품|함께\s*(구매|본)|최근\s*(본|조회)|고객이\s*함께|recommended|related\s*products|frequently)/i;
  const UI_RE = /로그인|log\s*in|sign\s*in|맞춤\s*주문|요청\s*하기|문의\s*하기|견적|극복|인하된|할인|프로모션|이벤트|혜택|무료|신제품|새로운|대체\s*제품|함께\s*보기|자세히|바로\s*가기|구매\s*하기|^(크기\s*선택|가격(\s*(보기|숨기기))?|보기\s*변경|제품\s*번호|설명|비교|SDS|빠른\s*보기|이 그룹|필터|적용된|검색|결과|장바구니|카트|추가|수량|재고|가용성|브랜드|문서|COA|CoO|더\s*보기|선택|\d+\s*개|모두|전체)/i;
  function okName(t, q) {
    return t.length >= 3 && t.length < 150 && !PRICE_ANY.test(t) && !CAS_ONLY.test(t) && t !== q && !MAT_RE.test(t) &&
      !UI_RE.test(t) && !RECO_RE.test(t) && !/검색\s*결과|results?\s+for/i.test(t);
  }
  const normPn = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  function sigmaMeta(html) {
    const map = {};
    const m = html.match(/<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m) return map;
    try {
      const walk = (o, d) => {
        if (!o || typeof o !== 'object' || d > 40) return;
        if (Array.isArray(o)) { o.forEach(x => walk(x, d + 1)); return; }
        if (o.productNumber && (o.name || o.description)) {
          const k = normPn(o.productNumber);
          if (!map[k]) map[k] = { name: clean(String(o.name || '').replace(/<[^>]+>/g, '')), desc: clean(String(o.description || '').replace(/<[^>]+>/g, '')) };
        }
        for (const k in o) walk(o[k], d + 1);
      };
      walk(JSON.parse(m[1]), 0);
    } catch (e) {}
    return map;
  }
  const linkPn = a => { const m = (a.getAttribute('href') || '').match(/\/product\/([^\/?#]+)\/([^\/?#]+)/i); return m ? { brand: m[1].toLowerCase(), pn: normPn(decodeURIComponent(m[2])) } : null; };
  const chipPn = el => normPn((el.getAttribute('data-testid') || '').replace('srp-sku-chip-', '').replace(/-[^-]+$/, ''));
  const chipMat = el => (el.getAttribute('data-testid') || '').replace('srp-sku-chip-', '');
  const STOCK_RE = /(오늘\s*배송\s*가능|당일\s*(출고|배송)|재고\s*있음|재고\s*없음|품절|in\s*stock|out\s*of\s*stock|(예상\s*)?입고일?\s*[^|]{0,24}?\d{1,2}\s*월\s*\d{1,2}\s*일|[^|]{0,20}출고\s*예정|재고\s*문의)/i;

  function parseSigmaChips(doc, html, q, pageUrl) {
    const root = doc.body;
    if (!root) return [];
    root.querySelectorAll('script,style,noscript,template,svg,header,nav,footer').forEach(e => e.remove());
    const chips = Array.from(root.querySelectorAll('[data-testid^="srp-sku-chip-"]'));
    if (!chips.length) return [];
    const meta = sigmaMeta(html);
    const allLinks = Array.from(root.querySelectorAll('a[href*="/product/"]'));
    const linkPns = Array.from(new Set(allLinks.map(a => (linkPn(a) || {}).pn).filter(Boolean))).sort((a, b) => b.length - a.length);
    const pnOfChip = c => { const m = normPn(chipMat(c)); return linkPns.find(p => m.indexOf(p) === 0 && m.length > p.length) || chipPn(c); };
    // 이 제품(pn)만 감싸는 가장 큰 칸
    const boxOf = (el, pn) => {
      let box = el;
      while (box.parentElement && box.parentElement !== root) {
        const par = box.parentElement;
        const other = Array.from(par.querySelectorAll('[data-testid^="srp-sku-chip-"]')).some(c => pnOfChip(c) !== pn) ||
          Array.from(par.querySelectorAll('a[href*="/product/"]')).some(a => { const l = linkPn(a); return l && l.pn !== pn; });
        if (other || par.textContent.length > 5000) break;
        box = par;
      }
      return box;
    };
    // 추천 제품 같은 덤 영역 안인지
    const inReco = el => {
      for (let a = el.parentElement; a && a !== root; a = a.parentElement) {
        const first = Array.from(a.children).slice(0, 3).filter(c => /^H[1-6]$/.test(c.tagName) || c.childElementCount === 0)
          .map(c => clean(c.textContent)).find(t => t && t.length < 40);
        if (first && RECO_RE.test(first)) return true;
      }
      return false;
    };
    const out = [], seen = new Set(), info = {};
    chips.forEach(chip => {
      if (inReco(chip)) return;
      const mat = chipMat(chip);
      const pn = pnOfChip(chip);
      const sizeEl = chip.querySelector('[class*="packSize"],[class*="PackSize"]');
      const priceEl = chip.querySelector('[class*="price"],[class*="Price"]');
      const sizeTxt = clean(sizeEl ? sizeEl.textContent : mat.replace(/^.*-/, ''));
      const p = findPrices(clean(priceEl ? priceEl.textContent : chip.textContent))[0];
      const sm = [...(sizeTxt + ' ').matchAll(SIZE_RE)][0];
      if (!sm) return;
      if (!info[pn]) {
        const box = boxOf(chip, pn);
        const links = allLinks.filter(a => { const l = linkPn(a); return l && l.pn === pn; });
        const lp = links.length ? linkPn(links[0]) : null;
        const md = meta[pn] || {};
        // 제품명: 데이터 → 제품 링크 글자 → 칸 안의 name/title 표시
        let name = md.name || '';
        if (!name) {
          const strip = t => {
            t = clean(t.replace(/^(Sigma-Aldrich|Aldrich|Sigma|Supelco|Millipore|Merck|SAFC|Fluka|Honeywell)\s*/i, ''));
            const w = t.split(' ');
            if (w.length > 1 && normPn(w[0]) === pn) w.shift();
            return w.join(' ');
          };
          const cands = links.map(a => strip(blockText(a).split(' | ').filter(x => normPn(x) !== pn && !/^(Sigma-Aldrich|Aldrich|Sigma|Supelco|Millipore|Merck|SAFC|Fluka)$/i.test(x)).join(' | ')).split(' | ')[0])
            .concat(Array.from(box.querySelectorAll('[data-testid*="name" i],[data-testid*="title" i],[class*="productName"],[class*="ProductName"],[class*="name" i]')).map(e => clean(e.textContent)));
          name = cands.find(t => okName(t, q) && normPn(t) !== pn && /[a-z]{2}/.test(t) && t.length < 100) || '';
        }
        // 물질 단위로 묶인 화면: 앞쪽의 물질 링크/제목
        if (!name) {
          const anchor = links[0] || chip;
          Array.from(root.querySelectorAll('a[href*="/substance/"],h1,h2,h3,h4,[data-testid*="substance" i]')).forEach(h => {
            const t = clean(h.textContent);
            if (okName(t, q) && (h.compareDocumentPosition(anchor) & 4) && !h.contains(anchor)) name = t;
          });
        }
        // 설명: 데이터 → 칸 안 글자 중 제품명·번호·가격·버튼 글자를 뺀 나머지
        let desc = md.desc || '';
        // 제품번호 링크가 표의 한 줄에 있으면 그 줄의 설명 칸
        if (!desc && links.length && links[0].closest('tr')) {
          const tr = links[0].closest('tr');
          desc = Array.from(tr.cells).map(c => clean(c.textContent)).filter(t => t && normPn(t) !== pn && okName(t, q) && !/가격/.test(t)).slice(0, 1).join('');
        }
        if (desc && name && (name.indexOf(desc) >= 0 || desc === name)) desc = '';
        if (!desc) {
          const segs = blockText(box).split(' | ')
            .map(t => clean((name ? t.split(name).join(' ') : t).replace(/^(Aldrich|Sigma-Aldrich|Sigma|Supelco|Millipore|Merck|SAFC|Fluka)\b/i, '')).replace(/^[,·\s]+|[,·\s]+$/g, ''))
            .filter(t =>
            t && t !== name && normPn(t) !== pn && okName(t, q) && !SIZE_ONLY.test(t) && !STOCK_RE.test(t) &&
            !/^(Aldrich|Sigma|Sigma-Aldrich|Supelco|Millipore|Merck|SAFC|Fluka)$/i.test(t) && t.length <= 100 &&
            t.indexOf(q) < 0 && !/^(CAS|분자|실험식|동의어|선형|Linear|Formula|Mol|EC\s*(번호|No)|Beilstein|MDL|PubChem|Synonym|Empirical)/i.test(t) && !/[:：]\s*$/.test(t));
          desc = segs.filter(t => /[a-z]{2}|%|\d+\s*(g|ml)\b/i.test(t) && !MAT_RE.test(t) && !/^[A-Z0-9.\-]+$/.test(t) && t.length <= 60).slice(0, 1).join('');
        }
        let url = '';
        try { url = links.length ? new URL(links[0].getAttribute('href'), pageUrl).href : ''; } catch (e) {}
        info[pn] = { box: box, name: name, desc: desc, url: url, brand: lp ? sigmaBrand(lp.brand) : '' };
      }
      const I = info[pn];
      if (!I.name && !I.desc) return;   // 이름도 설명도 못 찾음 = 관련 없는 덤 제품(표준품 등)일 가능성이 큼
      let stock = chip.getAttribute('data-rs-stock') || '';
      const stockM = stock ? null : blockText(I.box).match(STOCK_RE);
      if (stockM && (I.box.querySelectorAll('[data-testid^="srp-sku-chip-"]').length <= 1 || /selected/i.test(chip.className))) stock = clean(stockM[0]);
      const key = normPn(mat) + '|' + (p ? p.val : '');
      if (seen.has(key)) return;
      seen.add(key);
      out.push(finish({
        name: [I.name, I.desc].filter(Boolean).join(', ') || mat.replace(/-[^-]+$/, ''), url: I.url || pageUrl, cat: mat,
        brand: I.brand, purity: pickPurity(I.desc || I.name), stock: stock,
        raw: [mat, sizeTxt, p ? p.val : '', '이름=' + I.name, '설명=' + I.desc, stock].join(' | ')
      }, sm, p));
    });
    return out.slice(0, 80);
  }
  const SIZE_ONLY = /^[\d.]+\s*(kg|mg|g|ml|l|ul|μl|ea)$/i;

  // 진단용: 시그마 화면 구조 요약 (제품명이 어디 있는지 찾기 위함)
  function describeSigma(html, q) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const root = doc.body; if (!root) return '';
    root.querySelectorAll('script,style,noscript,template,svg').forEach(e => e.remove());
    const lines = [];
    const tids = {};
    root.querySelectorAll('[data-testid]').forEach(e => { const k = e.getAttribute('data-testid').replace(/-[A-Z0-9.]+(-[\d.]+[A-Z]+)?$/i, '-*'); tids[k] = (tids[k] || 0) + 1; });
    lines.push('[시그마 구조] testid: ' + Object.keys(tids).slice(0, 60).map(k => k + (tids[k] > 1 ? '×' + tids[k] : '')).join(', '));
    const links = Array.from(root.querySelectorAll('a[href*="/product/"]')).slice(0, 14);
    lines.push('[제품 링크] ' + links.map(a => (a.getAttribute('href') || '').replace(/^.*\/product\//, '') + '="' + clean(a.textContent).slice(0, 50) + '"' + (a.getAttribute('data-testid') ? '(' + a.getAttribute('data-testid') + ')' : '')).join(' ; '));
    const chip = root.querySelector('[data-testid^="srp-sku-chip-"]');
    if (chip) {
      let box = chip;
      for (let i = 0; i < 12 && box.parentElement && box.parentElement !== root; i++) {
        box = box.parentElement;
        if (box.querySelector('a[href*="/product/"]') && clean(box.textContent).length > 60) break;
      }
      lines.push('[첫 제품 칸 글자] ' + blockText(box).slice(0, 500));
      lines.push('[첫 제품 칸 HTML] ' + box.outerHTML.replace(/\s(class|style|tabindex|role|aria-[a-z]+|data-lu-target)="[^"]*"/g, '').replace(/\s+/g, ' ').slice(0, 1800));
    }
    return lines.join('\n');
  }

  /* ---------- 표 제목으로 칸을 알아내서 읽기 (세진·대정·삼전·BLD·덕산 등) ---------- */
  const HEAD_MAP = [
    ['price2', /할인가|할인|sale\s*price|판매가/i],
    ['price', /price|가격|단가|금액/i],
    ['size', /packing|package|pack\b|size|포장|용량|단위|팩|크기|\bunit\b/i],
    ['spec', /규격/i],
    ['ship', /출고|납기|예정일|도착|배송\s*(예정|일)|발송/i],
    ['stock', /stock|재고|availability|가용성|배송/i],
    ['cas', /cas/i],
    ['cat', /sku|catalog|cat\.?\s*#|cat\.?\s*no|product\s*#|product\s*no|item\s*no|제품번호|품번|제품분류|코드|code/i],
    ['name', /product\s*name|name|제품명|품명|물질명|상품명/i],
    ['grade', /grade|등급|순도|purity|assay/i],
    ['maker', /maker|brand|제조사|메이커|manufacturer/i]
  ];
  const SKIP_TAGS = /^(SCRIPT|STYLE|SELECT|OPTION|TEXTAREA|NOSCRIPT|TEMPLATE)$/;

  function cellText(el) {
    let out = '';
    (function walk(n) {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeType === 1 && !SKIP_TAGS.test(c.tagName)) { out += ' '; walk(c); out += ' '; }
      }
    })(el);
    return clean(out);
  }

  function parseTables(doc, q, pageUrl) {
    const isCas = CAS_ONLY.test(q);
    const out = [];
    let headerTables = 0, dataRows = 0, placeholder = 0;
    doc.querySelectorAll('table').forEach(table => {
      const rows = Array.from(table.rows);   // 이 표 자신의 줄만 (안쪽 작은 표의 줄은 제외)
      const grid = tableGrid(rows);          // 합친 칸(rowspan/colspan)을 풀어서 칸 위치를 맞춤
      let hi = -1;
      if (table.tHead && table.tHead.rows.length) hi = rows.indexOf(table.tHead.rows[table.tHead.rows.length - 1]);
      if (hi < 0) hi = rows.findIndex(r => Array.from(r.cells).filter(c => c.tagName === 'TH').length >= 2);
      if (hi < 0) return;
      const cols = {};
      grid[hi].forEach((c, i) => {
        if (!c || (i > 0 && grid[hi][i - 1] === c)) return;
        const h = cellText(c);
        if (!h || h.length > 40) return;
        for (const [key, re] of HEAD_MAP) {
          if (cols[key] == null && re.test(h)) { cols[key] = i; break; }
        }
      });
      if (cols.price == null && cols.price2 == null && cols.size == null) return;
      headerTables++;

      const ctx = contextOf(table);
      rows.forEach((r, ri) => {
        if (ri <= hi || (table.tHead && table.tHead.contains(r))) return;
        const cells = grid[ri];
        if (Array.from(r.cells).filter(c => c.tagName === 'TH').length >= 2) return;
        if (new Set(cells.filter(Boolean)).size < 2) { if (cellText(r)) placeholder++; return; }
        dataRows++;
        const get = k => {
          const t = cols[k] != null && cells[cols[k]] ? cellText(cells[cols[k]]) : '';
          return /^[-–—/.\s]*$/.test(t) ? '' : t;   // '-' 같은 빈 표시는 빈칸으로
        };
        const cas = get('cas');
        if (isCas && cols.cas != null && cas.indexOf(q) < 0) return;
        const name = get('name') || ctx.name;
        const cat = get('cat') || ctx.cat;
        if (!name && !cat) return;
        const p = parsePriceCell(get('price2')) || parsePriceCell(get('price'));
        const spec = get('spec');
        const specIsSize = SIZE_RE.test(spec + ' '); SIZE_RE.lastIndex = 0;
        const sizeTxt = get('size') || (specIsSize ? spec : '');
        const sm = [...(sizeTxt + ' ').matchAll(SIZE_RE)][0];
        if (!p && !sm) return;
        const link = pickLink(r, pageUrl);
        const common = {
          name: name, url: link.href || ctx.url || pageUrl, cat: cat,
          brand: get('maker') || ctx.maker || brandFromCat(cat),
          purity: [get('grade'), specIsSize ? '' : spec, pickPurity(name)].filter(Boolean)[0] || ctx.purity || '',
          stock: (stockOf(cols.stock != null ? cells[cols.stock] : null) || shipOf(get('ship'))).slice(0, 30),
          raw: rawRow(grid[hi], cells).slice(0, 400)
        };
        const it = finish(common, sm, p);
        if (!it.sizeTxt && sizeTxt.length <= 20) it.sizeTxt = sizeTxt;
        out.push(it);
      });
    });
    const res = out.slice(0, 80);
    // 제목 줄 아래에 제품 줄 없이 안내 문구 한 줄만 있음 = 검색결과 없음
    // (아무 줄도 없으면 나중에 자바스크립트로 채우는 표일 수 있어 '없음'으로 보지 않음)
    res.emptyTable = headerTables > 0 && dataRows === 0 && placeholder > 0;
    return res;
  }

  // 재고 칸: 글자가 없으면 그림 설명(alt/title)이나 칸 이름에서 읽음
  function stockOf(cell) {
    if (!cell) return '';
    const t = cellText(cell);
    if (t && !/^[-–—/.\s]*$/.test(t)) return t;
    const el = cell.querySelector('[alt],[title],[aria-label],[data-stock]');
    if (el) {
      const a = clean(el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('aria-label') || el.getAttribute('data-stock'));
      if (a) return a;
    }
    const inp = cell.querySelector('input[value]');
    if (inp && clean(inp.getAttribute('value'))) return clean(inp.getAttribute('value'));
    return '';
  }
  // 출고(납기) 예정일 → 재고 칸이 비었을 때 대신 표시
  function shipOf(t) {
    const m = String(t || '').match(/(?:\d{4}[-.\/])?(\d{1,2})[-.\/](\d{1,2})/);
    return m ? '출고 예정 ' + (+m[1]) + '/' + (+m[2]) : '';
  }
  // 진단용: 칸 제목=내용 (빈칸·재고 칸 속 HTML도 보이게)
  function rawRow(head, cells) {
    const outp = [];
    cells.forEach((c, i) => {
      if (!c || cells.indexOf(c) !== i) return;
      const h = head[i] ? cellText(head[i]).slice(0, 12) : '';
      let v = cellText(c);
      if (!v && /재고|stock/i.test(h)) v = '(빈칸: ' + clean(c.innerHTML).slice(0, 120) + ')';
      if (v || h) outp.push((h ? h + '=' : '') + (v || '·'));
    });
    return outp.join(' | ');
  }

  // 진단용: 제목 줄이 있는 표 요약
  function describeTables(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const out = [];
    doc.querySelectorAll('table').forEach(table => {
      const rows = Array.from(table.rows);
      const hi = rows.findIndex(r => Array.from(r.cells).filter(c => c.tagName === 'TH').length >= 2);
      if (hi < 0 || out.length >= 4) return;
      const heads = Array.from(rows[hi].cells).map(c => cellText(c)).join('|');
      const cols = [];
      Array.from(rows[hi].cells).forEach((c, i) => {
        const h = cellText(c);
        for (const [key, re] of HEAD_MAP) { if (h && h.length <= 40 && re.test(h)) { cols.push(key + '=' + i); break; } }
      });
      const data = rows.slice(hi + 1).filter(r => r.cells.length >= 2);
      out.push('[표] 제목: ' + heads.slice(0, 200) + ' → 인식: ' + (cols.join(',') || '없음') + ' / 데이터 줄 ' + data.length + '개' +
        (data[0] ? ' / 첫 줄: ' + Array.from(data[0].cells).map(c => cellText(c)).join('|').slice(0, 250) : '') +
        (!data.length && rows[hi + 1] ? ' / 다음 줄: ' + cellText(rows[hi + 1]).slice(0, 150) : ''));
    });
    return out.join('\n');
  }

  function tableGrid(rows) {
    const grid = [], pending = [];
    rows.forEach(r => {
      const line = [];
      let col = 0;
      const fill = () => {
        while (pending[col] && pending[col].left > 0) { line[col] = pending[col].cell; pending[col].left--; col++; }
      };
      Array.from(r.cells).forEach(c => {
        fill();
        const cs = Math.max(1, c.colSpan || 1), rs = Math.max(1, c.rowSpan || 1);
        for (let k = 0; k < cs; k++) {
          line[col] = c;
          pending[col] = rs > 1 ? { cell: c, left: rs - 1 } : null;
          col++;
        }
      });
      fill();
      grid.push(line);
    });
    return grid;
  }

  function parsePriceCell(t) {
    if (!t) return null;
    const rate = (window.SETTINGS && window.SETTINGS.usdKrw) || 1400;
    const m = t.replace(/\s/g, '').match(/\d[\d,]*(\.\d+)?/);
    if (!m) return null;
    const v = parseFloat(m[0].replace(/,/g, ''));
    if (!(v > 0)) return null;
    if (/\$|usd/i.test(t)) return { val: v, cur: 'USD', krw: Math.round(v * rate) };
    if (v < 100) return null; // 원화 가격으로 보기엔 너무 작은 숫자(수량 등)
    return { val: v, cur: 'KRW', krw: v };
  }

  // 표 바깥(제품 상세 영역)에서 제품명·제품번호·순도·제조사 찾기 — 세진처럼 표에 이름이 없는 경우용
  function contextOf(table) {
    let el = table;
    for (let i = 0; i < 6 && el.parentElement; i++) {
      el = el.parentElement;
      if (el.textContent.length > 12000) break;
      const nameEl = Array.from(el.querySelectorAll('.name,[class*="name"],[id*="name"],h1,h2'))
        .find(x => !table.contains(x) && !x.contains(table) && clean(x.textContent).length >= 3 &&
          clean(x.textContent).length < 150 && !/로그인|login|검색|search|menu/i.test(clean(x.textContent)));
      if (nameEl) {
        const text = blockText(el);
        const mk = text.match(/(?:제조사|Maker|Brand)\s*\|?\s*([A-Za-z가-힣.&\- ]{2,30}?)\s*\|/i);
        const pu = text.match(/(?:순도[^|]*|Purity[^|]*)\|\s*([^|]{2,30})\|/i);
        const a = nameEl.closest('a[href]');
        return { name: clean(nameEl.textContent), cat: pickCat(text), maker: mk ? mk[1].trim() : '',
                 purity: pu ? pu[1].trim() : '', url: a ? a.href : '' };
      }
    }
    return {};
  }

  function parseGeneric(doc, q, pageUrl) {
    const ql = q.toLowerCase();
    const root = doc.body || doc.documentElement;
    if (!root) return [];
    root.querySelectorAll('script,style,noscript,template,svg,select,textarea,header,nav,footer').forEach(e => e.remove());
    const cnt = el => el.textContent.toLowerCase().split(ql).length - 1;

    const hits = new Set();
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeValue.toLowerCase().includes(ql) && n.parentElement) hits.add(n.parentElement);
    }

    // c가 목록의 한 항목(표의 한 줄, 목록 한 칸, 반복되는 제품 카드)이면 더 올라가지 않음
    const isListItem = c => {
      if (c.tagName === 'TR' || c.tagName === 'LI') return true;
      const p = c.parentElement;
      if (!p || !c.className) return false;
      const sib = Array.from(p.children).filter(x => x.tagName === c.tagName && x.className === c.className);
      return sib.length >= 2 && sib.filter(x => x.querySelector('a[href]')).length >= 2;
    };
    const cards = new Set();
    hits.forEach(el => {
      let c = el;
      while (!isListItem(c) && c.parentElement && c.parentElement !== root &&
             cnt(c.parentElement) === 1 && c.parentElement.textContent.length < 2500) {
        c = c.parentElement;
      }
      cards.add(c);
    });
    const docH1 = doc.querySelector('h1');
    const arr = [...cards].filter(c => ![...cards].some(o => o !== c && c.contains(o)));

    const out = [];
    arr.forEach(card => {
      const text = blockText(card);
      if (text.length < 12) return;
      const link = pickLink(card, pageUrl);
      const heading = card.querySelector('h1,h2,h3,h4,strong,b,.name,.title,[class*=name],[class*=title]');
      const headTxt = heading ? clean(heading.textContent) : '';
      const pageTitle = (arr.length <= 2 && docH1) ? clean(docH1.textContent) : '';
      let name = link.text || headTxt || pageTitle || text.slice(0, 80);
      if (name.toLowerCase() === ql) name = headTxt || pageTitle || text.slice(0, 80);
      const rows = extract(text, { name: name, url: link.href });
      // 링크·가격·용량이 하나도 없으면 검색어만 적힌 안내문일 가능성이 높아 제외
      rows.forEach(r => { if (r.url || r.price != null || r.sizeTxt) out.push(r); });
    });
    return out.slice(0, 60);
  }

  function parseSigma(doc, html, q, pageUrl) {
    const items = [], seen = {};
    const add = (num, brand, name, desc) => {
      if (!num || seen[num]) return;
      seen[num] = 1;
      const text = [name, desc].filter(Boolean).join(', ');
      const it = extract(text, {
        name: text || num, cat: num, noPrice: true,
        url: 'https://www.sigmaaldrich.com/KR/ko/product/' + String(brand || 'sigma').toLowerCase() + '/' + String(num).toLowerCase()
      })[0];
      items.push(it);
    };
    const m = html.match(/<script[^>]+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (m) {
      try {
        const walk = (o, d) => {
          if (!o || typeof o !== 'object' || d > 40 || items.length >= 60) return;
          if (Array.isArray(o)) { o.forEach(x => walk(x, d + 1)); return; }
          if (o.productNumber && (o.name || o.description)) {
            let b = o.brand;
            if (b && b.__ref) b = String(b.__ref).split(':').pop();
            else if (b && typeof b === 'object') b = b.key || b.name;
            add(o.productNumber, b, o.name, o.description);
          }
          for (const k in o) walk(o[k], d + 1);
        };
        walk(JSON.parse(m[1]), 0);
      } catch (e) { /* 아래 링크 방식으로 */ }
    }
    if (!items.length) {
      doc.querySelectorAll('a[href*="/product/"]').forEach(a => {
        const mm = (a.getAttribute('href') || '').match(/\/product\/([a-z0-9]+)\/([a-z0-9.\-]+)/i);
        if (mm && items.length < 60) add(mm[2].toUpperCase(), mm[1], clean(a.textContent), '');
      });
    }
    return items;
  }

  /** 글자에서 용량·가격 등을 뽑아 제품 줄 만들기. 용량과 가격이 같은 개수로 여러 개면 용량별로 나눔 */
  function extract(text, base) {
    const cells = text.split(' | ').map(c => c.trim()).filter(Boolean);
    const sizes = [...text.matchAll(SIZE_RE)];
    const prices = base.noPrice ? [] : findPrices(text, cells);
    const cat = base.cat || pickCat(text) || catFromCells(cells);
    let name = base.name || '';
    // 이름이 줄 전체이거나 제품번호·CAS뿐이면, 칸들 중에서 제품명다운 칸을 고름
    if (!name || name === text.slice(0, 80) || CAS_ONLY.test(name) || name === cat) name = nameFromCells(cells, cat) || name;
    const common = {
      name: name, url: base.url || '', cat: cat, brand: brandFromCat(cat),
      purity: pickPurity(text), raw: text.slice(0, 400)
    };
    if (sizes.length > 1 && sizes.length === prices.length) {
      return sizes.map((s, i) => finish(common, s, prices[i]));
    }
    let p = prices[0];
    if (prices.length > 1 && sizes.length <= 1) p = prices.reduce((a, b) => (a.krw <= b.krw ? a : b)); // 정가/할인가 → 낮은 값
    return [finish(common, sizes[0], p)];
  }

  const CAS_ONLY = /^\d{2,7}-\d{2}-\d$/;
  const NUM_CELL = /^\d{1,3}(,\d{3})+$/;
  const SIZE_CELL = /^\d+(\.\d+)?\s*(kg|mg|g|ml|ltr|lt|l|ul|μl|ea)$/i;

  function catFromCells(cells) {
    for (const c of cells.slice(0, 4)) {
      if (CAS_ONLY.test(c) || NUM_CELL.test(c) || SIZE_CELL.test(c)) continue;
      if (/^[A-Z0-9][A-Z0-9.\-]{3,24}$/i.test(c) && /\d/.test(c) && /[A-Z\-]/i.test(c)) return c;
    }
    return '';
  }

  function nameFromCells(cells, cat) {
    let best = '';
    cells.forEach(c => {
      if (c === cat || CAS_ONLY.test(c) || NUM_CELL.test(c) || SIZE_CELL.test(c)) return;
      if (!/[A-Za-z가-힣]{3,}/.test(c) || c.length > 150) return;
      if (/^(call|문의|품절|재고|장바구니|구매|견적|보기|상세)/i.test(c)) return;
      if (c.length > best.length) best = c;
    });
    return best;
  }

  // 덕산처럼 여러 회사 제품을 파는 곳은 제품번호 끝 글자로 제조사 표시 (vendors.js에서 추가 가능)
  function brandFromCat(cat) {
    const map = (window.SETTINGS && window.SETTINGS.brandSuffix) || {};
    const m = String(cat || '').match(/-([A-Z]{2,3})$/i);
    return m && map[m[1].toUpperCase()] ? map[m[1].toUpperCase()] : '';
  }

  function finish(common, s, p) {
    const it = Object.assign({ stock: '', brand: '' }, common, { sizeTxt: '', qty: null, unitBase: '', price: null, cur: '', priceKrw: null, unit: null });
    if (s) {
      const num = parseFloat(s[1]);
      let u = s[2].toLowerCase();
      if (u === 'lt' || u === 'ltr') u = 'l';
      const label = { ml: 'mL', l: 'L', ul: 'µL', 'μl': 'µL', ea: 'EA' }[u] || u;
      it.sizeTxt = s[1] + ' ' + label;
      const f = { kg: 1000, g: 1, mg: 0.001, l: 1000, ml: 1, ul: 0.001, 'μl': 0.001 }[u];
      if (f) { it.qty = num * f; it.unitBase = (u === 'kg' || u === 'g' || u === 'mg') ? 'g' : 'mL'; }
    }
    if (p) {
      it.price = p.val; it.cur = p.cur; it.priceKrw = p.krw;
      if (it.qty) it.unit = Math.round(p.krw / it.qty * 10) / 10;
    }
    return it;
  }

  function findPrices(text, cells) {
    const rate = (window.SETTINGS && window.SETTINGS.usdKrw) || 1400;
    const list = [];
    for (const m of text.matchAll(KRW_RE)) {
      const v = parseInt((m[1] || m[2]).replace(/,/g, ''), 10);
      if (v > 0) list.push({ i: m.index, val: v, cur: 'KRW', krw: v });
    }
    for (const m of text.matchAll(USD_RE)) {
      const v = parseFloat(m[1].replace(/,/g, ''));
      if (v > 0) list.push({ i: m.index, val: v, cur: 'USD', krw: Math.round(v * rate) });
    }
    if (!list.length) {
      for (const m of text.matchAll(LABEL_PRICE_RE)) {
        const v = parseInt(m[1].replace(/,/g, ''), 10);
        if (v > 0) list.push({ i: m.index, val: v, cur: 'KRW', krw: v });
      }
    }
    // 단위 없이 "63,000"처럼 숫자만 있는 칸 → 원화 가격으로 봄 (1,000원 이상)
    if (!list.length && cells) {
      let pos = 0;
      cells.forEach(c => {
        pos = text.indexOf(c, pos);
        if (NUM_CELL.test(c)) {
          const v = parseInt(c.replace(/,/g, ''), 10);
          if (v >= 1000) list.push({ i: pos, val: v, cur: 'KRW', krw: v });
        }
      });
    }
    return list.sort((a, b) => a.i - b.i);
  }

  function pickPurity(t) {
    const out = [];
    const p = t.match(/(?:≥|>=|>|min\.?\s*)?\s*\d{2,3}(?:\.\d+)?\s*%/i);
    if (p) out.push(p[0].trim());
    const g = t.match(/\b(GR|EP|CP|ACS|HPLC|LC-?MS|Extra Pure|ReagentPlus|anhydrous|Special Grade)\b/i) || t.match(/(특급|1급)/);
    if (g) out.push(g[0]);
    return out.join(' ');
  }

  function pickCat(t) {
    const m = t.match(/(?:Cat(?:alog)?\.?\s*No\.?|제품\s*번호|제품코드|품번|Code|코드|Item\s*No\.?)\s*[:：|]?\s*([A-Z0-9][\w\-.]{2,20})/i);
    return m ? m[1] : '';
  }

  function pickLink(card, pageUrl) {
    const cand = [];
    const outer = card.closest('a[href]');
    if (outer) cand.push(outer);
    card.querySelectorAll('a[href]').forEach(a => cand.push(a));
    let first = null;
    for (const a of cand) {
      const href = a.getAttribute('href') || '';
      if (/^(#|javascript:|mailto:|tel:)/i.test(href) || !href.trim()) continue;
      let abs = href;
      try { abs = new URL(href, pageUrl).href; } catch (e) {}
      const text = clean(a.textContent);
      const cur = { href: abs, text: text.length >= 3 && !/^\d+$/.test(text) && !/^(보기|상세|more|view|구매|장바구니)/i.test(text) ? text : '' };
      if (cur.text) return cur;
      if (!first) first = cur;
    }
    return first || { href: '', text: '' };
  }

  function blockText(el) {
    let out = '';
    (function walk(node) {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeType === 1) {
          // 블록 칸은 ' | ', 글자 묶음(span 등)은 띄어쓰기로 구분해 글자가 붙지 않게 함
          const sep = BLOCK.test(c.tagName) ? ' | ' : (/^(SUP|SUB)$/.test(c.tagName) ? '' : ' ');
          out += sep;
          walk(c);
          out += sep;
        }
      }
    })(el);
    return clean(out.replace(/(\s*\|\s*)+/g, ' | ')).replace(/^\|\s*|\s*\|$/g, '').trim();
  }

  function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  const NO_RESULT_RE = /검색\s*결과가\s*없|결과가\s*없습니다|(제품|자료|데이터|상품|내역)[이가]\s*(없습니다|존재하지\s*않습니다)|발견된\s*검색결과가\s*없|검색된\s*(제품|상품)이\s*없|no\s+results?\s+(were\s+)?found|no\s+products?\s+found|no\s+matching/i;
  function looksEmpty(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript').forEach(e => e.remove());
    return NO_RESULT_RE.test((doc.body && doc.body.textContent) || '');
  }

  window.Parsers = { parsePage: parsePage, looksEmpty: looksEmpty, describeTables: describeTables, describeSigma: describeSigma };
})();
