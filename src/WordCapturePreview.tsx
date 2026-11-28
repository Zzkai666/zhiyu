import { useId, useLayoutEffect, useRef, useState } from 'react';
import { BookPlus } from 'lucide-react';
import type { WordCandidate } from './api';
import { WordCandidates } from './Notes';
import type { WordCaptureRequest } from './WordCapture';
import { EnglishLemmaHint } from './EnglishLemma';
import './word-capture.css';

export function WordCapturePreview({input,paperTitle,point,busy,error,candidates,close,save}: {
  input:WordCaptureRequest;paperTitle:string;point:{x:number;y:number;right:number};busy:boolean;error:string;
  candidates:WordCandidate[];close:()=>void;save:(id?:string, term?:string)=>void;
}) {
  const [lemma, setLemma] = useState('');
  const term = lemma || input.term;
  const heading=useId();
  const panel=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    const node=panel.current;
    if(!node)return;
    function position() {
      if(!node)return;
      const {offsetWidth:width,offsetHeight:height}=node;
      let x=point.x;
      let y=point.y;
      if(y+height+12>innerHeight){
        if(point.y-height-26>=12)y=point.y-height-26;
        else if(point.right+width+24<=innerWidth){x=point.right+12;y=point.y-height/2}
        else if(point.x-width-24>=0){x=point.x-width-12;y=point.y-height/2}
      }
      node.style.left=Math.max(12,Math.min(x,innerWidth-width-12))+'px';
      node.style.top=Math.max(12,Math.min(y,innerHeight-height-12))+'px';
    }
    position();
    node.focus({preventScroll:true});
    const resize=new ResizeObserver(position);
    resize.observe(node);
    window.addEventListener('resize',position);
    return ()=>{resize.disconnect();window.removeEventListener('resize',position)};
  },[point]);

  return <section className="word-capture-preview" ref={panel} tabIndex={-1} aria-labelledby={heading} onKeyDown={event=>{
    if(event.key==='Escape'&&!busy){event.stopPropagation();close()}
  }}>
    <header>
      <div><h2 id={heading}>收录生词</h2><strong lang="en">{term}</strong></div>
      <span className="quiet-text">PDF 第 {input.page} 页</span>
    </header>
    {!busy&&!candidates.length&&(lemma
      ? <button className="quiet" type="button" onClick={()=>setLemma('')}>保留原词形 {input.term}</button>
      : <EnglishLemmaHint term={input.term} useLemma={setLemma}/>)}
    <p className="word-capture-source">{paperTitle}</p>
    <dl className="word-capture-excerpts">
      {input.before&&<div><dt>前一句</dt><dd lang="en">{input.before}</dd></div>}
      <div className="word-capture-current"><dt>{input.excerptKind==='sentence'?'所在原句':'选中文字'}</dt><dd lang="en">{input.quote}</dd></div>
      {input.after&&<div><dt>后一句</dt><dd lang="en">{input.after}</dd></div>}
    </dl>
    <p className="quiet-text">需要补全且已配置 AI 时，会将词条和上方摘录发送给所选的 AI 服务。</p>
    {error&&<p role="alert" className="error">{error}</p>}
    {candidates.length>0&&<><p>选择一个已有词条来关联这处原文。</p><WordCandidates items={candidates} busy={busy} choose={id=>save(id,term)}/></>}
    <footer className="study-actions">
      <button className="quiet" type="button" onClick={close} disabled={busy}>取消</button>
      {!candidates.length&&<button className="primary" type="button" onClick={()=>save(undefined,term)} disabled={busy}>
        <BookPlus size={16}/>{busy?'正在收录…':'确认收录'}
      </button>}
    </footer>
  </section>;
}
