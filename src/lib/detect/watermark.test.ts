import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectWatermark } from "./watermark";

const ocr = vi.hoisted(() => ({
  createWorker: vi.fn(),
  recognize: vi.fn(),
  setParameters: vi.fn(),
  terminate: vi.fn(),
}));
vi.mock("tesseract.js", () => ({
  createWorker: ocr.createWorker,
  PSM: { SPARSE_TEXT: 11 },
}));

describe("浏览器 OCR 失败边界", () => {
  const file = new File(["test"], "image.png", { type: "image/png" });

  beforeEach(() => {
    vi.resetAllMocks();
    ocr.createWorker.mockResolvedValue({
      recognize: ocr.recognize,
      setParameters: ocr.setParameters,
      terminate: ocr.terminate,
    });
    ocr.setParameters.mockResolvedValue({});
    ocr.terminate.mockResolvedValue({});
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 800;
        naturalHeight = 450;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: vi.fn() }),
      }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("只有完成识别的明确声明才返回命中，结束后释放资源", async () => {
    ocr.recognize.mockResolvedValue({
      data: {
        blocks: [
          {
            paragraphs: [{ lines: [{ text: "AI-generated", confidence: 95 }] }],
          },
        ],
      },
    });
    expect(await detectWatermark(file)).toEqual({
      found: true,
      method: "ocr",
      text: "AI-generated",
      confidence: 95,
    });
    expect(ocr.terminate).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });

  it("正常识别但无声明时返回未检出，不标为错误", async () => {
    ocr.recognize.mockResolvedValue({ data: { blocks: [] } });
    expect(await detectWatermark(file)).toEqual({
      found: false,
      method: "ocr",
    });
  });

  it("模型初始化回调失败立即返回受限结果，不等待悬挂的初始化 promise", async () => {
    ocr.createWorker.mockImplementation((_, __, options) => {
      options.errorHandler(new Error("model unavailable"));
      return new Promise(() => {});
    });
    expect(await detectWatermark(file)).toEqual({
      found: false,
      method: "ocr",
      error: true,
    });
    expect(ocr.recognize).not.toHaveBeenCalled();
  });

  it("OCR 执行失败不能冒充已完成扫描", async () => {
    ocr.recognize.mockRejectedValue(new Error("recognition failed"));
    expect(await detectWatermark(file)).toEqual({
      found: false,
      method: "ocr",
      error: true,
    });
    expect(ocr.terminate).toHaveBeenCalledOnce();
  });

  it("超时返回受限结果并终止识别", async () => {
    vi.useFakeTimers();
    ocr.recognize.mockImplementation(() => new Promise(() => {}));
    const pending = detectWatermark(file);
    await vi.advanceTimersByTimeAsync(60000);
    expect(await pending).toEqual({
      found: false,
      method: "ocr",
      error: true,
    });
    expect(ocr.terminate).toHaveBeenCalledOnce();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });
});
