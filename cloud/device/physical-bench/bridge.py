"""USB bridge for an isolated, empty ManageMed cabinet bench."""

import argparse
import json
import os
import sys
import time
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


RESULTS = {"released", "unconfirmed", "not_attempted"}


class Bridge:
    def __init__(self, base, publishable, token, device):
        url = urlsplit(base)
        if url.scheme != "https" or not url.hostname or not url.hostname.endswith(".supabase.co") or url.path not in ("", "/") or url.username or url.password or url.query or url.fragment:
            raise ValueError("Use the HTTPS Supabase project URL")
        self.endpoint = base.rstrip("/") + "/rest/v1/rpc/physical_bench_controller"
        self.headers = {
            "apikey": publishable,
            "content-type": "application/json",
            "x-managemed-device-token": token,
        }
        self.device = device
        self.http = build_opener(NoRedirect())

    def call(self, **fields):
        request = Request(self.endpoint, json.dumps({"did": self.device, **fields}).encode(), self.headers)
        with self.http.open(request, timeout=6) as response:
            return json.load(response)


def run_open(port, cabinet):
    port.reset_input_buffer()
    port.write(f"MM:OPEN:{cabinet}\n".encode("ascii"))
    port.flush()
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        line = port.readline().decode("ascii", errors="replace").strip()
        if line.startswith("MM:RESULT:"):
            result = line.removeprefix("MM:RESULT:")
            if result in RESULTS:
                return result
    return "unconfirmed"


def process_one(bridge, port, cabinet):
    started = time.monotonic()
    command = bridge.call()
    if not command:
        return False
    result = "not_attempted"
    if command["cabinet"] == cabinet:
        # The lease uses a duration calculated by the cloud, so no synchronized PC clock is needed.
        # Refuse a late claim before touching the USB line.
        if command["remaining_ms"] - (time.monotonic() - started) * 1000 >= 8000:
            try:
                result = run_open(port, cabinet)
            except OSError:
                result = "unconfirmed"
    # Retry the receipt only. A lost response must never repeat an unlock pulse.
    for attempt in range(2):
        try:
            bridge.call(command_id=command["id"], observed=result)
            return True
        except OSError:
            if attempt == 0:
                time.sleep(.4)
    print("Cabinet response could not be uploaded. Check the bench before sending another request.", file=sys.stderr)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True, help="USB serial port of the dedicated Hub")
    parser.add_argument("--cabinet", required=True, type=int, choices=range(1, 17))
    parser.add_argument("--arm-empty-bench", action="store_true", help="Enable the bridge for an empty, supervised bench")
    args = parser.parse_args()
    if not args.arm_empty_bench:
        parser.error("Attach an empty supervised bench and use --arm-empty-bench.")
    import serial

    bridge = Bridge(os.environ["MANAGEMED_SUPABASE_URL"], os.environ["MANAGEMED_PUBLISHABLE_KEY"],
                    os.environ["MANAGEMED_DEVICE_TOKEN"], os.environ["MANAGEMED_DEVICE_ID"])
    with serial.Serial(args.port, baudrate=115200, timeout=.25, write_timeout=1) as port:
        time.sleep(2)
        print("Empty bench bridge ready.")
        while True:
            try:
                process_one(bridge, port, args.cabinet)
            except OSError:
                print("Bench connection unavailable. No unlock command was replayed.", file=sys.stderr)
            time.sleep(2)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
