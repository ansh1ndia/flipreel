import {
  DEFAULT_PHOTO_SETTINGS,
  computePhotoOutputSize,
  createSamplePhoto,
  disposePhoto,
  drawSamplePhoto,
  exportPhoto,
  loadPhotoFile,
  renderPhoto,
  type PhotoFormat,
  type PhotoMeta,
  type PhotoResolution,
  type PhotoSettings,
} from '../engine/photo';
import { triggerDownload } from '../engine/exporter';
import type { AspectRatio, FitMode } from '../types';

export interface PhotoStudioController {
  setActive: (active: boolean) => void;
  loadFile: (file: File) => Promise<void>;
  hasPhoto: () => boolean;
  getFileName: () => string;
  openPicker: () => void;
  goHome: () => void;
  dispose: () => void;
}

function byId<T extends Element>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as unknown as T;
}

export function initPhotoStudio(onMetaChange: (meta: PhotoMeta | null) => void): PhotoStudioController {
  const dom = {
    fileInput: byId<HTMLInputElement>('photo-file-input'),
    landingView: byId<HTMLElement>('photo-landing-view'),
    studioView: byId<HTMLElement>('photo-studio-view'),
    chooseBtn: byId<HTMLButtonElement>('photo-choose-btn'),
    sampleBtn: byId<HTMLButtonElement>('photo-sample-btn'),
    landingError: byId<HTMLDivElement>('photo-landing-error'),
    demoCard: byId<HTMLButtonElement>('photo-demo-card'),
    demoCanvas: byId<HTMLCanvasElement>('photo-demo-canvas'),
    previewCanvas: byId<HTMLCanvasElement>('photo-preview-canvas'),
    resChip: byId<HTMLDivElement>('photo-res-chip'),
    compareBtn: byId<HTMLButtonElement>('photo-compare-btn'),
    stretchGroup: byId<HTMLDivElement>('photo-stretch-group'),
    stretchSlider: byId<HTMLInputElement>('photo-stretch-slider'),
    stretchValue: byId<HTMLSpanElement>('photo-stretch-value'),
    brightnessSlider: byId<HTMLInputElement>('photo-brightness-slider'),
    brightnessValue: byId<HTMLSpanElement>('photo-brightness-value'),
    contrastSlider: byId<HTMLInputElement>('photo-contrast-slider'),
    contrastValue: byId<HTMLSpanElement>('photo-contrast-value'),
    saturationSlider: byId<HTMLInputElement>('photo-saturation-slider'),
    saturationValue: byId<HTMLSpanElement>('photo-saturation-value'),
    warmthSlider: byId<HTMLInputElement>('photo-warmth-slider'),
    warmthValue: byId<HTMLSpanElement>('photo-warmth-value'),
    sepiaSlider: byId<HTMLInputElement>('photo-sepia-slider'),
    sepiaValue: byId<HTMLSpanElement>('photo-sepia-value'),
    blurSlider: byId<HTMLInputElement>('photo-blur-slider'),
    blurValue: byId<HTMLSpanElement>('photo-blur-value'),
    rotateBtn: byId<HTMLButtonElement>('photo-rotate-btn'),
    mirrorSwitch: byId<HTMLButtonElement>('photo-mirror-switch'),
    resetBtn: byId<HTMLButtonElement>('photo-reset-btn'),
    exportDims: byId<HTMLElement>('photo-export-dims'),
    exportFmt: byId<HTMLSpanElement>('photo-export-fmt'),
    exportBtn: byId<HTMLButtonElement>('photo-export-btn'),
    notice: byId<HTMLDivElement>('photo-notice'),
  };

  // Paint crisp 16:9 sample photo into landing demo canvas once
  const dctx = dom.demoCanvas.getContext('2d', { alpha: false });
  if (dctx) drawSamplePhoto(dctx, dom.demoCanvas.width, dom.demoCanvas.height);

  const previewCtx = dom.previewCanvas.getContext('2d', { alpha: false });

  let meta: PhotoMeta | null = null;
  let settings: PhotoSettings = { ...DEFAULT_PHOTO_SETTINGS };
  let isActive = false;
  let comparing = false;
  let rafPending = false;

  function setError(text: string | null): void {
    if (!text) {
      dom.landingError.hidden = true;
      dom.landingError.textContent = '';
      return;
    }
    dom.landingError.textContent = text;
    dom.landingError.hidden = false;
  }

  function setNotice(kind: 'error' | 'ok' | null, text = ''): void {
    if (!kind || !text) {
      dom.notice.hidden = true;
      dom.notice.textContent = '';
      return;
    }
    dom.notice.className = `notice ${kind === 'error' ? 'notice-error' : 'notice-ok'}`;
    dom.notice.textContent = text;
    dom.notice.hidden = false;
  }

  function syncSegmented(control: string, activeValue: string): void {
    const group = dom.studioView.querySelector(`[data-photo-control="${control}"]`);
    if (!group) return;
    group.querySelectorAll<HTMLButtonElement>('button[data-value]').forEach((btn) => {
      const active = btn.dataset.value === activeValue;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function render(): void {
    if (!meta || !previewCtx) return;
    const { width, height, stretchFactor } = computePhotoOutputSize(meta, settings);

    // Keep live preview responsive (cap longest side to 1600px on canvas)
    const maxPreview = 1600;
    const scale = Math.max(width, height) > maxPreview ? maxPreview / Math.max(width, height) : 1;
    const pw = Math.max(2, Math.round(width * scale));
    const ph = Math.max(2, Math.round(height * scale));

    if (dom.previewCanvas.width !== pw || dom.previewCanvas.height !== ph) {
      dom.previewCanvas.width = pw;
      dom.previewCanvas.height = ph;
    }

    renderPhoto(previewCtx, meta, settings, pw, ph, comparing);

    const hasStretch = settings.fitMode === 'stretch' && Math.abs(stretchFactor - 1) > 0.02;
    dom.resChip.textContent = hasStretch
      ? `${width} × ${height} (${stretchFactor.toFixed(2)}×)`
      : `${width} × ${height}`;
    dom.exportDims.textContent = `${width} × ${height}`;
    dom.exportFmt.textContent = settings.format.toUpperCase();

    dom.stretchGroup.hidden = settings.fitMode !== 'stretch';
    dom.stretchValue.textContent = `${settings.stretchAmount}% (${stretchFactor.toFixed(2)}×)`;
    dom.stretchSlider.value = String(settings.stretchAmount);

    dom.brightnessValue.textContent = `${settings.brightness}%`;
    dom.brightnessSlider.value = String(settings.brightness);
    dom.contrastValue.textContent = `${settings.contrast}%`;
    dom.contrastSlider.value = String(settings.contrast);
    dom.saturationValue.textContent = `${settings.saturation}%`;
    dom.saturationSlider.value = String(settings.saturation);
    dom.warmthValue.textContent = settings.warmth > 0 ? `+${settings.warmth}` : String(settings.warmth);
    dom.warmthSlider.value = String(settings.warmth);
    dom.sepiaValue.textContent = `${settings.sepia}%`;
    dom.sepiaSlider.value = String(settings.sepia);
    dom.blurValue.textContent = `${settings.blur} px`;
    dom.blurSlider.value = String(settings.blur);

    dom.mirrorSwitch.setAttribute('aria-checked', String(settings.mirror));
    dom.rotateBtn.textContent = `Rotate (${settings.rotation}°)`;

    syncSegmented('aspect', settings.aspect);
    syncSegmented('fitMode', settings.fitMode);
    syncSegmented('resolution', String(settings.resolution));
    syncSegmented('format', settings.format);
  }

  function scheduleRender(): void {
    if (rafPending) return;
    rafPending = true;
    window.requestAnimationFrame(() => {
      rafPending = false;
      render();
    });
  }

  function syncVisibility(): void {
    dom.landingView.hidden = !isActive || meta !== null;
    dom.studioView.hidden = !isActive || meta === null;
  }

  function updateSetting<K extends keyof PhotoSettings>(key: K, value: PhotoSettings[K]): void {
    setNotice(null);
    const prev = settings;
    settings = { ...settings, [key]: value };
    if (key === 'fitMode' && value === 'stretch' && prev.aspect === 'original') {
      settings.aspect = '9:16';
    }
    scheduleRender();
  }

  async function loadFile(file: File): Promise<void> {
    setError(null);
    setNotice(null);
    if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(file.name)) {
      const msg = 'Unsupported image. Choose a PNG, JPEG, or WebP file.';
      if (meta) setNotice('error', msg);
      else setError(msg);
      return;
    }

    try {
      const next = await loadPhotoFile(file);
      disposePhoto(meta);
      meta = next;
      settings = { ...DEFAULT_PHOTO_SETTINGS };
      comparing = false;
      syncVisibility();
      render();
      onMetaChange(meta);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load that photo.';
      if (meta) setNotice('error', msg);
      else setError(msg);
    }
  }

  async function loadSample(): Promise<void> {
    setError(null);
    setNotice(null);
    disposePhoto(meta);
    meta = await createSamplePhoto();
    settings = { ...DEFAULT_PHOTO_SETTINGS };
    comparing = false;
    syncVisibility();
    render();
    onMetaChange(meta);
  }

  function goHome(): void {
    disposePhoto(meta);
    meta = null;
    comparing = false;
    setError(null);
    setNotice(null);
    syncVisibility();
    onMetaChange(null);
  }

  // Bind controls
  dom.chooseBtn.addEventListener('click', () => dom.fileInput.click());
  dom.demoCard.addEventListener('click', () => dom.fileInput.click());
  dom.sampleBtn.addEventListener('click', () => void loadSample());
  dom.fileInput.addEventListener('change', () => {
    const file = dom.fileInput.files?.[0];
    if (file) void loadFile(file);
    dom.fileInput.value = '';
  });

  dom.demoCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    dom.demoCard.classList.add('drag-over');
  });
  dom.demoCard.addEventListener('dragleave', () => dom.demoCard.classList.remove('drag-over'));
  dom.demoCard.addEventListener('drop', (e) => {
    e.preventDefault();
    dom.demoCard.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (file) void loadFile(file);
  });

  dom.studioView.querySelectorAll<HTMLElement>('[data-photo-control]').forEach((group) => {
    const control = group.dataset.photoControl;
    group.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-value]');
      if (!btn || btn.disabled) return;
      const val = btn.dataset.value ?? '';
      switch (control) {
        case 'aspect':
          updateSetting('aspect', val as AspectRatio);
          break;
        case 'fitMode':
          updateSetting('fitMode', val as FitMode);
          break;
        case 'resolution':
          updateSetting('resolution', val === 'full' ? 'full' : (Number(val) as PhotoResolution));
          break;
        case 'format':
          updateSetting('format', val as PhotoFormat);
          break;
      }
    });
  });

  dom.stretchSlider.addEventListener('input', () => updateSetting('stretchAmount', Number(dom.stretchSlider.value)));
  dom.brightnessSlider.addEventListener('input', () => updateSetting('brightness', Number(dom.brightnessSlider.value)));
  dom.contrastSlider.addEventListener('input', () => updateSetting('contrast', Number(dom.contrastSlider.value)));
  dom.saturationSlider.addEventListener('input', () => updateSetting('saturation', Number(dom.saturationSlider.value)));
  dom.warmthSlider.addEventListener('input', () => updateSetting('warmth', Number(dom.warmthSlider.value)));
  dom.sepiaSlider.addEventListener('input', () => updateSetting('sepia', Number(dom.sepiaSlider.value)));
  dom.blurSlider.addEventListener('input', () => updateSetting('blur', Number(dom.blurSlider.value)));

  dom.rotateBtn.addEventListener('click', () => {
    const next = ((settings.rotation + 90) % 360) as PhotoSettings['rotation'];
    updateSetting('rotation', next);
  });

  dom.mirrorSwitch.addEventListener('click', () => updateSetting('mirror', !settings.mirror));

  dom.resetBtn.addEventListener('click', () => {
    settings = { ...DEFAULT_PHOTO_SETTINGS };
    comparing = false;
    setNotice('ok', 'Edits reset.');
    render();
  });

  // Press & hold to compare original vs edited
  const startCompare = () => {
    if (!meta) return;
    comparing = true;
    dom.compareBtn.classList.add('active');
    render();
  };
  const endCompare = () => {
    if (!comparing) return;
    comparing = false;
    dom.compareBtn.classList.remove('active');
    render();
  };
  dom.compareBtn.addEventListener('pointerdown', startCompare);
  dom.compareBtn.addEventListener('pointerup', endCompare);
  dom.compareBtn.addEventListener('pointerleave', endCompare);
  dom.compareBtn.addEventListener('pointercancel', endCompare);
  dom.compareBtn.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      startCompare();
    }
  });
  dom.compareBtn.addEventListener('keyup', endCompare);

  dom.exportBtn.addEventListener('click', async () => {
    if (!meta) return;
    dom.exportBtn.disabled = true;
    setNotice(null);
    try {
      const result = await exportPhoto(meta, settings);
      triggerDownload(result.blob, result.fileName);
      const kb = result.blob.size / 1024;
      const sizeStr = kb >= 1024 ? `${(kb / 1024).toFixed(2)} MB` : `${Math.round(kb)} KB`;
      setNotice('ok', `Saved ${result.fileName} (${sizeStr}).`);
    } catch (err) {
      setNotice('error', err instanceof Error ? err.message : 'Photo export failed.');
    } finally {
      dom.exportBtn.disabled = false;
    }
  });

  return {
    setActive(active: boolean) {
      isActive = active;
      syncVisibility();
      if (isActive && meta) render();
    },
    loadFile,
    hasPhoto: () => meta !== null,
    getFileName: () => meta?.name ?? '',
    openPicker: () => dom.fileInput.click(),
    goHome,
    dispose: () => disposePhoto(meta),
  };
}
