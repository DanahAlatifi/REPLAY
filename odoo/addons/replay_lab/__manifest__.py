{
    "name": "REPLAY Lab",
    "version": "17.0.1.1.0",
    "summary": "Allowlisted, controlled failure scenarios for the REPLAY incident reproduction engine",
    "description": """
REPLAY Lab
==========

Companion addon for REPLAY, the containerized incident reproduction engine.

It exposes a single RPC entry point, ``replay.lab.engine.run_scenario``,
which executes one of a fixed allowlist of failure scenarios. Each scenario
triggers a *real* Odoo/Python failure path (constraint validation, ACL
denial, missing record, unique violation, unhandled exception, slow call...).

Every execution is recorded in ``replay.execution`` through an independent
database cursor, so the server-side evidence survives the rollback of the
failing transaction.

No arbitrary code is ever executed: unknown scenario codes are rejected and
all parameters are validated and clamped server-side.
""",
    "author": "REPLAY",
    "license": "LGPL-3",
    "category": "Technical",
    "depends": ["base"],
    "data": [
        "security/replay_security.xml",
        "security/ir.model.access.csv",
        "data/replay_data.xml",
        "views/replay_views.xml",
    ],
    "installable": True,
    "application": True,
}
