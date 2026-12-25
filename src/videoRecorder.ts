import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

export interface VisibleStopLabelSnapshot {
  x: number;
  y: number;
  name: string;
  color: string;
}

export interface RecordingFrameSnapshot {
  mapCanvas: HTMLCanvasElement;
  mapCssWidth: number;
  mapCssHeight: number;
  isDarkTheme: boolean;
  distanceMainText: string;
  distanceSubText: string;
  visibleLabels: VisibleStopLabelSnapshot[];
}

export interface SavedRecordingResult {
  fileName: string;
  sizeMb: number;
  width: number;
  height: number;
  durationSeconds: number;
  mimeType: string;
}

const MAX_LONG_SIDE = 1920;
const MAX_SHORT_SIDE = 1080;
const RECORD_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / RECORD_FPS;
const FRAME_DURATION_US = Math.round(1_000_000 / RECORD_FPS);
const VIDEO_BITRATE_BPS = 8_000_000;
const KEYFRAME_INTERVAL_FRAMES = RECORD_FPS * 2; // Keyframe every 2 seconds for instant seeking

function toMultipleOf4(value: number): number {
  return Math.max(4, Math.round(value / 4) * 4);
}

/**
 * Computes exact Full HD output dimensions matching the current viewport's
 * orientation and aspect ratio (e.g. 1920x1080 on 16:9 desktop, 1080x1920 on
 * 9:16 phone, 884x1920 on 440x956 iPhone 16 Pro Max), rounded to multiples of 4
 * for universal H.264 / Android / WhatsApp hardware decoder compatibility.
 */
function computeTargetResolution(
  cssWidth: number,
  cssHeight: number
): { width: number; height: number } {
  const safeW = Math.max(100, cssWidth);
  const safeH = Math.max(100, cssHeight);
  const longSide = Math.max(safeW, safeH);
  const shortSide = Math.min(safeW, safeH);
  const scale = Math.min(MAX_LONG_SIDE / longSide, MAX_SHORT_SIDE / shortSide);

  return {
    width: toMultipleOf4(safeW * scale),
    height: toMultipleOf4(safeH * scale),
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function sanitizeFileBase(title: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'travel-tour-2026';
}

function triggerFileDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function pickSupportedAvcConfig(
  width: number,
  height: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }

  // H.264 Main & Baseline profiles (Level 4.0 / 4.2) with AVCC format and no B-frames
  // for universal compatibility with WhatsApp, Android Gallery, iOS, CapCut, & Premiere.
  const codecs = [
    'avc1.4d002a', // Main Profile Level 4.2
    'avc1.4d0028', // Main Profile Level 4.0
    'avc1.420028', // Baseline Profile Level 4.0
    'avc1.64002a', // High Profile Level 4.2
    'avc1.640028', // High Profile Level 4.0
  ];

  const hwModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  for (const hardwareAcceleration of hwModes) {
    for (const codec of codecs) {
      const config: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: VIDEO_BITRATE_BPS,
        framerate: RECORD_FPS,
        hardwareAcceleration,
        latencyMode: 'realtime',
        avc: { format: 'avc' },
      };
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if (support.supported) {
          return support.config ?? config;
        }
      } catch {
        // Try next codec candidate
      }
    }
  }

  return null;
}

/**
 * Records ONLY the map canvas + 3D vehicles + neon routes + place labels +
 * left-side KM HUD into a 100% standard, fast-start, CFR 30fps H.264 MP4
 * using WebCodecs (`VideoEncoder`) + `mp4-muxer`.
 *
 * Unlike raw Chrome `MediaRecorder` (which emits fragmented MP4s with broken
 * 0.04s duration headers rejected by WhatsApp and video editors), this writes
 * a proper non-fragmented MP4 with exact `mvhd`/`tkhd` duration and `moov` at
 * the start of the file.
 */
export class FullHdMapRecorder {
  private hdCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private outputWidth = MAX_LONG_SIDE;
  private outputHeight = MAX_SHORT_SIDE;

  // WebCodecs + mp4-muxer state
  private muxer: Muxer<ArrayBufferTarget> | null = null;
  private encoder: VideoEncoder | null = null;
  private encodedFrames = 0;
  private activeElapsedMs = 0;
  private lastTickTs = 0;

  // Fallback MediaRecorder state (only used on browsers without WebCodecs H.264)
  private fallbackRecorder: MediaRecorder | null = null;
  private fallbackStream: MediaStream | null = null;
  private fallbackChunks: Blob[] = [];
  private fallbackExtension: 'mp4' | 'webm' = 'webm';
  private fallbackMimeType = '';

  private rafId: number | null = null;
  private getSnapshot: (() => RecordingFrameSnapshot) | null = null;
  private state: 'idle' | 'recording' | 'paused' = 'idle';
  private titleBase = 'travel-tour-2026';

  constructor() {
    this.hdCanvas = document.createElement('canvas');
    this.hdCanvas.width = this.outputWidth;
    this.hdCanvas.height = this.outputHeight;
    const context = this.hdCanvas.getContext('2d', { alpha: false });
    if (!context) {
      throw new Error('Could not initialize 2D context for Full HD recorder.');
    }
    this.ctx = context;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';
  }

  public static isSupported(): boolean {
    const hasWebCodecs =
      typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
    const hasMediaRecorder =
      typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function';
    return hasWebCodecs || hasMediaRecorder;
  }

  public getStatus(): 'idle' | 'recording' | 'paused' {
    return this.state;
  }

  public isActive(): boolean {
    return this.state === 'recording' || this.state === 'paused';
  }

  public async start(
    title: string,
    getSnapshot: () => RecordingFrameSnapshot
  ): Promise<boolean> {
    if (!FullHdMapRecorder.isSupported()) return false;
    if (this.isActive()) return true;

    const initialSnap = getSnapshot();
    const target = computeTargetResolution(initialSnap.mapCssWidth, initialSnap.mapCssHeight);
    this.outputWidth = target.width;
    this.outputHeight = target.height;
    this.hdCanvas.width = target.width;
    this.hdCanvas.height = target.height;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';

    this.titleBase = sanitizeFileBase(title);
    this.getSnapshot = getSnapshot;
    this.encodedFrames = 0;
    this.activeElapsedMs = 0;
    this.lastTickTs = performance.now();

    // Prefer WebCodecs H.264 + mp4-muxer for 100% WhatsApp / Android / Editor compatibility
    const avcConfig = await pickSupportedAvcConfig(this.outputWidth, this.outputHeight);
    if (avcConfig) {
      const targetBuffer = new ArrayBufferTarget();
      this.muxer = new Muxer({
        target: targetBuffer,
        video: {
          codec: 'avc',
          width: this.outputWidth,
          height: this.outputHeight,
          frameRate: RECORD_FPS,
        },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });

      this.encoder = new VideoEncoder({
        output: (chunk, meta) => {
          this.muxer?.addVideoChunk(chunk, meta);
        },
        error: () => {
          // Encoder error handled safely during finalize
        },
      });
      this.encoder.configure(avcConfig);

      this.state = 'recording';
      // Draw and encode frame 0 immediately
      this.drawFrame();
      this.encodeCurrentCanvasFrame();
      this.scheduleLoop();
      return true;
    }

    // Fallback for browsers without WebCodecs H.264
    return this.startFallbackMediaRecorder();
  }

  private startFallbackMediaRecorder(): boolean {
    if (
      typeof MediaRecorder === 'undefined' ||
      typeof HTMLCanvasElement.prototype.captureStream !== 'function'
    ) {
      return false;
    }

    const candidates: Array<{ mimeType: string; extension: 'mp4' | 'webm' }> = [
      { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
      { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
      { mimeType: 'video/webm', extension: 'webm' },
    ];
    let picked: { mimeType: string; extension: 'mp4' | 'webm' } = {
      mimeType: '',
      extension: 'webm',
    };
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        picked = c;
        break;
      }
    }

    this.fallbackMimeType = picked.mimeType;
    this.fallbackExtension = picked.extension;
    this.fallbackChunks = [];

    this.drawFrame();
    this.fallbackStream = this.hdCanvas.captureStream(RECORD_FPS);
    const options: MediaRecorderOptions = { videoBitsPerSecond: VIDEO_BITRATE_BPS };
    if (this.fallbackMimeType) options.mimeType = this.fallbackMimeType;

    this.fallbackRecorder = new MediaRecorder(this.fallbackStream, options);
    this.fallbackRecorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.fallbackChunks.push(event.data);
      }
    };
    this.fallbackRecorder.start(250);
    this.state = 'recording';
    this.scheduleLoop();
    return true;
  }

  public pause(): void {
    if (this.state !== 'recording') return;
    if (this.fallbackRecorder && this.fallbackRecorder.state === 'recording') {
      this.fallbackRecorder.pause();
    }
    this.state = 'paused';
    this.stopLoop();
  }

  public resume(): void {
    if (this.state !== 'paused') return;
    if (this.fallbackRecorder && this.fallbackRecorder.state === 'paused') {
      this.fallbackRecorder.resume();
    }
    this.lastTickTs = performance.now();
    this.state = 'recording';
    this.scheduleLoop();
  }

  public cancel(): void {
    this.stopLoop();
    if (this.encoder) {
      try {
        if (this.encoder.state !== 'closed') this.encoder.close();
      } catch {
        // Ignore close errors
      }
      this.encoder = null;
    }
    this.muxer = null;

    if (this.fallbackRecorder && this.fallbackRecorder.state !== 'inactive') {
      this.fallbackRecorder.ondataavailable = null;
      this.fallbackRecorder.onstop = null;
      this.fallbackRecorder.stop();
    }
    this.cleanupFallbackStream();
    this.fallbackRecorder = null;
    this.fallbackChunks = [];

    this.getSnapshot = null;
    this.encodedFrames = 0;
    this.activeElapsedMs = 0;
    this.state = 'idle';
  }

  public async stopAndDownload(): Promise<SavedRecordingResult | null> {
    if (this.state === 'idle') return null;

    this.stopLoop();
    const wasRecording = this.state === 'recording';
    this.state = 'idle';

    // --- Path A: Standard Fast-Start MP4 via WebCodecs + mp4-muxer ---
    if (this.encoder && this.muxer) {
      const encoder = this.encoder;
      const muxer = this.muxer;
      this.encoder = null;
      this.muxer = null;

      if (wasRecording && encoder.state === 'configured') {
        this.drawFrame();
        this.encodeFrameWithEncoder(encoder);
      }

      try {
        if (encoder.state === 'configured') {
          await encoder.flush();
        }
      } finally {
        if (encoder.state !== 'closed') {
          encoder.close();
        }
      }

      muxer.finalize();
      const buffer = muxer.target.buffer;
      const totalFrames = this.encodedFrames;
      this.getSnapshot = null;
      this.encodedFrames = 0;
      this.activeElapsedMs = 0;

      if (!buffer || buffer.byteLength === 0 || totalFrames === 0) {
        return null;
      }

      const blob = new Blob([buffer], { type: 'video/mp4' });
      const fileName = this.buildFileName('mp4');
      triggerFileDownload(blob, fileName);

      return {
        fileName,
        sizeMb: Math.round((blob.size / (1024 * 1024)) * 10) / 10,
        width: this.outputWidth,
        height: this.outputHeight,
        durationSeconds: Math.round((totalFrames / RECORD_FPS) * 10) / 10,
        mimeType: 'video/mp4',
      };
    }

    // --- Path B: Fallback MediaRecorder ---
    if (this.fallbackRecorder) {
      const activeRecorder = this.fallbackRecorder;
      this.fallbackRecorder = null;

      if (wasRecording) {
        this.drawFrame();
      }

      const blob = await new Promise<Blob>((resolve) => {
        activeRecorder.onstop = () => {
          const finalMime =
            this.fallbackMimeType ||
            activeRecorder.mimeType ||
            `video/${this.fallbackExtension}`;
          resolve(new Blob(this.fallbackChunks, { type: finalMime }));
        };
        if (activeRecorder.state !== 'inactive') {
          activeRecorder.stop();
        } else {
          resolve(new Blob(this.fallbackChunks, { type: this.fallbackMimeType || 'video/webm' }));
        }
      });

      this.cleanupFallbackStream();
      this.fallbackChunks = [];
      this.getSnapshot = null;
      const durationSeconds = Math.round((this.activeElapsedMs / 1000) * 10) / 10;
      this.activeElapsedMs = 0;

      if (blob.size === 0) return null;

      const fileName = this.buildFileName(this.fallbackExtension);
      triggerFileDownload(blob, fileName);

      return {
        fileName,
        sizeMb: Math.round((blob.size / (1024 * 1024)) * 10) / 10,
        width: this.outputWidth,
        height: this.outputHeight,
        durationSeconds,
        mimeType: blob.type,
      };
    }

    return null;
  }

  private buildFileName(extension: 'mp4' | 'webm'): string {
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
      now.getDate()
    ).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    return `${this.titleBase}-${this.outputWidth}x${this.outputHeight}-${stamp}.${extension}`;
  }

  private encodeCurrentCanvasFrame(): void {
    if (!this.encoder || this.encoder.state !== 'configured') return;
    this.encodeFrameWithEncoder(this.encoder);
  }

  private encodeFrameWithEncoder(encoder: VideoEncoder): void {
    const timestamp = this.encodedFrames * FRAME_DURATION_US;
    const isKeyFrame = this.encodedFrames % KEYFRAME_INTERVAL_FRAMES === 0;
    const frame = new VideoFrame(this.hdCanvas, {
      timestamp,
      duration: FRAME_DURATION_US,
    });
    try {
      encoder.encode(frame, { keyFrame: isKeyFrame });
      this.encodedFrames++;
    } finally {
      frame.close();
    }
  }

  private scheduleLoop(): void {
    this.stopLoop();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private cleanupFallbackStream(): void {
    if (this.fallbackStream) {
      for (const track of this.fallbackStream.getTracks()) {
        track.stop();
      }
      this.fallbackStream = null;
    }
  }

  private loop = (now: number): void => {
    if (this.state !== 'recording') return;

    const dt = Math.min(120, Math.max(0, now - this.lastTickTs));
    this.lastTickTs = now;
    this.activeElapsedMs += dt;

    if (this.encoder && this.encoder.state === 'configured') {
      // Emit crisp constant-frame-rate 30fps frames synchronized to real elapsed time
      if (
        this.activeElapsedMs >= this.encodedFrames * FRAME_INTERVAL_MS &&
        this.encoder.encodeQueueSize < 8
      ) {
        this.drawFrame();
        let emittedThisTick = 0;
        while (
          this.activeElapsedMs >= this.encodedFrames * FRAME_INTERVAL_MS &&
          emittedThisTick < 3 &&
          this.encoder.encodeQueueSize < 8
        ) {
          this.encodeCurrentCanvasFrame();
          emittedThisTick++;
        }
      }
    } else if (this.fallbackRecorder) {
      this.drawFrame();
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private drawFrame(): void {
    if (!this.getSnapshot) return;
    const snap = this.getSnapshot();
    const { ctx, outputWidth, outputHeight } = this;
    const { mapCanvas, mapCssWidth, mapCssHeight, isDarkTheme } = snap;

    // 1. Fill base background
    ctx.fillStyle = isDarkTheme ? '#09131e' : '#e9eef3';
    ctx.fillRect(0, 0, outputWidth, outputHeight);

    if (mapCanvas.width <= 0 || mapCanvas.height <= 0 || mapCssWidth <= 0 || mapCssHeight <= 0) {
      return;
    }

    // 2. Draw WebGL map canvas matching the exact viewport aspect ratio cleanly
    const scale = Math.max(outputWidth / mapCanvas.width, outputHeight / mapCanvas.height);
    const drawW = mapCanvas.width * scale;
    const drawH = mapCanvas.height * scale;
    const offsetX = (outputWidth - drawW) / 2;
    const offsetY = (outputHeight - drawH) / 2;

    ctx.drawImage(mapCanvas, offsetX, offsetY, drawW, drawH);

    // Exact CSS-to-output-pixel scale so overlays match phone/desktop proportions 1:1
    const cssScaleX = drawW / mapCssWidth;
    const cssScaleY = drawH / mapCssHeight;
    const uiScale = (cssScaleX + cssScaleY) / 2;

    // 3. Draw dynamic start & destination place labels
    ctx.save();
    const labelFontPx = Math.round(11.5 * uiScale);
    const pillH = Math.round(23 * uiScale);
    const dotR = 3.5 * uiScale;
    const padLeft = 8 * uiScale;
    const dotGap = 6 * uiScale;
    const padRight = 10 * uiScale;
    const maxTextW = 180 * uiScale;

    ctx.font = `600 ${labelFontPx}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'middle';

    for (const label of snap.visibleLabels) {
      const hdX = offsetX + label.x * cssScaleX;
      const hdY = offsetY + (label.y - 10) * cssScaleY;
      if (
        hdX < -maxTextW ||
        hdX > outputWidth + maxTextW ||
        hdY < -pillH * 2 ||
        hdY > outputHeight + pillH * 2
      ) {
        continue;
      }

      const textWidth = Math.min(maxTextW, ctx.measureText(label.name).width);
      const pillW = padLeft + dotR * 2 + dotGap + textWidth + padRight;
      const pillX = hdX - pillW / 2;
      const pillY = hdY - pillH;

      ctx.save();
      ctx.shadowColor = isDarkTheme ? 'rgba(2, 6, 23, 0.52)' : 'rgba(15, 23, 42, 0.24)';
      ctx.shadowBlur = 12 * uiScale;
      ctx.shadowOffsetY = 4 * uiScale;
      drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
      ctx.fillStyle = isDarkTheme ? 'rgba(15, 23, 42, 0.84)' : 'rgba(255, 255, 255, 0.92)';
      ctx.fill();
      ctx.restore();

      drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
      ctx.lineWidth = Math.max(1, uiScale);
      ctx.strokeStyle = isDarkTheme ? 'rgba(255, 255, 255, 0.24)' : 'rgba(15, 23, 42, 0.16)';
      ctx.stroke();

      ctx.save();
      ctx.fillStyle = label.color;
      ctx.shadowColor = label.color;
      ctx.shadowBlur = 8 * uiScale;
      ctx.beginPath();
      ctx.arc(pillX + padLeft + dotR, pillY + pillH / 2, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = isDarkTheme ? '#f8fafc' : '#0f172a';
      ctx.fillText(
        label.name,
        pillX + padLeft + dotR * 2 + dotGap,
        pillY + pillH / 2 + 0.5,
        maxTextW
      );
    }
    ctx.restore();

    // 4. Draw big semi-transparent KM distance HUD proportionally to current viewport
    ctx.save();
    const isNarrow = mapCssWidth <= 480;
    const hudColor = isDarkTheme ? 'rgba(255, 255, 255, 0.44)' : 'rgba(15, 23, 42, 0.34)';
    ctx.fillStyle = hudColor;
    if (isDarkTheme) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
      ctx.shadowBlur = 20 * uiScale;
      ctx.shadowOffsetY = 3 * uiScale;
    }

    const hudCssX = isNarrow ? 18 : 32;
    const hudCssY = isNarrow ? 18 : 28;
    const valueCssPx = Math.min(84, Math.max(44, mapCssWidth * 0.062));
    const unitCssPx = Math.min(26, Math.max(16, mapCssWidth * 0.02));
    const subCssPx = 11.5;

    const hudX = offsetX + hudCssX * cssScaleX;
    const hudY = offsetY + hudCssY * cssScaleY;
    const valuePx = Math.round(valueCssPx * uiScale);
    const unitPx = Math.round(unitCssPx * uiScale);
    const subPx = Math.round(subCssPx * uiScale);

    ctx.textBaseline = 'top';
    ctx.font = `700 ${valuePx}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.fillText(snap.distanceMainText, hudX, hudY);

    const numWidth = ctx.measureText(snap.distanceMainText).width;
    ctx.font = `600 ${unitPx}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.fillText('KM', hudX + numWidth + 8 * uiScale, hudY + valuePx - unitPx - 4 * uiScale);

    ctx.font = `600 ${subPx}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.fillText(snap.distanceSubText, hudX + 3 * uiScale, hudY + valuePx + 2 * uiScale);
    ctx.restore();
  }
}
