import { describe, expect, it } from "vitest";
import { buildReport, judge, reassessVisibleReport } from "./verdict";
import {
  ref,
  type FileAnalysis,
  type Jurisdiction,
  type StoredReport,
} from "./types";

function base(overrides: Partial<FileAnalysis> = {}): FileAnalysis {
  return {
    name: "x.png",
    size: 100,
    type: "image/png",
    mtimeMs: 0,
    fmt: "PNG",
    fmtRaw: "",
    meta: [],
    chunks: [],
    c2pa: false,
    c2paKind: null,
    dst: null,
    xmp: false,
    pngTexts: [],
    implicit: [],
    aiHints: [],
    fnameHint: false,
    ...overrides,
  };
}

function levelOf(v: ReturnType<typeof judge>, j: Jurisdiction) {
  return v.byJurisdiction.find((x) => x.jurisdiction === j)?.level;
}

describe("judge · 总体分级（中国驱动）", () => {
  it("无任何隐式标识 → fail", () => {
    const v = judge(base(), { found: false });
    expect(v.level).toBe("fail");
    expect(v.titleKey).toBe("verdict.labelCheck.fail.title");
    expect(v.checks.find((c) => c.key === "CN_IMPLICIT")?.detail.key).toBe(
      "checks.CN_IMPLICIT.detail.failNone",
    );
  });

  it("有普通元数据但无 AI 指向 → CN_IMPLICIT failWithMeta，总体仍 fail", () => {
    const v = judge(base({ meta: [{ field: "Model", value: "X1" }] }), {
      found: false,
    });
    expect(v.level).toBe("fail");
    expect(v.checks.find((c) => c.key === "CN_IMPLICIT")?.detail.key).toBe(
      "checks.CN_IMPLICIT.detail.failWithMeta",
    );
  });

  it("有隐式信号且自动识别到显式声明 → 总体与中国分项一致", () => {
    const v = judge(
      base({ xmp: true, implicit: [ref("detect.implicit.creatorTool")] }),
      {
        found: true,
        method: "ocr",
        text: "AI-generated",
        confidence: 95,
        zone: "corner",
        density: "0.21",
      },
    );
    expect(v.level).toBe("pass");
    expect(v.titleKey).toBe("verdict.labelCheck.pass.title");
    expect(v.level).toBe(levelOf(v, "CN"));
    expect(v.checks.find((c) => c.key === "CN_EXPLICIT")?.state).toBe("pass");
  });

  it("C2PA + 来源签名 → pass", () => {
    const v = judge(
      base({ c2pa: true, c2paKind: "pngCaBX", aiHints: ["OpenAI"] }),
      {
        found: true,
        method: "ocr",
        text: "AI-generated",
        confidence: 95,
        zone: "bottom",
        density: "0.30",
      },
    );
    expect(v.level).toBe("pass");
    expect(v.aiPositive).toBe(true);
  });

  it("默认 AI 检查：采集类 C2PA 声明不免检，也不算 AI 隐式标识", () => {
    const v = judge(
      base({ c2pa: true, c2paKind: "jpegJumbf", dst: "digitalCaptured" }),
      { found: false, method: "ocr" },
    );
    expect(v.assumedAi).toBe(true);
    expect(v.captured).toBeUndefined();
    expect(v.aiPositive).toBe(false);
    expect(v.level).toBe("fail");
    for (const j of v.byJurisdiction) expect(j.level).toBe("fail");
    expect(v.checks.find((c) => c.key === "CN_IMPLICIT")?.detail.key).toBe(
      "checks.CN_IMPLICIT.detail.captureClaim",
    );
    expect(v.checks.find((c) => c.key === "TRACE")?.detail.key).toBe(
      "checks.TRACE.detail.captureClaim",
    );
  });

  it("C2PA 声明 AI 类 dst（trainedAlgorithmicMedia）→ 不算 captured，走原 AI 判定", () => {
    const v = judge(
      base({
        c2pa: true,
        c2paKind: "jpegJumbf",
        dst: "trainedAlgorithmicMedia",
        aiHints: ["C2PA trainedAlgorithmicMedia"],
      }),
      {
        found: true,
        method: "ocr",
        text: "AI-generated",
        confidence: 95,
        zone: "corner",
        density: "0.30",
      },
    );
    expect(v.captured).toBeUndefined();
    expect(v.aiPositive).toBe(true);
    expect(v.level).toBe("pass");
    expect(v.titleKey).toBe("verdict.labelCheck.pass.title");
  });

  it("采集类 dst 但同时检出 AI 工具签名 → AI 优先，不算 captured", () => {
    const v = judge(
      base({
        c2pa: true,
        c2paKind: "jpegJumbf",
        dst: "digitalCaptured",
        aiHints: ["Midjourney"],
      }),
      null,
    );
    expect(v.captured).toBeUndefined();
    expect(v.aiPositive).toBe(true);
  });
});

describe("judge · 法域独立判定", () => {
  it("全空文件 → 三地全部 fail", () => {
    const v = judge(base(), null);
    expect(levelOf(v, "CN")).toBe("fail");
    expect(levelOf(v, "EU")).toBe("fail");
    expect(levelOf(v, "US")).toBe("fail");
  });

  it("隐式标识 + 可见水印（无 C2PA）→ CN/EU pass，US warn", () => {
    const v = judge(
      base({ xmp: true, implicit: [ref("detect.implicit.creatorTool")] }),
      {
        found: true,
        method: "ocr",
        text: "AI-generated",
        confidence: 95,
        zone: "corner",
        density: "0.21",
      },
    );
    expect(levelOf(v, "CN")).toBe("pass");
    expect(levelOf(v, "EU")).toBe("pass");
    expect(levelOf(v, "US")).toBe("warn");
  });

  it("C2PA + 可见水印 → 三地全部 pass（C2PA 同时计入隐式信号）", () => {
    const v = judge(base({ c2pa: true, c2paKind: "jpegJumbf" }), {
      found: true,
      method: "ocr",
      text: "AI-generated",
      confidence: 95,
      zone: "corner",
      density: "0.30",
    });
    expect(levelOf(v, "CN")).toBe("pass");
    expect(levelOf(v, "EU")).toBe("pass");
    expect(levelOf(v, "US")).toBe("pass");
  });

  it("隐式标识但无可见水印 → CN warn", () => {
    const v = judge(
      base({ xmp: true, implicit: [ref("detect.implicit.creatorTool")] }),
      { found: false },
    );
    expect(levelOf(v, "CN")).toBe("warn");
    expect(levelOf(v, "EU")).toBe("warn");
  });
});

describe("judge · 单项规则", () => {
  it("不能凭伪造或不完整的 OCR found 标志使可见项通过", () => {
    const v = judge(base({ c2pa: true }), {
      found: true,
      method: "ocr",
      text: "OpenAI",
      confidence: 99,
    });
    for (const key of ["CN_EXPLICIT", "EU_VISIBLE", "US_VISIBLE"])
      expect(v.checks.find((c) => c.key === key)?.state).toBe("warn");
    expect(v.level).toBe("warn");
  });
  it("自动识别未检出声明：中国显式项失败，总体不会由 C2PA 掩盖", () => {
    const v = judge(base({ c2pa: true, aiHints: ["OpenAI"] }), {
      found: false,
      method: "ocr",
    });
    expect(v.assumedAi).toBe(true);
    expect(v.level).toBe("fail");
    expect(v.level).toBe(levelOf(v, "CN"));
    expect(v.checks.find((c) => c.key === "CN_EXPLICIT")?.state).toBe("fail");
    expect(v.checks.find((c) => c.key === "CN_EXPLICIT")?.detail.key).toBe(
      "checks.CN_EXPLICIT.detail.notDetectedImg",
    );
  });

  it("OCR 失败不当作声明缺失，即使携带 found 也不通过", () => {
    const v = judge(base({ c2pa: true }), {
      found: true,
      method: "ocr",
      error: true,
    });
    expect(v.level).toBe("warn");
    expect(v.checks.find((c) => c.key === "CN_EXPLICIT")?.state).toBe("warn");
  });

  it.each([
    { found: false, candidate: true, zone: "corner" as const, density: "0.43" },
    { found: true, zone: "corner" as const, density: "0.43" },
  ])("像素候选及旧版命中都不使显式项通过：%j", (wm) => {
    const v = judge(base({ c2pa: true, aiHints: ["OpenAI"] }), wm);
    for (const key of ["CN_EXPLICIT", "EU_VISIBLE", "US_VISIBLE"]) {
      const check = v.checks.find((c) => c.key === key);
      expect(check?.state).toBe("warn");
      expect(check?.detail.key).toBe(`checks.${key}.detail.notScanned`);
    }
    expect(v.level).toBe("warn");
    expect(v.level).toBe(levelOf(v, "CN"));
    expect(v.byJurisdiction.every((j) => j.level === "warn")).toBe(true);
  });

  it("默认按 AIGC 检查，不把纹理候选当作 AI 来源信号", () => {
    const v = judge(base(), { found: false, candidate: true });
    expect(v.aiPositive).toBe(false);
    expect(v.captured).toBeUndefined();
    expect(v.level).toBe("fail");
    expect(v.checks.find((c) => c.key === "CN_EXPLICIT")?.state).toBe("warn");
  });

  it("扫描失败不冒充未检出标识", () => {
    const v = judge(base(), { found: false, error: true });
    for (const key of ["CN_EXPLICIT", "EU_VISIBLE", "US_VISIBLE"]) {
      expect(v.checks.find((c) => c.key === key)?.detail.key).toBe(
        `checks.${key}.detail.scanError`,
      );
    }
  });

  it("C2PA 和 AI 签名不能替代显式声明确认", () => {
    const v = judge(base({ c2pa: true, aiHints: ["OpenAI"] }), {
      found: false,
    });
    expect(v.level).toBe("warn");
    expect(v.level).toBe(levelOf(v, "CN"));
  });

  it("EU_MACHINE_READABLE：C2PA → foundC2pa（嵌套凭证详情）；仅元数据 → foundMeta；全缺 → fail + fix", () => {
    const withC2pa = judge(base({ c2pa: true, c2paKind: "pngCaBX" }), null);
    const eu = withC2pa.checks.find((c) => c.key === "EU_MACHINE_READABLE");
    expect(eu?.state).toBe("pass");
    expect(eu?.detail.key).toBe("checks.EU_MACHINE_READABLE.detail.foundC2pa");
    expect(eu?.requirement.key).toBe("checks.EU_MACHINE_READABLE.requirement");

    const metaOnly = judge(
      base({ xmp: true, implicit: [ref("detect.implicit.iptcExt")] }),
      null,
    );
    const eu2 = metaOnly.checks.find((c) => c.key === "EU_MACHINE_READABLE");
    expect(eu2?.state).toBe("pass");
    expect(eu2?.detail.key).toBe("checks.EU_MACHINE_READABLE.detail.foundMeta");

    const none = judge(base(), null);
    const eu3 = none.checks.find((c) => c.key === "EU_MACHINE_READABLE");
    expect(eu3?.state).toBe("fail");
    expect(eu3?.fix).toBeDefined();
  });

  it("US_LATENT：C2PA → pass；仅隐式元数据 → warn（metaOnly）；全缺 → fail", () => {
    const withC2pa = judge(base({ c2pa: true, c2paKind: "mp4Uuid" }), null);
    expect(withC2pa.checks.find((c) => c.key === "US_LATENT")?.state).toBe(
      "pass",
    );

    const metaOnly = judge(
      base({ xmp: true, implicit: [ref("detect.implicit.iptcExt")] }),
      null,
    );
    const us = metaOnly.checks.find((c) => c.key === "US_LATENT");
    expect(us?.state).toBe("warn");
    expect(us?.detail.key).toBe("checks.US_LATENT.detail.metaOnly");

    expect(
      judge(base(), null).checks.find((c) => c.key === "US_LATENT")?.state,
    ).toBe("fail");
  });

  it("可见披露：EU/US 两项均随水印扫描结果走", () => {
    const withWm = judge(base(), {
      found: true,
      method: "ocr",
      text: "AI-generated",
      confidence: 95,
      zone: "bottom",
      density: "0.3",
    });
    expect(withWm.checks.find((c) => c.key === "EU_VISIBLE")?.state).toBe(
      "pass",
    );
    expect(withWm.checks.find((c) => c.key === "US_VISIBLE")?.state).toBe(
      "pass",
    );

    const noWm = judge(base(), { found: false });
    expect(noWm.checks.find((c) => c.key === "EU_VISIBLE")?.state).toBe("warn");
    expect(noWm.checks.find((c) => c.key === "US_VISIBLE")?.state).toBe("warn");
  });

  it("显式标识：视频格式走视频文案", () => {
    const v = judge(base({ fmt: "MP4" }), null);
    expect(v.checks.find((c) => c.key === "CN_EXPLICIT")?.detail.key).toBe(
      "checks.CN_EXPLICIT.detail.notScanned",
    );
  });

  it("显式标识：音频格式明确报告内容识别尚不支持", () => {
    const v = judge(base({ fmt: "MP3" }), null);
    expect(v.checks.find((c) => c.key === "CN_EXPLICIT")?.detail.key).toBe(
      "checks.CN_EXPLICIT.detail.unsupportedAudio",
    );
  });

  it("TRACE 为辅助项：jurisdictions 为空，仅文件名 hint → fnameHint 文案", () => {
    const v = judge(base({ fnameHint: true }), null);
    const trace = v.checks.find((c) => c.key === "TRACE");
    expect(trace?.jurisdictions).toEqual([]);
    expect(trace?.detail.key).toBe("checks.TRACE.detail.fnameHint");
    expect(trace?.generators).toBeUndefined();
    expect(v.aiPositive).toBe(false);
  });

  it("TRACE 识别出生成方 → generators 结构化输出 + identified 文案", () => {
    const v = judge(base({ aiHints: ["OpenAI", "OpenAI GPT-4o"] }), null);
    const trace = v.checks.find((c) => c.key === "TRACE");
    expect(trace?.generators).toEqual(["OpenAI", "OpenAI GPT-4o"]);
    expect(trace?.detail.key).toBe("checks.TRACE.detail.identified");
    expect(trace?.detail.values?.generator).toEqual([
      "OpenAI",
      "OpenAI GPT-4o",
    ]);
    expect(trace?.state).toBe("pass");
  });

  it("每项检查都带 requirement 条文引用", () => {
    const v = judge(base(), null);
    for (const c of v.checks) {
      expect(c.requirement.key).toBe(`checks.${c.key}.requirement`);
    }
  });
});

describe("旧报告可见项重校验", () => {
  it("旧版扁平 EXPLICIT 项也移除密度误判，并保留扁平兼容路径", () => {
    const source = base({ c2pa: true });
    const report = buildReport(
      source,
      judge(source, null),
      { found: true, density: "0.43" },
      "LabelCheck",
      "V2.0",
    );
    const legacy = JSON.parse(
      JSON.stringify({
        ...report,
        verdict: {
          ...report.verdict,
          level: "pass",
          byJurisdiction: undefined,
          checks: [
            {
              ...report.verdict.checks[1],
              key: "EXPLICIT",
              state: "pass",
              detail: ref("checks.EXPLICIT.detail.found"),
            },
          ],
        },
      }),
    ) as StoredReport;
    const updated = reassessVisibleReport(legacy);
    expect(updated.verdict.byJurisdiction).toBeUndefined();
    expect(updated.verdict.checks[0].key).toBe("EXPLICIT");
    expect(updated.verdict.checks[0].state).toBe("warn");
    expect(updated.verdict.checks[0].detail.key).toBe(
      "checks.CN_EXPLICIT.detail.notScanned",
    );
    expect(updated.verdict.level).toBe("warn");
  });
  it("密度误判不能在报告展示与下载中继续沿用，来源信息保持保留", () => {
    const source = base({ c2pa: true, aiHints: ["OpenAI"] });
    const report = buildReport(
      source,
      judge(source, {
        found: true,
        method: "ocr",
        text: "AI-generated",
        confidence: 95,
      }),
      { found: true, zone: "corner", density: "0.43" },
      "LabelCheck",
      "V2.1",
    );
    for (const check of report.verdict.checks)
      if (["CN_EXPLICIT", "EU_VISIBLE", "US_VISIBLE"].includes(check.key))
        check.detail = ref(`checks.${check.key}.detail.found`);
    const updated = reassessVisibleReport(report);
    for (const key of ["CN_EXPLICIT", "EU_VISIBLE", "US_VISIBLE"]) {
      const check = updated.verdict.checks.find((c) => c.key === key);
      expect(check?.state).toBe("warn");
      expect(check?.detail.key).toBe(`checks.${key}.detail.notScanned`);
    }
    expect(updated.verdict.level).toBe("warn");
    expect(
      updated.verdict.byJurisdiction.every((j) => j.level === "warn"),
    ).toBe(true);
    expect(updated.aiHints).toEqual(["OpenAI"]);
    expect(updated.c2pa).toBe(true);
    expect(
      report.verdict.checks.find((c) => c.key === "EU_VISIBLE")?.state,
    ).toBe("pass");
  });

  it("有效的 OCR 报告保持判定，不因重校验改变来源或可见项", () => {
    const source = base({ c2pa: true, aiHints: ["OpenAI"] });
    const wm = {
      found: true,
      method: "ocr" as const,
      text: "AI-generated",
      confidence: 95,
    };
    const report = buildReport(
      source,
      judge(source, wm),
      wm,
      "LabelCheck",
      "V2.3",
    );
    expect(reassessVisibleReport(report)).toEqual(report);
  });
});
