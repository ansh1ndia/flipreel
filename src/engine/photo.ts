import type { AspectRatio, FitMode, ResolutionCap } from '../types';
import { computeOutputDimensions, computeVerticalStretchFactor, makeEven, sanitizeBaseName } from './sequence';

export type PhotoFormat = 'png' | 'jpeg' | 'webp';
export type PhotoResolution = ResolutionCap | 'full';

export interface PhotoSettings {
  aspect: AspectRatio;
  fitMode: FitMode;
  stretchAmount: number; // 0..100
  brightness: number; // 50..150
  contrast: number; // 50..150
  saturation: number; // 0..200
  warmth: number; // -50..50
  sepia: number; // 0..100
  blur: number; // 0..12
  rotation: 0 | 90 | 180 | 270;
  mirror: boolean;
  resolution: PhotoResolution;
  format: PhotoFormat;
}

export interface PhotoMeta {
  name: string;
  width: number;
  height: number;
  url: string;
  source: ImageBitmap | HTMLCanvasElement;
  isSample?: boolean;
}

export const DEFAULT_PHOTO_SETTINGS: PhotoSettings = {
  aspect: 'original',
  fitMode: 'crop',
  stretchAmount: 100,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  warmth: 0,
  sepia: 0,
  blur: 0,
  rotation: 0,
  mirror: false,
  resolution: 1080,
  format: 'png',
};

export function getRotatedSourceSize(
  meta: Pick<PhotoMeta, 'width' | 'height'>,
  rotation: PhotoSettings['rotation'],
): { width: number; height: number } {
  if (rotation === 90 || rotation === 270) {
    return { width: meta.height, height: meta.width };
  }
  return { width: meta.width, height: meta.height };
}

export function computePhotoOutputSize(
  meta: Pick<PhotoMeta, 'width' | 'height'>,
  settings: PhotoSettings,
): { width: number; height: number; stretchFactor: number } {
  const rot = getRotatedSourceSize(meta, settings.rotation);

  let width: number;
  let height: number;

  if (settings.resolution === 'full') {
    const cap: ResolutionCap = 1080;
    if (settings.fitMode === 'stretch' && settings.aspect !== 'original') {
      const longSide = Math.max(rot.width, rot.height, 1280);
      const ratio =
        settings.aspect === '1:1'
          ? 1
          : settings.aspect === '9:16'
            ? 9 / 16
            : settings.aspect === '4:5'
              ? 4 / 5
              : 16 / 9;
      width = makeEven(ratio >= 1 ? longSide : longSide * ratio);
      height = makeEven(ratio >= 1 ? longSide / ratio : longSide);
    } else {
      const ratio =
        settings.aspect === 'original'
          ? rot.width / Math.max(1, rot.height)
          : settings.aspect === '1:1'
            ? 1
            : settings.aspect === '9:16'
              ? 9 / 16
              : settings.aspect === '4:5'
                ? 4 / 5
                : 16 / 9;
      const srcRatio = rot.width / Math.max(1, rot.height);
      const cw = srcRatio > ratio ? rot.height * ratio : rot.width;
      const ch = srcRatio > ratio ? rot.height : rot.width / ratio;
      width = makeEven(Math.min(4096, cw));
      height = makeEven(Math.min(4096, ch));
      void cap;
    }
  } else {
    const d = computeOutputDimensions(
      rot.width,
      rot.height,
      settings.aspect,
      settings.resolution,
      settings.fitMode,
    );
    width = d.width;
    height = d.height;
  }

  const stretchFactor = computeVerticalStretchFactor(
    rot.width,
    rot.height,
    width,
    height,
    settings.fitMode,
    settings.stretchAmount,
  );

  return { width, height, stretchFactor };
}

export function renderPhoto(
  ctx: CanvasRenderingContext2D,
  meta: PhotoMeta,
  settings: PhotoSettings,
  outW: number,
  outH: number,
  bypassEdits = false,
): void {
  const s = bypassEdits ? { ...DEFAULT_PHOTO_SETTINGS, aspect: settings.aspect, fitMode: settings.fitMode, stretchAmount: settings.stretchAmount, rotation: settings.rotation } : settings;

  // Build rotated intermediate image only when needed
  let srcCanvas: ImageBitmap | HTMLCanvasElement = meta.source;
  let srcW = meta.width;
  let srcH = meta.height;

  if (s.rotation !== 0) {
    const rot = getRotatedSourceSize(meta, s.rotation);
    const tmp = document.createElement('canvas');
    tmp.width = rot.width;
    tmp.height = rot.height;
    const tctx = tmp.getContext('2d', { alpha: false });
    if (tctx) {
      tctx.translate(rot.width / 2, rot.height / 2);
      tctx.rotate((s.rotation * Math.PI) / 180);
      tctx.drawImage(meta.source, -meta.width / 2, -meta.height / 2);
    }
    srcCanvas = tmp;
    srcW = rot.width;
    srcH = rot.height;
  }

  const srcRatio = srcW / Math.max(1, srcH);
  const outRatio = outW / Math.max(1, outH);

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  if (s.fitMode === 'stretch') {
    const t = Math.max(0, Math.min(1, s.stretchAmount / 100));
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

  ctx.save();
  ctx.clearRect(0, 0, outW, outH);

  const filters: string[] = [];
  if (s.brightness !== 100) filters.push(`brightness(${s.brightness}%)`);
  if (s.contrast !== 100) filters.push(`contrast(${s.contrast}%)`);
  if (s.saturation !== 100) filters.push(`saturate(${s.saturation}%)`);
  if (s.sepia > 0) filters.push(`sepia(${s.sepia}%)`);
  if (s.blur > 0) filters.push(`blur(${s.blur}px)`);
  ctx.filter = filters.length > 0 ? filters.join(' ') : 'none';

  if (s.mirror) {
    ctx.translate(outW, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
  ctx.restore();

  // Warmth tint overlay (clean warm amber or cool blue wash)
  if (!bypassEdits && s.warmth !== 0) {
    const strength = Math.abs(s.warmth) / 100;
    ctx.save();
    ctx.globalCompositeOperation = s.warmth > 0 ? 'soft-light' : 'color';
    ctx.fillStyle =
      s.warmth > 0
        ? `rgba(255, 165, 82, ${(strength * 0.72).toFixed(3)})`
        : `rgba(82, 160, 255, ${(strength * 0.45).toFixed(3)})`;
    ctx.fillRect(0, 0, outW, outH);
    ctx.restore();
  }
}

export async function loadPhotoFile(file: File): Promise<PhotoMeta> {
  const url = URL.createObjectURL(file);
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file);
      return {
        name: file.name,
        width: bitmap.width,
        height: bitmap.height,
        url,
        source: bitmap,
      };
    }

    const img = new Image();
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode this image file.'));
    });

    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    return {
      name: file.name,
      width: canvas.width,
      height: canvas.height,
      url,
      source: canvas,
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err instanceof Error ? err : new Error('Could not open that photo.');
  }
}

export function disposePhoto(meta: PhotoMeta | null): void {
  if (!meta) return;
  if (typeof ImageBitmap !== 'undefined' && meta.source instanceof ImageBitmap) {
    meta.source.close();
  }
  if (meta.url) {
    URL.revokeObjectURL(meta.url);
  }
}

export async function exportPhoto(
  meta: PhotoMeta,
  settings: PhotoSettings,
): Promise<{ blob: Blob; fileName: string }> {
  const { width, height } = computePhotoOutputSize(meta, settings);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not create export canvas.');

  renderPhoto(ctx, meta, settings, width, height, false);

  const mime =
    settings.format === 'jpeg'
      ? 'image/jpeg'
      : settings.format === 'webp'
        ? 'image/webp'
        : 'image/png';
  const quality = settings.format === 'png' ? undefined : 0.92;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Photo export failed.'))),
      mime,
      quality,
    );
  });

  const ext = settings.format === 'jpeg' ? 'jpg' : settings.format;
  const fileName = `${sanitizeBaseName(meta.name)}-edited.${ext}`;
  return { blob, fileName };
}

/**
 * Generates a crisp 16:9 minimalist alpine twilight landscape photo so users
 * can test color tuning and exact 16:9 -> 9:16 (3.16×) vertical stretch immediately.
 */
export function drawSamplePhoto(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  // Twilight sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, height * 0.68);
  sky.addColorStop(0, '#0c162b');
  sky.addColorStop(0.45, '#1e3a6e');
  sky.addColorStop(0.78, '#c76d5b');
  sky.addColorStop(1, '#f4b87e');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // Luminous horizon sun
  const sunX = width * 0.62;
  const sunY = height * 0.56;
  const sunR = Math.min(width, height) * 0.14;
  const glow = ctx.createRadialGradient(sunX, sunY, sunR * 0.2, sunX, sunY, sunR * 2.8);
  glow.addColorStop(0, 'rgba(255, 240, 200, 0.85)');
  glow.addColorStop(0.4, 'rgba(244, 155, 98, 0.35)');
  glow.addColorStop(1, 'rgba(244, 155, 98, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR * 2.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fff5d8';
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR * 0.55, 0, Math.PI * 2);
  ctx.fill();

  // Distant mountain ridge
  ctx.fillStyle = '#25355a';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.68);
  ctx.lineTo(width * 0.12, height * 0.44);
  ctx.lineTo(width * 0.27, height * 0.55);
  ctx.lineTo(width * 0.43, height * 0.36);
  ctx.lineTo(width * 0.59, height * 0.52);
  ctx.lineTo(width * 0.77, height * 0.38);
  ctx.lineTo(width * 0.91, height * 0.49);
  ctx.lineTo(width, height * 0.42);
  ctx.lineTo(width, height * 0.68);
  ctx.closePath();
  ctx.fill();

  // Foreground alpine silhouette
  ctx.fillStyle = '#111a2e';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.68);
  ctx.lineTo(width * 0.08, height * 0.56);
  ctx.lineTo(width * 0.21, height * 0.62);
  ctx.lineTo(width * 0.35, height * 0.48);
  ctx.lineTo(width * 0.51, height * 0.63);
  ctx.lineTo(width * 0.69, height * 0.57);
  ctx.lineTo(width * 0.85, height * 0.46);
  ctx.lineTo(width, height * 0.59);
  ctx.lineTo(width, height * 0.68);
  ctx.closePath();
  ctx.fill();

  // Mirror lake reflection
  const waterY = height * 0.68;
  const water = ctx.createLinearGradient(0, waterY, 0, height);
  water.addColorStop(0, '#4f3a4f');
  water.addColorStop(0.28, '#1a2742');
  water.addColorStop(1, '#080c16');
  ctx.fillStyle = water;
  ctx.fillRect(0, waterY, width, height - waterY);

  // Shimmering sun reflection streaks
  for (let i = 0; i < 16; i++) {
    const frac = i / 15;
    const ry = waterY + 6 + frac * (height - waterY - 14);
    const rw = (sunR * (1.2 - frac * 0.65)) * (0.75 + Math.sin(i * 3.1) * 0.25);
    ctx.fillStyle = `rgba(255, 214, 158, ${(0.34 * (1 - frac * 0.7)).toFixed(3)})`;
    ctx.fillRect(sunX - rw / 2, ry, rw, 2 + frac * 1.4);
  }
}

export async function createSamplePhoto(): Promise<PhotoMeta> {
  const width = 1600;
  const height = 900;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (ctx) drawSamplePhoto(ctx, width, height);

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(canvas);
    return {
      name: 'alpine-sample-16x9.png',
      width,
      height,
      url: '',
      source: bitmap,
      isSample: true,
    };
  }
  return {
    name: 'alpine-sample-16x9.png',
    width,
    height,
    url: '',
    source: canvas,
    isSample: true,
  };
}
