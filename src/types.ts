export type LoopMode = 'boomerang' | 'reverse-boomerang' | 'forward' | 'reverse';
export type EaseFeel = 'linear' | 'smooth' | 'snap';
export type AspectRatio = 'original' | '1:1' | '9:16' | '16:9' | '4:5';
export type FitMode = 'crop' | 'stretch';
export type ResolutionCap = 480 | 720 | 1080;

export interface BoomerangSettings {
  mode: LoopMode;
  speed: number;
  feel: EaseFeel;
  peakHoldMs: number;
  aspect: AspectRatio;
  fitMode: FitMode;
  stretchAmount: number;
  fps: number;
  resolution: ResolutionCap;
  mirror: boolean;
  cycles: number;
}

export interface VideoMeta {
  name: string;
  duration: number;
  width: number;
  height: number;
  url: string;
  isSample?: boolean;
}

/** GPU-backed ImageBitmap when supported, with HTMLCanvasElement fallback. */
export type FrameSource = ImageBitmap | HTMLCanvasElement;

export interface ExtractedFrame {
  source: FrameSource;
  width: number;
  height: number;
  time: number;
}

export interface SequenceStep {
  frameIndex: number;
  direction: 'forward' | 'reverse';
  durationMs: number;
  isPivotHold: boolean;
}

export interface CompiledSequence {
  steps: SequenceStep[];
  /** Cumulative end timestamp (ms) of each step for O(log n) lookup. */
  cumEndMs: Float64Array;
  totalDurationMs: number;
}

export interface ExportProgress {
  active: boolean;
  format: 'video' | 'gif' | null;
  progress: number;
  label: string;
}

export interface TimelineThumb {
  dataUrl: string;
  time: number;
}

export const DEFAULT_SETTINGS: BoomerangSettings = {
  mode: 'boomerang',
  speed: 1.25,
  feel: 'smooth',
  peakHoldMs: 60,
  aspect: 'original',
  fitMode: 'crop',
  stretchAmount: 100,
  fps: 24,
  resolution: 720,
  mirror: false,
  cycles: 3,
};

export function disposeFrames(frames: readonly ExtractedFrame[]): void {
  for (let i = 0; i < frames.length; i++) {
    const src = frames[i].source;
    if (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) {
      src.close();
    }
  }
}
