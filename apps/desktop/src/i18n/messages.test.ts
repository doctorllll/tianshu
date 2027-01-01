import { assert, it } from "@effect/vitest";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { msg } from "gt-i18n";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import * as ElectronApp from "../electron/ElectronApp.ts";
import { applyLanguage, currentLocale, m } from "./messages.ts";

const changeLanguage = (language: string, system = "en-US") =>
  applyLanguage(language).pipe(
    Effect.provideService(ElectronApp.ElectronApp, {
      ...ElectronApp.make,
      preferredSystemLanguages: Effect.succeed([system]),
    }),
  );

it.effect("localizes early native prompts and leaves embedded values untouched", () =>
  Effect.gen(function* () {
    yield* changeLanguage(DEFAULT_CLIENT_SETTINGS.language);
    assert.strictEqual(currentLocale(), "zh");
    assert.strictEqual(m(msg("Starting Tianshu…")), "正在启动天枢…");
    assert.strictEqual(m(msg("Drafts are not saved")), "草稿尚未保存");
    assert.strictEqual(m(msg("T3 Code backend stopped")), "天枢后台服务已停止");
    assert.strictEqual(
      m(msg("Open this {protocol} link?"), { protocol: "mailto" }),
      "要打开此 mailto 链接吗？",
    );
    const url = "example://case/123?q={unchanged}";
    assert.strictEqual(
      m(msg("A page in the browser wants to open another application:\n\n{url}"), { url }),
      "浏览器中的页面想打开另一个应用：\n\n" + url,
    );
    assert.strictEqual(m(msg("Open")), "打开");
    assert.strictEqual(m(msg("Cancel")), "取消");
  }).pipe(Effect.ensuring(changeLanguage("en"))),
);

it.effect("follows the preferred system language only when requested", () =>
  Effect.gen(function* () {
    yield* changeLanguage("system", "zh-CN");
    assert.strictEqual(m(msg("Quit without saving")), "不保存并退出");
    yield* changeLanguage("en", "zh-CN");
    assert.strictEqual(currentLocale(), "en");
    assert.strictEqual(m(msg("Quit without saving")), "Quit without saving");
    yield* changeLanguage("zh", "en-US");
    assert.strictEqual(m(msg("Keep Tianshu open")), "保持天枢开启");
  }).pipe(Effect.ensuring(changeLanguage("en"))),
);
