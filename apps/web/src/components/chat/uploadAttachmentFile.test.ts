import { testUiLocale } from "../../../test/uiLocale";
import { describe, expect, it } from "vite-plus/test";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts";

import { prepareAttachmentFile } from "./uploadAttachmentFile";

describe("prepareAttachmentFile", () => {
  it("classifies supported images and normalizes unknown image MIME types from filename", () => {
    const png = new File([new Uint8Array([1, 2, 3])], "wireframe.png", { type: "image/png" });
    expect(prepareAttachmentFile(png)).toEqual({
      ok: true,
      prepared: { kind: "image", file: png, mimeType: "image/png" },
    });

    const unnamedMime = new File([new Uint8Array([4, 5])], "photo.jpg", { type: "" });
    const prepared = prepareAttachmentFile(unnamedMime);
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      expect(prepared.prepared.kind).toBe("image");
      expect(prepared.prepared.mimeType).toBe("image/jpeg");
    }
  });

  it("treats non-raster files and SVG as file attachments, and rejects unsupported images", () => {
    const svg = new File(["<svg/>"], "diagram.svg", { type: "image/svg+xml" });
    expect(prepareAttachmentFile(svg)).toMatchObject({
      ok: true,
      prepared: { kind: "file", mimeType: "image/svg+xml" },
    });

    const customImage = new File([new Uint8Array([1, 2])], "legacy.ximg", {
      type: "image/x-custom",
    });
    expect(prepareAttachmentFile(customImage)).toEqual({
      ok: false,
      reason: "Unsupported image format.",
    });
  });

  it("rejects empty files and oversized images", () => {
    const empty = new File([], "notes.txt", { type: "text/plain" });
    expect(prepareAttachmentFile(empty)).toEqual({
      ok: false,
      reason: "Empty files cannot be attached.",
    });

    const huge = new File([new Uint8Array(10)], "big.png", { type: "image/png" });
    Object.defineProperty(huge, "size", { value: PROVIDER_SEND_TURN_MAX_IMAGE_BYTES + 1 });
    const res = prepareAttachmentFile(huge);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("limit");
  });
});

it("translates attachment errors while leaving file data alone", () => {
  using _locale = testUiLocale("zh-CN");
  const file = new File([], "Notes.docx");
  expect(prepareAttachmentFile(file)).toEqual({ ok: false, reason: "不能添加空文件。" });
  expect(file.name).toBe("Notes.docx");
});
