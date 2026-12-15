# AirReps Studio macOS Companion Bridge

Optional, zero-dependency local Bluetooth bridge for **macOS** users whose earbuds hit Apple `IOBluetooth` or Chrome Web Bluetooth limitations inside the browser:

- **Pro 2 V5.2 TB (AB1562AE) — GitHub #1:** Uses CoreBluetooth `retrieveConnectedPeripherals(withServices:)` to open the Airoha RACE BLE GATT service on earbuds that are already connected to macOS.
- **Pro 2 V5.4 Huilian (and other Huilian SL_SPP models) — GitHub #6:** Parses raw SDP attribute 4 (`ProtocolDescriptorList`) directly so `uint32`-encoded RFCOMM channels (like `SL_SPP` channel `3`) are opened accurately instead of macOS `IOBluetooth`'s buggy `getRFCOMMChannelID()` returning channel `1` (`Handsfree`).

## Security

- Listens strictly on loopback **`127.0.0.1:47321`** (never accessible over LAN).
- Enforces WebSocket `Origin` checks (`https://studio.airpodsreplicas.com` and `http://localhost` / `http://127.0.0.1` only).
- Pure byte relay — all RACE, StarFun, and BullSuper protocol logic stays inside AirReps Studio.

## Quick Start

This command downloads the universal (`arm64` + `x86_64`) Bridge from v1.10.5 and checks its SHA-256 before running it. Some Studio releases omit the Bridge.

```bash
(bridge=$(mktemp -t airreps-macos-bridge.XXXXXXXX) && trap 'rm -f "$bridge"' EXIT && curl -fsSL https://github.com/airpodsreplicas/airreps-studio/releases/download/v1.10.5/airreps-macos-bridge -o "$bridge" && echo "2ae66c078995355cc8724b861e354c4fb1ce33e218b29b86f50ff4146919eddb  $bridge" | shasum -a 256 -c - && chmod u+x "$bridge" && "$bridge")
```

Then click **Connect via macOS Bridge** in [AirReps Studio](https://studio.airpodsreplicas.com).

## Build from Source

Requires macOS 13+ with Xcode Command Line Tools (`swiftc`):

```bash
chmod +x bridge/macos/build.sh
./bridge/macos/build.sh
```
