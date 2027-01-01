import type { ProviderApprovalOption } from "@t3tools/contracts";
import { approvalOptionLabel } from "./approval";
import { uiText, type UiLocale } from "./index";

// These are presentation strings only. Never modify a question, label, value or answer in place.
const catalogQuestions = new Map(
  [
    "Resume session",
    "Compact and continue",
    "Keep full history",
    "Don't ask again",
    "Resume with a summary and use fewer tokens.",
    "Resume without changing the conversation.",
    "Keep full history and skip future resume prompts.",
    "Select one or more options.",
    "Yes",
    "No",
    "Cancel",
  ].map(
    (source) =>
      [source.toLowerCase().replace(/\.$/, ""), uiText(source, undefined, "zh-CN")] as const,
  ),
);

const questions = new Map<string, string>([
  ["empty value", "空值"],
  ["submit empty value", "提交空值"],
  ["send an empty string to the extension", "向扩展发送空字符串。"],
  ["type something", "输入其他内容"],
  ["ok", "确定"],
  ["okay", "好的"],
  ["recommended", "推荐"],
  ["(recommended)", "（推荐）"],
  ["continue", "继续"],
  ["proceed", "继续执行"],
  ["go ahead", "继续进行"],
  ["stop", "停止"],
  ["try again", "再试一次"],
  ["retry", "重试"],
  ["skip", "跳过"],
  ["skip for now", "暂时跳过"],
  ["not now", "暂时不要"],
  ["other", "其他"],
  ["other...", "其他…"],
  ["other…", "其他…"],
  ["something else", "其他选项"],
  ["none of the above", "以上都不选"],
  ["all of the above", "以上全部"],
  ["select all", "全选"],
  ["select one", "请选择一项"],
  ["select an option", "请选择一项"],
  ["choose an option", "请选择一项"],
  ["choose one", "请选择一项"],
  ["select all that apply", "可选择多项"],
  ["submit", "提交"],
  ["submit answers", "提交回答"],
  ["question", "问题"],
  ["questions", "问题"],
  ["option", "选项"],
  ["confirmation", "确认"],
  ["confirm", "确认"],
  ["next", "下一步"],
  ["how would you like to proceed", "你希望接下来怎么做？"],
  ["how should i proceed", "接下来该怎么做？"],
  ["are you sure", "确定吗？"],
  ["are you sure you want to continue", "确定要继续吗？"],
  ["which option do you prefer", "你更倾向于哪个选项？"],
  ["which option would you like to choose", "你想选择哪一项？"],
  ["which option should i use", "我应该使用哪个选项？"],
  ["what would you like to do", "你想怎么做？"],
  ["discard changes", "放弃更改"],
  ["delete this conversation", "删除此对话"],
  ["remove? the sessions of the members stay", "确定移除吗？成员的会话会保留。"],
  ["rotate this webhook url? the current url stops working", "要更换回调网址吗？当前网址将失效。"],
  ["yes, implement the plan", "是，执行计划"],
  ["no, stay in plan mode", "否，留在规划模式"],
  ["yes, proceed", "是，继续"],
  ["no, and tell codex what to do differently", "否，并告诉 Codex 怎样调整"],
  ["use defaults", "使用默认设置"],
  ["default", "默认"],
  ["custom", "自定义"],
  ["both", "两者都选"],
  ["neither", "两者都不选"],
  ["none", "无"],
  ["all", "全部"],
  ["plan", "计划"],
  ["implementation", "实施"],
  ["scope", "范围"],
  ["approach", "方案"],
  ["priority", "优先级"],
  ["next steps", "后续步骤"],
  ["language", "语言"],
  ["output format", "输出格式"],
  ["run tests", "运行测试"],
  ["skip tests", "跳过测试"],
]);

const actions = new Map<string, string>([
  ["continue", "继续"],
  ["proceed", "继续"],
  ["run this command", "运行这条命令"],
  ["run the following command", "运行以下命令"],
  ["allow this action", "允许此操作"],
  ["apply these changes", "应用这些更改"],
  ["approve these changes", "批准这些更改"],
  ["implement this plan", "执行这份计划"],
  ["implement the plan", "执行这份计划"],
  ["discard changes", "放弃更改"],
  ["delete this conversation", "删除此对话"],
  ["run tests", "运行测试"],
  ["run the tests", "运行测试"],
]);

function knownQuestion(source: string): string | undefined {
  // packages/shared/src/claudeCompaction.ts also uses the labels as protocol values.
  const resume =
    /^This session is (?:(\d+)h )?(\d+)m old and uses ([\d,]+) tokens\. Compact it before continuing[?？]$/i.exec(
      source,
    );
  if (resume) {
    const age = uiText(
      resume[1] ? "{hours}h {minutes}m" : "{minutes}m",
      { hours: resume[1], minutes: resume[2] },
      "zh-CN",
    );
    return uiText(
      "This session is {age} old and uses {tokens} tokens. Compact it before continuing?",
      { age, tokens: resume[3] },
      "zh-CN",
    );
  }
  const normalized = source.trim().toLowerCase().replaceAll("’", "'").replace(/\s+/g, " ");
  const key = normalized.endsWith("...")
    ? normalized
    : normalized.replace(/[?!？！。.:：]$/, "").trim();
  const numbered = /^(question|option) (\d+)$/.exec(key);
  if (numbered) return (numbered[1] === "question" ? "问题 " : "选项 ") + numbered[2];
  const action = actions.get(
    key.replace(/^(?:do you want to|would you like to|should i|shall i|can i) /, ""),
  );
  if (action && (/[?？]$/.test(normalized) || /^(do |would |should |shall |can )/.test(key))) {
    return "是否" + action + "？";
  }
  return catalogQuestions.get(key) ?? questions.get(key);
}

function isEnglishProse(source: string): boolean {
  if (/[\u3400-\u9fff]/.test(source) || /^(?:[./~$`]|[a-z]+:\/\/|[a-z]:\\)/i.test(source))
    return false;
  if (
    /^(?:git|npm|pnpm|npx|yarn|node|python3?|bash|zsh|sh|ls|cd|cat|echo|curl|sudo|rm|mv|cp)\s/.test(
      source,
    )
  )
    return false;
  return /[a-z]{2,}\s+[a-z]{2,}/i.test(source);
}

function original(prefix: string, source: string): string {
  // Keep unknown wording visible. Separate the heading from Markdown lists and fences.
  return isEnglishProse(source)
    ? prefix + "（原文）" + (source.includes("\n") ? "\n\n" : "　") + source
    : source;
}

function questionCopy(source: string, context: string): string {
  const recommendation = /^(.+?)\s*[(（]recommended[)）][.!。]?$/i.exec(source);
  if (recommendation) {
    const base = recommendation[1]!;
    return (knownQuestion(base) ?? original(context, base)) + "（推荐）";
  }
  return knownQuestion(source) ?? original(context, source);
}

const approvalKinds = new Map<string, string>([
  ["command", "命令执行审批"],
  ["file-read", "文件读取审批"],
  ["file-change", "文件更改审批"],
  ["permission", "应用权限审批"],
  ["mcp-elicitation", "应用访问审批"],
]);

const decisionLabels = {
  accept: "批准",
  acceptForSession: "本次会话内允许",
  acceptAlways: "始终允许",
  decline: "拒绝",
  cancel: "取消",
} satisfies Record<ProviderApprovalOption["decision"], string>;

export function interactionCopy(locale: UiLocale) {
  const zh = locale === "zh-CN";
  return {
    header: (source: string) => (zh ? questionCopy(source, "问题标题") : source),
    prompt: (source: string) => (zh ? questionCopy(source, "智能体提问") : source),
    option({
      label,
      description,
      value,
    }: {
      label: string;
      description?: string;
      value?: string | undefined;
    }) {
      if (!zh) return label;
      // ACP uses literal boolean values as labels, but custom forms may use "true" as arbitrary text.
      if (value === label && label === "true" && description === "Yes") return "是";
      if (value === label && label === "false" && description === "No") return "否";
      return questionCopy(label, "选项");
    },
    description: (source: string) => (zh ? questionCopy(source, "选项说明") : source),
    kind: (source: string) => (zh ? (approvalKinds.get(source) ?? source) : source),
    approval(option: ProviderApprovalOption) {
      const label = approvalOptionLabel(option.label, locale);
      if (!zh || label !== option.label || /[\u3400-\u9fff]/.test(label)) return label;
      return decisionLabels[option.decision] + "（原文）　" + label;
    },
    warning(source: string) {
      if (!zh) return source;
      if (
        source === "Untrusted files could re-run this action without asking." ||
        source === "Applies to future requests"
      )
        return uiText(source, undefined, locale);
      return original("授权提示", source);
    },
    reason(source: string) {
      if (!zh) return source;
      const tool = /^Allow (\S+) to run (\S+)\?$/.exec(source);
      if (tool)
        return uiText("Allow {server} to run {tool}?", { server: tool[1], tool: tool[2] }, locale);
      return knownQuestion(source) ?? original("授权原因", source);
    },
    error(source: string) {
      if (!zh) return source;
      if (
        [
          "Failed to submit answer.",
          "Failed to submit approval decision.",
          "Failed to dismiss question.",
        ].includes(source)
      ) {
        return uiText(source, undefined, locale);
      }
      return original("操作失败", source);
    },
  };
}
