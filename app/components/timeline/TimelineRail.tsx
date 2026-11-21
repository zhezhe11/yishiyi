'use client';

import { Chip } from '@/components/boardui/components/base/badges/chip';
import { StatusDot } from '@/components/boardui/components/base/badges/status-dot';
import { relativeTime } from '@/lib/local/derive';

export interface TimelineEntry {
  id: string;
  title: string;
  detail: string | null;
  stage: string | null;
  track: string;
  at: Date;
}

export interface TimelineGroup {
  year: number;
  items: TimelineEntry[];
}

/**
 * 时间轴 —— BoardUI 语言的竖向轨道。
 *
 * 年份做吸顶分隔，左侧日期列只放月日和星期，右边一张卡片一件事。
 * 轨道上的点按 track 取色（StatusDot 只有三种色），大事件与普通事件同高，
 * 靠间距和留白区分层级，而不是靠放大字号。
 */
export function TimelineRail({
  groups,
  onOpen,
}: {
  groups: TimelineGroup[];
  onOpen: (id: string) => void;
}) {
  if (groups.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {groups.map((g) => (
        <section key={g.year} className="flex flex-col">
          <header className="sticky top-0 z-10 flex items-center gap-3 bg-background-full/85 py-3 backdrop-blur-sm">
            <h2 className="text-title-2-semibold text-text-primary">{g.year}</h2>
            <span className="text-caption-1-medium text-text-tertiary">{g.items.length} 件</span>
            <span className="h-px flex-1 bg-separator-border" aria-hidden />
          </header>

          <ol className="relative flex flex-col pb-6">
            <span
              className="absolute bottom-4 left-[7px] top-4 w-px bg-separator-border"
              aria-hidden
            />
            {g.items.map((e) => (
              <li key={e.id} className="relative flex items-start gap-3 py-1.5">
                <span className="relative z-[1] mt-5 flex w-[15px] shrink-0 justify-center">
                  <StatusDot color={dotColor(e.track)} />
                </span>

                <div className="w-14 shrink-0 pt-4 text-right">
                  <div className="font-mono text-caption-1-medium text-text-secondary">
                    {String(e.at.getMonth() + 1).padStart(2, '0')}.
                    {String(e.at.getDate()).padStart(2, '0')}
                  </div>
                  <div className="text-caption-1-medium text-text-tertiary">
                    {WEEKDAY[e.at.getDay()]}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpen(e.id)}
                  className="group flex-1 rounded-2xl border border-border-button-default bg-background-primary-default p-3.5 text-left transition-[background-color,border-color,box-shadow] duration-150 ease hover:border-border-button-hover hover:bg-background-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-body-semibold text-text-primary">{e.title}</h3>
                    {e.stage ? (
                      <Chip variant="caption" color="cyan" className="mt-0.5 shrink-0">
                        {e.stage}
                      </Chip>
                    ) : null}
                  </div>

                  {e.detail ? (
                    <p className="mt-1 line-clamp-2 text-body-2-regular text-text-secondary">
                      {e.detail}
                    </p>
                  ) : null}

                  <div className="mt-2.5 text-caption-1-medium text-text-tertiary">
                    {relativeTime(e.at)}
                  </div>
                </button>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function dotColor(track: string): 'green' | 'yellow' | 'indigo' {
  if (track === 'career' || track === 'work') return 'indigo';
  if (track === 'life' || track === 'health') return 'yellow';
  return 'green';
}
