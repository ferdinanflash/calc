import importlib.util
import struct
import tempfile
import unittest
from pathlib import Path

import msgpack

MODULE = Path(__file__).resolve().parents[1] / "data-intelligence" / "collector" / "live" / "parse_and_ingest.py"
SPEC = importlib.util.spec_from_file_location("wos_parser", MODULE)
PARSER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PARSER)

def tcp_packet(src_port, dst_port, seq, payload):
    src = bytes((10, 0, 0, 2))
    dst = bytes((10, 0, 0, 1))
    tcp = struct.pack("!HHIIHHHH", src_port, dst_port, seq, 0, (5 << 12) | 0x18, 65535, 0, 0) + payload
    total = 20 + len(tcp)
    ip = struct.pack("!BBHHHBBH4s4s", 0x45, 0, total, 1, 0, 64, 6, 0, src, dst)
    return ip + tcp

def write_pcap(path, packets):
    header = struct.pack("<IHHIIII", 0xA1B2C3D4, 2, 4, 0, 0, 65535, 101)
    with path.open("wb") as f:
        f.write(header)
        for index, packet in enumerate(packets):
            f.write(struct.pack("<IIII", 1700000000 + index, 0, len(packet), len(packet)))
            f.write(packet)

class ParserSmokeTest(unittest.TestCase):
    def test_extracts_only_port_30101_observations(self):
        battle = {
            "battle_type": 1, "battlefield_id": 123, "result": 1, "side": 0,
            "atk_uid": 101, "def_uid": 202, "atk_kid": 3475, "def_kid": 3476,
            "atk_nickName": "Alpha", "def_nickName": "Bravo",
            "atk_abbr": "IDN", "def_abbr": "ARX"
        }
        leaderboard = {
            "rank": 4, "player_uid": 303, "nickname": "Gamma",
            "hero_power": 1234567, "total_hero_power": 7654321,
            "alliance_tag": "XYZ", "state_id": 3475
        }
        private_map = {"auth_token": "never-export", "session_id": "never-export", "rank": 1}
        stream = (msgpack.packb(battle, use_bin_type=True) +
                  msgpack.packb(leaderboard, use_bin_type=True) +
                  msgpack.packb(private_map, use_bin_type=True))
        packets = [
            tcp_packet(30101, 41000, 1000, stream),
            tcp_packet(41000, 30101, 2000, b"client-request"),
            tcp_packet(13321, 42000, 3000, b"must-not-be-read")
        ]
        with tempfile.TemporaryDirectory() as folder:
            pcap = Path(folder) / "sample.pcap"
            write_pcap(pcap, packets)
            result = PARSER.analyze(pcap)
        self.assertEqual(result["candidateRecordCount"], 1)
        self.assertEqual(len(result["playerObservations"]), 2)
        self.assertEqual(len(result["allianceObservations"]), 2)
        self.assertEqual(result["tcpFlowCount"], 2)
        self.assertEqual(result["port13321PayloadBytes"], 0)
        self.assertTrue(result["records"][0]["record_fingerprint"])
        self.assertGreater(result["safeMessagePackKeyCounts"].get("hero_power", 0), 0)
        self.assertGreater(result["safeMessagePackKeyCounts"].get("total_hero_power", 0), 0)
        self.assertNotIn("auth_token", result["safeMessagePackKeyCounts"])
        self.assertNotIn("session_id", result["safeMessagePackKeyCounts"])
        self.assertEqual({p["player_uid"] for p in result["playerObservations"]}, {101, 202})

class RecordIdentityTest(unittest.TestCase):
    BASE = {
        "battlefield_id": "bf-1", "battle_type": 301, "result": 1, "side": 0,
        "attacker_state_id": 3475, "attacker_uid": 144877615,
        "defender_state_id": 3476, "defender_uid": 144757987,
        "attacker_nickname": "ACĒ", "defender_nickname": "Other",
        "attacker_alliance": "IDN", "defender_alliance": "ARX",
    }

    def test_mutable_names_and_alliances_do_not_change_event_identity(self):
        changed = dict(self.BASE, attacker_nickname="New Nick", attacker_alliance="XYZ")
        self.assertEqual(PARSER.make_record_fingerprint(self.BASE)[0],
                         PARSER.make_record_fingerprint(changed)[0])

    def test_state_id_is_part_of_identity(self):
        changed = dict(self.BASE, attacker_state_id=3476)
        self.assertNotEqual(PARSER.make_record_fingerprint(self.BASE)[0],
                            PARSER.make_record_fingerprint(changed)[0])

    def test_zero_is_not_treated_as_missing(self):
        zero = dict(self.BASE, side=0)
        missing = dict(self.BASE, side=None)
        self.assertNotEqual(PARSER.make_record_fingerprint(zero)[1],
                            PARSER.make_record_fingerprint(missing)[1])

    def test_uid_is_part_of_identity(self):
        changed = dict(self.BASE, attacker_uid=144877616)
        self.assertNotEqual(PARSER.make_record_fingerprint(self.BASE)[0],
                            PARSER.make_record_fingerprint(changed)[0])


if __name__ == "__main__":
    unittest.main()
