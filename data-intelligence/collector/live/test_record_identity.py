import unittest
from parse_and_ingest import make_record_fingerprint

BASE = {
    "battlefield_id": "bf-1", "battle_type": 301, "result": 1, "side": 0,
    "attacker_state_id": 3475, "attacker_uid": 144877615,
    "defender_state_id": 3476, "defender_uid": 144757987,
    "attacker_nickname": "ACĒ", "defender_nickname": "Other",
    "attacker_alliance": "IDN", "defender_alliance": "ARX",
}

class RecordIdentityTests(unittest.TestCase):
    def test_nickname_and_alliance_changes_do_not_duplicate_event(self):
        changed = dict(BASE, attacker_nickname="New Nick", attacker_alliance="XYZ")
        self.assertEqual(make_record_fingerprint(BASE)[0], make_record_fingerprint(changed)[0])

    def test_state_id_is_part_of_player_identity(self):
        changed = dict(BASE, attacker_state_id=3476)
        self.assertNotEqual(make_record_fingerprint(BASE)[0], make_record_fingerprint(changed)[0])

    def test_zero_is_not_treated_as_missing(self):
        zero = dict(BASE, side=0)
        missing = dict(BASE, side=None)
        self.assertNotEqual(make_record_fingerprint(zero)[1], make_record_fingerprint(missing)[1])

    def test_uid_is_part_of_player_identity(self):
        changed = dict(BASE, attacker_uid=144877616)
        self.assertNotEqual(make_record_fingerprint(BASE)[0], make_record_fingerprint(changed)[0])

if __name__ == "__main__":
    unittest.main()
