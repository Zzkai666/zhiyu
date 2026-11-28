import { ArrowLeft, ArrowUp, BookOpen, FileDown, Plus, Search, Settings2, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, APIError, message, type Paper, type Word, type WordCandidate, type WordOccurrence } from './api';
import { EnglishReading, WordFieldEditor, wordFieldLabels, wordFieldValue, type WordField } from './EnglishDraft';
import { canReviewWord, EnglishReview, wordIsDue } from './EnglishReview';
import { WordLookup, WordProfileContent } from './EnglishProfile';
import { EnglishProfileEditor } from './EnglishProfileEditor';
import { EnglishProfileRefresh } from './EnglishProfileRefresh';
import { learningChoice } from './EnglishAISettings';
import type { WordEnrichment } from './EnglishEnrichment';
import { EnglishHome, type EnglishCapability } from './EnglishHome';
import { EnglishContextPractice, EnglishReviewModes, EnglishWriting, type EnglishReviewMode } from './EnglishPractice';
import { EnglishDrills } from './EnglishDrills';
import { WordSpeech } from './EnglishSpeech';
import { EnglishVocabularyTransfer } from './EnglishVocabularyTransfer';
import { matchesVocabularyFilter, useWordbooks, VocabularyBooks, vocabularyFilters, vocabularyStatus, vocabularyText, WordManagement, type VocabularyFilter } from './EnglishLibrary';
import { Empty, Modal } from './ui';
import { EnglishLemmaHint } from './EnglishLemma';
import { cet6PresetIds, dailyLimit, dailyWordPlan, DailyStudyEntry, EnglishDailyStudy, rememberDailyLimit, rememberStudyScope,
  resolveStudyScope, storedStudyScope, type DailyKind, type EnglishEntry, type StudyPreset } from './EnglishDailyStudy';
import { EnglishPassage } from './EnglishPassage';
import './english-learning.css';

export const blankWord: Word = {id:'',term:'',meaning:'',paperId:'',page:0,quote:'',dueAt:'',interval:0,revision:0};

function dateLabel(value:string) {
  return new Date(value).toLocaleDateString('zh-CN');
}

export function WordCandidates({items,choose,busy=false}: {items:WordCandidate[];choose:(id:string)=>void;busy?:boolean}) {
  return <div className="english-candidates" aria-label="已有词条候选">
    {items.map(item=><button className="secondary" type="button" key={item.id} disabled={busy} onClick={()=>choose(item.id)}>
      <strong>{item.term}</strong><span>{item.meaning||'待补释义'}</span><small>到期 {dateLabel(item.dueAt)}</small>
    </button>)}
  </div>;
}

export function WordEditor({initial,close,save}: {
  initial:Word; close:()=>void; save:(word:Word,existing?:boolean)=>void;
}) {
  const [term,setTerm] = useState(initial.term);
  const [meaning,setMeaning] = useState(initial.meaning);
  const [candidates,setCandidates] = useState<WordCandidate[]>([]);
  const [error,setError] = useState('');
  const [pending,setPending] = useState(false);

  async function submit(wordId?:string) {
    if (pending) return;
    setPending(true); setError('');
    try {
      const path = initial.id?'/words/'+initial.id+'/meaning':'/words';
      const response = await fetch('/api'+path,{
        method:initial.id?'PUT':'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(initial.id?{meaning,revision:initial.revision}:{term,meaning,wordId}),
      });
      const data = await response.json();
      if (!response.ok) throw new APIError(response.status,data.error||'保存未完成',data);
      save(data as Word,!initial.id&&response.status===200);
    } catch (err) {
      setError(message(err));
      if (err instanceof APIError) setCandidates(err.data?.candidates||[]);
    } finally { setPending(false); }
  }

  return <Modal guardDraft className="english-manual-entry" title={initial.id?'编辑释义':'手动收录'} close={()=>{if(!pending)close()}}>
    <form className="form" onSubmit={event=>{event.preventDefault();void submit()}}>
      <label>词条<input lang="en" required readOnly={Boolean(initial.id)} maxLength={140} value={term} onChange={e=>{
        setTerm(e.target.value);setCandidates([]);
      }}/></label>
      {!initial.id&&<EnglishLemmaHint term={term} useLemma={value=>{setTerm(value);setCandidates([])}}/>}
      <label>释义<textarea rows={4} maxLength={4800} value={meaning} onChange={e=>setMeaning(e.target.value)}/></label>
      {error && <p className="error" role="alert">{error}</p>}
      {candidates.length>0 && <WordCandidates items={candidates} busy={pending} choose={id=>void submit(id)}/>}
      <div className="form-actions"><button className="primary" disabled={pending||candidates.length>0} type="submit">{initial.id?'保存释义':'保存生词'}</button></div>
    </form>
  </Modal>;
}

type WordsProps = {
  words:Word[];papers:Paper[];entry?:EnglishEntry;focusId?:string;
  create:()=>void;active:boolean;enrichment:WordEnrichment;source:(id:string,page:number)=>void;reviewed:(word:Word)=>void;
  merged:(kept:Word,otherId:string)=>void;report:(text:string)=>void;settings:()=>void;
};

export function Words({words,papers,entry,focusId,create,active,enrichment,source,reviewed,merged,report,settings}:WordsProps) {
  const [tab,setTab] = useState<EnglishCapability|'home'|'lookup'|'data'|'study'|'session'|'passage'>(entry==='review'?'review':entry?'study':focusId?'words':'home');
  const [reviewMode,setReviewMode]=useState<EnglishReviewMode>('due');
  const [practiceWord,setPracticeWord]=useState<string>();
  const [submittedLookup,setSubmittedLookup]=useState('');
  const [query,setQuery] = useState('');
  const [lookup,setLookup] = useState('');
  const [letter,setLetter] = useState('');
  const [filter,setFilter] = useState<VocabularyFilter>(()=>words.some(word=>word.id===focusId&&word.archived)?'archived':'active');
  const [bookId,setBookId] = useState('');
  const [reviewBookId,setReviewBookId] = useState('');
  const [clock,setClock]=useState(Date.now);
  const [studyKind,setStudyKind]=useState<DailyKind>(entry==='due'?'due':'new');
  const [studyBookId,setStudyBookId]=useState(storedStudyScope);
  const [studyLimit,setStudyLimit]=useState(dailyLimit);
  const [studyIDs,setStudyIDs]=useState<string[]>([]);
  const [installing,setInstalling]=useState<StudyPreset>();
  const [installError,setInstallError]=useState('');
  const [wordLimit,setWordLimit]=useState(150);
  const library=useWordbooks();
  useEffect(()=>{
    const timer=window.setInterval(()=>setClock(Date.now()),30000);
    return ()=>window.clearInterval(timer);
  },[]);
  const [choice,setChoice] = useState('');
  const [origin,setOrigin] = useState('');
  const [editor,setEditor] = useState<{word:Word;field:WordField;occurrence?:WordOccurrence}>();
  const [merge,setMerge] = useState<{keep:Word;other:Word}>();
  const [busy,setBusy] = useState(false);
  const [mergeError,setMergeError] = useState('');
  const pageHeading=useRef<HTMLHeadingElement>(null);
  const wordList=useRef<HTMLElement>(null);
  const wordHeading=useRef<HTMLHeadingElement>(null);
  const wordContext=useRef<HTMLElement>(null);
  const wordMaintenance=useRef<HTMLDivElement>(null);
  const wordOrganization=useRef<HTMLDivElement>(null);
  const fieldTrigger=useRef<HTMLButtonElement>(null);
  const paperMap = new Map(papers.map(p=>[p.id,p]));
  const title = (o:WordOccurrence) => paperMap.get(o.paperId)?.title || o.paperTitle;
  const available = (o:WordOccurrence) => paperMap.has(o.paperId) ? !paperMap.get(o.paperId)?.deleted : o.available;
  const activeWords=words.filter(word=>!word.archived);
  const presetIDs=new Set(library.books.filter(item=>cet6PresetIds.has(item.id)).flatMap(item=>item.wordIds));
  const regularReviewWords=activeWords.filter(word=>word.lastRating||!presetIDs.has(word.id));
  const due = regularReviewWords.filter(word=>wordIsDue(word,clock));
  const {scope,book:studyBook,name:studyName,wordByID,words:planWords}=resolveStudyScope(activeWords,library.books,studyBookId,clock);
  const studyPlan=dailyWordPlan(planWords,clock,studyLimit);
  const book=library.books.find(item=>item.id===bookId);
  const scoped=book?words.filter(word=>book.wordIds.includes(word.id)):words;
  const reviewBook=library.books.find(item=>item.id===reviewBookId);
  const reviewWords=reviewBook?regularReviewWords.filter(word=>reviewBook.wordIds.includes(word.id)):regularReviewWords;
  const bookCounts=new Map(library.books.map(item=>[item.id,item.wordIds.filter(id=>wordByID.has(id)).length]));
  const bookDue=book?scoped.filter(word=>(word.lastRating||!presetIDs.has(word.id))&&wordIsDue(word,clock)).length:0;
  const search = query.trim().normalize('NFC').toLowerCase();
  const filtered=scoped.filter(word=>matchesVocabularyFilter(word,filter,clock));
  const rows = filtered.filter(word=>(!letter||word.term.toUpperCase().startsWith(letter))&&(!search||
    [...vocabularyText(word),
      ...(word.occurrences||[]).flatMap(o=>[o.quote,o.before,o.after,o.context,o.explanation,title(o)])]
      .some(value=>value?.normalize('NFC').toLowerCase().includes(search))
  )).toSorted((a,b)=>a.term.localeCompare(b.term));
  const selected = rows.find(w=>w.id===(choice||focusId))||rows[0];
  const listed = rows.slice(0,wordLimit);
  if(selected&&!listed.includes(selected))listed.push(selected);
  const occurrences = selected?.occurrences || [];
  const opening = occurrences.find(o=>o.id===origin)||occurrences[0];
  const visibleEditor=editor?.word.id===selected?.id?editor:undefined;
  const {enrich}=enrichment;
  const phase=selected?enrichment.state(selected,opening):undefined;
  const pendingDetails=selected&&!selected.archived&&(!selected.profile || Boolean(opening&&!opening.explanation&&(opening.context||opening.quote).trim()));
  useEffect(()=>{
    if (active&&tab==='words'&&selected&&!selected.archived)enrich(selected,opening);
  },[active,tab,selected,opening,enrich]);
  const duplicates = selected?.normalizedTerm&&!selected.archived ? activeWords.filter(w=>w.id!==selected.id&&w.normalizedTerm===selected.normalizedTerm) : [];
  const letters = [...new Set(filtered.map(w=>w.term[0]?.toUpperCase()).filter(value=>value&&/^[A-Z]$/.test(value)))].sort();

  async function remove(word:Word,o:WordOccurrence) {
    if (busy || !window.confirm('移除这个词条的论文出处？')) return;
    setBusy(true);
    try { reviewed(await api<Word>('/words/'+word.id+'/occurrences/'+o.id,'DELETE')); }
    catch (err) { report(message(err)); }
    finally { setBusy(false); }
  }

  async function combine() {
    if (!merge||busy) return;
    setBusy(true);setMergeError('');
    try {
      const updated = await api<Word>('/words/'+merge.keep.id+'/merge','POST',{
        otherId:merge.other.id,revision:merge.keep.revision,otherRevision:merge.other.revision,
      });
      merged(updated,merge.other.id);setChoice(updated.id);setMerge(undefined);void library.reload();
    } catch (err) { setMergeError(message(err)); }
    finally { setBusy(false); }
  }

  function go(view:typeof tab) {
    setClock(Date.now());
    setTab(view);
    if(view!=='session')requestAnimationFrame(()=>pageHeading.current?.focus());
  }

  function openCapability(view:EnglishCapability) {
    if(view==='review'){setReviewMode('due');setPracticeWord(undefined);setReviewBookId('')}
    go(view);
  }

  function openStudy(kind:DailyKind) {
    setStudyKind(kind);
    go('study');
  }

  function openStudyWord(word:Word) {
    setChoice(word.id);setOrigin('');setQuery('');setLetter('');
    setBookId(studyBook?.id||'');setFilter('active');go('words');
  }

  function chooseStudyScope(id:string) {
    setStudyBookId(id);
    rememberStudyScope(id);
  }

  async function installStudyBook(preset:StudyPreset) {
    if(installing)return;
    setInstalling(preset);setInstallError('');
    try {
      const {id}=await api<{id:string}>(preset==='priority'?'/wordbooks/cet6/priority':'/wordbooks/cet6','POST',{});
      setClock(Date.now());
      chooseStudyScope(id);
      setStudyKind('new');
      window.dispatchEvent(new Event('workspace-data-changed'));
      await library.reload();
    } catch(err) { setInstallError(message(err)); }
    finally {setInstalling(undefined)}
  }

  function updateStudyWord(word:Word) {
    reviewed(word);
    setClock(Date.now());
  }

  function showLookup(term:string) {
    setSubmittedLookup(term);
    go('lookup');
  }

  function editField(button:HTMLButtonElement,word:Word,field:WordField,occurrence?:WordOccurrence) {
    fieldTrigger.current=button;
    setEditor({word,field,occurrence});
  }

  const foldedLookup=submittedLookup.normalize('NFC').replace(/\s+/g,' ').toLowerCase();
  const matchingProfile=words.find(word=>(word.normalizedTerm||word.term.toLowerCase())===foldedLookup&&word.profile)?.profile;

  return <div className="workspace-page words-page english-page" data-view={tab}>
    <header className="page-heading">
      <div><p className="section-label">学习与生活</p><h1 ref={pageHeading} tabIndex={-1}>英语学习</h1></div>
      <button className="secondary" onClick={settings}><Settings2 size={16}/>AI 服务</button>
    </header>
    {tab==='home' ? <>
      <DailyStudyEntry plan={studyPlan} scopeName={studyName} open={openStudy} passage={()=>go('passage')}/>
      <EnglishHome wordCount={activeWords.length} due={due.length} clock={clock} open={openCapability}/>
    </> :
      <nav className="english-local-nav" aria-label="英语学习页面">
        <button className="quiet" onClick={()=>go('home')}><ArrowLeft size={15}/>学习首页</button>
        <div className="segmented">
          {([['words','生词本'],['read','论文精读'],['writing','英语表达'],['review','复习训练']] as const).map(([id,label])=>
            <button key={id} aria-pressed={id===tab||(id==='words'&&(tab==='lookup'||tab==='data'))} onClick={()=>openCapability(id)}>{label}</button>)}
          <button aria-pressed={tab==='study'||tab==='session'} onClick={()=>openStudy(studyKind)}>背词计划</button>
          <button aria-pressed={tab==='passage'} onClick={()=>go('passage')}>AI 短文测验</button>
        </div>
      </nav>}
    {tab==='lookup'&&<WordLookup key={submittedLookup} term={submittedLookup} profile={matchingProfile} close={()=>go('words')}
      save={saved=>{reviewed(saved);setChoice(saved.id);setLetter('');setFilter(saved.archived?'archived':'active');setBookId('');setQuery('');setOrigin('');go('words');report('词条已存入生词本')}}
      openSettings={settings}/>}
    {tab==='review' && <>
      {!reviewBook&&<EnglishReviewModes mode={reviewMode} setMode={setReviewMode} due={due.length}/>}
      {reviewMode==='due'&&<EnglishReview key={reviewBook?.id} words={reviewWords} bookName={reviewBook?.name} update={updateStudyWord} source={source} report={report} close={()=>go('words')}/>}
      {reviewMode==='context'&&<EnglishContextPractice words={activeWords} initialId={practiceWord} open={source} vocabulary={()=>go('words')} settings={settings}/>}
      {reviewMode==='drills'&&<EnglishDrills words={activeWords} vocabulary={()=>go('words')}/>}
    </>}
    {tab==='read' && <section className="english-capability" aria-labelledby="english-reading-title">
      <header className="english-capability-header"><div><h2 id="english-reading-title">论文精读</h2>
        <p>从长句中找出主干、修饰关系和关键表达。</p></div></header>
      <EnglishReading workspace settings={settings}/>
    </section>}
    {tab==='writing' && <EnglishWriting settings={settings}/>}
    {tab==='study'&&<EnglishDailyStudy plan={studyPlan} words={planWords} books={library.books} scope={scope} scopeName={studyName}
      kind={studyKind} limit={studyLimit} installing={installing} error={installError} changeBook={chooseStudyScope}
      changeKind={setStudyKind} changeLimit={value=>{setStudyLimit(value);rememberDailyLimit(value)}}
      install={value=>void installStudyBook(value)} start={items=>{setStudyIDs(items.map(word=>word.id));go('session')}}
      openWord={openStudyWord} passage={()=>go('passage')}/>}
    {tab==='session'&&<EnglishReview words={studyIDs.flatMap(id=>wordByID.get(id)||[])}
      bookName={studyName} sessionTitle={studyKind==='new'?'今日新背':'今日待复习'} update={updateStudyWord}
      source={source} report={report} close={()=>go('study')}/>}
    {tab==='passage'&&<EnglishPassage words={studyPlan.studied} scope={studyName} settings={settings} study={()=>openStudy('new')}/>}
    {tab==='data'&&<EnglishVocabularyTransfer back={()=>go('words')} imported={()=>{
      setFilter('active');setBookId('');setLetter('');setQuery('');
      window.dispatchEvent(new Event('workspace-data-changed'));void library.reload();
    }}/>}
    <section className="english-vocabulary" hidden={tab!=='words'} aria-labelledby="english-vocabulary-title">
        {tab==='words'&&<>
        <header className="english-capability-header">
          <h2 id="english-vocabulary-title">生词本</h2>
          <div className="study-actions">
            <button className="quiet" onClick={()=>go('data')}><FileDown size={16}/>导入导出</button>
            <button className="secondary" onClick={()=>create()}><Plus size={16}/>手动收录</button>
          </div>
        </header>
        <form className="english-lookup" onSubmit={e=>{e.preventDefault();if(lookup.trim())showLookup(lookup.trim())}}>
          <label className="search-field"><Search size={17}/><input aria-label="查单词或短语" value={lookup} maxLength={140} placeholder="输入单词或短语" onChange={e=>setLookup(e.target.value)}/></label>
          <button className="primary" type="submit" disabled={!lookup.trim()}>查词</button>
        </form>
        <EnglishLemmaHint term={lookup} useLemma={value=>{setLookup(value);showLookup(value)}}/>
        <div className="english-library-tools">
          <VocabularyBooks library={library} selected={book} choose={id=>{setBookId(id);setLetter('')}} counts={bookCounts} due={bookDue}
            review={()=>{setReviewBookId(book?.id||'');setReviewMode('due');go('review')}}/>
          <div className="english-list-tools">
            <label className="search-field"><Search size={16}/><input aria-label="搜索生词" placeholder="在生词本中搜索词条、释义或论文" value={query} onChange={e=>setQuery(e.target.value)}/></label>
            {query&&<button className="quiet" onClick={()=>setQuery('')}>清除搜索</button>}
          </div>
          <div className="alphabet-index english-vocabulary-filters" aria-label="生词筛选">
            {(Object.entries(vocabularyFilters) as [VocabularyFilter,string][]).map(([id,label])=><button key={id}
              aria-pressed={filter===id} onClick={()=>{setFilter(id);setLetter('')}}>
              {label} {scoped.filter(word=>matchesVocabularyFilter(word,id,clock)).length}</button>)}
          </div>
          <div className="alphabet-index" aria-label="词条字母索引">
            <button aria-pressed={!letter} onClick={()=>setLetter('')}>全部字母</button>
            {letters.map(value=><button key={value} aria-pressed={letter===value} onClick={()=>setLetter(value)}>{value}</button>)}
          </div>
        </div>
        </>}
      <div className="word-workspace english-workspace" hidden={!selected}>
        {tab==='words'&&selected&&
        <section className="english-index-panel" ref={wordList} tabIndex={-1} aria-label="词条清单">
          <header><strong>词条清单</strong><span className="quiet-text">{rows.length} 个</span></header>
          <div className="word-index">{listed.map(w=><button key={w.id} className="word-row"
          aria-current={w.id===selected.id?'true':undefined} onClick={()=>{
            setChoice(w.id);setOrigin('');
            requestAnimationFrame(()=>{
              const heading=wordHeading.current;
              if(!heading)return;
              if(matchMedia('(max-width: 940px)').matches){
                heading.closest('article')?.scrollIntoView({block:'start'});
                heading.focus({preventScroll:true});
              }else if(heading.getBoundingClientRect().top<-10||heading.getBoundingClientRect().top>=innerHeight-110)heading.focus();
            });
          }}>
          <strong lang="en">{w.term}{w.favorite&&<Star size={13} aria-label="已收藏" fill="currentColor"/>}</strong>
          <span>{[w.partOfSpeech,w.profile?.ukPhonetic||w.profile?.usPhonetic,w.meaning||w.occurrences?.find(o=>o.explanation)?.explanation].filter(Boolean).join(' · ')}</span>
          <small>{vocabularyStatus(w,clock)} · {w.occurrences?.length||0} 处原文{canReviewWord(w)&&!w.archived&&<> · 到期 {dateLabel(w.dueAt)}</>}</small></button>)}
          {rows.length>listed.length&&<button className="quiet" onClick={()=>setWordLimit(n=>n+150)}>显示更多词条</button>}</div>
        </section>}
        <article className="english-surface english-detail">
            {tab==='words'&&selected&&<>
            <header className="english-word-heading">
              <div><small className="quiet-text">{vocabularyStatus(selected,clock)}</small><h2 lang="en" ref={wordHeading} tabIndex={-1}>{selected.term}</h2></div>
              <button className="quiet english-index-return" onClick={()=>{
                wordList.current?.scrollIntoView({block:'start'});
                wordList.current?.focus({preventScroll:true});
              }}><ArrowUp size={15}/>返回词表</button>
            </header>
            <WordSpeech key={selected.id} text={selected.term}/>
            <nav className="english-word-jumps" aria-label="词条内导航">
              <button className="quiet" onClick={()=>wordContext.current?.focus()}>论文语境</button>
              {selected.profile&&<button className="quiet" onClick={()=>wordMaintenance.current?.focus()}>词典校订</button>}
              <button className="quiet" onClick={()=>wordOrganization.current?.focus()}>笔记与管理</button>
            </nav>
            {phase?.busy&&<div className="study-actions"><p className="quiet-text" role="status">{phase.stopping?'正在取消补全…':'AI 正在补全词条…'}</p>
              <button className="quiet" disabled={phase.stopping} onClick={()=>void enrichment.cancel(selected,opening)}>取消补全</button></div>}
            {pendingDetails&&phase?.cancelled&&<div className="english-quote"><p role="status">已取消自动补全，词条和出处已保留。</p>
              <button className="quiet" onClick={()=>enrich(selected,opening,true)}>重试补全</button></div>}
            {pendingDetails&&phase?.error&&<div className="english-quote"><p role="alert">{phase.error}</p>
              <button className="quiet" onClick={()=>enrich(selected,opening,true)}>重试补全</button></div>}
            {pendingDetails&&!learningChoice(selected.profile?'explanation':'meaning').model&&
              <p className="quiet-text">选择 AI 模型后，打开待补词条即可自动完善。 <button className="quiet" onClick={settings}>配置 AI</button></p>}
            <div className="english-detail-grid">
              <section className="english-word-overview" aria-label="词条释义">
                {(['meaning','partOfSpeech','collocations'] as const).map(field=><div className="english-definition" key={field}>
                  <h3>{wordFieldLabels[field]}</h3><p>{wordFieldValue(selected,field)||'待补充'}</p>
                  {selected[`${field}Model`] && <small className="quiet-text">AI 来源 · {selected[`${field}Model`]}</small>}
                  <button className="quiet" onClick={event=>editField(event.currentTarget,selected,field)}>编辑{wordFieldLabels[field]}</button>
                </div>)}
              </section>
              <section className="english-word-context" ref={wordContext} tabIndex={-1} aria-label="论文语境">
                <h3>论文语境 <span className="quiet-text">{occurrences.length}</span></h3>
                {!selected.archived&&new Set(occurrences.map(o=>o.quote.trim()).filter(quote=>quote&&quote.toLowerCase()!==selected.term.trim().toLowerCase())).size>=2&&
                  <button className="quiet" onClick={()=>{setPracticeWord(selected.id);setReviewMode('context');setReviewBookId('');go('review')}}>用这两处做辨义练习</button>}
                {opening ? <>
                  <label className="english-origin-picker">选择出处 <select value={opening.id} onChange={e=>setOrigin(e.target.value)}>{occurrences.map(o=>
                    <option key={o.id} value={o.id}>{title(o)} · 第 {o.page} 页</option>)}</select></label>
                  <blockquote lang="en">{opening.quote||'旧记录未提供摘录'}</blockquote>
                  {opening.excerptKind!=='sentence' && <p className="quiet-text">{opening.excerptKind==='selection'?'选中文字':'原有摘录'}</p>}
                  {(opening.before||opening.after)&&<details className="english-management-fold">
                    <summary>查看前后句</summary>
                    {opening.before&&<p><strong>前一句</strong>　<span lang="en">{opening.before}</span></p>}
                    {opening.after&&<p><strong>后一句</strong>　<span lang="en">{opening.after}</span></p>}
                  </details>}
                  {opening.context && <p><strong>补充语境</strong> {opening.context}</p>}
                  <p>{opening.explanation||'语境释义待补充'}</p>
                  {opening.model && <p className="quiet-text">AI 来源 · {opening.model}</p>}
                  <div className="study-actions">
                    {available(opening) ? <button className="secondary" onClick={()=>source(opening.paperId,opening.page)}><BookOpen size={15}/>返回 PDF 第 {opening.page} 页</button> : <small className="quiet-text">原文在回收站或无法打开</small>}
                    <button className="quiet" onClick={event=>editField(event.currentTarget,selected,'explanation',opening)}>编辑语境释义</button>
                    <button className="quiet" onClick={event=>editField(event.currentTarget,selected,'context',opening)}>补充语境</button>
                    <button className="quiet" disabled={busy} onClick={()=>void remove(selected,opening)}>移除出处</button>
                  </div>
                </> : <p className="quiet-text">此词条暂无论文出处。</p>}
              </section>
            </div>
            </>}
          {editor&&<div hidden={!visibleEditor}>
            <WordFieldEditor key={editor.word.id+'/'+editor.field+'/'+(editor.occurrence?.id||'')} {...editor}
              onSave={reviewed} close={()=>{setEditor(undefined);fieldTrigger.current?.focus()}}/>
          </div>}
          {tab==='words'&&selected&&<>
          {selected.profile&&<>
            <WordProfileContent profile={selected.profile}/>
            <div className="english-word-maintenance" ref={wordMaintenance} tabIndex={-1}>
              <h3>词典校订</h3>
              <EnglishProfileEditor key={selected.id} word={selected} update={reviewed} settings={settings}/>
              <EnglishProfileRefresh key={selected.id} word={selected} update={reviewed} settings={settings}/>
            </div>
          </>}
          <div ref={wordOrganization} tabIndex={-1}><WordManagement key={selected.id} word={selected} library={library} update={reviewed} report={report}/></div>
          {duplicates.length>0 && <div className="english-quote"><strong>同名旧词条</strong>
            {duplicates.map(other=><div className="study-actions" key={other.id}><span>{other.meaning||other.term}</span>
              <button className="quiet" onClick={()=>{setMerge({keep:selected,other});setMergeError('')}}>预览合并</button></div>)}</div>}
          </>}
        </article>
      </div>
      {tab==='words'&&!selected&&<Empty title={query||letter||filter!=='active'||book?'没有匹配的词条':'从一个词开始'} detail={book?'在任意词条的「所属词集」中，可以将它加入词集。':'你可以直接查词，也可以在论文里选中单词或短语后收录。'}/>}
    </section>
    {merge && <Modal title="合并同名词条" close={()=>{if(!busy)setMerge(undefined)}}>
      <p>合并后使用所选词条的释义和复习进度，并汇总两条记录的出处、词集、收藏和个人笔记。</p>
      <WordCandidates items={[merge.keep,merge.other]} busy={busy} choose={id=>{if(id===merge.other.id)setMerge({keep:merge.other,other:merge.keep})}}/>
      <p>保留「{merge.keep.meaning||merge.keep.term}」 · 当前间隔 {merge.keep.interval} 天 · 到期 {dateLabel(merge.keep.dueAt)}</p>
      {mergeError && <p className="error" role="alert">{mergeError}</p>}
      <div className="form-actions"><button className="primary" disabled={busy} onClick={()=>void combine()}>确认合并</button></div>
    </Modal>}
  </div>;
}
