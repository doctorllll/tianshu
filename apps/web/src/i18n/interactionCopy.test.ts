import { describe, expect, it } from "vite-plus/test";
import { interactionCopy } from "./interactionCopy";

const zh = interactionCopy("zh-CN");
const en = interactionCopy("en");

describe("structured prompt and approval copy", () => {
  it("localizes resume prompts without changing times, counts or the answer labels used by Claude", () => {
    const prompt =
      "This session is 2h 0m old and uses 250,000 tokens. Compact it before continuing?";
    expect(zh.prompt(prompt)).toBe(
      "此会话已有 2 小时 0 分钟，当前使用 250,000 个令牌。是否先压缩再继续？",
    );
    expect(zh.prompt(prompt.replace("2h 0m", "39m"))).toContain("39 分钟");
    expect(zh.header("Resume session")).toBe("继续会话");
    const option = Object.freeze({
      label: "Compact and continue",
      description: "Resume with a summary and use fewer tokens.",
    });
    expect(zh.option(option)).toBe("压缩并继续");
    expect(zh.description(option.description)).toBe("生成摘要后继续，以减少令牌用量。");
    expect(option.label).toBe("Compact and continue");
    expect(zh.option({ label: "Don’t ask again" })).toBe("不再询问");
    expect(zh.option({ label: "Keep full history" })).toBe("保留完整历史");
    expect(en.prompt(prompt)).toBe(prompt);
    expect(en.option(option)).toBe(option.label);
  });

  it("matches framework placeholders, common prompts and recommendation suffixes", () => {
    expect(zh.header("Question 3:")).toBe("问题 3");
    expect(zh.prompt("Choose an option.")).toBe("请选择一项");
    expect(zh.prompt("Would you like to implement this plan？")).toBe("是否执行这份计划？");
    expect(zh.prompt("Continue?")).toBe("是否继续？");
    expect(zh.option({ label: "Yes (Recommended)" })).toBe("是（推荐）");
    expect(zh.option({ label: "方案一 (recommended)" })).toBe("方案一（推荐）");
    expect(zh.option({ label: "Option 5" })).toBe("选项 5");
    expect(zh.option({ label: "Submit empty value", value: "" })).toBe("提交空值");
    expect(zh.description("Send an empty string to the extension.")).toBe("向扩展发送空字符串。");
    expect(zh.option({ label: "true", value: "true", description: "Yes" })).toBe("是");
    expect(zh.option({ label: "true", value: "other" })).toBe("true");
  });

  it("keeps unknown prompts legible and does not interpret user text, code or data as catalog entries", () => {
    const unknown = "Which destination should be used for the signed file?";
    expect(zh.prompt(unknown)).toBe("智能体提问（原文）　" + unknown);
    expect(zh.option({ label: "Choose another destination" })).toContain(
      "Choose another destination",
    );
    expect(zh.description("Use the specified folder.")).toBe(
      "选项说明（原文）　Use the specified folder.",
    );
    for (const source of [
      "请保留 Git 原文",
      "git status --short",
      "/tmp/My Draft.md",
      "`npm run build`",
      "${MODEL}",
      "__proto__",
      "constructor",
      "toString",
      "README.md",
    ]) {
      expect(zh.option({ label: source })).toBe(source);
      expect(zh.prompt(source)).toBe(source);
    }
    expect(en.prompt(unknown)).toBe(unknown);
  });

  it("keeps the scope of grants explicit and preserves literal command patterns and unknown warnings", () => {
    expect(zh.approval({ decision: "accept", label: "Allow once" })).toBe("仅允许本次");
    expect(
      zh.approval({
        decision: "acceptForSession",
        label: "Allow every fileRead request this session",
      }),
    ).toBe("本次会话允许所有 fileRead 请求");
    const grant = {
      decision: "acceptForSession",
      label: "Allow git show $REF:* this session",
    } as const;
    expect(zh.approval(grant)).toBe("本次会话始终允许 git show $REF:*");
    expect(en.approval(grant)).toBe(grant.label);
    expect(zh.approval({ decision: "acceptAlways", label: "Always allow Safari" })).toBe(
      "始终允许 Safari",
    );
    expect(zh.approval({ decision: "decline", label: "Reject and send feedback" })).toBe(
      "拒绝并发送反馈",
    );
    expect(zh.approval({ decision: "accept", label: "Run the vendor action" })).toBe(
      "批准（原文）　Run the vendor action",
    );
    expect(zh.kind("file-change")).toBe("文件更改审批");
    expect(zh.reason("Allow disk_io to run ReadFile?")).toBe("允许 disk_io 运行 ReadFile？");
    expect(zh.warning("Applies to future requests")).toBe("也适用于今后的请求");
    expect(zh.warning("Applies to every repository")).toBe(
      "授权提示（原文）　Applies to every repository",
    );
    expect(zh.error("Failed to submit answer.")).toBe("提交回答失败。");
    expect(zh.error("Unsupported option abc")).toContain("Unsupported option abc");
  });
});
