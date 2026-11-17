/**
 * 016 · 待办归属模块
 *
 * 之前待办是个孤岛：完成后一律写 goal / habit_checkin，跟它在哪个模块没关系。
 * 现在可以挂到某个域上：
 *   domain  —— 归属模块（12 域之一，可为空）
 *   kind    —— 完成后写成哪种记录
 *   payload —— 预填字段（「跑步 5 公里」就存 { distanceKm: 5 }）
 *
 * 完成后按 domain/kind 写对应域的记录 —— 健身待办进了健身页的训练量、
 * 时间轴与相关性分析；没挂模块的仍然写 goal，行为向后兼容。
 */

export const up = /* sql */ `
alter table todo add column domain  text;
alter table todo add column kind    text;
alter table todo add column payload jsonb not null default '{}'::jsonb;
`;