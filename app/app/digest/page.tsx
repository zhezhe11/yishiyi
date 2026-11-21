'use client';

import { DailyBriefView } from '@/components/digest/DailyBriefView';

/**
 * 日报 —— 不是又一套采集，而是把「智能」里联网查过的回答按天归档。
 * 说了什么、依据哪些页面，都能回看。
 */
export default function DigestPage() {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>日报</h1>
          <p>今天联网查过的东西 —— 问了什么、依据哪些页面</p>
        </div>
      </div>

      <DailyBriefView />
    </>
  );
}
