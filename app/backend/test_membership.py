import unittest
from datetime import datetime
from types import SimpleNamespace
from services.studio_plan import BEIJING, entitlement, extend_month, restriction, today


class PlanTests(unittest.TestCase):
    def test_free(self):
        account = SimpleNamespace(expires_at=0, used_day='')
        self.assertFalse(restriction(entitlement(account), False))
        self.assertTrue(restriction(entitlement(account), True))
        account.used_day = today()
        self.assertTrue(restriction(entitlement(account), False))
        account.used_day = '2020-09-10'
        self.assertFalse(restriction(entitlement(account), False))

    def test_member(self):
        account = SimpleNamespace(expires_at=extend_month(0, datetime.now(BEIJING).timestamp()), used_day=today())
        for tuning in (True, False):
            self.assertFalse(restriction(entitlement(account), tuning))

    def test_month(self):
        def timestamp(y, m, d):
            return int(datetime(y, m, d, 14, 30, tzinfo=BEIJING).timestamp())
        start = timestamp(2027, 12, 31)
        end = extend_month(0, start)
        self.assertEqual(end, timestamp(2028, 1, 31))
        self.assertEqual(extend_month(end, start), timestamp(2028, 2, 29))
