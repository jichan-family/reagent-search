/*
 * 업체 설정 — 메모장으로 고칠 수 있어요. 고친 뒤 chrome://extensions 에서 이 확장의 새로고침(↻)을 눌러 주세요.
 *
 * url  : {q} 자리에 검색어(CAS·이름)가 들어갑니다.
 * mode : 'fetch'  바로 읽기 (가장 빠름)
 *        'render' 검색 화면 안에 보이지 않게 사이트를 열고, 화면이 다 뜬 뒤 읽기 (자바스크립트로 결과를 띄우는 사이트용)
 *        'auto'   바로 읽어 보고, 못 읽으면 render
 *        'form'   url 페이지를 연 뒤 검색창에 검색어를 넣고 검색 버튼을 누름 (주소에 검색어가 안 들어가는 사이트용)
 *        'post'   검색 요청을 직접 보냄 (body에 보낼 내용, {q} 자리에 검색어)
 *        'link'   표에는 안 넣고 링크만
 * linkUrl : ↗ 링크를 url과 다르게 하고 싶을 때
 * tabOnly : true면 숨은 칸 없이 바로 백그라운드 탭으로 (자동 접속을 막는 사이트용)
 * clickText : 화면이 뜬 뒤 이 글자로 시작하는 버튼을 모두 눌러 펼친 뒤 읽음 (예: '가격 보기')
 * priceRows : true면 표가 아닌 화면에서 가격이 적힌 줄을 기준으로 읽음 (시그마)
 * itemLink : 'search'면 제품을 눌렀을 때 상세 페이지 대신 그 업체 검색 결과 목록을 엶
 * dropNoSize : true면 용량을 못 읽은 제품은 결과에서 뺌
 * excludeIfPicked : { 업체id: '브랜드 패턴' } — 그 업체를 함께 검색할 때, 이 업체 결과에서 해당 브랜드 제품을 뺌
 * renderUrl : 'post'로 못 읽었을 때 화면을 열어 읽을 주소
 * pages   : 결과가 여러 페이지면 최대 몇 페이지까지 읽을지 (pageParam: 페이지 번호 이름, 기본 'page')
 * casOnly : true면 CAS 번호로 검색할 때만 조회
 * parser  : 'sigma'처럼 업체 전용 읽기 방식이 있으면 지정 (없으면 자동)
 *
 * ※ 새 업체를 추가하면 manifest.json 의 host_permissions 에도 그 사이트 주소를 추가해야 합니다.
 */
window.VENDORS = [
  // 삼전: 화면으로는 안 열려서 검색 요청을 직접 보냄
  { id: 'samchun', name: '삼전순약',       mode: 'post',
    url: 'http://www.samchun.com/kr/sub/product/list.asp?s_makercode=&s_division=',
    body: 's_keyword={q}',
    // 삼전 제품 상세 페이지는 바로 열면 비어 보여서, 제품을 누르면 삼전 검색 결과 목록이 열리게 함
    linkUrl: 'http://www.samchun.com/kr/sub/product/list.asp?s_gijajae=&s_keyword={q}&s_keyword2=&s_opt1=&s_opt2=',
    itemLink: 'search' },
  // 대정: 검색 양식(POST)을 직접 보냄. 한 페이지 10건씩, 최대 5페이지. 안 되면 화면 열어 읽기
  { id: 'daejung', name: '대정화금',       mode: 'post', pages: 5, pageParam: 'page',
    url: 'https://www.daejungchem.co.kr/02_product/search/?',
    body: 'S_KINDS2=&cNav=1&strOpt=LotNo&S_STR1={q}',
    renderUrl: 'https://www.daejungchem.co.kr/02_product/search/?search_value={q}',
    linkUrl: 'https://www.daejungchem.co.kr/02_product/search/?search_value={q}' },
  // 덕산: 여러 회사 제품을 함께 팜. 시그마·세진(TCI)을 직접 검색할 때는 그 브랜드 제품을 덕산 결과에서 뺌
  { id: 'duksan',  name: '덕산',           mode: 'auto',
    excludeIfPicked: { sigma: 'sigma|aldrich|-SI$', sejin: '^TCI$|-TC$' },
    url: 'https://duksan.kr/products/prd_search.php?keyword={q}' },
  { id: 'sejin',   name: '세진씨아이',     mode: 'auto',
    url: 'https://www.sejinci.co.kr/productsearch/?keyword={q}' },
  // 시그마: 직접 요청은 막혀서(Access Denied) 처음부터 실제 탭으로 열고, '가격 보기'를 눌러 가격을 펼친 뒤 읽음
  { id: 'sigma',   name: '시그마알드리치', mode: 'render', tabOnly: true, clickText: '가격 보기', priceRows: true, dropNoSize: true, parser: 'sigma',
    url: 'https://www.sigmaaldrich.com/KR/ko/search/{q}?focus=products&page=1&perpage=30&sort=relevance&term={q}&type=product' },
  { id: 'bld',     name: 'BLD',            mode:'render', tabOnly:true, casOnly: true,
    url: 'https://www.bldpharm.com/products/{q}.html' }
];

window.SETTINGS = {
  usdKrw: 1400,
  // 브랜드 약어 → 표시 이름
  brandAlias: { SAM: '삼전순약', KAN: 'Kanto (칸토)', KANTO: 'Kanto (칸토)', JUN: 'Junsei (준세이)', JUNSEI: 'Junsei (준세이)', 'D.J': '대정화금', DJ: '대정화금', DAEJUNG: '대정화금', AC: 'Acros', AL: 'Alfa Aesar' },
  // 판매처 자체 브랜드 — 브랜드가 이 중 하나면 판매처 이름만 한 번 표시
  ownBrands: {
    samchun: ['SAM', '삼전순약', 'Samchun'],
    daejung: ['D.J', 'DJ', 'DAEJUNG', '대정화금'],
    duksan: ['DSP', 'DS', '덕산', 'DUKSAN'],
    sejin: ['TCI'],
    sigma: ['Sigma-Aldrich', 'Aldrich', 'Sigma', 'Merck', 'Supelco', 'Millipore', 'SAFC', 'Fluka', 'Sial']
  },
  structMax: 200,        // 구조 검색에서 PubChem에서 가져올 최대 후보 수 (분자량 순으로 정렬)
  structPage: 24,        // 구조 검색 후보를 한 번에 보여줄 개수 ('더 보기'로 이어서)          // 달러 가격을 원화로 환산할 때 쓰는 환율 (정렬·단가용)
  renderWaitMs: 15000,   // 'render' 방식에서 결과가 뜨길 기다리는 최대 시간
  fetchTimeoutMs: 20000, // 사이트 응답을 기다리는 최대 시간
  tabFallback: true,     // 숨은 칸으로 못 읽으면 백그라운드 탭을 잠깐 열어 읽기 (false면 안 함)
  // 제품번호 끝 글자 → 제조사 (덕산처럼 여러 회사 제품을 함께 파는 곳용)
  // 제품명에서 지울 문구 (정규식)
  nameStrip: ['맞춤\\s*주문\\s*요청\\s*하기', '기존과\\s*동일한[^,]*', '로그인\\s*에서\\s*가격을\\s*확인\\s*하세요\\.?', '\\(?\\s*온라인\\s*판매\\s*금지\\s*품목[^)]*\\)?', '_?\\s*택배\\s*불가'],
  // 이 말이 이름에 들어간 제품(혼합물·표준용액)은 결과에서 뺌 (정규식, 빈칸 '' 이면 빼지 않음)
  excludeName: '\\bmix(ture)?\\b|\\bstandards?\\b|\\bsolution\\b|\\bsoln\\b|[µμu]g\\s*/\\s*m[lL]|mg\\s*/\\s*m[lL]\\s*in|\\bin\\s+(methanol|water|acetonitrile|hexane|dichloromethane|acetone)\\b|표준\\s*(용액|물질)|혼합',
  // 비교표 줄 순서 (업체 id. 덕산은 duksan-own=자체 제품, duksan-import=수입품)
  rowOrder: ['samchun', 'daejung', 'duksan-own', 'sejin', 'sigma', 'duksan-import', 'bld'],
  brandSuffix: { AC: 'Acros', SI: 'Sigma-Aldrich', TC: 'TCI', AL: 'Alfa Aesar' }
};
