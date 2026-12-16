import assert from "node:assert/strict";
import test from "node:test";
import {
  languages,
  align,
  paragraph,
  replace,
  status,
} from "./next-guide-edits.mjs";

const local = (fn) => Object.fromEntries(languages.map((l) => [l, fn(l)]));
const source = local(
  (lang) =>
    `---\ntitle: Guide ${lang}\n---\n\nSee [another task](/${lang}/basic/next/start).\n\n## Access\n\nSet a scope ${lang}.\n\n<img src="/example.png" />\n`,
);
const before = "Set a scope zh.";
const edits = local((lang) => `Choose **Read** and copy the key once ${lang}.`);

test("aligns and replaces one task paragraph in Chinese and English without touching markup", () => {
  const data = align(source, before);
  assert.equal(data.index, 3);
  const output = replace(source, before, edits);
  for (const lang of languages) {
    assert.equal(
      output[lang],
      source[lang].replace(data.originals[lang], edits[lang]),
    );
  }
});

test("holds when the reference paragraph is stale, repeated, or no longer at the same section in a translation", () => {
  for (const variant of [
    { ...source, zh: source.zh.replace(before, "Changed manually.") },
    { ...source, zh: source.zh + "\n" + before + "\n" },
    {
      ...source,
      en: source.en.replace(
        "## Access",
        "## New\n\nEarlier paragraph.\n\n## Access",
      ),
    },
    {
      ...source,
      en: source.en.replace("Set a scope en.", "[API](http://example.org)"),
    },
    { ...source, en: null },
  ])
    assert.throws(() => replace(variant, before, edits));
});

test("preserves the final newline on a last paragraph", () => {
  const last = local((lang) => source[lang].split("\n\n<img")[0] + "\n");
  for (const [lang, page] of Object.entries(replace(last, before, edits)))
    assert.ok(page.endsWith(edits[lang] + "\n"));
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
  assert.throws(() => replace(source, before, { ...edits, en: null }));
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
    assert.throws(() =>
      align({ ...source, zh: source.zh.replace(before, wrap) }, before),
    );
  }
  for (const s of [
    "拨打 13800000000。",
    "拨打 １３８００００００００。",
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
        result: event === "guideLocalize" ? { edits } : {},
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
      if (missing && lang === "en") return empty.clone();
      return Response.json({
        type: "file",
        size: 200,
        encoding: "base64",
        content: Buffer.from(source[lang]).toString("base64"),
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
        ["zh/basic/next/api.mdx", "en/basic/next/api.mdx"],
      );
      for (const row of body.tree) {
        const lang = row.path.split("/")[0];
        assert.equal(
          row.content,
          source[lang].replace("Set a scope " + lang + ".", edits[lang]),
        );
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
  assert.equal(seen.at(-2).after, edits.zh);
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
test("standalone examples and warnings remain untouched next to prose", () => {
  const pages = local(
    (lang) =>
      source[lang] +
      "\n> Example\n\n<Warning>\nRead before sending.\n</Warning>\n",
  );
  const result = replace(pages, before, edits);
  assert.ok(result.en.includes("> Example"));
  assert.ok(result.zh.includes("<Warning>"));
  assert.throws(() => align(pages, "> Example"));
});

test("the guide only proposes Chinese and English, even when other locale inputs are present", () => {
  const next = replace({ ...source, other: "leave this untouched" }, before, {
    ...edits,
    other: "ignore",
  });
  assert.deepEqual(Object.keys(next), ["zh", "en"]);
});

test("only a merged same-repository review of both pages on the recorded baseline resolves a hold", async (t) => {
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
        !(lost && sha === merge && lang === "en");
      const text =
        modified && lang === "en" && cosmetic
          ? source[lang].replace("title: Guide", "title: New guide") + cosmetic
          : source[lang] + (modified ? "\nCorrected paragraph.\n" : "");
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
  touched = ["zh"];
  await reconcile(item);
  touched = ["zh", "en"];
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
