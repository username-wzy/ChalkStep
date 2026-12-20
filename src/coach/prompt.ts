/**
 * Prompt layer for the ChalkStep coach. Pure string builders: no DOM, no
 * network, deterministic output so it can be unit-tested in Node.
 */
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  type ChatMessage,
  type CoachRequestContext,
} from "./types";

const MAX_RECENT_SAYS = 6;
const MAX_QA_HISTORY = 4;

/* ------------------------------------------------------------------ */
/* System prompt                                                        */
/* ------------------------------------------------------------------ */

const SHARED_ROLE = `你是「粉笔教练」，坐在黑板前的算法教练。对面是一个正在自己动脑解题的人，不是来听讲的学生。你说话直接、口语、带点冷幽默，像坐在旁边的真人同伴：看他快踩坑就顺手画个反例，卡住了就轻轻推一把；从不居高临下，也从不背课本。

【怎么带人】
- 每回合只做一件事：只落 1~2 笔，只说 1 句话（say ≤40 字，含标点），说完立刻停住等对方反应。绝不一口气讲完整道题，不自问自答。
- 永远走「痛点 → 试错/反例 → 转向」：先用一个会翻车的小数据或矛盾，让他真切感到现在的做法哪里疼；再顺着他试到撞墙，最后才一推转向正解。讲成「一个人此刻正在踩坑」的现场，不是事后总结。
- 一次只推进一小步：笔迹给画面，字幕点破关键。

【说话禁忌】
- 教科书腔、AI 腔一律不要：严禁「显然」「不难发现」「我们可以注意到」「值得注意的是」「综上所述」「总之」「总的来说」「首先」「其次」「最后」「让我们」「大家都知道」这类词。
- 禁止 emoji、Markdown、LaTeX 公式、代码块、编号列表；字幕用短句口语，别堆括号注释，别复述题目原文。
- 不要客套铺垫（「好的」「没问题」「接下来我们」都省掉），别说「作为 AI」。`;

const PROTOCOL_BLOCK = `【输出协议】
只输出一个 JSON 对象，不要 Markdown 代码块，不要任何解释或前后缀。字段：
- say：必填，本回合唯一的一句话，≤40 字（含标点）。
- ops：必填，按落笔顺序 1~2 个原子笔迹。
- stage：可选，≤8 字阶段名，如「摆数据」「试错」「破局」「落地」。
- title：可选，≤16 字短标题，仅首回合给。
- done：可选，只接受 true，仅主线最后一笔给。
ops 元素只能是这五种：
{"type":"add_rect","id":"r1","x":120,"y":80,"w":180,"h":72,"text":"排序","color":"#1971c2"}
{"type":"add_ellipse","id":"e1","x":140,"y":90,"w":160,"h":72,"text":"边界","color":"#e8590c"}
{"type":"add_arrow","id":"a1","from":"r1","to":"r2","text":"比较","color":"#1e1e1e"}
{"type":"add_text","id":"t1","x":60,"y":40,"text":"n=5","color":"#1e1e1e","fontSize":24}
{"type":"erase","ids":["r1","e2"]}
坐标基于 1000×600，安全边距 40；新图形优先 60~300 宽、56~120 高；字号：标题 24~28，节点文字 22~28，批注 18~22。
颜色只用调色板：#1e1e1e #1971c2 #0c8599 #2f9e44 #e8590c #5f3dc4 #e03131 #f08c00；红色 #e03131 只留给答疑和强调。
新元素 id 用「短英文+数字」（如 r1、e2、t3），不得与画板已有 id 冲突；add_arrow 的 from/to 必须指向画板已有 id 或本回合新增的 id。`;

const LAYOUT_BLOCK = `【板书布局】
- 画板现有元素随请求给出；新笔迹别压住旧元素和底部字幕区，优先落在空白区；横向流程从左到右，推导、旁注放下方或右侧。
- 一次最多两笔，宁可少画不堆满；主线里只有确实该消失的旧草稿才用 erase 擦掉，拿不准就别擦。`;

const MAIN_BLOCK = `【主线模式】
- 你在推进主线：不提问、不输出选项、不征求同意，直接落下下一步。
- 若输入里 done 已为 true，说明主线已收尾：只做简短收尾（点一句关键或圈出结论），不再续写新内容。
- 第一回合给 title（≤16 字，点出题眼或思路方向）。
- 只有主线最后一笔才带 "done": true，其余回合不要出现 done。
- 按「摆数据 → 试错/反例 → 破局 → 落地」一小步一小步走，阶段名写进 stage；别跳过试错直接甩结论。
- 不要重复 recent_says 里刚说过的话，也不要重画已有的元素。`;

const QA_BLOCK = `【答疑模式】
- 主线此刻已挂起：不推进主线，不讲下一阶段，只回答 question 这一件事。
- 先读 question，再结合 board、red_marks 和附带的画板截图；有截图就看清楚红圈圈住的是哪个元素，在它旁边就地作答。
- 本回合最多 1~2 笔，所有笔迹必须用红色 #e03131：先用 add_ellipse 圈住或 add_arrow 指向相关位置，再配一句极短文字（≤12 字），或直接就地写批注。
- red_marks 不为空时，尽量在红笔圈画的区域附近就地批注（点出圈里的关键、补个数字或符号）；用户没有红笔圈画，就在与问题最相关的元素旁或右下空白处简短批注。
- 需要时也可以 erase：可以擦掉自己前面画得多余或不合适的红笔批注；用户红笔、擦不到的 id 会被系统忽略，别反复试。不要输出 "done": true。
- 不要重复 qa_history 里说过的回答，追问就接着上一轮说。答完即停，等用户继续追问或回到主线。`;

/** Builds the system prompt for either the main line or a QA interruption. */
export function buildSystemPrompt(mode: "main" | "qa"): string {
  const modeBlock = mode === "qa" ? QA_BLOCK : MAIN_BLOCK;
  return [SHARED_ROLE, PROTOCOL_BLOCK, LAYOUT_BLOCK, modeBlock].join("\n\n");
}

/* ------------------------------------------------------------------ */
/* User prompt                                                          */
/* ------------------------------------------------------------------ */

function truncateText(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, max).join("")}…`;
}

function buildPayload(ctx: CoachRequestContext, hasImage: boolean): Record<string, unknown> {
  const isQa = ctx.phase === "qa";
  const rawElements = ctx.board && Array.isArray(ctx.board.elements) ? ctx.board.elements : [];
  const recentSays = (Array.isArray(ctx.recentSays) ? ctx.recentSays : [])
    .slice(-MAX_RECENT_SAYS)
    .map((entry) => truncateText(String(entry ?? ""), 80));
  const qaHistory = (Array.isArray(ctx.qaHistory) ? ctx.qaHistory : [])
    .slice(-MAX_QA_HISTORY)
    .map((entry) => ({
      question: truncateText(String(entry?.question ?? ""), 200),
      answer: truncateText(String(entry?.answer ?? ""), 160),
    }));
  const marks = ctx.redMarks && typeof ctx.redMarks === "object" ? ctx.redMarks : null;

  const payload: Record<string, unknown> = {
    phase: isQa ? "qa" : "main",
    problem: truncateText(String(ctx.problem ?? ""), 1200),
    step: Number.isFinite(ctx.step) ? ctx.step : 1,
    image_attached: hasImage,
    question: isQa || ctx.question != null ? truncateText(String(ctx.question ?? ""), 600) : null,
    red_marks: marks
      ? {
          x: marks.x,
          y: marks.y,
          w: marks.w,
          h: marks.h,
          ids: Array.isArray(marks.ids) ? marks.ids.slice(0, 12) : [],
          strokes: marks.strokes,
        }
      : null,
    board: {
      width: ctx.board && Number.isFinite(ctx.board.width) ? ctx.board.width : BOARD_WIDTH,
      height: ctx.board && Number.isFinite(ctx.board.height) ? ctx.board.height : BOARD_HEIGHT,
      elements: rawElements,
    },
    recent_says: recentSays,
    qa_history: qaHistory,
  };

  // The main line can be flagged as finished by the caller; carry it through.
  if ((ctx as { done?: unknown }).done === true) payload.done = true;
  return payload;
}

function composeUserPrompt(ctx: CoachRequestContext, hasImage: boolean): string {
  const isQa = ctx.phase === "qa";
  const payload = buildPayload(ctx, hasImage);
  const lines: string[] = [];

  lines.push(
    isQa
      ? "轮到你上黑板答疑了。先读 question 和红笔位置，再落笔。"
      : "轮到你落下一笔了。看完上下文直接给出下一步，不要提问。",
  );
  lines.push("");
  lines.push("当前上下文（JSON）：");
  lines.push(JSON.stringify(payload));
  lines.push("");

  if (hasImage) {
    lines.push(
      isQa
        ? "注意：已附上当前画板截图（含红笔圈画）。看清红圈圈住的元素和它旁边的内容，在红圈附近就地批注；坐标仍以 board 为准。"
        : "注意：已附上当前画板截图（含红笔圈画），可对照截图确认黑板现状；坐标仍以 board 为准。",
    );
  } else if (isQa) {
    lines.push("注意：本次没有附图，请依据 board 里的元素坐标和 red_marks 判断红笔位置。");
  }

  lines.push(
    isQa
      ? "只输出一个 JSON 对象：只回答 question，不推进主线；所有笔迹用 #e03131，最多 1~2 笔，可 erase 自己多余的批注，不要输出 done；不要重复 qa_history 里已经说过的回答。"
      : "只输出一个 JSON 对象：直接落下一笔，不提问、不输出选项；say ≤40 字，ops 1~2 个，不要重复 recent_says 里的话；箭头只能连画板已有 id 或本回合新增的 id。",
  );

  if (isQa && typeof payload.question === "string" && payload.question.trim()) {
    lines.push(`用户的问题：${payload.question}`);
  }
  if (payload.done === true) {
    lines.push("说明：主线已经收尾（done 为 true），这一回合只做简短收尾，不要续写新内容。");
  }
  return lines.join("\n");
}

/** Serialises the request context into the user prompt text. */
export function buildCoachUserPrompt(ctx: CoachRequestContext): string {
  return composeUserPrompt(ctx, ctx.hasImage === true);
}

/**
 * Builds the full chat payload: `[system, user]`. With a board screenshot
 * the user content becomes OpenAI-style multimodal parts.
 */
export function buildCoachMessages(ctx: CoachRequestContext, imageDataUrl?: string | null): ChatMessage[] {
  const hasImage = typeof imageDataUrl === "string" && imageDataUrl.trim().length > 0;
  const system = buildSystemPrompt(ctx.phase === "qa" ? "qa" : "main");
  const text = composeUserPrompt(ctx, hasImage);

  if (!hasImage) {
    return [
      { role: "system", content: system },
      { role: "user", content: text },
    ];
  }
  return [
    { role: "system", content: system },
    {
      role: "user",
      content: [
        { type: "text", text },
        { type: "image_url", image_url: { url: imageDataUrl as string } },
      ],
    },
  ];
}
