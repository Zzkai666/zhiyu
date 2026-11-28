import { useEffect, useRef, useState } from 'react';
import { BookOpen, FileText, ListChecks, Quote, RotateCcw } from 'lucide-react';
import { message, type Word, type WordOccurrence } from './api';
import { learningChoice, modelLabel, requestEnglishPractice } from './EnglishAISettings';
import { EnglishProgressSaveNotice, useEnglishProgressRecorder } from './EnglishProgressRecorder';
import { Empty } from './ui';

type PracticeInput=Parameters<typeof requestEnglishPractice>[0];

export function usePracticeRequest<T>(received?:()=>void) {
  const [response,setResponse]=useState<{result:T;model:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const current=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>current.current?.abort(),[]);
  async function submit(input:PracticeInput) {
    if(current.current)return;
    const controller=new AbortController();
    current.current=controller;setBusy(true);setError('');setResponse(undefined);
    try{
      const result=await requestEnglishPractice<T>(input,controller.signal);
      if(!controller.signal.aborted){
        setResponse(result);
        received?.();
      }
    }catch(err){
      if(!controller.signal.aborted)setError(message(err));
    }finally{current.current=undefined;setBusy(false)}
  }
  return {response,busy,error,submit,cancel:()=>current.current?.abort()};
}

const writingGoals={
  general:'日常表达',academic:'学术写作',email:'英文邮件',presentation:'组会汇报',
};
type WritingGoal=keyof typeof writingGoals;
type WritingFeedback={revision:string;notes:string[];exercise:string};
const writingKey='rdnext.english.writing-draft';

function storedDraft():{text:string;goal:WritingGoal} {
  try{
    const saved=JSON.parse(localStorage.getItem(writingKey)||'null');
    if(saved&&typeof saved.text==='string'&&Object.hasOwn(writingGoals,saved.goal))return saved;
  }catch {}
  return {text:'',goal:'academic'};
}

export function EnglishWriting({settings}:{settings:()=>void}) {
  const [draft,setDraft]=useState(storedDraft);
  const [submitted,setSubmitted]=useState<typeof draft>();
  const [storageError,setStorageError]=useState(false);
  const progress=useEnglishProgressRecorder();
  const request=usePracticeRequest<WritingFeedback>(()=>progress.record({kind:'writing'}));
  const choice=learningChoice('writing');
  useEffect(()=>{
    try{localStorage.setItem(writingKey,JSON.stringify(draft));setStorageError(false)}
    catch{setStorageError(true)}
  },[draft]);
  const result=request.response?.result;
  return <section className="english-capability" aria-labelledby="english-writing-title">
    <header className="english-capability-header"><div><h2 id="english-writing-title">英语表达</h2>
      <p>选择写作场景，查看改写和逐条建议。</p></div>
    </header>
    <div className="english-exercise-grid english-editor-workspace">
      <form className="form english-surface english-input-panel" onSubmit={e=>{
        e.preventDefault();setSubmitted(draft);
        void request.submit({kind:'writing',goal:draft.goal,text:draft.text.trim()});
      }}>
        <label>练习场景 <select value={draft.goal} onChange={e=>setDraft({...draft,goal:e.target.value as WritingGoal})}>
          {Object.entries(writingGoals).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>我的英文草稿<textarea lang="en" rows={7} maxLength={1800} value={draft.text}
          onChange={e=>setDraft({...draft,text:e.target.value})} placeholder="写下想用英文表达的内容"/></label>
        <div className="english-input-meta"><span>{storageError?'本机暂时无法保存草稿，请自行保留。':'草稿已保存在本机'}</span><span>{draft.text.length} / 1800</span></div>
        <div className="study-actions">
          <button className="primary" type="submit" disabled={request.busy||!choice.model||!draft.text.trim()}>{request.busy?'正在分析…':'获取表达反馈'}</button>
          {request.busy&&<button className="secondary" type="button" onClick={request.cancel}>取消</button>}
        </div>
        {choice.model?<small className="quiet-text">{modelLabel(choice)}</small>:<button className="quiet" type="button" onClick={settings}>配置表达模型</button>}
        {request.error&&<p role="alert" className="error">{request.error}</p>}
        <EnglishProgressSaveNotice progress={progress}/>
      </form>
      <section className="english-surface english-output-panel" aria-label="表达反馈" aria-live="polite">
        <h3><ListChecks size={18}/>反馈与改写</h3>
        {result ? <>
          {submitted&&(submitted.text!==draft.text||submitted.goal!==draft.goal)&&<p className="english-result-note">这份反馈对应上次提交的草稿。</p>}
          <h4>建议改写</h4>
          <p className="english-response" lang="en">{result.revision}</p>
          {result.notes.length>0&&<><h4>修改建议</h4><ul className="english-feedback-list">{result.notes.map((note,index)=><li key={index}>{note}</li>)}</ul></>}
          <h4>再写一次</h4><p>{result.exercise}</p>
          <small className="quiet-text">AI 反馈 · {request.response?.model}</small>
        </>:<div className="english-output-empty"><FileText size={29}/><p role={request.busy?'status':undefined}>
          {request.busy?'正在生成修改建议。':'提交草稿后，这里会显示改写和具体修改理由。'}
        </p></div>}
      </section>
    </div>
  </section>;
}

type ContextExercise={sentence:string;question:string;answer:string};

function ContextPair({word,items,open,settings}:{
  word:Word;items:WordOccurrence[];open:(id:string,page:number)=>void;settings:()=>void;
}) {
  const [left,setLeft]=useState(items[0].id);
  const [right,setRight]=useState((items.find(o=>o.paperId!==items[0].paperId)||items[1]).id);
  const [revealed,setRevealed]=useState(false);
  const [answer,setAnswer]=useState('');
  const [showAnswer,setShowAnswer]=useState(false);
  const [exercisePair,setExercisePair]=useState('');
  const completedExercise=useRef<ContextExercise>(undefined);
  const progress=useEnglishProgressRecorder();
  const request=usePracticeRequest<ContextExercise>();
  const choice=learningChoice('contrast');
  const first=items.find(o=>o.id===left)||items[0];
  const second=items.find(o=>o.id===right&&o.id!==first.id)||items.find(o=>o.id!==first.id)!;
  const pairKey=first.id+'/'+second.id;
  const exercise=exercisePair===pairKey?request.response?.result:undefined;

  function select(side:'left'|'right',id:string) {
    request.cancel();setRevealed(false);setAnswer('');setShowAnswer(false);setExercisePair('');
    (side==='left'?setLeft:setRight)(id);
  }

  return <>
    <div className="english-exercise-grid english-context-pair">
      {([['left',first,second,'第一处原句'],['right',second,first,'第二处原句']] as const).map(([side,origin,other,label])=>
        <section className="english-surface" key={side}>
          <label className="english-origin-picker">{label}<select value={origin.id} onChange={e=>select(side,e.target.value)}>
            {items.map(o=><option key={o.id} value={o.id} disabled={o.id===other.id}>{o.paperTitle} · 第 {o.page} 页</option>)}
          </select></label>
          <blockquote lang="en">{origin.quote}</blockquote>
          {revealed&&<p className="english-response">{origin.explanation || '此处的语境释义尚未保存。'}</p>}
          {origin.available&&<button className="quiet" onClick={()=>open(origin.paperId,origin.page)}><BookOpen size={15}/>返回 PDF 第 {origin.page} 页</button>}
        </section>)}
    </div>
    <div className="study-actions english-compare-actions">
      <button className="secondary" aria-expanded={revealed} onClick={()=>setRevealed(!revealed)}>{revealed?'收起语境释义':'展开两处语境释义'}</button>
      <button className="primary" disabled={!choice.model||request.busy}
        onClick={()=>{setExercisePair(pairKey);setAnswer('');setShowAnswer(false);void request.submit({
          kind:'contrast',term:word.term,excerpts:[first.quote,second.quote],
        })}}>{request.busy?'正在出题…':'换一句练辨义'}</button>
      {request.busy&&<button className="quiet" onClick={request.cancel}>取消</button>}
      {!choice.model&&<button className="quiet" onClick={settings}>配置复习训练模型</button>}
    </div>
    {request.error&&exercisePair===pairKey&&<p className="error" role="alert">{request.error}</p>}
    {exercise&&<section className="english-surface english-transfer">
      <h3>新句练习</h3>
      <blockquote lang="en">{exercise.sentence}</blockquote>
      <p>{exercise.question}</p>
      <div className="form">
        <label>我的判断<textarea rows={3} maxLength={900} value={answer} onChange={e=>setAnswer(e.target.value)}/></label>
      </div>
      {showAnswer?<p className="english-response"><strong>参考答案</strong><br/>{exercise.answer}</p>
        :<button className="secondary" onClick={()=>{
          if(completedExercise.current===exercise)return;
          completedExercise.current=exercise;
          setShowAnswer(true);
          progress.record({kind:'context'});
        }}>显示参考答案</button>}
      <p className="quiet-text">AI 练习 · {request.response?.model}</p>
    </section>}
    <EnglishProgressSaveNotice progress={progress}/>
  </>;
}

export function EnglishContextPractice({words,initialId,open,vocabulary,settings}:{
  words:Word[];initialId?:string;open:(id:string,page:number)=>void;vocabulary:()=>void;settings:()=>void;
}) {
  const candidates=words.flatMap(word=>{
    const distinct=new Map<string,WordOccurrence>();
    for(const item of word.occurrences||[]){
      const quote=item.quote.trim().replace(/\s+/g,' ');
      if(quote&&quote.toLowerCase()!==word.term.trim().toLowerCase()&&!distinct.has(quote))distinct.set(quote,item);
    }
    const items=[...distinct.values()];
    return items.length>=2?[{word,items}]:[];
  });
  const [selected,setSelected]=useState(initialId||'');
  const current=candidates.find(item=>item.word.id===selected)||candidates[0];
  if(!current)return <Empty title="再收录一处用法，就可以练辨义" detail="在两处原句里收录同一个词，知屿会把这两处放到一起。">
    <button className="secondary" onClick={vocabulary}><BookOpen size={16}/>打开生词本</button>
  </Empty>;
  return <section className="english-capability" aria-labelledby="english-context-title">
    <header className="english-capability-header"><div><h2 id="english-context-title">原句辨义</h2>
      <p>对照同一个词在两处论文里的含义。</p></div>
      <label>练习词条 <select value={current.word.id} onChange={e=>setSelected(e.target.value)}>
        {candidates.map(({word})=><option key={word.id} value={word.id}>{word.term}</option>)}
      </select></label>
    </header>
    <ContextPair key={current.word.id} {...current} open={open} settings={settings}/>
  </section>;
}

export type EnglishReviewMode='due'|'context'|'drills';

export function EnglishReviewModes({mode,setMode,due}:{mode:EnglishReviewMode;setMode:(mode:EnglishReviewMode)=>void;due:number}) {
  return <nav className="english-review-modes" aria-label="复习训练方式"><div className="segmented">
    <button aria-pressed={mode==='due'} onClick={()=>setMode('due')}><RotateCcw size={15}/>今日复习 {due}</button>
    <button aria-pressed={mode==='context'} onClick={()=>setMode('context')}><Quote size={15}/>原句辨义</button>
    <button aria-pressed={mode==='drills'} onClick={()=>setMode('drills')}><ListChecks size={15}/>专项练习</button>
  </div></nav>;
}
