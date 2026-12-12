// Not for a value — this is the DEPENDENCY EDGE that forces the userData
// redirect to be evaluated before `new Store(...)` below, whatever order
// index.ts happens to list its imports in. See ./portable's header.
import './portable';
import Store from 'electron-store';
import type { SessionConfig } from '@photo-culler/types';

const defaults: SessionConfig = {
  thumbnailSize: 'medium',
  groupingThresholdMs: 5000,
  showFocusPeaking: false,
  showClipping: false,
  showAfPoint: false,
  focusPeakingThreshold: 80,
  importRoot: 'D:\\Aufnahmen\\Zu Bearbeiten',
  importShareRoot: '',
  importGapMinutes: 90,
};

const schema = {
  lastFolderPath: { type: 'string' as const },
  thumbnailSize: {
    type: 'string' as const,
    enum: ['small', 'medium', 'large'],
    default: defaults.thumbnailSize,
  },
  groupingThresholdMs: {
    type: 'number' as const,
    default: defaults.groupingThresholdMs,
  },
  showFocusPeaking: { type: 'boolean' as const, default: defaults.showFocusPeaking },
  showClipping: { type: 'boolean' as const, default: defaults.showClipping },
  showAfPoint: { type: 'boolean' as const, default: defaults.showAfPoint },
  focusPeakingThreshold: { type: 'number' as const, default: defaults.focusPeakingThreshold },
  importRoot: { type: 'string' as const, default: defaults.importRoot },
  importShareRoot: { type: 'string' as const, default: defaults.importShareRoot },
  importGapMinutes: {
    type: 'number' as const,
    minimum: 1,
    maximum: 1440,
    default: defaults.importGapMinutes,
  },
};

export const sessionStore = new Store<SessionConfig>({
  name: 'session',
  schema,
  defaults,
});

export function getSession(): SessionConfig {
  return {
    lastFolderPath: sessionStore.get('lastFolderPath'),
    thumbnailSize: sessionStore.get('thumbnailSize'),
    groupingThresholdMs: sessionStore.get('groupingThresholdMs'),
    showFocusPeaking: sessionStore.get('showFocusPeaking'),
    showClipping: sessionStore.get('showClipping'),
    showAfPoint: sessionStore.get('showAfPoint'),
    focusPeakingThreshold: sessionStore.get('focusPeakingThreshold'),
    importRoot: sessionStore.get('importRoot'),
    importShareRoot: sessionStore.get('importShareRoot'),
    importGapMinutes: sessionStore.get('importGapMinutes'),
  };
}

export function updateSession(partial: Partial<SessionConfig>): void {
  const current = getSession();
  const merged: Partial<SessionConfig> = { ...current, ...partial };
  // electron-store refuses `undefined`, and `lastFolderPath` is unset until a folder was opened:
  // left in, it failed every write of a fresh profile — the import's root and gap included.
  for (const key of Object.keys(merged) as (keyof SessionConfig)[]) {
    if (merged[key] === undefined) delete merged[key];
  }
  sessionStore.set(merged as SessionConfig);
}
