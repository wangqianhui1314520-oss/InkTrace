import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectWatermark, videoOcr } from "./watermark";
import { visibleLabelState } from "./visible-label";

const ocr = vi.hoisted(() => ({
  createWorker: vi.fn(),
  recognize: vi.fn(),
  setParameters: vi.fn(),
  terminate: vi.fn(),
}));
vi.mock("tesseract.js", () => ({
  createWorker: ocr.createWorker,
  PSM: { SPARSE_TEXT: 11, SINGLE_LINE: 7 },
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
        getContext() {
          return { canvas: this, drawImage: vi.fn(), fillRect: vi.fn() };
        },
      }),
    });
    vi.stubGlobal("window", globalThis);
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

  describe("视频平台线索与 AI 声明分开", () => {
    const corner = { x0: 30, y0: 50, x1: 350, y1: 80 };
    const middle = { x0: 650, y0: 415, x1: 950, y1: 460 };
    const lower = { x0: 465, y0: 740, x1: 903, y1: 790 };
    const line = (text: string, bbox = corner, confidence = 88) => ({ text, confidence, bbox });

    async function read(lines: ReturnType<typeof line>[], retry?: string) {
      ocr.recognize.mockResolvedValueOnce({ data: { blocks: [{ paragraphs: [{ lines }] }] } });
      if (retry) ocr.recognize.mockResolvedValueOnce({ data: { text: retry, confidence: 85 } });
      const scan = videoOcr(new AbortController().signal);
      try {
        return await scan.read({ width: 800, height: 450 } as HTMLCanvasElement, 2.5);
      } finally {
        scan.dispose();
      }
    }

    it("仅保留固定名称，去重，不写入账号、昵称或原始行", async () => {
      const result = await read([
        line("抖 音 號：test_user"),
        line("抖音号:example123"),
        line("快手号:demo.123"),
        line("昵称样本", middle),
      ]);
      expect(result).toEqual({
        found: false, method: "ocr", frameTime: 2.5, platforms: ["抖音", "快手"],
      });
      expect(visibleLabelState(result)).toBe("notDetected");
      expect(ocr.recognize).toHaveBeenCalledOnce();
    });

    it("平台水印与独立的 AI 生成声明可以同时存在", async () => {
      const result = await read([line("小红书号：Example_Only"), line("AI 生成", middle)]);
      expect(result).toMatchObject({ text: "AI 生成", platforms: ["小红书"], confidence: 88 });
      expect(visibleLabelState(result)).toBe("detected");
    });

    it("仅账号名包含 AI-generated 时仍非 AI 声明", async () => {
      const result = await read([line("抖音号：AI-generated")]);
      expect(result).toEqual({ found: false, method: "ocr", frameTime: 2.5, platforms: ["抖音"] });
    });

    it("字幕提及平台、单句搜索提示、低分行和居中账号均非角标", async () => {
      const result = await read([
        line("抖音"), line("怎么申请快手号"), line("去抖音搜索", lower),
        line("抖音号:example", middle), line("快手号:example", corner, 50),
      ]);
      expect(result.platforms).toBeUndefined();
      expect(result.found).toBe(false);
      expect(ocr.recognize).toHaveBeenCalledOnce();
    });

    it("片尾搜索框和下方平台搜索引导必须互相印证", async () => {
      const result = await read([line("搜索", middle), line("上抖音搜索更多", lower)]);
      expect(result.platforms).toEqual(["抖音"]);
      expect(result.text).toBeUndefined();
      expect(ocr.recognize).toHaveBeenCalledOnce();
    });

    it("数字只触发一次复核，复核后恢复原 OCR 模式，未读出平台就不报告", async () => {
      const result = await read([line("5555555"), line("第二行:666666")], "电话:5555555");
      expect(result.platforms).toBeUndefined();
      expect(ocr.recognize).toHaveBeenCalledTimes(2);
      expect(ocr.setParameters).toHaveBeenLastCalledWith({ tessedit_pageseg_mode: 11 });
    });

    it("角落二读仍需明确平台与账号格式，且不返回私有号码", async () => {
      const result = await read([line("5555555")], "抖音号：5555555");
      expect(result).toEqual({ found: false, method: "ocr", frameTime: 2.5, platforms: ["抖音"] });
    });
  });
});
