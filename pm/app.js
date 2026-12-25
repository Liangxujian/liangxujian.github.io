/* ============================================================
   98 选择题 · 刷题工具
   纯前端实现：章节选择 → 逐题作答 → 解析 / 答题卡 / 计时 / 记录
   ============================================================ */
(function () {
  'use strict';

  var CHAPTERS = [];
  var SOURCE_MD = 'data/questions.txt';
  var SOURCE_DAILY = 'data/daily.txt';
  var LS_KEY = 'pm98_records_v1';
  var FAV_KEY = 'pm98_favs_v1';
  var ANS_KEY = 'pm98_answers_v1';
  var THEME_KEY = 'pm98-theme';
  var BLANK_SPLIT_RE = /（\s*）|\(\s*\)/;

  /* ---------------- 状态 ---------------- */
  var state = {
    chapter: null,
    index: 0,
    picks: {},     // 选择题已选未提交：题序 -> 选项
    fillPicks: {}, // 填空题已填未提交：题序 -> [空1, 空2, ...]
    results: {},   // 已提交：题序 -> {choice|given, correct}
    elapsed: 0,    // 毫秒
    finished: false,
    mode: 'exam',  // exam：正常做题 / review：只读回看
    reviewHasMine: false, // 回看时是否回放了上一次的真实作答
    reviewMine: null,     // 上一次的逐题作答 { 题序: result }
    solo: null            // 从收藏夹进来只练一道题：{index, from}，不写章节记录
  };

  var records = loadRecords();
  var favs = loadFavs();
  var answers = loadAnswers();

  /* ---------------- DOM ---------------- */
  var el = {
    viewHome: document.getElementById('viewHome'),
    viewFav: document.getElementById('viewFav'),
    viewQuiz: document.getElementById('viewQuiz'),
    homeStats: document.getElementById('homeStats'),
    chapterGroups: document.getElementById('chapterGroups'),
    favEntry: document.getElementById('favEntry'),
    favEntryCount: document.getElementById('favEntryCount'),
    favEntrySub: document.getElementById('favEntrySub'),
    favList: document.getElementById('favList'),
    favTitleCount: document.getElementById('favTitleCount'),
    btnFavBack: document.getElementById('btnFavBack'),
    btnFavClear: document.getElementById('btnFavClear'),
    btnFav: document.getElementById('btnFav'),
    favBtnLabel: document.getElementById('favBtnLabel'),
    quizChapter: document.getElementById('quizChapter'),
    headBar: document.getElementById('headBar'),
    cardBadge: document.getElementById('cardBadge'),
    btnBack: document.getElementById('btnBack'),
    btnCard: document.getElementById('btnCard'),
    qScroll: document.getElementById('qScroll'),
    qNo: document.getElementById('qNo'),
    qStars: document.getElementById('qStars'),
    qTag: document.getElementById('qTag'),
    qStem: document.getElementById('qStem'),
    qOptions: document.getElementById('qOptions'),
    explain: document.getElementById('explain'),
    explainBody: document.getElementById('explainBody'),
    timer: document.getElementById('timer'),
    timerText: document.getElementById('timerText'),
    timerFlag: document.getElementById('timerFlag'),
    reviewNote: document.getElementById('reviewNote'),
    btnPrev: document.getElementById('btnPrev'),
    btnNext: document.getElementById('btnNext'),
    btnSubmit: document.getElementById('btnSubmit'),
    modalCard: document.getElementById('modalCard'),
    modalConfirm: document.getElementById('modalConfirm'),
    modalResult: document.getElementById('modalResult'),
    cardStats: document.getElementById('cardStats'),
    cardGrid: document.getElementById('cardGrid'),
    btnStay: document.getElementById('btnStay'),
    btnLeave: document.getElementById('btnLeave'),
    resultPct: document.getElementById('resultPct'),
    resultTitle: document.getElementById('resultTitle'),
    resultSub: document.getElementById('resultSub'),
    ringFg: document.getElementById('ringFg'),
    btnExport: document.getElementById('btnExport'),
    btnImport: document.getElementById('btnImport'),
    importFile: document.getElementById('importFile'),
    modalImport: document.getElementById('modalImport'),
    importInfo: document.getElementById('importInfo'),
    btnImportOk: document.getElementById('btnImportOk'),
    btnImportCancel: document.getElementById('btnImportCancel'),
    toast: document.getElementById('toast')
  };

  var modals = { card: el.modalCard, confirm: el.modalConfirm, result: el.modalResult, import: el.modalImport };

  /* ============================================================
     工具函数
     ============================================================ */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function pct(x) { return Math.round((x || 0) * 100) + '%'; }

  /* 正确率统一成 0~1：早期/外部备份里可能存的是 0~100 的百分数，别算出 5000% 这种鬼数字 */
  function normAcc(x) {
    var n = Number(x);
    if (!isFinite(n) || n <= 0) return 0;
    if (n > 1.5) n = n / 100;
    return Math.min(1, n);
  }

  /* 时间统一成时间戳：备份里可能是 "2026-12-01 10:00" 这样的字符串 */
  function normAt(x) {
    if (typeof x === 'number' && isFinite(x)) return x;
    var t = Date.parse(String(x == null ? '' : x).replace(/-/g, '/').trim());
    return isFinite(t) ? t : 0;
  }

  function fmtClock(ms) {
    var s = Math.floor(ms / 1000);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var ss = s % 60;
    return h > 0 ? h + ':' + pad(m) + ':' + pad(ss) : pad(m) + ':' + pad(ss);
  }

  function fmtDate(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    var sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return '今天 ' + hm;
    var y = new Date(now.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return '昨天 ' + hm;
    var md = pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    if (d.getFullYear() !== now.getFullYear()) md = d.getFullYear() + '-' + md;
    return md + ' ' + hm;
  }

  /* ---------------- 本地记录 ---------------- */

  function loadRecords() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return (obj && typeof obj === 'object') ? obj : {};
    } catch (e) { return {}; }
  }

  function saveRecord(id, rec) {
    records[id] = rec;
    try { localStorage.setItem(LS_KEY, JSON.stringify(records)); } catch (e) { /* 忽略隐私模式下的写入失败 */ }
  }

  /* ---------------- 深浅色主题 ---------------- */

  function isDark() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }

  /* 站点在 .float_btns 里自带一个 #todark（切的是 body.darkmode）。
     本站点这套是 pm 自己的 data-theme，所以把它按同款 .todark 节点换掉：
     样式、位置（右下悬浮）、hover 全沿用分类/标签页那一套，只把点击接到本页主题上。 */
  function mountThemeBtn() {
    if (el.btnTheme) return;
    var wrap = document.querySelector('.float_btns');
    /* .float_btns 在 </main> 之后，比 app.js 晚解析，没拿到就等 DOM 就绪再挂 */
    if (!wrap) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountThemeBtn);
      return;
    }
    var old = document.getElementById('todark');
    if (old) old.style.display = 'none';
    var b = document.createElement('div');
    b.className = 'todark';
    b.id = 'pmThemeBtn';
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '0');
    b.addEventListener('click', function () { toggleTheme(); });
    b.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
        ev.preventDefault();
        toggleTheme();
      }
    });
    wrap.appendChild(b);
    el.btnTheme = b;
    renderThemeBtn();
  }

  function renderThemeBtn() {
    if (!el.btnTheme) return;
    var dark = isDark();
    var tip = dark ? '切到浅色（T）' : '切到深色（T）';
    el.btnTheme.innerHTML = dark ? '<i class="ri-sun-line"></i>' : '<i class="ri-moon-line"></i>';
    el.btnTheme.title = tip;
    el.btnTheme.setAttribute('aria-label', tip);
    el.btnTheme.setAttribute('aria-pressed', dark ? 'true' : 'false');
  }

  function setTheme(dark) {
    if (dark) document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.setAttribute('data-theme', 'light');
    try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch (e) { /* 忽略隐私模式下的写入失败 */ }
    renderThemeBtn();
  }

  function toggleTheme() {
    setTheme(!isDark());
    toast(isDark() ? '已切到深色' : '已切到浅色');
  }

  /* ---------------- 收藏（本地存储，按 章节 id + 题序 记） ---------------- */

  function loadFavs() {
    try {
      var raw = localStorage.getItem(FAV_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return (obj && typeof obj === 'object') ? obj : {};
    } catch (e) { return {}; }
  }

  function persistFavs() {
    try { localStorage.setItem(FAV_KEY, JSON.stringify(favs)); } catch (e) { /* 同上 */ }
  }

  /* ---------------- 逐题作答（交卷时整体存一份，供「回看答题」回放） ---------------- */

  function loadAnswers() {
    try {
      var raw = localStorage.getItem(ANS_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return (obj && typeof obj === 'object') ? obj : {};
    } catch (e) { return {}; }
  }

  function persistAnswers() {
    try { localStorage.setItem(ANS_KEY, JSON.stringify(answers)); } catch (e) { /* 同上 */ }
  }

  function qKey(ch, i) { return ch.id + '#' + i; }

  function favTotal() { return Object.keys(favs).length; }

  function isFav(ch, i) { return !!favs[qKey(ch, i)]; }

  function setFav(ch, i, on) {
    if (on) { favs[qKey(ch, i)] = { at: Date.now() }; }
    else { delete favs[qKey(ch, i)]; }
    persistFavs();
  }

  function findChapter(id) {
    for (var k = 0; k < CHAPTERS.length; k++) {
      if (CHAPTERS[k].id === id) return CHAPTERS[k];
    }
    return null;
  }

  /* ---------------- 进度导出 / 导入（纯本地 JSON，做题记录 + 逐题作答 + 收藏夹） ---------------- */

  var pendingImport = null;

  function stampNow() {
    var d = new Date();
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
  }

  function countKeys(o) { return o && typeof o === 'object' ? Object.keys(o).length : 0; }

  function exportProgress() {
    var payload = {
      app: 'pm98',
      v: 1,
      at: Date.now(),
      counts: {
        chapters: countKeys(records),
        answers: countKeys(answers),
        favs: countKeys(favs)
      },
      records: records,
      answers: answers,
      favs: favs
    };
    var text = JSON.stringify(payload, null, 2);
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'pm98-progress-' + stampNow() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    toast('已导出 ' + payload.counts.chapters + ' 章记录 · ' + payload.counts.favs + ' 题收藏');
  }

  function pickImportFile() {
    if (!el.importFile) return;
    el.importFile.value = '';
    el.importFile.click();
  }

  function readImportFile(file) {
    if (!file) return;
    var fr = new FileReader();
    fr.onload = function () {
      /* 有些编辑器/下载会带 BOM，先去掉再解析 */
      var text = String(fr.result || '').replace(/^\uFEFF/, '').trim();
      var data = null;
      try { data = JSON.parse(text); } catch (e) { data = null; }
      if (!data || typeof data !== 'object') { toast('这个文件不是有效的备份 JSON（内容不是 JSON 格式）', 3200); return; }
      var has = (data.records && typeof data.records === 'object') ||
        (data.answers && typeof data.answers === 'object') ||
        (data.favs && typeof data.favs === 'object');
      if (!has) { toast('文件里没有可导入的进度（缺 records / answers / favs）', 3200); return; }

      pendingImport = data;
      var nr = countKeys(data.records);
      var na = countKeys(data.answers);
      var nf = countKeys(data.favs);
      var lost = importMissing(data);
      el.importInfo.innerHTML =
        '这份备份里有 <b>' + nr + '</b> 章做题记录、<b>' + na + '</b> 章逐题作答、<b>' + nf + '</b> 题收藏。' +
        '<br>导入会按章节覆盖：备份里有的章节替换当前记录，备份里没有的保持不动。' +
        (lost ? '<br><b>注意：</b>其中 ' + lost + ' 项在当前题库里找不到对应章节（可能来自旧版题库），会跳过。' : '');
      openModal('import');
    };
    fr.onerror = function () { toast('读取文件失败，换一个再试', 3200); };
    fr.readAsText(file);
  }

  /* 备份里有多少章/多少收藏在当前题库中已找不到（用于导入前提示、导入后核对） */
  function countMissingOf(keys) {
    var miss = 0;
    keys.forEach(function (key) {
      var cut = key.lastIndexOf('#');
      var ch = cut > 0 ? findChapter(key.slice(0, cut)) : findChapter(key);
      if (!ch) { miss++; return; }
      if (cut > 0) {
        var idx = Number(key.slice(cut + 1));
        if (!ch.questions || !ch.questions[idx]) miss++;
      }
    });
    return miss;
  }
  function importMissing(data) {
    var miss = 0;
    if (data.records) miss += countMissingOf(Object.keys(data.records));
    if (data.answers) miss += countMissingOf(Object.keys(data.answers));
    if (data.favs) miss += countMissingOf(Object.keys(data.favs));
    return miss;
  }

  function applyImport() {
    if (!pendingImport) return;
    var p = pendingImport;
    var got = { rec: 0, ans: 0, fav: 0, skip: 0 };

    if (p.records && typeof p.records === 'object') {
      Object.keys(p.records).forEach(function (k) {
        if (!findChapter(k)) { got.skip++; return; }
        var r = p.records[k] || {};
        records[k] = {
          at: normAt(r.at) || Date.now(),
          accuracy: normAcc(r.accuracy),
          correct: Number(r.correct) || 0,
          total: Number(r.total) || 0,
          duration: Number(r.duration) || 0
        };
        got.rec++;
      });
      try { localStorage.setItem(LS_KEY, JSON.stringify(records)); } catch (e) { /* 忽略写入失败 */ }
    }
    if (p.answers && typeof p.answers === 'object') {
      Object.keys(p.answers).forEach(function (k) {
        if (!findChapter(k)) { got.skip++; return; }
        answers[k] = p.answers[k];
        got.ans++;
      });
      persistAnswers();
    }
    if (p.favs && typeof p.favs === 'object') {
      Object.keys(p.favs).forEach(function (k) {
        var cut = k.lastIndexOf('#');
        var ch = cut > 0 ? findChapter(k.slice(0, cut)) : null;
        if (!ch || !ch.questions || !ch.questions[Number(k.slice(cut + 1))]) { got.skip++; return; }
        favs[k] = p.favs[k];
        got.fav++;
      });
      persistFavs();
    }
    pendingImport = null;
    closeModal('import');
    renderHome();

    var parts = [];
    if (got.rec) parts.push(got.rec + ' 章记录');
    if (got.ans) parts.push(got.ans + ' 章逐题作答');
    if (got.fav) parts.push(got.fav + ' 题收藏');
    var skipped = got.skip ? '，' + got.skip + ' 项章节已失效跳过' : '';
    if (!parts.length) {
      toast('备份里的章节在当前题库里都找不到，可能来自旧版题库，无法导入', 4200);
      return;
    }
    toast('已导入 ' + parts.join(' · ') + skipped, 3200);
  }

  /* 题库改动后可能有失效的收藏（章节/题号不存在），启动时清掉 */
  function pruneFavs() {
    var changed = false;
    Object.keys(favs).forEach(function (key) {
      var cut = key.lastIndexOf('#');
      var ch = cut > 0 ? findChapter(key.slice(0, cut)) : null;
      var idx = cut > 0 ? Number(key.slice(cut + 1)) : -1;
      if (!ch || !ch.questions || !ch.questions[idx]) { delete favs[key]; changed = true; }
    });
    if (changed) persistFavs();
  }

  /* 收藏项 -> {key, ch, index, q, at}，按收藏时间正序：早收的在前，最新收的排在末尾 */
  function favEntries() {
    var out = [];
    Object.keys(favs).forEach(function (key) {
      var cut = key.lastIndexOf('#');
      if (cut < 1) return;
      var ch = findChapter(key.slice(0, cut));
      var idx = Number(key.slice(cut + 1));
      if (!ch || !ch.questions || !ch.questions[idx]) return;
      out.push({ key: key, ch: ch, index: idx, q: ch.questions[idx], at: Number(favs[key] && favs[key].at) || 0 });
    });
    out.sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    return out;
  }

  function renderFavBtn() {
    if (!el.btnFav) return;
    var on = !!state.chapter && isFav(state.chapter, state.index);
    el.btnFav.classList.toggle('on', on);
    el.btnFav.setAttribute('aria-pressed', on ? 'true' : 'false');
    el.btnFav.title = (on ? '取消收藏' : '收藏本题') + '（F）';
    el.favBtnLabel.textContent = on ? '已收藏' : '收藏';
  }

  function toggleFav() {
    var ch = state.chapter;
    if (!ch) return;
    var i = state.index;
    var on = !isFav(ch, i);
    setFav(ch, i, on);
    renderFavBtn();
    toast(on ? '已收藏，可在首页收藏夹回看' : '已取消收藏');
  }

  var toastTimer = null;
  function toast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    requestAnimationFrame(function () { el.toast.classList.add('show'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.toast.classList.remove('show');
      setTimeout(function () { el.toast.hidden = true; }, 220);
    }, ms || 1700);
  }

  /* 切视图时把上一条提示清掉，否则在收藏夹里说的话会飘到别的页面上 */
  function hideToast() {
    clearTimeout(toastTimer);
    toastTimer = null;
    el.toast.classList.remove('show');
    el.toast.hidden = true;
  }

  /* ============================================================
     轻量 Markdown 渲染
     ============================================================ */

  /* 题库里的图片写的是站点根路径（/assets/...）。页面本身在 /pm/ 下，
     转成相对路径，这样无论部署在域名根目录还是子目录都能取到图 */
  function resolveSrc(src) {
    var s = String(src || '').trim();
    if (!s) return s;
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;   /* http: data: 等 */
    if (s.indexOf('//') === 0) return s;            /* 协议相对 */
    if (s.charAt(0) === '/') return '../' + s.replace(/^\/+/, '');
    return s;
  }

  function inlineMd(raw) {
    var s = esc(raw);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, src) {
      return '<img src="' + resolveSrc(src) + '" alt="' + alt + '" loading="lazy">';
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, t, href) {
      return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + t + '</a>';
    });
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    return s;
  }

  /* 架构图 / 表格截图在手机上偏小，点一下全屏看 */
  function openZoom(src, alt) {
    if (!src) return;
    var box = document.getElementById('pmZoom');
    if (!box) {
      box = document.createElement('div');
      box.id = 'pmZoom';
      box.className = 'pm-zoom';
      box.innerHTML = '<img alt=""><span class="pm-zoom-hint">点图片放大 · 点空白处关闭</span>';
      document.getElementById('pmApp').appendChild(box);
      /* 拖动查看细节时不要误触关闭 */
      box.addEventListener('pointerdown', function (e) {
        box.setAttribute('data-x', e.clientX);
        box.setAttribute('data-y', e.clientY);
      });
      box.addEventListener('click', function (e) {
        var dx = Math.abs(e.clientX - (parseFloat(box.getAttribute('data-x')) || 0));
        var dy = Math.abs(e.clientY - (parseFloat(box.getAttribute('data-y')) || 0));
        if (dx > 8 || dy > 8) return;
        if (e.target.tagName === 'IMG') {
          box.classList.toggle('zoomed');
          box.scrollTop = 0;
          box.scrollLeft = 0;
          return;
        }
        box.classList.remove('open');
        box.classList.remove('zoomed');
      });
    }
    var im = box.querySelector('img');
    im.src = src;
    im.alt = alt || '';
    box.classList.remove('zoomed');
    box.classList.add('open');
    box.scrollTop = 0;
    box.scrollLeft = 0;
  }

  function bindZoom(root) {
    if (!root) return;
    var imgs = root.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      (function (im) {
        if (im.getAttribute('data-zoom') === '1') return;
        im.setAttribute('data-zoom', '1');
        im.className = (im.className ? im.className + ' ' : '') + 'zoomable';
        im.title = '点击放大';
        im.addEventListener('click', function () {
          openZoom(im.getAttribute('src'), im.getAttribute('alt'));
        });
      })(imgs[i]);
    }
  }

  function isTableSep(line) {
    return line != null && /^[\s|:-]+$/.test(line) && line.indexOf('-') > -1;
  }

  function renderTable(rows) {
    function cells(row) {
      var t = row.trim().replace(/^\|/, '').replace(/\|$/, '');
      return t.split('|').map(function (c) { return c.trim(); });
    }
    var head = cells(rows[0]);
    var body = rows.slice(2).map(cells);
    var html = '<div class="md-table"><table><thead><tr>';
    head.forEach(function (c) { html += '<th>' + inlineMd(c) + '</th>'; });
    html += '</tr></thead><tbody>';
    body.forEach(function (r) {
      html += '<tr>' + r.map(function (c) { return '<td>' + inlineMd(c) + '</td>'; }).join('') + '</tr>';
    });
    return html + '</tbody></table></div>';
  }

  function mdToHtml(src) {
    if (!src) return '';
    var lines = String(src).replace(/\r/g, '').split('\n');
    var out = [];
    var i = 0;

    function blank(l) { return !l || !l.trim(); }

    function listRe(l) { return /^\s*[-*+]\s+/.test(l); }
    function ordRe(l) { return /^\s*\d+[.、)]\s+/.test(l); }

    while (i < lines.length) {
      var line = lines[i];

      if (blank(line)) { i++; continue; }

      /* 表格 */
      if (/^\s*\|/.test(line) && isTableSep(lines[i + 1])) {
        var rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(lines[i]); i++; }
        out.push(renderTable(rows));
        continue;
      }

      /* 标题 */
      var h = line.match(/^#{1,6}\s+(.*)$/);
      if (h) {
        out.push('<p><strong>' + inlineMd(h[1]) + '</strong></p>');
        i++;
        continue;
      }

      /* 列表 */
      if (listRe(line) || ordRe(line)) {
        var ordered = ordRe(line) && !listRe(line);
        var items = [];
        while (i < lines.length) {
          var l = lines[i];
          if (blank(l)) break;
          var m = ordered ? l.match(/^\s*\d+[.、)]\s+(.*)$/) : l.match(/^\s*[-*+]\s+(.*)$/);
          if (!m) break;
          items.push(m[1]);
          i++;
        }
        var tag = ordered ? 'ol' : 'ul';
        out.push('<' + tag + '>' + items.map(function (t) {
          return '<li>' + inlineMd(t) + '</li>';
        }).join('') + '</' + tag + '>');
        continue;
      }

      /* 段落：连续非空行，按换行保留 */
      var para = [];
      while (i < lines.length) {
        var cur = lines[i];
        if (blank(cur)) break;
        if (/^\s*\|/.test(cur) && isTableSep(lines[i + 1])) break;
        if (listRe(cur) || ordRe(cur)) break;
        if (/^#{1,6}\s+/.test(cur)) break;
        para.push(cur);
        i++;
      }
      if (para.length) {
        out.push('<p>' + para.map(inlineMd).join('<br>') + '</p>');
      } else {
        i++;
      }
    }
    return out.join('');
  }

  /* ============================================================
     章节选择
     ============================================================ */

  function renderHome() {
    var totalQ = CHAPTERS.reduce(function (s, c) { return s + c.questions.length; }, 0);
    var dayList = CHAPTERS.filter(function (c) { return c.kind === 'day'; });
    var chapterList = CHAPTERS.filter(function (c) { return c.group !== 'daily' && c.kind !== 'day'; });
    var practiced = CHAPTERS.filter(function (c) { return records[c.id]; });
    var dayDone = dayList.filter(function (c) { return records[c.id]; }).length;
    var avg = 0;
    if (practiced.length) {
      avg = practiced.reduce(function (s, c) {
        var a = normAcc(records[c.id].accuracy);
        return s + a;
      }, 0) / practiced.length;
    }

    el.homeStats.innerHTML = [
      dayList.length ? '<span class="stat-chip">每日一练 <b>' + dayDone + '</b> / ' + dayList.length + ' 天</span>' : '',
      '<span class="stat-chip">章节 <b>' + chapterList.length + '</b></span>',
      '<span class="stat-chip">题目 <b>' + totalQ + '</b></span>',
      practiced.length ? '<span class="stat-chip">平均正确率 <b>' + pct(avg) + '</b></span>' : ''
    ].join('');

    renderFavEntry();

    var groups = [
      { key: 'day', label: '每日一练', desc: '按日期升序 · 选择题 + 填空题', list: dayList },
      { key: 'chapter', label: '章节与套题', desc: '', list: chapterList }
    ];

    var html = '';
    groups.forEach(function (g) {
      if (!g.list.length) return;
      html += '<section class="group group-' + g.key + '">' +
        '<h2 class="group-title">' + g.label + ' · ' + g.list.length +
          (g.desc ? '<span class="group-desc">' + g.desc + '</span>' : '') +
        '</h2>' +
        (g.key === 'day' ? renderDayMonths(g.list) : '<div class="chapter-grid">' + g.list.map(chapterCard).join('') + '</div>') +
        '</section>';
    });
    el.chapterGroups.innerHTML = html;
  }

  /* 按月分块：默认全部展开，点月份标题整块收起/展开（当前会话内记住状态） */
  var monthOpen = {};

  function renderDayMonths(list) {
    var months = [], index = {};
    list.forEach(function (c) {
      var key = String(c.date || '').slice(0, 7);
      if (!index[key]) { index[key] = { key: key, list: [] }; months.push(index[key]); }
      index[key].list.push(c);
    });
    return months.map(function (m) {
      var open = monthOpen[m.key] !== false;
      return '<div class="month-block' + (open ? '' : ' is-collapsed') + '" data-month="' + m.key + '">' +
        '<button class="month-title" type="button" aria-expanded="' + (open ? 'true' : 'false') + '"' +
          ' aria-controls="month-' + m.key + '">' +
          '<svg class="mt-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>' +
          '<span class="mt-text">' + m.key + ' · ' + m.list.length + ' 天</span>' +
        '</button>' +
        '<div class="month-body" id="month-' + m.key + '">' +
          '<div class="chapter-grid">' + m.list.map(chapterCard).join('') + '</div>' +
        '</div>' +
        '</div>';
    }).join('');
  }

  function chapterCard(c) {
    var rec = records[c.id];
    var acc = rec ? normAcc(rec.accuracy) : 0;
    var low = !!rec && acc < 0.6;
    var isDay = c.kind === 'day';
    var fillCount = isDay ? c.questions.filter(function (q) { return q.type === 'fill'; }).length : 0;
    return '<button class="chapter-card' + (low ? ' low' : '') + (isDay ? ' day-card' : '') +
      (rec ? ' has-rec' : '') + '" type="button" data-id="' + c.id + '">' +
      '<span class="cc-head">' +
        '<span class="cc-name">' + esc(c.title) + '</span>' +
        (isDay ? '' : '<span class="cc-count">' + c.questions.length + ' 题</span>') +
      '</span>' +
      (isDay
        ? '<span class="cc-sub">' + (c.tag
            ? esc(c.tag) + ' · ' + c.questions.length + ' 题'
            : c.questions.length + ' 题 · 选择 ' + (c.questions.length - fillCount) + ' · 填空 ' + fillCount) + '</span>'
        : (c.sub ? '<span class="cc-sub">' + esc(c.sub) + '</span>' : '')) +
      '<span class="cc-meta">' +
        '<span class="cc-time">' + (rec ? '<span class="cc-when">上次 </span>' + (fmtDate(normAt(rec.at)) || '—') : '尚未练习') + '</span>' +
        (rec
          ? '<span class="cc-acc' + (low ? ' low' : '') + '">' + pct(acc) + '</span>'
          : '<span class="cc-acc none">—</span>') +
      '</span>' +
      '<span class="cc-bar"><i class="' + (low ? 'low' : '') + '" style="width:' + Math.round(acc * 100) + '%"></i></span>' +
      (low ? '<span class="cc-warn">正确率偏低，建议重做</span>' : '') +
      (rec
        ? '<span class="cc-choices">' +
            '<span class="cc-choice" role="button" tabindex="0" data-act="review">回看答题</span>' +
            '<span class="cc-choice primary" role="button" tabindex="0" data-act="redo">重新答题</span>' +
          '</span>'
        : '') +
      '</button>';
  }

  /* 已做过的章节：点一下不直接进，先在卡片上虚化铺出两个选项 */
  function clearChoosing() {
    var open = document.querySelectorAll('#pmApp .chapter-card.is-choosing');
    for (var i = 0; i < open.length; i++) open[i].classList.remove('is-choosing');
  }

  /* ============================================================
     收藏夹
     ============================================================ */

  function renderFavEntry() {
    var n = favTotal();
    el.favEntry.classList.toggle('empty', n === 0);
    el.favEntryCount.textContent = n;
    el.favEntrySub.textContent = n
      ? '点开回看题干、正确答案与解析'
      : '在题目右上角点 ★，把想回看的题收进来';
  }

  /* 主题把滚动放在 main.content 上，window.scrollTo 对它是无效的，位置还原必须操作这一层 */
  function scrollRoot() {
    return document.querySelector('main.content') || document.scrollingElement || document.documentElement;
  }
  function scrollGet() { var r = scrollRoot(); return r ? (r.scrollTop || 0) : 0; }
  function scrollSet(y) { var r = scrollRoot(); if (r) r.scrollTop = Math.max(0, y || 0); }

  /* 从收藏夹进单题练习时记住来源卡片和滚动位置，练完返回原位 */
  var favBack = null;

  function openFavList() {
    hideToast();
    stopTimer();
    document.body.classList.remove('quiz-mode');
    el.viewHome.hidden = true;
    el.viewQuiz.hidden = true;
    el.viewFav.hidden = false;
    renderFavList();
    scrollSet(0);
    window.scrollTo(0, 0);
  }

  function closeFavList() {
    el.viewFav.hidden = true;
    el.viewHome.hidden = false;
    renderHome();
    scrollSet(0);
    window.scrollTo(0, 0);
  }

  /* 单题练习结束回到收藏夹：不整表重渲染，保住滚动位置，并把刚练过的那张卡高亮一下 */
  function returnToFav() {
    hideToast();
    var back = favBack;
    favBack = null;

    stopTimer();
    state.chapter = null;
    state.finished = false;
    state.mode = 'exam';
    state.solo = null;
    el.btnCard.hidden = false;
    el.btnPrev.hidden = false;
    el.btnNext.hidden = false;
    document.body.classList.remove('quiz-mode');
    document.body.classList.remove('review-mode');
    document.body.classList.remove('solo-mode');
    el.timer.hidden = false;
    el.reviewNote.hidden = true;
    el.viewQuiz.hidden = true;
    el.viewHome.hidden = true;
    el.viewFav.hidden = false;
    closeAllModals();
    renderHome();

    var alive = back && back.key && favs[back.key] && findChapter(String(back.key).split('#')[0]);
    if (!alive) {
      /* 练题时把这道题取消收藏了：列表变了，只能重排，位置按原值尽量靠近 */
      renderFavList();
      scrollSet(back ? back.y : 0);
      requestAnimationFrame(function () { scrollSet(back ? back.y : 0); });
      return;
    }

    /* 高亮同步加上，不放进 rAF：后台标签页里 rAF 可能长时间不触发，高亮就丢了 */
    var card = el.favList.querySelector('.fav-item[data-key="' + back.key + '"]');
    if (card) {
      if (card.__flashTimer) clearTimeout(card.__flashTimer);
      card.classList.add('just-practiced');
      card.__flashTimer = setTimeout(function () {
        card.classList.remove('just-practiced');
        card.__flashTimer = null;
      }, 1500);
    }
    scrollSet(back.y);
    requestAnimationFrame(function () { scrollSet(back.y); });
  }

  function renderFavList() {
    var list = favEntries();
    el.favTitleCount.textContent = list.length ? list.length + ' 题' : '';
    el.btnFavClear.hidden = !list.length;
    el.btnFavClear.classList.remove('armed');
    el.btnFavClear.textContent = '清空收藏';

    if (!list.length) {
      el.favList.innerHTML =
        '<div class="fav-empty">' +
          '<span class="fe-star" aria-hidden="true">★</span>' +
          '<h3>还没有收藏的题目</h3>' +
          '<p>做题时点题干右上角的 ★（或按 F 键），题目会收进这里。收藏夹直接给出题干、正确选项和完整解析，方便快速回看。</p>' +
        '</div>';
      return;
    }

    el.favList.innerHTML = list.map(favCard).join('');
    bindZoom(el.favList);
  }

  function favCard(e) {
    var ch = e.ch, q = e.q, i = e.index;
    var isFill = q.type === 'fill';
    var srcLabel = ch.kind === 'day'
      ? (ch.title + (ch.tag ? ' · ' + ch.tag : ''))
      : ch.title;

    var stem = isFill ? fillStemHtml(q) : mdToHtml(q.stem);
    var body = isFill ? blankAnswerChips(q) : favOptions(q);
    var explain = q.explain ? mdToHtml(q.explain) : '<p class="muted">本题暂无解析。</p>';
    if (isFill && q.answerText) {
      explain = '<div class="fi-ans-text"><strong>原题答案</strong>' + inlineBlock(q.answerText) + '</div>' + explain;
    }

    return '<article class="fav-item" data-key="' + esc(e.key) + '">' +
      '<div class="fi-head">' +
        '<span class="fi-src">' + esc(srcLabel) + '</span>' +
        '<span class="fi-no">第 ' + (i + 1) + ' 题</span>' +
        '<button class="fi-del" type="button" data-fav-del="' + esc(e.key) + '" title="取消收藏">' +
          '<span class="fi-star" aria-hidden="true">★</span><em class="fi-del-tx">取消收藏</em>' +
        '</button>' +
      '</div>' +
      '<div class="fi-stem md">' + stem + '</div>' +
      body +
      '<div class="fi-expl"><div class="explain-title">解析</div><div class="md">' + explain + '</div></div>' +
      '<button class="fi-go" type="button" data-go-ch="' + esc(ch.id) + '" data-go-idx="' + i + '">只练这道题 →</button>' +
      '</article>';
  }

  /* 填空题干：把空括号换成虚线空位 */
  function fillStemHtml(q) {
    var segs = String(q.stem).split(BLANK_SPLIT_RE);
    var html = '';
    segs.forEach(function (seg, k) {
      if (seg) html += inlineBlock(seg);
      if (k < segs.length - 1) html += '<span class="fi-blank"></span>';
    });
    return '<div class="fill-stem fi-fill-stem">' + html + '</div>';
  }

  function blankAnswerChips(q) {
    return '<div class="fi-blanks">' + q.blanks.map(function (b, k) {
      return '<span class="fi-chip"><i>' + (k + 1) + '</i>' + esc(b) + '</span>';
    }).join('') + '</div>';
  }

  /* 选择题：正确项绿底打勾，其余照旧列出 */
  function favOptions(q) {
    return '<div class="fi-opts">' + q.options.map(function (o) {
      var ok = o.key === q.answer;
      return '<div class="fi-opt' + (ok ? ' ok' : '') + '">' +
        '<span class="fi-opt-mark">' + (ok ? '✓' : '') + '</span>' +
        '<span class="fi-opt-key">' + esc(o.key) + '</span>' +
        '<span class="fi-opt-text">' + inlineMd(o.text).replace(/\n/g, '<br>') + '</span>' +
        '</div>';
    }).join('') + '</div>';
  }

  /* ============================================================
     答题流程
     ============================================================ */

  function currentQuestion() {
    return state.chapter.questions[state.index];
  }

  function doneCount() { return Object.keys(state.results).length; }

  function startChapter(id, mode, soloIdx, from) {
    hideToast();
    var ch = findChapter(id);
    if (!ch) return;

    state.mode = mode === 'review' ? 'review' : 'exam';
    state.chapter = ch;
    state.index = 0;
    state.picks = {};
    state.fillPicks = {};
    state.results = {};
    state.elapsed = 0;
    state.finished = false;
    state.reviewHasMine = false;
    state.reviewMine = null;

    /* 收藏夹里「练这道题」：只练这一道，不写章节记录、不动逐题作答 */
    state.solo = (soloIdx == null) ? null : { index: Number(soloIdx) || 0, from: from === 'fav' ? 'fav' : 'home' };
    if (state.solo) state.index = Math.max(0, Math.min(state.solo.index, ch.questions.length - 1));

    /* 回看：有上次的逐题作答就原样回放（你选的/你填的 + 对错），
       没有就退回「标准答案」只读版。两种情况都只读、不计时、不记录 */
    if (state.mode === 'review') {
      var saved = answers[ch.id];
      var mine = (saved && saved.items && typeof saved.items === 'object') ? saved.items : null;
      state.reviewMine = mine;
      state.reviewHasMine = !!(mine && Object.keys(mine).length);

      ch.questions.forEach(function (q, i) {
        if (mine && mine[i]) { state.results[i] = mine[i]; return; }
        if (q.type === 'fill') {
          var blanks = (q.blanks || []).slice();
          state.results[i] = {
            type: 'fill',
            given: blanks,
            blankOk: blanks.map(function () { return true; }),
            correct: true,
            reordered: false
          };
        } else {
          state.results[i] = { type: 'choice', choice: q.answer, correct: true };
        }
      });
    }

    closeAllModals();
    document.body.classList.add('quiz-mode');
    document.body.classList.toggle('review-mode', state.mode === 'review');
    el.viewHome.hidden = true;
    el.viewFav.hidden = true;
    el.viewQuiz.hidden = false;
    el.btnCard.hidden = !!state.solo;
    el.btnPrev.hidden = !!state.solo;
    el.btnNext.hidden = !!state.solo;
    document.body.classList.toggle('solo-mode', !!state.solo);
    var base = ch.kind === 'day' ? '每日一练 · ' + ch.title : ch.title;
    el.quizChapter.textContent = state.solo
      ? '单题练习 · ' + base + ' 第 ' + (state.index + 1) + ' 题'
      : (state.mode === 'review' ? '回看 · ' + base : base);
    el.quizChapter.title = el.quizChapter.textContent;

    renderQuestion();
    if (state.mode === 'review') {
      stopTimer();
      el.timer.hidden = true;
      el.reviewNote.hidden = false;
    } else {
      el.timer.hidden = false;
      el.reviewNote.hidden = true;
      startTimer();
    }
    el.qScroll.scrollTop = 0;
    el.headBar.style.width = '0%';
    updateProgress();
  }

  function goHome() {
    hideToast();
    stopTimer();
    state.chapter = null;
    state.finished = false;
    state.mode = 'exam';
    state.solo = null;
    el.btnCard.hidden = false;
    el.btnPrev.hidden = false;
    el.btnNext.hidden = false;
    document.body.classList.remove('quiz-mode');
    document.body.classList.remove('review-mode');
    document.body.classList.remove('solo-mode');
    el.timer.hidden = false;
    el.reviewNote.hidden = true;
    el.viewQuiz.hidden = true;
    el.viewFav.hidden = true;
    el.viewHome.hidden = false;
    closeAllModals();
    renderHome();
    scrollSet(0);
    window.scrollTo(0, 0);
  }

  function renderQuestion() {
    var ch = state.chapter;
    var i = state.index;
    var q = ch.questions[i];
    var res = state.results[i];
    var isFill = q.type === 'fill';
    var pick = res ? res.choice : state.picks[i];

    el.qNo.textContent = state.solo
      ? '第 ' + (i + 1) + ' 题 · 单题练习'
      : '第 ' + (i + 1) + ' / ' + ch.questions.length + ' 题';
    el.qStars.textContent = q.stars ? new Array(q.stars + 1).join('★') : '';
    el.qStars.title = q.stars ? '重点题' : '';

    if (q.meta) {
      el.qTag.hidden = false;
      el.qTag.textContent = q.meta;
    } else {
      el.qTag.hidden = true;
      el.qTag.textContent = '';
    }

    if (isFill) {
      renderFillStem(q, res);
      el.qOptions.innerHTML = '';
      el.qOptions.hidden = true;
    } else {
      el.qOptions.hidden = false;
      el.qStem.innerHTML = mdToHtml(q.stem);
      el.qOptions.innerHTML = q.options.map(function (o) {
        var cls = 'opt';
        var mark = '';
        var disabled = false;
        var isPick = pick === o.key;

        if (res) {
          disabled = true;
          cls += ' locked';
          if (o.key === q.answer) { cls += ' correct'; mark = '✓'; }
          else if (isPick) { cls += ' wrong'; mark = '✕'; }
          else { cls += ' muted'; }
        } else if (isPick) {
          cls += ' selected';
        }

        return '<button type="button" class="' + cls + '" data-key="' + o.key + '"' +
          (disabled ? ' disabled' : '') + '>' +
          '<span class="opt-mark">' + mark + '</span>' +
          '<span class="opt-key">' + esc(o.key) + '</span>' +
          '<span class="opt-text">' + inlineMd(o.text).replace(/\n/g, '<br>') + '</span>' +
          '</button>';
      }).join('');
    }

    bindZoom(el.qStem);
    bindZoom(el.qOptions);

    renderExplain();
    renderFavBtn();
    updateActions();
    updateProgress();
  }

  /* ---------------- 填空题 ---------------- */

  /* 题干里的空括号就是输入位，逐空塞一个文本框 */
  function renderFillStem(q, res) {
    var given = res ? (res.given || []) : (state.fillPicks[state.index] || []);
    var segs = String(q.stem).split(BLANK_SPLIT_RE);
    var html = '';

    segs.forEach(function (seg, k) {
      if (seg) html += inlineBlock(seg);
      if (k >= segs.length - 1) return;

      var val = given[k] || '';
      var ok = res && res.blankOk ? !!res.blankOk[k] : false;
      var cls = 'blank' + (res ? (ok ? ' ok' : ' bad') : '');
      var tip = res && !ok ? ' 正确答案：' + (q.blanks[k] || '—') : '';

      html += '<span class="' + cls + '">' +
        '<input class="blank-input" type="text" data-blank="' + k + '" value="' + esc(val) + '"' +
          ' aria-label="第 ' + (k + 1) + ' 空' + esc(tip) + '"' +
          ' title="' + esc(tip.trim()) + '"' +
          ' enterkeyhint="done"' +
          (res ? ' readonly' : '') + ' autocomplete="off" autocapitalize="off" spellcheck="false">' +
        (res ? '<i class="blank-mark">' + (ok ? '✓' : '✕') + '</i>' : '') +
        '</span>';
    });

    el.qStem.innerHTML = '<div class="fill-stem">' + html + '</div>';
  }

  function focusBlank(k) {
    var node = el.qStem.querySelector('.blank-input[data-blank="' + k + '"]');
    if (node) node.focus();
  }

  function inlineBlock(s) {
    return inlineMd(s).replace(/\n+/g, '<br>');
  }

  function normAnswer(s) {
    return String(s == null ? '' : s)
      .replace(/\s+/g, '')
      .replace(/[，。；：、,.;:!！？?“”"'‘’（）()【】\[\]《》·\-—…~～]/g, '')
      /* 并列连词统一成同一个占位符：“A 和 B”与“A 与 B”“A及B”视为同一个答案 */
      .replace(/以及|和|与|及|跟|同/g, '&')
      .toLowerCase();
  }

  /* 近似写法兜底：错一两个字、少一个字，长答案仍然算对（短答案不放宽，避免误判） */
  function editDistance(a, b, limit) {
    var la = a.length, lb = b.length;
    if (Math.abs(la - lb) > limit) return limit + 1;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= lb; j++) prev[j] = j;
    for (i = 1; i <= la; i++) {
      cur[0] = i;
      var rowMin = cur[0];
      for (j = 1; j <= lb; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > limit) return limit + 1;
      prev = cur.slice();
    }
    return prev[lb];
  }

  function sameAnswer(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    var min = Math.min(a.length, b.length);
    var max = Math.max(a.length, b.length);
    if (min < 6) return false;
    var limit = min >= 12 ? 2 : 1;
    if (editDistance(a, b, limit) > limit) return false;
    return (max - min) / max <= 0.2;
  }

  /* 一个空可能有多种写法：用 | 分隔；整句本身也算一种写法，
     句子里的“或”两半作为备选（避免“发起人或其他批准……”这类长答案被拆坏） */
  function answerAlts(ans) {
    var out = [];
    String(ans || '').split(/[|｜]/).forEach(function (part) {
      var whole = normAnswer(part);
      if (whole) out.push(whole);
      if (/或/.test(part)) {
        part.split(/\s*或\s*/).forEach(function (piece) {
          var one = normAnswer(piece);
          if (one && one !== whole && out.indexOf(one) < 0) out.push(one);
        });
      }
    });
    return out;
  }

  function matchAlt(value, alts) {
    if (!value) return false;
    for (var i = 0; i < alts.length; i++) {
      if (alts[i] === value || sameAnswer(value, alts[i])) return true;
    }
    return false;
  }

  /* 并列答案（多个空答案可以互换顺序）判分：
     先按位置对，剩下的空再去匹配还没被占用的标准答案，内容对上就算对 */
  function judgeFill(q, given) {
    var n = q.blanks.length;
    var blankOk = [], used = [], vals = [], altsList = [];
    for (var k = 0; k < n; k++) {
      vals[k] = normAnswer(given[k]);
      altsList[k] = answerAlts(q.blanks[k]);
    }
    for (k = 0; k < n; k++) {
      if (matchAlt(vals[k], altsList[k])) { blankOk[k] = true; used[k] = true; }
      else blankOk[k] = false;
    }
    var moved = false;
    for (k = 0; k < n; k++) {
      if (blankOk[k]) continue;
      for (var j = 0; j < n; j++) {
        if (used[j]) continue;
        if (matchAlt(vals[k], altsList[j])) {
          blankOk[k] = true; used[j] = true; moved = true;
          break;
        }
      }
    }
    var all = n > 0;
    for (k = 0; k < n; k++) { if (!blankOk[k]) all = false; }
    return { blankOk: blankOk, correct: all, reordered: moved && all };
  }

  function renderExplain() {
    var res = state.results[state.index];
    if (!res) {
      el.explain.hidden = true;
      el.explainBody.innerHTML = '';
      return;
    }
    var q = currentQuestion();
    var rv = state.mode === 'review';
    /* 回看且没有历史作答时才走「标准答案」措辞；有作答就按真实对错讲 */
    var rvStd = rv && !state.reviewHasMine;
    var extraNote = rv ? '回看中' : (state.solo ? '单题练习' : '已答 ' + doneCount() + ' / ' + state.chapter.questions.length);
    var detail = '';

    if (q.type === 'fill') {
      var total = q.blanks.length;
      var okCount = 0;
      (res.blankOk || []).forEach(function (v) { if (v) okCount++; });
      var title = rvStd ? '参考答案'
        : (res.correct ? '全部填对' : (okCount ? '填对 ' + okCount + ' / ' + total + ' 空' : '回答错误'));
      var note = rvStd
        ? '本题 ' + total + ' 个空 · 空里已是标准答案，可对照下方解析'
        : (res.reordered
          ? '本题 ' + total + ' 个空 · 顺序与参考答案不同，内容都对，按对计分'
          : '本题 ' + total + ' 个空 · 填对 ' + okCount + ' 个（并列答案不分先后，内容对上就算对）');

      detail =
        '<div class="verdict ' + (res.correct ? 'ok' : 'bad') + '">' +
          '<div class="verdict-icon">' + (res.correct ? '✓' : '✕') + '</div>' +
          '<div class="verdict-text">' +
            '<strong>' + title + '</strong>' +
            '<span>' + note + '</span>' +
          '</div>' +
          '<span class="verdict-extra">' + extraNote + '</span>' +
        '</div>' +
        '<div class="explain-title">' + (rvStd ? '各空标准答案' : '逐空核对') + '</div>' +
        '<div class="fill-answers">' +
          q.blanks.map(function (b, k) {
            var ok = res.blankOk ? !!res.blankOk[k] : false;
            return '<div class="fa-row ' + (ok ? 'ok' : 'bad') + '">' +
              '<span class="fa-no">' + (k + 1) + '</span>' +
              '<span class="fa-mine">' + esc((res.given || [])[k] || '') + '</span>' +
              '<span class="fa-flag">' + (ok ? '✓' : '✕') + '</span>' +
              '</div>';
          }).join('') +
        '</div>' +
        (q.answerText
          ? '<div class="explain-title">原题答案</div><div class="md"><p>' + inlineBlock(q.answerText) + '</p></div>'
          : '') +
        (q.explain ? '<div class="md">' + mdToHtml(q.explain) + '</div>' : '');
    } else {
      detail =
        '<div class="verdict ' + (res.correct ? 'ok' : 'bad') + '">' +
          '<div class="verdict-icon">' + (res.correct ? '✓' : '✕') + '</div>' +
          '<div class="verdict-text">' +
            '<strong>' + (rvStd ? '正确答案' : (res.correct ? '回答正确' : '回答错误')) + '</strong>' +
            '<span>' + (rvStd
              ? '正确选项 ' + esc(q.answer)
              : '你的选择 ' + esc(res.choice) + ' · 正确答案 ' + esc(q.answer)) + '</span>' +
          '</div>' +
          '<span class="verdict-extra">' + extraNote + '</span>' +
        '</div>' +
        '<div class="explain-title">答案解析</div>' +
        '<div class="md">' + (q.explain ? mdToHtml(q.explain) : '<p class="muted">本题暂无解析。</p>') + '</div>';
    }

    el.explainBody.innerHTML = detail;
    el.explain.hidden = false;
    el.explain.scrollTop = 0;
    bindZoom(el.explainBody);
  }

  function updateActions() {
    var total = state.chapter.questions.length;
    el.btnPrev.disabled = state.index === 0;
    el.btnNext.disabled = state.index >= total - 1;

    if (state.mode === 'review') {
      el.btnSubmit.hidden = true;
      return;
    }
    el.btnSubmit.hidden = false;

    if (state.results[state.index]) {
      el.btnSubmit.disabled = true;
      el.btnSubmit.textContent = '已提交';
    } else {
      el.btnSubmit.disabled = false;
      el.btnSubmit.textContent = '提交';
    }
  }

  function updateProgress() {
    if (state.solo) {
      var ok = state.results[state.index] ? 1 : 0;
      el.cardBadge.textContent = ok + '/1';
      el.headBar.style.width = ok ? '100%' : '0%';
      return;
    }
    var total = state.chapter.questions.length;
    var done = doneCount();
    el.cardBadge.textContent = done + '/' + total;
    el.headBar.style.width = (total ? (done / total) * 100 : 0) + '%';
  }

  function selectOption(key) {
    if (state.results[state.index]) return;
    state.picks[state.index] = key;
    renderQuestion();
  }

  function submit() {
    var i = state.index;
    if (state.results[i]) return;
    var q = currentQuestion();

    if (q.type === 'fill') {
      var given = state.fillPicks[i] || [];
      for (var k = 0; k < q.blanks.length; k++) {
        if (!String(given[k] || '').trim()) {
          toast('还有空没填，先补充完整');
          focusBlank(k);
          return;
        }
      }
      var judge = judgeFill(q, given);
      state.results[i] = {
        type: 'fill',
        given: given.slice(0, q.blanks.length),
        blankOk: judge.blankOk,
        correct: judge.correct,
        reordered: judge.reordered
      };
      delete state.fillPicks[i];
    } else {
      var pick = state.picks[i];
      if (!pick) { toast('请先选择一个答案'); return; }
      state.results[i] = { type: 'choice', choice: pick, correct: pick === q.answer };
      delete state.picks[i];
    }

    renderQuestion();
    updateProgress();

    var node = el.qOptions.querySelector('.opt.correct, .opt.wrong') ||
      el.qStem.querySelector('.blank.bad, .blank.ok');
    if (node && node.scrollIntoView) {
      try { node.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { }
    }

    if (state.solo) {
      /* 单题练习只给这道题判分看解析，不写章节记录，避免把整章正确率覆盖掉 */
      stopTimer();
      toast(state.results[i].correct ? '这道题答对了，点左上角返回收藏夹' : '这道题答错了，下拉看解析，点左上角返回收藏夹', 3000);
      return;
    }

    if (doneCount() === state.chapter.questions.length) finish();
  }

  function finish() {
    if (state.finished) return;
    state.finished = true;
    stopTimer();
    renderTimer();

    var total = state.chapter.questions.length;
    var correct = 0;
    Object.keys(state.results).forEach(function (k) {
      if (state.results[k].correct) correct++;
    });
    var acc = total ? correct / total : 0;

    saveRecord(state.chapter.id, {
      at: Date.now(),
      accuracy: acc,
      correct: correct,
      total: total,
      duration: Math.round(state.elapsed / 1000)
    });

    /* 逐题作答也留一份，下次「回看答题」能还原你当时选了什么/填了什么 */
    answers[state.chapter.id] = {
      at: Date.now(),
      items: JSON.parse(JSON.stringify(state.results))
    };
    persistAnswers();

    showResult(acc, correct, total);
  }

  function showResult(acc, correct, total) {
    var low = acc < 0.6;
    var full = total > 0 && correct === total;
    var title = full ? '满分，全部答对'
      : (acc >= 0.9 ? '很稳，差一点满分'
        : (acc >= 0.75 ? '表现不错'
          : (acc >= 0.6 ? '刚刚及格' : '需要加强')));
    el.resultPct.textContent = full ? '100%' : pct(acc);
    el.resultTitle.textContent = title;
    el.resultSub.innerHTML =
      '共 ' + total + ' 题 · 正确 <b>' + correct + '</b> 题 · 错误 <b>' + (total - correct) + '</b> 题<br>' +
      '用时 ' + fmtClock(state.elapsed) + ' · 已记录到该章节<br>' +
      '<span class="result-hint">点右上角 ✕ 关闭，回看题目与解析</span>';

    var C = 326.7;
    el.ringFg.style.stroke = low ? 'var(--bad)' : 'var(--ok)';
    el.ringFg.style.transition = 'none';
    el.ringFg.style.strokeDashoffset = String(C);
    setTimeout(function () {
      el.ringFg.style.transition = '';
      el.ringFg.style.strokeDashoffset = String(C * (1 - acc));
    }, 40);

    openModal('result');
  }

  /* ============================================================
     答题卡
     ============================================================ */

  function openCard() {
    var ch = state.chapter;
    if (!ch) return;
    var total = ch.questions.length;
    var done = 0, ok = 0;

    var cells = ch.questions.map(function (q, i) {
      var r = state.results[i];
      var cls = 'cell';
      if (r) { done++; if (r.correct) ok++; cls += r ? (r.correct ? ' correct' : ' wrong') : ''; }
      if (i === state.index) cls += ' current';
      if (isFav(ch, i)) cls += ' has-fav';
      return '<button type="button" class="' + cls + '" data-jump="' + i + '">' + (i + 1) + '</button>';
    }).join('');

    var bad = done - ok;
    var acc = done ? ok / done : 0;

    if (state.mode === 'review') {
      if (state.reviewHasMine) {
        var mineOk = 0, mineN = 0;
        Object.keys(state.reviewMine).forEach(function (k) {
          mineN++;
          if (state.reviewMine[k] && state.reviewMine[k].correct) mineOk++;
        });
        el.cardStats.innerHTML =
          '<span class="card-stat">上次作答</span>' +
          '<span class="card-stat ok">答对 <b>' + mineOk + '</b></span>' +
          '<span class="card-stat bad">答错 <b>' + (mineN - mineOk) + '</b></span>' +
          '<span class="card-stat">共 <b>' + total + '</b> 题</span>';
      } else {
        el.cardStats.innerHTML =
          '<span class="card-stat">回看模式</span>' +
          '<span class="card-stat">共 <b>' + total + '</b> 题</span>' +
          '<span class="card-stat">点序号查看该题答案与解析</span>';
      }
    } else {
      el.cardStats.innerHTML =
        '<span class="card-stat ok">正确 <b>' + ok + '</b></span>' +
        '<span class="card-stat bad">错误 <b>' + bad + '</b></span>' +
        '<span class="card-stat">未做 <b>' + (total - done) + '</b></span>' +
        '<span class="card-stat">已答正确率 <b>' + (done ? pct(acc) : '—') + '</b></span>';
    }

    el.cardGrid.innerHTML = cells;
    openModal('card');
  }

  function jumpTo(i) {
    if (!state.chapter) return;
    if (i < 0 || i >= state.chapter.questions.length) return;
    state.index = i;
    renderQuestion();
    el.qScroll.scrollTop = 0;
  }

  /* ============================================================
     计时
     ============================================================ */

  var timerId = null;
  var lastTs = 0;
  var ticking = false;

  function startTimer() {
    stopTimer();
    state.elapsed = 0;
    ticking = !document.hidden;
    lastTs = performance.now();
    timerId = setInterval(function () {
      var now = performance.now();
      if (ticking) state.elapsed += now - lastTs;
      lastTs = now;
      renderTimer();
    }, 250);
    renderTimer();
  }

  function stopTimer() {
    if (timerId) clearInterval(timerId);
    timerId = null;
    ticking = false;
  }

  function renderTimer() {
    var paused = !ticking && !state.finished && !el.viewQuiz.hidden && !!state.chapter;
    el.timer.classList.toggle('paused', paused);
    el.timerFlag.hidden = !paused;
    el.timerText.textContent = fmtClock(state.elapsed);
  }

  document.addEventListener('visibilitychange', function () {
    if (el.viewQuiz.hidden) return;
    ticking = !document.hidden && document.hasFocus();
    lastTs = performance.now();
    renderTimer();
  });

  window.addEventListener('blur', function () {
    if (el.viewQuiz.hidden) return;
    ticking = false;
    lastTs = performance.now();
    renderTimer();
  });

  window.addEventListener('focus', function () {
    if (el.viewQuiz.hidden) return;
    ticking = !document.hidden;
    lastTs = performance.now();
    renderTimer();
  });

  /* ============================================================
     弹窗
     ============================================================ */

  function openModal(name) {
    Object.keys(modals).forEach(function (k) {
      modals[k].hidden = (k !== name);
    });
  }

  function closeModal(name) { if (modals[name]) modals[name].hidden = true; }

  function closeAllModals() {
    Object.keys(modals).forEach(function (k) { modals[k].hidden = true; });
  }

  function anyModalOpen() {
    return Object.keys(modals).some(function (k) { return !modals[k].hidden; });
  }

  function tryBack() {
    if (!state.chapter) { goHome(); return; }
    /* 单题练习：回到收藏夹原位置，不弹「还没做完」 */
    if (state.solo) {
      if (state.solo.from === 'fav') { returnToFav(); } else { goHome(); }
      return;
    }
    var total = state.chapter.questions.length;
    var done = doneCount();
    // 未做完（含一题未答）就提前返回：提示会清空本次进度
    if (done < total) { openModal('confirm'); return; }
    goHome();
  }

  /* ============================================================
     事件绑定
     ============================================================ */

  el.chapterGroups.addEventListener('click', function (e) {
    var mt = e.target.closest('.month-title');
    if (mt) {
      var block = mt.closest('.month-block');
      if (block) {
        var open = !block.classList.toggle('is-collapsed');
        monthOpen[block.dataset.month] = open;
        mt.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
      return;
    }
    var more = e.target.closest('[data-more]');
    if (more) {
      var sec = more.closest('.group');
      if (sec) sec.classList.add('expanded');
      more.remove();
      return;
    }

    /* 卡片上铺开的两个选项 */
    var act = e.target.closest('.cc-choice');
    if (act) {
      var host = act.closest('.chapter-card');
      var id = host ? host.dataset.id : '';
      if (id) {
        clearChoosing();
        startChapter(id, act.dataset.act === 'review' ? 'review' : 'exam');
      }
      return;
    }

    var card = e.target.closest('.chapter-card');
    if (!card || !card.dataset.id) return;

    /* 做过的章节：先虚化出【回看答题】【重新答题】，不直接进入 */
    if (card.classList.contains('has-rec')) {
      if (card.classList.contains('is-choosing')) { clearChoosing(); return; }
      clearChoosing();
      card.classList.add('is-choosing');
      return;
    }
    startChapter(card.dataset.id, 'exam');
  });

  /* 点空白处收起卡片上的选项 */
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('.chapter-card')) return;
    clearChoosing();
  });

  /* 键盘操作卡片上的两个选项 */
  el.chapterGroups.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    var act = e.target.closest && e.target.closest('.cc-choice');
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    var host = act.closest('.chapter-card');
    if (!host || !host.dataset.id) return;
    clearChoosing();
    startChapter(host.dataset.id, act.dataset.act === 'review' ? 'review' : 'exam');
  });

  el.btnBack.addEventListener('click', tryBack);
  el.btnCard.addEventListener('click', openCard);
  el.btnFav.addEventListener('click', toggleFav);

  /* 进度导出 / 导入（做题记录 + 逐题作答 + 收藏夹一起走） */
  el.btnExport.addEventListener('click', exportProgress);
  el.btnImport.addEventListener('click', pickImportFile);
  el.importFile.addEventListener('change', function () {
    readImportFile(el.importFile.files && el.importFile.files[0]);
  });
  el.btnImportOk.addEventListener('click', applyImport);
  el.btnImportCancel.addEventListener('click', function () {
    pendingImport = null;
    closeModal('import');
  });

  /* 深浅色：右下角悬浮按钮（与分类/标签页同一个 .float_btns 组件），键盘 T 也能切 */
  mountThemeBtn();
  renderThemeBtn();
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (String(e.key || '').toUpperCase() !== 'T') return;
    e.preventDefault();
    toggleTheme();
  });

  /* 收藏夹入口 / 返回 / 清空 / 单条取消 / 去原题 */
  el.favEntry.addEventListener('click', openFavList);
  el.btnFavBack.addEventListener('click', closeFavList);

  el.btnFavClear.addEventListener('click', function () {
    if (!el.btnFavClear.classList.contains('armed')) {
      el.btnFavClear.classList.add('armed');
      el.btnFavClear.textContent = '再点一次清空';
      setTimeout(function () {
        if (!el.btnFavClear.classList.contains('armed')) return;
        el.btnFavClear.classList.remove('armed');
        el.btnFavClear.textContent = '清空收藏';
      }, 3200);
      return;
    }
    favs = {};
    persistFavs();
    renderFavList();
    toast('已清空收藏');
  });

  el.favList.addEventListener('click', function (e) {
    var del = e.target.closest('[data-fav-del]');
    if (del) {
      var key = del.dataset.favDel;
      if (favs[key]) {
        delete favs[key];
        persistFavs();
        renderFavList();
        toast('已取消收藏');
      }
      return;
    }
    var go = e.target.closest('[data-go-ch]');
    if (go) {
      var chId = go.dataset.goCh;
      var idx = Number(go.dataset.goIdx) || 0;
      var item = go.closest('.fav-item');
      favBack = { key: item ? item.getAttribute('data-key') : null, y: scrollGet() };
      startChapter(chId, null, idx, 'fav');
    }
  });

  el.qOptions.addEventListener('click', function (e) {
    var opt = e.target.closest('.opt');
    if (!opt || opt.disabled) return;
    selectOption(opt.dataset.key);
  });

  /* 填空题：边输入边存，切题不丢 */
  el.qStem.addEventListener('input', function (e) {
    var input = e.target;
    if (!input || !input.classList || !input.classList.contains('blank-input')) return;
    var i = state.index;
    if (state.results[i] || !state.chapter) return;
    var arr = state.fillPicks[i] || (state.fillPicks[i] = []);
    arr[Number(input.dataset.blank)] = input.value;
  });

  el.btnPrev.addEventListener('click', function () {
    if (state.index > 0) jumpTo(state.index - 1);
  });

  el.btnNext.addEventListener('click', function () {
    if (!state.chapter) return;
    if (state.index < state.chapter.questions.length - 1) jumpTo(state.index + 1);
  });

  el.btnSubmit.addEventListener('click', submit);

  el.cardGrid.addEventListener('click', function (e) {
    var cell = e.target.closest('[data-jump]');
    if (!cell) return;
    closeModal('card');
    jumpTo(Number(cell.dataset.jump));
  });

  el.btnStay.addEventListener('click', function () { closeModal('confirm'); });
  el.btnLeave.addEventListener('click', function () {
    closeModal('confirm');
    goHome();
  });

  document.querySelectorAll('[data-close]').forEach(function (node) {
    node.addEventListener('click', function () { closeModal(node.dataset.close); });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!el.modalCard.hidden) return closeModal('card');
      if (!el.modalConfirm.hidden) return closeModal('confirm');
      if (!el.modalResult.hidden) return closeModal('result');
      if (!el.modalImport.hidden) { pendingImport = null; return closeModal('import'); }
      clearChoosing();
      return;
    }
    if (anyModalOpen() || el.viewQuiz.hidden) return;

    /* 正在填空：只保留 Enter 提交，别让字母键抢走输入 */
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!state.results[state.index]) submit();
        else if (state.index < state.chapter.questions.length - 1) jumpTo(state.index + 1);
      }
      return;
    }

    var k = String(e.key || '').toUpperCase();
    if (k === 'F' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); toggleFav(); return; }
    var map = { '1': 'A', '2': 'B', '3': 'C', '4': 'D' };
    if (map[k]) { e.preventDefault(); selectOption(map[k]); return; }
    if (/^[A-D]$/.test(k) && e.altKey === false && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); selectOption(k); return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (state.results[state.index]) {
        if (state.index < state.chapter.questions.length - 1) jumpTo(state.index + 1);
      } else {
        submit();
      }
      return;
    }
    if (e.key === 'ArrowLeft' && state.index > 0) { e.preventDefault(); jumpTo(state.index - 1); }
    if (e.key === 'ArrowRight' && state.chapter && state.index < state.chapter.questions.length - 1) {
      e.preventDefault(); jumpTo(state.index + 1);
    }
  });

  /* ============================================================
     启动：读取 Markdown 题库 → 浏览器端解析 → 渲染
     ============================================================ */

  function showLoadError(detail) {
    el.chapterGroups.innerHTML =
      '<div class="load-error">' +
        '<h3>题库加载失败</h3>' +
        '<p>无法读取 <code>' + SOURCE_MD + '</code>。' +
        '如果这是双击打开的本地文件，浏览器会禁止读取本地文件，' +
        '请通过静态服务器访问（例如部署后的 <code>/pm/</code> 地址）。</p>' +
        (detail ? '<p class="err-detail">' + esc(detail) + '</p>' : '') +
      '</div>';
  }

  function fetchText(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (res) {
      if (!res.ok) throw new Error(url + ' → HTTP ' + res.status);
      return res.text();
    });
  }

  function boot() {
    renderThemeBtn();
    // 加载中占位
    el.chapterGroups.innerHTML = '<div class="loading">正在解析题库…</div>';

    /* 两份题库各自解析：错题集（选择） + 每日一练（选择 + 填空） */
    Promise.all([
      fetchText(SOURCE_MD).then(function (t) { return window.QuizParser.parse(t); }),
      fetchText(SOURCE_DAILY)
        .then(function (t) { return window.QuizParser.parseDaily(t); })
        .catch(function () { return { chapters: [] }; })
    ])
      .then(function (list) {
        var main = list[0], daily = list[1];
        /* 群里一练（12.17 那批）本来就是「一天一题」，直接并进每日一练，统一按日期升序排 */
        var chapters = (main.chapters || []).filter(function (c) { return c.group !== 'daily'; });
        var drafts = (main.chapters || []).filter(function (c) { return c.group === 'daily'; });
        drafts.forEach(function (c) {
          c.kind = 'day';
          c.group = 'day';
          c.tag = c.sub || '群里一练';
        });
        var days = (daily.chapters || []).concat(drafts);
        days.sort(function (a, b) {
          var x = String(a.date || ''), y = String(b.date || '');
          return x < y ? -1 : (x > y ? 1 : 0);
        });
        CHAPTERS = days.concat(chapters);
        if (!CHAPTERS.length) throw new Error('题库解析结果为空');
        pruneFavs();
        renderHome();
      })
      .catch(function (err) {
        showLoadError(err && err.message ? err.message : String(err));
      });
  }

  boot();
})();
