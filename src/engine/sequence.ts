import type {
  AspectRatio,
  BoomerangSettings,
  CompiledSequence,
  EaseFeel,
  FitMode,
  FrameSource,
  ResolutionCap,
  SequenceStep,
} from '../types';

export function makeEven(n: number): number {
  const rounded = Math.round(n);
  return Math.max(2, rounded % 2 === 0 ? rounded : rounded - 1);
}

export function getAspectRatioValue(aspect: AspectRatio, srcW: number, srcH: number): number {
  switch (aspect) {
    case '1:1':
      return 1;
    case '9:16':
      return 9 / 16;
    case '16:9':
      return 16 / 9;
    case '4:5':
      return 4 / 5;
    case 'original':
    default:
      return srcH > 0 ? srcW / srcH : 16 / 9;
  }
}

export function computeOutputDimensions(
  srcW: number,
  srcH: number,
  aspect: AspectRatio,
  maxShortEdge: ResolutionCap,
  fitMode: FitMode = 'crop',
): { width: number; height: number } {
  const safeW = Math.max(2, srcW);
  const safeH = Math.max(2, srcH);
  const targetRatio = getAspectRatioValue(aspect, safeW, safeH);
  const maxLongEdge = maxShortEdge === 480 ? 854 : maxShortEdge === 720 ? 1280 : 1920;

  if (fitMode === 'stretch' && aspect !== 'original') {
    const outW = targetRatio >= 1 ? maxLongEdge : maxLongEdge * targetRatio;
    const outH = targetRatio >= 1 ? maxLongEdge / targetRatio : maxLongEdge;
    return { width: makeEven(outW), height: makeEven(outH) };
  }

  const srcRatio = safeW / safeH;
  let cropW = safeW;
  let cropH = safeH;
  if (srcRatio > targetRatio) {
    cropW = safeH * targetRatio;
  } else {
    cropH = safeW / targetRatio;
  }

  let outW = cropW;
  let outH = cropH;
  const longSide = Math.max(outW, outH);
  if (longSide > maxLongEdge) {
    const scale = maxLongEdge / longSide;
    outW *= scale;
    outH *= scale;
  }

  return { width: makeEven(outW), height: makeEven(outH) };
}

export function computeExtractionDimensions(
  srcW: number,
  srcH: number,
  maxShortEdge: ResolutionCap,
): { width: number; height: number } {
  const safeW = Math.max(2, srcW);
  const safeH = Math.max(2, srcH);
  const maxLongEdge = maxShortEdge === 480 ? 854 : maxShortEdge === 720 ? 1280 : 1920;
  const longSide = Math.max(safeW, safeH);
  const scale = longSide > maxLongEdge ? maxLongEdge / longSide : 1;
  return {
    width: makeEven(safeW * scale),
    height: makeEven(safeH * scale),
  };
}

export function computeVerticalStretchFactor(
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  fitMode: FitMode,
  stretchAmount: number,
): number {
  if (fitMode !== 'stretch' || srcW <= 0 || srcH <= 0 || outW <= 0 || outH <= 0) {
    return 1;
  }
  const srcRatio = srcW / srcH;
  const outRatio = outW / outH;
  const t = Math.max(0, Math.min(1, stretchAmount / 100));
  const effectiveRatio = outRatio + (srcRatio - outRatio) * t;
  return effectiveRatio / outRatio;
}

function getEaseWeight(t: number, feel: EaseFeel): number {
  if (feel === 'linear') return 1;
  const edge = Math.abs(t - 0.5) * 2;
  if (feel === 'smooth') return 0.78 + 0.55 * (edge * edge);
  return 0.56 + 1.15 * Math.pow(edge, 3);
}

export function compileSequence(
  frameCount: number,
  fps: number,
  settings: BoomerangSettings,
): CompiledSequence {
  if (frameCount <= 0) {
    return { steps: [], cumEndMs: new Float64Array(0), totalDurationMs: 0 };
  }

  const baseFrameMs = 1000 / Math.max(1, fps) / Math.max(0.25, settings.speed);

  const finalize = (steps: SequenceStep[]): CompiledSequence => {
    const cumEndMs = new Float64Array(steps.length);
    let total = 0;
    for (let i = 0; i < steps.length; i++) {
      total += steps[i].durationMs;
      cumEndMs[i] = total;
    }
    return { steps, cumEndMs, totalDurationMs: total };
  };

  if (frameCount === 1) {
    return finalize([{ frameIndex: 0, direction: 'forward', durationMs: 200, isPivotHold: false }]);
  }

  const buildLeg = (
    indices: number[],
    direction: 'forward' | 'reverse',
    addEndHold: boolean,
  ): SequenceStep[] => {
    const len = indices.length;
    if (len === 0) return [];
    const rawWeights = new Float64Array(len);
    let sumWeights = 0;
    for (let i = 0; i < len; i++) {
      const t = len > 1 ? i / (len - 1) : 0.5;
      const w = getEaseWeight(t, settings.feel);
      rawWeights[i] = w;
      sumWeights += w;
    }
    const avgWeight = sumWeights / len;
    const steps: SequenceStep[] = new Array(len);
    for (let i = 0; i < len; i++) {
      const normalizedMs = baseFrameMs * (rawWeights[i] / avgWeight);
      const isPeak = addEndHold && i === len - 1;
      steps[i] = {
        frameIndex: indices[i],
        direction,
        durationMs: Math.max(14, normalizedMs + (isPeak ? settings.peakHoldMs : 0)),
        isPivotHold: isPeak && settings.peakHoldMs > 0,
      };
    }
    return steps;
  };

  const forwardAll = Array.from({ length: frameCount }, (_, i) => i);
  const reverseAll = Array.from({ length: frameCount }, (_, i) => frameCount - 1 - i);

  switch (settings.mode) {
    case 'boomerang': {
      const revIndices = frameCount > 2 ? reverseAll.slice(1, -1) : reverseAll.slice(1);
      const fwdSteps = buildLeg(forwardAll, 'forward', settings.peakHoldMs > 0);
      const revSteps = buildLeg(revIndices, 'reverse', false);
      if (settings.peakHoldMs > 0 && fwdSteps.length > 0) {
        fwdSteps[0] = {
          ...fwdSteps[0],
          durationMs: fwdSteps[0].durationMs + settings.peakHoldMs,
          isPivotHold: true,
        };
      }
      return finalize(fwdSteps.concat(revSteps));
    }
    case 'reverse-boomerang': {
      const fwdIndices = frameCount > 2 ? forwardAll.slice(1, -1) : forwardAll.slice(1);
      const revSteps = buildLeg(reverseAll, 'reverse', settings.peakHoldMs > 0);
      const fwdSteps = buildLeg(fwdIndices, 'forward', false);
      if (settings.peakHoldMs > 0 && revSteps.length > 0) {
        revSteps[0] = {
          ...revSteps[0],
          durationMs: revSteps[0].durationMs + settings.peakHoldMs,
          isPivotHold: true,
        };
      }
      return finalize(revSteps.concat(fwdSteps));
    }
    case 'forward':
      return finalize(buildLeg(forwardAll, 'forward', false));
    case 'reverse':
      return finalize(buildLeg(reverseAll, 'reverse', false));
  }
}

/** O(log n) binary search for the active step at elapsed time `tMs` within one cycle. */
export function findStepIndexAtTime(cumEndMs: Float64Array, tMs: number): number {
  const len = cumEndMs.length;
  if (len <= 1) return 0;
  let lo = 0;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cumEndMs[mid] <= tMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  source: FrameSource,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  mirror: boolean,
  fitMode: FitMode = 'crop',
  stretchAmount = 100,
): void {
  if (srcW === 0 || srcH === 0) return;

  const srcRatio = srcW / srcH;
  const outRatio = outW / outH;

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (fitMode === 'stretch') {
    const t = Math.max(0, Math.min(1, stretchAmount / 100));
    const effectiveRatio = outRatio + (srcRatio - outRatio) * t;
    if (srcRatio > effectiveRatio) {
      sw = srcH * effectiveRatio;
      sx = (srcW - sw) / 2;
    } else {
      sh = srcW / effectiveRatio;
      sy = (srcH - sh) / 2;
    }
  } else if (srcRatio > outRatio) {
    sw = srcH * outRatio;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / outRatio;
    sy = (srcH - sh) / 2;
  }

  if (mirror) {
    ctx.save();
    ctx.translate(outW, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outW, outH);
    ctx.restore();
  } else {
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outW, outH);
  }
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function formatShortSec(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return `${safe.toFixed(1)}s`;
}

export function sanitizeBaseName(fileName: string): string {
  return (
    fileName
      .replace(/\.[^.]+$/, '')
      .trim()
      .replace(/[^a-zA-Z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'clip'
  );
}
