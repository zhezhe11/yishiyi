'use client';

import AiView from '@/components/views/AiView';

/**
 * 智能 —— 记录与提问共用一个输入框。
 *
 * 以前这里是两个标签页（智能记录 / 对话），但用户写东西时并不先想
 * 「我这是记录还是提问」—— 让他先分类，是把系统的结构强加给人。
 * 现在一个框：说得像一件事就记下来，像问题就回答。
 */
export default function AiPage() {
  return (
    <>
      <div className="page-head">
        <div>
          <h1>智能</h1>
          <p>说一段话 —— 像记录就拆成几条记下来，像问题就回答你</p>
        </div>
      </div>

      <AiView />
    </>
  );
}
