'use client';

import { Redirect } from '@/components/Redirect';

/** 需求分析已下线 —— 真的有用的是「智能记录」，跳过去 */
export default function AnalyzePage() {
  return <Redirect to="/ai?tab=record" />;
}
