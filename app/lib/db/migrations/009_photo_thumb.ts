/**
 * 009 · 照片缩略图
 *
 * 封面和行程行要在相册外面显示照片。如果直接拿原图，一个城市三张、
 * 二十个城市就是几十兆的 data URL，打开城市页要卡一下。
 * 上传时顺手存一张长边 320 的缩略图（二十来 KB），外面只读它。
 */

export const up = /* sql */ `
alter table trip_photo add column thumb text;
`;