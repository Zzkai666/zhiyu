import { useEffect, useRef, useState } from 'react';
import { Archive, Star } from 'lucide-react';
import { api, APIError, message, type Word, type Wordbook } from './api';
import { canReviewWord, ratings, wordIsDue } from './EnglishReview';

export const masteredDays=14;
export const isMastered=(word:Word)=>word.lastRating==='known'&&word.interval>=masteredDays;
export const vocabularyFilters={active:'全部词条',unfilled:'待补释义',due:'待复习',mastered:'已掌握',favorite:'收藏',archived:'已归档'};
export type VocabularyFilter=keyof typeof vocabularyFilters;

export function matchesVocabularyFilter(word:Word,filter:VocabularyFilter,clock:number) {
  if(filter==='archived')return Boolean(word.archived);
  if(word.archived)return false;
  switch(filter){
    case 'unfilled': return !canReviewWord(word);
    case 'due': return wordIsDue(word,clock);
    case 'mastered': return isMastered(word);
    case 'favorite': return Boolean(word.favorite);
    default: return true;
  }
}

export function vocabularyText(word:Word) {
  const profile=word.profile;
  return [word.term,word.meaning,word.partOfSpeech,word.collocations,word.personalNote,
    profile?.summary,profile?.ukPhonetic,profile?.usPhonetic,profile?.academicUsage,profile?.wordFormation,
    ...(profile?.senses.flatMap(sense=>[sense.chinese,sense.english,sense.partOfSpeech,sense.example,sense.usage,sense.exampleTranslation])||[]),
    ...([profile?.collocations,profile?.phrases,profile?.synonyms].flatMap(items=>items?.flatMap(item=>[item.term,item.note])||[])),
    ...[profile?.antonyms,profile?.forms,profile?.derivatives].flatMap(items=>items||[])];
}

export function vocabularyStatus(word:Word,clock:number) {
  if(word.archived)return '已归档';
  if(!canReviewWord(word))return '待补释义';
  if(wordIsDue(word,clock))return '待复习';
  if(isMastered(word))return '已掌握';
  return '学习中';
}

export function useWordbooks() {
  const [books,setBooks]=useState<Wordbook[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const pending=useRef(false);

  async function refresh(signal?:AbortSignal) {
    const next=await api<Wordbook[]>('/wordbooks','GET',undefined,signal);
    if(!signal?.aborted){setBooks(next);setLoaded(true);setError('')}
  }

  useEffect(()=>{
    const request=new AbortController();
    void refresh(request.signal).catch(err=>{if(!request.signal.aborted)setError(message(err))});
    return ()=>request.abort();
  },[]);

  async function run(action:()=>Promise<void>) {
    if(pending.current)return false;
    pending.current=true;setBusy(true);setError('');
    try{await action();return true}
    catch(err){
      if(err instanceof APIError&&(err.status===404||err.status===409))await refresh().catch(()=>{});
      setError(message(err));
      return false;
    }
    finally{pending.current=false;setBusy(false)}
  }

  return {books,error,busy,loaded,reload:()=>run(()=>refresh()),
    save:(name:string,book?:Wordbook)=>run(async()=>{
      await api('/wordbooks'+(book?'/'+book.id:''),book?'PATCH':'POST',{name,revision:book?.revision});
      await refresh();
    }),
    remove:(book:Wordbook)=>run(async()=>{await api('/wordbooks/'+book.id+'?revision='+book.revision,'DELETE');await refresh()}),
    include:(book:Wordbook,id:string,included:boolean)=>run(async()=>{
      await api('/wordbooks/'+book.id+'/items/'+id,'PUT',{included});
      await refresh();
    })};
}

type Wordbooks=ReturnType<typeof useWordbooks>;

export function VocabularyBooks({library,selected,choose,review,due,counts}: {
  library:Wordbooks; selected?:Wordbook; choose:(id:string)=>void; review:()=>void; due:number; counts:Map<string,number>;
}) {
  const [editor,setEditor]=useState<{book?:Wordbook;name:string}>();
  return <section className="english-books" aria-label="词集">
    <div className="english-book-toolbar">
      <label>词集<select value={selected?.id||''} onChange={e=>{choose(e.target.value);setEditor(undefined)}}>
        <option value="">所有词集</option>
        {library.books.map(book=><option key={book.id} value={book.id}>{book.name}（{counts.get(book.id)||0}）</option>)}
      </select></label>
      <button className="quiet" disabled={!library.loaded||library.busy} onClick={()=>setEditor({name:''})}>新建词集</button>
      {selected&&<>
        <button className="quiet" disabled={library.busy} onClick={()=>setEditor({name:selected.name,book:selected})}>重命名</button>
        <button className="quiet" disabled={library.busy} onClick={()=>{
          if(window.confirm(`删除词集「${selected.name}」？词条仍会保存在生词本。`))void library.remove(selected);
        }}>删除词集</button>
        <button className="secondary" onClick={review}>复习此词集（{due}）</button>
      </>}
    </div>
    {editor&&<form className="english-book-toolbar" onSubmit={e=>{
      e.preventDefault();
      void library.save(editor.name,editor.book).then(saved=>{
        if(saved)setEditor(current=>current===editor?undefined:current);
      });
    }}>
      <label>{editor.book?'新名称':'词集名称'}<input autoFocus disabled={library.busy} value={editor.name} maxLength={60} onChange={e=>setEditor({...editor,name:e.target.value})}/></label>
      <button className="primary" disabled={library.busy||!editor.name.trim()}>保存词集</button>
      <button type="button" className="quiet" onClick={()=>setEditor(undefined)}>取消</button>
    </form>}
    {library.error&&<p className="error" role="alert">{library.error} <button className="quiet" onClick={()=>void library.reload()}>刷新词集</button></p>}
  </section>;
}

type HistoryEntry={rating:Word['lastRating'];reviewedAt:string;oldInterval:number;newInterval:number;dueAt:string};

function ReviewHistory({word}:{word:Word}) {
  const [open,setOpen]=useState(false);
  const [rows,setRows]=useState<HistoryEntry[]>();
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!open)return;
    const request=new AbortController();
    setRows(undefined);setError('');
    void api<HistoryEntry[]>('/words/'+word.id+'/reviews','GET',undefined,request.signal).then(result=>{
      if(!request.signal.aborted)setRows(result);
    }).catch(err=>{if(!request.signal.aborted)setError(message(err))});
    return ()=>request.abort();
  },[open,word.id,word.revision]);
  return <details className="english-management-fold" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>复习记录</summary>
    {error?<p role="alert" className="error">{error}</p>:!rows?<p role="status">正在读取复习记录…</p>:rows.length?
      <ol className="english-history">{rows.map((row,index)=><li key={index}>
        <time dateTime={row.reviewedAt}>{new Date(row.reviewedAt).toLocaleString('zh-CN')}</time>
        <strong>{ratings.find(rating=>rating.id===row.rating)?.label}</strong>
        <span>间隔 {row.oldInterval} → {row.newInterval} 天</span>
      </li>)}</ol>:<p className="quiet-text">这条生词还没有评分记录。</p>}
    <p className="quiet-text">最近一次评为「认识」且当前间隔达到 {masteredDays} 天后，计入已掌握。</p>
  </details>;
}

export function WordManagement({word,library,update,report}:{word:Word;library:Wordbooks;update:(word:Word)=>void;report:(message:string)=>void}) {
  const [note,setNote]=useState<{text:string;original:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const original=word.personalNote||'';
  const conflict=note!==undefined&&note.original!==original;

  async function save(changes:{favorite?:boolean;archived?:boolean;personalNote?:string},notice:string) {
    if(busy)return;
    setBusy(true);setError('');
    try{
      const saved=await api<Word>('/words/'+word.id+'/organize','PATCH',{...changes,revision:word.revision});
      if(changes.personalNote!==undefined)setNote(undefined);
      update(saved);report(notice);
    }catch(err){
      if(err instanceof APIError && err.status===409){
        const current=await api<Word>('/words/'+word.id).catch(()=>undefined);
        if(current)update(current);
      }
      setError(message(err));
    }finally{setBusy(false)}
  }

  return <section className="english-word-management" aria-label="生词管理">
    <h3>笔记与管理</h3>
    <div className="study-actions">
      <button className="secondary" aria-pressed={Boolean(word.favorite)} disabled={busy} onClick={()=>void save({favorite:!word.favorite},word.favorite?'已取消收藏':'已收藏')}>
        <Star size={15} fill={word.favorite?'currentColor':'none'}/>{word.favorite?'取消收藏':'收藏词条'}</button>
      <button className="quiet" disabled={busy} onClick={()=>void save({archived:!word.archived},word.archived?'词条已恢复':'词条已归档')}>
        <Archive size={15}/>{word.archived?'恢复词条':'归档词条'}</button>
    </div>
    {error&&<p role="alert" className="error">{error}</p>}
    <details className="english-management-fold">
      <summary>所属词集{library.loaded?`（${library.books.filter(book=>book.wordIds.includes(word.id)).length}）`:''}</summary>
      <div className="english-membership">
        {library.books.map(book=><label key={book.id}><input type="checkbox" checked={book.wordIds.includes(word.id)}
          disabled={library.busy} onChange={e=>void library.include(book,word.id,e.target.checked)}/>{book.name}</label>)}
        {!library.books.length&&<p className="quiet-text">{library.loaded?'先在词集栏新建一个词集。':'正在读取词集…'}</p>}
      </div>
    </details>
    <details className="english-management-fold">
      <summary>个人笔记</summary>
      {note?<form className="form" onSubmit={e=>{e.preventDefault();void save({personalNote:note.text},'个人笔记已保存')}}>
        <label>编辑个人笔记<textarea rows={4} maxLength={4000} value={note.text} onChange={e=>setNote({...note,text:e.target.value})}/></label>
        {conflict&&<p role="status">笔记已在其他位置更新。<button className="quiet" type="button" onClick={()=>setNote({text:original,original})}>载入已保存笔记</button></p>}
        <div className="study-actions">
          <button className="primary" disabled={busy||conflict||note.text===original}>保存笔记</button>
          <button className="quiet" type="button" disabled={busy} onClick={()=>{
            if(note.text===note.original||window.confirm('放弃未保存的笔记？'))setNote(undefined);
          }}>取消</button>
        </div>
      </form>:<>
        {original&&<p className="english-personal-note">{original}</p>}
        <button className="quiet" onClick={()=>setNote({text:original,original})}>{original?'编辑笔记':'添加笔记'}</button>
      </>}
    </details>
    <ReviewHistory word={word}/>
  </section>;
}
