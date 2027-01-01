import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  verifiedApkBytes,
  apkSummary,
  bridgeFingerprint,
  createApkStore,
  resolveBundledApk,
} from "./apk.mjs";

function fakeApkBytes(tag = "v1") {
  return Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("fake-apk-" + tag)]);
}

function makeTempRoot() {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pocket-apk-test-"));
  NodeFS.writeFileSync(
    NodePath.join(dir, "package.json"),
    JSON.stringify({ name: "tianshu-pocket", version: "0.5.2" }),
  );
  NodeFS.mkdirSync(NodePath.join(dir, "builds"), { recursive: true });
  return dir;
}

NodeTest.test("resolves verified APK from pocket-manifest.json and exposes apkSummary", () => {
  const root = makeTempRoot();
  try {
    const bytes = fakeApkBytes("b8");
    const sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
    NodeFS.writeFileSync(NodePath.join(root, "builds", "Tianshu-Pocket-0.5.2.apk"), bytes);
    NodeFS.writeFileSync(
      NodePath.join(root, "builds", "pocket-manifest.json"),
      JSON.stringify({
        versionCode: 108,
        versionName: "0.5.2",
        sha256,
        size: bytes.length,
        fileName: "Tianshu-Pocket-0.5.2.apk",
      }),
    );

    const resolved = resolveBundledApk(root);
    NodeAssert.ok(resolved);
    NodeAssert.equal(resolved.versionCode, 108);
    NodeAssert.equal(resolved.versionName, "0.5.2");
    NodeAssert.equal(resolved.sha256, sha256);
    NodeAssert.equal(resolved.size, bytes.length);
    NodeAssert.deepEqual(verifiedApkBytes(resolved), bytes);
    NodeFS.writeFileSync(resolved.path, fakeApkBytes("b9"));
    NodeAssert.equal(verifiedApkBytes(resolved), null);
    NodeAssert.deepEqual(apkSummary(resolved), {
      versionCode: 108,
      versionName: "0.5.2",
      sha256,
      size: bytes.length,
    });
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});

NodeTest.test("rejects tampered manifest digest without falling back to an older APK", () => {
  const root = makeTempRoot();
  try {
    const bytes = fakeApkBytes("tamper");
    NodeFS.writeFileSync(NodePath.join(root, "builds", "Tianshu-Pocket-0.5.2.apk"), bytes);
    NodeFS.writeFileSync(
      NodePath.join(root, "builds", "pocket-manifest.json"),
      JSON.stringify({
        versionCode: 108,
        versionName: "0.5.2",
        sha256: "0".repeat(64),
        size: bytes.length,
        fileName: "Tianshu-Pocket-0.5.2.apk",
      }),
    );

    const resolved = resolveBundledApk(root);
    NodeAssert.equal(resolved, null);
    NodeAssert.equal(apkSummary(resolved), null);
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});

NodeTest.test(
  "createApkStore refreshes when pocket-manifest.json updates and bridgeFingerprint is stable",
  () => {
    const root = makeTempRoot();
    try {
      const store = createApkStore(root);
      NodeAssert.equal(store.current(), null);

      const bytes = fakeApkBytes("fresh");
      const sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
      NodeFS.writeFileSync(NodePath.join(root, "builds", "Tianshu-Pocket-0.5.2.apk"), bytes);
      NodeFS.writeFileSync(
        NodePath.join(root, "builds", "pocket-manifest.json"),
        JSON.stringify({
          versionCode: 109,
          versionName: "0.5.2",
          sha256,
          size: bytes.length,
          fileName: "Tianshu-Pocket-0.5.2.apk",
        }),
      );

      const next = store.current();
      NodeAssert.ok(next);
      NodeAssert.equal(next.versionCode, 109);
      NodeAssert.equal(bridgeFingerprint(root).length, 16);
      NodeAssert.equal(bridgeFingerprint(root), bridgeFingerprint(root + "/."));
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  },
);
