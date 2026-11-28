import { useState } from 'react';
import { api, message, type ProfileFieldReview, type Word, type WordProfile } from './api';
import { readTranslationChoice, saveTranslationChoice, TranslationSettings, type AIConnection, type TranslationChoice } from './TranslationSettings';

type LearningScene = 'default' | 'word' | 'context' | 'writing' | 'practice';
type Scene = LearningScene | 'translation';
type LearningChoices = Partial<Record<LearningScene, TranslationChoice>>;
const preferencesKey = 'rdnext.english.ai-choice';
const labels: Record<Scene,string> = {
  default:'学习默认模型', word:'词汇释义', context:'语境分析与精读', writing:'英语表达', practice:'复习训练', translation:'论文翻译',
};
const providers: Record<string,string> = {codex:'Codex',harness:'DeepSeek Harness',buddy:'腾讯 Buddy'};

function readLearningChoices(): LearningChoices {
  try { return JSON.parse(localStorage.getItem(preferencesKey) || '{}') || {}; }
  catch { return {}; }
}

export function learningChoice(field: string): TranslationChoice {
  const saved = readLearningChoices();
  const scene=field==='writing'?'writing':field==='contrast'||field==='passage'?'practice':field==='explanation'||field==='reading'?'context':'word';
  return saved[scene] || saved.default || readTranslationChoice();
}

export function modelLabel(choice: TranslationChoice, connectionName?: string) {
  return (connectionName || providers[choice.connection] || '自定义 API') + ' · ' + choice.model;
}

export async function requestEnglishDraft(term: string, excerpt: string, field: string, choice: TranslationChoice, signal: AbortSignal) {
  const {connection, selection} = await resolveLearningSelection(choice,signal);
  const result = await api<{text:string;model:string}>('/words/explain','POST',{term, excerpt, field, ...selection},signal);
  return { text:result.text, model:modelLabel({...choice,model:result.model},connection.name) };
}

async function resolveLearningSelection(choice: TranslationChoice, signal?:AbortSignal) {
  if (!choice.model) throw new Error('请在「设置 → AI 服务」选择这个场景要使用的模型。');
  const connections = await api<AIConnection[]>('/translation/connections','GET',undefined,signal);
  const connection = connections.find(item=>item.id===choice.connection);
  if (!connection) throw new Error('AI 连接已失效，请在「设置 → AI 服务」重新选择。');
  return {connection,selection:{...choice,connectionRevision:connection.revision}};
}

export async function lookupWordProfile(term:string,signal:AbortSignal) {
  const {selection}=await resolveLearningSelection(learningChoice('meaning'),signal);
  return api<WordProfile>('/words/lookup','POST',{term,...selection},signal);
}

export async function requestProfileItem(wordID:string,revision:number,target:{field:string;index:number},signal:AbortSignal) {
  const {selection}=await resolveLearningSelection(learningChoice('meaning'),signal);
  return api<{values:string[];review:ProfileFieldReview}>('/words/'+wordID+'/profile-item/draft','POST',{target,revision,...selection},signal);
}

export async function completeSavedWord(word:Word,occurrenceId:string,choice:TranslationChoice,taskId:string,signal:AbortSignal) {
  const {selection}=await resolveLearningSelection(choice,signal);
  return api<Word>('/words/'+word.id+'/enrich','POST',{occurrenceId,taskId,...selection},signal);
}

export type ProfileChange={key:string;label:string;before:string[];after:string[];protected:boolean};
export type ProfilePreview={revision:number;draft:WordProfile;changes:ProfileChange[]};

export async function requestProfilePreview(word:Word,signal:AbortSignal) {
  const {selection}=await resolveLearningSelection(learningChoice('meaning'),signal);
  return api<ProfilePreview>('/words/'+word.id+'/profile-preview','POST',{revision:word.revision,...selection},signal);
}

export async function requestEnglishPractice<T>(input:{kind:'writing';goal:string;text:string}|{kind:'contrast';term:string;excerpts:string[]}|{kind:'passage';wordIds:string[]},signal:AbortSignal) {
  const {connection,selection}=await resolveLearningSelection(learningChoice(input.kind),signal);
  const response=await api<{result:T;model:string}>('/words/practice','POST',{...input,...selection},signal);
  return {result:response.result,model:modelLabel({...selection,model:response.model},connection.name)};
}

export function EnglishAISettings() {
  const [saved,setSaved] = useState(readLearningChoices);
  const [translation,setTranslation] = useState(readTranslationChoice);
  const [editing,setEditing] = useState<Scene>();
  const [error,setError] = useState('');
  function change(scene: Scene, choice?: TranslationChoice) {
    if (scene === 'translation') {
      if (choice) { saveTranslationChoice(choice); setTranslation(choice); }
    } else {
      const next = {...saved,[scene]:choice};
      localStorage.setItem(preferencesKey,JSON.stringify(next));
      setSaved(next);
    }
    setEditing(undefined);
    setError('');
  }
  return <div className="settings-copy english-ai-settings">
    <h2>AI 服务</h2>
    <p className="quiet-text">管理连接和模型。英语学习可为不同任务指定模型，或共用学习默认模型。</p>
    <p className="quiet-text">查词、收录或打开待补词条时，AI 会接收词条和当前选中的论文摘录，用于补全词义及语境。</p>
    <div className="english-settings">
      <div className="english-settings-columns" aria-hidden="true"><span>使用场景</span><span>当前模型</span><span>操作</span></div>
      {(Object.keys(labels) as Scene[]).map(scene=>{
        const current = scene === 'translation' ? translation : saved[scene];
        return <section className="codex-source english-setting-row" key={scene}>
          <div className="english-setting-model"><h3>{labels[scene]}</h3>
            <p className="quiet-text">{current?.model ? modelLabel(current) : scene === 'translation' ? '未选择' : scene === 'default' ? '沿用论文翻译选择' : '跟随学习默认模型'}</p></div>
          <div className="codex-connection-actions"><button className="secondary" onClick={()=>setEditing(scene)}>配置{labels[scene]}</button>
            {scene !== 'translation' && current && <button className="quiet" onClick={()=>{try{change(scene)}catch(err){setError(message(err))}}}>恢复跟随</button>}</div>
        </section>;
      })}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {editing && <TranslationSettings shared title={labels[editing]} initial={editing==='translation'?translation:saved[editing]||saved.default||translation}
      close={()=>setEditing(undefined)} save={choice=>change(editing,choice)}/>}
  </div>;
}
