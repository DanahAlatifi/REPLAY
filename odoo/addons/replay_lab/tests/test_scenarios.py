from psycopg2 import IntegrityError

from odoo.exceptions import AccessError, MissingError, UserError, ValidationError
from odoo.tests.common import TransactionCase, tagged
from odoo.tools import mute_logger


@tagged("post_install", "-at_install", "replay_lab")
class TestReplayScenarios(TransactionCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.engine = cls.env["replay.lab.engine"]

    def test_allowlist(self):
        self.assertIn("validation_error", self.engine.list_scenarios())
        with self.assertRaises(UserError):
            self.engine.run_scenario("rm_rf_slash", {}, "t-0")

    def test_baseline_succeeds(self):
        result = self.engine.run_scenario("baseline_healthcheck", {}, "t-base")
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["result"]["average_unit_price"], 5.0)

    @mute_logger("odoo.addons.replay_lab.models.replay_engine")
    def test_validation_error(self):
        with self.assertRaises(ValidationError):
            self.engine.run_scenario("validation_error", {"quantity": -3}, "t-val")

    @mute_logger("odoo.addons.replay_lab.models.replay_engine", "odoo.sql_db")
    def test_unique_constraint(self):
        with self.assertRaises(IntegrityError), self.cr.savepoint():
            self.engine.run_scenario("unique_constraint", {"reference": "DUP-TEST"}, "t-dup")

    @mute_logger("odoo.addons.replay_lab.models.replay_engine")
    def test_access_error(self):
        with self.assertRaises(AccessError):
            self.engine.run_scenario("access_error", {}, "t-acl")

    @mute_logger("odoo.addons.replay_lab.models.replay_engine")
    def test_missing_record(self):
        with self.assertRaises(MissingError):
            self.engine.run_scenario("missing_record", {"record_id": 1999999999}, "t-miss")

    @mute_logger("odoo.addons.replay_lab.models.replay_engine")
    def test_user_error(self):
        with self.assertRaises(UserError):
            self.engine.run_scenario("user_error", {}, "t-usr")

    @mute_logger("odoo.addons.replay_lab.models.replay_engine")
    def test_zero_division(self):
        with self.assertRaises(ZeroDivisionError):
            self.engine.run_scenario("zero_division", {}, "t-zdv")

    @mute_logger("odoo.addons.replay_lab.models.replay_engine")
    def test_key_error(self):
        with self.assertRaises(KeyError):
            self.engine.run_scenario("key_error", {"currency": "SAR"}, "t-key")
        ok = self.engine.run_scenario("key_error", {"currency": "USD"}, "t-key-ok")
        self.assertEqual(ok["result"]["rate"], 1.0)

    def test_non_admin_refused(self):
        restricted = self.env.ref("replay_lab.user_replay_restricted")
        with self.assertRaises(UserError):
            self.engine.with_user(restricted).run_scenario("baseline_healthcheck", {}, "t-na")
