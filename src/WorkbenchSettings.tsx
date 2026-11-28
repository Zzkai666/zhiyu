import{useEffect,useState,useSyncExternalStore}from'react';
import{ArrowRight,BookOpen,CalendarDays,CirclePlay,FileUp,FolderOpen,Layers,RefreshCw,ShieldCheck}from'lucide-react';
import{CompanionSettings,type IslandStatus}from'./Companion';
import{message}from'./api';
import{DeskArt}from'./Journal';
import{AzhiMascot}from'./Brand';
import{ReadingColorSettings,readingColorStyle,useReadingColors}from'./ReadingColors';
import{AppearanceFields,loadAppearance,saveAppearance,translationStyle,type Appearance}from'./ReaderAppearance';
import{SettingsScene}from'./SettingsScene';
const workbenchThemes={warm:'暖砂',paper:'浅纸',violet:'淡紫'} as const;
type WorkbenchPrefs={theme:keyof typeof workbenchThemes;density:'comfortable'|'compact'|'relaxed'};
const prefKey='rdnext.workbench.appearance.v1',prefEvent='rdnext:workbench-appearance';
function readPrefs():WorkbenchPrefs{
 try{
  const p=JSON.parse(localStorage.getItem(prefKey)||'{}');
  return{theme:Object.hasOwn(workbenchThemes,p.theme)?p.theme:'warm',density:['compact','relaxed'].includes(p.density)?p.density:'comfortable'};
 }catch{return{theme:'warm',density:'comfortable'}}
}
function applyPrefs(){const p=readPrefs();document.documentElement.dataset.workbenchTheme=p.theme;document.documentElement.dataset.density=p.density}
export function initWorkbenchAppearance(){applyPrefs();window.addEventListener(prefEvent,applyPrefs);window.addEventListener('storage',applyPrefs)}
function subscribeToAppearance(notify:()=>void){
 window.addEventListener(prefEvent,notify);window.addEventListener('storage',notify);
 return()=>{window.removeEventListener(prefEvent,notify);window.removeEventListener('storage',notify)};
}
export function useWorkbenchTheme(){
 return useSyncExternalStore(subscribeToAppearance,()=>readPrefs().theme);
}
function WorkbenchPreferences(){
 const[prefs,setPrefs]=useState(readPrefs),[error,setError]=useState(''),[note,setNote]=useState('');
 useEffect(()=>{const sync=()=>setPrefs(readPrefs());window.addEventListener(prefEvent,sync);window.addEventListener('storage',sync);return()=>{window.removeEventListener(prefEvent,sync);window.removeEventListener('storage',sync)}},[]);
 function change(patch:Partial<WorkbenchPrefs>){try{const next={...readPrefs(),...patch};localStorage.setItem(prefKey,JSON.stringify(next));setPrefs(next);window.dispatchEvent(new Event(prefEvent));setError('');setNote('已保存，立即应用到工作台')}catch(e){setError('偏好未能保存：'+message(e))}}
 return <section className="workbench-preferences">
  <h3>主题与界面密度</h3>
  <p className="quiet-text">为工作台选择配色和显示密度。</p>
  <label>工作台主题<select aria-label="工作台主题" value={prefs.theme} onChange={e=>change({theme:e.target.value as WorkbenchPrefs['theme']})}>
   {Object.entries(workbenchThemes).map(([id,label])=><option key={id} value={id}>{label}</option>)}
  </select></label>
  <label>界面密度<select aria-label="界面密度" value={prefs.density} onChange={e=>change({density:e.target.value as WorkbenchPrefs['density']})}>
   <option value="comfortable">舒适</option><option value="compact">紧凑</option><option value="relaxed">宽松</option>
  </select></label>
  {note&&<p className="quiet-text" role="status">{note}</p>}
  {error&&<p className="error" role="alert">{error}</p>}
 </section>
}
export function GeneralSettings(){
 const[info,setInfo]=useState<{directory:string}>(),[status,setStatus]=useState<IslandStatus>(),[error,setError]=useState('');
 useEffect(()=>{void window.desktop.workspaceInfo().then(setInfo).catch(e=>setError(message(e)));const load=()=>void window.desktop.islandStatus().then(setStatus).catch(e=>setError(message(e)));load();const t=setInterval(load,2000);return()=>clearInterval(t)},[]);
 return <div className="settings-copy"><DeskArt kind="settings"/><h2>常规</h2><p className="quiet-text">让工作台按你的习惯工作。</p><div className="settings-grid"><div className="settings-general-main"><CompanionSettings/><section className="workspace-location"><h3>本地数据目录</h3><p className="quiet-text">文献、译文、批注和待办保存在这里。</p>{info?<><code>{info.directory}</code><button className="secondary" onClick={()=>void window.desktop.openWorkspaceFolder().catch(e=>setError(message(e)))}><FolderOpen size={16}/>打开数据目录</button></>:<p>正在读取目录…</p>}{error&&<p className="error" role="alert">{error}</p>}</section><WorkbenchPreferences/></div><SettingsScene category="general" values={{}} desktop={status}/></div></div>
}
export function ReadingSettings(){
 const colors=useReadingColors(),[appearance,setAppearance]=useState(loadAppearance),[error,setError]=useState('');
 useEffect(()=>{const sync=()=>setAppearance(loadAppearance());window.addEventListener('rdnext:reader-appearance',sync);window.addEventListener('storage',sync);return()=>{window.removeEventListener('rdnext:reader-appearance',sync);window.removeEventListener('storage',sync)}},[]);
 function change(value:Appearance){try{saveAppearance(value);setAppearance(value);setError('')}catch(e){setError('排版未能保存：'+message(e))}}
 return <div className="settings-copy"><DeskArt kind="settings"/><h2>阅读</h2><p className="quiet-text">颜色、字号和间距，在旁边看见效果。</p><div className="reading-settings-layout"><div className="reading-settings-controls"><ReadingColorSettings/><section className="reading-font-settings"><h3>译文排版</h3><div className="form"><AppearanceFields value={appearance} onChange={change}/></div><button className="quiet" onClick={()=>change({...loadAppearance(),font:'sans',size:18,leading:1.95,gap:.65,measure:38,align:'start',indent:2})}>恢复默认排版</button></section>{error&&<p className="error" role="alert">{error}</p>}</div><aside className="reading-live-preview" style={{...readingColorStyle(colors),...translationStyle(appearance)}} aria-label="阅读效果预览"><small>对应段落预览 · 原文与译文同色</small><p className="source-example">Reading helps us connect ideas. <span className="sentence-example">A clear paragraph makes it easier to follow the argument.</span></p><p className="appearance-preview">阅读帮助我们连接不同的想法。清楚的段落和适当的间距，可以让长时间的核对与理解更轻松。</p><DeskArt/></aside></div></div>
}
export function HelpPage({importPaper,library,planner,replayGuide}:{importPaper:()=>void;library:()=>void;planner:()=>void;replayGuide:()=>void}){
 const[island,setIsland]=useState<IslandStatus>(),[model,setModel]=useState<boolean>(),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function check(){setError('');const result=await Promise.allSettled([window.desktop.islandStatus(),window.desktop.layoutReady()]);if(result[0].status==='fulfilled')setIsland(result[0].value);else setError(message(result[0].reason));if(result[1].status==='fulfilled')setModel(result[1].value);else setError(message(result[1].reason))}
 useEffect(()=>{void check()},[]);
 async function exportStatus(){try{const text=['# 知屿状态摘要','版本：'+import.meta.env.APP_VERSION,'平台：Windows x64','版面模型：'+(model===undefined?'未检查':model?'可用':'未配置'),'桌面小岛：'+(!island?'未检查':!island.installed?'未安装':island.ready?'已连接':island.running?'启动中':'已关闭'),'','此摘要不包含文献内容、账号、凭据或个人目录。'].join('\n');const saved=await window.desktop.saveMarkdown('知屿-状态摘要',text);setNotice(saved?'状态摘要已导出':'已取消导出')}catch(e){setError(message(e))}}
 return <div className="workspace-page help-page"><header className="page-heading"><div><p className="section-label">知屿 · {import.meta.env.APP_VERSION}</p><h1>版本与帮助</h1><p>把工具安顿好，再回到想做的事。</p></div><AzhiMascot/></header><div className="help-columns"><section className="help-panel"><h2>快速上手</h2><button className="help-action" onClick={replayGuide}><CirclePlay size={25}/><span><strong>观看文献引导</strong><small>动画演示导入、区块核对、双语对照和批注导出。</small></span><ArrowRight size={17}/></button><button className="help-action" onClick={importPaper}><FileUp size={25}/><span><strong>导入第一篇论文</strong><small>本地 PDF、arXiv、DOI 或公开论文链接。</small></span><ArrowRight size={17}/></button><button className="help-action" onClick={library}><BookOpen size={25}/><span><strong>核对后全文翻译</strong><small>打开论文，核对区块后使用 Codex 翻译。</small></span><ArrowRight size={17}/></button><button className="help-action" onClick={planner}><CalendarDays size={25}/><span><strong>管理每日待办</strong><small>重要日期常驻，重复安排按当天独立勾选。</small></span><ArrowRight size={17}/></button></section><section className="help-panel"><div className="section-heading"><h2>本机组件</h2><button className="quiet" onClick={()=>void check()}><RefreshCw size={14}/>重新检查</button></div><div className="help-status"><span>内嵌 PDF 阅读</span><span>可用</span></div><div className="help-status"><span>版面模型</span><span>{model===undefined?'正在检查…':model?'已配置':'未配置'}</span></div><div className="help-status"><span>桌面小岛</span><span>{!island?'正在检查…':!island.installed?'未安装（可选）':island.ready?'已连接':island.running?'启动中':'已安装，未开启'}</span></div><p>工作台可以独立使用。小岛通过安装包补装；更新前请先完整退出旧版。</p></section><section className="help-panel"><h2><Layers size={19}/> 阅读与使用说明</h2><details><summary>怎样核对被截断的段落？</summary><p>在“翻译准备”中依次定位不确定项。可以选择多个正文区块连接成完整段落，再翻译或重译。图、表和长公式保留裁图。</p></details><details><summary>双语阅读与标注</summary><p>原文和译文默认各半，拖动中间分隔条改变比例。点击段落双向定位，多处原文入口在对应译文附近。评论保存在 PDF 标注上。</p></details><details><summary>小岛与退出</summary><p>关闭工作台窗口可以保留小岛。完整退出使用托盘“退出知屿”；未保存内容会先核对，取消退出会保留编辑。</p></details><details><summary>数据与反馈</summary><p>资料保存于本机。遇到问题可导出组件状态，并附上操作步骤与截图。软件不会自动上传诊断摘要。</p></details></section><section className="help-panel"><h2><ShieldCheck size={19}/> 开源组件与反馈</h2><p>桌面小岛基于 Daozai，保留原有主题与动效，使用 MIT License。分发包内同时保留其原始许可和第三方组件说明。</p><p>新版可在 GitHub 发布页下载。英语学习和论文翻译的模型可在「设置 → AI 服务」中按场景配置。</p><button className="secondary" onClick={()=>void exportStatus()}>导出状态摘要</button>{notice&&<p role="status">{notice}</p>}{error&&<p className="error" role="alert">{error}</p>}</section></div><p className="help-signoff">知屿 · 慢慢来，也在前进。</p></div>
}
