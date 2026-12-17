import assert from "node:assert/strict";
import test from "node:test";
import { deliver, paragraph, replace, status } from "./next-guide-edits.mjs";

const source =
  '---\ntitle: 中文指南\n---\n\n参阅[概览](/zh/basic/next/start)。\n\n## 设置\n\n选择一个操作。\n\n<img src="/example.png" />\n';
const before = "选择一个操作。";
const after = "选择**只读**，核对仓库可以使用的方法。";

test("only replaces one unique top-level Chinese paragraph and preserves MDX and the last newline", () => {
  const last = source.split("\n\n<img")[0] + "\n";
  for (const page of [
    last,
    source,
    source +
      "\n在项目目录外用 `teable-next audit --project <项目ID>` 指定项目。\n",
    source + "\n> 提示\n\n<Warning>\n注意风险。\n</Warning>\n",
    source + '\n<Columns cols={2}>\n<img src="/a.png" />\n</Columns>\n',
    source +
      '\n<AccordionGroup>\n  <Accordion title="操作">\n    提示\n  </Accordion>\n</AccordionGroup>\n',
  ]) {
    assert.equal(replace(page, before, after), page.replace(before, after));
  }
  for (const page of [
    source.replace(before, "其他内容。"),
    source + "\n" + before + "\n",
  ]) {
    assert.throws(() => replace(page, before, after));
  }
  for (const next of [
    null,
    before,
    "Only an English edit.",
    "文".repeat(141),
    { en: "oops" },
  ]) {
    assert.throws(() => replace(source, before, next));
  }
});

test("keeps the exact inline guide links and refuses inserted links, images, changes of order or destination", () => {
  const a = "[发布前](/zh/basic/next/publish)";
  const b = "[权限](/zh/basic/next/permissions)";
  const old = "打开历史记录。" + a + "检查" + b + "。";
  const next = "历史记录只列出此项目的对话。" + a + "检查" + b + "。";
  const page = source.replace(before, old);
  assert.equal(replace(page, old, next), page.replace(old, next));
  for (const change of [
    next + a,
    next.replace(a, ""),
    next.replace("发布前", "发布"),
    next.replace("/publish", "/actions"),
    next.replace("zh/", "en/"),
    next.replace(a, "!" + a),
    next.replace(a, "**`" + a + "`**"),
    b + "与" + a,
    next + "[链接](javascript:alert(0))",
  ]) {
    assert.throws(() => replace(page, old, change));
  }
  assert.throws(() => replace(source, before, next));
});

test("only bounded paragraphs with inline identifiers and bold labels are accepted", () => {
  for (const v of [
    "<Script />",
    "{content}",
    "Read [this](/other)",
    "user@example.org",
    "a\nb\nc\nd",
    "---\n\ndesc",
    "## Header",
    "- Other",
    "export const code=0",
    "See https://example.org",
    "**incomplete",
    "Add &lt;div",
    "value " + "1".repeat(35),
    "raw `command",
    "x".repeat(1900),
  ]) {
    assert.equal(paragraph(v), false, v.slice(0, 32));
  }
  assert.ok(paragraph("把 **API Key** 存在服务端环境变量 `TEABLE_TOKEN` 中。"));
  assert.ok(paragraph("Nur **Lesen** für `records.*` auswählen."));

  assert.throws(() => replace(source, before, null));
});

test("matches receipts to bot-owned pull requests and marks head changes for review", () => {
  const item = { id: 4, page: "api", source: "b".repeat(40) };
  const pull = {
    number: 82,
    user: { login: "github-actions[bot]" },
    head: {
      ref: "next-guide/api-4-bbbbbbbb",
      repo: { full_name: "teableio/docs" },
      sha: "a".repeat(40),
    },
    base: { ref: "codex/teable-next-user-guide" },
    state: "open",
  };
  assert.equal(status(item, pull), "待核实");
  assert.equal(status({ ...item, proof: pull.head.sha }, pull), "已写入分支");
  const sent = {
    ...item,
    proof: pull.head.sha,
    link: "https://github.com/teableio/docs/pull/82",
  };
  assert.equal(status(sent, { ...pull, state: "closed" }), "已关闭");
  assert.equal(
    status(sent, { ...pull, state: "closed", merged_at: "2026-12-16" }),
    "已合并",
  );
  assert.equal(
    status(sent, { ...pull, head: { ...pull.head, sha: "d".repeat(40) } }),
    "待核实",
  );
  assert.throws(() => status(sent, { ...pull, user: { login: "other" } }));
  assert.throws(() => status(sent, { ...pull, base: { ref: "other" } }));
  assert.throws(() =>
    status(sent, {
      ...pull,
      head: { ...pull.head, repo: { full_name: "other/docs" } },
    }),
  );
});

test("requires top-level prose and rejects contact data before creating any ref", () => {
  for (const wrap of [
    "```text\n\n" + before + "\n\n```",
    "<Note>\n\n" + before + "\n\n</Note>",
    "<!--\n\n" + before + "\n\n-->",
  ]) {
    assert.throws(() => replace(source.replace(before, wrap), before, after));
  }
  for (const s of [
    "拨打 13800000000。",
    "拨打 １３８００００００００。",
    "联系 １３８－００００－００００。",
    "联系 138　0000　0000。",
    "账号 demo＠example．org 登录。",
    "使用 TEABLE_TOKEN=Demo1234 登录。",
    "اتصل بالرقم ١٣٨٠٠٠٠٠٠٠٠.",
    "打开 projects.example.cn/dev。",
    "在 bseExample0123456789 项目中查看。",
    "拨打 +1 (555) 000-0000。",
  ])
    assert.equal(paragraph(s), false);
});

test("records the proposed commit before creating the branch and refuses a different head on retry", async (t) => {
  const { deliver } = await import("./next-guide-edits.mjs");
  const sha = "b".repeat(40),
    proof = "c".repeat(40),
    changed = "d".repeat(40);
  const subject = { id: 4, page: "api", source: sha, before };
  const ref = "next-guide/api-4-bbbbbbbb";
  const actions = [];
  const seen = [];
  let head,
    prior = [],
    limit = false,
    missing = false;
  const previous = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  process.env.ACTIONS_ID_TOKEN_REQUEST_URL = "https://test.invalid/id";
  t.after(() => {
    if (previous) process.env.ACTIONS_ID_TOKEN_REQUEST_URL = previous;
    else delete process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  });
  const empty = new Response(null, { status: 404 });
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const u = new URL(url),
      path = u.pathname.replace(/^\/repos\/teableio\/docs\//, ""),
      body = options.body && JSON.parse(options.body);
    if (u.hostname === "test.invalid") return Response.json({ value: "mock" });
    if (u.hostname === "web--pm.teable.site") {
      const { event, fields } = body;
      if (event === "guideReceipt") {
        seen.push(fields);
        actions.push(fields.state);
      }
      return Response.json({
        event,
        protocol: "pm-release-v1",
        result: event === "guideProofread" ? { after } : {},
      });
    }
    assert.equal(u.hostname, "api.github.com");
    if (path === "pulls/82") return Response.json(prior[0]);
    if (path === "pulls" && body) {
      actions.push("open");
      prior = [
        {
          number: 82,
          user: { login: "github-actions[bot]" },
          head: { ref, repo: { full_name: "teableio/docs" }, sha: head },
          base: { ref: "main" },
          state: "open",
        },
      ];
      return Response.json(prior[0]);
    }
    if (path === "pulls" && u.searchParams.get("state") === "all")
      return Response.json(prior);
    if (path === "pulls") {
      const fork = {
        head: {
          repo: { full_name: "other/docs" },
          ref: "next-guide/api-1-other",
        },
      };
      const current = {
        head: {
          repo: { full_name: "teableio/docs" },
          ref: "next-guide/api-1-page",
        },
      };
      if (u.searchParams.get("page") === "1")
        return Response.json(new Array(100).fill(fork));
      return Response.json(limit ? [current] : []);
    }
    if (path === "git/ref/heads/main")
      return Response.json({ object: { sha } });
    if (path.startsWith("contents/")) {
      const lang = path.split("/")[1];
      assert.equal(lang, "zh");
      if (missing && path.endsWith("/api.mdx")) return empty.clone();
      return Response.json({
        type: "file",
        size: 200,
        encoding: "base64",
        content: Buffer.from(source).toString("base64"),
      });
    }
    if (path === "git/ref/heads/" + ref)
      return head ? Response.json({ object: { sha: head } }) : empty.clone();
    if (path === "git/commits/" + sha) return Response.json({ tree: { sha } });
    if (path === "git/commits/" + proof)
      return Response.json({ parents: [{ sha }] });
    if (path === "git/trees") {
      assert.deepEqual(
        body.tree.map((f) => f.path),
        ["zh/basic/next/api.mdx"],
      );
      for (const row of body.tree) {
        const lang = row.path.split("/")[0];
        assert.equal(row.content, source.replace(before, after));
        assert.equal(row.path, lang + "/basic/next/api.mdx");
      }
      return Response.json({ sha });
    }
    if (path === "git/commits") return Response.json({ sha: proof });
    if (path === "git/refs") {
      assert.equal(body.sha, proof);
      actions.push("branch");
      head = proof;
      return Response.json(body);
    }
    throw Error("Unexpected request");
  });
  limit = true;
  await deliver({ ...subject }, false);
  assert.deepEqual(actions, []);
  limit = false;
  missing = true;
  await deliver({ ...subject }, false);
  assert.deepEqual(actions.splice(0), ["待核实"]);
  missing = false;
  head = changed;
  await deliver({ ...subject }, false);
  assert.deepEqual(actions.splice(0), ["待核实"]);
  head = undefined;
  await deliver({ ...subject }, false);
  assert.deepEqual(actions.splice(0), [
    "待同步",
    "branch",
    "open",
    "已写入分支",
  ]);
  assert.equal(seen.at(-2).after, after);
  assert.equal(seen.at(-2).before, before);
  await deliver({ ...subject, proof }, false);
  assert.deepEqual(actions.splice(0), ["已写入分支"]);
  prior[0].head.sha = changed;
  prior[0].merged_at = "2026-12-17";
  await deliver({ ...subject, proof }, false);
  assert.deepEqual(actions.splice(0), ["待核实"]);
  assert.equal(seen.at(-1).proof, proof);
  prior[0].base.ref = "outside";
  await deliver(
    { ...subject, proof, link: "https://github.com/teableio/docs/pull/82" },
    true,
  );
  assert.deepEqual(actions.splice(0), ["待核实"]);
  assert.equal(seen.at(-1).pull, 82);
});
test("only a merged same-repository review of the Chinese page on the recorded baseline resolves a hold", async (t) => {
  const { reconcile } = await import("./next-guide-edits.mjs");
  const original = "3".repeat(40),
    head = "4".repeat(40),
    merge = "5".repeat(40);
  const repo = { full_name: "teableio/docs" };
  const pull = {
    number: 82,
    user: { type: "User" },
    state: "closed",
    merged_at: "2026-12-15T12:00:00Z",
    head: { ref: "next-guide/review/api-4", repo, sha: head },
    base: { ref: "codex/teable-next-user-guide", repo, sha: original },
    merge_commit_sha: merge,
  };
  const item = { id: 4, page: "api", source: original };
  const previous = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  process.env.ACTIONS_ID_TOKEN_REQUEST_URL = "https://test.invalid/id";
  t.after(() => {
    if (previous) process.env.ACTIONS_ID_TOKEN_REQUEST_URL = previous;
    else delete process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  });
  let prs = [pull],
    history = "ahead",
    published = false,
    cosmetic = "",
    touched = ["zh", "en"],
    stale = false,
    lost = false;
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, opts = {}) => {
    const u = new URL(url);
    if (u.hostname === "test.invalid")
      return Response.json({ value: "signed" });
    if (u.hostname === "web--pm.teable.site") {
      const data = JSON.parse(opts.body);
      seen.push(data);
      return Response.json({
        protocol: "pm-release-v1",
        event: data.event,
        result: {},
      });
    }
    assert.equal(u.hostname, "api.github.com");
    assert.equal(opts.method, "GET");
    const path = u.pathname.replace(/^\/repos\/teableio\/docs\//, "");
    if (path === "pulls") {
      assert.equal(
        u.searchParams.get("head"),
        "teableio:next-guide/review/api-4",
      );
      assert.equal(u.searchParams.get("state"), "closed");
      assert.equal(u.searchParams.get("per_page"), "100");
      const offset = (Number(u.searchParams.get("page")) - 1) * 100;
      return Response.json(prs.slice(offset, offset + 100));
    }
    if (path.startsWith("git/ref/heads/"))
      return Response.json({
        object: { sha: path.endsWith("/main") ? "9".repeat(40) : original },
      });
    if (path === "pulls/82/files")
      return Response.json(
        touched.map((l) => ({
          filename: `${l}/basic/next/api.mdx`,
          status: "modified",
        })),
      );
    if (path === `compare/${original}...${head}`)
      return Response.json({ status: history });
    if (path.startsWith("contents/")) {
      const sha = u.searchParams.get("ref"),
        lang = path.split("/")[1];
      if (path.endsWith("/start.mdx") && sha === "9".repeat(40) && !published)
        return new Response(null, { status: 404 });
      const modified =
        sha !== original &&
        !(stale && lang === "zh") &&
        !(lost && sha === merge && lang === "zh");
      const text =
        modified && lang === "zh" && cosmetic
          ? source.replace("title: 中文指南", "title: 新标题") + cosmetic
          : source + (modified ? "\nCorrected paragraph.\n" : "");
      return Response.json({
        type: "file",
        size: text.length,
        encoding: "base64",
        content: Buffer.from(text).toString("base64"),
      });
    }
    throw Error(path);
  });
  for (const list of [
    [],
    [pull, pull],
    [pull, ...Array(99).fill({ ...pull, merged_at: null }), pull],
    [{ ...pull, merged_at: null }],
    [{ ...pull, state: "open" }],
    [{ ...pull, base: { ...pull.base, ref: "other" } }],
    [{ ...pull, user: { type: "Bot" } }],
    [{ ...pull, head: { ...pull.head, repo: { full_name: "fork/docs" } } }],
    [{ ...pull, head: { ...pull.head, ref: "next-guide/review/api-14" } }],
  ]) {
    prs = list;
    await reconcile(item);
  }
  prs = [pull];
  published = true;
  await reconcile(item);
  published = false;
  for (const note of [
    "\n\n",
    "\n<!-- note -->\n",
    "\n{/* note */}\n",
    "\n{ /* line 1\nline 2 */ }\n",
  ]) {
    cosmetic = note;
    await reconcile(item);
  }
  cosmetic = "";
  touched = ["en"];
  await reconcile(item);
  touched = ["zh"];
  history = "diverged";
  await reconcile(item);
  history = "ahead";
  stale = true;
  await reconcile(item);
  stale = false;
  lost = true;
  await reconcile(item);
  assert.deepEqual(seen, []);
  lost = false;
  await reconcile(item);
  assert.deepEqual(seen, [
    {
      event: "guideReceipt",
      fields: {
        id: 4,
        state: "已合并",
        proof: head,
        pull: 82,
        reviewed: { page: "api", source: original },
      },
    },
  ]);
});

test("updates only the open guide draft and recovers the exact commit after a lost acknowledgement", async (t) => {
  const draft = "codex/teable-next-user-guide";
  const base = "1".repeat(40),
    main = "2".repeat(40),
    proof = "3".repeat(40),
    moved = "4".repeat(40);
  const path = "zh/basic/next/api.mdx";
  const subject = { id: 12, source: base, page: "api", before };
  const repo = { full_name: "teableio/docs" };
  const calls = [];
  let head = base,
    ready = false,
    rejected = false,
    conflict = false,
    onOtherPage = false,
    rebasing = false,
    wrongFile = false,
    lose = true;
  const previous = process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  process.env.ACTIONS_ID_TOKEN_REQUEST_URL = "https://test.invalid/id";
  t.after(() => {
    if (previous) process.env.ACTIONS_ID_TOKEN_REQUEST_URL = previous;
    else delete process.env.ACTIONS_ID_TOKEN_REQUEST_URL;
  });
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const u = new URL(url);
    const route = u.pathname.replace(/^\/repos\/teableio\/docs\//, "");
    const body = options.body && JSON.parse(options.body);
    if (u.hostname === "test.invalid")
      return Response.json({ value: "signed" });
    if (u.hostname === "web--pm.teable.site") {
      const { event, fields } = body;
      if (event === "guideProofread") {
        assert.deepEqual(fields, { id: 12, source: base, before });
        calls.push("check");
        return Response.json({
          protocol: "pm-release-v1",
          event,
          result: { after: rejected ? null : after },
        });
      }
      assert.equal(event, "guideReceipt");
      calls.push(fields.state);
      if (fields.state === "待同步")
        assert.deepEqual(fields, {
          id: 12,
          state: "待同步",
          proof: rebasing ? "5".repeat(40) : proof,
          ...(rebasing ? { replaces: proof } : {}),
          before,
          after,
        });
      if (fields.state === "已更新草稿") {
        assert.deepEqual(fields, {
          id: 12,
          state: "已更新草稿",
          proof: rebasing ? "5".repeat(40) : proof,
          draft: { branch: draft, source: base, page: "api" },
        });
        assert.notEqual(head, base);
        if (lose) {
          lose = false;
          throw Error("response lost");
        }
      }
      return Response.json({ protocol: "pm-release-v1", event, result: {} });
    }
    assert.equal(u.hostname, "api.github.com");
    if (route === "pulls" && !body) {
      if (u.searchParams.get("head") === "teableio:" + draft)
        return Response.json([
          {
            state: "open",
            draft: !ready,
            base: { repo, ref: "main" },
            head: { repo, ref: draft, sha: head },
          },
        ]);
      return Response.json([]);
    }
    if (route === "git/ref/heads/main")
      return Response.json({ object: { sha: main } });
    if (route === "git/ref/heads/" + draft)
      return Response.json({ object: { sha: head } });
    if (route.startsWith("git/ref/heads/next-guide/"))
      return new Response(null, { status: 404 });
    if (route.startsWith("contents/")) {
      const ref = u.searchParams.get("ref");
      assert.ok(
        ["contents/" + path, "contents/zh/basic/next/start.mdx"].includes(
          route,
        ),
      );
      if (ref === main) return new Response(null, { status: 404 });
      const text =
        ref === proof
          ? source.replace(before, after)
          : ref === moved
            ? rebasing
              ? source
              : onOtherPage
                ? source.replace(before, after)
                : "编辑改过的正文"
            : source;
      return Response.json({
        type: "file",
        size: text.length,
        encoding: "base64",
        content: Buffer.from(text).toString("base64"),
      });
    }
    if (
      route === "compare/" + base + "..." + moved ||
      route === "compare/" + proof + "..." + moved
    )
      return Response.json({
        status:
          rebasing && route.startsWith("compare/" + proof)
            ? "diverged"
            : "ahead",
      });
    const parent = rebasing ? moved : base;
    const next = rebasing ? "5".repeat(40) : proof;
    if (route === "git/commits/" + parent)
      return Response.json({ tree: { sha: parent } });
    if (route === "git/trees") {
      assert.deepEqual(body, {
        base_tree: parent,
        tree: [
          {
            path,
            mode: "100644",
            type: "blob",
            content: source.replace(before, after),
          },
        ],
      });
      return Response.json({ sha: proof });
    }
    if (route === "git/commits") {
      calls.push("commit");
      assert.deepEqual(body.parents, [parent]);
      if (conflict) head = moved;
      return Response.json({ sha: next });
    }
    if (route === "commits/" + proof)
      return Response.json({
        parents: [{ sha: base }],
        files: [
          {
            filename: wrongFile ? "en/basic/next/api.mdx" : path,
            status: "modified",
          },
        ],
      });
    if (route === "git/refs/heads/" + draft) {
      assert.equal(options.method, "PATCH");
      assert.deepEqual(body, { sha: next, force: false });
      assert.equal(head, parent);
      head = next;
      calls.push("advance");
      return Response.json({ object: { sha: next } });
    }
    throw Error("Unexpected request " + route);
  });
  ready = true;
  await deliver({ ...subject }, false);
  assert.deepEqual(calls.splice(0), ["待核实"]);
  ready = false;
  await deliver({ ...subject, superseded: true }, false);
  assert.deepEqual(calls.splice(0), ["待核实"]);
  rejected = true;
  await deliver({ ...subject }, false);
  assert.deepEqual(calls.splice(0), ["check", "待核实"]);
  rejected = false;
  conflict = true;
  await assert.rejects(deliver({ ...subject }, false), /Draft changed/);
  assert.deepEqual(calls.splice(0), ["check", "commit", "待同步"]);
  conflict = false;
  await deliver({ ...subject }, false);
  assert.deepEqual(calls.splice(0), ["待核实"]);
  head = base;
  await assert.rejects(deliver({ ...subject }, false), /response lost/);
  assert.deepEqual(calls.splice(0), [
    "check",
    "commit",
    "待同步",
    "advance",
    "已更新草稿",
  ]);
  await deliver({ ...subject, proof, after }, false);
  assert.deepEqual(calls.splice(0), ["已更新草稿"]);
  head = moved;
  await deliver({ ...subject, proof, after }, false);
  assert.deepEqual(calls.splice(0), ["待核实"]);
  onOtherPage = true;
  await deliver({ ...subject, proof, after }, false);
  assert.deepEqual(calls.splice(0), ["已更新草稿"]);
  wrongFile = true;
  await deliver({ ...subject, proof, after }, false);
  assert.deepEqual(calls.splice(0), ["待核实"]);
  wrongFile = false;
  rebasing = true;
  await deliver({ ...subject, proof, after }, false);
  assert.deepEqual(calls.splice(0), [
    "commit",
    "待同步",
    "advance",
    "已更新草稿",
  ]);
});
