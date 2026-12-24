/* ============================================================
   题库解析器（浏览器端，零依赖）
   直接读取 Markdown 原文，结构约定：

     ## 章节标题
     ### 【题目小标题】★★        <- 可选，★ 表示重点题
     题干……
     A．选项  B．选项  C．选项  D．选项
     <br><br>
     答案：B（可选考点说明）
     解析正文（可含图片、列表、表格）
   ============================================================ */
(function (global) {
  'use strict';

  var BR_ONLY = /^(?:<br\s*\/?>\s*)+$/i;
  var OPT_RE = /^([A-D])[．.、)）]\s*([\s\S]*)$/;
  var ANS_RE = /答案\s*[:：]\s*[【\[]?\s*([A-D])\s*[】\]]?\s*([\s\S]*)$/;
  var TITLE_RE = /^【([\s\S]+?)】\s*(★*)\s*$/;
  var BLANK_RE_G = /（\s*）|\(\s*\)/g;

  function trimEnd(s) { return String(s).replace(/\s+$/, ''); }

  function isNoise(line) {
    var t = line.trim();
    return t === '' || BR_ONLY.test(t);
  }

  function normText(s) {
    return String(s).replace(/<br\s*\/?>/gi, '\n').trim();
  }

  /** 稳定 id：同一标题永远得到同一 id，增删章节不会串记录 */
  function hashId(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) {
      h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
    }
    return 'c' + h.toString(36);
  }

  function parseBlock(block, sectionTitle) {
    var lines = block.lines;
    var ansIdx = -1, answer = null, meta = '';

    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(ANS_RE);
      if (m) {
        ansIdx = i;
        answer = m[1];
        meta = normText(m[2] || '').replace(/^[（(]+|[）)]+$/g, '').trim();
        break;
      }
    }
    if (!answer) return null;

    var head = [], tail = [], k;
    for (k = 0; k < ansIdx; k++) if (!isNoise(lines[k])) head.push(lines[k]);
    for (k = ansIdx + 1; k < lines.length; k++) if (!isNoise(lines[k])) tail.push(lines[k]);

    /* 选项从“A．”开始 */
    var optStart = -1;
    for (k = 0; k < head.length; k++) {
      var om = head[k].trim().match(OPT_RE);
      if (om && om[1] === 'A') { optStart = k; break; }
    }

    var stemLines = optStart < 0 ? head : head.slice(0, optStart);
    var picked = {}, order = [];

    if (optStart >= 0) {
      for (k = optStart; k < head.length; k++) {
        var line = head[k];
        var m2 = line.trim().match(OPT_RE);
        if (m2) {
          picked[m2[1]] = normText(m2[2]);
          order.push(m2[1]);
        } else if (order.length) {
          /* 极少数选项换行续写 */
          var extra = normText(line);
          if (extra) {
            var last = order[order.length - 1];
            picked[last] = (picked[last] ? picked[last] + '\n' : '') + extra;
          }
        }
      }
    }

    var options = ['A', 'B', 'C', 'D'].map(function (key) {
      return { key: key, text: picked[key] || '' };
    });
    if (!options.some(function (o) { return o.text; })) return null;

    var stem = stemLines.map(normText).filter(Boolean).join('\n\n');
    if (!stem) return null;

    var rawTitle = block.title || sectionTitle;
    var title = rawTitle, stars = 0;
    var tm = rawTitle.match(TITLE_RE);
    if (tm) {
      title = tm[1].trim();
      stars = tm[2].length;
    } else {
      stars = (rawTitle.match(/★/g) || []).length;
      title = rawTitle.replace(/★/g, '').trim();
    }

    return {
      title: title,
      stars: stars,
      stem: stem,
      options: options,
      answer: answer,
      meta: meta,
      explain: tail.join('\n').trim()
    };
  }

  function parse(markdown) {
    var lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');

    /* 去掉 front-matter */
    if (lines[0] !== undefined && lines[0].trim() === '---') {
      for (var i = 1; i < lines.length; i++) {
        if (lines[i].trim() === '---') { lines = lines.slice(i + 1); break; }
      }
    }

    var sections = [], section = null, block = null;

    lines.forEach(function (raw) {
      var line = trimEnd(raw);
      if (line.indexOf('## ') === 0) {
        section = { title: line.slice(3).trim(), blocks: [] };
        sections.push(section);
        block = { title: null, lines: [] };
        section.blocks.push(block);
      } else if (line.indexOf('### ') === 0) {
        if (!section) return;
        block = { title: line.slice(4).trim(), lines: [] };
        section.blocks.push(block);
      } else if (block) {
        block.lines.push(line);
      }
    });

    var chapters = [], skipped = [];

    /* 群里一练的标题形如「12.17日群里简单一练」，本身不带年份：
       这一系列从 2025 年 12 月开始一路做到次年，月份一旦变小就进一年 */
    var draftYear = 2025, draftPrevMonth = 0;
    function draftDate(t) {
      var m = t.match(/^(\d{1,2})\.(\d{1,2})\s*日/);
      if (!m) return null;
      var mo = Number(m[1]), dy = Number(m[2]);
      if (mo < 1 || mo > 12 || dy < 1 || dy > 31) return null;
      if (draftPrevMonth && mo < draftPrevMonth) draftYear += 1;
      draftPrevMonth = mo;
      return draftYear + '-' + ('0' + mo).slice(-2) + '-' + ('0' + dy).slice(-2);
    }

    sections.forEach(function (sec) {
      var questions = [];
      sec.blocks.forEach(function (b) {
        var q = parseBlock(b, sec.title);
        if (q) questions.push(q);
      });

      var title = sec.title.replace(/^[【\s]+|[】\s]+$/g, '').trim();
      if (!questions.length) { skipped.push(title); return; }

      questions.forEach(function (q, idx) { q.no = idx + 1; });

      var date = draftDate(title);

      chapters.push({
        id: hashId(title),
        title: date || title,
        sub: date ? title.replace(/^\d{1,2}\.\d{1,2}\s*日\s*/, '').trim() : '',
        date: date || '',
        group: (/群|每日/.test(title) ? 'daily' : 'chapter'),
        questions: questions
      });
    });

    return {
      chapters: chapters,
      total: chapters.reduce(function (s, c) { return s + c.questions.length; }, 0),
      skipped: skipped
    };
  }

  /* ============================================================
     每日一练（98 每日一练.md）

     版式与错题集完全不同，按天分节：

       ## 2026年7月2日
       **📝 题目**
       1.【选择】题干……（2025年5月真题）
       A．选项  B．选项  C．选项  D．选项
       2.【填空】xxx（）、（）；
       3.【复习填空|📍第8章-管理项目知识】
       知识管理的方式有----（）、（）、（）；
       <br><br>
       **🎯 答案**
       （题干与选项重复一遍）
       答案：A（第8章 项目整合管理）
       解析正文……
       2.【复习填空|...】
       知识管理的方式有----（会议）、（工作跟随）、（交互式培训）；

    要点：
    1. 标签【选择】/【填空】/【复习填空|备注】可能独占一行，对后续多题生效；
    2. 答案区不一定带题号，所以用“题干前缀做锚点”在答案区定位，
       每题答案区间 = 本题锚点 → 下一题锚点；
    3. 填空题的答案是“把括号填满后的整句”，逐个空读取括号内容；
    4. 题干里的破折号（—— / ----）和答案区可能写法不同，先统一再比对。
   ============================================================ */

  var DAY_DATE_RE = /^##\s+(\d{4})年(\d{1,2})月(\d{1,2})日\s*$/;
  var DAY_ITEM_RE = /^\s*(\d{1,2})\s*[.．、]\s*/;
  var DAY_TAG_LINE_RE = /^\s*【([^】]+)】\s*$/;
  var DAY_TAG_HEAD_RE = /^【([^】]+)】\s*/;
  var DAY_HINT_RE = /^\s*[（(].*[)）]\s*$/;
  var DAY_JUNK_RE = /^\s*(<br\s*\/?>\s*)+$|^\s*-{3,}\s*$|^\s*\*\*.*\*\*\s*$/i;
  var DAY_TAIL_PUNCT = /[，。；：、？?！!…—-]+$/;
  var BLANK_TEST_RE = /（\s*）|\(\s*\)/;

  function dayNormDash(s) {
    return String(s).replace(/[-—–]{2,}/g, '--');
  }

  function dayCleanLines(lines) {
    return lines.map(function (l) { return l.replace(/\s+$/, ''); })
      .filter(function (l) {
        if (DAY_JUNK_RE.test(l)) return false;
        /* 整行被括号包住的提示语（如“(练习可以查漏补缺……)”）要丢掉，
           但“（）不属于……（2023年11月真题）”这类以空括号开头的题干要留着 */
        if (DAY_HINT_RE.test(l) && !BLANK_TEST_RE.test(l)) return false;
        return true;
      });
  }

  function daySplitItems(lines) {
    var items = [], tag = '', cur = null;
    lines.forEach(function (raw) {
      var line = raw.replace(/\s+$/, '');
      var tl = line.match(DAY_TAG_LINE_RE);
      if (tl) { tag = tl[1]; return; }
      var m = line.match(DAY_ITEM_RE);
      if (m) {
        var body = line.slice(m[0].length);
        var hm = body.match(DAY_TAG_HEAD_RE);
        if (hm) { tag = hm[1]; body = body.slice(hm[0].length); }
        cur = { no: Number(m[1]), tag: tag, lines: [body] };
        items.push(cur);
      } else if (cur) {
        cur.lines.push(line);
      }
    });
    return items;
  }

  function dayAnchor(stem) {
    var first = '';
    var all = String(stem).split('\n');
    for (var j = 0; j < all.length; j++) { if (all[j].trim()) { first = all[j]; break; } }
    var segs = first.split(BLANK_RE_G);
    var clean = function (s) {
      return String(s || '').replace(/\s+/g, '').replace(DAY_TAIL_PUNCT, '');
    };
    var head = clean(segs[0]);
    if (head.length >= 4) return { anchor: head, startsWithBlank: false };
    var anchor = '';
    for (var i = 1; i < segs.length; i++) {
      var s = clean(segs[i]);
      if (s.length >= 6) { anchor = s; break; }
    }
    if (!anchor) anchor = first.replace(/[（）()]/g, '').slice(0, 8);
    return { anchor: anchor, startsWithBlank: !head };
  }

  function readParen(s, open) {
    var depth = 0;
    for (var i = open; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === '（' || ch === '(') depth++;
      else if (ch === '）' || ch === ')') {
        depth--;
        if (depth === 0) return { text: s.slice(open + 1, i), end: i + 1 };
      }
    }
    return { text: s.slice(open + 1), end: s.length };
  }

  /** 按题干里每个空的前文，在答案句里依次抓取括号内容 */
  function dayExtractBlanks(stem, region) {
    var segs = String(stem).split(BLANK_RE_G);
    var n = segs.length - 1;
    var out = [];
    if (n <= 0 || !region) return out;
    /* 破折号两边统一，否则“（11）----（）”这种写法会让锚点对不上 */
    var scan = dayNormDash(String(region));
    var cursor = 0;
    for (var i = 0; i < n; i++) {
      var pre = dayNormDash((segs[i] || '')).replace(/\s+/g, '');
      var key = pre.slice(-8);
      var at = key ? scan.indexOf(key, cursor) : -1;
      var from = at >= 0 ? at + key.length : cursor;
      var open = scan.indexOf('（', from);
      if (open < 0) { out.push(''); continue; }
      var r = readParen(scan, open);
      out.push(String(r.text || '').trim());
      cursor = r.end;
    }
    return out;
  }

  /** 答案区间可能把下一题的题头（`2.【填空…】`）卷进来，去尾 */
  function dayTrimTail(lines) {
    var out = lines.slice();
    while (out.length) {
      var last = String(out[out.length - 1] || '').trim();
      if (last === '' ||
        /^\d{1,2}\s*[.．、]\s*$/.test(last) ||
        /^\d{1,2}\s*[.．、]\s*【[^】]*】/.test(last) ||
        /^【[^】]+】$/.test(last) ||
        /^["“”'‘’\s]+$/.test(last)) out.pop();
      else break;
    }
    return out;
  }

  function parseDaily(markdown) {
    var lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
    if (lines.length && lines[0].trim() === '---') {
      for (var f = 1; f < lines.length; f++) {
        if (lines[f].trim() === '---') { lines = lines.slice(f + 1); break; }
      }
    }

    var days = [], cur = null;
    lines.forEach(function (line) {
      var m = line.match(DAY_DATE_RE);
      if (m) {
        cur = {
          key: m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2),
          label: m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2),
          lines: []
        };
        days.push(cur);
      } else if (cur) {
        cur.lines.push(line);
      }
    });

    var chapters = [], skipped = [];

    days.forEach(function (day) {
      var ansAt = -1;
      day.lines.forEach(function (l, i) { if (ansAt < 0 && l.indexOf('🎯') > -1) ansAt = i; });
      if (ansAt < 0) { skipped.push(day.key + '（无答案区）'); return; }

      /* 有些天没有单独的“题目”段（答案帖里题目和答案混在一起） */
      var hasQPart = day.lines.some(function (l) { return l.indexOf('📝') > -1; });
      var qLines, ansLines;
      if (hasQPart) {
        qLines = day.lines.slice(0, ansAt).filter(function (l) { return l.indexOf('📝') < 0; });
        ansLines = day.lines.slice(ansAt + 1);
      } else {
        qLines = day.lines.filter(function (l) { return l.indexOf('📝') < 0; });
        ansLines = day.lines.slice();
      }

      var items = daySplitItems(qLines);

      var ansText = dayNormDash(dayCleanLines(ansLines)
        .filter(function (l) { return !!l.trim(); }).join('\n'));

      /* 1. 给每题做锚点，定位它在答案区的起点 */
      var marks = items.map(function (it) {
        var stem = dayCleanLines(it.lines).join('\n').trim();
        var info = dayAnchor(dayNormDash(stem));
        var hit = info.anchor ? ansText.indexOf(info.anchor) : -1;
        var start = hit;
        if (hit >= 0 && info.startsWithBlank) start = ansText.lastIndexOf('\n', hit) + 1;
        return { it: it, stem: stem, hit: hit, start: start };
      });

      /* 答案区顺序与题目顺序一致，回退到前文视为没找到 */
      var last = 0;
      marks.forEach(function (m) {
        if (m.start >= 0 && m.start < last) { m.start = -1; m.hit = -1; }
        if (m.start >= 0) last = m.start;
      });

      var questions = [];

      marks.forEach(function (m, idx) {
        var it = m.it;
        var skip = function (why) { skipped.push(day.key + ' #' + it.no + '：' + why); };
        var rawOpts = it.lines.filter(function (l) { return OPT_RE.test(l.trim()); });
        var isChoice = rawOpts.length >= 2 ||
          (/选择/.test(it.tag || '') && !/填空/.test(it.tag || ''));

        var end = (marks[idx + 1] && marks[idx + 1].start >= 0)
          ? marks[idx + 1].start : ansText.length;
        var region = m.start >= 0 ? ansText.slice(m.start, end) : '';

        var meta = '';
        var tagm = String(it.tag || '').match(/[|｜](.+)$/);
        if (tagm) meta = tagm[1].replace(/^📍/, '').trim();

        if (isChoice) {
          var stemLines = it.lines.filter(function (l) {
            return !OPT_RE.test(l.trim());
          });
          var stem = dayCleanLines(stemLines).join('\n').trim();
          if (!stem) return skip('题干为空');

          var picked = {}, order = [];
          it.lines.forEach(function (line) {
            var om = line.trim().match(OPT_RE);
            if (om) { picked[om[1]] = normText(om[2]); order.push(om[1]); }
          });
          var options = ['A', 'B', 'C', 'D'].map(function (key) {
            return { key: key, text: picked[key] || '' };
          });
          if (!options.some(function (o) { return o.text; })) return skip('无选项');

          var am = region.match(/答案\s*[:：]\s*[【\[]?\s*([A-D])/);
          var answer = am ? am[1] : '';
          if (!meta && am) {
            var mm = region.slice(am.index).split('\n')[0].match(/[（(]([^）)]*)[）)]/);
            if (mm) meta = mm[1].trim();
          }
          if (!answer) return skip('无答案字母');

          /* 解析 = 答案行之后的内容（答案区前面重复了题干和选项） */
          var rLines = region.split('\n');
          var cut = 0;
          for (var r = 0; r < rLines.length; r++) {
            if (/答案\s*[:：]\s*[【\[]?\s*[A-D]/.test(rLines[r])) { cut = r + 1; break; }
          }
          var explain = dayTrimTail(rLines.slice(cut)).join('\n').trim();

          questions.push({
            type: 'choice',
            no: it.no,
            stem: stem,
            options: options,
            answer: answer,
            meta: meta,
            explain: explain
          });
        } else {
          var fstem = dayCleanLines(it.lines).join('\n').trim();
          if (!fstem) return skip('题干为空');
          var nBlank = (dayNormDash(fstem).match(BLANK_RE_G) || []).length;
          var blanks = null;

          /* 答案帖当天没有单独的题目段：题目句里的括号本身就是答案，
             把括号内容挖空变成填空 */
          if (!nBlank && !hasQPart) {
            var filled = [];
            var dug = fstem.replace(/（[^（）（）]{1,40}）/g, function (all, inner) {
              filled.push(String(inner).trim());
              return '（）';
            });
            if (filled.length) {
              fstem = dug;
              nBlank = filled.length;
              blanks = filled;
            }
          }
          if (!nBlank) return skip('无空位');
          if (!blanks) blanks = dayExtractBlanks(fstem, region);

          /* 答案是填满后的整句，去掉编号后作为参考答案 */
          var answerText = dayTrimTail(region.split('\n'))
            .filter(function (l) { return !!l.trim(); })
            .map(function (l) { return l.replace(/^\s*\d{1,2}\s*[.．、]\s*/, ''); })
            .join('\n').trim();

          questions.push({
            type: 'fill',
            no: it.no,
            stem: fstem,
            blanks: blanks,
            blankCount: nBlank,
            answerText: answerText,
            meta: meta,
            explain: ''
          });
        }
      });

      if (!questions.length) { skipped.push(day.key + '（无题目）'); return; }

      questions.forEach(function (q, i) { q.idx = i; });

      chapters.push({
        id: 'd' + day.key.replace(/-/g, ''),
        title: day.label,
        sub: day.key,
        kind: 'day',
        group: 'day',
        date: day.key,
        questions: questions
      });
    });

    /* 新的一天排在前面，越近越靠上 */
    chapters.sort(function (a, b) { return a.date < b.date ? 1 : -1; });

    return {
      chapters: chapters,
      total: chapters.reduce(function (s, c) { return s + c.questions.length; }, 0),
      skipped: skipped
    };
  }

  global.QuizParser = { parse: parse, parseDaily: parseDaily };
})(window);

