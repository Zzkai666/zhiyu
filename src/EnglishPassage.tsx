import { useState } from 'react';
import { BookOpen, Shuffle } from 'lucide-react';
import type { Word } from './api';
import { learningChoice, modelLabel } from './EnglishAISettings';
import { usePracticeRequest } from './EnglishPractice';
import { EnglishProgressSaveNotice, useEnglishProgressRecorder } from './EnglishProgressRecorder';
import { useEnglishVoices, WordSpeech } from './EnglishSpeech';
import { Empty } from './ui';

type Choice = {question:string;options:string[];correct:number;explanation:string};
type Written = {question:string;answer:string};
type Passage = {title:string;passage:string;comprehension:Choice;vocabulary:Choice;translation:Written;writing:Written};

function PassageQuestions({exercise,complete}: {exercise:Passage;complete:()=>void}) {
  const voices=useEnglishVoices();
  const [listening,setListening]=useState(false);
  const [choices,setChoices]=useState<Record<string,number>>({});
  const [translation,setTranslation]=useState('');
  const [writing,setWriting]=useState('');
  const [checked,setChecked]=useState(false);
  const questions=[['comprehension','短文理解',exercise.comprehension],['vocabulary','语境词义',exercise.vocabulary]] as const;
  const score=questions.filter(([id,,question])=>choices[id]===question.correct).length;
  return <div className="english-exercise-grid english-passage-workspace">
    <article className="english-surface english-passage-text">
      <header className="english-capability-header">
        <h3 lang="en">{exercise.title}</h3>
        {!!voices?.length&&<>
          <label className="english-passage-mode-check"><input type="checkbox" checked={listening} onChange={event=>setListening(event.target.checked)}/>听力模式</label>
          <div className="segmented english-passage-modes" role="group" aria-label="短文练习模式">
            <button type="button" aria-pressed={!listening} onClick={()=>setListening(false)}>阅读</button>
            <button type="button" aria-pressed={listening} onClick={()=>setListening(true)}>听力</button>
          </div>
        </>}
      </header>
      <WordSpeech text={exercise.passage} label="播放短文" passage/>
      {listening&&!checked ? <p className="quiet-text">短文已隐藏。先听短文，再回答右侧题目。</p>
        : exercise.passage.split(/\n+/).map((text,index)=><p key={index} lang="en">{text}</p>)}
    </article>
    <form className="form english-surface english-passage-questions" onSubmit={event=>{
      event.preventDefault();
      if(checked||Object.keys(choices).length<2||!translation.trim()||!writing.trim())return;
      setChecked(true);complete();
    }}>
      {questions.map(([id,label,question])=><fieldset key={id} disabled={checked}>
        <legend>{label}</legend>
        <p>{question.question}</p>
        {question.options.map((option,index)=><label key={index} className="english-passage-option">
          <input type="radio" name={id} checked={choices[id]===index} onChange={()=>setChoices({...choices,[id]:index})}/><span>{option}</span>
        </label>)}
        {checked&&<div className="english-response">
          <strong>{choices[id]===question.correct?'答对了':'参考答案'}　{question.options[question.correct]}</strong>
          <p>{question.explanation}</p>
        </div>}
      </fieldset>)}
      <label>句子翻译<span>{exercise.translation.question}</span><textarea rows={3} maxLength={1000} value={translation} readOnly={checked} onChange={event=>setTranslation(event.target.value)}/></label>
      {checked&&<p className="english-response"><strong>参考译文</strong><br/>{exercise.translation.answer}</p>}
      <label>英语表达<span>{exercise.writing.question}</span><textarea lang="en" rows={3} maxLength={1600} value={writing} readOnly={checked} onChange={event=>setWriting(event.target.value)}/></label>
      {checked&&<p className="english-response"><strong>参考表达</strong><br/>{exercise.writing.answer}</p>}
      {checked?<p role="status">单选答对 {score} / 2。翻译与表达请对照参考答案。</p>
        :<button className="primary" disabled={Object.keys(choices).length<2||!translation.trim()||!writing.trim()}>提交并核对</button>}
    </form>
  </div>;
}

export function EnglishPassage({words,settings,study,scope}:{
  words:Word[];settings:()=>void;study:()=>void;scope?:string;
}) {
  const [offset,setOffset]=useState(0);
  const request=usePracticeRequest<Passage>();
  const progress=useEnglishProgressRecorder();
  const model=learningChoice('passage');
  const candidates=[...new Map(words.filter(word=>word.firstReviewedAt&&word.term.length<=60)
    .map(word=>[word.normalizedTerm||word.term.toLowerCase(),word])).values()];
  const batch=Array.from({length:Math.min(6,candidates.length)},(_,index)=>candidates[(offset+index)%candidates.length]);
  const result=request.response?.result;

  return <section className="english-capability" aria-labelledby="english-passage-title">
    <header className="english-capability-header"><div><h2 id="english-passage-title">AI 短文测验</h2>
      <p>{scope ? `使用「${scope}」背过的词` : '使用背过的词'}，生成短文、理解题、语境题、翻译和表达题。</p></div></header>
    {!batch.length ? <Empty title="先完成一轮新词学习" detail="给词卡评过分的单词会出现在这里。">
      <button className="secondary" onClick={study}><BookOpen size={16}/>查看今日新词</button>
    </Empty>:<div className="english-surface english-passage-controls">
      <div className="english-passage-terms" aria-label="短文目标词">
        <strong>{result?'下次出题用词':'本次出题用词'}</strong>
        {batch.map(word=><span key={word.id} lang="en">{word.term}</span>)}
      </div>
      <div className="study-actions">
        {candidates.length>6&&<button className="quiet" disabled={request.busy} onClick={()=>setOffset(n=>(n+6)%candidates.length)}><Shuffle size={15}/>换一组词</button>}
        {model.model?<button className="primary" disabled={request.busy} onClick={()=>void request.submit({kind:'passage',wordIds:batch.map(word=>word.id)})}>
          {request.busy?'正在生成短文…':result?'生成另一篇':'生成短文与题目'}
        </button>:<button className="secondary" onClick={settings}>配置复习训练模型</button>}
        {request.busy&&<button className="quiet" onClick={request.cancel}>取消生成</button>}
      </div>
      {model.model&&<p className="quiet-text">{modelLabel(model)} · 发送上方目标词</p>}
      {request.error&&<p role="alert" className="error">{request.error}</p>}
      <EnglishProgressSaveNotice progress={progress}/>
    </div>}
    {result&&<PassageQuestions exercise={result} complete={()=>progress.record({kind:'reading'})}/>}
  </section>;
}
