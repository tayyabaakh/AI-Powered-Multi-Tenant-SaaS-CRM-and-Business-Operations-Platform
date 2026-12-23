from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables / .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "nexacrm-ai-service"
    app_env: Literal["development", "test", "production"] = "development"
    host: str = "127.0.0.1"
    port: int = 8000
    log_level: str = "info"

    # Placeholders for Phase 6 (Gemini is NOT initialized in Phase 1).
    gemini_api_key: str | None = None
    ai_service_token: str | None = None


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
