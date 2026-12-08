export function optionLabel(index: number): string;

export interface ResponseLabCandidate {
  id: string;
  status: string;
  text?: string;
  error?: string;
  approach?: string;
  move?: string;
  carriedFromBatchId?: string;
}

export interface ResponseLabBatch {
  id: string;
  tournament?: boolean;
  comparison?: boolean;
  roundNumber?: number;
  sourceBatchId?: string;
  challengerCount?: number;
  preferenceReviewCount?: number;
  candidates: ResponseLabCandidate[];
  carriedCount?: number;
  screening?: {
    filteredCount?: number;
    unavailable?: boolean;
    generationFailed?: boolean;
    incomplete?: boolean;
    failure?: { code?: string };
  };
  feedback?: {
    accepted: string[];
    rejected: string[];
    favorite?: string | null;
    noneFit?: boolean;
  };
}

export interface ResponseLabTrial {
  id: string;
  message: string;
  status: 'idle' | 'generating' | 'complete' | 'interrupted';
  revision: number;
  batches: ResponseLabBatch[];
}

export interface ResponseLabRecord {
  id: string;
  title: string;
  snapshot: {
    character: { id?: string; name: string; personality?: string; background?: string };
    persona?: { id?: string; name?: string; description?: string } | null;
    state: { relationshipStage: string };
    setup?: string;
    storySummary?: string;
    history: Array<{ role: string; content: string }>;
  };
}

export interface ResponseLabState {
  labs: ResponseLabRecord[];
  lab: ResponseLabRecord | null;
  trials: ResponseLabTrial[];
  trial: ResponseLabTrial | null;
  batchIndex: number;
  currentBatch: ResponseLabBatch | null;
  latestBatch: boolean;
  feedbackLocked: boolean;
  completedAnswers: ResponseLabCandidate[];
  busy: boolean;
  pollFailures: number;
  pollMessage: string;
  authRequired: boolean;
  accepted: Set<string>;
  favorite: string | null;
  draftDirty: boolean;
}

export interface ResponseLabControllerDeps {
  request: (url: string, method?: string, body?: unknown, options?: RequestInit) => Promise<any>;
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  cryptoImpl?: Crypto;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
  onChange?: (state: ResponseLabState) => void;
  pollTimeoutMs?: number;
}

export function createResponseLabController(deps: ResponseLabControllerDeps): {
  subscribe: (listener: (state: ResponseLabState) => void) => () => void;
  getState: () => ResponseLabState;
  setState: (next?: Partial<{ labs: ResponseLabRecord[]; lab: ResponseLabRecord | null; trials: ResponseLabTrial[]; trial: ResponseLabTrial | null; batchIndex: number; accepted: Iterable<string>; favorite: string | null; draftDirty: boolean }>) => void;
  setBusy: (value: boolean) => void;
  restoreDraft: () => void;
  draftKey: () => string;
  refreshLabs: () => Promise<ResponseLabRecord[]>;
  loadLab: (id: string, trialId?: string | null) => Promise<{ lab: ResponseLabRecord; trials: ResponseLabTrial[]; trial: ResponseLabTrial | null }>;
  createLab: (payload: Record<string, unknown>) => Promise<ResponseLabRecord>;
  selectNewLab: () => void;
  selectTrial: (trialId: string) => void;
  selectBatch: (index: number) => void;
  createTrial: (message: string, options?: { comparison?: boolean }) => Promise<ResponseLabTrial>;
  startBatch: (initial?: boolean, options?: { comparison?: boolean }) => Promise<ResponseLabTrial>;
  toggleAccept: (id: string, checked: boolean) => void;
  toggleFavorite: (id: string) => void;
  saveFeedback: (noneFit?: boolean) => Promise<ResponseLabTrial>;
  nextRound: (noneFit?: boolean) => Promise<ResponseLabTrial>;
  clearFeedback: () => Promise<ResponseLabTrial>;
  branchFromCandidate: (candidateId: string) => Promise<ResponseLabRecord>;
  exportLab: () => Promise<unknown>;
  deleteLab: () => Promise<void>;
  schedulePoll: (delay?: number) => void;
  stopPolling: () => void;
  destroy: () => void;
};
