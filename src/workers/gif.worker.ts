import { GIFEncoder, applyPalette, quantize } from 'gifenc';

interface GifWorkerFrame {
  buffer: ArrayBuffer;
  delayMs: number;
}

interface GifWorkerRequest {
  width: number;
  height: number;
  frames: GifWorkerFrame[];
}

interface GifWorkerProgress {
  type: 'progress';
  progress: number;
}

interface GifWorkerDone {
  type: 'done';
  buffer: ArrayBuffer;
}

interface GifWorkerError {
  type: 'error';
  message: string;
}

export type GifWorkerMessage = GifWorkerProgress | GifWorkerDone | GifWorkerError;

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<GifWorkerRequest>) => {
  try {
    const { width, height, frames } = event.data;
    const encoder = GIFEncoder();
    const total = frames.length;

    for (let i = 0; i < total; i++) {
      const item = frames[i];
      const rgba = new Uint8ClampedArray(item.buffer);
      const palette = quantize(rgba, 256, { format: 'rgb565' });
      const index = applyPalette(rgba, palette, 'rgb565');
      const delay = Math.max(20, Math.round(item.delayMs / 10) * 10);

      encoder.writeFrame(index, width, height, {
        palette,
        delay,
        repeat: 0,
      });

      const progressMsg: GifWorkerProgress = {
        type: 'progress',
        progress: (i + 1) / total,
      };
      ctx.postMessage(progressMsg);
    }

    encoder.finish();
    const bytes = encoder.bytes();
    const outBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;

    const doneMsg: GifWorkerDone = { type: 'done', buffer: outBuffer };
    ctx.postMessage(doneMsg, [outBuffer]);
  } catch (err) {
    const errMsg: GifWorkerError = {
      type: 'error',
      message: err instanceof Error ? err.message : 'GIF encoding failed in worker.',
    };
    ctx.postMessage(errMsg);
  }
};
