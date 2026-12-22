from odoo import fields, models


class ReplaySecret(models.Model):
    """Restricted to Settings administrators; used by the access_error scenario."""

    _name = "replay.secret"
    _description = "Replay Secret"

    name = fields.Char(required=True)
    value = fields.Char()
