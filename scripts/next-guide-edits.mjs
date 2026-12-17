/**
 * Apply a verified Chinese edit to the open guide draft. A published
 * guide gets a separate draft PR. Never advance main or run branch code.
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const repository = "teableio/docs";
const guide = "codex/teable-next-user-guide";
const pm = "https://web--pm.teable.site/release-api/receipt";
const file = (page) => `zh/basic/next/${page}.mdx`;
const hash = /^[a-f0-9]{40}$/;
const key = (item) =>
  `next-guide/${item.page}-${item.id}-${item.source.slice(0, 8)}`;

class Hold extends Error {}
function requireReview(
  ok,
  message = "原文不匹配或包含无法自动修改的格式，请核对当前帮助页。",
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

const link =
  /(?<!!)\[([\p{L}\p{N} ·、]{1,45})\]\(\/zh\/basic\/next\/[a-z][a-z0-9-]{0,47}\)/gu;
export function paragraph(value, original = "") {
  if (
    typeof value !== "string" ||
    value.length < 5 ||
    value.length > 1800 ||
    value !== value.trim() ||
    (value.match(link) ?? []).join("\n") !==
      (original.match(link) ?? []).join("\n")
  )
    return false;
  const raw = value;
  value = raw.replace(link, "$1");
  if (
    /[\u0000-\u001f\u007f\u2028-\u202e\u2066-\u2069<>{}\[\]|@\\]/u.test(value)
  )
    return false;
  if (
    /@|(?:token|api[_ -]?key|secret|password|密钥|密码)\s*[:=]\s*["']?[a-z0-9_-]{4,}|(?:\p{Nd}[\p{Z}\p{Pd}().+]*){8,}|(?:[\p{L}\d-]+\.)+(?:[a-z]{2,20})(?![a-z])|(?:https?|data|javascript):|(?:^|\s)www\.|(?:bse|tbl|fld|usr|rec|prj)[A-Za-z0-9]{12,}|(?:ghp_|github_pat_|sk-|xox[baprs]-|AKIA)[a-z0-9_]+|[A-Za-z0-9_-]{32,}/iu.test(
      value.normalize("NFKC").replace(/\p{Cf}/gu, ""),
    )
  )
    return false;
  const text = raw
    .replace(/`[A-Za-z0-9_.:*-]{1,45}`/g, "Word")
    .replace(link, "$1")
    .replace(/\*\*[^*`\n]+?\*\*/g, "Word");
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
    // Leave the guide's self-contained images, cards and FAQ blocks intact.
    // A blank line inside any container still causes the whole page to stop.
    if (
      /^<(AccordionGroup|CardGroup|Columns)(?: [^<>]+)?>\n[\s\S]*\n<\/\1>\n?$/u.test(
        block,
      )
    )
      continue;
    // A separate CLI example may contain a placeholder like <项目ID>.
    // Recognize only single-line code spans, never an MDX tag or fence.
    const prose = block.replace(/(?<!`)`[^`\n]+`(?!`)/gu, "");
    requireReview(!/(?:^|\n)\s*(?:```|~~~)|[<>{}`]/u.test(prose));
  }
  return parts;
}
function locate(source, before) {
  const parts = blocks(source);
  const index = parts.findIndex((p) => p.trimEnd() === before);
  requireReview(
    index > 0 &&
      paragraph(before, before) &&
      parts.filter((p) => p.trimEnd() === before).length === 1,
  );
  return { parts, index };
}

export function replace(source, before, after) {
  const { parts, index } = locate(source, before);
  requireReview(
    after && after !== before,
    "改稿未通过事实校对，请对照原文和上线依据。",
  );
  requireReview(
    paragraph(after, before) &&
      after.length <= 140 &&
      /\p{Script=Han}/u.test(after),
    "请检查中文改稿的长度、格式和原有站内链接。",
  );
  parts[index] = after + parts[index].slice(before.length);
  return parts.join("\n\n");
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

async function github(
  path,
  body,
  optional = false,
  method = body ? "POST" : "GET",
) {
  const result = await fetch(
    "https://api.github.com/repos/" + repository + "/" + path,
    {
      headers: {
        Authorization: "Bearer " + process.env.GITHUB_TOKEN,
        "User-Agent": "Teable-Help",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      method,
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
  if (await read(main, file("start"))) return { base: "main", sha: main };
  const draft = await github("git/ref/heads/" + guide, undefined, true);
  if (!draft || !(await read(draft.object.sha, file("start")))) return null;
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

async function checkDraft(sha) {
  const prs = await github(
    "pulls?state=open&base=main&head=" +
      encodeURIComponent("teableio:" + guide),
  );
  const pr = prs[0];
  requireReview(
    prs.length === 1 &&
      pr.draft === true &&
      pr.state === "open" &&
      pr.head?.repo?.full_name === repository &&
      pr.head.ref === guide &&
      pr.base?.repo?.full_name === repository &&
      pr.base.ref === "main",
    "中文指南已不处于草稿审阅阶段，请核对目标分支。",
  );
  if (pr.head.sha !== sha) throw Error("Draft changed during verification");
}

async function onDraft(proof, tip) {
  if (proof === tip) return true;
  const history = await github(`compare/${proof}...${tip}?per_page=1`);
  return history.status === "ahead";
}

async function acknowledgeDraft(item, tip) {
  if (tip !== item.proof) {
    const path = file(item.page);
    const submitted = await read(item.proof, path);
    requireReview(
      submitted && (await read(tip, path)) === submitted,
      "交付后中文原页又有变化，请核对最新内容。",
    );
  }
  await receipt("guideReceipt", {
    id: item.id,
    state: "已更新草稿",
    proof: item.proof,
    draft: { branch: guide, page: item.page, source: item.source },
  });
  console.log("Updated Chinese draft:", item.page, item.proof);
}

// The signed queue reserves a commit before moving a ref. Verify the exact
// one-file delta on retry, including when the acknowledgement was lost.
async function recover(item, reviewed, base, sha) {
  requireReview(hash.test(item.proof));
  const path = file(item.page);
  const commit = await github("commits/" + item.proof, undefined, true);
  requireReview(
    commit?.parents.length === 1 &&
      commit.files?.length === 1 &&
      commit.files[0].status === "modified" &&
      commit.files[0].filename === path &&
      (await read(commit.parents[0].sha, path)) === reviewed &&
      (await read(item.proof, path)) ===
        replace(reviewed, item.before, item.after),
    "登记的提交与中文改稿不一致，请核对原稿。",
  );
  if (base === guide && (await onDraft(item.proof, sha))) {
    await acknowledgeDraft(item, sha);
    return "delivered";
  }
  if (commit.parents[0].sha === sha) return "resume";
  requireReview(base === guide, "生成改稿后目标分支有变化，请核对原稿。");
  return "rebase";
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
  const path = file(item.page);
  const reviewed = await read(item.source, path);
  requireReview(reviewed, "找不到审阅时的中文帮助页。");
  const mode = item.proof ? await recover(item, reviewed, base, sha) : "new";
  if (mode === "delivered") return;
  requireReview(!item.superseded, "该页已有更新的上线依据，请核对最新记录。");
  if (sha !== item.source) {
    const history = await github(`compare/${item.source}...${sha}?per_page=1`);
    requireReview(
      history.status === "ahead" && (await read(sha, path)) === reviewed,
      "审阅后中文原页有改动，请核对最新内容。",
    );
  }
  const orphan = await github("git/ref/heads/" + branch, undefined, true);
  requireReview(
    !orphan || (base === "main" && orphan.object.sha === item.proof),
    "已有分支与原提交不一致，请核实。",
  );
  if (base === guide) await checkDraft(sha);
  if (mode !== "resume") {
    locate(reviewed, item.before);
    const { after } =
      mode === "rebase"
        ? item
        : await receipt("guideProofread", {
            id: item.id,
            source: item.source,
            before: item.before,
          });
    const content = replace(reviewed, item.before, after);
    const parent = await github("git/commits/" + sha);
    const tree = await github("git/trees", {
      base_tree: parent.tree.sha,
      tree: [{ path, mode: "100644", type: "blob", content }],
    });
    const commit = await github("git/commits", {
      message: "docs(next): update the Chinese " + item.page + " guide",
      parents: [sha],
      tree: tree.sha,
    });
    requireReview(hash.test(commit.sha));
    await receipt("guideReceipt", {
      id: item.id,
      state: "待同步",
      proof: commit.sha,
      ...(mode === "rebase" ? { replaces: item.proof } : {}),
      before: item.before,
      after,
    });
    item.proof = commit.sha;
  }
  const latest = await target();
  // A concurrent change elsewhere in the draft is safe to rebase on the
  // next pass, after checking that the reviewed page is still identical.
  if (base === guide && latest?.base === guide && latest.sha !== sha)
    throw Error("Draft changed during verification");
  requireReview(
    latest?.sha === sha && latest.base === base,
    "写入前目标分支已变化，保留人工编辑，请核对原稿。",
  );
  if (base === guide) {
    await checkDraft(sha);
    await github(
      "git/refs/heads/" + guide,
      { sha: item.proof, force: false },
      false,
      "PATCH",
    );
    const tip = await github("git/ref/heads/" + guide);
    if (!(await onDraft(item.proof, tip.object.sha)))
      throw Error("Unconfirmed draft update");
    return await acknowledgeDraft(item, tip.object.sha);
  }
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
    body: "One step in an existing task has changed. Check the instructions against the current interface, including names, permissions and results. Only the Chinese paragraph is included for review.",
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
    console.log("Needs verification:", item.page);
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
// maintainer can finish the task in a normal Chinese review. Observe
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
  const path = file(item.page);
  if (!files.some((row) => row.filename === path && row.status === "modified"))
    return;
  const history = await github(
    `compare/${item.source}...${pr.head.sha}?per_page=1`,
  );
  if (history.status !== "ahead") return;
  const original = articleBody(await read(item.source, path));
  const previous =
    item.source === pr.base.sha
      ? original
      : articleBody(await read(pr.base.sha, path));
  const revised = await read(pr.head.sha, path);
  const body = articleBody(revised);
  if (!original || !previous || !body || body === previous || body === original)
    return;
  if ((await read(pr.merge_commit_sha, path)) !== revised) return;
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
            "Delivery deferred for " + item.page + ":",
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
