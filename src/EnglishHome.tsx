import { ArrowRight, BookOpen, BookText, ChevronRight, PenLine, RotateCcw } from 'lucide-react';
import { EnglishProgress, useEnglishProgress } from './EnglishProgress';
import { useWorkbenchTheme } from './WorkbenchSettings';

export type EnglishCapability='words'|'read'|'writing'|'review';

export function EnglishHome({wordCount,due,clock,open}:{
  wordCount:number;due:number;clock:number;open:(capability:EnglishCapability)=>void;
}) {
  const progress = useEnglishProgress(clock);
  const today = progress.days?.at(-1);
  const violet=useWorkbenchTheme()==='violet';
  const reviewSummary=violet
    ? (due?`生词本有 ${due} 个词可以练习`:'生词本暂无可复习词条')
    : (due?`今日有 ${due} 个词到期`:'今日没有到期词条');
  const capabilities=[
    {id:'words',title:'词汇积累',icon:BookText,detail:wordCount?`生词本已收录 ${wordCount} 个词`:'查词与生词本'},
    {id:'read',title:'论文精读',icon:BookOpen,detail:'拆解长句的主干和修饰关系'},
    {id:'writing',title:'英语表达',icon:PenLine,detail:'改写英文稿并查看修改建议'},
  ] as const;
  return <div className="english-home">
    <EnglishProgress progress={progress}/>
    <section className="english-home-paths" aria-label="英语能力入口">
      <button type="button" className="english-review-entry" onClick={()=>open('review')}>
        <span className="english-review-entry-title"><RotateCcw size={18}/><strong>复习训练</strong></span>
        <span>{reviewSummary}</span>
        {Boolean(today?.reviewed) && today && <span className="english-review-entry-meter">
          <span>今日词卡认识 <strong>{today.known} / {today.reviewed}</strong> 次</span>
          <span aria-hidden="true"><i style={{ width: `${today.known / today.reviewed * 100}%` }}/></span>
        </span>}
        <span className="english-entry-action">{due?'开始今日复习':'查看复习训练'}<ArrowRight size={16}/></span>
      </button>
      <div className="english-home-index">
        <h2>继续学习</h2>
        {capabilities.map(({id,title,icon:Icon,detail})=>
          <button type="button" className="english-home-card" key={id} onClick={()=>open(id)}>
            <span className="english-home-icon"><Icon size={19}/></span>
            <span className="english-home-copy"><strong>{title}</strong><span>{detail}</span></span>
            <ChevronRight className="english-home-arrow" size={16} aria-hidden="true"/>
          </button>)}
      </div>
    </section>
  </div>;
}
