# Real Trezor screens for the migration guide: the official emulator + firmware shipped in trezor-user-env, fed the
# exact approve + claim transactions the dApp sends (txs.json, from the snapshot proof), with Ethereum definitions from
# data.trezor.io as Trezor Connect sends them. A plain client signs (like Trezor Suite) on a thread; a single debuglink
# reads each screen, records it (PNG per screen change) and presses confirm. Out: /out/trezor-<MODEL>/<n>-<step>/ +
# index.json (title/text per screen, in order). Runs INSIDE the trezor-user-env image: see ../trezor.sh.
import json
import os
import sys
import threading
import time

sys.path.insert(0, "/trezor-user-env/src")
import binaries  # noqa: E402  (trezor-user-env's own controller)
import emulator  # noqa: E402
from trezorlib import definitions, ethereum, messages  # noqa: E402
from trezorlib.client import get_default_client  # noqa: E402
from trezorlib.tools import parse_path  # noqa: E402

MODEL, VERSION = sys.argv[1], sys.argv[2]
OUT = f"/out/trezor-{MODEL}"
BUTTONS = MODEL == "T3B1"  # Safe 3: physical buttons; Safe 5 (T3T1): touchscreen
binaries.register_new_firmware(MODEL, VERSION, f"{binaries.FIRMWARE_BIN_DIR}/trezor-emu-core-{MODEL}-v{VERSION}")
txs = json.load(open("/work/txs.json"))

emulator.start(VERSION, MODEL, wipe=True, output_to_logfile=True)
# Public test mnemonic: nothing on these screens is tied to a real holder's key.
emulator.setup_device("all all all all all all all all all all all all", "", False, "Trezor")
src = definitions.UrlSource()
defs = messages.EthereumDefinitions(encoded_network=src.get_eth_network(1), encoded_token=src.get_eth_token(1, txs["approve"]["to"]))
client = get_default_client("wibx-wallet-shots")
session = client.get_session()
index = []

with emulator.connect_to_debuglink(needs_udp=True) as debug:
    debug.model = client.model
    for n, name in enumerate(["approve", "claim"], 1):
        t = txs[name]
        result = {}

        def sign():
            try:
                ethereum.sign_tx_eip1559(session, parse_path("m/44h/60h/0h/0/0"), nonce=t["nonce"], gas_limit=t["gas"], to=t["to"],
                                         value=0, data=bytes.fromhex(t["data"][2:]), chain_id=1, max_gas_fee=20 * 10**9,
                                         max_priority_fee=10**9, definitions=defs)
                result["r"] = "signed"
            except Exception as e:  # noqa: BLE001  (reported, screens up to here are kept)
                result["r"] = f"error: {e!r}"

        rec = f"{OUT}/{n}-{name}"
        os.makedirs(rec, exist_ok=True)  # the emulator records only into an existing directory
        debug.start_recording(rec)
        th = threading.Thread(target=sign, daemon=True)
        th.start()
        prev = None
        for _ in range(60):
            time.sleep(0.8)
            if not th.is_alive():
                break
            lay = debug.read_layout()
            cur = (lay.title(), lay.text_content())
            if cur != prev:
                index.append({"step": name, "title": cur[0], "text": cur[1]})
                print(f"{name}: {cur[0]!r} {cur[1][:120]!r}", flush=True)
            # A screen unchanged after a press is hold-to-confirm: hold the confirm button.
            hold = 3000 if cur == prev else None
            prev = cur
            debug.press_right(hold_ms=hold) if BUTTONS else debug.press_yes(hold_ms=hold)
        th.join(10)
        debug.stop_recording()
        print(name, "→", result.get("r"), flush=True)

json.dump(index, open(f"{OUT}/index.json", "w"), indent=1)
emulator.stop()
