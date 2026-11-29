"""
RoboMaster Team Adam 进度管理系统 —— Flask 后端入口。

生产运行（Win7）：
    python app.py
    -> waitress 监听 0.0.0.0:8080，同时提供 dist/ 静态站点与 /api/*

本地调试：
    python app.py --dev
"""
import functools
import json
import logging
import os
import sys
import time
from datetime import datetime
from logging.handlers import RotatingFileHandler

from dotenv import load_dotenv
from flask import Flask, abort, jsonify, request, send_from_directory

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
BASE_DIR = os.path.dirname(BACKEND_DIR)
# 统一从 backend/.env 加载配置（README / .gitignore 均以 backend/.env 为准）
load_dotenv(os.path.join(BACKEND_DIR, ".env"), override=False)

# 让 backend 目录可被顶层导入（services / config / data）
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from config.team_config import (  # noqa: E402
    ALLOWED_GROUPS,
    ALLOWED_ROBOTS,
    GROUP_ALIASES,
    GROUP_OWNERS,
    PRIORITY_MAP,
    ROBOT_ALIASES,
    ROBOT_OWNERS,
    TEAM_NAME,
    TOTAL_OWNERS,
)
from services import aggregates  # noqa: E402
from services.sources import DataSourceError, DataStore  # noqa: E402

# 精选文档列表：优先读真实配置 featured_docs.py（.gitignore 已忽略，不入库）；
# 开源用户 clone 后无该文件，回退到示例配置 featured_docs.example.py。
try:
    from config.featured_docs import FEATURED_DOCS  # type: ignore
except ImportError:
    from config.featured_docs_example import FEATURED_DOCS  # type: ignore

VERSION = "1.0.0"

# ---------------- logging ----------------
LOG_DIR = os.path.join(BASE_DIR, "logs")
os.makedirs(LOG_DIR, exist_ok=True)

formatter = logging.Formatter(
    "%(asctime)s %(levelname)s [%(name)s] %(message)s", "%Y-%m-%d %H:%M:%S"
)
root = logging.getLogger()
root.setLevel(logging.INFO)
app_log = RotatingFileHandler(
    os.path.join(LOG_DIR, "app.log"), maxBytes=2 * 1024 * 1024, backupCount=5, encoding="utf-8"
)
app_log.setFormatter(formatter)
root.addHandler(app_log)
err_log = RotatingFileHandler(
    os.path.join(LOG_DIR, "error.log"), maxBytes=2 * 1024 * 1024, backupCount=5, encoding="utf-8"
)
err_log.setLevel(logging.ERROR)
err_log.setFormatter(formatter)
root.addHandler(err_log)
# 控制台输出
console = logging.StreamHandler()
console.setFormatter(formatter)
root.addHandler(console)

# ---------------- app ----------------
app = Flask(__name__, static_folder=None)
store = DataStore()

DIST_DIR = os.path.join(BASE_DIR, "dist")
PUBLIC_DIR = os.path.join(BASE_DIR, "public")


@app.get("/api/health")
def api_health():
    h = store.health_status()
    return jsonify(
        {
            "status": h["status"],
            "version": VERSION,
            "dataSource": h["data_source"],
            "data_source": h["data_source"],
            "feishu": h["feishu"],
            "last_success_sync": h["last_success_sync"],
            "cache_age": h["cache_age"],
            "stale": h["stale"],
            "timestamp": datetime.now().isoformat(timespec="seconds"),
        }
    )


@app.get("/api/tasks")
def api_tasks():
    """任务列表（附带计分字段：周期 / 满分 / 得分 / 状态）"""
    from services import scores

    return jsonify(scores.enrich_tasks(store.get_tasks()))


@app.post("/api/tasks/<task_id>/status")
def api_task_status(task_id):
    """设置任务状态：not_started / in_progress / done；传 null 则恢复飞书原值。

    覆盖值存 backend/data/task_overrides.json，优先级高于飞书字段，
    会同步影响面板统计与个人得分。
    """
    from services.task_status import set_status, STATUS_LABELS

    body = request.get_json(silent=True) or {}
    status = body.get("status")
    if status is not None and status not in STATUS_LABELS:
        return jsonify({"status": "error", "message": f"未知状态: {status}"}), 400
    try:
        set_status(task_id, status)
    except ValueError as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        app.logger.warning("task status error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500

    task = next((t for t in store.get_tasks() if t.get("id") == task_id), None)
    if task is None:
        return jsonify({"status": "error", "message": "未知任务"}), 404
    # 带上计分字段，前端合并时不会把分数丢掉
    from services import scores

    return jsonify({"status": "ok", "task": scores.enrich_tasks([task])[0]})


@app.get("/api/tomorrow")
def api_tomorrow():
    """明日最紧急：栏目状态 + 手工内容 + 明日到期任务聚合。"""
    from config.tomorrow_panel import get_panel
    from services import tomorrow

    panel = get_panel()
    return jsonify({**panel, "digest": tomorrow.digest(store.get_tasks())})


@app.post("/api/tomorrow/section")
def api_tomorrow_section():
    """开启 / 关闭「明日最紧急」栏目。"""
    from config.tomorrow_panel import set_enabled
    from services import tomorrow

    body = request.get_json(silent=True) or {}
    try:
        panel = set_enabled(bool(body.get("enabled", True)))
    except Exception as e:
        app.logger.warning("tomorrow section error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **panel, "digest": tomorrow.digest(store.get_tasks())})


@app.post("/api/tomorrow/note")
def api_tomorrow_note():
    """保存「明日最紧急」栏目里手写的内容（body: {"text": "..."}）。"""
    from config.tomorrow_panel import set_note
    from services import tomorrow

    body = request.get_json(silent=True) or {}
    text = body.get("text")
    if text is not None and not isinstance(text, str):
        return jsonify({"status": "error", "message": "text 必须是字符串"}), 400
    try:
        panel = set_note(text or "")
    except Exception as e:
        app.logger.warning("tomorrow note error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **panel, "digest": tomorrow.digest(store.get_tasks())})


@app.get("/api/season")
def api_season():
    """本赛季关键节点（完整形态 / 联盟赛 / 区域赛）+ 实时剩余天数。

    日期不再是前端常量，改一次不用重新编译：POST /api/season 即可。
    """
    from services import season

    return jsonify(season.payload())


@app.post("/api/season")
def api_season_update():
    """调整比赛节点日期（body: {"id": "league", "date": "2027-04-10"}）。

    改完立刻返回新的 daysLeft / progress，前端无需重算。
    """
    from services import season

    body = request.get_json(silent=True) or {}
    try:
        data = season.update(body.get("id"), body.get("date"))
    except ValueError as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        app.logger.warning("season update error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **data})


@app.get("/api/scores/trend")
def api_scores_trend():
    """得分增长曲线：scope=person|robot|group，period=day|week|month。"""
    from services import score_trends

    scope = (request.args.get("scope") or "person").strip().lower()
    period = (request.args.get("period") or "day").strip().lower()
    return jsonify(score_trends.trend(store.get_tasks(), scope, period))


@app.get("/api/scores")
def api_scores():
    """得分榜三个维度：个人 / 兵种 / 技术组（每日任务不计分）。"""
    from services import scores

    return jsonify(scores.scores_payload(store.get_tasks()))


@app.get("/api/dashboard")
def api_dashboard():
    tasks = store.get_tasks()
    return jsonify(
        {
            "counts": aggregates.compute_counts(tasks),
            "highlights": aggregates.compute_highlights(tasks),
            "timeline": aggregates.compute_timeline(tasks),
            "matrix": aggregates.compute_matrix(tasks),
            "trend": aggregates.compute_trend(tasks),
        }
    )


@app.get("/api/groups")
def api_groups():
    return jsonify(aggregates.compute_groups(store.get_tasks()))


@app.get("/api/robots")
def api_robots():
    return jsonify(aggregates.compute_robots(store.get_tasks()))


@app.get("/api/worktime/leaderboard")
def api_worktime():
    range_key = request.args.get("range", "week")
    if range_key not in ("week", "month"):
        range_key = "week"
    try:
        return jsonify(
            aggregates.compute_worktime_leaderboard(store.get_worktime_records(), range_key)
        )
    except DataSourceError as e:
        # 飞书不可用时不阻塞看板，返回空榜并由前端显示错误提示
        app.logger.warning("worktime 不可用，返回空: %s", e)
        return jsonify({"range": range_key, "people": [], "error": "数据源暂不可用"})


@app.get("/api/worktime/unchecked")
def api_unchecked():
    from datetime import date

    try:
        names = store.get_unchecked()
    except DataSourceError as e:
        app.logger.warning("unchecked 不可用，返回空: %s", e)
        names = []
    return jsonify({"names": names, "date": date.today().isoformat()})


@app.get("/api/duty")
def api_duty():
    return jsonify(store.get_duty())


@app.get("/api/people")
def api_people():
    """成员列表：直接按任务里的「任务执行人」聚合（不再依赖工时表）。"""
    from services import scores

    return jsonify(scores.members_payload(store.get_tasks()))


@app.post("/api/people/adjust")
def api_people_adjust():
    """给某成员手动加减分（累加），并返回最新成员表。

    body: {"name": "张三", "delta": 0.5}   delta 为 0 时等于清零。
    """
    from services import scores
    from services.member_adjust import adjust

    body = request.get_json(silent=True) or {}
    name = body.get("name")
    if not isinstance(name, str) or not name.strip():
        return jsonify({"status": "error", "message": "缺少 name"}), 400
    try:
        new_delta = adjust(name, body.get("delta"))
    except ValueError as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        app.logger.warning("member adjust error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", "delta": new_delta, **scores.members_payload(store.get_tasks())})


@app.post("/api/people/adjust/reset")
def api_people_adjust_reset():
    """把某成员的手动加减分清零。"""
    from services import scores
    from services.member_adjust import reset

    body = request.get_json(silent=True) or {}
    name = body.get("name")
    if not isinstance(name, str) or not name.strip():
        return jsonify({"status": "error", "message": "缺少 name"}), 400
    try:
        reset(name)
    except KeyError:
        return jsonify({"status": "error", "message": "该成员没有手动加减分"}), 404
    except Exception as e:
        app.logger.warning("member adjust reset error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", "delta": 0, **scores.members_payload(store.get_tasks())})


@app.post("/api/people/hide")
def api_people_hide():
    """从系统里隐藏一个成员（只影响本系统显示，不改飞书）。"""
    from services import scores
    from services.hidden_members import hide

    body = request.get_json(silent=True) or {}
    name = body.get("name")
    if not isinstance(name, str) or not name.strip():
        return jsonify({"status": "error", "message": "缺少 name"}), 400
    try:
        hide(name)
    except ValueError as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        app.logger.warning("hide member error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **scores.members_payload(store.get_tasks())})


@app.post("/api/people/unhide")
def api_people_unhide():
    """恢复被隐藏的成员。"""
    from services import scores
    from services.hidden_members import unhide

    body = request.get_json(silent=True) or {}
    name = body.get("name")
    if not isinstance(name, str) or not name.strip():
        return jsonify({"status": "error", "message": "缺少 name"}), 400
    try:
        unhide(name)
    except KeyError:
        return jsonify({"status": "error", "message": "该成员不在隐藏名单里"}), 404
    except Exception as e:
        app.logger.warning("unhide member error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **scores.members_payload(store.get_tasks())})


# ---------------- 管理员认证（后台管理接口） ----------------
ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "").strip()
VIEWER_TOKEN = os.environ.get("VIEWER_TOKEN", "").strip()
CAMERA_PUBLIC = os.environ.get("CAMERA_PUBLIC", "false").strip().lower() in ("1", "true", "yes")

# 轻量 viewer session cookie 名（HttpOnly，值 = 已校验的 viewer/admin token）
VIEWER_COOKIE = "rm_viewer_session"


def _extract_bearer(request) -> str:
    auth = request.headers.get("Authorization", "")
    return auth[7:] if auth.startswith("Bearer ") else ""


def _viewer_token_from_request() -> str:
    """从请求中提取 viewer 凭证，按优先级：
    1. Authorization: Bearer xxx
    2. rm_viewer_session cookie（正式前端：POST /api/viewer/session 建立的 HttpOnly cookie，
       可让 <img src="/api/camera/stream"> 等子资源请求自动携带，无需手工加 Header）
    3. ?token=xxx（Legacy / 手工兼容方式，会进入 URL 日志，正式前端不使用）
    """
    token = _extract_bearer(request)
    if token:
        return token
    token = (request.cookies.get(VIEWER_COOKIE) or "").strip()
    if token:
        return token
    return (request.args.get("token") or "").strip()


def require_admin(fn):
    """简单 Bearer Token 认证。未配置 ADMIN_TOKEN 时管理接口直接拒绝，防止误开放。"""

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        if not ADMIN_TOKEN:
            return (
                jsonify(
                    {
                        "status": "error",
                        "message": "管理接口未配置 ADMIN_TOKEN（请在 backend/.env 设置后重启）",
                    }
                ),
                503,
            )
        token = _extract_bearer(request)
        if not token or token != ADMIN_TOKEN:
            return jsonify({"status": "error", "message": "未授权：需要有效管理员 Token"}), 401
        return fn(*args, **kwargs)

    return wrapper


def require_viewer(fn):
    """摄像头接口鉴权：CAMERA_PUBLIC=true 时放行；否则要求 VIEWER_TOKEN 或 ADMIN_TOKEN。

    凭证来源见 _viewer_token_from_request：Bearer / session cookie / Legacy query token。
    MJPEG <img src="/api/camera/stream"> 场景通过 HttpOnly session cookie 免 Header 工作。
    """

    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        if CAMERA_PUBLIC:
            return fn(*args, **kwargs)
        token = _viewer_token_from_request()
        if not token:
            return jsonify({"status": "error", "message": "摄像头接口未公开：需要 token"}), 401
        if VIEWER_TOKEN and token == VIEWER_TOKEN:
            return fn(*args, **kwargs)
        if ADMIN_TOKEN and token == ADMIN_TOKEN:
            return fn(*args, **kwargs)
        return jsonify({"status": "error", "message": "未授权：无效 token"}), 403

    return wrapper


@app.post("/api/viewer/session")
def api_viewer_session():
    """轻量 viewer session：提交 Viewer Token（或 Admin Token），校验通过后写入 HttpOnly cookie。

    供 CAMERA_PUBLIC=false 时前端相机面板授权使用。cookie SameSite=Lax；
    Secure 仅在 HTTPS 请求下设置（HTTP 内网部署不受影响，不会因强制 Secure 导致不可用）。
    """
    body = request.get_json(silent=True) or {}
    token = str(body.get("token") or "").strip()
    if not token:
        return jsonify({"status": "error", "message": "缺少 token"}), 400
    if not (VIEWER_TOKEN or ADMIN_TOKEN):
        return (
            jsonify(
                {
                    "status": "error",
                    "message": "未配置 VIEWER_TOKEN / ADMIN_TOKEN（请在 backend/.env 设置后重启）",
                }
            ),
            503,
        )
    if not ((VIEWER_TOKEN and token == VIEWER_TOKEN) or (ADMIN_TOKEN and token == ADMIN_TOKEN)):
        return jsonify({"status": "error", "message": "未授权：无效 token"}), 403
    resp = jsonify({"status": "ok"})
    resp.set_cookie(
        VIEWER_COOKIE,
        token,
        httponly=True,
        samesite="Lax",
        secure=request.is_secure,  # 仅 HTTPS 下标记 Secure，HTTP 内网部署不受影响
        max_age=7 * 24 * 3600,
        path="/",
    )
    return resp


@app.get("/api/attendance/face-checkin")
@require_viewer
def api_face_checkin():
    """今日已通过摄像头人脸识别打卡的成员名单。

    含成员身份数据，与 Camera privacy 策略一致：
    CAMERA_PUBLIC=false 时与 /api/camera/*、/api/attendance/face-latest 一样
    需要 viewer 凭证（Bearer / session cookie / Legacy query token）。
    """
    from services.face_checkin import read_today_checkin

    return jsonify(read_today_checkin())


@app.post("/api/admin/scores/reset")
@require_admin
def api_scores_reset():
    """积分清零：把当前已完成的任务记为历史基线，之后新完成的才开始计分。"""
    from services import scores
    from services import score_baseline

    tasks = store.get_tasks()
    # 注意：scoreState 是 enrich 之后才有的字段，这里要用 is_done 判断
    done_ids = [t.get("id") for t in tasks if scores.is_done(t)]
    info = score_baseline.reset(done_ids)

    # 同时清掉成员手动加减分
    from services.member_adjust import all_deltas, reset as reset_adjust

    cleared = 0
    for name in list(all_deltas().keys()):
        try:
            reset_adjust(name)
            cleared += 1
        except KeyError:
            pass

    return jsonify(
        {
            "status": "ok",
            "baseline": info,
            "clearedAdjustments": cleared,
            **scores.scores_payload(store.get_tasks()),
        }
    )


@app.get("/api/admin/feishu/columns")
@require_admin
def api_feishu_columns():
    """诊断：读一次飞书表，返回实际表头与字段映射结果。

    用来确认「配置的列名」和「表里的列名」是否对得上；
    store 会自动按关键词兜底匹配，这里把匹配结果和缺失项摊开看。
    """
    from config.feishu_fields import FEISHU_FIELDS
    from services.feishu.bitable import list_records
    from services.feishu.fieldmap import diff_against, resolve

    info = {
        "data_source": store.data_source,
        "feishu_configured": bool(store.feishu_configured),
        "app_token": store.app_token,
        "table_id": store.table_id,
    }
    if not store.feishu_configured:
        info["error"] = "未配置 FEISHU_APP_ID / FEISHU_APP_SECRET / FEISHU_APP_TOKEN / FEISHU_TABLE_ID"
        return jsonify(info), 200

    try:
        records = list_records(
            store.client, store.app_token, store.table_id, page_size=20, max_pages=1
        )
    except Exception as e:
        info["error"] = f"读取失败: {e}"
        return jsonify(info), 200

    columns = []
    for r in records:
        for k in (r.get("fields") or {}).keys():
            if k not in columns:
                columns.append(k)

    mapping, unresolved = resolve(columns, FEISHU_FIELDS)
    info.update(
        {
            "record_count_sample": len(records),
            "columns": columns,
            "mapping": mapping,
            "unresolved": unresolved,
            "remapped": diff_against(FEISHU_FIELDS, mapping),
        }
    )
    return jsonify(info)


@app.post("/api/admin/checkin/sync")
@require_admin
def api_checkin_sync():
    """手动触发：把希沃人脸打卡记录同步到飞书「打卡记录」表（幂等）。"""
    from services.feishu.sync_checkin import sync_checkin_to_feishu

    if not store.client:
        return jsonify({"status": "error", "message": "飞书未配置"}), 503
    try:
        r = sync_checkin_to_feishu(store.client, store.app_token)
        return jsonify({"status": "ok", **r})
    except Exception as e:
        app.logger.warning("checkin sync API error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 502


@app.post("/api/admin/attendance/sync")
@require_admin
def api_attendance_sync():
    """手动触发：把飞书考勤工时数据同步到电子表格（幂等）。"""
    from services.feishu.sync_attendance import sync_attendance_to_sheets

    if not store.client:
        return jsonify({"status": "error", "message": "飞书未配置"}), 503
    try:
        r = sync_attendance_to_sheets(store.client, days=30)
        return jsonify({"status": "ok", **r})
    except Exception as e:
        app.logger.warning("attendance sync API error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 502


INTERNAL_CAM = os.environ.get(
    "CAMERA_INTERNAL_URL", "http://127.0.0.1:18080"
)  # camera_checkin 内部流服务（跨 Session 无权限问题）


@app.get("/api/camera/frame")
@require_viewer
def api_camera_frame():
    """兼容接口：代理内部流服务的单帧 JPEG（实时链路已改 /api/camera/stream）。"""
    import urllib.request
    try:
        req = urllib.request.Request(INTERNAL_CAM + "/frame", headers={"User-Agent": "RM/1.0"})
        data = urllib.request.urlopen(req, timeout=3).read()
        if not data:
            return jsonify({"status": "offline", "message": "camera frame not ready"}), 200
        from flask import Response

        return Response(data, mimetype="image/jpeg",
                        headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                                 "Pragma": "no-cache"})
    except Exception:
        return jsonify({"status": "offline", "message": "camera frame not ready"}), 200


@app.get("/api/camera/stream")
@require_viewer
def api_camera_stream():
    """MJPEG 实时视频流：代理内部流服务（camera_checkin 进程内存缓存，非磁盘轮询）。"""
    import urllib.request

    from flask import Response

    def generate():
        resp = None
        try:
            req = urllib.request.Request(INTERNAL_CAM + "/stream", headers={"User-Agent": "RM/1.0"})
            resp = urllib.request.urlopen(req, timeout=10)
            while True:
                chunk = resp.read(8192)
                if not chunk:
                    break
                yield chunk
        except Exception:
            yield (b"--frame\r\nContent-Type: image/jpeg\r\n\r\n"
                   b"\xff\xd8\xff\xdb\x00\x84\x00\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\x01\xff\xd9"
                   b"\r\n")  # 极小占位 JPEG，避免 <img> 报错
        finally:
            if resp is not None:
                try:
                    resp.close()
                except Exception:
                    pass

    return Response(generate(), mimetype="multipart/x-mixed-replace; boundary=frame",
                    headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                             "Pragma": "no-cache"})


@app.get("/api/camera/status")
@require_viewer
def api_camera_status():
    """相机服务状态 + FPS 统计（来自内部流服务指标）。"""
    import urllib.request
    from datetime import datetime

    info = {
        "status": "offline", "connected": False, "frameTime": None,
        "capture_fps": 0.0, "preview_fps": 0.0, "recognition_fps": 0.0,
        "frame_age_ms": None, "camera": {},
    }
    try:
        req = urllib.request.Request(INTERNAL_CAM + "/status", headers={"User-Agent": "RM/1.0"})
        raw = urllib.request.urlopen(req, timeout=3).read().decode("utf-8", "ignore")
        import json as _json

        d = _json.loads(raw)
        info["connected"] = bool(d.get("connected"))
        info["capture_fps"] = d.get("capture_fps", 0.0)
        info["preview_fps"] = d.get("preview_fps", 0.0)
        info["recognition_fps"] = d.get("recognition_fps", 0.0)
        ts = d.get("ts", 0)
        if ts:
            info["frameTime"] = datetime.fromtimestamp(ts).strftime("%H:%M:%S")
            info["frame_age_ms"] = int((time.time() - ts) * 1000)
        info["status"] = "online" if d.get("connected") else "offline"
    except Exception:
        pass
    return jsonify(info)


@app.get("/api/attendance/face-latest")
@require_viewer
def api_face_latest():
    """最近一次人脸识别结果：打卡成功 / 识别到成员 / 陌生人（供前端 UI 提示）。"""
    import json as _json

    # 路径与摄像头模块一致：FACE_LIBRARY_DIR（默认 ~/.lark_vision/face_library）
    face_lib = os.environ.get(
        "FACE_LIBRARY_DIR", os.path.join(os.path.expanduser("~"), ".lark_vision", "face_library")
    )
    p = os.path.join(face_lib, "last_recognition.json")
    if not os.path.exists(p):
        return jsonify({"name": None, "time": None, "status": None})
    try:
        with open(p, encoding="utf-8") as f:
            return jsonify(_json.load(f))
    except Exception:
        return jsonify({"name": None, "time": None, "status": None})


# ---------------- 飞书云文档（只读） ----------------
@app.get("/api/docs/list")
def api_docs_list():
    """获取展示文档列表（只读，仅白名单）。

    安全：只返回 config/featured_docs.py 中显式配置的精选文档。
    不根据任意 folder_token 枚举应用可访问的其他文档，避免越权暴露。
    """
    return jsonify({"files": FEATURED_DOCS or [], "source": "featured"})


@app.get("/api/docs/content")
def api_docs_content():
    """获取飞书文档内容（只读）。优先读本地备份，本地没有再调飞书API。

    安全：只允许 FEATURED_DOCS 白名单内的 doc_id，避免任意 doc_id 越权读取。
    """
    doc_id = request.args.get("doc_id", "")
    doc_type = request.args.get("type", "docx")
    if not doc_id:
        return jsonify({"content": "", "error": "缺少 doc_id"}), 400

    # 白名单校验：doc_id 必须在 FEATURED_DOCS 中。
    # 白名单为空 = 一个文档都不允许读取（绝不放行任意 doc_id 越权）。
    whitelist_tokens = {d.get("token", "") for d in (FEATURED_DOCS or [])}
    if doc_id not in whitelist_tokens:
        return jsonify({"content": "", "error": "doc_id 不在白名单内"}), 403

    # 优先读本地备份（解决飞书权限不足的问题）
    local_backup = os.path.join(os.path.dirname(__file__), "config", "all_docs_content.json")
    if os.path.exists(local_backup):
        try:
            with open(local_backup, encoding="utf-8") as f:
                backup = json.load(f)
            if doc_id in backup and backup[doc_id].get("content"):
                return jsonify({
                    "content": backup[doc_id]["content"],
                    "type": doc_type,
                    "source": "local_backup"
                })
        except Exception as e:
            app.logger.warning("读取本地文档备份失败: %s", e)

    # 本地没有，调用飞书API
    if not store.feishu_configured or not store.client:
        return jsonify({"content": "", "error": "飞书未配置且本地无备份"}), 503
    try:
        if doc_type == "docx":
            data = store.client.get(f"/docx/v1/documents/{doc_id}/raw_content")
            content = data.get("content", "")
            return jsonify({"content": content, "type": "docx", "source": "feishu_api"})
        elif doc_type == "doc":
            data = store.client.get(f"/doc/v2/{doc_id}/content")
            content = data.get("content", "")
            return jsonify({"content": content, "type": "doc", "source": "feishu_api"})
        else:
            return jsonify({"content": "", "error": f"不支持的文档类型: {doc_type}"}), 400
    except Exception as e:
        app.logger.exception("获取飞书文档内容失败 doc_id=%s", doc_id)
        return jsonify({"content": "", "error": str(e)}), 502


@app.get("/api/meta")
def api_meta():
    """统一队伍配置（供前端读取组别/兵种/别名/优先级）。

    其他 RoboMaster 队伍 fork 后只需修改 backend/config/team.yaml，
    前端通过本接口获取配置，无需修改 TypeScript 源码。
    """
    # code -> 第一个中文名（PRIORITY_MAP 的 value 是英文 key 方向）
    reverse = {}
    for zh, code in PRIORITY_MAP.items():
        reverse.setdefault(code, zh)
    return jsonify({
        "teamName": TEAM_NAME,
        "groups": list(ALLOWED_GROUPS),
        "robots": list(ALLOWED_ROBOTS),
        "groupAliases": GROUP_ALIASES,
        "robotAliases": ROBOT_ALIASES,
        "robotOwners": ROBOT_OWNERS,
        "groupOwners": GROUP_OWNERS,
        "totalOwners": list(TOTAL_OWNERS),
        "priorityLabels": reverse,
    })


@app.get("/api/daily-tasks")
def api_daily_tasks():
    """每日任务清单 + 「今日是否启用」（首页「每日任务」一栏）。

    默认按配置里的 weekdays 判断；在首页点徽标可当天人工覆盖，
    覆盖值存 backend/data/daily_state.json。
    """
    from config.daily_tasks import today_payload

    return jsonify(today_payload())


@app.post("/api/daily-tasks/<task_id>/toggle")
def api_daily_tasks_toggle(task_id):
    """翻转某条每日任务的「今日启用」并持久化（低风险开关，不要求管理员 token）。"""
    from config.daily_tasks import today_payload, toggle_task

    try:
        toggle_task(task_id)
    except KeyError:
        return jsonify({"status": "error", "message": "未知的每日任务"}), 404
    except Exception as e:
        app.logger.warning("daily task toggle error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **today_payload()})


@app.post("/api/daily-tasks/tasks")
def api_daily_tasks_edit():
    """整体保存「今天」的每日任务清单（首页面板里直接编辑）。

    body: {"tasks": [{"id": "可选", "name": "任务内容"}]}
    已存在的 id 保留完成状态；不在列表里的任务当天状态会被清除。
    """
    from config.daily_tasks import set_today_tasks

    body = request.get_json(silent=True) or {}
    tasks = body.get("tasks")
    if not isinstance(tasks, list):
        return jsonify({"status": "error", "message": "tasks 必须是数组"}), 400
    try:
        payload = set_today_tasks(tasks)
    except Exception as e:
        app.logger.warning("daily tasks edit error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **payload})


@app.post("/api/daily-tasks/section")
def api_daily_tasks_section():
    """开启 / 关闭整个「每日任务」栏目（body: {"enabled": bool}）。

    关闭后首页整栏收起为一条细栏，仍保留重新开启的入口。
    """
    from config.daily_tasks import set_section, today_payload

    body = request.get_json(silent=True) or {}
    try:
        set_section(bool(body.get("enabled", True)))
    except Exception as e:
        app.logger.warning("daily section toggle error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **today_payload()})


@app.post("/api/daily-tasks/<task_id>/done")
def api_daily_tasks_done(task_id):
    """标记今日某任务「已完成 / 未完成」（完成后卡片变灰）。"""
    from config.daily_tasks import set_done, today_payload

    body = request.get_json(silent=True) or {}
    done = body.get("done", True)
    try:
        set_done(task_id, bool(done))
    except KeyError:
        return jsonify({"status": "error", "message": "未知的每日任务"}), 404
    except ValueError as e:
        return jsonify({"status": "error", "message": str(e)}), 400
    except Exception as e:
        app.logger.warning("daily task done error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **today_payload()})


@app.post("/api/daily-tasks/backlog/<path:key>/confirm")
def api_daily_backlog_confirm(key):
    """确认某条跨天未完成备份已完成：从备份中移除。key 形如 2026-11-28:standup。"""
    from config.daily_tasks import confirm_backlog, today_payload

    try:
        confirm_backlog(key)
    except KeyError:
        return jsonify({"status": "error", "message": "备份项不存在"}), 404
    except Exception as e:
        app.logger.warning("daily backlog confirm error: %s", e)
        return jsonify({"status": "error", "message": str(e)}), 500
    return jsonify({"status": "ok", **today_payload()})


# ---------------- 静态站点（React dist） ----------------
@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def static_files(path):
    if path.startswith("api/"):
        abort(404)
    if path and os.path.isfile(os.path.join(DIST_DIR, path)):
        resp = send_from_directory(DIST_DIR, path)
        # 带 hash 的 assets 可长缓存；其余页面入口不缓存，确保发布后立即生效
        if not path.startswith("assets/"):
            resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
            resp.headers["Pragma"] = "no-cache"
        return resp
    # 支持 public 目录下的静态文件（如宣传片视频）
    if path and os.path.isfile(os.path.join(PUBLIC_DIR, path)):
        resp = send_from_directory(PUBLIC_DIR, path)
        # 视频文件允许浏览器缓存
        if path.startswith("promo_videos/"):
            resp.headers["Cache-Control"] = "public, max-age=86400"
        else:
            resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
            resp.headers["Pragma"] = "no-cache"
        return resp
    index = os.path.join(DIST_DIR, "index.html")
    if os.path.isfile(index):
        resp = send_from_directory(DIST_DIR, "index.html")
        resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        resp.headers["Pragma"] = "no-cache"
        return resp
    return (
        jsonify(
            {
                "status": "error",
                "message": "dist 尚未构建。请先在前端执行 npm run build（产物输出到仓库根 dist/）。",
            }
        ),
        503,
    )


@app.errorhandler(404)
def not_found(e):
    if request.path.startswith("/api/"):
        return jsonify({"status": "error", "message": "not found"}), 404
    return e


@app.errorhandler(Exception)
def handle_error(e):
    if not request.path.startswith("/api/"):
        app.logger.error("页面请求异常: %s", e, exc_info=True)
        abort(500)
    app.logger.error("API 异常 %s: %s", request.path, e, exc_info=True)
    return jsonify({"status": "error", "message": "internal error"}), 500


def _checkin_sync_loop():
    """后台定时：每天 22:00 把希沃人脸打卡同步到飞书（幂等）。启动后首个整点也会补一次。"""
    from services.feishu.sync_checkin import sync_checkin_to_feishu

    if not store.client:
        app.logger.info("checkin sync: 飞书未配置，定时同步停用")
        return
    synced_today = False
    while True:
        try:
            now = datetime.now()
            # 每天 22:00 后同步一次；非 22 点窗口重置标记（允许第二天再同步）
            if now.hour >= 22 and not synced_today:
                try:
                    r = sync_checkin_to_feishu(store.client, store.app_token)
                    app.logger.info("checkin sync scheduled: %s", r)
                except Exception as e:
                    app.logger.warning("checkin sync scheduled error: %s", e)
                synced_today = True
            if now.hour < 22:
                synced_today = False
        except Exception:
            pass
        time.sleep(300)


def _attendance_sync_loop():
    """后台定时：每天 22:30 把飞书考勤工时同步到电子表格（幂等）。"""
    from services.feishu.sync_attendance import sync_attendance_to_sheets

    if not store.client:
        app.logger.info("attendance sync: 飞书未配置，定时同步停用")
        return
    synced_today = False
    while True:
        try:
            now = datetime.now()
            if now.hour >= 22 and now.minute >= 30 and not synced_today:
                try:
                    r = sync_attendance_to_sheets(store.client, days=30)
                    app.logger.info("attendance sync scheduled: %s", r)
                except Exception as e:
                    app.logger.warning("attendance sync scheduled error: %s", e)
                synced_today = True
            if now.hour < 22:
                synced_today = False
        except Exception:
            pass
        time.sleep(300)


def main():
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8080"))
    # 后台定时：人脸打卡每日同步飞书（幂等；写权限未开通只记日志不影响主服务）
    if os.environ.get("FEISHU_CHECKIN_SYNC_ENABLED", "1") == "1":
        import threading

        threading.Thread(target=_checkin_sync_loop, daemon=True).start()
        app.logger.info("checkin 每日同步飞书定时任务已启动（每天 22:00）")
    # 后台定时：飞书考勤工时每日同步到电子表格（幂等）
    if os.environ.get("FEISHU_ATTENDANCE_SYNC_ENABLED", "1") == "1":
        import threading

        threading.Thread(target=_attendance_sync_loop, daemon=True).start()
        app.logger.info("attendance 每日同步电子表格定时任务已启动（每天 22:30）")
    if "--dev" in sys.argv:
        app.logger.info("开发模式 Flask dev server: http://localhost:%s", port)
        app.run(host=host, port=port, debug=True, threaded=True)
        return
    from waitress import serve

    app.logger.info(
        "RoboMaster Dashboard v%s 启动: dataSource=%s, dist=%s",
        VERSION,
        store.data_source,
        DIST_DIR,
    )
    app.logger.info("Waitress 监听 %s:%s", host, port)
    serve(app, host=host, port=port, threads=12)


if __name__ == "__main__":
    main()
