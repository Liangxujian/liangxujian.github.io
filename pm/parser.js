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

    sections.forEach(function (sec) {
      var questions = [];
      sec.blocks.forEach(function (b) {
        var q = parseBlock(b, sec.title);
        if (q) questions.push(q);
      });

      var title = sec.title.replace(/^[【\s]+|[】\s]+$/g, '').trim();
      if (!questions.length) { skipped.push(title); return; }

      questions.forEach(function (q, idx) { q.no = idx + 1; });

      chapters.push({
        id: hashId(title),
        title: title,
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

  global.QuizParser = { parse: parse };
})(window);
