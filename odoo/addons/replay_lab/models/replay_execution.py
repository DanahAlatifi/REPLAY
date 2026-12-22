from odoo import fields, models


class ReplayExecution(models.Model):
    """Server-side evidence for every scenario execution.

    Written through an independent cursor by ``replay.lab.engine`` so that it
    is committed even when the scenario's own transaction is rolled back.
    """

    _name = "replay.execution"
    _description = "Replay Execution (server evidence)"
    _order = "id desc"
    _rec_name = "scenario_code"

    scenario_code = fields.Char(required=True, index=True)
    correlation_id = fields.Char(index=True)
    status = fields.Selection(
        [("succeeded", "Succeeded"), ("failed", "Failed")],
        required=True,
    )
    params_json = fields.Text()
    exception_type = fields.Char()
    exception_message = fields.Text()
    server_traceback = fields.Text()
    duration_ms = fields.Integer()
    odoo_version = fields.Char()
    database = fields.Char()
