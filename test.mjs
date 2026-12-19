import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
test("SQLite + GitLab + Pi CLI", { timeout: 90000 }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "pi-integration-"));
  let testedToken = false,
    replay = false;
  let sha = "a".repeat(40),
    calls = [],
    archives = 0,
    comments = [],
    writes = [],
    prior,
    reads = 0;
  let release;
  const hold = new Promise((resolve) => (release = resolve));
  const order = [];
  const mock = http.createServer(async (req, res) => {
    if (req.url === "/v1/models") {
      if (req.headers.authorization !== "Bearer test-secret")
        return res.writeHead(401).end();
      res.setHeader("Content-Type", "application/json");
      return res.end(
        JSON.stringify({
          data: [
            { id: "beta-review" },
            { id: "alpha-review" },
            { id: "alpha-review" },
          ],
        }),
      );
    }
    let raw = "";
    for await (const c of req) raw += c;
    if (req.url.includes("completions")) {
      const body = JSON.parse(raw);
      const tools = (body.tools || []).map((x) => x.function.name);
      if (body.model === "alpha-review") {
        if (req.headers.authorization !== "Bearer test-secret")
          return res.writeHead(401).end();
      } else calls.push(tools);
      const used = body.messages.some((m) => m.role === "tool");
      if (used && raw.includes("answer = 101")) reads++;
      const delta = { role: "assistant" };
      const readTool = tools.includes("read")
        ? "read"
        : tools.includes("repo_read")
          ? "repo_read"
          : null;
      const ask =
        Boolean(readTool) &&
        body.model !== "alpha-review" &&
        !used;
      if (ask)
        delta.tool_calls = [
          {
            index: 0,
            type: "function",
            id: "call_abc",
            function: {
              name: readTool,
              arguments: JSON.stringify({ path: "src/index.js" }),
            },
          },
        ];
      else
        delta.content = JSON.stringify({
          findings: sha.startsWith("a")
            ? [
                {
                  priority: "P1",
                  location: "src/index.js:1",
                  problem: "测试问题",
                  fix: "修复建议",
                },
              ]
            : [],
          resolved: prior && raw.includes(prior) ? [prior] : [],
        });
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (replay && delta.content) {
        assert.ok(raw.includes("审查结果必须使用简体中文"));
        const pos = delta.content.indexOf("测试问题") + 4;
        res.write(
          "data: " +
            JSON.stringify({
              id: "test",
              object: "chat.completion.chunk",
              model: "test",
              choices: [
                {
                  index: 0,
                  delta: {
                    role: "assistant",
                    content: delta.content.slice(0, pos),
                  },
                  finish_reason: null,
                },
              ],
            }) +
            "\n\n",
        );
        delta.content = delta.content.slice(pos);
        await delay(1600);
      }
      return res.end(
        "data: " +
          JSON.stringify({
            id: "test",
            object: "chat.completion.chunk",
            model: "test",
            choices: [
              { index: 0, delta, finish_reason: ask ? "tool_calls" : "stop" },
            ],
          }) +
          "\n\ndata: [DONE]\n\n",
      );
    }
    if (req.url.includes("archive.zip")) {
      archives++;
      return res.end(
        Buffer.from(
          "UEsDBBQAAAAAAAVykl2kD2UfEgAAABIAAAARAAAAcmVwby9zcmMvaW5kZXguanNjb25zdCBhbnN3ZXIgPSAxMDFQSwECFAAUAAAAAAAFcpJdpA9lHxIAAAASAAAAEQAAAAAAAAAAAAAAgAEAAAAAcmVwby9zcmMvaW5kZXguanNQSwUGAAAAAAEAAQA/AAAAQQAAAAAA",
          "base64",
        ),
      );
    }
    const fifo = req.url.match(/merge_requests\/(101|102|103)$/);
    if (fifo) {
      order.push(+fifo[1]);
      if (fifo[1] === "101") await hold;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ state: "closed" }));
    }
    let r = {
      iid: 7,
      state: "opened",
      title: "demo",
      description: "Verify order amount before payment",
      sha,
    };
    if (req.url.includes("/projects?"))
      r = [
        { id: 42, path_with_namespace: "org/demo" },
        { id: 43, path_with_namespace: "org/demo2" },
      ];
    if (req.url.includes("/diffs"))
      r = [
        { new_path: "src/index.js", old_path: "src/index.js", diff: "+diff" },
      ];
    if (req.url.includes("/commits")) r = [{ id: sha, title: "verify" }];
    if (
      req.url.includes("/merge_requests?") &&
      req.url.includes("state=merged")
    )
      r = [{ iid: 13, title: "历史样例", state: "merged" }];
    if (req.url.endsWith("/merge_requests/13"))
      r = {
        ...r,
        iid: 13,
        state: "merged",
        title: "历史样例",
        diff_refs: { head_sha: "c".repeat(40) },
      };
    if (req.url.endsWith("/user")) {
      if (req.headers["private-token"] === "draft-token") testedToken = true;
      r = { id: 1 };
    }
    if (req.url.includes("/notes")) {
      if (req.method !== "GET") {
        writes.push(req.method);
        comments.unshift({
          id: 2,
          author: { id: 1 },
          body: JSON.parse(raw).body,
        });
      }
      r = comments;
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(r));
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  const url = "http://127.0.0.1:" + mock.address().port;
  await fs.writeFile(
    dir + "/models.json",
    JSON.stringify({
      providers: {
        localtest: {
          baseUrl: url + "/v1",
          api: "openai-completions",
          apiKey: "fake",
          models: [{ id: "test", name: "test" }],
        },
      },
    }),
  );
  await fs.writeFile(
    dir + "/reviews.json",
    JSON.stringify(
      Array.from({ length: 200 }, (_, i) => ({
        id: "legacy" + i,
        projectName: "demo",
        mrIid: i + 1,
        mrTitle: "example",
        status: "success",
        findings: [{ id: "x", priority: "P2", problem: "x".repeat(500) }],
      })),
    ),
  );
  const proc = spawn(
    path.resolve(
      process.platform === "win32" ? "pi-agent-cr.exe" : "pi-agent-cr",
    ),
    [],
    {
      env: {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: "18765",
        PI_AGENT_DIR: dir,
        DATA_DIR: dir,
        GITLAB_URL: url,
        GITLAB_TOKEN: "mock",
        CI_REVIEW_TOKEN_42: "ci",
        CR_MAX_CONCURRENT_JOBS: "1",
        STUDIO_ADMIN_TOKEN: "test",
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  t.after(async () => {
    mock.close();
    if (proc.exitCode === null) {
      proc.kill();
      await once(proc, "exit");
    }
    await fs.rm(dir, { recursive: true, force: true });
  });
  await Promise.race([
    once(proc.stdout, "data"),
    once(proc, "exit").then(() => {
      throw Error("startup");
    }),
  ]);
  const root = "http://127.0.0.1:18765";
  async function api(route, data) {
    const res = await fetch(root + "/api/" + route, {
      method: data ? "POST" : "GET",
      headers: { "X-Admin-Token": "test", "X-Gitlab-Token": "ci" },
      body: data && JSON.stringify(data),
    });
    return res.json();
  }
  const boot = await api("studio/bootstrap");
  assert.equal(boot.data[3][0].name, "code-review");
  assert.equal(boot.data[4][0].raw, undefined);
  assert.equal((await fetch(root + "/api/studio/bootstrap")).status, 401);
  if (process.env.UI_CHECK) {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch();
    try {
      const context = await browser.newContext({
        viewport: { width: 1400, height: 900 },
      });
      const p = await context.newPage();
      p.setDefaultTimeout(5000);
      p.on("pageerror", console.error);
      await p.goto(root);
      const click = (name) =>
        p.getByRole("button", { name, exact: true }).first().click();
      await p.locator("input").fill("test");
      await click("登录");
      await click("项目");
      await click("接入项目");
      await p.getByText("org/demo", { exact: true }).click();
      await p.getByText("org/demo2", { exact: true }).click();
      await click("保存");
      await p.getByText("更改已保存").waitFor();
      await p
        .locator("[data-slot=sheet-content]")
        .waitFor({ state: "detached" });
      await click("GitLab 实例");
      await click("连接实例");
      const form = p.locator("[data-slot=sheet-content]");
      await form.locator("input").nth(1).fill(url);
      await form.getByLabel("GitLab Token").fill("draft-token");
      await click("测试连接");
      await form.getByText(/连接成功/).waitFor();
      assert.equal(testedToken, true);
      assert.equal((await api("studio/bootstrap")).data[5].length, 1);
      await click("取消");
      await form.waitFor({ state: "detached" });
      await click("合并请求");
      await p.getByRole("tab", { name: "已合并" }).click();
      await p
        .getByRole("row", { name: /历史样例/ })
        .first()
        .getByRole("button", { name: "审查", exact: true })
        .click();
      assert.equal(
        await form.getByPlaceholder("例如 !145 或 145").inputValue(),
        "13",
      );
      replay = true;
      await click("开始审查");
      await form.waitFor({ state: "detached" });
      await click("收起进度");
      await click("展开进度");
      await p
        .getByText(/测试问题/)
        .first()
        .waitFor({ timeout: 9000 });
      assert.equal(await p.getByText("查看结果", { exact: true }).count(), 0);
      replay = false;
      await p
        .getByText("查看结果", { exact: true })
        .waitFor({ timeout: 13000 });
      await p
        .getByText(/测试问题/)
        .first()
        .waitFor();
      assert.equal(writes.length, 0);
      const historyRecord = (await api("studio/reviews")).reviews[0];
      assert.equal(historyRecord.status, "success");
      assert.equal(historyRecord.mergedTest, true);
      assert.equal(historyRecord.commitSha, "c".repeat(40));
      calls = [];
      await click("关闭进度");

      await click("模型配置");
      assert.equal(await p.getByText("SQLite", { exact: true }).count(), 0);
      await click("删除");
      await p.getByText("该 Provider 仍在使用").waitFor();
      await click("取消");
      await click("添加 Provider");
      const sheet = p.locator("[data-slot=sheet-content]");
      await sheet.locator("input").nth(0).fill("test-add");
      await sheet
        .locator("input")
        .nth(1)
        .fill(url + "/v1");
      await sheet.getByLabel("API Key").fill("test-secret");
      await p.getByText("发现 2 个模型").waitFor();
      await click("测试连接");
      await sheet.getByText(/模型列表可访问/).waitFor();
      await sheet.getByText("alpha-review", { exact: true }).click();
      await click("测试连接");
      await sheet.getByText(/模型调用成功/).waitFor({ timeout: 12000 });
      assert.equal((await api("studio/bootstrap")).data[4].length, 1);
      await click("保存");
      await sheet.waitFor({ state: "detached" });
      await p.getByText("test-add", { exact: true }).waitFor();
      const saved = await api("studio/bootstrap");
      assert.equal(JSON.stringify(saved).includes("test-secret"), false);
      const provider = saved.data[4][1];
      assert.equal(provider.hasKey, true);
      const kept = await api("studio/save", {
        revision: saved.revision,
        kind: 4,
        index: 1,
        data: { ...provider, apiKey: "" },
      });
      assert.equal(kept.data[4][1].hasKey, true);
      const result = await api("studio/models/discover", {
        ...provider,
        index: 1,
      });
      assert.equal(result.models.length, 2);
      await p.reload();
      await click("模型配置");
      const second = await p.context().newPage();
      second.setDefaultTimeout(4000);
      await second.goto(root);
      await second.getByRole("button", { name: "退出", exact: true }).waitFor();
      const cookie = (
        await p.context().cookies(root + "/api/studio/bootstrap")
      ).find((x) => x.name.startsWith("pi_cr_"));
      assert.ok(cookie.httpOnly && cookie.expires > Date.now() / 1000);
      await click("退出");
      await second.getByPlaceholder("管理员令牌").waitFor();
      await second.close();
      assert.equal(
        (
          await fetch(root + "/api/studio/bootstrap", {
            headers: {
              "X-Pi-Studio": "1",
              Cookie: cookie.name + "=" + cookie.value,
            },
          })
        ).status,
        401,
      );
      await p.reload();
      await p.getByPlaceholder("管理员令牌").fill("test");
      await click("登录");
      await click("模型配置");

      await p.getByRole("button", { name: "删除", exact: true }).last().click();
      await click("确认删除");
      await p.getByText("已删除 test-add").waitFor();
      assert.equal((await api("studio/bootstrap")).data[4].length, 1);
      await click("Skill 包");
      await click("查看包");
      await p.getByText("查看原始仓库").waitFor();
      await p.keyboard.press("Escape");
      await p
        .locator("[data-slot=sheet-content]")
        .waitFor({ state: "detached" });
      await click("审查策略");
      await click("配置");
      await p.getByRole("tab", { name: "深度" }).click();
      await p.screenshot({ path: "test-ui.png" });
    } finally {
      await browser.close();
    }
  } else
    await api("studio/save", {
      revision: 1,
      kind: 0,
      index: -1,
      data: {
        instance: 0,
        on: true,
        trigger: "Webhook",
        policy: 0,
        selected: [{ id: 42, name: "org/demo" }],
      },
    });
  const config = await api("studio/bootstrap");
  const project = config.data[0][0];
  assert.ok(project);
  await api("studio/save", {
    revision: config.revision,
    kind: 0,
    index: 0,
    data: { ...project, trigger: "GitLab CI" },
  });
  const ci = () => api("ci/review", { projectId: 42, iid: 7, sha });
  const start = performance.now();
  const result = ci();
  const times = [];
  await Promise.all(
    Array.from({ length: 10 }, async () => {
      for (let i = 0; i < 20; i++) {
        const t = performance.now();
        await api("studio/reviews");
        times.push(performance.now() - t);
      }
    }),
  );
  console.log(
    "200 requests in ms",
    Math.round(performance.now() - start),
    "p95",
    Math.round(times.sort((a, b) => a - b)[189]),
  );
  const first = await result;
  const history = async () => (await api("studio/reviews")).reviews;
  if (first.status !== "success") console.log((await history())[0].error);
  assert.deepEqual(first.priorities, ["P1"]);
  const expectedTools = ["find", "grep", "ls", "read", "subagent", "submit_review"];
  assert.ok(calls.length >= 1);
  for (const names of calls)
    assert.deepEqual([...names].sort(), expectedTools);
  const beforeRepeat = calls.length;
  prior = (await history())[0].findings[0].id;
  await ci();
  assert.equal(calls.length, beforeRepeat);
  sha = "b".repeat(40);
  assert.equal((await ci()).conclusion, "问题已收敛");
  assert.deepEqual(writes, ["POST", "PUT"]);
  const task = await api("studio/run", { project: 0, mr: 7, policy: 1 });
  const beforeDeep = calls.length;
  const events = await fetch(root + "/api/studio/progress?id=" + task.id, {
    headers: { "X-Admin-Token": "test" },
  });
  const stream = await events.text();
  assert.ok(stream.includes('"kind":"tool"'), stream.slice(0, 450));
  assert.ok(stream.includes("read"), stream.slice(0, 450));
  assert.ok(!stream.includes("旧问题："));
  let record;
  for (let i = 0; i < 120; i++) {
    record = (await history()).find((x) => x.id === task.id);
    if (record && !["running", "queued"].includes(record.status)) break;
    await delay(300);
  }
  console.log("deep", record?.status, record?.error, calls, archives, reads);
  assert.equal(record.status, "success");
  assert.equal(archives, 3);
  assert.equal(reads, 3);
  for (const names of calls.slice(beforeDeep))
    assert.deepEqual([...names].sort(), expectedTools);
  assert.equal((await api("studio/bootstrap")).data[0][0].policy, 0);
  const submissions = [];
  for (const mr of [101, 102, 103])
    submissions.push(
      (
        await api("studio/run", {
          project: process.env.UI_CHECK && mr === 102 ? 1 : 0,
          mr,
          policy: 0,
        })
      ).id,
    );
  await delay(250);
  const waiting = await history();
  release();
  assert.deepEqual(order, [101]);
  assert.deepEqual(
    submissions.map((id) => waiting.find((r) => r.id === id).status),
    ["running", "queued", "queued"],
  );
  for (let i = 0; i < 50 && order.length < 3; i++) await delay(50);
  assert.deepEqual(order, [101, 102, 103]);
  console.log("FIFO", order);
});
