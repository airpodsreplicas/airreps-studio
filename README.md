<p align="center">
  <img src="public/studio-icon-512.png" alt="AirReps Studio logo" width="96" height="96" />
</p>

<h1 align="center">AirReps Studio</h1>

<p align="center">
  <strong>One open-source browser studio for every AirRep.</strong><br />
  Configure firmware, 10-band parametric EQ, ANC, gestures, hearing assistance, serial numbers and diagnostics for TigerBuilder (Airoha), Huilian and HR earbuds — straight from Chrome or Edge with zero installs.
</p>

<p align="center">
  <a href="https://studio.airpodsreplicas.com"><strong>Launch AirReps Studio &rarr;</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="https://airpodsreplicas.com">AirReps Ultimate Guide</a>
  &nbsp;&middot;&nbsp;
  <a href="https://github.com/airpodsreplicas/airreps-studio/releases">Releases</a>
</p>

<p align="center">
  <img src="docs/images/banner.png" alt="AirReps Studio — Your AirReps, fully unlocked" width="100%" />
</p>

---

## Why AirReps Studio?

Instead of juggling separate, closed-source phone apps (**FlyCC**, **StarFun**, **BullSuper**), AirReps Studio speaks directly to your paired earbuds over Web Serial Bluetooth RFCOMM right inside desktop Chrome or Edge — completely client-side, open-source, and free.

### Highlights

- **Custom Firmware & iOS Popup Restore** — Dual-bud verified Airoha / TigerBuilder FOTA flashing with SHA-256 verification, automatic commit & reboot, and bundled community builds (including **Ultra** with 48 kHz AirPods Pro chimes and the iOS popup toggle restored), plus **experimental Huilian StarFun `.up` OTA flashing** with strict pre-flight safety checks and a Discretion Advised gate.
- **10-Band Live Parametric EQ** — Real-time frequency response curve, curated profiles, Discord-ready share codes, 4 hardware slots on TigerBuilder, built-in & **SLEQ v2 flash-saved custom EQ** on Huilian, and built-in EQ presets on HR.
- **Acoustic Sound Check & Audition Lab** — Zero-dependency Web Audio studio built right into the Equalizer tab: Left / Center / Right balance check, ANC & seal isolation noise generator (Cabin Rumble, Cafe & Street, White Noise), interactive 20 Hz–20 kHz driver sweep, and a live multi-band reference loop with optional browser EQ preview.
- **Full FlyCC, StarFun & BullSuper Control Parity** — Noise cancellation / Transparency / Adaptive control, HR ANC & Transparency strength sliders, FlyCC ANC scenes & wind-noise sensitivity, 3×3 Huilian Hearing Assistance + Split L/R tuning, head-tracked spatial audio + gyro calibration, Call Control (End Call), In-Ear Detection Sensitivity L/R sliders, AirPods Max controls, stem remappers + HR 4-mode ANC cycle mask, per-bud press sensitivity, and call nod/shake gestures.
- **Identity, Live Battery & QC Cards** — Chipset and firmware verification, per-bud Bluetooth name read-back & repair across all stored records, verified Case / Left / Right serial management, a read-only **iPhone identity check** for Pro 3 V7 TB (are the records iOS needs stored on both buds, and is Apple mode on), live battery & charging rings across all 3 chipsets, shareable QC cards, and an **Advanced Lab** (NVKEY inspector, firmware dumper, packet console).

<p align="center">
  <img src="docs/images/features.png" alt="AirReps Studio feature showcase" width="100%" />
</p>

---

## Supported Chipsets & Protocols

| Family | Companion App Replaced | Protocol | Highlights |
|---|---|---|---|
| **TigerBuilder (Airoha AB157x / AB1562)** | FlyCC | Airoha RACE + YFY over SPP | Dual-bud auto-commit FOTA flashing, iOS popup restore, 10-band live PEQ (4 slots), ANC scenes & wind tuning, Call Control, In-Ear Sensitivity L/R, AirPods Max controls, spatial gyro sync, identity repair, NVKEY lab |
| **Huilian (377H3 / 247 / 277)** | StarFun | StarFun `0xC0` LFSR + `55 AA` OTA | ANC/Adaptive, spatial audio, 3×3 Hearing Assistance + Split L/R, built-in & SLEQ v2 flash-saved 10-band EQ, live charging & event sync, experimental `.up` OTA flashing *(Discretion Advised)* |
| **HR (BullSuper)** | BullSuper | BullSuper AT over SPP `0x1101` | ANC & Transparency strength, built-in EQ presets, stem remapper + 4-mode ANC cycle, per-bud press sensitivity, Game Mode, Voice Wake, iOS popup, Head Gestures, Case / L / R serials, live charging rings |

---

## Quick Start (Users)

### Desktop (Windows, macOS, Linux — fastest & full support)
1. Pair your earbuds with your computer in Bluetooth settings.
2. Take both earbuds out of the charging case so left and right stay linked.
3. Close any companion app (`FlyCC`, `StarFun`, or `BullSuper`) on your phone.
4. Open **[studio.airpodsreplicas.com](https://studio.airpodsreplicas.com)** in **Google Chrome**, **Microsoft Edge**, or **Brave** and click **Connect earbuds**.

If the connection fails or the device list is empty, Studio shows the next steps for your system:

- **macOS:** use **Connect via macOS Bridge**. macOS stops browsers from opening the right Bluetooth channel on Huilian and older TigerBuilder (AB1562AE) earbuds, and Chrome's list often leaves paired replicas out. Studio shows the one Terminal command that starts the Bridge; leave that window open and connect again.
- **Windows / Linux:** the list only shows earbuds that are paired and connected in the system's Bluetooth settings. Pick the entry with your earbuds' name. If it is listed twice, TigerBuilder earbuds use the one ending in `0099-aabbccddeeff`; Huilian and HR earbuds use the other one. Still empty? Remove the earbuds in Bluetooth settings, pair them again and restart the browser.
- **Brave:** **Connect earbuds** works as it is. **Connect via BLE (Beta)** needs `brave://flags/#brave-web-bluetooth-api` set to *Enabled*, because Brave ships with Web Bluetooth switched off.

### Android (Chrome / Edge — no computer needed)
1. Open **[studio.airpodsreplicas.com](https://studio.airpodsreplicas.com)** directly in **Chrome** or **Edge** on Android. *(Brave works only after you enable `brave://flags/#brave-web-bluetooth-api` and relaunch.)*
2. Take both earbuds out of the case (close FlyCC / StarFun first) and tap **Connect via BLE (Beta)**. The list shows every Bluetooth LE device nearby; pick the entry with your earbuds' name, not an "Unknown or unsupported device" row.
3. **TigerBuilder (Airoha)** supports controls, ANC, 10-band EQ, popup, Pro Live Tuning, and BLE firmware updates *(~15–20 min over BLE vs ~8 min on desktop RFCOMM)*; **Huilian** has a BLE controls/settings path that has not been tested on hardware yet. *(HR BullSuper primary AT controls require desktop Classic SPP.)*

### iPhone / iPad (via Bluefy — experimental, no computer needed)
Apple blocks Web Bluetooth in Safari and all standard iOS browsers. If you don't have a computer, install the free **[Bluefy – Web BLE Browser](https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055)** from the App Store, open `studio.airpodsreplicas.com` inside Bluefy, take both earbuds out of the case, disconnect them in iOS Settings → Bluetooth (ⓘ), and tap **Find my earbuds**. Controls, EQ and the other tabs work once it connects. **Expect it to fail on some iPhones**: many problem reports are from iPhones that see the earbuds but never get a connection, and the cause is still being looked into. A computer with Chrome or Edge is the reliable way. **Firmware updates are blocked on iPhone and iPad**: an update over BLE from iOS stalled part-way in a field report, after which the earbuds would not connect to Studio again until reset, so use Chrome or Edge on a computer to flash.

> **Offline tools:** The 10-band Equalizer, Acoustic Sound Check Lab, and Firmware catalog work in any modern browser even without earbuds connected.

---

## Local Development

Use **Node.js 22** (the CI version) or **24+**. Vitest 4 does not support Node.js 23.

```bash
git clone https://github.com/airpodsreplicas/airreps-studio.git
cd airreps-studio
npm ci
npm run dev
```

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite dev server with hot reload |
| `npm test` | Run the full Vitest unit & simulator protocol suite (`75` tests) |
| `npm run build` | Type-check (`tsc -b`) and build production bundle into `dist/` |
| `npm run preview` | Preview the production build locally |

### Simulator / Demo URLs

For UI testing and screenshots without live hardware, append a query parameter:

- `/?demo=tb` — TigerBuilder (Airoha AB1571AM) simulator
- `/?demo=huilian` — Huilian StarFun simulator (includes simulated `55 AA` OTA)
- `/?demo=huilian-presets-only` — Huilian simulator whose firmware has built-in EQ presets but no custom EQ
- `/?demo=hr` — HR BullSuper simulator

Add `&report` (or `&report=connect`) to open the **Report a problem** form on load.

### Problem reports (maintainers)

**Report a problem** in the app sends a report to a private inbox: the `workers/reports` Cloudflare Worker (`reports.airpodsreplicas.com`), separate from the firmware proxy in `workers/ota-proxy`. Bluetooth addresses, serial numbers and custom device names are masked in the browser (`src/report/redact.ts`) before anything is sent, and the form shows the exact payload. Reports and their attachments are deleted after 90 days. Nothing is posted publicly.

Read the inbox with the CLI. It needs `REPORTS_API_URL` and `REPORTS_ADMIN_TOKEN`, from the environment or from `~/.config/airreps-studio/reports.env`:

```bash
npx vite-node scripts/reports-cli.ts -- list --status new
npx vite-node scripts/reports-cli.ts -- show AR-7F3K2Q          # description, contact, diagnostics, log
npx vite-node scripts/reports-cli.ts -- download AR-7F3K2Q      # report.json + attachments, into the temp dir
npx vite-node scripts/reports-cli.ts -- status AR-7F3K2Q closed # new | triaged | closed
npx vite-node scripts/reports-cli.ts -- delete AR-7F3K2Q --yes
npx vite-node scripts/reports-cli.ts -- promote AR-7F3K2Q       # dry run; add --yes to open a GitHub issue
```

`promote` opens a public issue through `gh` from a sanitised summary only (problem type, description, model, firmware, platform, Studio version, report ID). Contact details, identifiers and logs stay private. Read the dry run before adding `--yes`. If the issue opens but the inbox update fails, the CLI prints a `link <id> <issue-url>` command that records the existing issue instead of opening a second one.

Deploying the Worker (`cd workers/reports`):

```bash
npm ci
npx wrangler d1 migrations apply airreps-studio-reports --remote
npx wrangler secret put ADMIN_TOKEN        # long random value; the CLI's REPORTS_ADMIN_TOKEN
npx wrangler secret put IP_HASH_SALT       # long random value; rate-limit keys are salted hashes, never raw IPs
npx wrangler deploy
```

Optional secrets: `TURNSTILE_SECRET_KEY` (with `TURNSTILE_MODE` `soft` or `required` in `wrangler.jsonc`) and `REPORT_WEBHOOK_URL`, a Discord-compatible webhook that receives the report ID, problem type, model, firmware and the first 200 characters of the description. Attachments live in Workers KV with a 90-day expiry; to move them to R2, create the bucket with a 90-day lifecycle rule and uncomment `r2_buckets` in `wrangler.jsonc`. The app's endpoint and Turnstile site key can be overridden at build time with `VITE_REPORT_ENDPOINT` and `VITE_TURNSTILE_SITE_KEY`.

---

## Releases & Firmware Safety

AirReps Studio publishes versioned, tagged GitHub Releases (`v1.0.0`, `v1.1.0`, …) with automated test verification and downloadable static build archives + `SHA256SUMS.txt`.

- **Every bundled TigerBuilder build** is verified locally by SHA-256 and target chip before any flash sector is erased.
- **Huilian OTA flashing** is explicitly gated behind pre-flight checks (both buds connected, ≥ 40% battery, not charging, `C0 13` OTA support) and a mandatory **Discretion Advised** acknowledgment.
- All protocol frames, firmware parsing, and audio synthesis run 100% locally in your browser. Nothing is uploaded unless you choose **Report a problem**, which shows exactly what it will send first.

---

## Contributing & Community

- Found a bug, new firmware build, or model profile? Open an issue or pull request against `src/lib/models.ts` with the target chip, version, and SHA-256.
- Visit the **[AirReps Ultimate Guide](https://airpodsreplicas.com)** and join the AirReps community on Reddit and Discord.

## License

MIT — see [LICENSE](LICENSE). Built by the AirReps community. Not affiliated with Apple, Airoha, FlyCC, StarFun, or BullSuper.
