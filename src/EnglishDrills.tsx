import { useRef, useState } from 'react';
import { BookOpen, Check, Headphones, Languages, Link2, ListChecks, TextCursorInput } from 'lucide-react';
import type { Word } from './api';
import { Empty } from './ui';
import { useEnglishVoices, WordSpeech } from './EnglishSpeech';
import { englishDrillKinds, englishDrillQuestions, normalizedAnswer, type EnglishDrillKind, type EnglishDrillQuestion } from './EnglishDrillQuestions';
import { EnglishProgressSaveNotice, useEnglishProgressRecorder } from './EnglishProgressRecorder';

const mistakesKey='rdnext.english.drill-mistakes';
type Mistakes=Partial<Record<EnglishDrillKind,string[]>>;
const drillIcons={listening:Headphones,chinese:Languages,english:BookOpen,cloze:TextCursorInput,collocation:Link2,synonym:ListChecks};
const drillEmptyDetails:Partial<Record<EnglishDrillKind,string>>={
  cloze:'收录一条包含目标词的论文原句，或先补全词条例句。',
  collocation:'先补全词条中的固定搭配及中文说明。',
  synonym:'先补全词条中的近义词辨析。',
};

function storedMistakes(key:string):Mistakes {
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    return Object.fromEntries(Object.keys(englishDrillKinds).flatMap(kind=>Array.isArray(saved?.[kind])
      ?[[kind,saved[kind].filter((id:unknown)=>typeof id==='string')]]:[]));
  }catch{return {}}
}

function mistakeStorage(kind:EnglishDrillKind) {
  return kind==='collocation'||kind==='synonym'?mistakesKey+'-word-relations':mistakesKey;
}

function readMistakes():Mistakes {
  return {...storedMistakes(mistakesKey),...storedMistakes(mistakeStorage('synonym'))};
}

function DrillRound({kind,questions,errorsOnly,record,restart,vocabulary}: {
  kind:EnglishDrillKind;questions:EnglishDrillQuestion[];errorsOnly:boolean;record:(id:string,correct:boolean)=>void;restart:()=>void;vocabulary:()=>void;
}) {
  const [round]=useState(questions);
  const [step,setStep]=useState(0);
  const [typed,setTyped]=useState('');
  const [result,setResult]=useState<'correct'|'wrong'|'skipped'>();
  const [score,setScore]=useState(0);
  const lastAnswered=useRef(-1);
  const input=useRef<HTMLInputElement>(null);
  const options=useRef<HTMLFieldSetElement>(null);
  const question=round[step];

  function answer(skipped=false) {
    if(!question||lastAnswered.current===step||(!skipped&&!typed.trim()))return;
    lastAnswered.current=step;
    const correct=!skipped&&normalizedAnswer(typed)===normalizedAnswer(question.answer);
    setResult(skipped?'skipped':correct?'correct':'wrong');
    if(correct)setScore(n=>n+1);
    record(question.id,correct);
  }

  if(!round.length&&errorsOnly)return <Empty title="当前没有错词需要复练" detail="答错或查看答案的词会留在这里，答对后移出。"/>;
  if(!round.length)return <Empty title="当前没有合适的练习词条" detail={drillEmptyDetails[kind]||'先在生词本里收录词条并补全相关释义。'}>
    <button className="secondary" onClick={vocabulary}><BookOpen size={16}/>打开生词本</button>
  </Empty>;
  if(!question)return <section className="english-surface english-drill-card english-drill-complete" aria-live="polite">
    <Check size={28}/><h3>本轮专项练习完成</h3><p>答对 {score} / {round.length} 题。</p>
    <button className="secondary" onClick={restart}>再练一轮</button>
  </section>;

  return <section className="english-surface english-drill-card" aria-label={englishDrillKinds[kind]}>
    <div className="english-drill-progress" role="status"><span>第 {step+1} / {round.length} 题</span><span>已答对 {score} 题</span></div>
    <progress max={round.length} value={step+Number(Boolean(result))} aria-label="本轮答题进度"/>
    {kind==='listening'?<WordSpeech key={question.id} text={question.answer} label="播放题目"/>:
      <blockquote lang={kind==='chinese'||kind==='synonym'?'zh-CN':'en'}>{question.prompt}</blockquote>}
    {question.hint&&<p>{question.hint}</p>}
    {question.source&&<p className="quiet-text">{question.source}</p>}
    <form className="form" onSubmit={e=>{e.preventDefault();answer()}}>
      {question.options?<fieldset ref={options} className="english-drill-options" disabled={Boolean(result)}>
        <legend>选择符合这条用法的词</legend>
        {question.options.map(option=><label key={option}><input type="radio" name="drill-answer" value={option}
          checked={typed===option} onChange={()=>setTyped(option)}/><span lang="en">{option}</span></label>)}
      </fieldset>:<label>输入单词或短语<input ref={input} lang="en" spellCheck={false} autoComplete="off" maxLength={160}
        readOnly={Boolean(result)} value={typed} onChange={e=>setTyped(e.target.value)}/></label>}
      {result?<>
        <div role="status" className="english-response english-drill-result" data-result={result}>
          <strong>{result==='correct'?'答对了':result==='wrong'?'答案不匹配':'参考答案'}</strong>　<span lang="en">{question.answer}</span>
          {question.example&&<p lang="en">{question.example}</p>}
          {question.explanation&&<p>{question.explanation}</p>}
        </div>
        <button className="primary english-drill-next" type="button" onClick={()=>{
          setStep(step+1);setTyped('');setResult(undefined);
          requestAnimationFrame(()=>(input.current||options.current?.querySelector('input'))?.focus());
        }}>{step+1===round.length?'查看本轮结果':'下一题'}</button>
      </>:<div className="study-actions">
        <button className="primary" disabled={!typed.trim()}>核对答案</button>
        <button className="quiet" type="button" onClick={()=>answer(true)}>查看答案</button>
      </div>}
    </form>
  </section>;
}

export function EnglishDrills({words,vocabulary}:{words:Word[];vocabulary:()=>void}) {
  const voices=useEnglishVoices();
  const [kind,setKind]=useState<EnglishDrillKind>('chinese');
  const [mistakes,setMistakes]=useState(readMistakes);
  const [errorsOnly,setErrorsOnly]=useState(false);
  const [round,setRound]=useState(0);
  const [storageError,setStorageError]=useState(false);
  const progress=useEnglishProgressRecorder();
  const all=englishDrillQuestions(words,kind);
  const errors=new Set(mistakes[kind]);
  const questions=errorsOnly?all.filter(question=>errors.has(question.id)):all;
  const errorCount=all.filter(question=>errors.has(question.id)).length;
  const modes=Object.entries(englishDrillKinds) as [EnglishDrillKind,string][];
  const unavailable=(mode:EnglishDrillKind)=>mode==='listening'&&!voices?.length;
  function selectMode(mode:EnglishDrillKind) {
    setKind(mode);
    setErrorsOnly(false);
  }

  function record(id:string,correct:boolean) {
    progress.record({kind:'drill',correct});
    const next=new Set(mistakes[kind]);
    if(correct)next.delete(id);
    else next.add(id);
    const updated={...mistakes,[kind]:[...next]};
    setMistakes(updated);
    try{
      const key=mistakeStorage(kind);
      localStorage.setItem(key,JSON.stringify({...storedMistakes(key),[kind]:[...next]}));
      setStorageError(false);
    }
    catch{setStorageError(true)}
  }

  return <section className="english-capability" aria-labelledby="english-drills-title">
    <header className="english-capability-header"><div><h2 id="english-drills-title">专项练习</h2>
      <p>用生词本里的词练习听辨、拼写和用法。</p></div></header>
    <div className="english-drill-modes" role="group" aria-label="练习方式">
      {modes.map(([key,label])=>{
        const Icon=drillIcons[key];
        return <button type="button" key={key} aria-pressed={key===kind} disabled={unavailable(key)} onClick={()=>selectMode(key)}>
          <Icon size={18} aria-hidden="true"/>{label}
        </button>;
      })}
    </div>
    <div className="english-drill-controls">
      <label className="english-drill-select">练习方式<select value={kind} onChange={e=>selectMode(e.target.value as EnglishDrillKind)}>
        {modes.map(([key,label])=>
          <option key={key} value={key} disabled={unavailable(key)}>{label}</option>)}
      </select></label>
      <label><input type="checkbox" checked={errorsOnly} onChange={e=>setErrorsOnly(e.target.checked)}/>只练错词（{errorCount}）</label>
    </div>
    {voices?.length===0&&<p className="quiet-text">本机暂无可用英语语音。安装 Windows 英语语音后重新打开知屿，即可听音辨词。</p>}
    {storageError&&<p role="alert" className="error">暂时无法保存错词记录，当前练习仍可继续。</p>}
    <EnglishProgressSaveNotice progress={progress}/>
    <DrillRound key={`${kind}/${errorsOnly}/${round}`} kind={kind} questions={questions} errorsOnly={errorsOnly} record={record}
      restart={()=>setRound(n=>n+1)} vocabulary={vocabulary}/>
  </section>;
}
