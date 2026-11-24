/**
 * 远程操作的注册表。
 *
 * 客户端 `lib/db/*` 的 helper 在远程模式下只发 `模块.函数` 与参数，
 * 真正的实现全部在这里跑 —— SQL 与 userId 都不出服务器。
 *
 * 用户归属：参数里的 userId 一律被会话用户覆盖；
 * 少数「(db, userId, ...)」位置参数的函数要单独写适配器。
 */

import type { DbClient } from '@/lib/db/client';
import type { ProviderInput } from '@/lib/db/providers';
import { encryptSecret, hasSecret } from '@/lib/server/secret';

import * as aiSessions from '@/lib/db/ai-sessions';
import * as audit from '@/lib/db/audit';
import * as bookNotes from '@/lib/db/book-notes';
import * as changes from '@/lib/db/changes';
import * as correlations from '@/lib/db/correlations';
import * as entities from '@/lib/db/entities';
import * as graph from '@/lib/db/graph';
import * as journal from '@/lib/db/journal';
import * as learningMap from '@/lib/db/learning-map';
import * as metrics from '@/lib/db/metrics';
import * as photos from '@/lib/db/photos';
import * as providers from '@/lib/db/providers';
import * as recordEntities from '@/lib/db/record-entities';
import * as records from '@/lib/db/records';
import * as searchConfig from '@/lib/db/search-config';
import * as sync from '@/lib/db/sync';
import * as todos from '@/lib/db/todos';
import * as watch from '@/lib/db/watch';

type Args = Record<string, unknown>;
type Handler = (db: DbClient, userId: string, args: Args) => Promise<unknown> | unknown;

function obj(args: unknown): Args {
  return args && typeof args === 'object' && !Array.isArray(args) ? (args as Args) : {};
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function numOr(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 对象参数的统一包装：注入会话用户 */
function g<A>(fn: (db: DbClient, args: A) => Promise<unknown> | unknown): Handler {
  return (db, uid, args) => fn(db, { ...obj(args), userId: uid } as A);
}

export const OPS: Record<string, Handler> = {
  'ai-sessions.createSession': g(aiSessions.createSession),
  'ai-sessions.deleteSession': g(aiSessions.deleteSession),
  'ai-sessions.getSession': g(aiSessions.getSession),
  'ai-sessions.listSessions': (db, uid, o) => aiSessions.listSessions(db, uid, numOr(o.limit, 50)),
  'ai-sessions.listSessionsWithMessages': g(aiSessions.listSessionsWithMessages),
  'ai-sessions.renameSession': g(aiSessions.renameSession),
  'ai-sessions.saveMessages': g(aiSessions.saveMessages),
  'audit.appendAudit': g(audit.appendAudit),
  'audit.auditSummary': g(audit.auditSummary),
  'audit.listAudit': g(audit.listAudit),
  'book-notes.addNote': g(bookNotes.addNote),
  'book-notes.bookExtras': g(bookNotes.bookExtras),
  'book-notes.createBookMap': g(bookNotes.createBookMap),
  'book-notes.deleteBookMap': g(bookNotes.deleteBookMap),
  'book-notes.deleteNote': g(bookNotes.deleteNote),
  'book-notes.listBookMaps': g(bookNotes.listBookMaps),
  'book-notes.listNotes': g(bookNotes.listNotes),
  'book-notes.renameBookMap': g(bookNotes.renameBookMap),
  'book-notes.saveBookMap': g(bookNotes.saveBookMap),
  'changes.recordChange': g(changes.recordChange),
  'correlations.clearCorrelations': g(correlations.clearCorrelations),
  'correlations.listCorrelations': g(correlations.listCorrelations),
  'correlations.saveCorrelations': g(correlations.saveCorrelations),
  'entities.findEntity': g(entities.findEntity),
  // 这两个函数签名里没有 userId，但地址是用户可见的，先验一下归属
  'entities.linkEntities': async (db, uid, o) => {
    const from = await recordEntities.getEntityById(db, { userId: uid, id: str(o.fromId) });
    const to = await recordEntities.getEntityById(db, { userId: uid, id: str(o.toId) });
    if (!from || !to) throw new Error('实体不存在');
    return entities.linkEntities(db, o as never);
  },
  'entities.listEntities': g(entities.listEntities),
  'entities.relatedEntities': async (db, uid, o) => {
    const list = await entities.relatedEntities(db, o as never);
    return list.filter((e) => e.user_id === uid);
  },
  'entities.upsertEntity': g(entities.upsertEntity),
  'graph.loadGraphInput': g(graph.loadGraphInput),
  'journal.addJournal': g(journal.addJournal),
  'journal.deleteJournal': g(journal.deleteJournal),
  'journal.listJournal': g(journal.listJournal),
  'journal.updateJournal': g(journal.updateJournal),
  'learning-map.clearLearningMap': g(learningMap.clearLearningMap),
  'learning-map.getLearningMap': g(learningMap.getLearningMap),
  'learning-map.saveLearningMap': g(learningMap.saveLearningMap),
  'metrics.aggregateMetric': g(metrics.aggregateMetric),
  'metrics.metricKeysForDomain': g(metrics.metricKeysForDomain),
  'metrics.querySeries': g(metrics.querySeries),
  'metrics.writeRecordMetrics': g(metrics.writeRecordMetrics),
  'photos.addPhoto': g(photos.addPhoto),
  'photos.countPhotos': g(photos.countPhotos),
  'photos.coverPhotos': g(photos.coverPhotos),
  'photos.deletePhoto': g(photos.deletePhoto),
  'photos.listPhotos': g(photos.listPhotos),
  'providers.addTerm': (db, uid, o) => providers.addTerm(db, uid, o.input as never),
  'providers.deleteProvider': (db, uid, o) => providers.deleteProvider(db, uid, str(o.id)),
  'providers.listProviders': async (db, uid) => {
    const rows = await providers.listProviders(db, uid);
    // 密文只在服务端待着，客户端只被告知「有没有存过 Key」
    return rows.map((r) => ({ ...r, api_key_enc: null, has_key: hasSecret(r.api_key_enc) }));
  },
  'providers.listTerms': (db, uid) => providers.listTerms(db, uid),
  'providers.removeTerm': (db, uid, o) => providers.removeTerm(db, uid, str(o.term)),
  'providers.saveProvider': async (db, uid, o) => {
    const input = { ...(o.input as Record<string, unknown>) };
    const plain = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    delete input.apiKey;
    if (plain) input.apiKeyEnc = await encryptSecret(plain);
    return providers.saveProvider(db, uid, input as unknown as ProviderInput);
  },
  'providers.setDefaultProvider': (db, uid, o) => providers.setDefaultProvider(db, uid, str(o.id)),
  'record-entities.backfillLinks': g(recordEntities.backfillLinks),
  'record-entities.entitiesForRecord': g(recordEntities.entitiesForRecord),
  'record-entities.getEntityById': g(recordEntities.getEntityById),
  'record-entities.indexRecord': g(recordEntities.indexRecord),
  'record-entities.linkRecordEntity': g(recordEntities.linkRecordEntity),
  'record-entities.listEntitiesWithCounts': g(recordEntities.listEntitiesWithCounts),
  'record-entities.recordsForEntity': g(recordEntities.recordsForEntity),
  'record-entities.recordsPendingIndex': g(recordEntities.recordsPendingIndex),
  'record-entities.unlinkRecordEntity': g(recordEntities.unlinkRecordEntity),
  'records.batchUpdateSensitivity': g(records.batchUpdateSensitivity),
  'records.domainCounts': g(records.domainCounts),
  'records.getRecord': g(records.getRecord),
  'records.insertRecord': g(records.insertRecord),
  'records.listPending': g(records.listPending),
  'records.listRecentTitles': g(records.listRecentTitles),
  'records.listRecords': g(records.listRecords),
  'records.softDeleteAllRecords': g(records.softDeleteAllRecords),
  'records.softDeleteRecord': g(records.softDeleteRecord),
  'records.updateRecord': g(records.updateRecord),
  'search-config.clearSearchConfig': (db, uid) => searchConfig.clearSearchConfig(db, uid),
  'search-config.getSearchConfig': async (db, uid) => {
    const row = await searchConfig.getSearchConfig(db, uid);
    return row ? { ...row, api_key_enc: null, has_key: hasSecret(row.api_key_enc) } : null;
  },
  'search-config.saveSearchConfig': async (db, uid, o) => {
    const args = { ...o };
    const plain = typeof args.apiKey === 'string' ? String(args.apiKey).trim() : '';
    const keep = args.keepKey === true;
    delete args.apiKey;
    delete args.keepKey;
    if (plain) {
      args.apiKeyEnc = await encryptSecret(plain);
    } else if (keep) {
      const existing = await searchConfig.getSearchConfig(db, uid);
      args.apiKeyEnc = existing?.api_key_enc ?? null;
    } else {
      args.apiKeyEnc = null;
    }
    return searchConfig.saveSearchConfig(db, { ...args, userId: uid } as never);
  },
  'sync.appendChange': g(sync.appendChange),
  'sync.currentSeq': g(sync.currentSeq),
  'sync.pullChanges': g(sync.pullChanges),
  'sync.recordConflict': g(sync.recordConflict),
  'todos.addTodo': g(todos.addTodo),
  'todos.deleteTodo': g(todos.deleteTodo),
  'todos.listOpenTodosForDomains': g(todos.listOpenTodosForDomains),
  'todos.listTodos': g(todos.listTodos),
  'todos.markDone': g(todos.markDone),
  'todos.markUndone': g(todos.markUndone),
  'todos.todoStats': g(todos.todoStats),
  'watch.addWatchTopic': g(watch.addWatchTopic),
  'watch.listWatchTopics': (db, uid) => watch.listWatchTopics(db, uid),
  'watch.recordWatchHits': g(watch.recordWatchHits),
  'watch.removeWatchTopic': g(watch.removeWatchTopic),
  'watch.touchWatchTopic': g(watch.touchWatchTopic),
  'watch.watchUrls': async (db, uid, o) => {
    const own = await db.query<{ id: string }>(
      'select id from watch_topic where id = $1 and user_id = $2',
      [str(o.topicId), uid],
    );
    if (!own[0]) return new Set<string>();
    return watch.watchUrls(db, str(o.topicId));
  },
};

export class UnknownOp extends Error {}

export async function runOp(
  db: DbClient,
  userId: string,
  name: unknown,
  args: unknown,
): Promise<unknown> {
  const key = typeof name === 'string' ? name : '';
  const handler = OPS[key];
  if (!handler) throw new UnknownOp(`未知操作：${key.slice(0, 60)}`);
  return handler(db, userId, obj(args));
}
