/**
 * 配置向导 —— T23。
 *
 * 候选生成 → 探测执行 → 错误分类 → UI 文案。
 */

export {
  buildCandidates,
  buildEndpoint,
  normalizeBaseUrl,
  OFFICIAL_BASE_URL,
  type ProbeCandidate,
  type CandidateOptions,
} from './candidates';

export {
  classifyStatus,
  classifyThrown,
  groupCauses,
  isBrowser,
  ADDRESS_CAUSES,
  KEY_CAUSES,
  NETWORK_CAUSES,
  type CauseGroups,
  type ProbeErrorKind,
  type ProbeFailure,
} from './classify';

export {
  discoverProvider,
  extractJson,
  pickProbeModel,
  type DiscoveryAttempt,
  type DiscoveryResult,
  type ProbeOptions,
} from './probe';
