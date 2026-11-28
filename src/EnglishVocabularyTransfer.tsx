import { useRef, useState } from 'react';
import { ArrowLeft, Download, Upload } from 'lucide-react';
import { api, message, type VocabularyFile, type VocabularyFormat } from './api';

type ImportReport = {
  ready:number; duplicates:number; invalid:number; books:number; reusedBooks:number;
  occurrences:number; missingSources:number; reviews:number; samples:string[];
  issues:{line:number;term?:string;reason:string}[]|null;token:string;applied:boolean;
};

export function EnglishVocabularyTransfer({back,imported}:{back:()=>void;imported:()=>void}) {
  const [file,setFile]=useState<VocabularyFile>();
  const [preview,setPreview]=useState<ImportReport>();
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const active=useRef(false);

  async function run(task:()=>Promise<void>) {
    if(active.current)return;
    active.current=true;setPending(true);setError('');setStatus('');
    try{await task()}
    catch(err){setError(message(err))}
    finally{active.current=false;setPending(false)}
  }

  const inspect=(input:VocabularyFile,token?:string)=>api<ImportReport>('/words/import','POST',{format:input.format,contents:input.contents,token});

  function choose() {
    void run(async()=>{
      const selected=await window.desktop.openVocabulary();
      if(!selected)return;
      setFile(selected);setPreview(undefined);
      setPreview(await inspect(selected));
    });
  }

  function apply() {
    if(!file||!preview||preview.applied)return;
    void run(async()=>{
      try{
        const result=await inspect(file,preview.token);
        setPreview(result);
        imported();
      }catch(err){
        setPreview(undefined);
        throw err;
      }
    });
  }

  function exportFile(format:VocabularyFormat) {
    void run(async()=>{
      const response=await fetch('/api/words/export?format='+format);
      if(!response.ok)throw Error((await response.json()).error||'词库导出失败');
      const contents=await response.text();
      const saved=await window.desktop.saveVocabulary(format,format==='csv'&&!contents.startsWith('\ufeff')?'\ufeff'+contents:contents);
      if(saved)setStatus(format==='json'?'JSON 词库备份已保存':'CSV 词表已保存');
    });
  }

  return <section className="english-capability english-transfer-page" aria-labelledby="vocabulary-transfer-heading">
    <header className="english-capability-header">
      <h2 id="vocabulary-transfer-heading">词库导入导出</h2>
      <button className="quiet" onClick={back}><ArrowLeft size={15}/>返回生词本</button>
    </header>
    <section className="english-transfer-tools" aria-label="词库文件操作">
      <div className="english-surface"><span className="english-home-icon"><Upload size={20}/></span>
        <h3>导入词库</h3><p>先预览 JSON 备份或 UTF-8 CSV 词表，再确认导入。已有词条会自动跳过。</p>
        <button className="primary" disabled={pending} onClick={choose}>选择词库文件</button>
      </div>
      <div className="english-surface"><span className="english-home-icon"><Download size={20}/></span>
        <h3>导出词库</h3><p>JSON 保存词典内容、出处、复习记录和词集。CSV 用于交换词表。PDF 文件需单独保留。</p>
        <div className="study-actions">
          <button className="secondary" disabled={pending} onClick={()=>exportFile('json')}><Download size={16}/>导出 JSON 备份</button>
          <button className="secondary" disabled={pending} onClick={()=>exportFile('csv')}>导出 CSV 词表</button>
        </div>
      </div>
    </section>
    {pending&&<p role="status">正在处理词库文件…</p>}
    {status&&<p role="status">{status}</p>}
    {error&&<p role="alert" className="error">{error}</p>}
    {file&&!preview&&!pending&&<button className="secondary" onClick={()=>void run(async()=>setPreview(await inspect(file)))}>重新预览</button>}
    {file&&preview&&<section className="english-surface english-transfer-report" aria-label={preview.applied?'导入结果':'导入预览'}>
      <h3>{preview.applied?'导入结果':'导入预览'}</h3>
      <p className="quiet-text">{file.name}</p>
      <dl className="english-transfer-counts">
        <div><dt>{preview.applied?'已导入词条':'可导入词条'}</dt><dd>{preview.ready}</dd></div>
        <div><dt>跳过重复项</dt><dd>{preview.duplicates}</dd></div>
        <div><dt>无效行</dt><dd>{preview.invalid}</dd></div>
      </dl>
      {file.format==='json'&&<p>词集 {preview.books} 个新增、{preview.reusedBooks} 个沿用 · 出处 {preview.occurrences} 条 · 复习记录 {preview.reviews} 条</p>}
      {preview.missingSources>0&&<p>有 {preview.missingSources} 条出处的原 PDF 未在当前文献库。摘录会保留，导入同一份 PDF 后可返回原页。</p>}
      {!preview.applied&&preview.samples.length>0&&<p className="quiet-text">词条例子　{preview.samples.join('、')}</p>}
      {Boolean(preview.issues?.length)&&<details className="english-management-fold"><summary>查看跳过项和无效行</summary>
        <ul className="english-transfer-issues">{preview.issues?.map((issue,index)=><li key={index}>
          {issue.line>0&&`${file.format==='csv'?'第 '+issue.line+' 行':'第 '+issue.line+' 条'}　`}{issue.term&&issue.term+'　'}{issue.reason}
        </li>)}</ul>
        {preview.invalid+preview.duplicates>50&&<p className="quiet-text">此处最多显示 50 项，统计包含全部记录。</p>}
      </details>}
      {!preview.applied&&<button className="primary" disabled={pending||!(preview.ready||preview.books)} onClick={apply}>确认导入</button>}
      {preview.applied&&<button className="secondary" onClick={back}>查看生词本</button>}
    </section>}
  </section>;
}
