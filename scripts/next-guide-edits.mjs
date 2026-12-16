/**
 * An editor may propose one existing paragraph per reader task. Reviewers
 * own merging. This script cannot publish, approve or overwrite a branch.
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const repository = "teableio/docs";
const guide = "codex/teable-next-user-guide";
const pm = "https://web--pm.teable.site/release-api/receipt";
export const languages = ["zh", "en"];
const file = (lang, page) => `${lang}/basic/next/${page}.mdx`;
const hash = /^[a-f0-9]{40}$/;
const key = (item) =>
  `next-guide/${item.page}-${item.id}-${item.source.slice(0, 8)}`;

class Hold extends Error {}
function requireReview(
  ok,
  message = "段落或语言版本已变化，请核对当前帮助页。",
) {
  if (!ok) throw new Hold(message);
}
function checkItem(item) {
  if (
    !Number.isSafeInteger(item.id) ||
    item.id < 1 ||
    !hash.test(item.source) ||
    !/^[a-z][a-z0-9-]{0,47}$/.test(item.page)
  )
    throw Error("Invalid task");
}

export function paragraph(value) {
  if (
    typeof value !== "string" ||
    value.length < 5 ||
    value.length > 1800 ||
    value !== value.trim()
  )
    return false;
  if (
    /[\u0000-\u001f\u007f\u2028-\u202e\u2066-\u2069<>{}\[\]|@\\]/u.test(value)
  )
    return false;
  if (
    /(?:\p{Nd}[ ().+\-]*){8,}|(?:[\p{L}\d-]+\.)+(?:[a-z]{2,20})(?![a-z])|(?:https?|data|javascript):|(?:^|\s)www\.|(?:bse|tbl|fld|usr|rec|prj)[A-Za-z0-9]{12,}|(?:ghp_|github_pat_|sk-|xox[baprs]-|AKIA)[a-z0-9_]+|[A-Za-z0-9_-]{32,}/iu.test(
      value,
    )
  )
    return false;
  const text = value
    .replace(/`[A-Za-z0-9_.:*-]{1,45}`/g, "Word")
    .replace(/\*\*[^*\n]+?\*\*/g, "Word");
  return !/^(?:[#>+~!:=\-]|\d+[.)]\s|import\s|export\s)|[`*]|&(?:#\d+|#x[\da-f]+|\w+);/iu.test(
    text,
  );
}

function blocks(source) {
  requireReview(
    typeof source === "string" &&
      source.startsWith("---\n") &&
      source.length < 30000,
  );
  const parts = source.split("\n\n");
  requireReview(parts[0]?.endsWith("\n---"));
  // Limit automatic changes to top-level prose. Reject code, comments
  // and multi-paragraph MDX containers rather than trying to parse them.
  for (const block of parts.slice(1)) {
    if (
      /^> [^<>{}\n]+\n?$/u.test(block) ||
      /^<Warning>\n[^<>{}\n]+\n<\/Warning>\n?$/u.test(block)
    )
      continue;
    if (/^<img\s[^<>]*\/>\s*$/u.test(block)) continue;
    requireReview(!/(?:^|\n)\s*(?:```|~~~)|[<>{}]/u.test(block));
  }
  return parts;
}
export function align(current, before) {
  const original = blocks(current.zh),
    index = original.findIndex((s) => s.trimEnd() === before);
  requireReview(
    index > 0 &&
      paragraph(before) &&
      original.filter((s) => s.trimEnd() === before).length === 1,
  );
  const structure = (parts) =>
    parts
      .map(
        (block) =>
          block.match(/^(?:#{1,4} |<img|<CardGroup|> |\||- |\d+\. )/)?.[0] ??
          "p",
      )
      .join("/");
  const originals = {};
  for (const lang of languages) {
    const all = blocks(current[lang]),
      line = all[index]?.trimEnd();
    requireReview(
      structure(all) === structure(original) &&
        paragraph(line) &&
        all.filter((p) => p.trimEnd() === line).length === 1,
    );
    originals[lang] = line;
  }
  return { originals, index };
}

export function replace(current, before, edits) {
  requireReview(
    edits !== null && typeof edits === "object",
    "改稿未通过事实或译文核对，请人工审阅。",
  );
  const { originals, index } = align(current, before);
  requireReview(edits.zh !== before, "这次改稿没有改变原文。");
  return Object.fromEntries(
    languages.map((lang) => {
      const next = edits[lang];
      requireReview(paragraph(next), "改稿需要人工检查格式或措辞。");
      const parts = blocks(current[lang]);
      parts[index] = next + parts[index].slice(originals[lang].length);
      return [lang, parts.join("\n\n")];
    }),
  );
}

async function receipt(event, fields) {
  const body = JSON.stringify({ event, fields });
  const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set(
    "audience",
    "pm-release-v1:" + createHash("sha256").update(body).digest("hex"),
  );
  const id = await fetch(url, {
    headers: {
      Authorization: "Bearer " + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN,
    },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!id.ok) throw Error("Unable to sign documentation request");
  const reply = await fetch(pm, {
    method: "POST",
    redirect: "error",
    body,
    signal: AbortSignal.timeout(120000),
    headers: {
      "X-Release-Identity": (await id.json()).value,
      "Content-Type": "application/json",
    },
  });
  if (!reply.ok)
    throw Error("Editorial service: " + event + " " + reply.status);
  const result = await reply.json();
  if (result.protocol !== "pm-release-v1" || result.event !== event)
    throw Error("Invalid acknowledgment");
  return result.result;
}

async function github(path, body, optional = false) {
  const result = await fetch(
    "https://api.github.com/repos/" + repository + "/" + path,
    {
      headers: {
        Authorization: "Bearer " + process.env.GITHUB_TOKEN,
        "User-Agent": "Teable-Help",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      method: body ? "POST" : "GET",
      signal: AbortSignal.timeout(30000),
      redirect: "error",
    },
  );
  if (optional && result.status === 404) return null;
  if (!result.ok)
    throw Error("GitHub " + path.split("/")[0] + " " + result.status);
  return result.json();
}
async function read(sha, path) {
  if (!hash.test(sha)) throw Error("Invalid revision");
  const row = await github(`contents/${path}?ref=${sha}`, undefined, true);
  if (!row) return null;
  requireReview(
    row.type === "file" && row.encoding === "base64" && row.size <= 32000,
  );
  return Buffer.from(row.content, "base64").toString("utf8");
}
async function target() {
  const main = (await github("git/ref/heads/main")).object.sha;
  if (await read(main, file("zh", "start"))) return { base: "main", sha: main };
  const draft = await github("git/ref/heads/" + guide, undefined, true);
  if (!draft || !(await read(draft.object.sha, file("zh", "start"))))
    return null;
  return { base: guide, sha: draft.object.sha };
}

export function status(item, pull) {
  const ref = key(item);
  const same =
    pull.head?.ref === ref &&
    pull.head?.repo?.full_name === repository &&
    (pull.base?.ref === guide || pull.base?.ref === "main") &&
    pull.user?.login === "github-actions[bot]" &&
    hash.test(pull.head?.sha);
  requireReview(same, "请核对合并请求的作者、项目和目标分支。");
  if (
    !item.proof ||
    item.proof !== pull.head.sha ||
    (item.link &&
      item.link !== `https://github.com/${repository}/pull/${pull.number}`)
  )
    return "待核实";
  return pull.merged_at
    ? "已合并"
    : pull.state === "closed"
      ? "已关闭"
      : "已写入分支";
}

async function report(item, pull) {
  const state = status(item, pull);
  const proof = item.proof;
  const fields = { id: item.id, pull: pull.number, proof };
  if (!item.link && state !== "待核实")
    await receipt("guideReceipt", { ...fields, state: "已写入分支" });
  if (state !== "已写入分支") {
    await receipt("guideReceipt", {
      ...fields,
      state,
      ...(state === "待核实"
        ? { reason: "合并请求有新的提交，请核对人工改动。" }
        : {}),
    });
  }
}

async function propose(item) {
  const branch = key(item);
  const prior = await github(
    "pulls?state=all&head=" + encodeURIComponent("teableio:" + branch),
  );
  if (prior.length) {
    requireReview(
      prior.length === 1 && hash.test(item.proof),
      "已有同名合并请求但缺少原始提交，请核实。",
    );
    return await report(item, prior[0]);
  }
  const current = await target();
  requireReview(current, "找不到功能文档分支，请核对目标。");
  const { base, sha } = current;
  for (let page = 1; ; page++) {
    const other = await github(
      "pulls?state=open&base=" +
        encodeURIComponent(base) +
        "&per_page=100&page=" +
        page,
    );
    if (
      other.some(
        (pr) =>
          pr.head.repo?.full_name === repository &&
          (pr.head.ref.startsWith("next-guide/" + item.page + "-") ||
            pr.head.ref.startsWith("next-guide/review/" + item.page + "-")),
      )
    )
      return;
    if (other.length < 100) break;
  }
  const pages = {};
  for (const lang of languages) {
    const path = file(lang, item.page);
    pages[lang] = await read(sha, path);
    const reviewed =
      item.source === sha ? pages[lang] : await read(item.source, path);
    requireReview(
      pages[lang] && pages[lang] === reviewed,
      "当前帮助页或译文与审阅基准不一致，请人工核对。",
    );
  }
  const { originals } = align(pages, item.before);
  const orphan = await github("git/ref/heads/" + branch, undefined, true);
  requireReview(
    !orphan || orphan.object.sha === item.proof,
    "已有分支与原提交不一致，请核实。",
  );
  if (!item.proof) {
    const { edits } = await receipt("guideLocalize", {
      id: item.id,
      source: item.source,
      originals,
    });
    const localized = replace(pages, item.before, edits);
    const parent = await github("git/commits/" + sha);
    const files = languages
      .filter((lang) => localized[lang] !== pages[lang])
      .map((lang) => ({
        path: file(lang, item.page),
        mode: "100644",
        type: "blob",
        content: localized[lang],
      }));
    requireReview(
      files.length === languages.length,
      "中英文没有同步更改，请核对语义。",
    );
    const tree = await github("git/trees", {
      base_tree: parent.tree.sha,
      tree: files,
    });
    const commit = await github("git/commits", {
      message: "docs(next): clarify " + item.page + " in Chinese and English",
      parents: [sha],
      tree: tree.sha,
    });
    // Store the exact commit before any ref or PR exists. After a crash
    // the signed queue still tells us which commit belongs to this review.
    requireReview(hash.test(commit.sha));
    await receipt("guideReceipt", {
      id: item.id,
      state: "待同步",
      proof: commit.sha,
      before: item.before,
      after: edits.zh,
    });
    item.proof = commit.sha;
  } else {
    requireReview(hash.test(item.proof));
    const known = await github("git/commits/" + item.proof, undefined, true);
    requireReview(
      known?.parents.length === 1 && known.parents[0].sha === sha,
      "原稿的基准分支有变动，请核实。",
    );
  }
  const latest = await target();
  requireReview(latest?.sha === sha && latest.base === base);
  if (!orphan)
    await github("git/refs", { ref: "refs/heads/" + branch, sha: item.proof });
  const submitted = await github("git/ref/heads/" + branch);
  requireReview(
    submitted.object.sha === item.proof,
    "分支提交已发生变化，请核实。",
  );
  const pull = await github("pulls", {
    head: branch,
    base,
    title: "Teable Next · " + item.page + " — clarify a step in the guide",
    body: "One step in an existing task has changed. Check the instructions against the current interface, including names, permissions and results. Only the Chinese and English paragraphs are included for review.",
    draft: true,
  });
  await report(item, pull);
}

export async function deliver(item, alreadySent) {
  checkItem(item);
  let sent;
  try {
    if (alreadySent) {
      const number = item.link?.match(
        /^https:\/\/github\.com\/teableio\/docs\/pull\/([1-9]\d*)$/,
      )?.[1];
      if (!number || !hash.test(item.proof))
        throw Error("Missing delivery reference");
      sent = Number(number);
      return await report(item, await github("pulls/" + number));
    }
    await propose(item);
  } catch (error) {
    if (!(error instanceof Hold)) throw error;
    await receipt("guideReceipt", {
      id: item.id,
      state: "待核实",
      ...(item.proof ? { proof: item.proof } : {}),
      ...(sent ? { pull: sent } : {}),
      reason: error.message,
    });
  }
}

function articleBody(text) {
  return text
    ?.match(/^---\r?\n[\s\S]+?\r?\n---\r?\n([\s\S]*)$/)?.[1]
    ?.replace(/<!--[\s\S]*?-->|\{\s*\/\*[\s\S]*?\*\/\s*\}/g, "")
    .replace(/\s+/g, "");
}

// For corrections that need a screenshot or more than a paragraph, a
// maintainer can finish the task in a normal bilingual review. Observe
// only the agreed branch, after merge. Never write to it or trust PR text.
export async function reconcile(item) {
  checkItem(item);
  const branch = `next-guide/review/${item.page}-${item.id}`;
  const pulls = [];
  for (let page = 1; ; page++) {
    const batch = await github(
      "pulls?state=closed&head=" +
        encodeURIComponent("teableio:" + branch) +
        "&per_page=100&page=" +
        page,
    );
    pulls.push(...batch);
    if (batch.length < 100) break;
  }
  const merged = pulls.filter(
    (pr) =>
      pr.state === "closed" &&
      pr.merged_at &&
      pr.head?.ref === branch &&
      pr.head.repo?.full_name === repository &&
      pr.base?.repo?.full_name === repository &&
      (pr.base.ref === guide || pr.base.ref === "main") &&
      hash.test(pr.base.sha) &&
      pr.user?.type === "User" &&
      Number.isSafeInteger(pr.number) &&
      hash.test(pr.head?.sha) &&
      hash.test(pr.merge_commit_sha),
  );
  if (merged.length !== 1) return;
  const pr = merged[0];
  if ((await target())?.base !== pr.base.ref) return;
  const files = await github(`pulls/${pr.number}/files?per_page=100`);
  const paths = languages.map((lang) => file(lang, item.page));
  if (
    !paths.every((path) =>
      files.some((row) => row.filename === path && row.status === "modified"),
    )
  )
    return;
  const history = await github(
    `compare/${item.source}...${pr.head.sha}?per_page=1`,
  );
  if (history.status !== "ahead") return;
  for (const path of paths) {
    const original = articleBody(await read(item.source, path));
    const previous =
      item.source === pr.base.sha
        ? original
        : articleBody(await read(pr.base.sha, path));
    const revised = await read(pr.head.sha, path);
    const body = articleBody(revised);
    if (
      !original ||
      !previous ||
      !body ||
      body === previous ||
      body === original
    )
      return;
    if ((await read(pr.merge_commit_sha, path)) !== revised) return;
  }
  await receipt("guideReceipt", {
    id: item.id,
    state: "已合并",
    proof: pr.head.sha,
    pull: pr.number,
    reviewed: { page: item.page, source: item.source },
  });
}

async function run() {
  if (
    process.env.GITHUB_REPOSITORY !== repository ||
    process.env.GITHUB_REF !== "refs/heads/main"
  )
    throw Error("Unexpected repository or branch");
  let failed = 0;
  for (const mode of ["sent", "pending", "held"]) {
    let after = 0;
    for (;;) {
      const { items } = await receipt(
        mode === "sent" ? "guideSent" : "guidePending",
        { after, held: mode === "held" },
      );
      for (const item of items) {
        if (item.id <= after) throw Error("Invalid queue order");
        after = item.id;
        try {
          if (mode === "held") await reconcile(item);
          else await deliver(item, mode === "sent");
        } catch (error) {
          failed++;
          console.error(
            "Delivery deferred:",
            error instanceof Error &&
              /^(GitHub |Editorial service: )/.test(error.message)
              ? error.message
              : "unexpected response",
          );
        }
      }
      if (items.length < 8) break;
    }
  }
  if (failed) throw Error("Some tasks were deferred. Retry the workflow.");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await run();
