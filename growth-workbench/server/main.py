"""科研一站式工作台 · FastAPI 入口"""
import mimetypes
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from db import execute, init_db, now, query
import auth as auth_core
from routers import (
    activity,
    advisor,
    ai_guard,
    auth as auth_router,
    billing,
    backup,
    browse,
    canvas,
    chat,
    consensus,
    community,
    dashboard,
    expagent,
    figure_gallery,
    gloss,
    litsearch,
    paper,
    paperfeed,
    plan,
    points,
    rchat,
    research,
    settings,
    skills_market,
    workspace,
    zotero,
)

# 幂等键保留时长：客户端重试一般在几秒内，留一天足够兜住网络重发
@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    # 进程重启后旧的幂等键没有意义了（不存在跨进程重发同一把 key 的场景），全清最省事
    try:
        execute("DELETE FROM idempotency_keys")
    except Exception:  # noqa: BLE001
        pass
    yield


app = FastAPI(title="科研一站式工作台", version="0.1.0", lifespan=lifespan)

# pdf.js 的 worker 产物是 .mjs，系统 mime 表常把它当 text/plain，
# 浏览器会拒绝把它当模块脚本加载（Worker / 动态 import 直接失败）。
for _ext in (".mjs", ".js", ".mjs.map"):
    mimetypes.add_type("text/javascript", _ext)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def require_login(request: Request, call_next):
    """登录闸门。

    只拦 /api/*：静态页面必须放行，否则未登录时连登录页都加载不出来。
    还没建账户时全部放行 —— 第一次打开工作台要先进「创建账户」。
    Cookie 里带的是随机会话 token，服务端只存它的哈希，过期即失效。
    """
    path = request.url.path

    if not path.startswith("/api") or request.method == "OPTIONS":
        return await call_next(request)

    # 登录自身与健康探测必须匿名可达；云端账户登录在校验凭证前必须先能调到
    if path in (
        "/api/health",
        "/api/auth/state",
        "/api/auth/login",
        "/api/auth/setup",
        "/api/auth/cloud/status",
        "/api/auth/cloud/local-users",
        "/api/auth/cloud/exchange",
    ):
        return await call_next(request)

    # 支付网关回调：由网关服务器调用，带网关自己的签名而非用户会话，必须匿名可达
    if path == "/api/billing/webhook":
        return await call_next(request)

    # 论文速递：列表/状态/设置/学科/封面图都是公开可读内容，匿名可达；
    # fetch 与 figures 是「写库 + 起线程池」的变更型操作，必须登录后才能触发，
    # 不进白名单（避免未授权者任意写库 / 消耗资源）。页面渲染只依赖上面的只读端点。
    if (
        path.startswith("/api/paperfeed/fig/")
        or path in (
            "/api/paperfeed/status",
            "/api/paperfeed/papers",
            "/api/paperfeed/settings",
            "/api/paperfeed/subjects",
        )
    ):
        return await call_next(request)

    if not auth_core.has_user():
        return await call_next(request)

    token = request.cookies.get(auth_core.SESSION_COOKIE)
    if not token:
        header = request.headers.get("authorization") or ""
        if header.lower().startswith("bearer "):
            token = header[7:].strip()

    if not auth_core.resolve_session(token):
        return JSONResponse(
            {"detail": "登录已过期，请重新登录", "code": "unauthorized"}, status_code=401
        )

    return await call_next(request)


@app.middleware("http")
async def idempotency(request: Request, call_next):
    """同一次业务操作只写一次库。

    前端每次写请求都会带上 Idempotency-Key：双击按钮、网络重试、success-
    timeout 后自动重发，都会命中同一把 key 并拿回第一次的响应，
    而不是再 INSERT 一条。GET 与不带 key 的请求直接放行。
    """
    key = (request.headers.get("idempotency-key") or "").strip()
    if not key or request.method in ("GET", "HEAD", "OPTIONS"):
        return await call_next(request)

    rows = query(
        "SELECT status_code, content_type, response FROM idempotency_keys WHERE key=?", (key,)
    )
    if rows:
        return Response(
            content=rows[0]["response"] or "",
            status_code=rows[0]["status_code"] or 200,
            media_type=rows[0]["content_type"] or "application/json",
        )

    response = await call_next(request)
    # 要在返回给客户端的同时把 body 留一份，只能完整读出来再重建 Response
    body = b"".join([chunk async for chunk in response.body_iterator])
    text = body.decode("utf-8", errors="replace")
    if 200 <= response.status_code < 300 and len(text) < 512_000:
        try:
            execute(
                """INSERT OR REPLACE INTO idempotency_keys
                   (key, endpoint, status_code, content_type, response, created_at)
                   VALUES (?,?,?,?,?,?)""",
                (
                    key,
                    request.url.path,
                    response.status_code,
                    response.headers.get("content-type", "application/json"),
                    text,
                    now(),
                ),
            )
        except Exception:  # noqa: BLE001 —— 幂等记录写不进去也不能把业务响应吞了
            pass
    headers = {
        k: v
        for k, v in response.headers.items()
        if k.lower() not in ("content-length", "content-encoding", "transfer-encoding")
    }
    return Response(
        content=body,
        status_code=response.status_code,
        headers=headers,
        media_type=response.headers.get("content-type"),
    )


# ---- 前端静态托管：把 web/dist 挂在根路径，单进程跑全部 ----
# 注意：catch-all 必须在 include_router 之后注册（见文件末尾）
_DIST = Path(__file__).resolve().parent.parent / "web" / "app_static"


@app.api_route("/", methods=["GET", "HEAD"])
def root():
    """`/` 直接回前端页面（dist 已构建时）。"""
    if (_DIST / "index.html").is_file():
        from fastapi.responses import FileResponse

        return FileResponse(_DIST / "index.html")
    return {"name": "科研一站式工作台", "docs": "/docs", "status": "ok"}


@app.get("/api/health")
def health():
    return {"name": "科研一站式工作台", "docs": "/docs", "status": "ok"}


app.include_router(auth_router.router)
app.include_router(billing.router)
app.include_router(research.router)
app.include_router(expagent.router)
app.include_router(figure_gallery.router)
app.include_router(paper.router)
app.include_router(plan.router)
app.include_router(advisor.router)
app.include_router(points.router)
app.include_router(dashboard.router)
app.include_router(settings.router)
app.include_router(canvas.router)
app.include_router(skills_market.router)
app.include_router(zotero.router)
app.include_router(rchat.router)
app.include_router(chat.router)
app.include_router(activity.router)
app.include_router(gloss.router)
app.include_router(litsearch.router)
app.include_router(browse.router)
app.include_router(ai_guard.router)
app.include_router(backup.router)
app.include_router(community.router)
app.include_router(paperfeed.router)
app.include_router(consensus.router)
app.include_router(workspace.router)

if _DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=_DIST / "assets"), name="assets")

    from fastapi.responses import FileResponse

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        # API 路径漏到这里说明路由没匹配上，返回 404 JSON 而不是 index.html
        if full_path.startswith("api/") or full_path == "api":
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        candidate = _DIST / full_path
        if candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(_DIST / "index.html")
else:

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa_missing(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        return JSONResponse(
            {"detail": "前端未构建：先在 web/ 目录运行 npm run build，或用 dev.ps1 启动"},
            status_code=404,
        )
