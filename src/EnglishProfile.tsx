import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookPlus } from 'lucide-react';
import { api, APIError, message, type Word, type WordCandidate, type WordExpression, type WordProfile } from './api';
import { lookupWordProfile } from './EnglishAISettings';
import { WordSpeech } from './EnglishSpeech';

function Expressions({title,items}: {title:string;items:WordExpression[]|null}) {
  if (!items?.length) return null;
  return <section><h4>{title}</h4><dl>{items.map((item,i)=><div key={i}>
    <dt lang="en">{item.term}</dt>{item.note&&<dd>{item.note}</dd>}
  </div>)}</dl></section>;
}

export function WordProfileContent({profile,summary=false}: {profile:WordProfile;summary?:boolean}) {
  const phonetics=[profile.ukPhonetic&&'英 '+profile.ukPhonetic,profile.usPhonetic&&'美 '+profile.usPhonetic].filter(Boolean).join('　');
  return <div className="english-profile">
    {summary&&<p className="english-profile-summary">{profile.summary}</p>}
    {phonetics&&<p className="quiet-text">{phonetics}</p>}
    <section aria-label="多个词义">
      <h3>词义与例句</h3>
      <ol>{profile.senses.map((sense,i)=><li key={i}>
        <strong>{sense.chinese}</strong>{sense.partOfSpeech&&<small className="english-sense-tag">{sense.partOfSpeech}</small>}
        {sense.english&&<p lang="en">{sense.english}</p>}
        {sense.usage&&<p className="quiet-text">{sense.usage}</p>}
        {sense.example&&<div className="english-example"><small>{profile.fieldReviews?.[`example:${i}`]?.origin==='manual'?'个人例句':'AI 例句'}</small><p lang="en">{sense.example}</p>
          {sense.exampleTranslation&&<p>{sense.exampleTranslation}</p>}</div>}
      </li>)}</ol>
    </section>
    <div className="english-profile-expressions">
      <Expressions title="常见搭配" items={profile.collocations}/>
      <Expressions title="固定短语" items={profile.phrases}/>
      <Expressions title="近义词辨析" items={profile.synonyms}/>
    </div>
    <div className="english-profile-notes">
      {profile.academicUsage&&<p><strong>学术用法</strong>　{profile.academicUsage}</p>}
      {Boolean(profile.antonyms?.length)&&<p><strong>反义词</strong>　{profile.antonyms?.join('、')}</p>}
      {Boolean(profile.forms?.length)&&<p><strong>词形</strong>　{profile.forms?.join('、')}</p>}
      {Boolean(profile.derivatives?.length)&&<p><strong>派生词</strong>　{profile.derivatives?.join('、')}</p>}
      {profile.wordFormation&&<p><strong>构词</strong>　{profile.wordFormation}</p>}
      {profile.memoryTip&&<p><strong>记忆提示</strong>　{profile.memoryTip}</p>}
    </div>
    <p className="quiet-text">{profile.fieldReviews?'初始模型':'AI 生成'} · {profile.model}</p>
  </div>;
}

export function WordLookup({term,profile:initial,close,save,openSettings}: {
  term:string;profile?:WordProfile;close:()=>void;save:(word:Word)=>void;openSettings:()=>void;
}) {
  const [profile,setProfile]=useState(initial);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(!initial);
  const [saving,setSaving]=useState(false);
  const [candidates,setCandidates]=useState<WordCandidate[]>([]);
  const [attempt,setAttempt]=useState(0);
  const submitted=useRef(false);

  useEffect(()=>{
    if (initial) {
      setProfile(initial);setBusy(false);setError('');
      return;
    }
    const request=new AbortController();
    setBusy(true);setError('');
    void lookupWordProfile(term,request.signal).then(result=>{
      if(!request.signal.aborted)setProfile(result);
    }).catch(err=>{
      if(!request.signal.aborted)setError(message(err));
    }).finally(()=>{if(!request.signal.aborted)setBusy(false)});
    return ()=>request.abort();
  },[term,attempt,initial]);

  async function collect(wordId?:string) {
    if(!profile||submitted.current)return;
    submitted.current=true;setSaving(true);setError('');
    try {save(await api<Word>('/words','POST',{term,wordId,profile}));}
    catch(err){
      setError(message(err));
      if(err instanceof APIError)setCandidates(err.data?.candidates||[]);
    } finally {submitted.current=false;setSaving(false);}
  }
  return <article className="english-surface english-lookup-page" aria-label="查词结果">
    <header className="english-capability-header english-word-heading">
      <div><small className="quiet-text">查词结果</small><h2 lang="en">{term}</h2></div>
      <div className="study-actions">
        <button className="quiet" disabled={saving} onClick={close}><ArrowLeft size={15}/>返回生词本</button>
        {profile&&candidates.length===0&&<button className="primary" disabled={saving} onClick={()=>void collect()}><BookPlus size={16}/>存入生词本</button>}
      </div>
    </header>
    <WordSpeech key={term} text={term}/>
    {busy&&<p className="english-result-note" role="status">AI 正在查词…</p>}
    {profile&&<WordProfileContent profile={profile} summary/>}
    {error&&<p className="error" role="alert">{error}</p>}
    {candidates.length>0&&<div className="english-candidates">
      {candidates.map(item=><button key={item.id} className="secondary" disabled={saving} onClick={()=>void collect(item.id)}><strong>{item.term}</strong><span>{item.meaning||'待补释义'}</span></button>)}
    </div>}
    <div className="form-actions">
      {!busy&&!profile&&<><button className="secondary" onClick={openSettings}>AI 服务</button><button className="primary" onClick={()=>setAttempt(n=>n+1)}>重试查询</button></>}
    </div>
  </article>;
}
