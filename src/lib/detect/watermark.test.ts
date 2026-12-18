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

  describe("本地 PP-OCRv5 复读", () => {
    const post = vi.fn();
    const stop = vi.fn();
    let panel = false;
    const block = (text: string, confidence: number) => ({
      data: { blocks: [{ paragraphs: [{ lines: [{ text, confidence }] }] }] },
    });

    beforeEach(() => {
      panel = false;
      // A transparent pixel makes the existing corner pass decline the fake panel.
      vi.stubGlobal("document", {
        createElement: () => ({
          getContext() {
            return {
              canvas: this,
              drawImage: vi.fn(),
              fillRect: vi.fn(),
              measureText: () => ({ width: 140 }),
              getImageData(x: number, y: number, w: number, h: number) {
                if (!panel || x < 1200 || y < 700) return { data: new Uint8ClampedArray(4) };
                const data = new Uint8ClampedArray(w * h * 4);
                for (let i = 3; i < data.length; i += 4) data[i] = 255;
                for (let row = 10; row < 30; row++)
                  data.fill(255, (row * w + 12) * 4, (row * w + 95) * 4);
                return { data };
              },
            };
          },
        }),
      });
      vi.stubGlobal("Worker", class {
        onmessage?: (event: { data: unknown }) => void;
        terminate = stop;
        postMessage() {
          const data = post();
          if (data !== undefined) queueMicrotask(() => this.onmessage?.({ data }));
        }
      });
      ocr.recognize.mockResolvedValue({ data: { blocks: [] } });
    });

    it("低分首读由独立的高分整行声明补回；强首读不重复推理", async () => {
      ocr.recognize.mockResolvedValueOnce(block("AI生成", 49));
      post.mockReturnValue([{ text: "本视频由人工智能生成", confidence: 96.2 }]);
      expect(await detectWatermark(file)).toEqual({
        method: "ocr", found: true, paddle: "hit", text: "本视频由人工智能生成", confidence: 96,
      });
      ocr.recognize.mockResolvedValueOnce(block("AI生成", 95));
      expect(await detectWatermark(file)).toEqual({
        method: "ocr", found: true, text: "AI生成", confidence: 95,
      });
      expect(post).toHaveBeenCalledOnce();
      expect(stop).toHaveBeenCalledOnce();
    });

    it("复读仍过滤账号、低分、否定和讨论内容；不保留无关行", async () => {
      post.mockReturnValue([
        { text: "抖音号：AI-generated", confidence: 99 },
        { text: "AI-generated", confidence: 69.9 },
        { text: "非AI生成", confidence: 95 },
        { text: "AI生成教程", confidence: 99 },
      ]);
      expect(await detectWatermark(file)).toEqual({ method: "ocr", found: false, paddle: "checked" });
    });

    it.each([94, 43])("同一行复读不覆盖完整否定句，原行分数 %i", async (confidence) => {
      const line = { text: "Not AI-generated", confidence, bbox: { y0: 10, y1: 50 } };
      ocr.recognize.mockResolvedValue({ data: { blocks: [{ paragraphs: [{ lines: [line] }] }] } });
      post.mockReturnValueOnce([{ text: "Al-generated", confidence: 99, centerY: 30 }]);
      expect(await detectWatermark(file)).toEqual({ method: "ocr", found: false, paddle: "checked" });
      post.mockReturnValueOnce([{ text: "Al-generated", confidence: 99, centerY: 360 }]);
      expect(await detectWatermark(file)).toMatchObject({ found: true, paddle: "hit" });
    });

    it.each([
      ["非AI生成", "AI生成", false],
      ["Not AI-generated", "Al-generated", false],
      ["抖音号：AI-generated", "AI-generated", false],
      ["普通文字", "抖音号：AI-generated", false],
      ["非AI生成", "AI-generated", true],
      ["本作品由AI生成", "AI生成", true],
    ] as const)("裁角保留原行限定：%s → %s", async (original, crop, found) => {
      panel = true;
      const line = { text: original, confidence: 42, bbox: { x0: 1280, x1: 1560, y0: 798, y1: 856 } };
      ocr.recognize.mockResolvedValueOnce({ data: { blocks: [{ paragraphs: [{ lines: [line] }] }] } });
      ocr.recognize.mockResolvedValueOnce(block(crop, 99));
      post.mockReturnValue([]);
      expect((await detectWatermark(file)).found).toBe(found);
      expect(ocr.recognize).toHaveBeenCalledTimes(2);
    });

    it("左下否定句不覆盖右下角独立的同词肯定声明", async () => {
      panel = true;
      const line = { text: "非AI生成", confidence: 51, bbox: { x0: 20, x1: 244, y0: 798, y1: 856 } };
      ocr.recognize.mockResolvedValueOnce({ data: { blocks: [{ paragraphs: [{ lines: [line] }] }] } });
      ocr.recognize.mockResolvedValueOnce(block("AI生成", 99));
      expect(await detectWatermark(file)).toMatchObject({ found: true, text: "AI生成" });
    });

    it("复读加载失败或卡住时，保留已成功的首读并终止复读线程", async () => {
      post.mockReturnValueOnce(null);
      expect(await detectWatermark(file)).toEqual({ method: "ocr", found: false, paddle: "unavailable" });
      vi.useFakeTimers();
      ocr.recognize.mockResolvedValueOnce(block("AI生成", 80));
      const pending = detectWatermark(file);
      await vi.advanceTimersByTimeAsync(12000);
      expect(await pending).toEqual({
        method: "ocr", found: true, paddle: "unavailable", text: "AI生成", confidence: 80,
      });
      expect(stop).toHaveBeenCalledTimes(2);
    });

    it("视频在同一线程复读最多三帧，保留时间戳并在结束时释放", async () => {
      post.mockReturnValue([]);
      const scan = videoOcr(new AbortController().signal);
      const canvas = { width: 800, height: 450 } as HTMLCanvasElement;
      for (const time of [1, 2, 3])
        expect(await scan.read(canvas, time)).toMatchObject({ frameTime: time, paddle: "checked" });
      expect((await scan.read(canvas, 4)).paddle).toBeUndefined();
      scan.dispose();
      expect(post).toHaveBeenCalledTimes(3);
      expect(stop).toHaveBeenCalledOnce();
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
