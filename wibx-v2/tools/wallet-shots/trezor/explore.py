# Exploration: signs one tx (argv[3] = approve|claim) and, from a second debuglink, prints every screen (title, text,
# buttons) while pressing right/yes, recording PNGs to /out/explore-<MODEL>. Used to map the flows for shots.py.
import json
import sys
import threading
import time

sys.path.insert(0, "/trezor-user-env/src")
import binaries  # noqa: E402
import emulator  # noqa: E402
from trezorlib import definitions, ethereum, messages  # noqa: E402
from trezorlib.tools import parse_path  # noqa: E402

MODEL, VERSION, WHICH = sys.argv[1], sys.argv[2], sys.argv[3]
binaries.register_new_firmware(MODEL, VERSION, f"{binaries.FIRMWARE_BIN_DIR}/trezor-emu-core-{MODEL}-v{VERSION}")
txs = json.load(open("/work/txs.json"))
emulator.start(VERSION, MODEL, wipe=True, output_to_logfile=True)
emulator.setup_device("all all all all all all all all all all all all", "", False, "Trezor")
src = definitions.UrlSource()
defs = messages.EthereumDefinitions(encoded_network=src.get_eth_network(1), encoded_token=src.get_eth_token(1, txs["approve"]["to"]))

# A plain (non-debug) client signs, like Trezor Suite would; the only debuglink is the one that drives the screens.
from trezorlib.client import get_default_client  # noqa: E402

client = get_default_client("wibx-wallet-shots")
session = client.get_session()
result = {}


def sign():
    t = txs[WHICH]
    try:
        ethereum.sign_tx_eip1559(session, parse_path("m/44h/60h/0h/0/0"), nonce=t["nonce"], gas_limit=t["gas"], to=t["to"], value=0,
                                 data=bytes.fromhex(t["data"][2:]), chain_id=1, max_gas_fee=20 * 10**9, max_priority_fee=10**9, definitions=defs)
        result["r"] = "signed"
    except Exception as e:
        result["r"] = f"error: {e!r}"


th = threading.Thread(target=sign, daemon=True)
th.start()
with emulator.connect_to_debuglink(needs_udp=True) as debug:
    debug.model = client.model
    debug.start_recording(f"/out/explore-{MODEL}-{WHICH}")
    prev = None
    for i in range(int(sys.argv[4]) if len(sys.argv) > 4 else 25):
        time.sleep(0.8)
        if not th.is_alive():
            break
        lay = debug.read_layout()
        cur = (lay.title(), lay.text_content(), lay.main_component())
        print(f"[{i}] {cur[2]} | title={cur[0]!r} | text={cur[1][:160]!r}", flush=True)
        # A screen that did not change after a press is a hold-to-confirm one: hold the confirm button.
        hold = 3000 if cur == prev else None
        prev = cur
        debug.press_right(hold_ms=hold) if MODEL == "T3B1" else debug.press_yes(hold_ms=hold)
    debug.stop_recording()
th.join(5)
print("RESULT", result.get("r"), flush=True)
emulator.stop()
