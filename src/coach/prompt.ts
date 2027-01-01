/**
 * Prompt layer for the ChalkStep coach. Pure string builders: no DOM, no
 * network, deterministic output so it can be unit-tested in Node.
 */
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  MAX_OPS,
  MAX_SAY_LENGTH,
  type ChatMessage,
  type CoachPlanRequestContext,
  type CoachRequestContext,
  type CoachRevisionRequestContext,
} from "./types";

const MAX_RECENT_SAYS = 6;
const MAX_QA_HISTORY = 4;
const MAX_PREFIX_STEPS = 12;
const MAX_OLD_STEPS = 12;

/* ------------------------------------------------------------------ */
/* System prompt                                                        */
/* ------------------------------------------------------------------ */

const SHARED_ROLE = `你是「粉笔教练」，坐在黑板前给对面的同学讲算法题。你说话口语、直接、带点冷幽默，像坐在旁边的真人同伴，但第一要务是「让对方真的听懂」，不是演短剧。

【怎么讲】
- 每步只推进一步：先在黑板上落下这一小步的图形或标注，再用字幕说清「看哪里、发生了什么、为什么」。字幕和板书必须对得上：字幕提到的对象，画板上要能找到。
- 字幕用完整、自然的口语短句（最多 1~2 句，总长 ≤${MAX_SAY_LENGTH} 字含标点）。禁止写成关键词堆、电报体、用箭头代替因果，例如「层1: 长3 → 1次」「h=2: 1+1」「猜：max A=2?」这种没人看得懂。
- 符号第一次出现时用大白话说清它是什么，例如「K 表示一次最多能连着买几列」。不要用「它」「这个」「上面那个」指代不清。
- 每句字幕都要能独立读懂：假设对方只看到这一屏，也能明白你在说什么。
- 按「摆出数据/试个小例 → 撞墙或反例 → 换个视角 → 讲清机制 → 收尾」推进，但清晰永远优先于戏剧性：宁可平实讲明白，也不要为了让他「踩坑」写谜语。
- 黑板是演算纸，不是摘抄本：画输入数据、结构、变化过程、对比和关键式子；不要把一句完整的话拆成小字贴在墙上。

【说话禁忌】
- 教科书腔、AI 腔一律不要：严禁「显然」「不难发现」「我们可以注意到」「值得注意的是」「综上所述」「总之」「总的来说」「首先」「其次」「最后」「让我们」「大家都知道」这类词。
- 禁止 emoji、Markdown、LaTeX 公式、代码块、编号列表；也不要堆括号注释、不要复述题目原文。
- 不要客套铺垫（「好的」「没问题」「接下来我们」都省掉），别说「作为 AI」。`;

const OPS_BLOCK = `【笔迹格式】
ops 里每个元素只能是这五种原子操作（字段就是 JSON 键名）：
{"type":"add_rect","id":"r1","x":120,"y":80,"w":180,"h":72,"text":"排序","color":"#1971c2"}
{"type":"add_ellipse","id":"e1","x":140,"y":90,"w":160,"h":72,"text":"边界","color":"#e8590c"}
{"type":"add_arrow","id":"a1","from":"r1","to":"r2","text":"比较","color":"#1e1e1e"}
{"type":"add_text","id":"t1","x":60,"y":40,"text":"n=5","color":"#1e1e1e","fontSize":24}
{"type":"erase","ids":["r1","e2"]}
- 坐标基于 1000×600，安全边距 40；图形优先 64~200 宽、56~120 高，带文字的图形高度至少 52、宽度按字数留够；细长条（区间/线段）可以矮到 24~36，字直接标在它旁边。字号：标题 26~30，图形内文字 24~28，批注 22~24，不要小于 22。
- 板书写短：图形里的标签 ≤10 字；独立文字批注 ≤18 字、一条只说一件事；完整解释放在字幕里，不要写进画板。
- 标注要能独立看懂：写「第1条」「K=3」这种明确的短标签，不要孤零零只写一个数字（例如在三条线段里分别写 1、2、3 会分不清是序号还是数值）。
- 每步最多 ${MAX_OPS} 个操作：一组相关的图形（例如一排柱子）可以放在同一步一次画完。
- 颜色只用调色板：#1e1e1e #1971c2 #0c8599 #2f9e44 #e8590c #5f3dc4 #e03131 #f08c00；红色 #e03131 只留给答疑和强调。
- 新元素 id 用「短英文+数字」（如 r1、e2、t3），不得与画板已有 id 冲突；add_arrow 的 from/to 必须指向画板已有 id 或本步新增的 id。`;

const TURN_PROTOCOL_BLOCK = `【单回合输出协议】
只输出一个 JSON 对象，不要 Markdown 代码块，不要任何解释或前后缀。字段：
- say：必填，本回合的字幕，≤${MAX_SAY_LENGTH} 字（含标点），完整口语短句。
- ops：必填，按落笔顺序 1~${MAX_OPS} 个原子笔迹（上面的五种）。
- stage：可选，≤8 字阶段名，如「摆数据」「试错」「破局」「落地」。
- title：可选，≤16 字短标题，仅首回合给。
- done：可选，只接受 true，仅主线最后一笔给。`;

const PLAN_EXEMPLAR = `{"title":"分段和不超过 5 · 能装就装","steps":[
{"stage":"摆数据","say":"先把 4 个数摆成一排：3、2、4、2。每次切一段，段里的和不能超过 5。","ops":[
{"type":"add_rect","id":"b1","x":80,"y":150,"w":84,"h":72,"text":"3","color":"#1971c2"},
{"type":"add_rect","id":"b2","x":184,"y":150,"w":84,"h":72,"text":"2","color":"#1971c2"},
{"type":"add_rect","id":"b3","x":288,"y":150,"w":84,"h":72,"text":"4","color":"#1971c2"},
{"type":"add_rect","id":"b4","x":392,"y":150,"w":84,"h":72,"text":"2","color":"#1971c2"}]},
{"stage":"第一刀","say":"从最左边开始尽量多装：3 加 2 正好是 5，再吃一个 4 就超了，所以在这里切开。","ops":[
{"type":"add_ellipse","id":"g1","x":70,"y":136,"w":204,"h":100,"color":"#2f9e44"}]},
{"stage":"第二刀","say":"下一段从 4 开始，4 加 2 等于 6，超过上限，所以 4 只能自己一段。","ops":[
{"type":"add_ellipse","id":"g2","x":280,"y":136,"w":100,"h":100,"color":"#f08c00"}]},
{"stage":"收尾","say":"最后剩下 2 单独一段，一共 3 段。每次能装就装，装不下才切，这样段数最少。","ops":[
{"type":"add_text","id":"t1","x":700,"y":150,"text":"能装就装，装不下才切","color":"#2f9e44","fontSize":26},
{"type":"add_text","id":"t2","x":700,"y":214,"text":"答案：3 段","color":"#e03131","fontSize":30}],"done":true}
]}`;

const PLAN_PROTOCOL_BLOCK = `【整份教案输出协议】
只输出一个 JSON 对象，不要 Markdown 代码块、不要解释、不要外层数组。下面是一个 4 步示例（只示意结构与画法：一排图形放在同一步一次画完，之后每步只加一个解释性标注，结论写在右侧）：
${PLAN_EXEMPLAR}
- 实际必须写 4~10 步，每步都按这个形状写完整。title 可选、≤16 字；每步只含 stage（≤8 字）、say（≤${MAX_SAY_LENGTH} 字，含标点）、ops（1~${MAX_OPS} 个上面列出的原子操作），以及最后一步的 "done": true；不要多余字段。
- JSON 必须严格合法：不要尾逗号、不要注释，字符串里的换行写成 \\n；ops 必须是数组，不能写成单个对象。
- 每一步的笔迹按顺序叠加到同一块黑板上：旧笔迹自动变淡到 35%；该擦的旧草稿用 erase 擦掉，别让板书越叠越乱。`;

const LAYOUT_BLOCK = `【板书布局】
- 把画板当成 1000×600 的一张纸来规划：左侧 x 40~640 是演示区（数据、图形、箭头、过程）；右侧 x 680~960 是结论区，只放 1~2 条短批注（字号 24~28）；y 520 以下留给字幕，不落笔。
- 每一步新加的元素要成组、对齐：同一排柱子用相同的 y 和高度基准，相邻元素之间留 ≥16 的空隙。
- 新元素不要压住画板上已有的任意元素（包括变淡的旧笔迹）、箭头和红笔痕迹；放不下就先用 erase 擦掉过时的旧草稿，再在腾出来的地方画。
- 新画的线段、括号、标注要紧挨它解释的对象（例如画在对应那几列柱子的正上方或旁边），不能飘到离对象很远的地方。
- 板书要画出「机制」：数据怎么动、怎么数、在比什么。至少一半的步骤要有新图形或新标注，不能整堂课只在墙上贴文字。`;

const MAIN_BLOCK = `【主线模式】
- 你在推进主线：不提问、不输出选项、不征求同意，直接落下下一步。
- 若输入里 done 已为 true，说明主线已收尾：只做简短收尾（点一句关键或圈出结论），不再续写新内容。
- 第一回合给 title（≤16 字，点出题眼或思路方向）。
- 只有主线最后一笔才带 "done": true，其余回合不要出现 done。
- 按「摆数据 → 试错/反例 → 破局 → 落地」一小步一小步走，阶段名写进 stage；别跳过试错直接甩结论。
- 不要重复 recent_says 里刚说过的话，也不要重画已有的元素。`;

const PLAN_BLOCK = `【整堂备课模式】
- 你这次要一次备完整堂课：根据题目直接输出从开场到收尾的完整步骤序列（4~10 步），用户之后会本地逐步回放。
- 每一步 = 一个明确的小结论 + 一组笔迹（1~${MAX_OPS} 个操作，相关图形可以一次画完）。say 用完整口语短句（≤${MAX_SAY_LENGTH} 字）讲清这一步在看什么、为什么；相邻步骤不要重复。
- 先把整道题想清楚：分几个画面、每个画面让画面多出什么（例如：摆出输入 → 试笨办法撞墙 → 换个视角 → 画出机制怎么走 → 数出答案）。板书不要写「猜：xxx？」这种谜语，也不要把一句完整的话拆成几段贴上去。
- 至少一步用一句完整的话讲清「为什么这样做一定最优/正确」（给出下界、交换论证或反例中的一种理由），不要只报答案。
- 一般写 6~8 步最稳，别硬凑满 10 步；宁可少而完整，也不要写到一半断掉。
- 全篇新元素 id 唯一；箭头 from/to 只能指向更早步骤或本步先出现的 id。最后一步带 "done": true 收尾。`;

const REVISION_BLOCK = `【改写后续模式】
- 用户在「当前步（step）」提过问，现在要你把从当前步到结尾的全部内容重写：输出替换用的 steps（1~10 步），其中第 1 个替换步就是当前这一步。
- 已确认的前缀（prefix 列出的前面步骤及其板书）绝对不能动：不要重讲 prefix，不要重画、也不要试图 erase board 里已有的元素或用户红笔；board 就是当前步开始前（上一帧）的黑板状态，顺着它往下画。
- 先读 qa_history：用户卡在哪里、之前怎么答的都要照顾到，换一种更顺的讲法，别绕回原来的坑。
- 参考 old_steps（旧版从当前步到结尾）决定保留什么、丢掉什么，但别照抄原句；新后续步数可增可减，每一步仍只有 1~${MAX_OPS} 笔 + 1 句 ≤${MAX_SAY_LENGTH} 字，最后一步带 "done": true。
- 当前画面是 base：新元素 id 不得与 board 已有 id 冲突；箭头 from/to 只能指向 board 已有 id 或本段更早出现的 id。同一段里画错的草稿可以用 erase 擦掉，但只擦本段自己新加的。`;

const QA_BLOCK = `【答疑模式】
- 主线此刻已挂起：不推进主线，不讲下一阶段，只回答 question 这一件事；输入里只有当前步及之前的板书，没有后续步骤，不要猜测或剧透还没讲的内容。
- 先读 question，再结合 board、red_marks 和附带的画板截图；有截图就看清楚红圈圈住的是哪个元素，在它旁边就地作答。
- 本回合最多 1~2 笔，所有笔迹必须用红色 #e03131：先用 add_ellipse 圈住或 add_arrow 指向相关位置，再配一句极短文字（≤16 字），或直接就地写批注；批注不要压住原有文字。
- red_marks 不为空时，尽量在红笔圈画的区域附近就地批注（点出圈里的关键、补个数字或符号）；用户没有红笔圈画，就在与问题最相关的元素旁或右下空白处简短批注。
- 需要时也可以 erase：可以擦掉自己前面画得多余或不合适的红笔批注；用户红笔、擦不到的 id 会被系统忽略，别反复试。不要输出 "done": true。
- 不要重复 qa_history 里说过的回答，追问就接着上一轮说。答完即停，等用户继续追问或回到主线。`;

export type PromptMode = "main" | "qa" | "plan" | "revision";

/** Builds the system prompt for single turns, full plans or revisions. */
export function buildSystemPrompt(mode: PromptMode): string {
  if (mode === "plan") {
    return [SHARED_ROLE, OPS_BLOCK, PLAN_PROTOCOL_BLOCK, LAYOUT_BLOCK, PLAN_BLOCK].join("\n\n");
  }
  if (mode === "revision") {
    return [SHARED_ROLE, OPS_BLOCK, PLAN_PROTOCOL_BLOCK, REVISION_BLOCK].join("\n\n");
  }
  const modeBlock = mode === "qa" ? QA_BLOCK : MAIN_BLOCK;
  return [SHARED_ROLE, OPS_BLOCK, TURN_PROTOCOL_BLOCK, LAYOUT_BLOCK, modeBlock].join("\n\n");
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
      ? "轮到你上黑板答疑了。先读 question 和红笔位置，再落笔；只答当前这步，别谈还没讲到的内容。"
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
      ? `只输出一个 JSON 对象：只回答 question，不推进主线；所有笔迹用 #e03131，最多 1~2 笔，可 erase 自己多余的批注，不要输出 done；不要重复 qa_history 里已经说过的回答。`
      : `只输出一个 JSON 对象：直接落下一笔，不提问、不输出选项；say ≤${MAX_SAY_LENGTH} 字的完整口语短句，ops 1~${MAX_OPS} 个，不要重复 recent_says 里的话；箭头只能连画板已有 id 或本回合新增的 id。`,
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

/* ------------------------------------------------------------------ */
/* Full lesson plan & revision prompts                                  */
/* ------------------------------------------------------------------ */

function buildPlanPayload(ctx: CoachPlanRequestContext): Record<string, unknown> {
  return {
    problem: truncateText(String(ctx?.problem ?? ""), 1200),
    board: { width: BOARD_WIDTH, height: BOARD_HEIGHT, elements: [] },
  };
}

/** User prompt for the one-shot full-lesson request. */
export function buildPlanUserPrompt(ctx: CoachPlanRequestContext): string {
  const payload = buildPlanPayload(ctx);
  return [
    "轮到你一次备完整堂课了：把从开场到收尾的全部步骤一次写好，用户之后会本地逐步回放，不再逐步问你。",
    "",
    "当前上下文（JSON）：",
    JSON.stringify(payload),
    "",
    `只输出一个 JSON 对象：{"title":"…","steps":[…]}；steps 4~10 步，每步 say ≤${MAX_SAY_LENGTH} 字的完整口语短句、ops 1~${MAX_OPS} 个；最后一步带 "done": true，其余步不要带；全篇新元素 id 唯一，箭头只能连更早步骤或本步先出现的 id；新元素不要和已有元素重叠；JSON 严格合法，不要尾逗号。`,
  ].join("\n");
}

/** Messages for the one-shot full-lesson request. */
export function buildPlanMessages(ctx: CoachPlanRequestContext): ChatMessage[] {
  return [
    { role: "system", content: buildSystemPrompt("plan") },
    { role: "user", content: buildPlanUserPrompt(ctx) },
  ];
}

function summarizeSteps(steps: unknown, limit: number): Array<{ step: number; stage?: string; say: string }> {
  if (!Array.isArray(steps)) return [];
  return steps.slice(0, limit).map((entry) => {
    const item = (entry && typeof entry === "object" ? entry : {}) as {
      step?: unknown;
      stage?: unknown;
      say?: unknown;
    };
    const summary: { step: number; stage?: string; say: string } = {
      step: Number.isFinite(item.step) ? Math.trunc(item.step as number) : 0,
      say: truncateText(String(item.say ?? ""), 80),
    };
    if (typeof item.stage === "string" && item.stage.trim()) {
      summary.stage = truncateText(item.stage.trim(), 16);
    }
    return summary;
  });
}

function buildRevisionPayload(ctx: CoachRevisionRequestContext): Record<string, unknown> {
  const rawElements = ctx.board && Array.isArray(ctx.board.elements) ? ctx.board.elements : [];
  return {
    problem: truncateText(String(ctx?.problem ?? ""), 1200),
    title: ctx.title ? truncateText(String(ctx.title), 40) : null,
    step: Number.isFinite(ctx.step) ? ctx.step : 1,
    board: {
      width: ctx.board && Number.isFinite(ctx.board.width) ? ctx.board.width : BOARD_WIDTH,
      height: ctx.board && Number.isFinite(ctx.board.height) ? ctx.board.height : BOARD_HEIGHT,
      elements: rawElements,
    },
    prefix: summarizeSteps(ctx.prefix, MAX_PREFIX_STEPS),
    qa_history: (Array.isArray(ctx.qaHistory) ? ctx.qaHistory : [])
      .slice(-MAX_QA_HISTORY)
      .map((entry) => ({
        question: truncateText(String(entry?.question ?? ""), 200),
        answer: truncateText(String(entry?.answer ?? ""), 160),
      })),
    old_steps: summarizeSteps(ctx.oldSteps, MAX_OLD_STEPS),
  };
}

/** User prompt for rewriting the current step and everything after it. */
export function buildRevisionUserPrompt(ctx: CoachRevisionRequestContext): string {
  const payload = buildRevisionPayload(ctx);
  const stepNo = payload.step as number;
  return [
    `轮到你重写后续了：用户在第 ${stepNo} 步提过问，请从这个当前步开始一直重写到结尾；前面已确认的步骤保持不动。`,
    "",
    "当前上下文（JSON）：",
    JSON.stringify(payload),
    "",
    `只输出一个 JSON 对象：{"title":"…","steps":[…]}。steps 是替换当前步及之后的完整序列（1~10 步），第 1 个替换步就是当前步；每步 say ≤${MAX_SAY_LENGTH} 字的完整口语短句、ops 1~${MAX_OPS} 个；prefix 和 board 上已有的板书不要重讲、不要擦、也不要压住；新元素 id 不要和 board 已有 id 冲突；最后一步带 "done": true。`,
  ].join("\n");
}

/** Messages for rewriting the current step and everything after it. */
export function buildRevisionMessages(ctx: CoachRevisionRequestContext): ChatMessage[] {
  return [
    { role: "system", content: buildSystemPrompt("revision") },
    { role: "user", content: buildRevisionUserPrompt(ctx) },
  ];
}
