import type { ExtractedFrame, TimelineThumb, VideoMeta } from '../types';

export function drawSampleArtwork(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  progress: number,
): void {
  const t = Math.max(0, Math.min(1, progress));

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#0f131b');
  bg.addColorStop(1, '#1a2130');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const step = Math.max(24, Math.round(width / 16));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = step; x < width; x += step) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
  }
  for (let y = step; y < height; y += step) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(width, y + 0.5);
  }
  ctx.stroke();

  const cx = width * 0.5;
  const pivotY = height * 0.14;
  const armLen = Math.min(width * 0.44, height * 0.62);
  const maxAngle = 0.72;

  const eased = 0.5 - 0.5 * Math.cos(t * Math.PI);
  const angle = -maxAngle + eased * (maxAngle * 2);

  const trailCount = 7;
  for (let i = trailCount; i >= 1; i--) {
    const dt = Math.max(0, t - i * 0.045);
    const dEased = 0.5 - 0.5 * Math.cos(dt * Math.PI);
    const dAngle = -maxAngle + dEased * (maxAngle * 2);
    const tx = cx + Math.sin(dAngle) * armLen;
    const ty = pivotY + Math.cos(dAngle) * armLen;
    const radius = Math.min(width, height) * (0.105 - i * 0.008);
    const alpha = Math.max(0.06, 0.36 - i * 0.048);

    ctx.beginPath();
    ctx.arc(tx, ty, radius, 0, Math.PI * 2);
    ctx.fillStyle = i < 4 ? `rgba(30, 75, 255, ${alpha})` : `rgba(224, 90, 30, ${alpha})`;
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(cx, pivotY, armLen, Math.PI / 2 - maxAngle, Math.PI / 2 + maxAngle);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = Math.max(1.5, width * 0.003);
  ctx.setLineDash([5, 7]);
  ctx.stroke();
  ctx.setLineDash([]);

  const leftPeakX = cx + Math.sin(-maxAngle) * armLen;
  const leftPeakY = pivotY + Math.cos(-maxAngle) * armLen;
  const rightPeakX = cx + Math.sin(maxAngle) * armLen;
  const rightPeakY = pivotY + Math.cos(maxAngle) * armLen;
  const tickR = Math.max(4, width * 0.008);

  ctx.beginPath();
  ctx.arc(leftPeakX, leftPeakY, tickR, 0, Math.PI * 2);
  ctx.fillStyle = '#1E4BFF';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(rightPeakX, rightPeakY, tickR, 0, Math.PI * 2);
  ctx.fillStyle = '#E05A1E';
  ctx.fill();

  const bx = cx + Math.sin(angle) * armLen;
  const by = pivotY + Math.cos(angle) * armLen;

  ctx.beginPath();
  ctx.moveTo(cx, pivotY);
  ctx.lineTo(bx, by);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.lineWidth = Math.max(2, width * 0.0045);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, pivotY, Math.max(5, width * 0.011), 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, pivotY, Math.max(2.5, width * 0.005), 0, Math.PI * 2);
  ctx.fillStyle = '#12151A';
  ctx.fill();

  const r = Math.min(width, height) * 0.115;
  const cr = Math.round(30 + (224 - 30) * eased);
  const cg = Math.round(75 + (90 - 75) * eased);
  const cb = Math.round(255 + (30 - 255) * eased);

  const halo = ctx.createRadialGradient(bx, by, r * 0.3, bx, by, r * 1.9);
  halo.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0.42)`);
  halo.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
  ctx.beginPath();
  ctx.arc(bx, by, r * 1.9, 0, Math.PI * 2);
  ctx.fillStyle = halo;
  ctx.fill();

  const sphere = ctx.createRadialGradient(bx - r * 0.32, by - r * 0.32, r * 0.08, bx, by, r);
  sphere.addColorStop(0, '#FFFFFF');
  sphere.addColorStop(
    0.28,
    `rgb(${Math.min(255, cr + 75)}, ${Math.min(255, cg + 75)}, ${Math.min(255, cb + 75)})`,
  );
  sphere.addColorStop(0.75, `rgb(${cr}, ${cg}, ${cb})`);
  sphere.addColorStop(
    1,
    `rgb(${Math.round(cr * 0.45)}, ${Math.round(cg * 0.45)}, ${Math.round(cb * 0.45)})`,
  );
  ctx.beginPath();
  ctx.arc(bx, by, r, 0, Math.PI * 2);
  ctx.fillStyle = sphere;
  ctx.fill();
}

export async function createSampleClip(): Promise<{
  meta: VideoMeta;
  frames: ExtractedFrame[];
  thumbs: TimelineThumb[];
  fps: number;
}> {
  const width = 960;
  const height = 720;
  const fps = 24;
  const duration = 2.0;
  const frameCount = Math.round(duration * fps) + 1;
  const frames: ExtractedFrame[] = [];
  const hasBitmap = typeof createImageBitmap === 'function';

  // Single reused canvas for generating sample ImageBitmaps
  const scratch = document.createElement('canvas');
  scratch.width = width;
  scratch.height = height;
  const sctx = scratch.getContext('2d', { alpha: false });

  if (sctx) {
    for (let i = 0; i < frameCount; i++) {
      const progress = i / (frameCount - 1);
      drawSampleArtwork(sctx, width, height, progress);
      if (hasBitmap) {
        const bitmap = await createImageBitmap(scratch);
        frames.push({ source: bitmap, width, height, time: progress * duration });
      } else {
        const c = document.createElement('canvas');
        c.width = width;
        c.height = height;
        c.getContext('2d', { alpha: false })?.drawImage(scratch, 0, 0);
        frames.push({ source: c, width, height, time: progress * duration });
      }
    }
  }

  const thumbs: TimelineThumb[] = [];
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 112;
  thumbCanvas.height = 84;
  const tctx = thumbCanvas.getContext('2d', { alpha: false });
  const thumbCount = 14;
  if (tctx) {
    for (let i = 0; i < thumbCount; i++) {
      const progress = i / (thumbCount - 1);
      drawSampleArtwork(tctx, thumbCanvas.width, thumbCanvas.height, progress);
      thumbs.push({
        dataUrl: thumbCanvas.toDataURL('image/jpeg', 0.72),
        time: progress * duration,
      });
    }
  }

  return {
    meta: {
      name: 'pendulum-sample.mp4',
      duration,
      width,
      height,
      url: '',
      isSample: true,
    },
    frames,
    thumbs,
    fps,
  };
}
