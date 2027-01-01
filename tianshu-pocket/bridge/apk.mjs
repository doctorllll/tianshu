import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const MAX_APK_BYTES = 100 * 1024 * 1024;
const ZIP_LOCAL_FILE_MAGIC = 0x04034b50;
const SAFE_VERSION_NAME = /^[0-9A-Za-z._+-]{1,40}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export function readPocketPackageVersion(root) {
  try {
    const pkg = JSON.parse(NodeFS.readFileSync(NodePath.join(root, "package.json"), "utf8"));
    if (typeof pkg?.version === "string" && SAFE_VERSION_NAME.test(pkg.version)) {
      return pkg.version;
    }
  } catch {}
  return "0.5.2";
}

function hashAndVerifyApk(filePath, expectedSize, expectedSha) {
  const stat = NodeFS.lstatSync(filePath);
  if (!stat.isFile() || stat.size < 4 || stat.size > MAX_APK_BYTES) return null;
  if (expectedSize !== undefined && stat.size !== expectedSize) return null;
  const bytes = NodeFS.readFileSync(filePath);
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== ZIP_LOCAL_FILE_MAGIC) return null;
  const sha256 = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
  if (expectedSha !== undefined && sha256 !== expectedSha) return null;
  return { size: bytes.length, sha256, mtimeMs: stat.mtimeMs };
}

export function resolveBundledApk(root) {
  const buildsDir = NodePath.join(root, "builds");
  const manifestPath = NodePath.join(buildsDir, "pocket-manifest.json");
  if (NodeFS.existsSync(manifestPath)) {
    try {
      const source = NodeFS.lstatSync(manifestPath);
      if (!source.isFile() || source.size > 4096) return null;
      const parsed = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8"));
      const versionCode = parsed?.versionCode;
      const versionName = parsed?.versionName;
      const sha256 = typeof parsed?.sha256 === "string" ? parsed.sha256.toLowerCase() : "";
      const size = parsed?.size;
      const fileName = parsed?.fileName;
      if (
        Number.isSafeInteger(versionCode) &&
        versionCode > 0 &&
        typeof versionName === "string" &&
        /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(versionName) &&
        SHA256_HEX.test(sha256) &&
        Number.isInteger(size) &&
        size > 4 &&
        size <= MAX_APK_BYTES &&
        typeof fileName === "string" &&
        fileName === `Tianshu-Pocket-${versionName}.apk`
      ) {
        const filePath = NodePath.join(buildsDir, fileName);
        const verified = hashAndVerifyApk(filePath, size, sha256);
        if (verified) {
          return {
            path: filePath,
            fileName,
            versionCode,
            versionName,
            sha256: verified.sha256,
            size: verified.size,
          };
        }
      }
    } catch {}
  }

  // A missing or invalid release manifest must never serve an older APK.
  return null;
}

export function verifiedApkBytes(info) {
  const stat = NodeFS.lstatSync(info.path);
  if (!stat.isFile() || stat.size !== info.size || stat.size > MAX_APK_BYTES) return null;
  const bytes = NodeFS.readFileSync(info.path);
  if (
    bytes.length !== info.size ||
    NodeCrypto.createHash("sha256").update(bytes).digest("hex") !== info.sha256
  )
    return null;
  return bytes;
}

export function apkSummary(info) {
  if (!info || !Number.isInteger(info.versionCode) || info.versionCode <= 0) return null;
  return {
    versionCode: info.versionCode,
    versionName: info.versionName,
    sha256: info.sha256,
    size: info.size,
  };
}

export function createApkStore(root) {
  const buildsDir = NodePath.join(root, "builds");
  const manifestPath = NodePath.join(buildsDir, "pocket-manifest.json");
  let lastKey = null;
  let cached = null;

  function statKey() {
    try {
      const m = NodeFS.statSync(manifestPath);
      return `m:${m.mtimeMs}:${m.size}`;
    } catch {}
    try {
      const d = NodeFS.statSync(buildsDir);
      return `d:${d.mtimeMs}`;
    } catch {
      return "none";
    }
  }

  return {
    current() {
      const key = statKey();
      if (key !== lastKey) {
        cached = resolveBundledApk(root);
        lastKey = key;
      }
      return cached;
    },
  };
}

export function bridgeFingerprint(root) {
  return NodeCrypto.createHash("sha256").update(NodePath.resolve(root)).digest("hex").slice(0, 16);
}
