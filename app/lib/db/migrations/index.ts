/**
 * 迁移清单。
 *
 * 以 TS 模块而非 .sql 文件保存 —— 这样 SQL 会被打包进产物，
 * 不依赖运行时读文件（edge / serverless 环境下 fs 不可靠）。
 */

import * as m001 from './001_core';
import * as m002 from './002_privacy';
import * as m003 from './003_sync';
import * as m004 from './004_import';
import * as m005 from './005_capture_queue';
import * as m006 from './006_key_text';
import * as m007 from './007_ai_session';
import * as m008 from './008_book_media';
import * as m009 from './009_photo_thumb';
import * as m010 from './010_digest';
import * as m011 from './011_todo';
import * as m012 from './012_record_entity';
import * as m013 from './013_relations';
import * as m014 from './014_note_node';
import * as m015 from './015_learning_map';
import * as m016 from './016_todo_domain';
import * as m017 from './017_journal';
import * as m018 from './018_provider_auth';
import * as m019 from './019_feed_collection';
import * as m020 from './020_digest_ai';
import * as m021 from './021_book_maps';
import * as m022 from './022_subject_maps';
import * as m023 from './023_sync_tables';
import * as m024 from './024_search_config';
import * as m025 from './025_edition';
import * as m026 from './026_retire_digest';
import * as m027 from './027_watchlist';
import * as m028 from './028_auth';
import * as m031 from './031_drop_search_config';

export interface Migration {
  version: string;
  name: string;
  up: string;
}

export const MIGRATIONS: readonly Migration[] = [
  { version: '001', name: 'core', up: m001.up },
  { version: '002', name: 'privacy', up: m002.up },
  { version: '003', name: 'sync', up: m003.up },
  { version: '004', name: 'import', up: m004.up },
  { version: '005', name: 'capture_queue', up: m005.up },
  { version: '006', name: 'key_text', up: m006.up },
  { version: '007', name: 'ai_session', up: m007.up },
  { version: '008', name: 'book_media', up: m008.up },
  { version: '009', name: 'photo_thumb', up: m009.up },
  { version: '010', name: 'digest', up: m010.up },
  { version: '011', name: 'todo', up: m011.up },
  { version: '012', name: 'record_entity', up: m012.up },
  { version: '013', name: 'relations', up: m013.up },
  { version: '014', name: 'note_node', up: m014.up },
  { version: '015', name: 'learning_map', up: m015.up },
  { version: '016', name: 'todo_domain', up: m016.up },
  { version: '017', name: 'journal', up: m017.up },
  { version: '018', name: 'provider_auth', up: m018.up },
  { version: '019', name: 'feed_collection', up: m019.up },
  { version: '020', name: 'digest_ai', up: m020.up },
  { version: '021', name: 'book_maps', up: m021.up },
  { version: '022', name: 'subject_maps', up: m022.up },
  { version: '023', name: 'sync_tables', up: m023.up },
  { version: '024', name: 'search_config', up: m024.up },
  { version: '025', name: 'edition', up: m025.up },
  { version: '026', name: 'retire_digest', up: m026.up },
  { version: '027', name: 'watchlist', up: m027.up },
  { version: '028', name: 'auth', up: m028.up },
  { version: '031', name: 'drop_search_config', up: m031.up },
];
