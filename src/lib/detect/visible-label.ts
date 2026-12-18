import type { WatermarkResult } from "./types";

export type OcrLine = { text: string; confidence: number };

/** 所有判定与报告展示共用证据门槛，不能只相信 found 或边缘密度。 */
export function visibleLabelState(
  result: WatermarkResult | null,
): "detected" | "notDetected" | "error" | "unavailable" {
  if (result?.error) return "error";
  if (result?.method !== "ocr") return "unavailable";
  if (result.found === false) return "notDetected";
  if (
    result.found === true &&
    typeof result.text === "string" &&
    typeof result.confidence === "number" &&
    findVisibleAiLabel([{ text: result.text, confidence: result.confidence }]).found
  )
    return "detected";
  return "unavailable";
}

// Match a declaration, not a vendor name or a bare AI / AIGC logo. Keep the
// entire line as evidence so the very same checks can run on a saved report.
// Only normalize the variants needed for these captions. Never change the stored OCR text.
const VARIANTS = new Map(
  (
    "術术 統统 動动 進进 創创 製制 產产 繪绘 沒没 無无 絕绝 認认 為为 許许 懷怀 測测 據据 " +
    "說说 傳传 預预 將将 設设 會会 應应 該该 嘗尝 試试 學学 麼么 樣样 討讨 論论 講讲 讀读 " +
    "舉举 範范 規规 則则 標标 識识 辦办 籤签 檢检 機机 跡迹 風风 險险 闢辟 謠谣 嗎吗 還还 " +
    "別别 鑑鉴 斷断 關关 於于 談谈 淺浅 軟软 課课 賽赛 詞词 對对 紹绍"
  )
    .split(" ")
    .map((pair) => [pair[0], pair[1]]),
);

const DECLARATION =
  /(?:\bAI(?:GC)?\b|人工智能|人工智慧)(?:技术|工具|模型|系统)?(?:自动|进行|所)?(?:生成(?:合成)?|合成|创作|制作|产生|绘制)|\b(?:AI(?:GC)?|artificial\s+intelligence)[\s-]*(?:generated|created|produced|made|synthesi[sz]ed)\b|\b(?:generated|created|produced|made|synthesi[sz]ed)\s+(?:by|with|using)\s+(?:AI|artificial\s+intelligence)\b/i;

// 只检查在声明前的否定和推测，避免排除“AI生成，非真实拍摄”“AI生成，可能存在错误”。
const QUALIFIED =
  /[不未非没无]|拒绝|否认|疑似|疑为|可能|或[许由含为]|也许|似乎|好像|仿佛|怀疑|猜测|推测|据说|传言|预计|将要|打算|禁止|避免|假设|如果|是否|能否|会否|应当|应该|可以|尝试/;
const QUALIFIED_EN =
  /\b(?:not|no|non|never|without|neither|maybe|may|might|possibly|possible|probably|likely|suspected|potentially|appears?|seems?|could|would|if|whether)\b|n['’]t\b/i;

// 标题、教程、检测结论、提问等并不是作者对本作品的声明。
const TOPIC =
  /教程|教学|攻略|指南|如何|[怎什]么|怎样|讨论|讲解|科普|解读|举例|例如|示[例范]|规[则范]|标识(办法|要求)|标签要求|检测|概率|机率|几率|痕迹|可能性|风险|辟谣|[?吗]|还是/;
const TOPIC_EN =
  /\b(?:tutorials?|guides?|examples?|discuss(?:ion)?|how|detect(?:ion|or)?|probability|likelihood|what|why|is\s+(?:it|this))\b/i;
const TOPIC_BEFORE = /教你|教会|学会|辨别|鉴别|识别|判断|关于|提到|传授|谈谈|浅谈|聊聊|介绍|何为/;
const TOPIC_AFTER =
  /^(?:[器式者]|工具|软件|平台|助手|课程|模型|提示词|标识|标签|水印)|[大比]赛|[是对][否么]|标识法|为假|\b(?:labels?|tools?|classes?|workshops?|or\s+real)\b/i;

function isDeclaration(text: string) {
  const normalized = text
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[‐‑‒–—]/g, "-")
    .replace(/\s+(?=[\u3400-\u9fff])/g, "")
    .replace(/([\u3400-\u9fff])\s+/g, "$1")
    .replace(/[\u3400-\u9fff]/g, (char) => VARIANTS.get(char) ?? char)
    // Only correct OCR I/l/1 in whole tokens. "OpenAI" must not become "AI".
    .replace(/\bA\s*[il1](\s*G\s*C)?\b/gi, (_, gc) => (gc ? "AIGC" : "AI"));
  const claim = DECLARATION.exec(normalized);
  if (!claim || TOPIC.test(normalized) || TOPIC_EN.test(normalized)) return false;
  const prefix = normalized.slice(0, claim.index);
  const suffix = normalized.slice(claim.index + claim[0].length);
  return (
    !QUALIFIED.test(prefix) &&
    !QUALIFIED_EN.test(prefix) &&
    !TOPIC_BEFORE.test(prefix) &&
    !TOPIC_AFTER.test(suffix)
  );
}

/** OCR 置信度是文字识别分数，不是内容来源或合规置信度。 */
export function findVisibleAiLabel(lines: OcrLine[]): WatermarkResult {
  for (const line of lines) {
    if (!Number.isFinite(line.confidence) || line.confidence < 70 || line.confidence > 100) continue;
    const text = line.text.trim();
    // Do not join separate captions or truncate away a qualifier on re-validation.
    if (!text || text.length > 200 || /[\r\n]/.test(text) || !isDeclaration(text)) continue;
    return {
      found: true,
      method: "ocr",
      text,
      confidence: Math.round(line.confidence),
    };
  }
  return { found: false, method: "ocr" };
}
