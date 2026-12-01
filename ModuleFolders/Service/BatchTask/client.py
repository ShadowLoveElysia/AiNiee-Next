"""Authenticated loopback JSON RPC for a book worker; credentials stay in memory."""
from __future__ import annotations

import json
from multiprocessing.connection import Client
import os
import threading


_sequence_lock = threading.RLock()
_sequence = 0
_phase = "translate"
MAX_MESSAGE_BYTES = 32 * 1024 * 1024


def enabled() -> bool:
    return bool(os.environ.get("AINIEE_BATCH_CHILD_ID"))


def rpc(message: dict) -> dict:
    address = json.loads(os.environ["AINIEE_BATCH_IPC_ADDRESS"])
    if not isinstance(address, list) or len(address) != 2 or address[0] != "127.0.0.1":
        raise RuntimeError("Batch IPC must use the authenticated local endpoint")
    port = address[1]
    if isinstance(port, bool) or not isinstance(port, int) or not 0 < port < 65536:
        raise RuntimeError("Invalid batch IPC port")
    auth = bytes.fromhex(os.environ["AINIEE_BATCH_IPC_AUTH"])
    envelope = {
        **message,
        "parent_id": os.environ["AINIEE_BATCH_PARENT_ID"],
        "child_id": os.environ["AINIEE_BATCH_CHILD_ID"],
        "run_id": os.environ["AINIEE_BATCH_RUN_ID"],
    }
    encoded = json.dumps(envelope, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(encoded) > MAX_MESSAGE_BYTES:
        raise RuntimeError("Batch IPC message is too large")
    with Client((address[0], port), authkey=auth) as connection:
        connection.send_bytes(encoded)
        if not connection.poll(10):
            raise TimeoutError("Batch scheduler did not acknowledge the worker")
        response = json.loads(connection.recv_bytes(MAX_MESSAGE_BYTES))
    if not isinstance(response, dict):
        raise RuntimeError("Invalid batch scheduler response")
    if response.get("error"):
        raise RuntimeError("Batch scheduler rejected the worker message")
    return response


def set_phase(phase: str) -> None:
    global _phase
    if phase not in {"translate", "polish"}:
        raise ValueError("Invalid batch task phase")
    with _sequence_lock:
        _phase = phase


def emit_event(payload: dict, *, phase: str | None = None) -> dict:
    global _sequence
    # Keep delivery in sequence order even when callbacks run in multiple threads.
    with _sequence_lock:
        _sequence += 1
        return rpc({"kind": "event", "phase": phase or payload.get("phase") or _phase,
                    "seq": _sequence, "payload": payload})
