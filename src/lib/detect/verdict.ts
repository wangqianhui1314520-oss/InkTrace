/**
 * 三地法规逐项判定：中国《标识办法》+ GB 45438-2025、欧盟 AI Act Art. 50、
 * 加州 SB 942。每项标注所属法域与条文引用，各法域独立出级别；
 * 总体级别仍由中国判定驱动（国内优先）。纯函数，文案全部以 MsgRef 输出。
 */

import { implicitToSignalRefs, isAiDst } from "./formats";
import { visibleLabelState } from "./visible-label";
import {
  ref,
  type FileAnalysis,
  type FileFormat,
  type JurisdictionVerdict,
  type SeverityLevel,
  type StoredReport,
  type Verdict,
  type VerdictCheck,
  type WatermarkResult,
} from "./types";

export function judge(r: FileAnalysis, wm: WatermarkResult | null): Verdict {
  const checks: VerdictCheck[] = [];
  // 默认按 AI 内容检查；C2PA 的采集类声明仅记录，不让文件免检。
  const captureClaim =
    r.c2pa && r.dst != null && !isAiDst(r.dst) && r.aiHints.length === 0;
  const visibleState = visibleLabelState(wm);
  const wmFound = visibleState === "detected";
  const wmScanned = wmFound || visibleState === "notDetected";
  const visibleChecks = makeVisibleChecks(r.fmt, wm);
  const signals = implicitToSignalRefs(r);
  const hasImplicit = signals.length > 0;
  const aiPositive = isAiDst(r.dst) || r.aiHints.length > 0;
  const aiC2pa = r.c2pa && !captureClaim;

  // ── 中国 · 《标识办法》+ GB 45438-2025 ─────────────────────────────
  checks.push({
    key: "CN_IMPLICIT",
    jurisdictions: ["CN"],
    requirement: ref("checks.CN_IMPLICIT.requirement"),
    state: hasImplicit ? "pass" : "fail",
    detail: captureClaim
      ? ref("checks.CN_IMPLICIT.detail.captureClaim", { dst: r.dst ?? "" })
      : hasImplicit
        ? ref("checks.CN_IMPLICIT.detail.found", { signals })
        : r.meta.length > 0 || r.xmp
          ? ref("checks.CN_IMPLICIT.detail.failWithMeta")
          : ref("checks.CN_IMPLICIT.detail.failNone"),
    fix: hasImplicit ? undefined : ref("checks.CN_IMPLICIT.fix"),
  });

  checks.push(visibleChecks[0]);

  // ── 欧盟 · AI Act 第 50 条 ─────────────────────────────────────────
  const euMachineReadable = aiC2pa || hasImplicit;
  checks.push({
    key: "EU_MACHINE_READABLE",
    jurisdictions: ["EU"],
    requirement: ref("checks.EU_MACHINE_READABLE.requirement"),
    state: euMachineReadable ? "pass" : "fail",
    detail: aiC2pa
      ? ref("checks.EU_MACHINE_READABLE.detail.foundC2pa", {
          kind: ref(
            `checks.C2PA.detail.found.${r.c2paKind ?? "jumbfFeature"}`,
            { bytes: r.c2paBytes ?? 0 },
          ),
        })
      : hasImplicit
        ? ref("checks.EU_MACHINE_READABLE.detail.foundMeta", { signals })
        : ref("checks.EU_MACHINE_READABLE.detail.missing"),
    fix: euMachineReadable ? undefined : ref("checks.EU_MACHINE_READABLE.fix"),
  });

  checks.push(visibleChecks[1]);

  // ── 美国加州 · SB 942 ──────────────────────────────────────────────
  checks.push({
    key: "US_LATENT",
    jurisdictions: ["US"],
    requirement: ref("checks.US_LATENT.requirement"),
    state: aiC2pa ? "pass" : hasImplicit ? "warn" : "fail",
    detail: aiC2pa
      ? ref("checks.US_LATENT.detail.foundC2pa", {
          kind: ref(
            `checks.C2PA.detail.found.${r.c2paKind ?? "jumbfFeature"}`,
            { bytes: r.c2paBytes ?? 0 },
          ),
        })
      : hasImplicit
        ? ref("checks.US_LATENT.detail.metaOnly")
        : ref("checks.US_LATENT.detail.missing"),
    fix: aiC2pa ? undefined : ref("checks.US_LATENT.fix"),
  });

  checks.push(visibleChecks[2]);

  // ── 辅助信号（不属任何法域）────────────────────────────────────────
  const generators = [...new Set(r.aiHints)].slice(0, 5);
  checks.push({
    key: "TRACE",
    jurisdictions: [],
    requirement: ref("checks.TRACE.requirement"),
    state: aiPositive ? "pass" : "warn",
    generators: generators.length ? generators : undefined,
    detail: captureClaim
      ? ref("checks.TRACE.detail.captureClaim", { dst: r.dst ?? "" })
      : generators.length
        ? ref("checks.TRACE.detail.identified", { generator: generators })
        : r.c2pa
          ? ref("checks.TRACE.detail.c2paOnly")
          : r.fnameHint
            ? ref("checks.TRACE.detail.fnameHint")
            : ref("checks.TRACE.detail.none"),
  });

  const level = cnLevel(hasImplicit, wmFound, wmScanned);
  const byJurisdiction: JurisdictionVerdict[] = [
    { jurisdiction: "CN", level },
    {
      jurisdiction: "EU",
      level: !euMachineReadable ? "fail" : wmFound ? "pass" : "warn",
    },
    {
      jurisdiction: "US",
      level:
        !aiC2pa && !hasImplicit ? "fail" : aiC2pa && wmFound ? "pass" : "warn",
    },
  ];
  const titleKey = `verdict.labelCheck.${level}.title`;
  const subKey = `verdict.labelCheck.${level}.sub`;
  return {
    level,
    titleKey,
    subKey,
    byJurisdiction,
    checks,
    aiPositive,
    assumedAi: true,
  };
}

function cnLevel(
  hasImplicit: boolean,
  wmFound: boolean,
  wmScanned: boolean,
): SeverityLevel {
  if (!hasImplicit || (wmScanned && !wmFound)) return "fail";
  return wmFound ? "pass" : "warn";
}

function makeVisibleChecks(
  format: FileFormat,
  wm: WatermarkResult | null,
): VerdictCheck[] {
  const status = visibleLabelState(wm);
  const isImg = ["JPEG", "PNG", "WebP"].includes(format);
  const isAudio = ["MP3", "WAV", "M4A", "OGG", "FLAC"].includes(format);
  return (["CN_EXPLICIT", "EU_VISIBLE", "US_VISIBLE"] as const).map((key) => {
    const cn = key === "CN_EXPLICIT";
    const detail =
      status === "detected"
        ? "detected"
        : status === "error"
          ? "scanError"
          : status === "notDetected"
            ? cn
              ? isImg
                ? "notDetectedImg"
                : "notDetectedVideo"
              : "notDetected"
            : cn && isAudio
              ? "unsupportedAudio"
              : "notScanned";
    return {
      key,
      jurisdictions: [cn ? "CN" : key === "EU_VISIBLE" ? "EU" : "US"],
      requirement: ref(`checks.${key}.requirement`),
      state:
        status === "detected"
          ? "pass"
          : cn && status === "notDetected"
            ? "fail"
            : "warn",
      detail: ref(
        `checks.${key}.detail.${detail}`,
        status === "detected" ? { label: wm!.text! } : undefined,
      ),
      fix:
        cn && status !== "detected" ? ref("checks.CN_EXPLICIT.fix") : undefined,
    };
  });
}

/** 旧报告保留来源信息和原始扫描记录，但可见项必须通过当前证据校验。 */
export function reassessVisibleReport(report: StoredReport): StoredReport {
  if (report.verdict.captured) return report;
  const visible = makeVisibleChecks(report.file.format, report.watermark);
  const checks = report.verdict.checks.map((check) => {
    const key = String(check.key) === "EXPLICIT" ? "CN_EXPLICIT" : check.key;
    const replacement = visible.find((v) => v.key === key);
    return replacement ? { ...replacement, key: check.key } : check;
  });
  const downgrade = (
    level: SeverityLevel,
    state: SeverityLevel,
  ): SeverityLevel =>
    level === "fail" || state === "fail"
      ? "fail"
      : level === "warn" || state === "warn"
        ? "warn"
        : "pass";
  const level = downgrade(report.verdict.level, visible[0].state);
  const byJurisdiction = Array.isArray(report.verdict.byJurisdiction)
    ? report.verdict.byJurisdiction.map((j) => ({
        ...j,
        level: downgrade(
          j.level,
          visible.find((v) => v.jurisdictions.includes(j.jurisdiction))
            ?.state ?? "warn",
        ),
      }))
    : report.verdict.byJurisdiction;
  return {
    ...report,
    verdict: {
      ...report.verdict,
      checks,
      level,
      byJurisdiction,
      titleKey: `verdict.labelCheck.${level}.title`,
      subKey: `verdict.labelCheck.${level}.sub`,
    },
  };
}

export function buildReport(
  r: FileAnalysis,
  v: Verdict,
  wm: WatermarkResult | null,
  toolName: string,
  version: string,
) {
  return {
    tool: toolName,
    version,
    time: new Date().toISOString(),
    file: {
      name: r.name,
      size: r.size,
      format: r.fmt,
      formatRaw: r.fmtRaw,
      mtimeMs: r.mtimeMs,
    },
    verdict: v,
    meta: r.meta,
    chunks: r.chunks,
    pngTexts: r.pngTexts,
    xmp: r.xmp,
    c2pa: r.c2pa,
    c2paKind: r.c2paKind,
    c2paBytes: r.c2paBytes,
    dst: r.dst,
    implicit: r.implicit,
    aiHints: r.aiHints,
    fnameHint: r.fnameHint,
    watermark: wm,
  };
}
