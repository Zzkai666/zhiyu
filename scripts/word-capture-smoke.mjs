import { _electron as electron } from 'playwright';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';

const output = resolve(process.env.RDNEXT_WORD_RESULTS || 'test-results/word-capture');
await mkdir(output, { recursive: true });
const root = await mkdtemp(join(output, 'isolated-'));
const file = join(root, 'Words in context.pdf');
const title = 'Words in Context';
const sentence = 'An instantiation of the model gives useful evidence.';
const contextBefore='The setup is fixed.';
const contextAfter='The next example is independent.';
const meaning = '实例化；这里指模型的一个具体实例。';
const sourceMeaning = '在这篇论文中指用于举证的模型实例。';
const sentence2 = 'The new instantiation changes the second experiment.';
const file2 = join(root, 'Second use.pdf');
const pdf = await PDFDocument.create();
const font = await pdf.embedFont(StandardFonts.Helvetica);
const pdfPage = pdf.addPage([600, 800]);
pdfPage.drawText(title, { x: 55, y: 735, size: 20, font });
pdfPage.drawText([contextBefore,sentence,contextAfter].join(' '), { x: 55, y: 650, size: 11, font });
await writeFile(file, await pdf.save());
const next = await PDFDocument.create();
const nextFont = await next.embedFont(StandardFonts.Helvetica);
next.addPage([600,800]).drawText('Second paper, first page', {x:55,y:735,size:20,font:nextFont});
next.addPage([600,800]).drawText(sentence2, {x:55,y:735,size:13,font:nextFont});
await writeFile(file2,await next.save());

const profileRequests=[];
const practiceRequests=[];
const profileItemRequests=[];
let sawCancelledCapture=false;
const writingDraft='The data suggest it work better on this test set.';
const writingRevision='The data suggest that it performs better on this test set.';
const readingAnalysis='主干：An instantiation gives useful evidence.\n修饰：of the model 说明实例所对应的模型。\n句意：模型的一个具体实例提供了有用的证据。';
const transferSentence='The engineer tested a new instantiation of the controller.';
let finishFirst;
const firstReply=new Promise(resolve=>{finishFirst=resolve});
const modelServer = createServer(async (req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/v1/models'){res.end(JSON.stringify({data:[{id:'english-fixture'}]}));return}
  let raw='';
  for await(const chunk of req) raw+=chunk;
  try{
    const input=JSON.parse(raw);
    const prompt=JSON.parse(input.messages[1].content);
    const reply = content => res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}]}));
    if(prompt.targetWords){
      reply({
        title:'A better way to learn',
        passage:`The local library invited its visitors to discuss ${prompt.targetWords.join(' and ')} as part of a new study group. Rather than reading alone, each visitor brought a question and shared an example from daily life. The group discovered that asking one clear question was more helpful than trying to remember a long list of details. They decided to meet again the following week.`,
        comprehension:{question:'What did each visitor bring?',options:['A question','A letter','A map','A ticket'],correct:0,explanation:'短文第二句说明每位读者带来一个问题。'},
        vocabulary:{question:'What does “clear” mean in the passage?',options:['Easy to understand','Easy to lose','Hard to find','Made of glass'],correct:0,explanation:'这里指问题清楚易懂。'},
        translation:{question:'Translate “They decided to meet again the following week.”',answer:'他们决定下周再见面。'},
        writing:{question:'Give one reason to study in a group.',answer:'A group can help people compare different examples.'},
      });
      return;
    }
    if(prompt.term===''&&prompt.excerpt===sentence){
      reply({text:readingAnalysis});
      return;
    }
    if(prompt.field&&Array.isArray(prompt.current)){
      profileItemRequests.push(prompt);
      reply({values:prompt.field==='example'?['Too much constraint can hinder exploration.','约束过多会妨碍探索。']:['invalid','extra']});
      return;
    }
    if(prompt.draft || prompt.examples){
      practiceRequests.push(prompt);
      if(prompt.draft){
        reply({revision:writingRevision,notes:['修正主谓一致，保留原有证据范围。'],exercise:'试着把测试集换成自己的实际条件。'});
      }else{
        reply({sentence:transferSentence,question:'这里具体指什么？',answer:'这里指控制器的一种具体实现。'});
      }
      return;
    }
    profileRequests.push(prompt);
    if(profileRequests.length===1) await firstReply;
    if(prompt.term==='model'&&profileRequests.filter(item=>item.term==='model').length===1){
      await once(res,'close');sawCancelledCapture=true;return;
    }
    if(prompt.term==='legacy expression' && profileRequests.filter(item=>item.term===prompt.term).length===1){
      res.writeHead(503).end('{}');return;
    }
    const content={
      summary:'实例化；实例',ukPhonetic:'ɪnˌstænʃiˈeɪʃən',
      senses:[{partOfSpeech:'名词',chinese:'实例化',english:'the act of creating an instance',
        example:'The first instantiation runs on a CPU.',exampleTranslation:'第一个实例在 CPU 上运行。'},
      {partOfSpeech:'名词',chinese:'具体实例',english:'a concrete example'}],
      collocations:[{term:'model instantiation',note:'模型实例化'}],
      synonyms:[{term:'instance',note:'偏向一个实例，而非实例化过程'}],
      academicUsage:'论文中可指抽象模型的具体实现。',
      contextMeaning:prompt.excerpt?sourceMeaning:'',
    };
    if(prompt.term.toLowerCase()==='constraint'){
      content.summary='限制；约束条件';
      content.ukPhonetic='kənˈstreɪnt';
      content.senses=[
        {partOfSpeech:'名词',chinese:'限制条件',english:'a condition that limits what is possible',
          example:'The model must satisfy the output constraint.',exampleTranslation:'模型必须满足输出约束。'},
        {partOfSpeech:'名词',chinese:'拘束',english:'a state of being restricted'},
      ];
      content.collocations=[{term:'output constraint',note:'输出约束'}];
      content.synonyms=[{term:'restriction',note:'偏重明确施加的限制'},{term:'limitation',note:'常指能力或条件的局限'}];
      content.academicUsage='常指可行解、输出或实验设计必须满足的条件。';
      if(profileRequests.filter(item=>item.term==='constraint').length>1){
        content.summary='新的模型摘要';
        content.ukPhonetic='kənˈstreɪnt';
        content.academicUsage='可用于讨论约束优化问题的可行解。';
        content.collocations.push({term:'binding constraint',note:'起约束作用的条件'});
      }
    }
    reply(content);
  }catch{res.writeHead(400).end('{}')}
});
modelServer.listen(0,'127.0.0.1');
await once(modelServer,'listening');
const modelURL='http://127.0.0.1:'+modelServer.address().port+'/v1';

let app, page;
const errors = [];
const button = name => page.getByRole('button', { name, exact: true });
const capability = name => page.getByRole('region',{name:'英语能力入口'}).getByRole('button',{name});
const toolbar = () => page.getByRole('toolbar', { name: '选区标注' });
const capturePreview = () => page.getByRole('region',{name:'收录生词',exact:true});
const learningProgress = () => page.getByRole('region',{name:'学习记录',exact:true});
const progressDetails = () => page.getByRole('region',{name:'当日明细',exact:true});
async function openCapture(){
  await toolbar().getByRole('button',{name:'收录生词',exact:true}).click();
  await capturePreview().waitFor();
}
const confirmCapture=()=>capturePreview().getByRole('button',{name:'确认收录',exact:true}).click();
const pdfView = () => page.getByLabel('连续滚动 PDF 原文');
const api = (path, method = 'GET', body) => page.evaluate(async ({ path, method, body }) => {
  const response = await fetch('/api' + path, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  return { status: response.status, data: await response.json() };
}, { path, method, body });
async function until(check, message) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(message);
}
async function todayProgress(expected) {
  const offset = await page.evaluate(() => -new Date().getTimezoneOffset());
  let today;
  await until(async () => {
    const result = await api('/words/progress?days=7&offset='+offset);
    assert.equal(result.status,200);
    assert.equal(result.data.days.length,7);
    today = result.data.days.at(-1);
    return Object.entries(expected).every(([key,value]) => today[key]===value);
  }, '今日学习记录没有更新到预期值 '+JSON.stringify(expected));
  return today;
}
async function expectProgressMetric(label, value) {
  const metric = progressDetails().locator('dl > div').filter({has:page.getByText(label,{exact:true})});
  await metric.locator('dd').filter({hasText:new RegExp('^'+value+'$')}).waitFor();
}
function localReviewDate(daysAgo) {
  const date = new Date();
  date.setDate(date.getDate()-daysAgo);
  date.setHours(12,0,0,0);
  return date;
}
function dateLabel(date) {
  return [
    date.getFullYear(),
    String(date.getMonth()+1).padStart(2,'0'),
    String(date.getDate()).padStart(2,'0'),
  ].join('-');
}
async function importProgressHistory() {
  const vocabulary = [
    ['coherent','连贯的'],['empirical','基于实证的'],['robust','稳健的'],['plausible','可信的'],
    ['iterate','迭代'],['ablation','消融实验'],['hypothesis','假设'],['variance','方差'],
    ['distill','提炼'],['converge','收敛'],
  ].map(([term,meaning]) => ({
    id:randomBytes(16).toString('hex'),term,meaning,dueAt:localReviewDate(-1).toISOString(),interval:1,revision:1,
  }));
  const sessions = [
    [28,3,1],[25,4,2],[22,3,1],[18,6,3],[16,4,3],[15,8,4],[10,7,4],[8,5,3],
    [6,4,2],[5,7,4],[3,6,4],[2,10,7],[1,8,6],
  ];
  const reviews = sessions.flatMap(([daysAgo,count,known]) => {
    const date = localReviewDate(daysAgo);
    return vocabulary.slice(0,count).map((word,index) => {
      date.setMinutes(index);
      const reviewedAt = date.toISOString();
      return {
        id:randomBytes(16).toString('hex'),wordId:word.id,rating:index<known?'known':'hard',reviewedAt,
        oldDue:reviewedAt,oldInterval:0,newDue:localReviewDate(daysAgo-1).toISOString(),newInterval:1,wordRevision:++word.revision,
      };
    });
  });
  const file = {format:'json',contents:JSON.stringify({
    format:'zhiyu-vocabulary',version:1,words:vocabulary,occurrences:[],reviews,wordbooks:[],
  })};
  const preview = await api('/words/import','POST',file);
  assert.equal(preview.status,200,JSON.stringify(preview.data));
  assert.equal(preview.data.reviews,reviews.length);
  const applied = await api('/words/import','POST',{...file,token:preview.data.token});
  assert.equal(applied.status,200,JSON.stringify(applied.data));
  assert.equal(applied.data.applied,true);
  await page.evaluate(() => window.dispatchEvent(new Event('workspace-data-changed')));
}
async function launch(workspace='workspace') {
  const exe = process.env.RDNEXT_EXE;
  app = await electron.launch({
    ...(exe ? { executablePath: exe } : {}),
    args: [...(exe ? [] : ['.']), '--workspace=' + join(root, workspace)],
    env: { ...process.env, RDNEXT_TEST_HIDE: '1' },
  });
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await button('文献库').waitFor();
}
async function selectText(text, pageNumber=1, expected=sentence) {
  const layer = page.locator(`[data-pdf-page="${pageNumber}"] .textLayer`);
  await layer.getByText(expected, { exact: false }).waitFor();
  await layer.evaluate((node, selected) => {
    const span = [...node.querySelectorAll('span')].find(el =>
      el.firstChild?.nodeType === Node.TEXT_NODE && el.textContent.includes(selected));
    const range = document.createRange();
    const offset = span.textContent.indexOf(selected);
    range.setStart(span.firstChild, offset);
    range.setEnd(span.firstChild, offset + selected.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    node.closest('.paper-surface').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
  }, text);
  await toolbar().waitFor();
}

try {
  await launch();
  await page.evaluate(async () => {
    localStorage.setItem('rdnext.metadata.disabled','true');
    await window.desktop.islandSettings({enabled:false,keepRunning:false});
  });
  const connection = (await api('/translation/connections','POST',{baseURL:modelURL,name:'本地验收模型'})).data;
  assert.ok(connection.id);
  await page.evaluate(id=>localStorage.setItem('rdnext.translation.choice',JSON.stringify({connection:id,connectionRevision:1,model:'english-fixture',effort:''})),connection.id);
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  }, [file,file2]);
  await button('导入 PDF').click();
  await button('选择 PDF 文件').click();
  await button('完成').click();
  const papers = (await api('/papers')).data;
  const id = papers.find(p=>p.title==='Words in context').id;
  const second = papers.find(p=>p.title==='Second use').id;
  await until(async () => (await api('/paper-jobs')).data.filter(job=>[id,second].includes(job.paperId)&&job.stage==='parse'&&job.state==='done').length===2, 'PDF parse did not finish');
  const openPaper = (paperId) => page.locator(`.paper-row[data-paper-id="${paperId}"]`).getByRole('button',{name:'阅读',exact:true}).click();
  await openPaper(id);
  const term = 'instantiation';
  await selectText(term);
  const before = await pdfView().evaluate(el => [el.scrollTop, el.scrollLeft]);
  await page.screenshot({ path: join(output, 'selection-word.png') });
  await openCapture();
  await capturePreview().getByText('PDF 第 1 页',{exact:true}).waitFor();
  await capturePreview().getByText(sentence,{exact:true}).waitFor();
  await capturePreview().getByText(contextBefore,{exact:true}).waitFor();
  await capturePreview().getByText(contextAfter,{exact:true}).waitFor();
  assert.equal((await api('/words')).data.length,0);
  assert.equal(profileRequests.length,0);
  await page.screenshot({path:join(output,'capture-preview.png')});
  await capturePreview().getByRole('button',{name:'取消',exact:true}).click();
  await capturePreview().waitFor({state:'hidden'});
  assert.equal((await api('/words')).data.length,0);
  assert.equal(profileRequests.length,0);
  await selectText(term);
  await openCapture();
  await confirmCapture();
  await page.getByText('已收录「instantiation」', { exact: false }).waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  assert.deepEqual(await pdfView().evaluate(el => [el.scrollTop, el.scrollLeft]), before);
  const [word] = (await api('/words')).data;
  assert.deepEqual([word.term, word.quote, word.paperId, word.page, word.meaning], [term, sentence, id, 1, '']);
  await until(()=>profileRequests.length===1,'收录后未自动调用 AI');
  assert.equal(profileRequests[0].excerpt,sentence);
  assert.equal(profileRequests[0].before,contextBefore);
  assert.equal(profileRequests[0].after,contextAfter);
  assert.deepEqual(Object.keys(profileRequests[0]).sort(),['after','before','excerpt','excerptKind','term']);
  assert.deepEqual([word.occurrences[0].before,word.occurrences[0].after],[contextBefore,contextAfter]);
  assert.equal((await api('/words/' + word.id, 'PATCH', { known: true, revision: word.revision })).status, 400);
  assert.equal((await api('/words/'+word.id+'/meaning','PUT',{meaning,revision:word.revision})).status,200);
  await selectText(term);
  await openCapture();
  await confirmCapture();
  await page.getByText('这个词已从此处收录', { exact: true }).waitFor();
  assert.equal((await api('/words')).data.length,1);
  finishFirst();
  await until(async()=>Boolean((await api('/words')).data[0]?.profile),'完整词条未自动落库');
  assert.equal(profileRequests.length,1);
  assert.equal((await api('/words')).data[0].meaning,meaning);

  await button('返回文献库').click();
  await openPaper(second);
  await page.locator('[data-pdf-page="2"]').waitFor();
  await pdfView().evaluate(el=>{el.scrollTop=el.scrollHeight-el.clientHeight});
  await selectText(term,2,sentence2);
  await openCapture();
  await capturePreview().getByText('PDF 第 2 页',{exact:true}).waitFor();
  await confirmCapture();
  await until(async()=>Boolean((await api('/words')).data[0]?.occurrences?.find(o=>o.page===2)?.explanation),'第二处语境未自动补全');
  assert.equal(profileRequests.length,2);
  const combined = (await api('/words')).data;
  assert.equal(combined.length,1);
  assert.deepEqual(combined[0].occurrences.map(o=>o.page).sort(),[1,2]);
  assert.equal(combined[0].occurrences.find(o=>o.page===2).explanation,sourceMeaning);
  assert.equal(combined[0].dueAt,word.dueAt);
  await button('返回文献库').click();
  await button('英语学习').click();
  const dismissNotice=button('关闭通知');
  if(await dismissNotice.isVisible())await dismissNotice.click();
  await page.setViewportSize({width:1320,height:850});
  await capability(/复习训练/).getByText('今日有 1 个词到期').waitFor();
  assert.equal(await page.getByRole('region',{name:'英语能力入口'}).getByRole('button').count(),4);
  await todayProgress({collected:1,reviewed:0,drills:0,reading:0,writing:0,context:0});
  await expectProgressMetric('收录词条','1 个');
  await page.screenshot({path:join(output,'english-home.png')});
  await capability(/论文精读/).click();
  const readingInput=page.getByLabel('英文原句');
  await readingInput.fill(sentence);
  await button('分析句子').click();
  await page.getByText('修饰：of the model',{exact:false}).waitFor();
  await page.screenshot({path:join(output,'reading.png')});
  await readingInput.fill(sentence2);
  await page.getByText('以下分析对应上次提交的原句。',{exact:true}).waitFor();
  await button('学习首页').click();
  await todayProgress({reading:1});
  await expectProgressMetric('论文精读','1 次');
  await capability(/英语表达/).click();
  await page.getByLabel('练习场景').selectOption('email');
  await page.getByLabel('我的英文草稿').fill(writingDraft);
  await button('获取表达反馈').click();
  await page.getByText(writingRevision,{exact:true}).waitFor();
  assert.deepEqual(practiceRequests,[{draft:writingDraft,goal:'英文邮件'}]);
  await page.screenshot({path:join(output,'writing.png')});
  await button('学习首页').click();
  await todayProgress({writing:1});
  await expectProgressMetric('英语表达','1 次');
  await capability(/英语表达/).click();
  assert.equal(await page.getByLabel('我的英文草稿').inputValue(),writingDraft);
  await button('学习首页').click();
  await capability(/词汇积累/).click();
  await button('AI 服务').click();
  await button('配置语境分析与精读').waitFor();
  await page.screenshot({path:join(output,'english-ai-settings.png')});
  await button('配置语境分析与精读').click();
  const settings = page.getByRole('dialog',{name:'语境分析与精读',exact:true});
  await settings.getByRole('button',{name:'保存场景设置',exact:true}).click();
  await settings.waitFor({state:'hidden'});
  await button('返回工作台').click();
  await page.getByLabel('选择出处').selectOption(combined[0].occurrences.find(o=>o.page===2).id);
  await button('编辑通用释义').click();
  await page.getByRole('region',{name:'编辑通用释义',exact:true}).waitFor();
  assert.equal(await page.getByRole('dialog').count(),0);
  await button('取消编辑').click();
  assert.equal(await button('编辑通用释义').evaluate(node=>node===document.activeElement),true);
  await page.getByRole('heading',{name:'词义与例句',exact:true}).waitFor();
  await page.getByLabel('选择出处').selectOption(combined[0].occurrences.find(o=>o.page===1).id);
  await page.getByText('查看前后句',{exact:true}).click();
  await page.getByText(contextAfter,{exact:true}).waitFor();
  await page.getByLabel('选择出处').selectOption(combined[0].occurrences.find(o=>o.page===2).id);
  await page.getByRole('heading',{name:'词义与例句',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(output, 'word-inbox.png') });
  await page.setViewportSize({width:900,height:780});
  const index=page.getByRole('region',{name:'词条清单',exact:true});
  await index.getByRole('button',{name:/instantiation/i}).click();
  const detail=page.getByRole('heading',{name:/^Instantiation$/i});
  await detail.waitFor();
  assert.equal(await detail.evaluate(node=>node===document.activeElement),true);
  assert.equal(await page.locator('.english-page').evaluate(node=>node.scrollWidth<=node.clientWidth),true);
  await page.screenshot({path:join(output,'word-narrow.png')});
  await button('返回词表').click();
  assert.equal(await index.evaluate(node=>node===document.activeElement),true);
  await page.setViewportSize({width:1320,height:850});
  await page.getByLabel('选择出处').selectOption(combined[0].occurrences.find(o=>o.page===2).id);
  await detail.evaluate(node=>node.closest('article').scrollIntoView({block:'start'}));
  await page.screenshot({path:join(output,'word-detail.png')});
  await button('返回 PDF 第 2 页').click();
  await pdfView().waitFor();
  assert.equal(await page.getByRole('textbox',{name:'页码',exact:true}).inputValue(),'2');
  await button('返回英语学习').click();
  await button('用这两处做辨义练习').click();
  await page.getByRole('heading',{name:'原句辨义',exact:true}).waitFor();
  await page.getByText(sentence,{exact:true}).waitFor();
  await page.getByText(sentence2,{exact:true}).waitFor();
  await button('展开两处语境释义').click();
  await page.getByText(sourceMeaning,{exact:true}).first().waitFor();
  await button('换一句练辨义').click();
  await page.getByText(transferSentence,{exact:true}).waitFor();
  assert.deepEqual(new Set(practiceRequests[1].examples),new Set([sentence,sentence2]));
  await page.getByLabel('我的判断').fill('一个具体实现');
  assert.equal(await page.getByText('这里指控制器的一种具体实现。').count(),0);
  await button('显示参考答案').click();
  await page.getByText('这里指控制器的一种具体实现。').waitFor();
  await todayProgress({context:1});
  await page.setViewportSize({width:1320,height:1000});
  await page.getByRole('heading',{name:'英语学习',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:join(output,'context-practice.png')});
  await button('返回 PDF 第 2 页').click();
  await pdfView().waitFor();
  assert.equal(await page.getByRole('textbox',{name:'页码',exact:true}).inputValue(),'2');
  await button('返回英语学习').click();
  await page.getByText(transferSentence,{exact:true}).waitFor();
  await button('今日复习 1').click();
  await button('显示释义 空格').click();
  await page.getByLabel('练习原句').selectOption(combined[0].occurrences.find(o=>o.page===1).id);
  await page.getByText(sourceMeaning, { exact: true }).waitFor();
  await page.screenshot({path:join(output,'review.png')});
  const beforeReview=(await api('/words')).data[0];
  await page.setViewportSize({width:870,height:760});
  assert.equal(await page.locator('.english-page').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await page.getByRole('region',{name:'生词复习卡',exact:true}).focus();
  await page.keyboard.press('2');
  await page.getByRole('heading',{name:'本轮复习完成',exact:true}).waitFor();
  const rated=(await api('/words')).data[0];
  assert.equal(rated.interval,1);
  await todayProgress({reviewed:1,known:0});
  await button('撤销最近评分').click();
  await button('显示释义 空格').click();
  const recalled=(await api('/words')).data[0];
  assert.equal(recalled.dueAt,beforeReview.dueAt);
  assert.equal(recalled.interval,beforeReview.interval);
  await todayProgress({reviewed:0,known:0});
  await page.getByLabel('练习原句').selectOption(combined[0].occurrences.find(o=>o.page===1).id);
  await button('原文第 1 页').click();
  await pdfView().waitFor();
  assert.equal(await page.getByRole('textbox', { name: '页码', exact: true }).inputValue(), '1');
  await button('返回英语学习').click();
  await button('生词本').click();
  await page.setViewportSize({width:1320,height:850});
  await page.getByRole('textbox',{name:'查单词或短语'}).fill('constraint');
  await button('查词').click();
  const lookup=page.getByRole('article',{name:'查词结果',exact:true});
  await lookup.getByRole('heading',{name:'近义词辨析',exact:true}).waitFor();
  assert.equal(await page.getByRole('dialog').count(),0);
  assert.equal(profileRequests.length,3);
  await page.screenshot({path:join(output,'lookup.png')});
  await lookup.getByRole('button',{name:'存入生词本',exact:true}).click();
  await lookup.waitFor({state:'hidden'});
  const constraint=(await api('/words')).data.find(item=>item.term==='constraint');
  assert.equal(constraint.profile.senses.length,2);
  assert.equal(profileRequests.length,3);
  const constraintPath='/words/'+constraint.id;
  await button('校订词典内容').click();
  const profileTarget=page.getByRole('combobox',{name:'选择校订项',exact:true});
  await page.getByLabel('英式音标',{exact:true}).fill('/kənˈstreɪnt/');
  await button('保存此项').click();
  await page.getByText('人工编辑',{exact:true}).waitFor();
  await profileTarget.selectOption('usPhonetic:0');
  await button('生成此项 AI 建议').click();
  await page.getByText('AI 返回的校订草稿格式不完整，请重试',{exact:true}).waitFor();
  assert.equal((await api(constraintPath)).data.profile.usPhonetic,'');
  await profileTarget.selectOption('example:1');
  await button('生成此项 AI 建议').click();
  await button('采用建议到草稿').waitFor();
  assert.equal((await api(constraintPath)).data.profile.senses[1].example,'');
  await page.setViewportSize({width:1370,height:950});
  await page.getByRole('region',{name:'当前校订项',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:join(output,'profile-item-draft.png')});
  await button('采用建议到草稿').click();
  assert.equal((await api(constraintPath)).data.profile.senses[1].example,'');
  await button('保存此项').click();
  await page.getByText('已保存此项校订',{exact:true}).waitFor();
  assert.deepEqual(profileItemRequests.map(item=>item.field),['usPhonetic','example']);
  assert.equal(profileItemRequests[1].sense[0],'拘束');
  const editedConstraint=(await api(constraintPath)).data;
  assert.equal(editedConstraint.profile.ukPhonetic,'/kənˈstreɪnt/');
  assert.deepEqual(editedConstraint.profile.senses[0],constraint.profile.senses[0]);
  assert.equal(editedConstraint.profile.senses[1].example,'Too much constraint can hinder exploration.');
  assert.equal(editedConstraint.profile.fieldReviews['ukPhonetic:0'].origin,'manual');
  assert.equal(editedConstraint.profile.fieldReviews['example:1'].confirmed,true);
  assert.equal(editedConstraint.profile.fieldReviews['example:1'].model,'english-fixture');
  assert.equal((await api(constraintPath+'/profile-item','PATCH',{revision:constraint.revision,action:'manual',target:{field:'ukPhonetic',index:0},values:['stale']})).status,409);
  await profileTarget.selectOption('synonyms:0');
  await button('标为已确认').click();
  await page.getByText('已标为已确认',{exact:true}).waitFor();
  assert.deepEqual((await api(constraintPath)).data.profile.synonyms,constraint.profile.synonyms);
  const legacy = (await api('/words','POST',{term:'legacy expression',meaning:'早先手写释义'})).data;

  await app.close();
  app = null;
  await launch();
  const saved = (await api('/words')).data.find(item=>item.id===word.id);
  assert.equal(saved.id,word.id);
  assert.equal(saved.meaning,meaning);
  assert.equal(saved.occurrences.length,2);
  assert.deepEqual([saved.occurrences.find(item=>item.page===1).before,saved.occurrences.find(item=>item.page===1).after],[contextBefore,contextAfter]);
  assert.equal((await api('/words/' + word.id + '/meaning', 'PUT', { meaning: '旧编辑', revision: word.revision })).status, 409);
  assert.equal(profileRequests.length,3);
  await button('英语学习').click();
  await capability(/词汇积累/).click();
  await page.locator('.word-row').filter({hasText:'legacy expression'}).click();
  await button('重试补全').waitFor();
  assert.equal((await api('/words')).data.find(item=>item.id===legacy.id).meaning,'早先手写释义');
  await button('重试补全').click();
  await page.getByRole('heading',{name:'词义与例句',exact:true}).waitFor();
  const completedLegacy = (await api('/words')).data.find(item=>item.id===legacy.id);
  assert.equal(completedLegacy.meaning,'早先手写释义');
  assert.equal(completedLegacy.profile.senses.length,2);
  assert.equal(profileRequests.length,5);
  for(const name of ['学术英语','组会阅读']){
    await button('新建词集').click();
    await page.getByLabel('词集名称',{exact:true}).fill(name);
    await button('保存词集').click();
    await button('保存词集').waitFor({state:'hidden'});
  }
  await page.locator('.word-row').filter({hasText:'instantiation'}).click();
  await button('收藏词条').click();
  await button('取消收藏').waitFor();
  await page.getByText(/^所属词集/).click();
  for(const name of ['学术英语','组会阅读']){
    const member=page.getByRole('checkbox',{name,exact:true});
    await member.click();
    await until(()=>member.isChecked(),`未加入词集 ${name}`);
  }
  await page.getByText('个人笔记',{exact:true}).click();
  await button('添加笔记').click();
  await page.getByLabel('编辑个人笔记').fill('这里区分抽象模型和它的具体实例。');
  await button('保存笔记').click();
  await button('编辑笔记').waitFor();
  const allBooks=(await api('/wordbooks')).data;
  assert.equal(allBooks.length,2);
  assert.ok(allBooks.every(book=>book.wordIds.length===1&&book.wordIds[0]===word.id));
  const academic=allBooks.find(book=>book.name==='学术英语');
  await page.getByRole('combobox',{name:'词集',exact:true}).selectOption(academic.id);
  await button('重命名').click();
  await page.getByLabel('新名称',{exact:true}).fill('学术词汇');
  await button('保存词集').click();
  await button('保存词集').waitFor({state:'hidden'});
  await page.getByRole('textbox',{name:'搜索生词'}).fill('抽象模型');
  assert.equal(await page.locator('.word-row').count(),1);
  await button('清除搜索').click();
  const notice=button('关闭通知');
  if(await notice.isVisible())await notice.click();
  await page.setViewportSize({width:1320,height:900});
  await page.getByRole('heading',{name:'英语学习',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:join(output,'wordbooks.png')});
  await page.setViewportSize({width:870,height:760});
  assert.equal(await page.locator('.english-page').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await page.setViewportSize({width:1320,height:900});
  await button('复习此词集（1）').click();
  await page.getByText('词集复习 · 学术词汇',{exact:true}).waitFor();
  await button('显示释义 空格').click();
  await page.getByText('词义、例句与搭配',{exact:true}).click();
  await page.getByRole('heading',{name:'词义与例句',exact:true}).waitFor();
  await page.getByRole('button',{name:'认识 3',exact:true}).click();
  await page.getByRole('heading',{name:'本轮复习完成',exact:true}).waitFor();
  await todayProgress({reviewed:1,known:1});
  await button('回到词表').click();
  await page.getByText('复习记录',{exact:true}).click();
  await page.locator('.english-history').getByText('认识',{exact:true}).waitFor();
  await button('归档词条').click();
  await button('已归档 1').click();
  await button('恢复词条').click();
  await button('全部词条 1').click();
  await button('取消收藏').waitFor();
  await page.getByText(/^所属词集/).click();
  await page.getByRole('checkbox',{name:'学术词汇',exact:true}).click();
  await page.getByRole('heading',{name:'没有匹配的词条',exact:true}).waitFor();
  page.once('dialog',dialog=>void dialog.accept());
  await button('删除词集').click();
  await button('删除词集').waitFor({state:'hidden'});
  assert.equal((await api('/wordbooks')).data.length,1);
  const managed=(await api('/words/'+word.id)).data;
  assert.equal(managed.personalNote,'这里区分抽象模型和它的具体实例。');
  assert.equal(managed.favorite,true);
  assert.equal(managed.archived,false);
  await app.close();
  app=null;
  await launch();
  await button('英语学习').click();
  await capability(/词汇积累/).click();
  await button('收藏 1').click();
  assert.equal(await page.locator('.word-row').count(),1);
  await page.getByText('个人笔记',{exact:true}).click();
  await page.getByText(managed.personalNote,{exact:true}).waitFor();
  assert.deepEqual((await api('/wordbooks')).data.map(book=>[book.name,book.wordIds]),[['组会阅读',[word.id]]]);

  const voices=await page.evaluate(()=>window.desktop.englishVoices());
  if(voices.length){
    await button('播放发音').waitFor();
    await page.getByRole('combobox',{name:'语速',exact:true}).selectOption('-4');
    await button('播放发音').click();
    await page.locator('.english-speech audio').evaluate(node=>new Promise((resolve,reject)=>{
      const deadline=setTimeout(()=>reject(new Error('发音没有开始播放')),10000);
      const started=()=>{clearTimeout(deadline);resolve(true)};
      if(!node.paused&&node.readyState>=2)started();
      else node.addEventListener('playing',started,{once:true});
    }));
    await button('停止发音').click();
    await button('播放发音').waitFor();
  }else assert.equal(await button('播放发音').count(),0);

  const savedSchedule=(await api('/words')).data.map(item=>[item.id,item.dueAt,item.interval]);
  await button('复习训练').click();
  await button('专项练习').click();
  const method=page.getByRole('combobox',{name:'练习方式',exact:true});
  const answer=page.getByRole('textbox',{name:'输入单词或短语'});
  await method.selectOption('cloze');
  await page.getByText('The model must satisfy the output ____.',{exact:true}).waitFor();
  await answer.fill('restriction');
  await button('核对答案').click();
  await page.getByText('答案不匹配',{exact:true}).waitFor();
  await page.setViewportSize({width:1320,height:850});
  await page.screenshot({path:join(output,'cloze.png')});
  await method.selectOption('english');
  await page.getByText('a condition that limits what is possible',{exact:true}).waitFor();
  await answer.fill('  CONSTRAINT  ');
  await button('核对答案').click();
  await page.getByText('答对了',{exact:true}).waitFor();
  await method.selectOption('collocation');
  await page.getByText('____ constraint',{exact:true}).waitFor();
  await answer.fill('output');
  await button('核对答案').click();
  await page.getByText('答对了',{exact:true}).waitFor();
  await page.screenshot({path:join(output,'collocation.png')});
  await method.selectOption('synonym');
  await page.getByText('偏重明确施加的限制',{exact:true}).waitFor();
  await page.getByRole('radio',{name:'limitation',exact:true}).check();
  await button('核对答案').click();
  await page.getByText('答案不匹配',{exact:true}).waitFor();
  await page.getByRole('checkbox',{name:'只练错词（1）',exact:true}).waitFor();
  await page.screenshot({path:join(output,'synonym.png')});
  if(voices.length){
    await method.selectOption('listening');
    await button('播放题目').click();
    await button('停止发音').waitFor();
    await button('播放题目').waitFor();
    await page.screenshot({path:join(output,'listening.png')});
  }
  assert.deepEqual((await api('/words')).data.map(item=>[item.id,item.dueAt,item.interval]),savedSchedule);
  await todayProgress({drills:4,correct:2});
  await app.close();
  app=null;
  await launch();
  await button('英语学习').click();
  await capability(/复习训练/).click();
  await button('专项练习').click();
  await page.getByRole('combobox',{name:'练习方式',exact:true}).selectOption('cloze');
  await page.getByRole('checkbox',{name:'只练错词（1）',exact:true}).click();
  await page.getByText('The model must satisfy the output ____.',{exact:true}).waitFor();
  await page.getByRole('textbox',{name:'输入单词或短语'}).fill('constraint');
  await button('核对答案').click();
  await page.getByRole('checkbox',{name:'只练错词（0）',exact:true}).waitFor();
  await button('查看本轮结果').click();
  await page.getByText('答对 1 / 1 题。',{exact:true}).waitFor();
  await page.getByRole('combobox',{name:'练习方式',exact:true}).selectOption('synonym');
  await page.getByRole('checkbox',{name:'只练错词（1）',exact:true}).check();
  await page.getByRole('radio',{name:'restriction',exact:true}).check();
  await button('核对答案').click();
  await page.getByText('答对了',{exact:true}).waitFor();
  await page.getByRole('checkbox',{name:'只练错词（0）',exact:true}).waitFor();

  await button('生词本').click();
  await page.locator('.word-row').filter({hasText:'constraint'}).click();
  const response=page.waitForResponse(res=>res.url().includes(constraintPath+'/profile-preview')&&res.request().method()==='POST');
  await button('重新生成整条词典').click();
  const regenerated=await(await response).json();
  const comparison=page.getByRole('region',{name:'词典更新对照',exact:true});
  await comparison.waitFor();
  assert.equal(await button('保存所选更新（0）').isDisabled(),true);
  const protectedItem=comparison.getByRole('checkbox',{name:/英式音标/});
  await protectedItem.check();
  assert.equal(await button('保存所选更新（1）').isDisabled(),true);
  assert.equal((await api(constraintPath+'/profile-preview','PATCH',{
    revision:regenerated.revision,draft:regenerated.draft,selected:['ukPhonetic:0'],replaceProtected:false,
  })).status,409);
  await protectedItem.uncheck();
  await comparison.getByRole('checkbox',{name:/学术用法/}).check();
  await page.setViewportSize({width:1370,height:950});
  await comparison.scrollIntoViewIfNeeded();
  await page.screenshot({path:join(output,'profile-comparison.png')});
  await button('保存所选更新（1）').click();
  await page.getByText('已保存 1 项词典更新',{exact:true}).waitFor();
  const afterRegeneration=(await api(constraintPath)).data;
  assert.equal(afterRegeneration.profile.academicUsage,'可用于讨论约束优化问题的可行解。');
  assert.equal(afterRegeneration.profile.ukPhonetic,editedConstraint.profile.ukPhonetic);
  assert.equal(afterRegeneration.profile.senses[1].example,editedConstraint.profile.senses[1].example);
  assert.equal(afterRegeneration.meaning,editedConstraint.meaning);
  assert.equal(afterRegeneration.profile.fieldReviews['ukPhonetic:0'].origin,'manual');
  assert.equal(profileRequests.filter(item=>item.term==='constraint').length,2);

  await button('文献库').click();
  await openPaper(id);
  await selectText('model');
  await openCapture();await confirmCapture();
  await until(()=>profileRequests.some(item=>item.term==='model'),'后台补全未开始');
  await button('取消补全').click();
  await page.getByText('已取消补全',{exact:true}).waitFor();
  await until(()=>sawCancelledCapture,'模型连接未取消');
  assert.equal((await api('/words')).data.find(item=>item.term==='model').occurrences.length,1);
  assert.equal((await api('/words')).data.find(item=>item.term==='model').profile,undefined);
  await button('返回文献库').click();
  await button('英语学习').click();
  await capability(/词汇积累/).click();
  await page.locator('.word-row').filter({hasText:'model'}).click();
  await page.getByText('已取消自动补全，词条和出处已保留。',{exact:true}).waitFor();
  await button('重试补全').click();
  await page.getByRole('heading',{name:'词义与例句',exact:true}).waitFor();
  assert.equal(profileRequests.filter(item=>item.term==='model').length,2);

  const jsonFile=join(root,'词库备份.json');
  const csvFile=join(root,'词表.csv');
  const importFile=join(root,'导入样例.csv');
  await writeFile(importFile,'\ufeffterm,meaning,partOfSpeech,collocations\nconstraint,已有词\n,无效行\ncoalesce,"合并,合用",动词,coalesce groups\n','utf8');
  const openFile=path=>app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},path);
  const saveFile=path=>app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},path);
  await button('生词本').click();
  await button('导入导出').click();
  await saveFile(jsonFile);
  await button('导出 JSON 备份').click();
  await page.getByText('JSON 词库备份已保存',{exact:true}).waitFor();
  const backup=JSON.parse(await readFile(jsonFile,'utf8'));
  assert.equal(backup.format,'zhiyu-vocabulary');
  assert.equal(backup.words.length,4);
  assert.equal(backup.occurrences.length,3);
  assert.ok(backup.reviews.some(row=>row.wordId===word.id&&row.rating==='known'));
  await saveFile(csvFile);
  await button('导出 CSV 词表').click();
  await page.getByText('CSV 词表已保存',{exact:true}).waitFor();
  assert.ok((await readFile(csvFile,'utf8')).startsWith('\ufeffterm,meaning,partOfSpeech,collocations'));
  await openFile(importFile);
  await button('选择词库文件').click();
  const preview=page.getByRole('region',{name:'导入预览',exact:true});
  await preview.getByText('coalesce',{exact:false}).waitFor();
  assert.equal((await api('/words')).data.length,4);
  assert.deepEqual(await preview.locator('dd').allTextContents(),['1','1','1']);
  await preview.getByText('查看跳过项和无效行').click();
  await page.screenshot({path:join(output,'vocabulary-preview.png')});
  await button('确认导入').click();
  await page.getByRole('region',{name:'导入结果',exact:true}).waitFor();
  assert.equal((await api('/words')).data.find(item=>item.term==='coalesce').meaning,'合并,合用');
  assert.notEqual((await api('/words')).data.find(item=>item.term==='constraint').meaning,'已有词');
  const progress = await todayProgress({collected:4,reviewed:1,known:1,drills:6,correct:4,reading:1,writing:1,context:1});
  await importProgressHistory();
  await button('学习首页').click();
  const progressNotice=button('关闭通知');
  if(await progressNotice.isVisible())await progressNotice.click();
  await page.setViewportSize({width:1450,height:930});
  await expectProgressMetric('专项练习','6 题');
  await expectProgressMetric('词卡复习','1 次');
  await expectProgressMetric('原句辨义','1 次');
  const dayButton = (day, total) => learningProgress().getByRole('button',{name:`${day}，${total} 次学习活动`,exact:true});
  const yesterday = dateLabel(localReviewDate(1));
  await dayButton(yesterday,8).click();
  await expectProgressMetric('词卡复习','8 次');
  await dayButton(dateLabel(localReviewDate(4)),0).click();
  await progressDetails().getByText('当天没有学习记录。',{exact:true}).waitFor();
  await dayButton(progress.date,14).click();
  await expectProgressMetric('专项练习','6 题');
  await page.screenshot({path:join(output,'learning-progress.png')});
  const progressMetric = learningProgress().getByRole('combobox',{name:'图表指标',exact:true});
  await progressMetric.selectOption('review');
  const reviewDay = learningProgress().getByRole('button',{name:`${yesterday}，词卡认识率 75%`,exact:true});
  await reviewDay.click();
  await expectProgressMetric('词卡复习','8 次');
  await page.screenshot({path:join(output,'learning-review-trend.png')});
  await progressMetric.selectOption('drill');
  await learningProgress().getByRole('button',{name:`${progress.date}，专项答对率 67%`,exact:true}).waitFor();
  await progressMetric.selectOption('activity');
  await learningProgress().getByRole('button',{name:'近 30 天',exact:true}).click();
  await dayButton(dateLabel(localReviewDate(28)),3).click();
  await expectProgressMetric('词卡复习','3 次');
  await page.screenshot({path:join(output,'learning-progress-30-days.png')});
  await page.setViewportSize({width:870,height:800});
  assert.equal(await page.locator('.english-page').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await learningProgress().getByRole('button',{name:'近 7 天',exact:true}).click();
  await dayButton(progress.date,14).click();
  await expectProgressMetric('专项练习','6 题');
  assert.equal(await page.locator('.english-page').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  await page.screenshot({path:join(output,'learning-progress-narrow.png')});

  await app.close();app=null;
  await launch('restored-wordbook');
  await page.evaluate(()=>localStorage.setItem('rdnext.metadata.disabled','true'));
  await button('英语学习').click();
  await capability(/词汇积累/).click();
  await button('导入导出').click();
  await openFile(jsonFile);
  await button('选择词库文件').click();
  await page.getByRole('region',{name:'导入预览',exact:true}).getByText(/有 3 条出处/).waitFor();
  assert.equal((await api('/words')).data.length,0);
  await button('确认导入').click();
  await page.getByRole('region',{name:'导入结果',exact:true}).waitFor();
  const restored=(await api('/words/'+word.id)).data;
  assert.equal(restored.personalNote,managed.personalNote);
  assert.equal(restored.favorite,true);
  assert.equal(restored.dueAt,managed.dueAt);
  assert.deepEqual(restored.occurrences.map(item=>[item.page,item.quote,item.available]),[[1,sentence,false],[2,sentence2,false]]);
  assert.equal(restored.occurrences[0].after,contextAfter);
  assert.deepEqual((await api('/wordbooks')).data.map(book=>[book.name,book.wordIds]),[['组会阅读',[word.id]]]);
  assert.equal((await api('/words/'+word.id+'/reviews')).data[0].rating,'known');
  assert.equal((await api(constraintPath)).data.profile.fieldReviews['synonyms:0'].confirmed,true);
  await page.screenshot({path:join(output,'vocabulary-result.png')});
  await openFile(file);
  await button('文献库').click();
  await button('导入 PDF').click();
  await button('选择 PDF 文件').click();
  await button('完成').click();
  assert.equal((await api('/words/'+word.id)).data.occurrences[0].available,true);
  await button('英语学习').click();
  await page.setViewportSize({width:1320,height:900});
  await page.getByRole('region',{name:'每日背词',exact:true}).getByRole('button',{name:/今日新背/}).click();
  await button('加入六级备考词书').click();
  const queue=page.locator('.english-daily-queue');
  await until(async()=>((await api('/wordbooks')).data.find(book=>book.name==='六级备考词书')?.wordIds.length||0)>5000,'六级词书未完整加入');
  await until(async()=>await queue.locator('ol > li').count()===20,'每日新词清单未显示 20 个词');
  assert.equal(await queue.locator('ol > li').count(),20);
  await page.screenshot({path:join(output,'cet6-new-words.png')});
  await button('开始背新词').click();
  const studyCard=page.getByRole('region',{name:'生词复习卡',exact:true});
  const studyTerm=await studyCard.locator('.flashcard h2').textContent();
  await button('显示释义 空格').click();
  await button('不认识 1').click();
  await button('回到词表').click();
  await until(async()=>await queue.locator('ol > li').count()===19,'词卡评分后每日新词数量未扣减');
  await queue.getByRole('button',{name:/今日待复习/}).click();
  await until(async()=>await queue.locator('ol > li').count()===1,'评分为不认识的词未进入到期清单');
  await queue.locator('ol > li').filter({has:page.getByText(studyTerm,{exact:true})}).waitFor();
  await page.screenshot({path:join(output,'cet6-due-words.png')});
  const lookupLemma=await api('/words/lemma?term=STUDIES');
  assert.equal(lookupLemma.data.lemma,'study');
  const existing=(await api('/words')).data.find(item=>item.term===studyTerm);
  const duplicate=(await api('/words','POST',{term:studyTerm.toUpperCase()})).data;
  assert.equal(duplicate.id,existing.id);
  const shortConnection=(await api('/translation/connections','POST',{baseURL:modelURL,name:'本地短文验收模型'})).data;
  assert.ok(shortConnection.id);
  await page.evaluate(id=>localStorage.setItem('rdnext.translation.choice',JSON.stringify({connection:id,connectionRevision:1,model:'english-fixture',effort:''})),shortConnection.id);
  await button('用已背词做短文测验').click();
  await button('生成短文与题目').click();
  await page.getByRole('heading',{name:'A better way to learn',exact:true}).waitFor();
  if((await page.evaluate(()=>window.desktop.englishVoices())).length){
    await page.getByLabel('听力模式',{exact:true}).check();
    assert.equal(await page.locator('.english-passage-text p[lang=en]').count(),0);
    await button('播放短文').click();
    await until(()=>page.locator('.english-passage-text audio').evaluate(node=>!node.paused&&node.readyState>=2),'短文朗读未开始播放');
    await button('停止发音').click();
    await page.getByLabel('听力模式',{exact:true}).uncheck();
  }
  await page.getByRole('radio',{name:'A question',exact:true}).check();
  await page.getByRole('radio',{name:'Easy to understand',exact:true}).check();
  await page.getByLabel(/句子翻译/).fill('他们决定下周再见。');
  await page.getByRole('textbox',{name:/^英语表达/}).fill('Learners can share examples with each other.');
  await button('提交并核对').click();
  await page.getByText('单选答对 2 / 2。翻译与表达请对照参考答案。',{exact:true}).waitFor();
  await page.getByRole('heading',{name:'AI 短文测验',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:join(output,'cet6-passage.png')});
  await button('背词计划').click();
  const allBeforePriority=(await api('/words')).data;
  const shared=allBeforePriority.find(item=>item.term==='increase');
  assert.ok(shared);
  const graded=(await api('/words/'+shared.id,'PATCH',{rating:'known',revision:shared.revision})).data.word;
  assert.ok(graded.firstReviewedAt);
  await button('加入六级高频词和短语').click();
  const scopeSelect=page.locator('.english-study-tools label').filter({hasText:'背词范围'}).locator('select');
  const priorityWords=queue.locator('ol strong');
  await until(async()=>await scopeSelect.inputValue()==='cet6-priority'&&(await priorityWords.count())===19,'优先词书与每日新词未刷新');
  const installedBooks=(await api('/wordbooks')).data;
  const frequency=installedBooks.find(item=>item.name==='六级高频词 500');
  const phrases=installedBooks.find(item=>item.name==='六级常用短语');
  const full=installedBooks.find(item=>item.name==='六级备考词书');
  assert.equal(frequency.wordIds.length,500);
  assert.equal(phrases.wordIds.length,186);
  assert.ok(frequency.wordIds.includes(shared.id)&&full.wordIds.includes(shared.id));
  assert.deepEqual((await api('/words/'+shared.id)).data,graded);
  assert.deepEqual((await api('/words/'+shared.id+'/reviews')).data.map(entry=>entry.rating),['known']);
  assert.deepEqual(await priorityWords.allTextContents().then(words=>words.slice(0,3)),['require','cognitive','take into account']);
  await page.screenshot({path:join(output,'cet6-priority.png')});
  await scopeSelect.selectOption(phrases.id);
  await until(async()=>await priorityWords.first().textContent()==='take into account','独立短语范围未生效');
  await page.screenshot({path:join(output,'cet6-phrases.png')});
  await scopeSelect.selectOption(frequency.id);
  await until(async()=>await priorityWords.first().textContent()==='require','独立高频词范围未生效');
  const repeatAdd=await api('/wordbooks/cet6/priority','POST',{});
  assert.equal(repeatAdd.status,200);
  assert.deepEqual((await api('/wordbooks')).data,installedBooks);
  assert.deepEqual(errors, []);
  await writeFile(join(output, 'summary.json'), JSON.stringify({ passed: true, root, word: saved, profileRequests, profileItemRequests, practiceRequests, progress, voices, errors }, null, 2));
  console.log('Word capture passed in ' + output);
} catch (error) {
  console.error(error);
  if (page) await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  finishFirst();
  if (app) await app.close();
  modelServer.closeAllConnections();
  modelServer.close();
}
