import * as NodeAssert from "node:assert/strict";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeTest from "node:test";

// The standalone bridge has no DOM dependency. Use the workspace's mobile test environment.
const mobile = NodeModule.createRequire(new URL("../../apps/mobile/package.json", import.meta.url));
const options = {
  skip:
    !mobile.resolve
      .paths("jsdom")
      .some((path) => NodeFS.existsSync(path + "/jsdom/package.json")) &&
    "Install the mobile workspace dependencies to run DOM interactions",
};
const html = NodeFS.readFileSync(new URL("dashboard.html", import.meta.url), "utf8");
const fixture = {
  environmentId: "env",
  projects: [
    { id: "one", title: "甲项目" },
    { id: "two", title: "乙项目" },
  ],
  threads: [
    { id: "a", projectId: "one", title: "甲问题", phase: "input" },
    { id: "b", projectId: "one", title: "乙问题", phase: "completed" },
    { id: "c", projectId: "two", title: "甲问题", phase: "failed" },
  ],
  events: [{ threadId: "c", at: 1700000000000, phase: "failed" }],
};

async function setup(t, search = "", initialStatus = 200) {
  const { JSDOM } = mobile("jsdom");
  const links = [];
  let status = initialStatus;
  let data = fixture;
  const { window } = new JSDOM(html, {
    url: "https://pocket.test/pocket/" + search,
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(w) {
      w.scrollTo = () => {};
      w.setInterval = () => 0;
      w.HTMLDialogElement.prototype.showModal = function () {
        this.open = true;
        this.dispatchEvent(new w.Event("toggle"));
      };
      w.HTMLDialogElement.prototype.close = function () {
        this.open = false;
      };
      w.document.addEventListener("click", (event) => {
        const a = event.target.closest("a");
        if (a && !event.defaultPrevented) {
          links.push(a.pathname + (a.id === "newChat" ? a.search : ""));
          event.preventDefault();
        }
      });
      w.fetch = async () => ({ status, ok: status === 200, json: async () => data });
    },
  });
  t.after(() => window.close());
  await new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
  const get = (selector) => window.document.querySelector(selector);
  return {
    window,
    get,
    links,
    click: (selector) => get(selector).click(),
    input(value) {
      get("#query").value = value;
      get("#query").dispatchEvent(new window.Event("input"));
    },
    poll(code, payload = fixture) {
      status = code;
      data = payload;
      return window.poll();
    },
  };
}

NodeTest.test(
  "back dismisses one layer at a time, with search counts scoped to the project",
  options,
  async (t) => {
    const { window, click, get, input } = await setup(t);
    click("#projects");
    click("[data-index='1']");
    NodeAssert.equal(get("#sort").hidden, false);
    NodeAssert.equal(get("#projectFiles").hidden, false);
    click("[data-filter='attention']");
    input("乙");
    NodeAssert.equal(get("[data-filter='attention'] strong").textContent, "0");
    NodeAssert.equal(get("#total").textContent, "0 条");
    click("#menu");
    NodeAssert.equal(window.__pocketBack(), true);
    NodeAssert.equal(get("#sheet").open, false);
    NodeAssert.equal(get("#query").value, "乙");
    NodeAssert.equal(window.__pocketBack(), true);
    NodeAssert.equal(get("#total").textContent, "1 条");
    NodeAssert.equal(window.__pocketBack(), true);
    NodeAssert.equal(get("#total").textContent, "2 条");
    NodeAssert.equal(window.__pocketBack(), true);
    NodeAssert.equal(get("#total").textContent, "3 条");
    NodeAssert.equal(window.__pocketBack(), false);
  },
);

NodeTest.test(
  "a transient authorization failure hides private data and restores filters on recovery",
  options,
  async (t) => {
    const { click, input, get, poll } = await setup(t);
    click("#projects");
    click("[data-index='1']");
    input("甲问题");
    click("#events");
    await poll(401);
    NodeAssert.equal(get("#sheet").open, false);
    NodeAssert.doesNotMatch(
      get("main").textContent + get("#sheet").textContent,
      /甲项目|甲问题|乙项目|失效/,
    );
    NodeAssert.equal(get("#query").value, "");
    NodeAssert.equal(get("#query").disabled, true);
    NodeAssert.match(get("#live").textContent, /恢复/);
    await poll(403);
    await poll(200);
    NodeAssert.equal(get("#selected").textContent, "甲项目");
    NodeAssert.equal(get("#query").value, "甲问题");
    NodeAssert.equal(get("#total").textContent, "1 条");
    click("[data-filter='failed']");
    click("#reset");
    NodeAssert.equal(get("#total").textContent, "2 条");
  },
);

NodeTest.test(
  "notification targets fire once, and opening a link dismisses the sheet",
  options,
  async (t) => {
    const { window, get, click, links, poll } = await setup(t, "?threadId=a&focus=input");
    NodeAssert.deepEqual(links, ["/env/a"]);
    NodeAssert.equal(window.location.search, "?focus=input");
    await poll(200);
    NodeAssert.deepEqual(links, ["/env/a"]);
    const opened = NodeEvents.once(get("#sheet"), "toggle");
    NodeAssert.equal(window.__pocketResume(null, true), true);
    await opened;
    NodeAssert.equal(get("#sheet").open, true);
    NodeAssert.match(get("#sheetBody").textContent, /乙项目/);
    click("#sheetBody a");
    NodeAssert.equal(get("#sheet").open, false);
    NodeAssert.deepEqual(links, ["/env/a", "/env/c"]);
    await poll(200);
    NodeAssert.equal(get("#sheet").open, false);
  },
);

NodeTest.test("a cold-start activity request survives a failed first poll", options, async (t) => {
  const { window, get, poll } = await setup(t, "?activity=recent", 503);
  NodeAssert.equal(get("#sheet").open, false);
  await poll(200);
  NodeAssert.equal(window.location.search, "");
  NodeAssert.match(get("#sheetTitle").textContent, /近期动态/);
  NodeAssert.equal(window.__pocketBack(), true);
  await poll(200);
  NodeAssert.equal(window.__pocketBack(), false);
});

NodeTest.test("recovery never restores a private search on another desktop", options, async (t) => {
  const { get, click, input, poll } = await setup(t);
  input("甲问题");
  click("#projects");
  click("[data-index='1']");
  NodeAssert.equal(get("#query").value, "甲问题");
  await poll(401);
  await poll(200, { ...fixture, environmentId: "different" });
  NodeAssert.equal(get("#query").value, "");
  NodeAssert.equal(get("#selected").textContent, "全部项目");
});

NodeTest.test("new chat opens the explicit project and agent picker", options, async (t) => {
  const { get, click, links } = await setup(t);
  click("#projects");
  click("[data-index='1']");
  click("#newChat");
  NodeAssert.deepEqual(links, ["/?pocketStart=1"]);
  NodeAssert.equal(get("#sheet").open, false);
});

NodeTest.test("About requires support from the installed Android app", options, async (t) => {
  const { window, get, click, links } = await setup(t);
  const about = 'a[href="/pocket/about"]';
  click("#menu");
  NodeAssert.equal(get(about), null);
  click("#close");
  window.__pocketCanShowAbout = true;
  click("#menu");
  click(about);
  NodeAssert.deepEqual(links, ["/pocket/about"]);
  NodeAssert.equal(get("#sheet").open, false);
});
