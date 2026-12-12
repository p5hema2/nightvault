/**
 * Also pulls `window.d.ts` into the program, which is the only way its
 * `declare global { interface Window }` augmentation reaches a consumer.
 *
 * An editor loads every file in the package and so applied it anyway; `tsc`
 * loads only what the program references, so without this line every
 * `window.api` in the renderer reported TS2339 the moment typechecking became
 * real. Keep the re-export even if nothing imports MenuEvents by name.
 */
export type { MenuEvents } from './window';

export { IPC_CHANNELS, MENU_COMMANDS } from './ipc';
export type {
  ElectronAPI,
  FileOpResult,
  OpenFolderResult,
  SessionConfig,
  ImageResult,
  PruneResult,
  QualitySubscores,
  ResultsFile,
  MenuCommand,
  RotateDirection,
  RotateResult,
  ScanProgress,
  ScanResult,
  ThumbSource,
  ThumbSourceFallback,
} from './ipc';
export type { ImageFileInfo } from './image';
export type {
  FocusVendor,
  FocusModeKind,
  FocusFrame,
  FocusRegionKind,
  NormRect,
  FocusRegion,
  FocusInfo,
  LensInfo,
  MetadataTag,
  DetailedMetadata,
} from './focus';
export type {
  RenameAction,
  RenameCompanionKind,
  RenamePlanEntry,
  RenamePlan,
  RenameTarget,
  RenameRequest,
  RenamePlanResult,
  RenameOutcome,
  RenameExecuteResult,
  FolderStats,
  FolderOpResult,
} from './rename';
export type {
  ImportDestination,
  ImportDrive,
  ExistingEvent,
  ShareListing,
  EventColumn,
  EventRenameResult,
  EventTotals,
  TypeTotal,
  CardFile,
  CardSkip,
  CardReadResult,
  CardReadProgress,
  ImportPlanRequest,
  ImportStatus,
  ImportPlanEntry,
  ImportPlanResult,
  ImportRunEvent,
  ImportRunRequest,
  ImportCheck,
  ImportCheckResult,
  ImportCopyStatus,
  ImportCopyResult,
  ImportRunResult,
  ImportDeleteFailure,
  ImportDeleteResult,
  ImportProgress,
} from './import';
