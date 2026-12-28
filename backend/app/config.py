from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/theia"
    jwt_secret: str = "change-me-in-production"
    cors_origins: str = "http://localhost:8081,exp://127.0.0.1:8081"

    # Sarvam AI (backend only — never expose to /mobile)
    sarvam_api_key: str = ""
    sarvam_base_url: str = "https://api.sarvam.ai/v2"
    prism_ask_threshold: float = 0.72

    # Sarvam Samvaad Voice Agent (backend only — never expose to /mobile)
    # Optional dedicated workspace key (sk_samvaad_...) — falls back to SARVAM_API_KEY if empty
    samvaad_api_key: str = ""
    samvaad_org_id: str = ""
    samvaad_workspace_id: str = ""
    samvaad_app_id: str = "Conversatio-bae63c5a-b3b8"
    samvaad_app_version: int = 5
    samvaad_webhook_secret: str = ""

    # Public tunnel / production security
    allow_public_dev_endpoints: bool = False
    allow_registration: bool = True
    registration_invite_code: str = ""
    max_audio_upload_bytes: int = 20 * 1024 * 1024  # 20 MB hard cap on voice uploads (up to 2m30s)
    samvaad_max_session_seconds: int = 1800
    samvaad_max_audio_chunk_bytes: int = 65536
    samvaad_webhook_max_skew_seconds: int = 300

    # OpenTelemetry / Arize Phoenix & Postgres telemetry
    phoenix_collector_endpoint: str = "http://localhost:6006/v1/traces"
    otel_service_name: str = "theia-backend"
    telemetry_db_enabled: bool = True
    telemetry_flush_interval_sec: float = 30.0

    # External book metadata
    books_user_agent: str = "TheiaBookCompanion/1.0 (hackathon@example.com)"
    google_books_api_key: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
