/**
 * 猫站 API 镜像（Vercel Edge Function 版）
 *
 * 与 mirror/deno.ts 逻辑完全相同，只是入口签名换成 Vercel 的。
 * 目的同样：给 Cloudflare 加一条不同基础设施的备用线路。
 *
 * 部署：
 *   1. vercel.com 注册（GitHub 账号直接登录）
 *   2. 新建项目 → 目录选 stsmod/mirror-vercel
 *   3. 把本文件放在 api/mirror.ts，或直接用 vercel.json 的 rewrites 全量转发到这里
 *   4. vercel --prod 或网页点 Deploy
 *
 * 免费额度：100 GB 带宽 / 月，Edge Function 调用次数充足。
 */

export const config = { runtime: "edge" };

const UPSTREAM = "https://workshop.apricityx.top";
const GH_RAW = "https://raw.githubusercontent.com/MiaoNest/maozhan-local-updates";

const SORT_MAP: Record<string, string> = {
  popular: "popular",
  mostsubscribed: "subscriptions",
  "most-subscribed": "subscriptions",
  updated: "updated",
  newest: "recent",
  recent: "recent",
  toprated: "popular",
  trend: "popular",
};

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,HEAD,OPTIONS",
  "access-control-max-age": "86400",
};

function json(obj: unknown, ttl = 60, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=" + ttl,
      ...CORS,
      ...extra,
    },
  });
}

function notFound(what: string): Response {
  return new Response(JSON.stringify({ code: "not_found", message: what + " 本镜像未实现，请回落主线路" }), {
    status: 404,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS },
  });
}

async function proxyUpstream(path: string, search: string): Promise<Response> {
  const u = new URL(UPSTREAM + path);
  const src = new URLSearchParams(search);
  const s = (src.get("sort") || "").toLowerCase();
  if (s) u.searchParams.set("sort", SORT_MAP[s] || "popular");
  for (const [k, v] of src) {
    if (["__sim", "__updown", "line", "fresh", "__js", "_w", "sort"].includes(k)) continue;
    u.searchParams.set(k, v);
  }
  try {
    const r = await fetch(u.toString(), {
      headers: { "user-agent": "maozhan-mirror/1.0", accept: "application/json" },
    });
    const body = await r.text();
    return new Response(body, {
      status: r.status,
      headers: {
        "content-type": r.headers.get("content-type") || "application/json; charset=utf-8",
        "cache-control": r.ok ? "public, max-age=60" : "no-store",
        "x-mirror-line": "vercel->upstream",
        ...CORS,
      },
    });
  } catch (e) {
    return new Response(JSON.stringify({ code: "upstream_failed", detail: String(e).slice(0, 120) }), {
      status: 502,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS },
    });
  }
}

async function commentsFromSnapshot(id: string): Promise<Response> {
  const u = GH_RAW + "/main/comments/" + encodeURIComponent(id) + ".json";
  try {
    const r = await fetch(u);
    if (!r.ok) return notFound("留言快照");
    const j = await r.json();
    const items = Array.isArray(j.items) ? j.items : [];
    return json(
      { items, total: Number(j.total || items.length), more: false, mode: "mirror-snapshot", snapshotAt: j.fetchedAt || "" },
      120,
      { "x-mirror-line": "vercel->snapshot" },
    );
  } catch {
    return notFound("留言快照");
  }
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  const url = new URL(req.url);
  const p = url.pathname;

  if (p === "/api/workshop/healthz" || p === "/healthz") {
    return json({ ok: true, line: "vercel-mirror", upstream: UPSTREAM, ts: new Date().toISOString() }, 30);
  }
  if (p === "/api/workshop/comments") {
    const id = url.searchParams.get("publishedFileId") || "";
    if (!id) return json({ error: "publishedFileId required" }, 30);
    return await commentsFromSnapshot(id);
  }
  if (
    p === "/api/workshop/mods" ||
    p === "/api/workshop/item" ||
    p === "/api/workshop/versions" ||
    p === "/api/downloads/browser/descriptor"
  ) {
    return await proxyUpstream(p, url.search);
  }
  return notFound(p);
}
