'use client';

import { useState } from 'react';

import { Icon } from '@/components/ui/Icon';
import type { Edition, EditionItem } from '@/lib/digest/edition';
import type { EditionSummary } from '@/lib/db/editions';

/**
 * 报纸版面。
 *
 * 结构照情报站：报头 → 往期 → 头条 → 栏目 → 今日判断 → 在追踪 → 页脚。
 * 顺序就是阅读顺序：先知道今天最重要的一件事，再扫栏目，最后看判断与溯源。
 */
export function EditionView({
  edition,
  dates,
  onPickDate,
  onImport,
  onDelete,
  source,
}: {
  edition: Edition | null;
  dates: EditionSummary[];
  onPickDate: (date: string) => void;
  onImport?: () => void;
  onDelete?: (date: string) => void;
  source?: 'skill' | 'quick';
}) {
  const [openItem, setOpenItem] = useState<string | null>(null);

  if (!edition) {
    return (
      <div className="card pad edition-empty">
        <h3>今天还没有版面</h3>
        <p>
          版面由「技能」跑完整流程后生成 —— 采集、核验、分级、分析，产出一份 JSON。
          也可以用应用内的快报先看个大概。
        </p>
        {onImport ? (
          <button className="btn btn-primary" onClick={onImport}>
            <Icon name="upload" strokeWidth={1.8} />
            导入一份版面
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="edition">
      {/* ── 报头 ── */}
      <header className="edition-mast">
        <div className="edition-brand">
          <span className="name">壹时一 · 日报</span>
          {source ? (
            <span className={`badge ${source === 'skill' ? 'b-green' : 'b-gray'}`}>
              {source === 'skill' ? '完整版' : '快报'}
            </span>
          ) : null}
        </div>
        <div className="edition-meta">
          <b>{formatDate(edition.date)}</b>
          <span>{edition.weekday}</span>
          {edition.issue ? <span>{edition.issue}</span> : null}
        </div>
        <div className="edition-stats">
          <span>
            采集 <b>{edition.stats.raw}</b> 条
          </span>
          <span>
            保留 <b>{edition.stats.kept}</b> 条
          </span>
          <span>
            已证实 <b>{edition.stats.verified}</b> 条
          </span>
          <span>
            <b>{edition.stats.sources}</b> 个来源
          </span>
        </div>
      </header>

      {/* ── 往期 ── */}
      {dates.length > 1 ? (
        <div className="edition-nav">
          {dates.slice(0, 8).map((d) => (
            <button
              key={d.date}
              className={`chip${d.date === edition.date ? ' on' : ''}`}
              onClick={() => onPickDate(d.date)}
            >
              {d.date.slice(5)}
            </button>
          ))}
        </div>
      ) : null}

      {/* ── 头条 ── */}
      {edition.headline ? (
        <section className="edition-headline">
          <span className="kicker">头条</span>
          <h2>{edition.headline.title}</h2>
          <ItemMeta item={edition.headline} />
          {edition.headline.summary ? (
            <p className="lead">{edition.headline.summary}</p>
          ) : null}
          {edition.headline.impact ? (
            <p className="impact">
              <b>与你有关</b>
              {edition.headline.impact}
            </p>
          ) : null}
          <ItemLinks item={edition.headline} />
        </section>
      ) : null}

      {/* ── 栏目 ── */}
      <div className="edition-columns">
        {edition.columns.map((col) => (
          <section className="edition-column" key={col.title}>
            <h3>{col.title}</h3>
            {col.items.map((item) => {
              const open = openItem === item.id;
              return (
                <article className={`edition-item${open ? ' open' : ''}`} key={item.id}>
                  <button
                    className="headline-btn"
                    onClick={() => setOpenItem(open ? null : item.id)}
                  >
                    <span className="t">{item.title}</span>
                    <span className="m">
                      <VerdictBadge verdict={item.verdict} />
                      <span className="src">{item.source}</span>
                      {item.time ? <span className="time">{item.time}</span> : null}
                    </span>
                  </button>
                  {open ? (
                    <div className="body">
                      <ItemMeta item={item} />
                      {item.summary ? <p>{item.summary}</p> : null}
                      {item.impact ? (
                        <p className="impact">
                          <b>与你有关</b>
                          {item.impact}
                        </p>
                      ) : null}
                      <ItemLinks item={item} />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </section>
        ))}
      </div>

      {/* ── 今日判断 ── */}
      {edition.assessment ? (
        <section className="edition-analysis">
          <h3>今日判断</h3>
          <div className="assess-grid">
            {edition.assessment.climate ? <Block label="气候" text={edition.assessment.climate} /> : null}
            {edition.assessment.fit ? <Block label="与你" text={edition.assessment.fit} /> : null}
            {edition.assessment.shortTerm ? <Block label="短期 · 1–3 个月" text={edition.assessment.shortTerm} /> : null}
            {edition.assessment.midTerm ? <Block label="中期 · 6–18 个月" text={edition.assessment.midTerm} /> : null}
          </div>
          {edition.assessment.actions.length > 0 ? (
            <div className="assess-actions">
              <span className="k">可以做</span>
              <ol>
                {edition.assessment.actions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ol>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* ── 在追踪 ── */}
      {edition.predictions.length > 0 ? (
        <section className="edition-predictions">
          <h3>在追踪</h3>
          {edition.predictions.map((p, i) => (
            <div className="pred" key={i}>
              <div className="pred-h">
                <b>{p.domain}</b>
                {p.confidence ? <span className="badge b-gray">置信度 {p.confidence}</span> : null}
              </div>
              <p>{p.trend}</p>
              {p.evidence.length > 0 ? (
                <ul className="evidence">
                  {p.evidence.map((e, k) => (
                    <li key={k}>{e}</li>
                  ))}
                </ul>
              ) : null}
              {p.watch || p.falsify ? (
                <div className="pred-foot">
                  {p.watch ? <span>看：{p.watch}</span> : null}
                  {p.falsify ? <span>错判信号：{p.falsify}</span> : null}
                </div>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      {/* ── 页脚 ── */}
      {edition.footer || edition.stats.note ? (
        <footer className="edition-foot">
          {edition.stats.note ? <p>{edition.stats.note}</p> : null}
          {edition.footer ? <p>{edition.footer}</p> : null}
          {onDelete ? (
            <button className="btn btn-sm" onClick={() => onDelete(edition.date)}>
              删除这一天
            </button>
          ) : null}
        </footer>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function VerdictBadge({ verdict }: { verdict: ItemMetaProps['item']['verdict'] }) {
  const tone =
    verdict === '已证实'
      ? 'b-green'
      : verdict === '媒体单源' || verdict === '单源待证'
        ? 'b-amber'
        : verdict === '存疑'
          ? 'b-red'
          : 'b-gray';
  return <span className={`badge ${tone}`}>{verdict}</span>;
}

interface ItemMetaProps {
  item: EditionItem;
}

function ItemMeta({ item }: ItemMetaProps) {
  const chips: string[] = [];
  if (item.level) chips.push(`${item.level} 级`);
  if (item.priority) chips.push(item.priority);
  if (item.R) chips.push(`R${item.R}`);
  if (item.I) chips.push(`I${item.I}`);
  if (item.U) chips.push(`U${item.U}`);

  if (chips.length === 0) return null;
  return (
    <div className="item-meta">
      {chips.map((c) => (
        <span key={c} className="tag">
          {c}
        </span>
      ))}
      {item.confidence ? <span className="conf">置信度 {item.confidence}</span> : null}
    </div>
  );
}

function ItemLinks({ item }: ItemMetaProps) {
  if (!item.url) {
    return <span className="no-link">原文链接缺失 —— 这条未核验</span>;
  }
  return (
    <a className="src-link" href={item.url} target="_blank" rel="noreferrer">
      原文
      <Icon name="chevronRight" size={11} strokeWidth={2} />
    </a>
  );
}

function Block({ label, text }: { label: string; text: string }) {
  return (
    <div className="assess-block">
      <span className="k">{label}</span>
      <p>{text}</p>
    </div>
  );
}

function formatDate(date: string): string {
  const [y, m, d] = date.split('-');
  return `${y}.${m}.${d}`;
}
