const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const core = require('../chaoxing-questionbank.user.js');

function fixture(name = 'legacy', url = 'https://mooc.private.example/mooc2/work/dowork?courseid=go-101&enc=SECRET&token=SECRET') {
  return new JSDOM(fs.readFileSync(path.join(__dirname, 'fixtures', `${name}.html`), 'utf8'), {
    url,
    runScripts: 'outside-only',
  });
}

for (const path of ['record-detail', 'selectWorkQuestionYiPiYue']) {
test(`${path}: parse 3 multiple, 7 single and 10 control-free judgements using section headings`, async () => {
  const dom = fixture('record-detail', `https://mooc.private.example/mooc-ans/work/${path}?courseId=go-101&enc=SECRET`);
  const result = core.scan(dom.window.document);
  assert.deepEqual(result.issues, []);
  assert.equal(result.questions.length, 20);
  assert(result.questions.slice(0, 3).every(q => q.type === 'multiple'));
  assert(result.questions.slice(3, 10).every(q => q.type === 'single'));
  assert(result.questions.slice(10).every(q => q.type === 'judgement'));
  assert.equal(result.questions[0].stem, '人工智能的三个学派?');
  assert.deepEqual(result.questions[0].correct_answers, ['A', 'B', 'C']);
  assert.deepEqual(result.questions[1].correct_answers, ['A', 'B', 'C', 'D']);
  assert.equal(result.questions[5].stem, '决策面方程2x1+x2=2的法向量是?');
  assert.deepEqual(result.questions[10].options.map(({ key, text }) => ({ key, text })), [{ key: 'A', text: '正确' }, { key: 'B', text: '错误' }]);
  assert.deepEqual(result.questions.slice(10).map(q => q.correct_answers.join('')), ['A','B','B','A','A','A','B','B','B','A']);
  assert.equal(core.standardQuestions(result.questions).length, 20);
  assert(result.questions.every(q => !q.source_url.includes('SECRET')));
  await assert.rejects(core.fillQuestion(result.questions[10], resultFor(result.questions[10], ['A'])), /只读/);
  const list = dom.window.document.querySelector('ul.Zy_ulTop');
  list.append(...[...list.children].reverse());
  const reordered = core.scan(dom.window.document).questions[0];
  assert.deepEqual(reordered.options.map(q => q.key), ['D','C','B','A']);
  assert.deepEqual(reordered.correct_answers, ['C','B','A']);
  reordered.root.querySelector('.Zy_TItle .clearfix > div').textContent = '判断题的下列说法有哪些正确？';
  assert.equal(core.scan(dom.window.document).questions[0].type, 'multiple');
  dom.window.close();
});
}

test('standard collection requires an exact reviewed page path and visible platform correct answers', () => {
  for (const path of ['record-detail', 'selectWorkQuestionYiPiYue']) {
    for (const suffix of ['', '/?id=1']) assert(core.isReviewedWorkPage(`https://mooc.example/mooc-ans/work/${path}${suffix}`));
    for (const url of [`https://mooc.example/mooc-ans/work/${path}-other`, `https://mooc.example/work?next=/mooc-ans/work/${path}`]) assert(!core.isReviewedWorkPage(url));
  }
  assert(!core.isReviewedWorkPage('not a url'));
  const dom = fixture('record-detail', 'https://mooc.example/mooc-ans/work/record-detail');
  const root = dom.window.document.querySelector('.TiMu');
  const correct = root.querySelector('.Py_answer > span');
  correct.hidden = true;
  root.querySelector('.Py_answer > span:nth-child(2)').innerHTML = '我的答案：<b>D</b>';
  const custom = { correctAnswer: '.Py_answer > span:nth-child(2) > b' };
  const question = core.scan(dom.window.document, custom).questions[0];
  assert.deepEqual(question.correct_answers, ['D']);
  assert.deepEqual(core.standardQuestions([question]), []);
  const regular = fixture();
  assert.deepEqual(core.standardQuestions(core.scan(regular.window.document).questions), []);
  regular.window.close();
  dom.window.close();
});

test('standard candidate takes precedence over conflicting contribution answers for filling', async () => {
  const dom = fixture();
  const question = core.scan(dom.window.document).questions[0];
  const standard = resultFor(question, ['A']).data.answer_candidates[0];
  const result = resultFor(question, ['B']);
  result.data.conflict = true;
  result.data.standard_answer = standard;
  assert.equal(core.validatedCandidate(question, result), standard);
  await core.fillQuestion(question, result, { delay: 0 });
  assert.deepEqual(question.options.map(core.selected), [true, false]);
  dom.window.close();
});

test('panel keeps anonymous contributor beside actions and enables standard uploads on the marked page', async () => {
  let saved = { baseURL: 'https://bank.example', token: 'TEST-TOKEN', interval: 0 };
  function open(name, url) {
    const dom = fixture(name, url);
    const window = dom.window;
    let shadow;
    const attach = window.Element.prototype.attachShadow;
    window.Element.prototype.attachShadow = function(options) { shadow = attach.call(this, options); return shadow; };
    const calls = [];
    window.GM_getValue = () => structuredClone(saved);
    window.GM_setValue = (_, value) => { saved = structuredClone(value); };
    window.GM_registerMenuCommand = () => {};
    window.GM_setClipboard = () => {};
    window.console.info = () => {};
    window.GM_xmlhttpRequest = options => {
      const payload = JSON.parse(options.data);
      calls.push({ url: options.url, payload });
      queueMicrotask(() => options.onload({ status: 200, responseText: JSON.stringify(options.url.endsWith('/courses') ? { data: { id: 1 } } : { received: payload.questions.length, new_questions: payload.questions.length, new_contributions: 0, new_standard_answers: payload.questions.length }) }));
      return { abort() {} };
    };
    window.eval(fs.readFileSync(path.join(__dirname, '..', 'chaoxing-questionbank.user.js'), 'utf8'));
    return { dom, window, shadow, calls, standard: [...shadow.querySelectorAll('button')].find(b => b.textContent === '上传标准答案') };
  }
  const regular = open('legacy');
  assert(regular.standard.hidden);
  assert.equal(regular.shadow.querySelector('.contributor input').value, '匿名用户');
  assert.equal(regular.shadow.querySelector('.contributor').parentElement, regular.shadow.querySelector('.actions').parentElement);
  assert.equal(regular.shadow.querySelector('.contributor input').closest('details'), null);
  regular.standard.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(regular.calls.length, 0);
  regular.dom.window.close();
  const review = open('record-detail', 'https://mooc.example/mooc-ans/work/selectWorkQuestionYiPiYue?courseId=go-101');
  assert.equal(review.standard.hidden, false);
  assert.equal(review.standard.disabled, false);
  assert([...review.shadow.querySelectorAll('button')].find(b => b.textContent === '查询并填写').disabled);
  review.standard.click();
  for (let i=0; i<100 && !review.shadow.querySelector('.status').textContent.includes('标准答案上传完成'); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert(review.shadow.querySelector('.status').textContent.includes('标准答案上传完成'));
  assert.equal(review.calls.length, 2);
  assert(review.calls[1].url.endsWith('/questions/standard-answers/batch'));
  assert.equal(review.calls[1].payload.questions.length, 20);
  assert.equal(review.calls[1].payload.contributor.username, '匿名用户');
  const author = review.shadow.querySelector('.contributor input');
  author.value = '自定义署名'; author.dispatchEvent(new review.window.Event('input'));
  assert.equal(saved.sites['https://mooc.example'].username, '自定义署名');
  review.dom.window.close();
  const reopened = open('record-detail', 'https://mooc.example/mooc-ans/work/selectWorkQuestionYiPiYue?courseId=go-101');
  assert.equal(reopened.shadow.querySelector('.contributor input').value, '自定义署名');
  reopened.dom.window.close();
});
function resultFor(question, keys) {
  return { match: 'exact', data: { type: question.type, stem: question.stem, has_answer: true, conflict: false,
    answer_candidates: [{ answer_keys: keys, answer_texts: keys.map(key => question.options.find(option => option.key === key).text), contributors: [{ username: '小明' }], support_count: 1 }] } };
}
function customClicks(document) {
  document.querySelectorAll('.answerBg').forEach(row => row.addEventListener('click', () => {
    if (row.getAttribute('role') === 'radio') row.parentElement.querySelectorAll('.answerBg').forEach(other => other.setAttribute('aria-checked', 'false'));
    row.setAttribute('aria-checked', String(row.getAttribute('aria-checked') !== 'true'));
  }));
}

test('legacy: extract course, user, questions and visible correct answers, not my answers', () => {
  const dom = fixture();
  const result = core.scan(dom.window.document);
  assert.equal(result.questions.length, 2);
  assert.equal(result.issues.length, 0);
  const [single, multi] = result.questions;
  assert.equal(single.stem, 'Go 声明函数的关键字是？');
  assert.equal(single.context.courseName, 'Go 语言基础');
  assert.equal(single.context.externalID, 'go-101');
  assert.equal(single.context.username, '小明');
  assert.deepEqual(single.correct_answers, ['A']);
  assert.deepEqual(multi.correct_answers, ['A', 'B']);
  assert.equal(single.source_url, 'https://mooc.private.example/mooc2/work/dowork?courseid=go-101');
  assert.deepEqual(Object.keys(core.payload(single)).sort(), ['correct_answers', 'options', 'stem', 'type']);
  dom.window.close();
});

test('work page: extract the top-left course header rather than the assignment title', () => {
  const dom = fixture();
  const doc = dom.window.document;
  doc.querySelector('.courseName').remove();
  doc.body.insertAdjacentHTML('afterbegin', `
    <div class="c-header"><div class="headerwrap">
      <div class="c-menu">首页 任务 作业</div>
      <h1><a href="/course/ai">人工智能</a> <a href="/course/evaluate"><span>课程评价</span></a></h1>
    </div></div>
    <h1>2026年秋季人工智能</h1>
  `);
  assert(core.scan(doc).questions.every(question => question.context.courseName === '人工智能'));
  assert.equal(doc.querySelector('.headerwrap h1 a:last-child').textContent, '课程评价');
  doc.querySelector('.headerwrap h1').setAttribute('title', '人工智能基础');
  doc.querySelector('.headerwrap h1 a').textContent = '人工智能…';
  assert.equal(core.detectContext(doc).courseName, '人工智能基础');
  dom.window.close();
});

test('course header: exclude evaluation controls while preserving the actual course name', () => {
  const dom = fixture();
  const doc = dom.window.document;
  doc.body.insertAdjacentHTML('afterbegin', '<div class="c-header"><div class="headerwrap"><h1></h1></div></div>');
  const heading = doc.querySelector('.headerwrap h1');
  for (const markup of [
    '人工智能 <a href="/evaluate">课程评价</a>',
    '<span>人工智能</span> <button>课程评价</button>',
    '<a href="/course/ai">人工智能</a> <span role="button">课程评价</span>',
  ]) {
    heading.innerHTML = markup;
    assert.equal(core.detectContext(doc).courseName, '人工智能');
  }
  heading.innerHTML = '<a href="/course/evaluation">课程评价方法</a> <a href="/evaluate">课程评价</a>';
  assert.equal(core.detectContext(doc).courseName, '课程评价方法');
  dom.window.close();
});

test('modern: skip outer wrapper, parse reordered options and multiple correct answers', () => {
  const dom = fixture('modern');
  const result = core.scan(dom.window.document);
  assert.equal(result.questions.length, 2);
  assert.equal(result.issues.length, 0);
  assert.deepEqual(result.questions[0].correct_answers, ['B']);
  assert.deepEqual(result.questions[1].correct_answers, ['A', 'C']);
  assert.equal(result.questions[0].stem, 'Go 声明函数的关键字是？');
  dom.window.close();
});

test('hidden answers and existing selections never become correct answers', () => {
  const dom = fixture();
  const doc = dom.window.document;
  doc.querySelector('#question11 .Py_answer span').style.display = 'none';
  doc.querySelector('#q11b').checked = true;
  doc.querySelector('#question12 .Py_answer').hidden = true;
  const result = core.scan(doc);
  assert.deepEqual(result.questions[0].correct_answers, []);
  assert.deepEqual(result.questions[1].correct_answers, []);
  dom.window.close();
});

test('native controls: fill radio and multiple choice through label clicks, idempotently, without submit', async () => {
  const dom = fixture();
  let submits = 0, changes = 0;
  dom.window.document.querySelector('form').addEventListener('submit', event => { submits++; event.preventDefault(); });
  dom.window.document.querySelectorAll('input').forEach(input => input.addEventListener('change', () => changes++));
  const [single, multi] = core.scan(dom.window.document).questions;
  assert.equal((await core.fillQuestion(single, resultFor(single, ['A']), { delay: 0 })).status, 'filled');
  assert.equal((await core.fillQuestion(single, resultFor(single, ['A']), { delay: 0 })).status, 'unchanged');
  assert.equal((await core.fillQuestion(multi, resultFor(multi, ['A', 'B']), { delay: 0 })).status, 'filled');
  assert.equal(dom.window.document.querySelector('#q12c').checked, false);
  assert.equal(changes, 3);
  assert.equal(submits, 0);
  dom.window.close();
});

test('custom controls: correct single and multiple selection, preserve existing answers unless configured', async () => {
  const dom = fixture('modern'); customClicks(dom.window.document);
  const [single, multi] = core.scan(dom.window.document).questions;
  single.options[0].row.setAttribute('aria-checked', 'true');
  await assert.rejects(core.fillQuestion(single, resultFor(single, ['B']), { delay: 0 }), /已有选择/);
  await core.fillQuestion(single, resultFor(single, ['B']), { overwrite: true, delay: 0 });
  assert.deepEqual(single.options.map(core.selected), [false, true]);
  multi.options[1].row.setAttribute('aria-checked', 'true');
  await core.fillQuestion(multi, resultFor(multi, ['A', 'C']), { overwrite: true, delay: 0 });
  assert.deepEqual(multi.options.map(core.selected), [true, false, true]);
  dom.window.close();
});

test('fail before clicking on answer conflict, text mismatch, changed page or disabled input', async () => {
  const dom = fixture(); const q = core.scan(dom.window.document).questions[0];
  const conflict = resultFor(q, ['A']); conflict.data.conflict = true;
  await assert.rejects(core.fillQuestion(q, conflict), /冲突/);
  const mismatch = resultFor(q, ['A']); mismatch.data.answer_candidates[0].answer_texts[0] = 'wrong';
  await assert.rejects(core.fillQuestion(q, mismatch), /不一致/);
  const result = resultFor(q, ['A']); q.root.querySelector('.fontLabel').textContent = '改变后的题目';
  await assert.rejects(core.fillQuestion(q, result), /已变化/);
  assert(q.options.every(option => !core.selected(option)));
  dom.window.close();
  const other = fixture(); const disabled = core.scan(other.window.document).questions[0];
  disabled.options[0].input.disabled = true;
  await assert.rejects(core.fillQuestion(disabled, resultFor(disabled, ['A'])), /不可编辑/);
  other.window.close();
});

test('unresponsive custom controls never report a successful fill', async () => {
  const dom = fixture('modern'); const q = core.scan(dom.window.document).questions[0];
  await assert.rejects(core.fillQuestion(q, resultFor(q, ['B']), { delay: 0 }), /未通过校验/);
  dom.window.close();
});

test('unsupported type, duplicate options, images and obfuscated fonts are diagnosed', () => {
  for (const modify of [
    doc => { doc.querySelector('#answertype11').value = '2'; },
    doc => { doc.querySelector('#q11b').closest('li').querySelector('.after').textContent = 'func'; },
    doc => { doc.querySelector('#question11 .fontLabel').appendChild(doc.createElement('img')); },
    doc => { doc.querySelector('#question11 .fontLabel').classList.add('font-cxsecret'); },
  ]) {
    const dom = fixture(); modify(dom.window.document);
    const result = core.scan(dom.window.document);
    assert.equal(result.questions.length, 1);
    assert.equal(result.issues.length, 1);
    dom.window.close();
  }
});

test('same-origin frames are scanned once, including frames loaded after initial scan', () => {
  const dom = fixture();
  const iframe = dom.window.document.createElement('iframe'); dom.window.document.body.append(iframe);
  iframe.contentDocument.body.innerHTML = '<span>尚无题目</span>';
  assert.equal(core.scan(dom.window.document).questions.length, 2);
  iframe.contentDocument.body.innerHTML = fs.readFileSync(path.join(__dirname, 'fixtures', 'legacy.html'), 'utf8');
  const result = core.scan(dom.window.document);
  assert.equal(result.questions.length, 4); assert.equal(result.documents, 2);
  dom.window.close();
});

test('answer parsing is strict and configurable selectors are validated', () => {
  const options = [{ key: 'A', text: 'int' }, { key: 'B', text: 'varchar' }, { key: 'C', text: 'string' }];
  assert.deepEqual(core.parseChoiceAnswer('正确答案：AC 我的答案：B', options, 'multiple'), ['A', 'C']);
  assert.deepEqual(core.parseChoiceAnswer('A、C', options, 'single'), []);
  assert.deepEqual(core.parseChoiceAnswer('未知答案', options, 'multiple'), []);
  assert.deepEqual(core.parseChoiceAnswer('AA', options, 'multiple'), []);
  assert.deepEqual(core.parseChoiceAnswer('int\nstring', options, 'multiple'), ['A', 'C']);
  assert.deepEqual(core.parseChoiceAnswer('B', [{ key: 'A', text: 'B' }, { key: 'B', text: 'A' }], 'single'), ['B']);
  const dom = fixture();
  assert.deepEqual(core.validateSelectors('{"roots":".TiMu"}', dom.window.document), { roots: '.TiMu' });
  assert.throws(() => core.validateSelectors('{"password":"input"}', dom.window.document));
  assert.throws(() => core.validateSelectors('{"roots":"["}', dom.window.document));
  dom.window.close();
});

test('UTF-8 upload batches fit limits and preserve sources', () => {
  const dom = fixture(); const q = core.scan(dom.window.document).questions[0];
  const records = Array.from({ length: 105 }, () => q);
  const parts = core.batches(records, 1, '小明', 2000);
  assert.equal(parts.reduce((n, batch) => n + batch.questions.length, 0), 105);
  assert(parts.every(batch => batch.questions.length <= 100 && Buffer.byteLength(JSON.stringify(batch)) <= 2000));
  assert.throws(() => core.batches([q], 1, '小明', 100), /体积/);
  dom.window.close();
});

test('GM transport sends Token only to configured backend, rejects redirects and exposes no Token on errors', async () => {
  const config = core.connection('http://127.0.0.1:8080/', 'TEST-SECRET');
  const gm = options => {
    assert.equal(options.url, 'http://127.0.0.1:8080/api/v1/courses');
    assert.equal(options.headers.Authorization, 'Bearer TEST-SECRET');
    assert.equal(options.anonymous, true); assert.equal(options.redirect, 'error');
    queueMicrotask(() => options.onload({ status: 200, responseText: '{"data":[]}', finalUrl: options.url }));
    return { abort() {} };
  };
  assert.deepEqual(await core.request(gm, config, 'GET', '/courses'), { data: [] });
  await assert.rejects(core.request(options => { queueMicrotask(() => options.onload({ status: 401, responseText: 'TEST-SECRET' })); }, config, 'GET', '/courses'), error => error.status === 401 && !error.message.includes('TEST-SECRET'));
  await assert.rejects(core.request(options => { queueMicrotask(() => options.onload({ status: 200, finalUrl: 'https://elsewhere.example/', responseText: '{}' })); }, config, 'GET', '/courses'), /重定向/);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(core.request(gm, config, 'GET', '/courses', undefined, abort.signal), { name: 'AbortError' });
  assert.throws(() => core.connection('https://user:password@example.com', 'x'));
  assert.throws(() => core.connection('http://127.0.0.1', ''));
});

test('upload errors show the backend validation reason and failing question without exposing Token', async () => {
  const config = core.connection('https://bank.example', 'TEST-SECRET');
  const questions = Array.from({ length: 11 }, (_, index) => ({ type: index === 10 ? 'judgement' : 'single', stem: `题目 ${index + 1}` }));
  const reply = message => options => {
    queueMicrotask(() => options.onload({ status: 400, responseText: JSON.stringify({ error: {
      code: 'validation_error', message, request_id: 'validation-request-123',
    } }) }));
    return { abort() {} };
  };
  await assert.rejects(
    core.request(reply('questions[10]: type 仅支持 single 或 multiple'), config, 'POST', '/questions/batch', { questions }),
    error => {
      assert.equal(error.status, 400);
      assert.equal(error.code, 'validation_error');
      assert.equal(error.requestID, 'validation-request-123');
      assert(error.message.includes('本批第 11 题'));
      assert(error.message.includes('type 仅支持 single 或 multiple'));
      assert(error.message.includes('更新后端服务'));
      assert.equal(error.question, questions[10]);
      return true;
    },
  );
  await assert.rejects(
    core.request(reply('questions[10]: 选项重复 TEST-SECRET'), config, 'POST', '/questions/batch', { questions }),
    error => {
      assert(error.message.includes('选项重复'));
      assert(!error.message.includes('TEST-SECRET'));
      assert(!error.detail.includes('TEST-SECRET'));
      assert(!error.message.includes('更新后端服务'));
      return true;
    },
  );
});

test('runtime panel boots without network and diagnostics/GM storage contain no accidental DOM Token leak', async () => {
  const dom = fixture(); const window = dom.window;
  let shadow;
  const attach = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function(options) { shadow = attach.call(this, options); return shadow; };
  let requests = 0, diagnostic = '';
  window.GM_getValue = () => ({ token: 'TEST-SECRET', baseURL: 'http://127.0.0.1:8080' });
  window.GM_setValue = () => {};
  window.GM_xmlhttpRequest = () => { requests++; };
  window.GM_registerMenuCommand = () => {};
  window.GM_setClipboard = value => { diagnostic = value; };
  window.console.info = () => {};
  window.eval(fs.readFileSync(path.join(__dirname, '..', 'chaoxing-questionbank.user.js'), 'utf8'));
  await new Promise(resolve => setTimeout(resolve, 0));
  const host = window.document.getElementById('onlinecourse-chaoxing-panel');
  assert(host); assert.equal(host.shadowRoot, null); assert.equal(requests, 0);
  assert(!window.document.body.innerHTML.includes('TEST-SECRET'));
  assert.equal(shadow.querySelectorAll('.question').length, 2);
  [...shadow.querySelectorAll('button')].find(button => button.textContent === '复制诊断').click();
  assert(diagnostic.includes('questionCount')); assert(!diagnostic.includes('TEST-SECRET')); assert(!diagnostic.includes('小明'));
  dom.window.close();
});

test('judgement: parse aliases, collect correct answers and fill native/custom controls', async () => {
  const dom = fixture('judgement');
  customClicks(dom.window.document);
  const result = core.scan(dom.window.document);
  assert.equal(result.questions.length, 2);
  assert.equal(result.issues.length, 0);
  const yes = result.questions.find(question => question.root.id === 'judgement-true');
  const no = result.questions.find(question => question.root.id === 'judgement-false');
  assert.equal(yes.type, 'judgement');
  assert.equal(yes.stem, 'Go 支持垃圾回收。');
  assert.deepEqual(yes.options.map(option => option.text), ['正确', '错误']);
  assert.deepEqual(yes.correct_answers, ['A']);
  assert.deepEqual(no.correct_answers, ['B']);
  for (const alias of ['正确', '对', '√', '✓', 'true', 'T', '1']) {
    assert.deepEqual(core.parseChoiceAnswer(alias, yes.options, 'judgement'), ['A']);
  }
  for (const alias of ['错误', '错', '×', '✗', 'false', 'F', '0']) {
    assert.deepEqual(core.parseChoiceAnswer(alias, no.options, 'judgement'), ['B']);
  }
  assert.deepEqual(core.parseChoiceAnswer('AC', no.options, 'judgement'), []);
  await core.fillQuestion(yes, resultFor(yes, ['A']), { delay: 0 });
  await core.fillQuestion(no, resultFor(no, ['B']), { delay: 0 });
  assert.deepEqual(yes.options.map(core.selected), [true, false]);
  assert.deepEqual(no.options.map(core.selected), [false, true]);
  const bad = resultFor(no, ['A', 'B']);
  await assert.rejects(core.fillQuestion(no, bad, { delay: 0 }), /不合法/);
  dom.window.close();
});

test('a mixed paper recognizes ten choices followed by ten type-3 judgements without type labels', () => {
  const dom = fixture('modern');
  const judgement = fixture('judgement');
  const doc = dom.window.document;
  const choiceTemplate = doc.getElementById('modern-single').cloneNode(true);
  const judgementTemplate = judgement.window.document.getElementById('judgement-false');
  const container = doc.querySelector('.TiMu');
  container.replaceChildren();
  for (let index = 0; index < 20; index++) {
    const template = index < 10 ? choiceTemplate : judgementTemplate;
    const question = doc.importNode(template, true);
    question.id = `question-${index + 1}`;
    question.querySelector('input[type="hidden"]').name = `answertype${index + 1}`;
    question.querySelector('.mark_name').textContent = `${index + 1}. 这是第 ${index + 1} 个测试陈述。`;
    container.append(question);
  }
  const result = core.scan(doc);
  assert.equal(result.questions.length, 20);
  assert.deepEqual(result.issues, []);
  assert(result.questions.slice(0, 10).every(question => question.type === 'single'));
  assert(result.questions.slice(10).every(question => question.type === 'judgement'));
  assert(result.questions.slice(10).every(question => question.correct_answers.join() === 'B'));
  judgement.window.close();
  dom.window.close();
});

test('userscript automatically caches backend and Token inputs and restores them after reload', () => {
  let saved = { interval: 700, selectors: { roots: '.TiMu' }, sites: { existing: { platform: '已保存的平台' } } };
  let requests = 0;
  function openPanel() {
    const dom = fixture();
    const window = dom.window;
    let shadow;
    const attach = window.Element.prototype.attachShadow;
    window.Element.prototype.attachShadow = function(options) {
      shadow = attach.call(this, options);
      return shadow;
    };
    window.GM_getValue = () => structuredClone(saved);
    window.GM_setValue = (key, value) => { saved = structuredClone(value); };
    window.GM_xmlhttpRequest = () => { requests++; };
    window.GM_registerMenuCommand = () => {};
    window.GM_setClipboard = () => {};
    window.console.info = () => {};
    window.eval(fs.readFileSync(path.join(__dirname, '..', 'chaoxing-questionbank.user.js'), 'utf8'));
    return { dom, window, address: shadow.querySelector('.fields input[type="text"]'), token: shadow.querySelector('input[type="password"]') };
  }
  const first = openPanel();
  first.address.value = 'https://bank.example';
  first.address.dispatchEvent(new first.window.Event('input', { bubbles: true }));
  first.token.value = 'PERSISTENT-TEST-TOKEN';
  first.token.dispatchEvent(new first.window.Event('input', { bubbles: true }));
  assert.equal(saved.baseURL, 'https://bank.example');
  assert.equal(saved.token, 'PERSISTENT-TEST-TOKEN');
  assert.equal(saved.interval, 700);
  assert.equal(saved.sites.existing.platform, '已保存的平台');
  first.dom.window.close();

  const reopened = openPanel();
  assert.equal(reopened.address.value, 'https://bank.example');
  assert.equal(reopened.token.value, 'PERSISTENT-TEST-TOKEN');
  reopened.token.value = '';
  reopened.token.dispatchEvent(new reopened.window.Event('change', { bubbles: true }));
  assert.equal(saved.token, '');
  assert.equal(saved.baseURL, 'https://bank.example');
  assert.equal(requests, 0);
  reopened.dom.window.close();
});
