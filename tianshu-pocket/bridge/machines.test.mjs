import * as NodeTest from "node:test";
const { test } = NodeTest;
import * as NodeAssert from "node:assert/strict";
const assert = NodeAssert.default;
import { phoneMachines, sharedMachines } from "./machines.mjs";
import { openPanel } from "./qr.mjs";

test("only the opted-in, paired phone can receive endpoints", () => {
  const safe = { name: "电脑 2", origin: "http://192.168.5.47:8000" };
  const machine = { ...safe, token: "never return me" };
  const list = phoneMachines([machine, machine]);
  assert.deepEqual(list, [safe]);
  assert.deepEqual(sharedMachines(null, "old", list), []);
  assert.deepEqual(sharedMachines({ id: "new" }, "old", list), []);
  assert.deepEqual(sharedMachines({ id: "old" }, null, list), []);
  assert.deepEqual(sharedMachines({ id: "old" }, "old", list), [safe]);
  assert.deepEqual(phoneMachines(Array(13).fill(safe)), []);
  for (const origin of [
    "http://127.0.0.1",
    "http://8.8.8.8",
    "http://invalid.test",
    "http://192.168.5.47/pair#token=redacted",
    "http://192.168.5.47?data=redacted",
    "http://name@192.168.5.47",
    "http://169.254.169.254",
    "file://foo",
    "https://192.168.5.47:0",
  ]) {
    assert.deepEqual(phoneMachines([{ ...safe, origin }]), []);
  }
});

test("local control requires its own token, state returns only count, and consent needs a pairing", async () => {
  let machines = [],
    share = false,
    paired = false;
  const mgr = await openPanel({
    getState: () => ({
      paired,
      machineCount: machines.length,
      shareMachines: share,
      enrollmentCount: 1,
    }),
    setMachines: (rows) => {
      machines = phoneMachines(rows);
    },
    setShare: (enabled) => {
      share = enabled;
    },
    port: 43982,
  });
  try {
    const { origin, hash } = new URL(mgr.url);
    const control = (body, token = hash.slice(1)) =>
      fetch(origin + "/control", {
        method: "POST",
        redirect: "error",
        headers: { origin, authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const action = {
      action: "machines",
      machines: [{ name: "A", origin: "https://192.168.10.2" }],
    };
    assert.equal((await control(action, "bad")).status, 403);
    assert.equal((await control({ action: "shareMachines", enabled: true })).status, 409);
    paired = true;
    assert.equal((await control(action)).status, 200);
    const state = await (await control({ action: "shareMachines", enabled: true })).json();
    assert.equal(state.shareMachines, true);
    assert.equal(state.machineCount, 1);
    assert.equal(state.enrollmentCount, 1);
    assert.ok(!JSON.stringify(state).includes("192.168."));
    assert.equal(
      (await (await control({ action: "shareMachines", enabled: false })).json()).enrollmentCount,
      0,
    );
    assert.equal(
      (await (await control({ action: "shareMachines", enabled: false })).json()).shareMachines,
      false,
    );
  } finally {
    mgr.close();
  }
});
import { phoneEnrollment } from "./machines.mjs";
test("only native paired resume for a matching opted-in directory may enroll a phone", () => {
  const session = { id: "current" },
    row = { name: "电脑甲", origin: "http://192.168.7.50:4000" };
  const policy = {
    phone: "current",
    nodes: [{ origin: row.origin, secret: "a".repeat(43), cert: "b".repeat(510) }],
  };
  for (const [id, allowed, rows] of [
    ["other", "other", [row]],
    ["current", null, [row]],
    ["current", "current", []],
    ["current", "current", [{ ...row, origin: "http://localhost" }]],
  ]) {
    assert.deepEqual(phoneEnrollment({ id }, allowed, rows, policy), []);
  }
  const rows = phoneEnrollment(session, session.id, [row], policy, 345000);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].direct, "https://192.168.7.50:43774");
  assert.equal(rows[0].code.length, 32);
  assert.equal(rows[0].until, 900000);
  assert.ok(!JSON.stringify(rows).includes(policy.nodes[0].secret));
  assert.notEqual(
    rows[0].code,
    phoneEnrollment(session, session.id, [row], policy, 600000)[0].code,
  );
});
