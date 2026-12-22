import os
from dataclasses import dataclass, field


def _csv(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


@dataclass
class Settings:
    database_url: str = field(default_factory=lambda: os.getenv("DATABASE_URL", "sqlite:///./replay.db"))
    odoo_url: str = field(default_factory=lambda: os.getenv("ODOO_URL", "http://localhost:8069").rstrip("/"))
    odoo_db: str = field(default_factory=lambda: os.getenv("ODOO_DB", "replay_lab"))
    odoo_user: str = field(default_factory=lambda: os.getenv("ODOO_USER", "admin"))
    odoo_password: str = field(default_factory=lambda: os.getenv("ODOO_PASSWORD", "admin"))
    odoo_timeout: float = field(default_factory=lambda: float(os.getenv("ODOO_TIMEOUT", "30")))
    cors_origins: list[str] = field(
        default_factory=lambda: _csv(os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"))
    )
    max_concurrent_runs: int = field(default_factory=lambda: int(os.getenv("MAX_CONCURRENT_RUNS", "2")))
    log_level: str = field(default_factory=lambda: os.getenv("LOG_LEVEL", "INFO"))
