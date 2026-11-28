import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, Check, Undo2 } from 'lucide-react';
import { api, message, type Word } from './api';
import { WordProfileContent } from './EnglishProfile';
import { WordSpeech } from './EnglishSpeech';

export function canReviewWord(word: Word) {
  return Boolean(word.meaning.trim() || word.occurrences?.some(item=>item.explanation.trim()));
}

export function wordIsDue(word: Word, clock = Date.now()) {
  return !word.archived && canReviewWord(word) && Date.parse(word.dueAt) <= clock;
}

export const ratings = [{id:'again',label:'不认识'},{id:'hard',label:'模糊'},{id:'known',label:'认识'}] as const;
type Rating = typeof ratings[number]['id'];
type ReviewResult = {word:Word;reviewId:string};
type Stats = {known:number;hard:number;again:number;total:number};
type Undo = {word:Word;reviewId:string;repeat:string[]};

export function EnglishReview({words,bookName,sessionTitle,update,source,close,report}: {
  words:Word[]; bookName?:string; sessionTitle?:string; update:(word:Word)=>void; source:(id:string,page:number)=>void; close:()=>void; report:(text:string)=>void;
}) {
  const [revealed,setRevealed] = useState('');
  const [origin,setOrigin] = useState('');
  const [repeat,setRepeat] = useState<string[]>([]);
  const [last,setLast] = useState<Undo>();
  const [busy,setBusy] = useState(false);
  const [stats,setStats] = useState<Stats>();
  const [clock,setClock] = useState(Date.now);
  const [sessionSize] = useState(()=>words.filter(word=>wordIsDue(word,clock)).length);
  const region = useRef<HTMLElement>(null);
  const writing = useRef(false);
  const order = new Map<string,number>();
  for (const [index,id] of repeat.entries()) order.set(id,index);
  const exhausted = new Set(repeat.filter((id,index)=>repeat.indexOf(id)!==index));
  const due = words.filter(word=>wordIsDue(word,clock));
  const ranking = new Map(words.map((word,index)=>[word.id,index]));
  const queue = due.filter(word=>!exhausted.has(word.id))
    .toSorted((a,b)=>(order.get(a.id)??-1)-(order.get(b.id)??-1)||
      (sessionTitle ? ranking.get(a.id)!-ranking.get(b.id)! : a.dueAt.localeCompare(b.dueAt)||a.id.localeCompare(b.id)));
  const current = queue[0];
  const occurrences = current?.occurrences || [];
  const example = occurrences.find(o=>o.id===origin) || occurrences.find(o=>o.explanation) || occurrences[0];
  const showAnswer = current?.id===revealed;

  useEffect(()=>{region.current?.focus()},[]);
  useEffect(()=>{
    const tick = window.setInterval(()=>setClock(Date.now()),30000);
    return ()=>window.clearInterval(tick);
  },[]);
  useEffect(()=>{
    const start = new Date(clock); start.setHours(0,0,0,0);
    const next = new Date(start); next.setDate(next.getDate()+1);
    const request = new AbortController();
    const query = new URLSearchParams({from:start.toISOString(),until:next.toISOString()});
    void api<Stats>('/words/reviews?'+query,'GET',undefined,request.signal).then(setStats).catch(err=>{
      if (!request.signal.aborted) report(message(err));
    });
    return ()=>request.abort();
  },[clock,last]);

  async function score(rating:Rating) {
    if (!current || !showAnswer || writing.current) return;
    writing.current=true; setBusy(true);
    try {
      const result = await api<ReviewResult>('/words/'+current.id,'PATCH',{rating,revision:current.revision});
      setLast({word:current,reviewId:result.reviewId,repeat});
      if (rating==='again') setRepeat([...repeat,current.id]);
      update(result.word);
      setRevealed(''); setOrigin('');
      setClock(Date.now());
      region.current?.focus();
    } catch (err) { report(message(err)); }
    finally { writing.current=false; setBusy(false); }
  }

  async function undo() {
    if (!last || writing.current) return;
    writing.current=true; setBusy(true);
    try {
      update(await api<Word>('/words/'+last.word.id+'/review/undo','POST',{reviewId:last.reviewId}));
      setRepeat(last.repeat); setLast(undefined); setRevealed(''); setOrigin(''); setClock(Date.now());
      region.current?.focus();
    } catch (err) { report(message(err)); }
    finally { writing.current=false; setBusy(false); }
  }

  return <section ref={region} tabIndex={0} className="word-review" aria-label="生词复习卡"
    onKeyDown={e=>{
      if (!current||busy||e.target!==e.currentTarget||e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey) return;
      if (e.key===' '&&!showAnswer){e.preventDefault();setRevealed(current.id)}
      const rating=ratings[Number(e.key)-1];
      if (showAnswer&&rating){e.preventDefault();void score(rating.id)}
    }}>
    <div className="review-session"><div><h2>{sessionTitle||(bookName?`词集复习 · ${bookName}`:'今日复习')}</h2><p role="status">{sessionTitle?'本轮剩余':'待复习'} {queue.length} 个{stats&&!bookName? ` · 今天已评 ${stats.total} 个`:''}</p>
      {sessionTitle&&sessionSize>0&&<progress className="review-session-progress" max={sessionSize} value={Math.max(0,sessionSize-queue.length)} aria-label="本轮词卡进度"/>}
    </div>
      <button className="quiet" onClick={close}><ArrowLeft size={15}/>回到词表</button></div>
    {stats && !bookName && <p className="quiet-text">认识 {stats.known} 次 · 模糊 {stats.hard} 次 · 不认识 {stats.again} 次</p>}
    {current ? <><div className="flashcard">
      <p className="english-flashcard-stage">{showAnswer?'释义与原句':'回忆词义'}</p><h2 lang="en">{current.term}</h2>
      <WordSpeech key={current.id} text={current.term}/>
      {current.profile&&(current.profile.ukPhonetic||current.profile.usPhonetic)&&<p className="quiet-text">{[current.profile.ukPhonetic&&'英 '+current.profile.ukPhonetic,current.profile.usPhonetic&&'美 '+current.profile.usPhonetic].filter(Boolean).join('　')}</p>}
      {occurrences.length>1 && <label className="english-origin-picker">练习原句 <select value={example?.id} onChange={e=>setOrigin(e.target.value)}>
        {occurrences.map(o=><option key={o.id} value={o.id}>{o.paperTitle} · 第 {o.page} 页</option>)}
      </select></label>}
      {example?.quote && <blockquote lang="en">{example.quote}</blockquote>}
      {showAnswer ? <div className="english-review-answer"><p className="word-definition">{example?.explanation || current.meaning || '这个出处还没有补充释义。'}</p>
        {example?.explanation&&current.meaning&&<p>通用释义　{current.meaning}</p>}
        {current.partOfSpeech&&<p className="quiet-text">{current.partOfSpeech}</p>}
        {current.profile&&<details><summary>词义、例句与搭配</summary><WordProfileContent profile={current.profile}/></details>}
        {example?.available && <button className="quiet" onClick={()=>source(example.paperId,example.page)}><BookOpen size={15}/>原文第 {example.page} 页</button>}</div>
        : <button className="secondary review-reveal" onClick={()=>{setRevealed(current.id);region.current?.focus()}}>显示释义 <kbd>空格</kbd></button>}
    </div>
    {showAnswer && <div className="word-actions">{ratings.map(({id,label},index)=><button key={id} className={id==='known'?'primary':'secondary'}
      disabled={busy} onClick={()=>void score(id)}>{label} <kbd>{index+1}</kbd></button>)}</div>}</>
      : <div className="review-finished"><Check size={30}/><h2>本轮复习完成</h2>
        <p>{due.length ? `还有 ${due.length} 个词可在下一轮再练。` : '当前没有到期词条。'}</p>
        {due.length>0 && <button className="secondary" onClick={()=>{setRepeat([]);setLast(undefined);region.current?.focus()}}>再练一轮</button>}</div>}
    {last && <button className="quiet english-undo-rating" disabled={busy} onClick={()=>void undo()}><Undo2 size={15}/>撤销最近评分</button>}
  </section>;
}
