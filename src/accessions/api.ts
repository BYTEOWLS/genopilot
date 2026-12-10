// Cross-feature interface. Keep provider implementations and cache internals private.
export type {
  AccessionProvider,
  ProviderContext,
  GenomeResult,
} from './provider/provider-model.js';
export { accessionSources } from './registry.js';
export { type AccessionReference, referenceKey, sameReference } from './provider/reference.js';
export {
  type CacheScan,
  type AccessionCacheDeleter,
  type ScannedCopy,
  deleteAccessionCaches,
  emptyCacheScan,
  scanAccessionCaches,
  type CacheScanner,
} from './cache-discovery.js';
export {
  type LoadedAccessionCatalog,
  type AccessionCatalogReader,
  loadAccessionCatalog,
  updateAccessionCatalog,
  readCatalogedAccessions,
} from './store.js';
export {
  type AccessionCatalogUpdater,
  defaultOutputRoot,
  knownOutputRoots,
  refreshAccessionCaches,
  type AccessionCatalogLoader,
} from './registration.js';
export type { GenomeDownloadProgress } from './provider/download.js';
export { resolveGenomeCache, recordedGenomeSummary, type VerifiedGenome, type GenomeCacheRequest } from './cache.js';
export {
  accessionDisplayName,
  recordedCacheState,
  withAccession,
  type AccessionEntry,
  conflictingCopiesMessage,
  accessionFactsSummary,
  type AccessionCatalog,
} from './catalog.js';
export { missingProviderFields, type GenomeProviderRegistry } from './provider/provider.js';
export { accessionGenomeView } from './views.js';
export { defaultFileKinds, type FileKind } from './provider/artifacts.js';
export { genomeSelection, selectedGenome } from './selection.js';
export type { GenomeMetadata } from './metadata.js';
