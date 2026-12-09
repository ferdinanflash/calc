#!/usr/bin/env python3
"""Receive PCAPdroid TCP Exporter; persist port 30101 only.

For TCP/13321, collect packet and payload-byte counters only. Its payload is
never written to disk, decoded, or forwarded. A small JSON traffic summary is
written beside the filtered PCAP.
"""
from __future__ import annotations
import argparse
import json
import os
import socket
import struct
import sys
from pathlib import Path

MAGICS = {
    b"\xd4\xc3\xb2\xa1": "<",
    b"\xa1\xb2\xc3\xd4": ">",
    b"\x4d\x3c\xb2\xa1": "<",
    b"\xa1\xb2\x3c\x4d": ">",
}


def recv_exact(sock: socket.socket, size: int) -> bytes | None:
    chunks = bytearray()
    while len(chunks) < size:
        part = sock.recv(size - len(chunks))
        if not part:
            return None if not chunks else bytes(chunks)
        chunks.extend(part)
    return bytes(chunks)


def packet_info(packet: bytes, linktype: int):
    """Return (src_port, dst_port, tcp_payload_length), without retaining payload."""
    off = 0
    if linktype == 1:
        if len(packet) < 14:
            return None
        ethertype = struct.unpack_from(">H", packet, 12)[0]
        off = 14
        while ethertype in (0x8100, 0x88A8, 0x9100):
            if len(packet) < off + 4:
                return None
            ethertype = struct.unpack_from(">H", packet, off + 2)[0]
            off += 4
        if ethertype != 0x0800:
            return None
    elif linktype != 101:
        return None

    if len(packet) < off + 20 or packet[off] >> 4 != 4:
        return None
    ihl = (packet[off] & 0x0F) * 4
    if ihl < 20 or len(packet) < off + ihl + 20 or packet[off + 9] != 6:
        return None
    ip_total = struct.unpack_from(">H", packet, off + 2)[0]
    ip_end = min(len(packet), off + ip_total) if ip_total >= ihl else len(packet)
    tcp = off + ihl
    if ip_end < tcp + 20:
        return None
    src_port, dst_port = struct.unpack_from(">HH", packet, tcp)
    tcp_header_len = (packet[tcp + 12] >> 4) * 4
    if tcp_header_len < 20 or tcp + tcp_header_len > ip_end:
        return None
    return src_port, dst_port, max(0, ip_end - (tcp + tcp_header_len))


def write_summary(path: Path, total: int, saved: int, dropped: int, stats: dict):
    summary = {
        "collectorVersion": "1.1.0",
        "privacy": {
            "port13321PayloadStored": False,
            "port13321PayloadDecoded": False,
            "port13321PayloadUploaded": False,
            "onlyPort30101PacketsPersisted": True
        },
        "packetsReceived": total,
        "port30101PacketsPersisted": saved,
        "otherPacketsDiscarded": dropped,
        "port13321": stats
    }
    target = path.with_suffix(".traffic-summary.json")
    target.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"Traffic summary (metadata only): {target}", flush=True)


def serve(host: str, port: int, output: Path, idle_timeout: float, max_bytes: int) -> int:
    output.parent.mkdir(parents=True, exist_ok=True)
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind((host, port))
    server.listen(1)
    print(f"Listening on {host}:{port}; waiting for PCAPdroid TCP Exporter", flush=True)
    conn, peer = server.accept()
    print(f"Connected: {peer[0]}:{peer[1]}", flush=True)
    if idle_timeout > 0:
        conn.settimeout(idle_timeout)

    saved = dropped = total = 0
    p13321 = {
        "sourcePortPackets": 0,
        "sourcePortPayloadBytes": 0,
        "destinationPortPackets": 0,
        "destinationPortPayloadBytes": 0
    }
    try:
        global_header = recv_exact(conn, 24)
        if global_header is None or len(global_header) != 24:
            raise ValueError("Missing or truncated PCAP global header")
        endian = MAGICS.get(global_header[:4])
        if endian is None:
            raise ValueError("Unsupported stream: expected classic PCAP (not PCAPNG)")
        _, _, _, _, snaplen, linktype = struct.unpack(endian + "HHIIII", global_header[4:24])
        if snaplen < 1 or snaplen > 16 * 1024 * 1024:
            raise ValueError("Invalid PCAP snaplen")

        with output.open("wb") as f:
            f.write(global_header)
            while True:
                try:
                    record_header = recv_exact(conn, 16)
                except socket.timeout:
                    print("Idle timeout; closing capture segment", flush=True)
                    break
                if record_header is None:
                    break
                if len(record_header) != 16:
                    print("Truncated packet header; stopping", flush=True)
                    break
                _, _, incl_len, _ = struct.unpack(endian + "IIII", record_header)
                if incl_len > snaplen or incl_len > 16 * 1024 * 1024:
                    raise ValueError("Packet length exceeds configured safety limit")
                packet = recv_exact(conn, incl_len)
                if packet is None or len(packet) != incl_len:
                    print("Truncated packet body; stopping", flush=True)
                    break

                total += 1
                info = packet_info(packet, linktype)
                if info:
                    src_port, dst_port, payload_len = info
                    if src_port == 13321:
                        p13321["sourcePortPackets"] += 1
                        p13321["sourcePortPayloadBytes"] += payload_len
                    if dst_port == 13321:
                        p13321["destinationPortPackets"] += 1
                        p13321["destinationPortPayloadBytes"] += payload_len

                if info and (info[0] == 30101 or info[1] == 30101):
                    f.write(record_header)
                    f.write(packet)
                    saved += 1
                    if f.tell() > max_bytes:
                        raise ValueError("Filtered capture exceeded maximum output size")
                else:
                    dropped += 1

            f.flush()
            os.fsync(f.fileno())
    finally:
        conn.close()
        server.close()

    write_summary(output, total, saved, dropped, p13321)
    print(
        "Finished: received={} kept_port30101={} discarded={} "
        "port13321_src_packets={} port13321_dst_packets={} file={}".format(
            total, saved, dropped, p13321["sourcePortPackets"],
            p13321["destinationPortPackets"], output
        ),
        flush=True
    )
    if saved == 0:
        output.unlink(missing_ok=True)
        print("No port 30101 packets were captured; empty output removed", flush=True)
        return 2
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=5124)
    parser.add_argument("--output", type=Path, default=Path("captures/wos-30101-live.pcap"))
    parser.add_argument("--idle-timeout", type=float, default=0.0)
    parser.add_argument("--max-mb", type=int, default=128)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535 or args.max_mb < 1:
        parser.error("invalid port or max-mb")
    try:
        return serve(args.host, args.port, args.output, args.idle_timeout, args.max_mb * 1024 * 1024)
    except KeyboardInterrupt:
        print("Interrupted", file=sys.stderr)
        return 130
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
