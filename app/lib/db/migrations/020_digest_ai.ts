/**
 * 020 · 日报的 AI 精选结果
 *
 * 模型给每条候选打分并写一句导读，存在条目上。精选是增强：
 * 没跑过、或模型失败时，界面按原来的时间顺序显示。
 */

export const up = /* sql */ `
alter table feed_item add column ai_score  real;
alter table feed_item add column ai_reason text;
alter table feed_item add column ai_ranked_at timestamptz;
`;
