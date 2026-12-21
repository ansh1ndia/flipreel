import type { BoomerangSettings, ExtractedFrame, SequenceStep } from '../types';
import type { GifWorkerMessage } from '../workers/gif.worker';
import { drawFrame, sanitizeBaseName } from './sequence';

export interface ExportResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  ext: string;
}

interface CaptureTrack extends MediaStreamTrack {
  requestFrame?: () => void;
}

function pickBestVideoMime(): { mimeType: string; ext: string } {
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1', ext: 'mp4' },
    { mimeType: 'video/mp4', ext: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', ext: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', ext: 'webm' },
    { mimeType: 'video/webm', ext: 'webm' },
  ];

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser cannot record video directly. Export as GIF instead.');
  }

  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: '', ext: 'webm' };
}

function waitNextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

export async function exportVideo(
  frames: ExtractedFrame[],
  steps: SequenceStep[],
  outWidth: number,
  outHeight: number,
  settings: BoomerangSettings,
  sourceName: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<ExportResult> {
  if (frames.length === 0 || steps.length === 0) {
    throw new Error('No frames available to export.');
  }

  const { mimeType, ext } = pickBestVideoMime();
  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not create canvas context for export.');

  const first = frames[steps[0].frameIndex];
  drawFrame(
    ctx,
    first.source,
    first.width,
    first.height,
    outWidth,
    outHeight,
    settings.mirror,
    settings.fitMode,
    settings.stretchAmount,
  );

  // Use manual captureStream(0) + requestFrame() when supported for clean frame-exact pacing
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as CaptureTrack | undefined;
  const useManualFrame = typeof track?.requestFrame === 'function';

  // If manual requestFrame isn't supported, fall back to a timed stream
  const activeStream = useManualFrame ? stream : canvas.captureStream(Math.max(settings.fps, 30));
  if (!useManualFrame) {
    stream.getTracks().forEach((t) => t.stop());
  }

  const pixels = outWidth * outHeight;
  const videoBitsPerSecond = Math.min(10_000_000, Math.max(1_800_000, Math.round(pixels * 5.2)));

  const options: MediaRecorderOptions = { videoBitsPerSecond };
  if (mimeType) options.mimeType = mimeType;

  const recorder = new MediaRecorder(activeStream, options);
  const chunks: BlobPart[] = [];

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };

  const stopPromise = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () =>
      reject(new Error('Video recording failed. Try lowering the resolution or exporting as GIF.'));
  });

  const expanded: SequenceStep[] = [];
  for (let c = 0; c < settings.cycles; c++) {
    for (let i = 0; i < steps.length; i++) expanded.push(steps[i]);
  }
  const totalDurationMs = expanded.reduce((acc, s) => acc + s.durationMs, 0);

  recorder.start();
  if (useManualFrame) track?.requestFrame?.();

  const startNow = performance.now();
  let stepIndex = 0;
  let stepEndAt = startNow + expanded[0].durationMs;
  let lastDrawnFrame = steps[0].frameIndex;

  try {
    while (stepIndex < expanded.length) {
      if (signal?.aborted) {
        if (recorder.state !== 'inactive') recorder.stop();
        throw new DOMException('Export cancelled', 'AbortError');
      }

      const now = performance.now();
      while (stepIndex < expanded.length && now >= stepEndAt) {
        stepIndex++;
        if (stepIndex < expanded.length) {
          stepEndAt += expanded[stepIndex].durationMs;
        }
      }

      if (stepIndex >= expanded.length) break;

      const currentFrameIdx = expanded[stepIndex].frameIndex;
      if (currentFrameIdx !== lastDrawnFrame) {
        const frame = frames[currentFrameIdx];
        drawFrame(
          ctx,
          frame.source,
          frame.width,
          frame.height,
          outWidth,
          outHeight,
          settings.mirror,
          settings.fitMode,
          settings.stretchAmount,
        );
        if (useManualFrame) track?.requestFrame?.();
        lastDrawnFrame = currentFrameIdx;
      }

      onProgress(Math.min(0.98, (now - startNow) / Math.max(1, totalDurationMs)));
      await waitNextFrame();
    }

    await new Promise((r) => window.setTimeout(r, 80));
    recorder.stop();
    await stopPromise;
    onProgress(1);

    const finalMime = recorder.mimeType || mimeType || 'video/webm';
    const finalExt = finalMime.includes('mp4') ? 'mp4' : ext;
    const blob = new Blob(chunks, { type: finalMime });
    const fileName = `${sanitizeBaseName(sourceName)}-boomerang.${finalExt}`;

    return { blob, fileName, mimeType: finalMime, ext: finalExt };
  } finally {
    activeStream.getTracks().forEach((t) => t.stop());
  }
}

export async function exportGif(
  frames: ExtractedFrame[],
  steps: SequenceStep[],
  outWidth: number,
  outHeight: number,
  settings: BoomerangSettings,
  sourceName: string,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<ExportResult> {
  if (frames.length === 0 || steps.length === 0) {
    throw new Error('No frames available to export.');
  }

  const maxGifLongEdge = 540;
  let gifW = outWidth;
  let gifH = outHeight;
  const longEdge = Math.max(gifW, gifH);
  if (longEdge > maxGifLongEdge) {
    const scale = maxGifLongEdge / longEdge;
    gifW = Math.max(2, Math.round(gifW * scale));
    gifH = Math.max(2, Math.round(gifH * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = gifW;
  canvas.height = gifH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error('Could not create canvas context for GIF export.');

  // Deduplicate consecutive identical frames by merging delay (smaller GIF + faster encode)
  const merged: Array<{ frameIndex: number; delayMs: number }> = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const prev = merged[merged.length - 1];
    if (prev && prev.frameIndex === step.frameIndex) {
      prev.delayMs += step.durationMs;
    } else {
      merged.push({ frameIndex: step.frameIndex, delayMs: step.durationMs });
    }
  }

  // Rasterize frames into transferable ArrayBuffers (0–25% progress)
  const payloadFrames: Array<{ buffer: ArrayBuffer; delayMs: number }> = [];
  const transferList: Transferable[] = [];
  for (let i = 0; i < merged.length; i++) {
    if (signal?.aborted) {
      throw new DOMException('Export cancelled', 'AbortError');
    }
    const item = merged[i];
    const frame = frames[item.frameIndex];
    drawFrame(
      ctx,
      frame.source,
      frame.width,
      frame.height,
      gifW,
      gifH,
      settings.mirror,
      settings.fitMode,
      settings.stretchAmount,
    );
    const img = ctx.getImageData(0, 0, gifW, gifH);
    const buf = img.data.buffer;
    payloadFrames.push({ buffer: buf, delayMs: item.delayMs });
    transferList.push(buf);
    onProgress(((i + 1) / merged.length) * 0.25);
  }

  // Off-main-thread Web Worker encoding with zero-copy Transferable ArrayBuffers (25–100% progress)
  const gifBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const worker = new Worker(new URL('../workers/gif.worker.ts', import.meta.url), {
      type: 'module',
    });

    const cleanup = () => {
      worker.terminate();
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      cleanup();
      reject(new DOMException('Export cancelled', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<GifWorkerMessage>) => {
      const msg = event.data;
      if (msg.type === 'progress') {
        onProgress(0.25 + msg.progress * 0.75);
      } else if (msg.type === 'done') {
        cleanup();
        resolve(msg.buffer);
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = () => {
      cleanup();
      reject(new Error('GIF worker failed to run.'));
    };

    worker.postMessage({ width: gifW, height: gifH, frames: payloadFrames }, transferList);
  });

  const blob = new Blob([gifBuffer], { type: 'image/gif' });
  const fileName = `${sanitizeBaseName(sourceName)}-boomerang.gif`;
  return { blob, fileName, mimeType: 'image/gif', ext: 'gif' };
}

export function triggerDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
