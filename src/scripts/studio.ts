import {
  DEFAULT_SETTINGS,
  disposeFrames,
  type AspectRatio,
  type BoomerangSettings,
  type CompiledSequence,
  type EaseFeel,
  type ExtractedFrame,
  type FitMode,
  type LoopMode,
  type ResolutionCap,
  type TimelineThumb,
  type VideoMeta,
} from '../types';
import { extractFrames, extractThumbnails, probeVideoMeta } from '../engine/extractor';
import {
  compileSequence,
  computeOutputDimensions,
  computeVerticalStretchFactor,
  drawFrame,
  findStepIndexAtTime,
  formatShortSec,
  formatTime,
} from '../engine/sequence';
import { exportGif, exportVideo, triggerDownload } from '../engine/exporter';
import { createSampleClip, drawSampleArtwork } from '../engine/sample';
import { initPhotoStudio } from './photo-studio';

const MIN_TRIM_SEC = 0.25;

function byId<T extends Element>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as unknown as T;
}

const dom = {
  fileInput: byId<HTMLInputElement>('file-input'),
  brandBtn: byId<HTMLButtonElement>('brand-btn'),
  topbarFile: byId<HTMLDivElement>('topbar-file'),
  fileName: byId<HTMLSpanElement>('file-name'),
  changeVideoBtn: byId<HTMLButtonElement>('change-video-btn'),
  tabVideo: byId<HTMLButtonElement>('tab-video'),
  tabPhoto: byId<HTMLButtonElement>('tab-photo'),
  themeToggleBtn: byId<HTMLButtonElement>('theme-toggle-btn'),
  landingView: byId<HTMLElement>('landing-view'),
  studioView: byId<HTMLElement>('studio-view'),
  chooseVideoBtn: byId<HTMLButtonElement>('choose-video-btn'),
  sampleBtn: byId<HTMLButtonElement>('sample-btn'),
  landingError: byId<HTMLDivElement>('landing-error'),
  demoCard: byId<HTMLButtonElement>('demo-card'),
  demoCanvas: byId<HTMLCanvasElement>('demo-canvas'),
  demoFill: byId<HTMLDivElement>('demo-fill'),
  demoHead: byId<HTMLDivElement>('demo-head'),
  demoDirDot: byId<HTMLSpanElement>('demo-dir-dot'),
  demoDirText: byId<HTMLSpanElement>('demo-dir-text'),
  previewCanvas: byId<HTMLCanvasElement>('preview-canvas'),
  stageDirChip: byId<HTMLDivElement>('stage-dir-chip'),
  stageDirDot: byId<HTMLSpanElement>('stage-dir-dot'),
  stageDirText: byId<HTMLSpanElement>('stage-dir-text'),
  stageResChip: byId<HTMLDivElement>('stage-res-chip'),
  stageStatus: byId<HTMLDivElement>('stage-status'),
  extractFill: byId<HTMLDivElement>('extract-progress-fill'),
  extractText: byId<HTMLParagraphElement>('extract-progress-text'),
  playToggleBtn: byId<HTMLButtonElement>('play-toggle-btn'),
  iconPause: byId<SVGElement>('icon-pause'),
  iconPlay: byId<SVGElement>('icon-play'),
  stepPrevBtn: byId<HTMLButtonElement>('step-prev-btn'),
  stepNextBtn: byId<HTMLButtonElement>('step-next-btn'),
  timeCurrent: byId<HTMLSpanElement>('time-current'),
  timeTotal: byId<HTMLSpanElement>('time-total'),
  resetTrimBtn: byId<HTMLButtonElement>('reset-trim-btn'),
  filmstripWrap: byId<HTMLDivElement>('filmstrip-wrap'),
  filmstripThumbs: byId<HTMLDivElement>('filmstrip-thumbs'),
  dimLeft: byId<HTMLDivElement>('filmstrip-dim-left'),
  dimRight: byId<HTMLDivElement>('filmstrip-dim-right'),
  trimWindow: byId<HTMLDivElement>('trim-window'),
  trimStartHandle: byId<HTMLButtonElement>('trim-start-handle'),
  trimEndHandle: byId<HTMLButtonElement>('trim-end-handle'),
  playheadLine: byId<HTMLDivElement>('playhead-line'),
  trimRangeText: byId<HTMLSpanElement>('trim-range-text'),
  trimMetaText: byId<HTMLSpanElement>('trim-meta-text'),
  speedSlider: byId<HTMLInputElement>('speed-slider'),
  speedValue: byId<HTMLSpanElement>('speed-value'),
  holdGroup: byId<HTMLDivElement>('hold-group'),
  holdSlider: byId<HTMLInputElement>('hold-slider'),
  holdValue: byId<HTMLSpanElement>('hold-value'),
  stretchGroup: byId<HTMLDivElement>('stretch-group'),
  stretchSlider: byId<HTMLInputElement>('stretch-slider'),
  stretchValue: byId<HTMLSpanElement>('stretch-value'),
  mirrorSwitch: byId<HTMLButtonElement>('mirror-switch'),
  exportDims: byId<HTMLElement>('export-dims'),
  exportDur: byId<HTMLSpanElement>('export-dur'),
  exportProgressBox: byId<HTMLDivElement>('export-progress-box'),
  exportProgressLabel: byId<HTMLSpanElement>('export-progress-label'),
  exportProgressPct: byId<HTMLSpanElement>('export-progress-pct'),
  exportProgressFill: byId<HTMLDivElement>('export-progress-fill'),
  cancelExportBtn: byId<HTMLButtonElement>('cancel-export-btn'),
  exportButtons: byId<HTMLDivElement>('export-buttons'),
  exportVideoBtn: byId<HTMLButtonElement>('export-video-btn'),
  exportGifBtn: byId<HTMLButtonElement>('export-gif-btn'),
  studioNotice: byId<HTMLDivElement>('studio-notice'),
  dropOverlay: byId<HTMLDivElement>('drop-overlay'),
};

const previewCtx = dom.previewCanvas.getContext('2d', { alpha: false, desynchronized: true });

// Application state (zero framework overhead)
let meta: VideoMeta | null = null;
let sampleAllFrames: ExtractedFrame[] = [];
let frames: ExtractedFrame[] = [];
let effectiveFps = DEFAULT_SETTINGS.fps;
let cappedWarning = false;
let trimStart = 0;
let trimEnd = 0;
let settings: BoomerangSettings = { ...DEFAULT_SETTINGS };
let compiled: CompiledSequence = { steps: [], cumEndMs: new Float64Array(0), totalDurationMs: 0 };
let outWidth = 720;
let outHeight = 720;
let stretchFactor = 1;
let isExtracting = false;
let isExporting = false;
let isPlaying = true;
let currentDirection: 'forward' | 'reverse' = 'forward';
let cycleElapsedMs = 0;
let currentStepIdx = 0;
let dragDepth = 0;

let demoRafId = 0;
let playRafId = 0;
let lastTickMs = 0;
let extractAbort: AbortController | null = null;
let thumbAbort: AbortController | null = null;
let exportAbort: AbortController | null = null;

function setNotice(kind: 'error' | 'ok' | null, text = ''): void {
  if (!kind || !text) {
    dom.studioNotice.hidden = true;
    dom.studioNotice.textContent = '';
    return;
  }
  dom.studioNotice.className = `notice ${kind === 'error' ? 'notice-error' : 'notice-ok'}`;
  dom.studioNotice.textContent = text;
  dom.studioNotice.hidden = false;
}

function setLandingError(text: string | null): void {
  if (!text) {
    dom.landingError.hidden = true;
    dom.landingError.textContent = '';
    return;
  }
  dom.landingError.textContent = text;
  dom.landingError.hidden = false;
}

function syncSegmented(groupName: string, activeValue: string): void {
  const group = document.querySelector(`[data-control="${groupName}"]`);
  if (!group) return;
  const buttons = group.querySelectorAll<HTMLButtonElement>('button[data-value]');
  buttons.forEach((btn) => {
    const active = btn.dataset.value === activeValue;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function syncControlsDisabled(): void {
  const disableEdit = isExtracting || frames.length === 0 || isExporting;
  dom.playToggleBtn.disabled = isExtracting || frames.length === 0;
  dom.stepPrevBtn.disabled = isExtracting || frames.length === 0;
  dom.stepNextBtn.disabled = isExtracting || frames.length === 0;
  dom.trimStartHandle.disabled = disableEdit;
  dom.trimEndHandle.disabled = disableEdit;
  dom.resetTrimBtn.disabled = disableEdit;
  dom.exportVideoBtn.disabled = disableEdit;
  dom.exportGifBtn.disabled = disableEdit;
  dom.changeVideoBtn.disabled = isExporting;
  dom.speedSlider.disabled = isExporting;
  dom.holdSlider.disabled = isExporting;
  dom.stretchSlider.disabled = isExporting;
  dom.mirrorSwitch.disabled = isExporting;

  document.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
    const ctrl = btn.closest('[data-control]')?.getAttribute('data-control');
    const needsReady = ctrl === 'fps' || ctrl === 'resolution';
    btn.disabled = isExporting || (needsReady && isExtracting);
  });
}

function syncUiMetrics(): void {
  if (!meta) return;
  const dims = computeOutputDimensions(
    meta.width,
    meta.height,
    settings.aspect,
    settings.resolution,
    settings.fitMode,
  );
  outWidth = dims.width;
  outHeight = dims.height;
  stretchFactor = computeVerticalStretchFactor(
    meta.width,
    meta.height,
    outWidth,
    outHeight,
    settings.fitMode,
    settings.stretchAmount,
  );

  if (dom.previewCanvas.width !== outWidth || dom.previewCanvas.height !== outHeight) {
    dom.previewCanvas.width = outWidth;
    dom.previewCanvas.height = outHeight;
  }

  const hasStretch = settings.fitMode === 'stretch' && Math.abs(stretchFactor - 1) > 0.02;
  dom.stageResChip.textContent = hasStretch
    ? `${outWidth} × ${outHeight} (${stretchFactor.toFixed(2)}×)`
    : `${outWidth} × ${outHeight}`;
  dom.exportDims.textContent = `${outWidth} × ${outHeight}`;

  const cycleSec = compiled.totalDurationMs / 1000;
  const totalSec = cycleSec * settings.cycles;
  dom.exportDur.textContent = `${cycleSec.toFixed(1)}s loop (${totalSec.toFixed(1)}s)`;

  dom.speedValue.textContent = `${settings.speed.toFixed(2)}×`;
  dom.holdValue.textContent = `${settings.peakHoldMs} ms`;
  dom.holdGroup.hidden = settings.mode !== 'boomerang' && settings.mode !== 'reverse-boomerang';

  dom.stretchGroup.hidden = settings.fitMode !== 'stretch';
  dom.stretchValue.textContent = `${settings.stretchAmount}% (${stretchFactor.toFixed(2)}×)`;

  dom.mirrorSwitch.setAttribute('aria-checked', String(settings.mirror));

  syncSegmented('mode', settings.mode);
  syncSegmented('feel', settings.feel);
  syncSegmented('aspect', settings.aspect);
  syncSegmented('fitMode', settings.fitMode);
  syncSegmented('fps', String(settings.fps));
  syncSegmented('resolution', String(settings.resolution));
  syncSegmented('cycles', String(settings.cycles));

  dom.speedSlider.value = String(settings.speed);
  dom.holdSlider.value = String(settings.peakHoldMs);
  dom.stretchSlider.value = String(settings.stretchAmount);

  dom.timeTotal.textContent = ` / ${formatTime(meta.duration)}`;
  updateTrimVisuals();

  const ready = !isExtracting && frames.length > 0;
  dom.stageDirChip.hidden = !ready;
  dom.stageResChip.hidden = !ready;
  dom.previewCanvas.style.cursor = ready ? 'pointer' : 'default';
}

function updateTrimVisuals(): void {
  if (!meta) return;
  const safeDur = Math.max(0.25, meta.duration);
  const startPct = Math.max(0, Math.min(100, (trimStart / safeDur) * 100));
  const endPct = Math.max(startPct, Math.min(100, (trimEnd / safeDur) * 100));

  dom.dimLeft.style.width = `${startPct}%`;
  dom.dimRight.style.width = `${100 - endPct}%`;
  dom.trimWindow.style.left = `${startPct}%`;
  dom.trimWindow.style.width = `${Math.max(0, endPct - startPct)}%`;
  dom.trimStartHandle.style.left = `${startPct}%`;
  dom.trimEndHandle.style.left = `${endPct}%`;
  dom.trimStartHandle.setAttribute('aria-label', `Trim start at ${formatShortSec(trimStart)}`);
  dom.trimEndHandle.setAttribute('aria-label', `Trim end at ${formatShortSec(trimEnd)}`);

  const isFullRange = trimStart < 0.02 && trimEnd > safeDur - 0.02;
  dom.resetTrimBtn.hidden = isFullRange;

  dom.trimRangeText.textContent = `Selected ${formatShortSec(trimStart)} to ${formatShortSec(trimEnd)} (${formatShortSec(trimEnd - trimStart)})`;
  if (cappedWarning) {
    dom.trimMetaText.className = 'trim-warn tabular';
    dom.trimMetaText.textContent = 'Max 180 frames';
  } else {
    dom.trimMetaText.className = 'tabular';
    dom.trimMetaText.textContent = `${formatShortSec(trimEnd - trimStart)} clip`;
  }
}

function setDirectionUi(dir: 'forward' | 'reverse'): void {
  if (dir === currentDirection) return;
  currentDirection = dir;
  const rev = dir === 'reverse';
  dom.stageDirDot.classList.toggle('reverse', rev);
  dom.stageDirText.textContent = rev ? 'Reverse' : 'Forward';
  dom.playheadLine.classList.toggle('reverse', rev);
  dom.trimWindow.classList.toggle('reverse', rev);
}

function renderStep(stepIdx: number): void {
  const step = compiled.steps[stepIdx];
  const frame = step ? frames[step.frameIndex] : undefined;
  if (!step || !frame || !previewCtx || !meta) return;

  drawFrame(
    previewCtx,
    frame.source,
    frame.width,
    frame.height,
    outWidth,
    outHeight,
    settings.mirror,
    settings.fitMode,
    settings.stretchAmount,
  );

  const pct = (frame.time / Math.max(0.25, meta.duration)) * 100;
  dom.playheadLine.style.left = `${Math.max(0, Math.min(100, pct)).toFixed(2)}%`;
  dom.timeCurrent.textContent = formatTime(frame.time);
  setDirectionUi(step.direction);
}

function recompileSequence(): void {
  compiled = compileSequence(frames.length, effectiveFps, settings);
  if (compiled.totalDurationMs > 0) {
    cycleElapsedMs = cycleElapsedMs % compiled.totalDurationMs;
    currentStepIdx = findStepIndexAtTime(compiled.cumEndMs, cycleElapsedMs);
  } else {
    cycleElapsedMs = 0;
    currentStepIdx = 0;
  }
  syncUiMetrics();
  if (compiled.steps.length > 0 && !isExtracting) {
    renderStep(currentStepIdx);
  }
}

function stopPlaybackLoop(): void {
  if (playRafId) {
    window.cancelAnimationFrame(playRafId);
    playRafId = 0;
  }
}

function startPlaybackLoop(): void {
  stopPlaybackLoop();
  if (!meta || isExtracting || frames.length === 0 || compiled.steps.length === 0) return;

  dom.iconPause.toggleAttribute('hidden', !isPlaying);
  dom.iconPlay.toggleAttribute('hidden', isPlaying);
  dom.playToggleBtn.setAttribute('aria-label', isPlaying ? 'Pause preview' : 'Play preview');
  dom.playToggleBtn.title = isPlaying ? 'Pause (Space)' : 'Play (Space)';

  renderStep(currentStepIdx);
  if (!isPlaying) return;

  lastTickMs = performance.now();
  const tick = (now: number) => {
    const dt = Math.min(80, Math.max(0, now - lastTickMs));
    lastTickMs = now;
    if (compiled.totalDurationMs > 0) {
      cycleElapsedMs = (cycleElapsedMs + dt) % compiled.totalDurationMs;
      const nextIdx = findStepIndexAtTime(compiled.cumEndMs, cycleElapsedMs);
      if (nextIdx !== currentStepIdx) {
        currentStepIdx = nextIdx;
        renderStep(currentStepIdx);
      }
    }
    playRafId = window.requestAnimationFrame(tick);
  };
  playRafId = window.requestAnimationFrame(tick);
}

// Landing page demo loop (stops automatically once entering Studio)
function stopDemoLoop(): void {
  if (demoRafId) {
    window.cancelAnimationFrame(demoRafId);
    demoRafId = 0;
  }
}

function startDemoLoop(): void {
  stopDemoLoop();
  const ctx = dom.demoCanvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let lastDir: 'forward' | 'reverse' = 'forward';
  const start = performance.now();
  // Gently slow (rather than freezing) the product preview under reduced motion
  const cycleMs = prefersReduced ? 5200 : 3400;

  const tick = (now: number) => {
    const elapsed = (now - start) % cycleMs;
    const half = cycleMs / 2;
    const isForward = elapsed < half;
    const raw = isForward ? elapsed / half : 1 - (elapsed - half) / half;
    const eased = 0.5 - 0.5 * Math.cos(raw * Math.PI);

    drawSampleArtwork(ctx, dom.demoCanvas.width, dom.demoCanvas.height, eased);

    const pct = `${(eased * 100).toFixed(2)}%`;
    dom.demoFill.style.width = pct;
    dom.demoFill.classList.toggle('reverse', !isForward);
    dom.demoHead.style.left = pct;
    dom.demoHead.classList.toggle('reverse', !isForward);

    const nextDir: 'forward' | 'reverse' = isForward ? 'forward' : 'reverse';
    if (nextDir !== lastDir) {
      lastDir = nextDir;
      dom.demoDirDot.classList.toggle('reverse', nextDir === 'reverse');
      dom.demoDirText.textContent = nextDir === 'forward' ? 'Forward' : 'Reverse';
    }

    demoRafId = window.requestAnimationFrame(tick);
  };
  demoRafId = window.requestAnimationFrame(tick);
}

function renderThumbs(list: TimelineThumb[]): void {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < list.length; i++) {
    const img = document.createElement('img');
    img.src = list[i].dataUrl;
    img.alt = '';
    img.className = 'filmstrip-thumb';
    img.draggable = false;
    frag.appendChild(img);
  }
  dom.filmstripThumbs.replaceChildren(frag);
}

function releaseActiveFrames(): void {
  if (frames.length > 0 && !meta?.isSample) {
    disposeFrames(frames);
  }
  frames = [];
}

function cleanupSession(): void {
  stopPlaybackLoop();
  extractAbort?.abort();
  thumbAbort?.abort();
  exportAbort?.abort();
  isExporting = false;
  isExtracting = false;
  dom.exportProgressBox.hidden = true;
  dom.exportButtons.hidden = false;
  setNotice(null);

  if (frames.length > 0 && !meta?.isSample) {
    disposeFrames(frames);
  }
  frames = [];
  if (sampleAllFrames.length > 0) {
    disposeFrames(sampleAllFrames);
    sampleAllFrames = [];
  }
  if (meta && meta.url && !meta.isSample) {
    URL.revokeObjectURL(meta.url);
  }
}

function showStudioView(activeMeta: VideoMeta): void {
  stopDemoLoop();
  dom.landingView.hidden = true;
  dom.studioView.hidden = false;
  dom.topbarFile.hidden = false;
  dom.fileName.textContent = activeMeta.name;
  dom.fileName.title = activeMeta.name;
}

function showLandingView(): void {
  cleanupSession();
  meta = null;
  dom.studioView.hidden = true;
  dom.topbarFile.hidden = true;
  dom.landingView.hidden = false;
  setLandingError(null);
  startDemoLoop();
}

async function runExtraction(): Promise<void> {
  if (!meta || trimEnd <= trimStart) return;

  if (meta.isSample) {
    const sliced = sampleAllFrames.filter(
      (f) => f.time >= trimStart - 0.01 && f.time <= trimEnd + 0.01,
    );
    frames = sliced.length >= 2 ? sliced : sampleAllFrames.slice(0, 2);
    effectiveFps = 24;
    cappedWarning = false;
    isExtracting = false;
    dom.stageStatus.hidden = true;
    cycleElapsedMs = 0;
    currentStepIdx = 0;
    recompileSequence();
    syncControlsDisabled();
    startPlaybackLoop();
    return;
  }

  extractAbort?.abort();
  const controller = new AbortController();
  extractAbort = controller;

  stopPlaybackLoop();
  isExtracting = true;
  dom.stageStatus.hidden = false;
  dom.extractFill.style.width = '4%';
  dom.extractText.textContent = '0%';
  setNotice(null);
  syncUiMetrics();
  syncControlsDisabled();

  try {
    const res = await extractFrames(
      meta,
      trimStart,
      trimEnd,
      settings.fps,
      settings.resolution,
      (p) => {
        if (controller.signal.aborted) return;
        const pct = Math.round(p * 100);
        dom.extractFill.style.width = `${Math.max(4, pct)}%`;
        dom.extractText.textContent = `${pct}%`;
      },
      controller.signal,
    );

    if (controller.signal.aborted) {
      disposeFrames(res.frames);
      return;
    }

    releaseActiveFrames();
    frames = res.frames;
    effectiveFps = res.effectiveFps;
    cappedWarning = res.capped;
    isExtracting = false;
    dom.stageStatus.hidden = true;
    cycleElapsedMs = 0;
    currentStepIdx = 0;
    recompileSequence();
    syncControlsDisabled();
    startPlaybackLoop();
  } catch (err) {
    if (controller.signal.aborted) return;
    isExtracting = false;
    dom.stageStatus.hidden = true;
    syncControlsDisabled();
    setNotice('error', err instanceof Error ? err.message : 'Failed to read frames from video.');
  }
}

async function handleLoadFile(file: File): Promise<void> {
  setLandingError(null);
  setNotice(null);

  if (!file.type.startsWith('video/') && !/\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name)) {
    const msg = 'That file is not a supported video. Choose an MP4, WebM, or MOV clip.';
    if (meta) setNotice('error', msg);
    else setLandingError(msg);
    return;
  }

  try {
    const newMeta = await probeVideoMeta(file);
    cleanupSession();
    meta = newMeta;
    trimStart = 0;
    trimEnd = Math.min(newMeta.duration, 4.0);
    isPlaying = true;
    renderThumbs([]);
    showStudioView(newMeta);

    const tCtrl = new AbortController();
    thumbAbort = tCtrl;
    extractThumbnails(newMeta.url, newMeta.duration, 14, tCtrl.signal)
      .then((list) => {
        if (!tCtrl.signal.aborted) renderThumbs(list);
      })
      .catch(() => {
        // Non-fatal
      });

    await runExtraction();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not open that video file.';
    if (meta) setNotice('error', msg);
    else setLandingError(msg);
  }
}

async function handleLoadSample(): Promise<void> {
  cleanupSession();
  setLandingError(null);
  setNotice(null);
  settings = { ...DEFAULT_SETTINGS };

  const sample = await createSampleClip();
  meta = sample.meta;
  sampleAllFrames = sample.frames;
  frames = sample.frames;
  effectiveFps = sample.fps;
  cappedWarning = false;
  trimStart = 0;
  trimEnd = sample.meta.duration;
  isPlaying = true;
  cycleElapsedMs = 0;
  currentStepIdx = 0;
  dom.stageStatus.hidden = true;

  renderThumbs(sample.thumbs);
  showStudioView(sample.meta);
  recompileSequence();
  syncControlsDisabled();
  startPlaybackLoop();
}

function updateSetting<K extends keyof BoomerangSettings>(
  key: K,
  value: BoomerangSettings[K],
): void {
  setNotice(null);
  const prev = settings;
  settings = { ...settings, [key]: value };

  // One-click convenience: switching to Stretch from Original jumps straight to 9:16
  if (key === 'fitMode' && value === 'stretch' && prev.aspect === 'original') {
    settings.aspect = '9:16';
  }

  if (key === 'fps' || key === 'resolution') {
    void runExtraction();
    return;
  }

  if (key === 'mode' || key === 'speed' || key === 'feel' || key === 'peakHoldMs') {
    recompileSequence();
  } else {
    syncUiMetrics();
    if (compiled.steps.length > 0 && !isExtracting) {
      renderStep(currentStepIdx);
    }
  }
}

function stepFrame(delta: -1 | 1): void {
  if (compiled.steps.length === 0) return;
  isPlaying = false;
  currentStepIdx = (currentStepIdx + delta + compiled.steps.length) % compiled.steps.length;
  cycleElapsedMs =
    currentStepIdx === 0 ? 0 : compiled.cumEndMs[currentStepIdx - 1];
  startPlaybackLoop();
}

async function runExport(kind: 'video' | 'gif'): Promise<void> {
  if (!meta || frames.length === 0 || compiled.steps.length === 0 || isExporting) return;
  const controller = new AbortController();
  exportAbort = controller;
  isExporting = true;
  setNotice(null);

  dom.exportButtons.hidden = true;
  dom.exportProgressBox.hidden = false;
  dom.exportProgressLabel.textContent = kind === 'video' ? 'Recording video…' : 'Encoding GIF…';
  dom.exportProgressPct.textContent = '0%';
  dom.exportProgressFill.style.width = '4%';
  syncControlsDisabled();

  try {
    const fn = kind === 'video' ? exportVideo : exportGif;
    const result = await fn(
      frames,
      compiled.steps,
      outWidth,
      outHeight,
      settings,
      meta.name,
      (p) => {
        if (controller.signal.aborted) return;
        const pct = Math.round(p * 100);
        dom.exportProgressPct.textContent = `${pct}%`;
        dom.exportProgressFill.style.width = `${Math.max(4, pct)}%`;
      },
      controller.signal,
    );
    triggerDownload(result.blob, result.fileName);
    setNotice(
      'ok',
      `Saved ${result.fileName} (${(result.blob.size / (1024 * 1024)).toFixed(2)} MB).`,
    );
  } catch (err) {
    if (!controller.signal.aborted) {
      setNotice('error', err instanceof Error ? err.message : 'Export failed.');
    }
  } finally {
    isExporting = false;
    dom.exportProgressBox.hidden = true;
    dom.exportButtons.hidden = false;
    syncControlsDisabled();
  }
}

// Trim handle pointer + keyboard dragging
function bindTrimHandle(handle: HTMLButtonElement, side: 'start' | 'end'): void {
  let active = false;

  const clientXToTime = (clientX: number): number => {
    const rect = dom.filmstripWrap.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return frac * Math.max(0.25, meta?.duration ?? 0);
  };

  handle.addEventListener('pointerdown', (e) => {
    if (!meta || isExtracting || isExporting) return;
    e.preventDefault();
    e.stopPropagation();
    active = true;
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!active || !meta) return;
    const t = clientXToTime(e.clientX);
    if (side === 'start') {
      trimStart = Math.max(0, Math.min(trimEnd - MIN_TRIM_SEC, t));
    } else {
      trimEnd = Math.min(meta.duration, Math.max(trimStart + MIN_TRIM_SEC, t));
    }
    updateTrimVisuals();
  });

  const end = (e: PointerEvent) => {
    if (!active || !meta) return;
    active = false;
    try {
      handle.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if capture already released
    }
    const t = clientXToTime(e.clientX);
    if (side === 'start') {
      trimStart = Math.max(0, Math.min(trimEnd - MIN_TRIM_SEC, t));
    } else {
      trimEnd = Math.min(meta.duration, Math.max(trimStart + MIN_TRIM_SEC, t));
    }
    updateTrimVisuals();
    void runExtraction();
  };

  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);

  handle.addEventListener('keydown', (e) => {
    if (!meta || isExtracting || isExporting) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const delta = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 0.5 : 0.1);
    if (side === 'start') {
      trimStart = Math.max(0, Math.min(trimEnd - MIN_TRIM_SEC, trimStart + delta));
    } else {
      trimEnd = Math.min(meta.duration, Math.max(trimStart + MIN_TRIM_SEC, trimEnd + delta));
    }
    updateTrimVisuals();
    void runExtraction();
  });
}

// Active section switcher (Video | Photo)
let activeSection: 'video' | 'photo' = 'video';

function syncTopbarFile(): void {
  if (activeSection === 'photo') {
    const name = photoStudio.getFileName();
    dom.topbarFile.hidden = !name;
    dom.fileName.textContent = name;
    dom.fileName.title = name;
    dom.changeVideoBtn.disabled = false;
  } else {
    const name = meta?.name ?? '';
    dom.topbarFile.hidden = !name;
    dom.fileName.textContent = name;
    dom.fileName.title = name;
    dom.changeVideoBtn.disabled = isExporting;
  }
}

const photoStudio = initPhotoStudio(() => {
  if (activeSection === 'photo') syncTopbarFile();
});

function switchSection(section: 'video' | 'photo'): void {
  activeSection = section;
  const isPhoto = section === 'photo';
  dom.tabVideo.classList.toggle('active', !isPhoto);
  dom.tabVideo.setAttribute('aria-selected', String(!isPhoto));
  dom.tabPhoto.classList.toggle('active', isPhoto);
  dom.tabPhoto.setAttribute('aria-selected', String(isPhoto));

  if (isPhoto) {
    stopDemoLoop();
    stopPlaybackLoop();
    dom.landingView.hidden = true;
    dom.studioView.hidden = true;
    photoStudio.setActive(true);
  } else {
    photoStudio.setActive(false);
    if (meta) {
      dom.landingView.hidden = true;
      dom.studioView.hidden = false;
      startPlaybackLoop();
    } else {
      dom.studioView.hidden = true;
      dom.landingView.hidden = false;
      startDemoLoop();
    }
  }
  syncTopbarFile();
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(file.name);
}

// Wire event listeners
dom.tabVideo.addEventListener('click', () => switchSection('video'));
dom.tabPhoto.addEventListener('click', () => switchSection('photo'));
dom.brandBtn.addEventListener('click', () => {
  if (activeSection === 'photo') photoStudio.goHome();
  else showLandingView();
});
dom.chooseVideoBtn.addEventListener('click', () => dom.fileInput.click());
dom.changeVideoBtn.addEventListener('click', () => {
  if (activeSection === 'photo') photoStudio.openPicker();
  else dom.fileInput.click();
});
dom.sampleBtn.addEventListener('click', () => void handleLoadSample());

dom.fileInput.addEventListener('change', () => {
  const file = dom.fileInput.files?.[0];
  if (file) void handleLoadFile(file);
  dom.fileInput.value = '';
});

dom.demoCard.addEventListener('click', () => dom.fileInput.click());
dom.demoCard.addEventListener('dragover', (e) => {
  e.preventDefault();
  dom.demoCard.classList.add('drag-over');
});
dom.demoCard.addEventListener('dragleave', () => dom.demoCard.classList.remove('drag-over'));
dom.demoCard.addEventListener('drop', (e) => {
  e.preventDefault();
  dom.demoCard.classList.remove('drag-over');
  const file = e.dataTransfer?.files?.[0];
  if (file) void handleLoadFile(file);
});

dom.previewCanvas.addEventListener('click', () => {
  if (isExtracting || frames.length === 0) return;
  isPlaying = !isPlaying;
  startPlaybackLoop();
});

dom.playToggleBtn.addEventListener('click', () => {
  isPlaying = !isPlaying;
  startPlaybackLoop();
});
dom.stepPrevBtn.addEventListener('click', () => stepFrame(-1));
dom.stepNextBtn.addEventListener('click', () => stepFrame(1));

dom.resetTrimBtn.addEventListener('click', () => {
  if (!meta) return;
  trimStart = 0;
  trimEnd = meta.duration;
  updateTrimVisuals();
  void runExtraction();
});

bindTrimHandle(dom.trimStartHandle, 'start');
bindTrimHandle(dom.trimEndHandle, 'end');

// Delegated segmented button handler
document.querySelectorAll<HTMLElement>('[data-control]').forEach((group) => {
  const control = group.dataset.control;
  group.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-value]');
    if (!btn || btn.disabled) return;
    const val = btn.dataset.value ?? '';
    switch (control) {
      case 'mode':
        updateSetting('mode', val as LoopMode);
        break;
      case 'feel':
        updateSetting('feel', val as EaseFeel);
        break;
      case 'aspect':
        updateSetting('aspect', val as AspectRatio);
        break;
      case 'fitMode':
        updateSetting('fitMode', val as FitMode);
        break;
      case 'fps':
        updateSetting('fps', Number(val));
        break;
      case 'resolution':
        updateSetting('resolution', Number(val) as ResolutionCap);
        break;
      case 'cycles':
        updateSetting('cycles', Number(val));
        break;
    }
  });
});

dom.speedSlider.addEventListener('input', () => {
  updateSetting('speed', parseFloat(dom.speedSlider.value));
});
dom.holdSlider.addEventListener('input', () => {
  updateSetting('peakHoldMs', parseInt(dom.holdSlider.value, 10));
});
dom.stretchSlider.addEventListener('input', () => {
  updateSetting('stretchAmount', parseInt(dom.stretchSlider.value, 10));
});
dom.mirrorSwitch.addEventListener('click', () => {
  updateSetting('mirror', !settings.mirror);
});

dom.exportVideoBtn.addEventListener('click', () => void runExport('video'));
dom.exportGifBtn.addEventListener('click', () => void runExport('gif'));
dom.cancelExportBtn.addEventListener('click', () => {
  exportAbort?.abort();
  setNotice('ok', 'Export cancelled.');
});

window.addEventListener('keydown', (e) => {
  if (activeSection !== 'video' || !meta) return;
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
  if (e.code === 'Space') {
    e.preventDefault();
    isPlaying = !isPlaying;
    startPlaybackLoop();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    stepFrame(-1);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    stepFrame(1);
  }
});

window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  dom.dropOverlay.hidden = false;
});
window.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dom.dropOverlay.hidden = true;
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dom.dropOverlay.hidden = true;
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (isImageFile(file)) {
    switchSection('photo');
    void photoStudio.loadFile(file);
  } else {
    switchSection('video');
    void handleLoadFile(file);
  }
});

window.addEventListener('beforeunload', () => {
  cleanupSession();
  photoStudio.dispose();
});

// Theme toggle (true OLED dark mode with smooth scoped transition)
let themeTimer: number | null = null;

function applyTheme(dark: boolean, persist = false, animate = false): void {
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-transitioning');
    void root.offsetWidth; // Force transition start from current computed colors
    if (themeTimer !== null) window.clearTimeout(themeTimer);
    themeTimer = window.setTimeout(() => {
      root.classList.remove('theme-transitioning');
      themeTimer = null;
    }, 420);
  }

  if (dark) {
    root.setAttribute('data-theme', 'dark');
  } else {
    root.removeAttribute('data-theme');
  }

  dom.themeToggleBtn.setAttribute(
    'aria-label',
    dark ? 'Switch to light mode' : 'Switch to OLED dark mode',
  );
  dom.themeToggleBtn.title = dark ? 'Switch to light mode' : 'Switch to OLED dark mode';

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', dark ? '#000000' : '#f5f5f7');

  if (persist) {
    try {
      localStorage.setItem('flipstudio-theme', dark ? 'dark' : 'light');
    } catch {
      // Ignore storage restrictions
    }
  }
}

applyTheme(document.documentElement.getAttribute('data-theme') === 'dark', false, false);
dom.themeToggleBtn.addEventListener('click', () => {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  applyTheme(!isDark, true, true);
});

// Boot landing demo
startDemoLoop();
