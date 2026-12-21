import type { ExtractedFrame, ResolutionCap, TimelineThumb, VideoMeta } from '../types';
import { disposeFrames } from '../types';
import { computeExtractionDimensions } from './sequence';

export const MAX_EXTRACTED_FRAMES = 180;

function waitForEvent(target: EventTarget, eventName: string, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for video ${eventName}.`));
    }, timeoutMs);

    const onSuccess = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Could not decode this video format. Try MP4 (H.264) or WebM.'));
    };

    const cleanup = () => {
      window.clearTimeout(timer);
      target.removeEventListener(eventName, onSuccess);
      target.removeEventListener('error', onError);
    };

    target.addEventListener(eventName, onSuccess, { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

function createHiddenVideo(url: string): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = url;
  return video;
}

async function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  const clamped = Math.max(0, Math.min(Math.max(0, video.duration - 0.01), timeSec));
  if (Math.abs(video.currentTime - clamped) < 0.002 && video.readyState >= 2) {
    return;
  }
  const promise = waitForEvent(video, 'seeked', 8000);
  video.currentTime = clamped;
  await promise;
}

export async function probeVideoMeta(file: File): Promise<VideoMeta> {
  const url = URL.createObjectURL(file);
  const video = createHiddenVideo(url);
  try {
    await waitForEvent(video, 'loadedmetadata', 12000);
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      throw new Error('This video has no readable duration.');
    }
    if (video.videoWidth === 0 || video.videoHeight === 0) {
      throw new Error('This file does not contain a readable video track.');
    }
    return {
      name: file.name,
      duration: video.duration,
      width: video.videoWidth,
      height: video.videoHeight,
      url,
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  } finally {
    video.src = '';
    video.load();
  }
}

export async function extractThumbnails(
  url: string,
  duration: number,
  count = 14,
  signal?: AbortSignal,
): Promise<TimelineThumb[]> {
  const video = createHiddenVideo(url);
  const thumbs: TimelineThumb[] = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return thumbs;

  try {
    await waitForEvent(video, 'loadeddata', 12000);
    const thumbH = 84;
    const ratio = video.videoWidth / Math.max(1, video.videoHeight);
    canvas.height = thumbH;
    canvas.width = Math.max(48, Math.round(thumbH * ratio));

    for (let i = 0; i < count; i++) {
      if (signal?.aborted) break;
      const t = count > 1 ? (i / (count - 1)) * Math.max(0, duration - 0.04) : 0;
      await seekVideo(video, t);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      thumbs.push({ dataUrl: canvas.toDataURL('image/jpeg', 0.65), time: t });
    }
    return thumbs;
  } finally {
    video.src = '';
    video.load();
  }
}

export interface ExtractResult {
  frames: ExtractedFrame[];
  effectiveFps: number;
  width: number;
  height: number;
  capped: boolean;
}

const SUPPORTS_BITMAP = typeof createImageBitmap === 'function';

export async function extractFrames(
  meta: VideoMeta,
  startTime: number,
  endTime: number,
  requestedFps: number,
  resolution: ResolutionCap,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<ExtractResult> {
  const clipDuration = Math.max(0.15, endTime - startTime);
  const idealCount = Math.max(2, Math.round(clipDuration * requestedFps) + 1);
  const capped = idealCount > MAX_EXTRACTED_FRAMES;
  const frameCount = capped ? MAX_EXTRACTED_FRAMES : idealCount;
  const effectiveFps = (frameCount - 1) / clipDuration;

  const { width, height } = computeExtractionDimensions(meta.width, meta.height, resolution);
  const video = createHiddenVideo(meta.url);
  const frames: ExtractedFrame[] = [];

  // Single reused scratch canvas for environments where direct createImageBitmap(video) needs scaling fallback
  const scratch = !SUPPORTS_BITMAP ? document.createElement('canvas') : null;
  if (scratch) {
    scratch.width = width;
    scratch.height = height;
  }

  try {
    await waitForEvent(video, 'loadeddata', 12000);

    for (let i = 0; i < frameCount; i++) {
      if (signal?.aborted) {
        disposeFrames(frames);
        throw new DOMException('Extraction cancelled', 'AbortError');
      }

      const frac = frameCount > 1 ? i / (frameCount - 1) : 0;
      const t = startTime + frac * clipDuration;
      await seekVideo(video, t);

      if (SUPPORTS_BITMAP) {
        // GPU-backed ImageBitmap avoids keeping 180 DOM canvases alive in memory
        const bitmap = await createImageBitmap(video, {
          resizeWidth: width,
          resizeHeight: height,
          resizeQuality: 'medium',
        });
        frames.push({ source: bitmap, width, height, time: t });
      } else {
        const frameCanvas = document.createElement('canvas');
        frameCanvas.width = width;
        frameCanvas.height = height;
        const ctx = frameCanvas.getContext('2d', { alpha: false });
        if (ctx) ctx.drawImage(video, 0, 0, width, height);
        frames.push({ source: frameCanvas, width, height, time: t });
      }

      onProgress((i + 1) / frameCount);
    }

    return { frames, effectiveFps, width, height, capped };
  } catch (err) {
    disposeFrames(frames);
    throw err;
  } finally {
    video.src = '';
    video.load();
  }
}
