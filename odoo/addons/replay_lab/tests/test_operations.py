from psycopg2 import IntegrityError

from odoo.exceptions import AccessError, MissingError, UserError, ValidationError
from odoo.tests.common import TransactionCase, tagged
from odoo.tools import mute_logger

from ..models.replay_operations import OperationInputError

MUTE = ("odoo.addons.replay_lab.models.replay_operations", "odoo.sql_db")


@tagged("post_install", "-at_install", "replay_lab")
class TestReplayOperations(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.engine = cls.env["replay.lab.engine"]

    def run_op(self, op, params):
        return self.engine.run_operation(op, params, "t-op")

    def test_registry(self):
        self.assertEqual(len(self.engine.list_operations()), 9)

    @mute_logger(*MUTE)
    def test_unknown_operation_and_inputs_refused(self):
        with self.assertRaises(UserError):
            self.run_op("execute_python", {"code": "1"})
        with self.assertRaises(OperationInputError):
            self.run_op("quantity_constraint", {"quantity": 1, "sql": "DROP TABLE"})
        with self.assertRaises(OperationInputError):
            self.run_op("quantity_constraint", {"quantity": "1"})
        with self.assertRaises(OperationInputError):
            self.run_op("access_check", {"model": "ir.config_parameter", "operation": "read", "as_user": "admin"})

    @mute_logger(*MUTE)
    def test_required_field(self):
        with self.assertRaises(IntegrityError), self.cr.savepoint():
            self.run_op("required_field", {"field": "name", "provide_value": False})
        self.assertEqual(self.run_op("required_field", {"field": "name", "provide_value": True})["status"], "ok")

    @mute_logger(*MUTE)
    def test_record_exists(self):
        partner = self.env["res.partner"].create({"name": "Exists"})
        self.assertEqual(self.run_op("record_exists", {"model": "res.partner", "record_id": partner.id})["status"], "ok")
        with self.assertRaises(MissingError):
            self.run_op("record_exists", {"model": "replay.record", "record_id": 1999999999})

    @mute_logger(*MUTE)
    def test_unique_constraint(self):
        self.assertEqual(self.run_op("unique_constraint", {"reference": "UQ-OK", "duplicate": False})["status"], "ok")
        with self.assertRaises(IntegrityError), self.cr.savepoint():
            self.run_op("unique_constraint", {"reference": "UQ-DUP", "duplicate": True})

    @mute_logger(*MUTE)
    def test_access_check(self):
        with self.assertRaises(AccessError):
            self.run_op("access_check", {"model": "replay.secret", "operation": "read", "as_user": "restricted"})
        ok = self.run_op("access_check", {"model": "replay.record", "operation": "read", "as_user": "restricted"})
        self.assertTrue(ok["result"]["allowed"])

    @mute_logger(*MUTE)
    def test_business_rules(self):
        self.assertEqual(self.run_op("confirm_document", {"confirmations": 1})["result"]["state"], "confirmed")
        with self.assertRaises(UserError):
            self.run_op("confirm_document", {"confirmations": 2})
        with self.assertRaises(ValidationError):
            self.run_op("quantity_constraint", {"quantity": -1})
        with self.assertRaises(ZeroDivisionError):
            self.run_op("unit_price_calculation", {"quantity": 0, "amount_total": 10})
        ok = self.run_op("unit_price_calculation", {"quantity": 4, "amount_total": 100})
        self.assertEqual(ok["result"]["average_unit_price"], 25.0)

    @mute_logger(*MUTE)
    def test_config_lookup(self):
        with self.assertRaises(KeyError):
            self.run_op("config_lookup", {"currency": "SAR"})
        self.assertEqual(self.run_op("config_lookup", {"currency": "USD"})["status"], "ok")
