import importlib.util
import struct
import unittest
from pathlib import Path

MODULE = Path(__file__).resolve().parents[1] / "data-intelligence" / "collector" / "live" / "pcap_tcp_receiver.py"
SPEC = importlib.util.spec_from_file_location("wos_receiver", MODULE)
RECEIVER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RECEIVER)


def ipv4_tcp(src_port, dst_port, payload):
    src = bytes((10, 0, 0, 2))
    dst = bytes((10, 0, 0, 1))
    tcp = struct.pack("!HHIIHHHH", src_port, dst_port, 1234, 0, (5 << 12) | 0x18, 65535, 0, 0) + payload
    total = 20 + len(tcp)
    ip = struct.pack("!BBHHHBBH4s4s", 0x45, 0, total, 1, 0, 64, 6, 0, src, dst)
    return ip + tcp


class ReceiverPrivacyTest(unittest.TestCase):
    def test_port_13321_returns_only_ports_and_payload_length(self):
        secret_like_payload = b"synthetic-private-content-must-not-be-returned"
        info = RECEIVER.packet_info(ipv4_tcp(13321, 45000, secret_like_payload), 101)
        self.assertEqual(info, (13321, 45000, len(secret_like_payload)))
        self.assertNotIn(secret_like_payload, info)

    def test_port_30101_is_detectable_for_existing_pipeline(self):
        info = RECEIVER.packet_info(ipv4_tcp(30101, 45000, b"battle-data"), 101)
        self.assertEqual(info, (30101, 45000, len(b"battle-data")))


if __name__ == "__main__":
    unittest.main()
