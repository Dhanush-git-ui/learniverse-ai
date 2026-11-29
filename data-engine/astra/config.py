"""Configuration and Production Permission Gate for Astra Commercial API Ingestion Engine."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
SESSION_DIR = BASE_DIR / "session"


class ProductionPermissionError(PermissionError):
    """Raised when production execution is attempted without full verified commercial permissions."""


@dataclass(frozen=True)
class CommercialPricing:
    """Verified Astra Commercial pricing constants from datasets.useastra.in (before 18% GST)."""

    monthly_fee_paise: int = 500_000          # ₹5,000 / month
    quarterly_fee_paise: int = 1_350_000      # ₹13,500 / quarter
    monthly_allowance_paise: int = 250_000    # ₹2,500 included monthly allowance
    jobs_paise: int = 100                     # ₹1 / job or internship
    study_paise: int = 1_500                  # ₹15 / study question pack
    hiring_paise: int = 2_500                 # ₹25 / company recruitment guide
    minimum_recharge_paise: int = 5_000       # ₹50 minimum wallet top-up
    gst_percent: int = 18
    default_monthly_call_cap: int = 50_000

    def rate_for_dataset(self, dataset: str) -> int:
        mapping = {
            "jobs": self.jobs_paise,
            "study": self.study_paise,
            "hiring": self.hiring_paise,
        }
        if dataset not in mapping:
            raise ValueError(f"Unknown Commercial dataset: {dataset}")
        return mapping[dataset]

    def with_gst_paise(self, base_paise: int) -> int:
        return base_paise + round(base_paise * self.gst_percent / 100)


class AstraConfig:
    """Isolated runtime configuration loaded exclusively from environment variables."""

    def __init__(self, env_file: Path | None = None):
        target_env = env_file or (BASE_DIR / ".env")
        if target_env.exists():
            load_dotenv(dotenv_path=target_env, override=False)

        self.base_url: str = os.environ.get("ASTRA_COMMERCIAL_BASE_URL", "https://useastra.in").rstrip("/")
        self.api_key: str = os.environ.get("ASTRA_COMMERCIAL_API_KEY", "").strip()
        self.environment: str = os.environ.get("ASTRA_ENVIRONMENT", "development").strip().lower()
        self.allow_production: bool = _env_bool("ASTRA_ALLOW_PRODUCTION", False)

        # Granular Step 11 Permission Gate Flags
        self.permission_flags = {
            "production_api_verified": _env_bool("ASTRA_PRODUCTION_API_VERIFIED", False),
            "commercial_pricing_verified": _env_bool("ASTRA_COMMERCIAL_PRICING_VERIFIED", False),
            "permanent_storage_rights": _env_bool("ASTRA_PERMANENT_STORAGE_RIGHTS", False),
            "student_display_rights": _env_bool("ASTRA_STUDENT_DISPLAY_RIGHTS", False),
            "redistribution_rights": _env_bool("ASTRA_REDISTRIBUTION_RIGHTS", False),
            "rag_embedding_rights": _env_bool("ASTRA_RAG_EMBEDDING_RIGHTS", False),
            "job_sync_rights": _env_bool("ASTRA_JOB_SYNC_RIGHTS", False),
            "commercial_usage_rights": _env_bool("ASTRA_COMMERCIAL_USAGE_RIGHTS", False),
        }

        raw_db_path = os.environ.get("ASTRA_STAGING_DB_PATH", str(SESSION_DIR / "astra_staging.db"))
        self.staging_db_path: Path = Path(raw_db_path) if Path(raw_db_path).is_absolute() else (BASE_DIR / raw_db_path)

        raw_export_dir = os.environ.get("ASTRA_EXPORT_DIR", str(SESSION_DIR / "exports"))
        self.export_dir: Path = Path(raw_export_dir) if Path(raw_export_dir).is_absolute() else (BASE_DIR / raw_export_dir)

        self.request_timeout: float = float(os.environ.get("ASTRA_REQUEST_TIMEOUT_SECONDS", "30.0"))
        self.max_retries: int = int(os.environ.get("ASTRA_MAX_RETRIES", "5"))
        self.requests_per_second: float = float(os.environ.get("ASTRA_REQUESTS_PER_SECOND", "2.0"))
        self.synthetic_local: bool = _env_bool("ASTRA_SYNTHETIC_LOCAL", False)
        self.pricing = CommercialPricing()

    def masked_api_key(self) -> str:
        """Never expose real tokens in logs or reports."""
        if not self.api_key:
            return "<unset>"
        if len(self.api_key) <= 12:
            return "[REDACTED]"
        return f"{self.api_key[:10]}...{self.api_key[-4:]}"

    def validate_environment_gate(self, requested_env: str, db_permissions: dict[str, bool] | None = None) -> None:
        """
        Enforces Step 11 Production Permission Gate:
        - Development mode runs synthetic tests safely (no production charges).
        - Production mode is hard-blocked unless ALL 8 commercial/legal permissions
          AND ASTRA_ALLOW_PRODUCTION=true AND an 'astra_live_' key are verified.
        """
        env = requested_env.strip().lower()
        if env == "development":
            if self.api_key.startswith("astra_live_"):
                raise ProductionPermissionError(
                    "Refusing to run 'development' workflow with a live 'astra_live_' key."
                )
            return

        if env != "production":
            raise ValueError(f"Unsupported environment '{requested_env}'. Must be 'development' or 'production'.")

        missing = []
        if not self.allow_production:
            missing.append("ASTRA_ALLOW_PRODUCTION=true")
        for flag, ok in self.permission_flags.items():
            db_ok = bool(db_permissions.get(flag)) if db_permissions else True
            if not (ok and db_ok):
                missing.append(flag)
        if not self.api_key.startswith("astra_live_"):
            missing.append("ASTRA_COMMERCIAL_API_KEY starting with 'astra_live_'")

        if missing:
            raise ProductionPermissionError(
                "Production ingestion is BLOCKED by Step 11 Permission Gate. Unverified requirements: "
                + ", ".join(missing)
            )


def _env_bool(name: str, default: bool = False) -> bool:
    val = os.environ.get(name, "").strip().lower()
    if not val:
        return default
    return val in {"1", "true", "yes", "on"}
