// This list is supplied by the local app. Never probe hosts or forward a desktop credential.
export function phoneMachines(input) {
  if (!Array.isArray(input) || input.length > 12) return [];
  const result = [];
  for (const row of input) {
    const { name, origin } = row ?? {};
    if (
      typeof name !== "string" ||
      !/^[\p{L}\p{N} _().（）-]{1,26}$/u.test(name) ||
      !/[\p{L}\p{N}]/u.test(name) ||
      typeof origin !== "string" ||
      origin.length > 64
    )
      continue;
    try {
      const url = new URL(origin);
      if (
        url.origin !== origin ||
        !/^https?:$/.test(url.protocol) ||
        url.port === "0" ||
        !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(url.hostname)
      )
        continue;
      const [a, b] = url.hostname.split(".").map(Number);
      if (
        a !== 10 &&
        !(a === 172 && b >= 16 && b <= 31) &&
        !(a === 192 && b === 168) &&
        !(a === 100 && b >= 64 && b <= 127)
      )
        continue;
      if (!result.some((m) => m.origin === origin)) result.push({ name, origin });
    } catch {
      /* Ignore non-origins. */
    }
  }
  return result;
}

export function sharedMachines(active, allowedId, machines) {
  return active && typeof allowedId === "string" && active.id === allowedId ? machines : [];
}

import * as NodeCrypto from "node:crypto";
const { createHmac } = NodeCrypto;

// A grant is accepted once by its own gateway. Only the pinned Android resume
// obtains it. Do not expose the profile, secret or grants to the panel or WebView.
export function fleetCode(secret, direct, slot) {
  return createHmac("sha256", Buffer.from(secret, "base64url"))
    .update("pocket-join-v1\n" + direct + "\n" + slot)
    .digest()
    .subarray(0, 24)
    .toString("base64url");
}
export function phoneEnrollment(active, allowedId, directory, profile, now = Date.now()) {
  if (
    !active ||
    active.id !== profile?.phone ||
    active.id !== allowedId ||
    !Array.isArray(profile?.nodes) ||
    profile.nodes.length > 12
  )
    return [];
  const slot = Math.floor(now / 300000);
  const entries = [];
  for (const { name, origin } of phoneMachines(directory)) {
    const rows = profile.nodes.filter((n) => n?.origin === origin);
    if (rows.length !== 1) continue;
    const { cert, secret } = rows[0];
    if (
      typeof cert !== "string" ||
      !/^[A-Za-z0-9+/]{240,2400}={0,2}$/.test(cert) ||
      typeof secret !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(secret)
    )
      continue;
    const direct = "https://" + new URL(origin).hostname + ":43774";
    entries.push({
      name,
      direct,
      relay: "",
      cert,
      code: fleetCode(secret, direct, slot),
      until: (slot + 2) * 300000,
    });
  }
  return entries;
}
