import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { recordPanelClick, takeOfficeFallback } from "./fileOpenPreference";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { fileOpenAction, readFileOpenPreference } from "./fileOpenPreference";
import { resolveMarkdownFileLinkMeta } from "./markdown-links";

describe("打开文档", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["docx", "pptx", "XLSX", "md", "html", "pdf", "csv", "ts"])("侧栏优先 %s", (ext) => {
    expect(fileOpenAction("一 份." + ext, "panel", true)).toBe("panel");
  });
  it.each(["doc", "ppt", "xls", "wps"])("旧格式 %s", (ext) => {
    expect(fileOpenAction("文档." + ext, "panel", true)).toBe("system");
  });
  it("保留用户选择", () => {
    expect(fileOpenAction("a.md", "finder", true)).toBe("finder");
    expect(fileOpenAction("a.md", "system", true)).toBe("system");
    expect(fileOpenAction("a.html", "panel", false)).toBe("system");
  });
  it.each(["app", "command", "pkg", "sh", "scpt", "exe", "dmg"])("不自动执行 %s", (ext) => {
    expect(fileOpenAction("文件." + ext, "system", true)).toBe("finder");
    expect(fileOpenAction("文件." + ext, "panel", false)).toBe("finder");
  });
  it("安卓不调用电脑的外部应用", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 14; wv)" });
    expect(fileOpenAction("文件.doc", "system", true)).toBe("panel");
    expect(fileOpenAction("文件.md", "finder", true)).toBe("panel");
  });
  it("不直接唤起编辑器", () => {
    expect(
      resolveMarkdownFileLinkMeta("vscode://file/Users/me/%E6%96%87%20a.md:12:3", "/Users/me"),
    ).toMatchObject({ filePath: "/Users/me/文 a.md", line: 12, column: 3 });
    expect(
      resolveMarkdownFileLinkMeta("vscode://example/Users/me/test.md", "/Users/me"),
    ).toBeNull();
  });
  it("存储异常时默认侧栏", () => {
    vi.stubGlobal("window", { localStorage: { getItem: () => "bad" } });
    expect(readFileOpenPreference()).toBe("panel");
  });
});

it("限最近一次本人点击的同一对话、同一路径回退一次", () => {
  const ref = { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("thread") };
  const path = "/workspace/报告.docx";
  expect(takeOfficeFallback(ref, path)).toBe(false);
  recordPanelClick(ref, path);
  expect(takeOfficeFallback({ ...ref, threadId: ThreadId.make("another") }, path)).toBe(false);
  expect(takeOfficeFallback(ref, "/other.docx")).toBe(false);
  expect(takeOfficeFallback(ref, path)).toBe(true);
  expect(takeOfficeFallback(ref, path)).toBe(false);
  recordPanelClick(ref, path);
  recordPanelClick(ref, "/other.md");
  expect(takeOfficeFallback(ref, path)).toBe(false);
});
