import { useState } from 'react';
import { ArrowRight, BookOpen, Layers3, RotateCcw, Sparkles } from 'lucide-react';
import type { Word, Wordbook } from './api';
import { isMastered, useWordbooks } from './EnglishLibrary';
import { wordIsDue } from './EnglishReview';

export const cet6BookId = '647444b43feb41c69174394c3160916e';
export const cet6FrequencyBookId = '5447e27861774f7c904634f79588d8ed';
export const cet6PhrasesBookId = 'bc6055ae760444acbf898824eab5cfa1';
export const cet6PriorityScope = 'cet6-priority';
export const cet6PriorityLabel = '六级优先（高频词＋短语）';
export const cet6PresetIds = new Set([cet6BookId,cet6FrequencyBookId,cet6PhrasesBookId]);
export type DailyKind = 'new' | 'due';
export type EnglishEntry = 'review' | DailyKind;
export type StudyPreset = 'full' | 'priority';
const limitKey = 'rdnext.english.daily-new-limit';
const scopeKey = 'rdnext.english.daily-study-scope';
const limits = [5, 10, 20, 30, 50];

export function dailyLimit() {
  try {
    const size = Number(localStorage.getItem(limitKey));
    if(limits.includes(size))return size;
  } catch {}
  return 20;
}

export function rememberDailyLimit(limit:number) {
  try { localStorage.setItem(limitKey,String(limit)); } catch {}
}

export function storedStudyScope() {
  try { return localStorage.getItem(scopeKey) ?? undefined; }
  catch { return undefined; }
}

export function rememberStudyScope(scope: string) {
  try { localStorage.setItem(scopeKey,scope); } catch {}
}

export function combinedCET6Words(frequency: Word[], phrases: Word[], clock: number) {
  const currentNew=(words:Word[])=>words.filter(word=>!word.lastRating&&wordIsDue(word,clock));
  const vocabulary=currentNew(frequency);
  const expressions=currentNew(phrases);
  const order:Word[]=[];
  for(let slot=0;slot<Math.max(Math.ceil(vocabulary.length/2),expressions.length);slot++){
    order.push(...vocabulary.slice(slot*2,slot*2+2),...expressions.slice(slot,slot+1));
  }
  return [...new Map([...order,...frequency,...phrases].map(word=>[word.id,word])).values()];
}

export function dailyWordPlan(words: Word[], clock: number, limit: number) {
  const morning = new Date(clock);
  morning.setHours(0,0,0,0);
  const studied = words.filter(word=>Boolean(word.lastRating));
  const learnedToday = studied.filter(word=>Date.parse(word.firstReviewedAt||'')>=morning.getTime()).length;
  const dueItems = words.filter(word=>wordIsDue(word,clock));
  return {
    studied, learnedToday, mastered:studied.filter(isMastered).length,
    newWords:dueItems.filter(word=>!word.lastRating).slice(0,Math.max(0,limit-learnedToday)),
    dueWords:dueItems.filter(word=>Boolean(word.lastRating)).toSorted((a,b)=>Date.parse(a.dueAt)-Date.parse(b.dueAt)),
  };
}

export function resolveStudyScope(words: Word[], books: Wordbook[], preferred: string | undefined, clock: number) {
  const full=books.find(book=>book.id===cet6BookId);
  const high=books.find(book=>book.id===cet6FrequencyBookId);
  const phrases=books.find(book=>book.id===cet6PhrasesBookId);
  const fallback=high||phrases?cet6PriorityScope:full?.id||'';
  const requested=preferred??fallback;
  const scope=requested===''||books.some(book=>book.id===requested)||(requested===cet6PriorityScope&&(high||phrases))
    ? requested : fallback;
  const book=books.find(item=>item.id===scope);
  const wordByID=new Map(words.map(word=>[word.id,word]));
  const members=(item:Wordbook|undefined)=>item?.wordIds.flatMap(id=>wordByID.get(id)||[])||[];
  const selected=scope===cet6PriorityScope?combinedCET6Words(members(high),members(phrases),clock):book?members(book):words;
  return {scope,book,wordByID,words:selected,name:scope===cet6PriorityScope?cet6PriorityLabel:book?.name};
}

export function WorkbenchEnglish({words,open}: {words:Word[];open:(kind:DailyKind)=>void}) {
  const library=useWordbooks();
  const now=Date.now();
  const {words:selected,name}=resolveStudyScope(words.filter(word=>!word.archived),library.books,storedStudyScope(),now);
  const plan=dailyWordPlan(selected,now,dailyLimit());
  return <section className="home-english" aria-labelledby="home-english-title">
    <h2 id="home-english-title"><BookOpen size={20} aria-hidden="true"/>英语学习</h2>
    {name&&<p className="home-english-scope">{name}</p>}
    <button type="button" onClick={()=>open('new')}><Layers3 size={18}/><span>今日新背</span>{library.loaded&&<b>{plan.newWords.length}</b>}<ArrowRight size={16}/></button>
    <button type="button" onClick={()=>open('due')}><RotateCcw size={18}/><span>今日待复习</span>{library.loaded&&<b>{plan.dueWords.length}</b>}<ArrowRight size={16}/></button>
  </section>;
}

export function DailyStudyEntry({plan,scopeName,open,passage}:{
  plan:ReturnType<typeof dailyWordPlan>;scopeName?:string;open:(kind:DailyKind)=>void;passage:()=>void;
}) {
  return <section className="english-study-strip" aria-label="每日背词">
    <button type="button" onClick={()=>open('new')}><Layers3 size={18}/><span><strong>今日新背</strong><small>{scopeName||'查看新词清单'}</small></span><b>{plan.newWords.length}</b></button>
    <button type="button" onClick={()=>open('due')}><RotateCcw size={18}/><span><strong>今日待复习</strong><small>查看到期词清单</small></span><b>{plan.dueWords.length}</b></button>
    <button type="button" onClick={passage}><Sparkles size={18}/><span><strong>AI 短文测验</strong><small>用背过的词练听读译写</small></span><ArrowRight size={17}/></button>
  </section>;
}

export function EnglishDailyStudy({plan,words,books,scope,scopeName,kind,limit,installing,error,changeKind,changeBook,changeLimit,install,start,openWord,passage}:{
  plan:ReturnType<typeof dailyWordPlan>;words:Word[];books:Wordbook[];scope:string;scopeName?:string;kind:DailyKind;limit:number;
  installing?:StudyPreset;error:string;changeKind:(kind:DailyKind)=>void;changeBook:(id:string)=>void;changeLimit:(limit:number)=>void;
  install:(preset:StudyPreset)=>void;start:(items:Word[])=>void;openWord:(word:Word)=>void;passage:()=>void;
}) {
  const [visible,setVisible]=useState(100);
  const queue=kind==='new'?plan.newWords:plan.dueWords;
  const total=words.length;
  const hasHigh=books.some(item=>item.id===cet6FrequencyBookId);
  const hasPhrases=books.some(item=>item.id===cet6PhrasesBookId);
  const orderedBooks=books.toSorted((a,b)=>Number(cet6PresetIds.has(b.id))-Number(cet6PresetIds.has(a.id)));
  const source=scope===cet6BookId?'ECDICT 六级标签':scope===cet6FrequencyBookId?'CET-6 Vocabulary 真题词频表':
    scope===cet6PhrasesBookId?'2ndLA 六级短语清单':scope===cet6PriorityScope?'CET-6 Vocabulary 真题词频表及 2ndLA 六级短语清单':'';
  return <section className="english-capability english-daily-study" aria-labelledby="english-study-title">
    <header className="english-capability-header"><div><h2 id="english-study-title">背词计划</h2>
      <p>新词学过一轮后，按评分排入后续复习。</p></div>
      <div className="study-actions">
        {(!hasHigh||!hasPhrases)&&<button className="primary" disabled={Boolean(installing)} onClick={()=>install('priority')}>
          <BookOpen size={17}/>{installing==='priority'?'正在加入高频词和短语…':'加入六级高频词和短语'}
        </button>}
        {!books.some(item=>item.id===cet6BookId)&&<button className="secondary" disabled={Boolean(installing)} onClick={()=>install('full')}>
          <BookOpen size={17}/>{installing==='full'?'正在加入完整词书…':'加入六级备考词书'}
        </button>}
      </div>
    </header>
    {error&&<p role="alert" className="error">{error}</p>}
    <div className="english-surface english-study-overview">
      <div className="english-study-tools">
        <label>背词范围 <select value={scope} onChange={event=>{setVisible(100);changeBook(event.target.value)}}>
          {(hasHigh||hasPhrases)&&<option value={cet6PriorityScope}>{cet6PriorityLabel}</option>}
          {orderedBooks.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          <option value="">所有生词</option>
        </select></label>
        <label>每天新背 <select value={limit} onChange={event=>changeLimit(Number(event.target.value))}>
          {limits.map(value=><option key={value} value={value}>{value} 个</option>)}
        </select></label>
        <button className="quiet" onClick={passage}><Sparkles size={16}/>用已背词做短文测验</button>
      </div>
      <div className="english-book-progress">
        <span><strong>{scopeName||'全部生词'}</strong>　已学 {plan.studied.length} / {total}</span>
        <progress max={total||1} value={plan.studied.length} aria-label="词书学习进度"/>
        <span>未学 {total-plan.studied.length}　学习中 {plan.studied.length-plan.mastered}　已掌握 {plan.mastered}</span>
        {source&&<small>词表来源 {source}</small>}
      </div>
    </div>
    <section className="english-surface english-daily-queue" aria-label={kind==='new'?'今日新词清单':'今日到期清单'}>
      <header className="english-capability-header">
        <div className="segmented" aria-label="每日词表类型">
          <button aria-pressed={kind==='new'} onClick={()=>{setVisible(100);changeKind('new')}}>今日新背 {plan.newWords.length}</button>
          <button aria-pressed={kind==='due'} onClick={()=>{setVisible(100);changeKind('due')}}>今日待复习 {plan.dueWords.length}</button>
        </div>
        <button className="primary" disabled={!queue.length} onClick={()=>start(queue)}>{kind==='new'?'开始背新词':'开始复习'}</button>
      </header>
      {kind==='new'&&<p className="quiet-text">今天已新背 {plan.learnedToday} / {limit} 个</p>}
      {queue.length ? <ol className="english-daily-list">{queue.slice(0,visible).map(word=><li key={word.id}>
        <button type="button" onClick={()=>openWord(word)}>
          <strong lang="en">{word.term}</strong><span>{(word.meaning||word.occurrences?.find(item=>item.explanation)?.explanation||'').split('\n')[0]}</span>
          <ArrowRight size={15} aria-hidden="true"/>
        </button>
      </li>)}</ol> : <p className="quiet-text">{kind==='due'?'当前没有到期的旧词。':plan.learnedToday>=limit?'今天的新词计划已完成。':'当前范围里没有可背的新词。可加入词书，或先补全生词释义。'}</p>}
      {queue.length>visible&&<button className="quiet" onClick={()=>setVisible(n=>n+100)}>显示更多词</button>}
    </section>
  </section>;
}
