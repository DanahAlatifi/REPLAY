"""Minimal Odoo JSON-RPC client.

JSON-RPC is used instead of XML-RPC because Odoo serialises exceptions with the
fully-qualified class name, message and server traceback, which is exactly the
evidence REPLAY needs.
"""

import itertools
from typing import Any

import httpx


class TargetUnavailable(Exception):
    """The target could not be reached or refused the connection/credentials."""


class TargetTimeout(Exception):
    """The target did not answer within the allotted time."""


class OdooRPCError(Exception):
    """An exception raised inside Odoo and returned over JSON-RPC."""

    def __init__(self, name: str, message: str, debug: str = "", code: int | None = None):
        super().__init__(f"{name}: {message}")
        self.name = name or "UnknownError"
        self.message = message or ""
        self.debug = debug or ""
        self.code = code

    @property
    def short_name(self) -> str:
        return self.name.rsplit(".", 1)[-1]


class OdooClient:
    def __init__(self, url: str, db: str, user: str, password: str, timeout: float = 30.0,
                 transport: httpx.BaseTransport | None = None):
        self.url = url.rstrip("/")
        self.db = db
        self.user = user
        self.password = password
        self.timeout = timeout
        self._uid: int | None = None
        self._ids = itertools.count(1)
        self._http = httpx.Client(timeout=timeout, transport=transport)

    def close(self) -> None:
        self._http.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    # -- low level -----------------------------------------------------
    def call(self, service: str, method: str, *args: Any, timeout: float | None = None) -> Any:
        payload = {
            "jsonrpc": "2.0",
            "method": "call",
            "params": {"service": service, "method": method, "args": list(args)},
            "id": next(self._ids),
        }
        try:
            response = self._http.post(
                f"{self.url}/jsonrpc", json=payload,
                timeout=timeout if timeout is not None else self.timeout,
            )
        except httpx.TimeoutException as exc:
            raise TargetTimeout(f"No response from {self.url} within the timeout") from exc
        except httpx.HTTPError as exc:
            raise TargetUnavailable(f"Cannot reach Odoo at {self.url}: {exc}") from exc

        if response.status_code != 200:
            raise TargetUnavailable(f"Odoo answered HTTP {response.status_code} at {self.url}/jsonrpc")
        try:
            body = response.json()
        except ValueError as exc:
            raise TargetUnavailable("Odoo returned a non-JSON response") from exc

        if body.get("error"):
            err = body["error"]
            data = err.get("data") or {}
            raise OdooRPCError(
                name=data.get("name") or err.get("message", "UnknownError"),
                message=data.get("message") or err.get("message", ""),
                debug=data.get("debug", ""),
                code=err.get("code"),
            )
        return body.get("result")

    # -- helpers ---------------------------------------------------------
    def version(self) -> dict:
        return self.call("common", "version")

    def authenticate(self) -> int:
        if self._uid:
            return self._uid
        uid = self.call("common", "authenticate", self.db, self.user, self.password, {})
        if not uid:
            raise TargetUnavailable(f"Authentication failed for user '{self.user}' on database '{self.db}'")
        self._uid = int(uid)
        return self._uid

    def execute_kw(self, model: str, method: str, args: list | None = None, kwargs: dict | None = None,
                   timeout: float | None = None) -> Any:
        uid = self.authenticate()
        return self.call(
            "object", "execute_kw", self.db, uid, self.password, model, method,
            args or [], kwargs or {}, timeout=timeout,
        )

    def addon_state(self, name: str = "replay_lab") -> dict | None:
        rows = self.execute_kw(
            "ir.module.module", "search_read", [[["name", "=", name]]],
            {"fields": ["name", "state", "latest_version"], "limit": 1},
        )
        return rows[0] if rows else None
