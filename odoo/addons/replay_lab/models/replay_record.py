from odoo import _, api, fields, models
from odoo.exceptions import UserError, ValidationError


class ReplayRecord(models.Model):
    """A small business-like document used as the subject of failure scenarios."""

    _name = "replay.record"
    _description = "Replay Record"
    _order = "id desc"

    name = fields.Char(required=True)
    reference = fields.Char(required=True, index=True)
    quantity = fields.Integer(default=1)
    amount_total = fields.Float(default=0.0)
    state = fields.Selection(
        [("draft", "Draft"), ("confirmed", "Confirmed")],
        default="draft",
        required=True,
    )
    correlation_id = fields.Char(index=True)

    _sql_constraints = [
        (
            "reference_unique",
            "unique(reference)",
            "Reference must be unique per replay record.",
        ),
    ]

    @api.constrains("quantity")
    def _check_quantity(self):
        for record in self:
            if record.quantity < 0:
                raise ValidationError(
                    _("Quantity must be zero or positive (got %s).", record.quantity)
                )

    def action_confirm(self):
        for record in self:
            if record.state == "confirmed":
                raise UserError(
                    _("Replay record %s is already confirmed.", record.reference)
                )
            record.state = "confirmed"
        return True

    def average_unit_price(self):
        """Deliberately naive: divides by quantity without guarding zero."""
        self.ensure_one()
        return self.amount_total / self.quantity
