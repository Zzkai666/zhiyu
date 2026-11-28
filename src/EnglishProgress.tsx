import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Activity, CalendarDays } from 'lucide-react';
import { api, message } from './api';
import { localDay } from './Journal';

type LearningDay = {
  date: string;
  collected: number;
  reviewed: number;
  known: number;
  drills: number;
  correct: number;
  reading: number;
  writing: number;
  context: number;
};

type Period = 7 | 30;
type ProgressResult = { key: string; days: LearningDay[] } | { key: string; error: string };
const chartMetrics = {
  activity: '学习活动',
  review: '词卡认识率',
  drill: '专项答对率',
} as const;
type ChartMetric = keyof typeof chartMetrics;

function practiceCount(day: LearningDay) {
  return day.drills + day.reading + day.writing + day.context;
}

function activityCount(day: LearningDay) {
  return day.collected + day.reviewed + practiceCount(day);
}

function accuracy(day: LearningDay, metric: 'review' | 'drill') {
  const [success, attempts] = metric === 'review' ? [day.known, day.reviewed] : [day.correct, day.drills];
  return attempts > 0 ? Math.round(success / attempts * 100) : undefined;
}

function dateLabel(date: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC',
  }).format(new Date(date + 'T00:00:00Z'));
}

export function useEnglishProgress(clock: number) {
  const [period, setPeriod] = useState<Period>(7);
  const [result, setResult] = useState<ProgressResult>();
  const [revision, setRevision] = useState(0);
  const today = localDay(new Date(clock));
  const offset = -new Date(clock).getTimezoneOffset();
  const key = `${today}/${offset}/${period}/${revision}`;

  useEffect(() => {
    const refresh = () => setRevision(current => current + 1);
    window.addEventListener('english-learning-progress-changed', refresh);
    window.addEventListener('workspace-data-changed', refresh);
    return () => {
      window.removeEventListener('english-learning-progress-changed', refresh);
      window.removeEventListener('workspace-data-changed', refresh);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ days: LearningDay[] }>(`/words/progress?days=${period}&offset=${offset}`, 'GET', undefined, controller.signal)
      .then(({ days }) => {
        if (!controller.signal.aborted) setResult({ key, days });
      })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ key, error: message(error) });
      });
    return () => controller.abort();
  }, [key, offset, period]);

  const days = result?.key === key && 'days' in result ? result.days : undefined;
  const error = result?.key === key && 'error' in result ? result.error : undefined;
  return { today, days, error, period, setPeriod, reload: () => setRevision(current => current + 1) };
}

function LearningChart({ days, active, today, period, metric, select }: {
  days: LearningDay[];
  active: string;
  today: string;
  period: Period;
  metric: ChartMetric;
  select: (date: string) => void;
}) {
  const chart = useRef<HTMLDivElement>(null);
  const peak = Math.max(0, ...days.map(activityCount));
  const step = Math.max(1, Math.ceil(peak / 3));
  const ceiling = step * 3;
  const volume = metric === 'activity';
  const axis = volume ? [ceiling, step * 2, step, 0] : [100, 75, 50, 25, 0];

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destination = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: days.length - 1 }[event.key];
    if (destination === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(days.length - 1, destination));
    select(days[next].date);
    chart.current?.querySelectorAll('button')[next]?.focus();
  }

  return <div className="english-chart" ref={chart} data-period={period} role="group" aria-label={'每日' + chartMetrics[metric]}>
    <div className="english-chart-grid" aria-hidden="true">
      {axis.map(mark => <div className="english-chart-line" key={mark}><span>{volume ? mark : `${mark}%`}</span></div>)}
    </div>
    <div className="english-chart-days" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
      {days.map((day, index) => {
        const count = activityCount(day);
        const training = practiceCount(day);
        const score = metric === 'activity' ? undefined : accuracy(day, metric);
        const label = volume ? `${count} 次学习活动` : score === undefined ? '无答题记录' : `${chartMetrics[metric]} ${score}%`;
        const marked = period === 7 || (days.length - 1 - index) % 5 === 0;
        return <button type="button" key={day.date} aria-label={`${day.date}，${label}`}
          title={`${dateLabel(day.date)} · ${label}`} aria-pressed={day.date === active}
          tabIndex={day.date === active ? 0 : -1}
          onKeyDown={event => moveFocus(event, index)} onClick={() => select(day.date)}>
          <span className="english-chart-column" aria-hidden="true">
            {volume && count > 0 ? <span className="english-chart-stack" style={{ height: `${count / ceiling * 100}%` }}>
              {day.collected > 0 && <span className="english-chart-collection" style={{ flexGrow: day.collected }}/>}
              {day.reviewed > 0 && <span className="english-chart-review" style={{ flexGrow: day.reviewed }}/>}
              {training > 0 && <span className="english-chart-practice" style={{ flexGrow: training }}/>}
            </span> : score !== undefined
              ? <span className={`english-chart-score english-chart-${metric === 'review' ? 'review' : 'practice'}`} style={{ height: `${score}%` }}/>
              : <span className="english-chart-empty"/>}
          </span>
          <span className="english-chart-tick" aria-hidden="true">{marked ? day.date === today ? '今' : Number(day.date.slice(-2)) : '\u00a0'}</span>
        </button>;
      })}
    </div>
  </div>;
}

function DayDetails({ day, today }: { day: LearningDay; today: string }) {
  const metrics = [
    ['收录词条', day.collected, '个'],
    ['词卡复习', day.reviewed, '次'],
    ['专项练习', day.drills, '题'],
    ['论文精读', day.reading, '次'],
    ['英语表达', day.writing, '次'],
    ['原句辨义', day.context, '次'],
  ] as const;
  return <section className="english-day-details" aria-label="当日明细" aria-live="polite">
    <div className="english-day-heading">
      <h3><CalendarDays size={16} aria-hidden="true"/>{day.date === today ? '今天' : dateLabel(day.date)}</h3>
      {day.date === today && <time dateTime={day.date}>{dateLabel(day.date)}</time>}
    </div>
    {activityCount(day) > 0 ? <>
      <dl>
        {metrics.map(([label, count, unit]) => <div key={label}><dt>{label}</dt><dd><strong>{count}</strong> {unit}</dd></div>)}
      </dl>
      {(day.reviewed > 0 || day.drills > 0) && <div className="english-day-results">
        {day.reviewed > 0 && <span>词卡认识 <strong>{day.known} / {day.reviewed}</strong> 次</span>}
        {day.drills > 0 && <span>专项答对 <strong>{day.correct} / {day.drills}</strong> 题</span>}
      </div>}
    </> : <p>当天没有学习记录。</p>}
  </section>;
}

export function EnglishProgress({ progress }: { progress: ReturnType<typeof useEnglishProgress> }) {
  const [selection, setSelection] = useState('');
  const [metric, setMetric] = useState<ChartMetric>('activity');
  const { days, error, period, reload, setPeriod, today } = progress;
  const active = days?.find(day => day.date === selection) ?? days?.at(-1);
  const activeDays = days?.filter(day => activityCount(day) > 0).length;
  const total = days?.reduce((sum, day) => sum + activityCount(day), 0);

  return <section className="english-progress" aria-label="学习记录">
    <header className="english-progress-heading">
      <h2><Activity size={21} aria-hidden="true"/>学习记录</h2>
      <div className="segmented english-progress-range" role="group" aria-label="记录范围">
        {([7, 30] as const).map(value => <button type="button" key={value} aria-pressed={period === value}
          onClick={() => setPeriod(value)}>近 {value} 天</button>)}
      </div>
    </header>
    {days && active ? <>
      <div className="english-progress-toolbar">
        <p className="english-progress-total"><strong>{activeDays}</strong> 天有学习记录 <span aria-hidden="true">/</span> 共 <strong>{total}</strong> 次活动</p>
        <select aria-label="图表指标" value={metric} onChange={event => setMetric(event.target.value as ChartMetric)}>
          {Object.entries(chartMetrics).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="english-progress-content">
        <div className="english-progress-plot">
          <LearningChart days={days} active={active.date} today={today} period={period} metric={metric} select={setSelection}/>
          <div className="english-chart-legend" aria-label="图例">
            {metric === 'activity' ? <>
            <span><i className="english-chart-collection"/>收录词条</span>
            <span><i className="english-chart-review"/>词卡复习</span>
            <span><i className="english-chart-practice"/>练习与精读</span>
            </> : <span><i className={metric === 'review' ? 'english-chart-review' : 'english-chart-practice'}/>
              {metric === 'review' ? '「认识」次数 ÷ 词卡评分次数' : '答对题数 ÷ 当日练习题数'}</span>}
          </div>
        </div>
        <DayDetails day={active} today={today}/>
      </div>
    </> : <div className="english-progress-placeholder">
      {error ? <><p role="alert">学习记录加载失败。{error}</p><button type="button" className="secondary" onClick={reload}>重新加载</button></>
        : <p role="status">正在读取学习记录…</p>}
    </div>}
  </section>;
}
