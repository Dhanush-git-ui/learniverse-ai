"""Student portfolio, dashboard summary, portfolio page and badge."""
import json
import logging
from datetime import datetime, timezone
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse, Response

from db_pool import get_db_conn, release_db_conn
from modules.identity import User, get_current_user

logger = logging.getLogger("learniverse.backend")
router = APIRouter()

def stats_text(data: dict) -> str:
    if data.get("assessment_score") is not None:
        return f"{data.get('student_name', 'Candidate')} scored {data.get('assessment_score')}/{data.get('max_marks', 20)} ({data.get('percentage')}%) on the {data.get('role', 'Placement Track')} Assessment."
    return f"{data.get('problems_solved', 0)} problems solved across {data.get('topics_attempted', 0)} topics."

@router.get("/api/portfolio/{roll_number}")
def get_portfolio(roll_number: str, current_user: User = Depends(get_current_user)):
    """Public, read-only portfolio endpoint. Designed to be embedded into external sites
    (e.g., cdc-hitam.onrender.com) to display a student's verified assessment & DSA progress."""
    roll = roll_number.strip().upper()
    _assert_student_route_owner(current_user, roll)
    stats: Dict[str, Any] = {
        "roll_number": roll,
        "student_name": "Candidate",
        "branch": "CSE",
        "role": "Mobile App Developer Intern",
        "assessment_score": None,
        "max_marks": None,
        "percentage": None,
        "assessment_status": None,
        "topics_attempted": 0,
        "problems_solved": 0,
        "total_submissions": 0,
        "persona_preference": "teacher",
        "strongest_topic": None,
        "weakest_topic": None,
        "verified_at": None,
        "external_link": "https://cdc-hitam.onrender.com"
    }
    try:
        from modules.college_sync import fetch_submission as _fetch_submission_from_sources, determine_placement_tier, calculate_topic_mastery
        sub = _fetch_submission_from_sources(roll)
        if sub:
            stats["student_name"] = sub.get("student_name") or stats["student_name"]
            stats["branch"] = sub.get("branch") or stats["branch"]
            stats["role"] = sub.get("role") or stats["role"]
            stats["assessment_score"] = float(sub.get("total_marks", 0.0))
            stats["max_marks"] = float(sub.get("max_marks", 20.0))
            stats["percentage"] = float(sub.get("percentage", 0.0))
            stats["assessment_status"] = sub.get("status", "completed")
            stats["problems_solved"] = int(sub.get("correct_count", 0))
            stats["total_submissions"] = int(sub.get("attempted", 0))
            stats["verified_at"] = str(sub.get("submitted_at"))
            
            # Compute Placement Tier and Mastery
            tier_info = determine_placement_tier(float(stats["percentage"] or 0.0), int(sub.get("violations_count", 0)), str(stats["assessment_status"] or "completed"))
            stats["placement_tier"] = tier_info["tier"]
            stats["tier_band"] = tier_info["band"]
            mastery = calculate_topic_mastery(sub)
            if mastery.get("strongest_topics"):
                stats["strongest_topic"] = mastery["strongest_topics"][0]
            if mastery.get("weakest_topics"):
                stats["weakest_topic"] = mastery["weakest_topics"][0]
    except Exception as e:
        logger.warning("[PORTFOLIO SUBMISSION LOOKUP] %s", e)

    try:
        conn = get_db_conn()
        if conn:
            try:
                cur = conn.cursor()
                try:
                    cur.execute("SELECT COUNT(*) FROM coding_submissions WHERE roll_number=%s", (roll,))
                    row = cur.fetchone()
                    if row and row[0]:
                        stats["total_submissions"] = max(stats["total_submissions"], row[0])
                    cur.execute("SELECT COUNT(*) FROM coding_submissions WHERE roll_number=%s AND status='passed'", (roll,))
                    row = cur.fetchone()
                    if row and row[0]:
                        stats["problems_solved"] = max(stats["problems_solved"], row[0])
                    cur.execute("SELECT COUNT(DISTINCT topic) FROM coding_submissions WHERE roll_number=%s", (roll,))
                    row = cur.fetchone()
                    stats["topics_attempted"] = row[0] if row else stats["topics_attempted"]
                except Exception:
                    pass
            finally:
                release_db_conn(conn)
        if not stats["verified_at"]:
            stats["verified_at"] = datetime.now(timezone.utc).isoformat()
    except Exception as e:
        logger.warning("[PORTFOLIO] %s", e)
    return stats


@router.get("/api/student/dashboard/{roll_number}")
def get_student_dashboard_endpoint(roll_number: str, current_user: User = Depends(get_current_user), include_analytics: bool = True):
    """Returns assessment metrics and complete analytics summary for student dashboard."""
    roll = roll_number.strip().upper()
    _assert_student_route_owner(current_user, roll)
    data = {
        "status": "ok",
        "roll_number": roll,
        "total_marks": 0,
        "max_marks": 20,
        "percentage": 0,
        "test_status": "not_started",
        "student_name": "HITAM Student",
        "branch": "Engineering",
        "analytics": {}
    }
    sub = None
    try:
        from modules.college_sync import fetch_submission as _fetch_submission_from_sources
        sub = _fetch_submission_from_sources(roll)
        if sub:
            data["total_marks"] = sub.get("total_marks", 0)
            data["max_marks"] = sub.get("max_marks", 20)
            data["percentage"] = sub.get("percentage", 0)
            data["test_status"] = sub.get("status", "completed")
            data["student_name"] = sub.get("student_name", data["student_name"])
            data["branch"] = sub.get("branch", data["branch"])
            data["submitted_at"] = str(sub.get("submitted_at", ""))
    except Exception as e:
        logger.warning("[STUDENT DASHBOARD ENDPOINT] %s", e)

    if not include_analytics:
        return data

    try:
        from modules.analytics.service import get_dashboard_summary
        summary = get_dashboard_summary(roll, restrict_to_student_record=current_user.role == "student")
        if summary:
            data["analytics"] = summary
            if not sub and summary.get("placement"):
                p = summary["placement"]
                data["total_marks"] = p.get("total_marks", data["total_marks"])
                data["max_marks"] = p.get("max_marks", data["max_marks"])
                data["percentage"] = p.get("percentage", data["percentage"])
                data["test_status"] = p.get("status", "completed")
                data["student_name"] = p.get("student_name", data["student_name"])
                data["branch"] = p.get("branch", data["branch"])
                data["submitted_at"] = str(p.get("submitted_at", ""))
    except Exception as e:
        logger.warning("[STUDENT DASHBOARD ANALYTICS] %s", e)

    return data


def _assert_student_route_owner(current_user: User, roll_number: str) -> None:
    if current_user.role != "admin" and current_user.record_key.strip().upper() != roll_number.strip().upper():
        raise HTTPException(status_code=403, detail="Cannot access another student's portfolio")


@router.get("/u/{roll_number}")
def public_portfolio_page(roll_number: str, current_user: User = Depends(get_current_user)):
    """Render a portfolio only to its verified owner or an administrator."""
    roll = roll_number.strip().upper()
    _assert_student_route_owner(current_user, roll)
    data = get_portfolio(roll, current_user)
    name = data.get("student_name") or roll
    jsonld = json.dumps({
        "@context": "https://schema.org",
        "@type": "Person",
        "name": name,
        "identifier": roll,
        "url": f"/u/{roll}",
        "sameAs": ["https://cdc-hitam.onrender.com"],
        "knowsAbout": ["Data Structures", "Algorithms", "Computer Science", data.get("role", "Placement Assessment")]
    }).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    from html import escape
    name_html = escape(str(name), quote=True)
    roll_html = escape(roll, quote=True)
    role_html = escape(str(data.get("role", "Placement Candidate")), quote=True)
    summary_html = escape(stats_text(data), quote=True)
    
    marks_display = escape(f"{data['assessment_score']} / {data['max_marks']}" if data["assessment_score"] is not None else str(data["problems_solved"]), quote=True)
    marks_label = "Assessment Score" if data["assessment_score"] is not None else "Problems Solved"
    pct_display = escape(f"{data['percentage']}%" if data["percentage"] is not None else str(data["topics_attempted"]), quote=True)
    pct_label = "Assessment Score %" if data["percentage"] is not None else "Topics Attempted"
    status_display = escape(str(data["assessment_status"] or "Verified").upper(), quote=True)
    attempts_display = escape(str(data["total_submissions"]), quote=True)
    
    tier_badge = f"<div class='badge' style='background:#059669;margin-left:6px;'>{escape(str(data['placement_tier']), quote=True)} ({escape(str(data.get('tier_band', '')), quote=True)})</div>" if data.get("placement_tier") else ""
    
    return HTMLResponse(
        f"""<!doctype html><html><head>
<meta charset='utf-8'>
<title>{name_html} | Learniverse Portfolio</title>
<meta property='og:title' content='{name_html} — Assessment Portfolio' />
<meta property='og:description' content='Verified mastery profile. {summary_html}' />
<meta property='og:type' content='profile' />
<script type='application/ld+json'>{jsonld}</script>
<style>
body{{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:2rem;}}
.card{{max-width:680px;margin:auto;background:#1e293b;border:1px solid #334155;border-radius:14px;padding:2rem;}}
h1{{color:#60a5fa;margin:0 0 .25rem}}
.badge{{display:inline-block;background:#2563eb;color:#fff;padding:4px 10px;border-radius:999px;font-size:.75rem;margin-top:.5rem}}
.stats{{display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin-top:1.5rem}}
.stat{{background:#0f172a;padding:1rem;border-radius:10px;text-align:center}}
.stat .n{{font-size:1.75rem;font-weight:800;color:#38bdf8}}
.stat .l{{font-size:.75rem;text-transform:uppercase;letter-spacing:.1em;color:#94a3b8;margin-top:.25rem}}
a.cta{{display:block;margin-top:1.5rem;background:#2563eb;color:#fff;text-align:center;padding:.75rem;border-radius:10px;text-decoration:none;font-weight:600}}
</style></head><body>
<div class='card'>
<h1>{name_html} ({roll_html})</h1>
<div class='badge'>Verified via Learniverse AI • {role_html}</div>
{tier_badge}
<div class='stats'>
<div class='stat'><div class='n'>{marks_display}</div><div class='l'>{marks_label}</div></div>
<div class='stat'><div class='n'>{pct_display}</div><div class='l'>{pct_label}</div></div>
<div class='stat'><div class='n'>{attempts_display}</div><div class='l'>Total Attempted</div></div>
<div class='stat'><div class='n'>{status_display}</div><div class='l'>Evaluation Status</div></div>
</div>
<a class='cta' href='{data["external_link"]}' target='_blank'>View on CDC HITAM Track Portal →</a>
</div></body></html>""",
        media_type="text/html"
    )


@router.get("/badge/{roll_number}.svg")
def portfolio_badge_svg(roll_number: str, current_user: User = Depends(get_current_user)):
    """SVG assessment badge available only to the verified portfolio owner or admin."""
    _assert_student_route_owner(current_user, roll_number)
    data = get_portfolio(roll_number, current_user)
    return Response(
        content=f"""<svg xmlns='http://www.w3.org/2000/svg' width='220' height='36'>
<rect width='220' height='36' rx='6' fill='#1e293b' stroke='#334155'/>
<circle cx='18' cy='18' r='7' fill='#38bdf8'/>
<text x='32' y='22' font-family='system-ui' font-size='12' fill='#e2e8f0' font-weight='600'>Learniverse · {data["problems_solved"]} solved</text>
<text x='32' y='32' font-family='system-ui' font-size='9' fill='#94a3b8'>{data["topics_attempted"]} topics · verified</text>
</svg>""",
        media_type="image/svg+xml"
    )
