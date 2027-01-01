import { readUiLocale, uiText, type UiLocale } from ".";

// Only translate provider-facing templates. A provider can supply arbitrary labels,
// including strings that happen to match unrelated entries in the UI catalog.
const catalogOptions = [
  "Cancel",
  "Decline",
  "Approve",
  "Deny",
  "Reject",
  "Accept",
  "Allow",
  "Allow once",
  "Always allow this session",
  "Allow for this session",
  "Allow for this thread",
  "Always allow",
  "Allow all edits this session",
];
const optionText = new Map<string, string>([
  ["allow for this conversation", "本次对话内允许"],
  ["allow for this run", "本次运行期间允许"],
  ["allow this command", "允许执行这条命令"],
  ["always allow for this project", "本项目内始终允许"],
  ["allow and remember", "允许并记住本次选择"],
  ["allow this time", "仅允许本次"],
  ["allow this session", "本次会话内允许"],
  ["allow for session", "本次会话内允许"],
  ["allow always", "始终允许"],
  ["allow all", "全部允许"],
  ["allow for this project", "本项目内允许"],
  ["approve once", "仅批准本次"],
  ["approve for this session", "本次会话内批准"],
  ["approve session", "批准本次会话"],
  ["approve all", "全部批准"],
  ["accept once", "仅接受本次"],
  ["accept for session", "本次会话内接受"],
  ["accept for this session", "本次会话内接受"],
  ["deny once", "仅拒绝本次"],
  ["deny always", "始终拒绝"],
  ["always deny", "始终拒绝"],
  ["never allow", "永不允许"],
  ["do not allow", "不允许"],
  ["don't allow", "不允许"],
  ["yes, proceed", "是，继续"],
  ["yes, proceed (y)", "是，继续（y）"],
  ["no, and tell codex what to do differently", "否，并告诉 Codex 怎样调整"],
  ["approve and run", "批准并运行"],
  ["run command", "运行命令"],
  ["apply changes", "应用更改"],
  ["request changes", "要求修改"],
  ["reject and send feedback", "拒绝并发送反馈"],
  ["yes, implement the plan", "是，执行计划"],
  ["no, stay in plan mode", "否，留在规划模式"],
]);

export function approvalOptionLabel(source: string, locale: UiLocale = readUiLocale()): string {
  if (locale === "en") return source;
  const key = source
    .trim()
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[.。!]$/, "");
  const entry = catalogOptions.find((label) => label.toLowerCase() === key);
  if (entry) return uiText(entry, undefined, locale);
  const translated = optionText.get(key);
  if (translated) return translated;

  // The variable part may be a literal tool name or command pattern. Never normalize it.
  const everyRequest = /^Allow every (.+) request this session$/i.exec(source);
  if (everyRequest) {
    return uiText("Allow every {action} request this session", { action: everyRequest[1] }, locale);
  }
  const sessionTarget = /^Allow (.+) this session$/i.exec(source);
  if (sessionTarget) {
    return uiText("Allow {target} this session", { target: sessionTarget[1] }, locale);
  }
  const alwaysTarget = /^Always allow (.+)$/i.exec(source);
  if (alwaysTarget) {
    return uiText("Always allow {target}", { target: alwaysTarget[1] }, locale);
  }
  return source;
}
