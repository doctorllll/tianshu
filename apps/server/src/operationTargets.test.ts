import { assert, describe, it } from "@effect/vitest";
import { AuthAdministrativeClientScopes, AuthSessionId } from "@t3tools/contracts";
import type { AuthenticatedSession } from "./auth/EnvironmentAuth.ts";
import {
  loadOperationTargets,
  permitsOperation,
  permitsScheduledOperation,
  projectNativeOperation,
} from "./operationTargets.ts";

const config = { mode: "desktop", settingsPath: "settings.json" } as const;
const desktop: AuthenticatedSession = {
  method: "bearer-access-token",
  sessionId: AuthSessionId.make("desktop"),
  subject: "desktop-bootstrap",
  scopes: AuthAdministrativeClientScopes,
};
const phone: AuthenticatedSession = {
  method: "bearer-access-token",
  sessionId: AuthSessionId.make("00000000-0000-7000-8000-000000000001"),
  subject: "tianshu-pocket",
  scopes: ["orchestration:operate", "orchestration:read", "filesystem:read"],
};
const target = { id: "node-a", label: "电脑甲 (A-1.2)" };
const file = { version: 1, phoneSessionId: phone.sessionId, targets: [target] };
const json = () => JSON.stringify(file);

describe("local operation target visibility", () => {
  it("returns only the public fields to the local desktop and the pinned pocket session", () => {
    for (const session of [desktop, phone]) {
      const targets = loadOperationTargets(config, session, (path) => {
        assert.equal(path, "operation-targets.json");
        return json();
      });
      assert.deepEqual(targets, [target]);
    }
  });

  it("requires an explicit cookie method, the exact session and only the pocket scopes", () => {
    const cookie: AuthenticatedSession = {
      ...phone,
      method: "browser-session-cookie",
      subject: "one-time-token",
    };
    const legacy = () => JSON.stringify({ ...file, phoneSessionMethod: "browser-session-cookie" });
    const bearer = () => JSON.stringify({ ...file, phoneSessionMethod: "bearer-access-token" });
    assert.deepEqual(loadOperationTargets(config, cookie, legacy), [target]);
    assert.deepEqual(loadOperationTargets(config, desktop, legacy), [target]);
    assert.deepEqual(loadOperationTargets(config, phone, bearer), [target]);
    assert.isUndefined(loadOperationTargets(config, cookie, json));
    assert.isUndefined(loadOperationTargets(config, cookie, bearer));
    assert.isUndefined(loadOperationTargets(config, phone, legacy));
    const denied: AuthenticatedSession[] = [
      { ...cookie, subject: "mcp-client" },
      { ...cookie, sessionId: AuthSessionId.make("00000000-0000-7000-8000-000000000002") },
      { ...cookie, scopes: [...cookie.scopes, "settings:write"] },
      { ...cookie, scopes: ["orchestration:read", "orchestration:operate"] },
      { ...cookie, scopes: ["filesystem:read", "orchestration:read", "settings:write"] },
      { ...cookie, scopes: ["filesystem:read", "orchestration:operate", "settings:write"] },
    ];
    for (const session of denied) assert.isUndefined(loadOperationTargets(config, session, legacy));
  });

  it("rejects other sessions, generic grants, labels, and links", () => {
    const denied: AuthenticatedSession[] = [
      { ...desktop, subject: "one-time-token" },
      { ...desktop, subject: "mcp-client" },
      { ...desktop, method: "browser-session-cookie" },
      { ...desktop, scopes: phone.scopes },
      { ...desktop, scopes: [...phone.scopes, "providers:manage", "settings:write"] },
      { ...phone, subject: "one-time-token" },
      { ...phone, scopes: ["orchestration:read"] },
      { ...phone, sessionId: AuthSessionId.make("00000000-0000-7000-8000-000000000002") },
      { ...phone, method: "dpop-access-token" },
    ];
    for (const session of denied) {
      assert.isUndefined(loadOperationTargets(config, session, json));
    }
    assert.isUndefined(loadOperationTargets({ ...config, mode: "web" }, desktop, json));
  });

  it("fails closed on absent, malformed or ambiguous private data", () => {
    const invalid = [
      null,
      "{",
      json().replace("{", '{"version":1,'),
      ...[
        { ...file, version: 2 },
        { ...file, phoneSessionId: " " },
        { ...file, phoneSessionMethod: "cookie" },
        { ...file, targets: [] },
        { ...file, targets: [target, { ...target, label: "Other" }] },
        { ...file, targets: [target, { ...target, id: "other" }] },
        { ...file, targets: [{ ...target, host: "invalid" }] },
        ...["", "-node", "Bad", "a".repeat(33), "node/a"].map((id) => ({
          ...file,
          targets: [{ ...target, id }],
        })),
        ...["", " ", " leading", "a".repeat(27), "x@y", "a\nb"].map((label) => ({
          ...file,
          targets: [{ ...target, label }],
        })),
      ].map((value) => JSON.stringify(value)),
    ];
    for (const raw of invalid) assert.isUndefined(loadOperationTargets(config, desktop, () => raw));
  });
});

it("checks the authenticated session again on dispatch, after the picker was rendered", () => {
  const text = "Inspect\n\n[Tianshu SSH · node-a]";
  assert.isTrue(permitsOperation(text, config, phone, json));
  assert.isFalse(
    permitsOperation(text, config, { ...phone, sessionId: AuthSessionId.make("another") }, json),
  );
  assert.isFalse(permitsOperation(text, config, desktop, () => null));
  assert.isTrue(permitsOperation("Hi", config, phone, () => null));
});
it("does not let webhook data change the operation target or run a removed target", () => {
  const text = "Inspect\n\n[Tianshu SSH · node-a]";
  assert.isTrue(permitsScheduledOperation(text, text, config, json));
  assert.isFalse(permitsScheduledOperation("Inspect", text, config, json));
  assert.isFalse(permitsScheduledOperation(text, "Inspect", config, json));
  assert.isFalse(permitsScheduledOperation(text, text, config, () => null));
  assert.isTrue(permitsScheduledOperation("Inspect", "Result", undefined));
});

describe("native operation turns", () => {
  const label = "\n\n[Tianshu SSH · node-a]";
  const allow = (text: string) => permitsOperation(text, config, desktop, json);
  it("projects one selected direct message without executing it", () => {
    const plain = "list files";
    assert.deepEqual(
      projectNativeOperation(plain, true, () => false),
      { text: plain },
    );
    const handled = projectNativeOperation(plain + label, true, allow);
    assert.include(handled.text ?? "", "tianshu-operate");
    assert.isTrue(handled.text?.endsWith(plain));
  });
  it("never routes delegated, unknown, repeated or oversized targets", () => {
    for (const text of [
      "foo" + label + label,
      "/help" + label,
      label,
      "x" + label.replace("node-a", "node-b"),
    ])
      assert.equal(projectNativeOperation(text, true, allow).reason, "blocked");
    assert.equal(projectNativeOperation("x" + label, false, allow).reason, "blocked");
    assert.equal(projectNativeOperation("x" + label, true, () => false).reason, "blocked");
    assert.equal(projectNativeOperation("x".repeat(16200) + label, true, allow).reason, "tooLarge");
  });
});
