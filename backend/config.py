# backend/config.py
import os
import logging
from dotenv import load_dotenv

logger = logging.getLogger("learniverse.config")

def parse_origin_list(value: str) -> list[str]:
    """Split a comma-separated list of website addresses into clean https/http origins."""
    origins: list[str] = []
    for item in (value or "").split(","):
        origin = item.strip().rstrip("/")
        if origin and origin != "*" and origin.startswith(("http://", "https://")) and origin not in origins:
            origins.append(origin)
    return origins


class Settings:
    def __init__(self):
        # Load environment variables
        load_dotenv(dotenv_path=".env.local", override=True)
        load_dotenv(dotenv_path=".env", override=False)

        # Base
        self.ENV = os.environ.get("ENV", "development").lower()
        self.IS_DEV = self.ENV == "development"
        
        # Authentication keys must be explicitly provisioned by the operator.
        self.API_SECRET_KEY = os.environ.get("API_SECRET_KEY", "").strip()
        
        # APIs
        self.GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        self.OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "").strip()
        self.OPENROUTER_MODEL_NAME = os.environ.get("OPENROUTER_MODEL_NAME", "nvidia/nemotron-3.5-lightning:free")
        
        # Database
        self.DATABASE_URL = os.environ.get("DATABASE_URL")
        requested_pool_min = int(os.environ.get("DB_POOL_MIN_CONNS", "1"))
        requested_pool_max = int(os.environ.get("DB_POOL_MAX_CONNS", "10"))
        if requested_pool_min < 1 or requested_pool_max < 1 or requested_pool_min > requested_pool_max:
            raise ValueError("DB pool sizes must satisfy 1 <= DB_POOL_MIN_CONNS <= DB_POOL_MAX_CONNS")
        self.DB_POOL_MAX_CONNS = min(requested_pool_max, 20)
        self.DB_POOL_MIN_CONNS = min(requested_pool_min, self.DB_POOL_MAX_CONNS, 5)
        if self.DB_POOL_MAX_CONNS != requested_pool_max or self.DB_POOL_MIN_CONNS != requested_pool_min:
            logger.warning("Database pool sizing capped for each worker (min=%s, max=%s)", self.DB_POOL_MIN_CONNS, self.DB_POOL_MAX_CONNS)
        self.DB_POOL_ACQUIRE_TIMEOUT = float(os.environ.get("DB_POOL_ACQUIRE_TIMEOUT", "10.0"))
        # A whole lab can share one campus IP, and every request here must still
        # carry a valid Google-signed token.
        self.GOOGLE_LOGIN_RATE_LIMIT = os.environ.get("GOOGLE_LOGIN_RATE_LIMIT", "").strip() or "1500/minute"
        # Coding questions added to each uploaded (Excel) test when it is created.
        self.SCHEDULED_TEST_CODING_QUESTIONS = min(3, max(0, int(
            os.environ.get("SCHEDULED_TEST_CODING_QUESTIONS", "").strip() or "0"
        )))
        
        # RAG Configuration
        self.SIMILARITY_THRESHOLD = float(os.environ.get("RAG_SIMILARITY_THRESHOLD", "0.8"))
        self.RAG_NUM_RESULTS = 4
        
        # Local execution is always additionally gated by ENV=development.
        self.ALLOW_LOCAL_EXECUTION = self.IS_DEV and (
            os.environ.get("ALLOW_LOCAL_EXECUTION", "false").strip().lower() == "true"
        )
        self.JUDGE0_URL = os.environ.get("JUDGE0_URL", "").strip() or "https://judge0-ce.p.rapidapi.com"
        self.JUDGE0_API_KEY = os.environ.get("JUDGE0_API_KEY", "").strip()
        self.PISTON_FALLBACK_ENABLED = self.IS_DEV and (
            os.environ.get("PISTON_FALLBACK_ENABLED", "false").strip().lower() == "true"
        )
        self.CODE_RUNNER_ISOLATION_VERIFIED = (
            os.environ.get("CODE_RUNNER_ISOLATION_VERIFIED", "false").strip().lower() == "true"
        )
        default_exec_enabled = "true" if self.IS_DEV else "false"
        self.CODE_EXECUTION_ENABLED = (
            os.environ.get("CODE_EXECUTION_ENABLED", default_exec_enabled).strip().lower() == "true"
            and (self.IS_DEV or self.CODE_RUNNER_ISOLATION_VERIFIED)
        )
        self.CODE_EXECUTION_SEMAPHORE_LIMIT = int(os.environ.get("CODE_EXECUTION_SEMAPHORE_LIMIT", "150"))
        self.ASSESSMENT_SEMAPHORE_LIMIT = int(os.environ.get("ASSESSMENT_SEMAPHORE_LIMIT", "150"))
        self.AI_TUTOR_SEMAPHORE_LIMIT = int(os.environ.get("AI_TUTOR_SEMAPHORE_LIMIT", "40"))
        self.ENABLE_REQUEST_FILE_BACKUPS = (
            os.environ.get("ENABLE_REQUEST_FILE_BACKUPS", "false").strip().lower() == "true"
        )
        self.TRUST_PROXY_HEADERS = (
            os.environ.get("TRUST_PROXY_HEADERS", "false").strip().lower() == "true"
        )

        # Assessment settings
        self.ASSESSMENT_MAX_DURATION_SECONDS = int(os.environ.get("ASSESSMENT_MAX_DURATION_SECONDS", "7200"))
        self.ASSESSMENT_GRACE_PERIOD_SECONDS = int(os.environ.get("ASSESSMENT_GRACE_PERIOD_SECONDS", "300"))

        # CDC HITAM Integration Settings
        self.CDC_SYNC_ENABLED = os.environ.get("CDC_SYNC_ENABLED", "true").strip().lower() == "true"
        self.CDC_HITAM_URL = os.environ.get("CDC_HITAM_URL", "https://cdc-hitam.onrender.com").strip()
        self.CDC_TRACKS_BACKEND_URL = os.environ.get("CDC_TRACKS_BACKEND_URL", "https://cdc-tracks-backend.onrender.com").strip()
        self.CDC_HITAM_WEBHOOK_URL = os.environ.get("CDC_HITAM_WEBHOOK_URL", "").strip()
        self.CDC_API_SECRET_KEY = os.environ.get("CDC_API_SECRET_KEY", "").strip()

        # Redis
        self.REDIS_URL = os.environ.get("REDIS_URL", "")

        # CORS
        # FRONTEND_URL may list several website addresses separated by commas, so the
        # vercel.app address and a custom domain can both stay valid at the same time.
        frontend_urls = parse_origin_list(os.environ.get("FRONTEND_URL", "https://learniverse-ai.vercel.app"))
        if not frontend_urls:
            frontend_urls = ["https://learniverse-ai.vercel.app"]
        self.ALLOWED_ORIGINS = [
            "http://localhost:8080",
            "http://127.0.0.1:8080",
            "http://localhost:8081",
            "http://127.0.0.1:8081",
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "https://cdc-hitam.onrender.com",
            "https://cdc-tracks-backend.onrender.com",
            *frontend_urls,
        ]

# Global singleton settings
settings = Settings()

# Backward compatibility for direct imports
ALLOWED_ORIGINS = settings.ALLOWED_ORIGINS
SIMILARITY_THRESHOLD = settings.SIMILARITY_THRESHOLD
RAG_NUM_RESULTS = settings.RAG_NUM_RESULTS
OPENROUTER_MODEL_NAME = settings.OPENROUTER_MODEL_NAME
DB_POOL_MIN_CONNS = settings.DB_POOL_MIN_CONNS
DB_POOL_MAX_CONNS = settings.DB_POOL_MAX_CONNS
DB_POOL_ACQUIRE_TIMEOUT = settings.DB_POOL_ACQUIRE_TIMEOUT
CODE_EXECUTION_SEMAPHORE_LIMIT = settings.CODE_EXECUTION_SEMAPHORE_LIMIT
