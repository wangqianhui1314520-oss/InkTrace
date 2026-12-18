/** 浏览器本地 OCR：读取明确的 AI 生成声明，不以边缘密度推断水印。 */
// Modified for InkTrace: re-read high-contrast corner captions after a full-frame miss.
import { scanCorners } from "../corners";
import type { Worker } from "tesseract.js";
import type { WatermarkResult } from "./types";
import { findVisibleAiLabel } from "./visible-label";
import { accountPlatform, scanPlatforms } from "./platforms";
import { lostContext, paddlePass } from "./paddle";

const SCAN_TIMEOUT = 60000;

async function createOcrWorker(): Promise<Worker> {
  const { createWorker, PSM } = await import("tesseract.js");
  // 模型初始化的错误回调未必使库的 createWorker promise 拒绝；显式接入失败路径。
  let rejectInitialization: (error: unknown) => void;
  const initializationError = new Promise<never>((_, reject) => {
    rejectInitialization = reject;
  });
  const worker = await Promise.race([
    createWorker(["eng", "chi_sim"], 1, {
      workerPath: "/ocr/worker.min.js",
      corePath: "/ocr/core",
      langPath: "/ocr/lang",
      cachePath: "labelcheck-ocr-v1",
      workerBlobURL: false,
      errorHandler: (error: unknown) => rejectInitialization(error),
    }),
    initializationError,
  ]);
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    return worker;
  } catch (error) {
    await worker.terminate();
    throw error;
  }
}

async function scanFrame(
  worker: Worker,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  paddle: ReturnType<typeof paddlePass>,
  deadline: number,
  video = false,
): Promise<WatermarkResult> {
  if (!srcW || !srcH) throw new Error("empty frame");
  // 小图放大以保留小字，大图限制尺寸以控制手机内存与 OCR 时长。
  const scale = Math.min(2, 2400 / Math.max(srcW, srcH));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(srcW * scale);
  canvas.height = Math.round(srcH * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const { data } = await worker.recognize(canvas, {}, { blocks: true, text: true });
  const lines = (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) => paragraph.lines),
  );
  // A handle that looks like a declaration is still an account, not a claim.
  // Never crop a declaration or drop its surrounding qualifiers.
  const full = findVisibleAiLabel(lines.filter((l) => !accountPlatform(l.text)));
  let first = full;
  if (!full.found) {
    // A corner crop must not remove surrounding account or negation text.
    // Reject only the affected panel and keep checking the other corners.
    const corner = await scanCorners(worker, context, (text, strip) => {
      if (accountPlatform(text)) return false;
      return !lines.some((line) => {
        if (!lostContext(text, line)) return false;
        if (!line.bbox) return true;
        const { x0, y0, x1, y1 } = line.bbox;
        return x1 > strip.left && x0 < strip.right && y1 > strip.top && y0 < strip.bottom;
      });
    });
    if (corner) first = corner;
  }
  let platforms: string[] = [];
  if (video && lines.length) {
    // Supplemental provenance hints must not change an AI verdict.
    platforms = await scanPlatforms(worker, context, lines).catch(() => []);
  }
  const result = await paddle.review(context, first, deadline, lines);
  return platforms.length ? { ...result, platforms } : result;
}

export function detectWatermark(file: File): Promise<WatermarkResult> {
  return new Promise((resolve) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    const paddle = paddlePass();
    const deadline = Date.now() + SCAN_TIMEOUT;
    let worker: Worker | undefined;
    let settled = false;
    const finish = (result: WatermarkResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      URL.revokeObjectURL(url);
      image.onload = image.onerror = null;
      paddle.dispose();
      if (worker) void worker.terminate();
      resolve(result);
    };
    const guard = setTimeout(
      () => finish({ found: false, method: "ocr", error: true }),
      SCAN_TIMEOUT,
    );
    image.onerror = () => finish({ found: false, method: "ocr", error: true });
    image.onload = () => {
      void (async () => {
        try {
          worker = await createOcrWorker();
          if (settled) {
            void worker.terminate();
            return;
          }
          finish(await scanFrame(worker, image, image.naturalWidth, image.naturalHeight, paddle, deadline));
        } catch {
          finish({ found: false, method: "ocr", error: true });
        }
      })();
    };
    image.src = url;
  });
}

/** InkTrace 0.2: reuse one worker for every sampled video frame, including corner OCR.
 * A timeout/worker failure is evidence of a limited scan, not a negative frame. */
export function videoOcr(signal: AbortSignal) {
  const paddle = paddlePass();
  let worker: Worker | undefined;
  let closed = false;
  let interrupt: (() => void) | undefined;
  function dispose() {
    closed = true;
    signal.removeEventListener("abort", dispose);
    paddle.dispose();
    interrupt?.();
    if (worker) void worker.terminate();
    worker = undefined;
  }
  signal.addEventListener("abort", dispose, { once: true });
  async function read(video: HTMLVideoElement | HTMLCanvasElement, time: number): Promise<WatermarkResult> {
    signal.throwIfAborted();
    const failure: WatermarkResult = {
      found: false,
      error: true,
      method: "ocr",
      frameTime: time,
    };
    if (closed) return failure;
    const deadline = Date.now() + SCAN_TIMEOUT;
    let guard: number | undefined;
    try {
      const timedOut = new Promise<never>((_, reject) => {
        interrupt = () => reject(new Error("OCR interrupted"));
        guard = window.setTimeout(interrupt, SCAN_TIMEOUT);
      });
      if (!worker)
        worker = await Promise.race([
          createOcrWorker().then((w) => {
            if (closed) void w.terminate();
            return w;
          }),
          timedOut,
        ]);
      const result = await Promise.race([
        scanFrame(
          worker,
          video,
          "videoWidth" in video ? video.videoWidth : video.width,
          "videoHeight" in video ? video.videoHeight : video.height,
          paddle,
          deadline,
          true,
        ),
        timedOut,
      ]);
      return { ...result, frameTime: time };
    } catch {
      dispose();
      signal.throwIfAborted();
      return failure;
    } finally {
      clearTimeout(guard);
      interrupt = undefined;
    }
  }
  return { read, dispose };
}
