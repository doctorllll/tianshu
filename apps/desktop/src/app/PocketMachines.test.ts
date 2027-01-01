import { describe, expect, it } from "vite-plus/test";
import { PocketDirectory, pocketMachines } from "./PocketMachines.ts";

function doc(url: string) {
  return {
    schemaVersion: 1,
    targets: [
      { _tag: "BearerConnectionTarget", connectionId: "A", environmentId: "B", label: "My PC" },
    ],
    profiles: [
      {
        _tag: "BearerConnectionProfile",
        connectionId: "A",
        environmentId: "B",
        label: "My PC",
        httpBaseUrl: url,
        wsBaseUrl: "wss://invalid.test/not-exported",
      },
    ],
    credentials: [{ token: "never surface this" }],
    remoteDpopTokens: [{ token: "not for a phone" }],
    disabledEnvironmentIds: [] as string[],
  };
}
describe("phone discovery", () => {
  it("only publishes names and private origins, removing duplicates", () => {
    const catalog = doc("http://192.168.5.47:8000/");
    catalog.targets.push(...catalog.targets);
    expect(pocketMachines(JSON.stringify(catalog))).toEqual([
      { name: "My PC", origin: "http://192.168.5.47:8000" },
    ]);
    catalog.disabledEnvironmentIds = ["B"];
    expect(pocketMachines(JSON.stringify(catalog))).toEqual([]);
  });
  it("does not advertise learned, detached or unauthorized routes", () => {
    const d = doc("http://172.16.3.2");
    expect(pocketMachines(JSON.stringify({ ...d, targets: [] }))).toEqual([]);
    expect(
      pocketMachines(JSON.stringify({ ...d, profiles: [{ ...d.profiles[0], learned: true }] })),
    ).toEqual([]);
    expect(pocketMachines(null)).toEqual([]);
    expect(pocketMachines("invalid")).toEqual([]);
  });
  it.each([
    "http://127.0.0.1",
    "https://example.invalid",
    "http://192.168.1.2/auth",
    "http://192.168.1.2?auth=redacted",
    "http://192.168.1.2/#redacted",
    "http://u:p@192.168.1.2",
    "http://169.254.169.254",
    "http://192.168.1.2:0",
    "file:///private",
    "http://8.8.8.8",
    "http://192.168.1.2:99999",
  ])("ignores non-private, credential-bearing or malformed origins %s", (url) => {
    expect(pocketMachines(JSON.stringify(doc(url)))).toEqual([]);
  });
});
describe("Pocket directory handoff", () => {
  it("recovers after a delayed panel, failed delivery and service restart without stale grants", async () => {
    let pointer = "";
    let accepted = false;
    const calls: number[] = [];
    const directory = new PocketDirectory(
      async () => pointer,
      async (_, rows) => {
        calls.push(rows.length);
        return accepted;
      },
    );
    const panel = "http://127.0.0.1:43775/#";
    await directory.sync();
    await directory.update(JSON.stringify(doc("http://192.168.5.47:8000")));
    pointer = "https://example.invalid/";
    await directory.sync();
    expect(calls).toEqual([]);
    pointer = panel + "a".repeat(43);
    await directory.sync();
    accepted = true;
    await directory.sync();
    await directory.sync();
    expect(calls).toEqual([1, 1]);
    pointer = panel + "b".repeat(43);
    await directory.sync();
    await directory.update(null);
    pointer = panel + "c".repeat(43);
    await directory.sync();
    expect(calls).toEqual([1, 1, 1, 0, 0]);
  });
});
