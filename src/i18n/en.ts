import { CONNECT2_EN } from "./parts/connect2.en";
import { CONTROLS2_EN } from "./parts/controls2.en";
import { DEVICE_EN } from "./parts/device.en";
import { FIRMWARE2_EN } from "./parts/firmware2.en";
import { FLASH_EN } from "./parts/flash.en";
import { HELP_EN } from "./parts/help.en";
import { HOME_EN } from "./parts/home.en";
import { OFFLINE_EN } from "./parts/offline.en";
import { REPORT_EN } from "./parts/report.en";
import { REPORTS2_EN } from "./parts/reports2.en";
import { S52_EN } from "./parts/s52.en";
import { SETUPS_EN } from "./parts/setups.en";
import { SHELL_EN } from "./parts/shell.en";
import { SOUND_EN } from "./parts/sound.en";
import { SOUNDS_EN } from "./parts/sounds.en";

/** English is the source of every text and the fallback for a missing translation. */
export const EN = {
  // Common / shared
  "common.left": "Left",
  "common.right": "Right",
  "common.rightEarbud": "Right earbud",
  "common.leftEarbud": "Left earbud",
  "common.case": "Case",
  "common.headphones": "Headphones",
  "common.primary": "Primary",
  "common.partner": "Partner",
  "common.headset": "Headset",
  "common.copy": "Copy",
  "common.copied": "Copied",
  "common.linkCopied": "Link copied",
  "common.copyLink": "Copy the link",
  "common.done": "Done",
  "common.stop": "Stop",
  "common.connectAgain": "Connect again",
  "common.checkAgain": "Check again",
  "common.tryAgain": "Try again",
  "common.cancel": "Cancel",
  "common.close": "Close",
  "common.checking": "Checking…",
  "common.connecting": "Connecting…",
  "common.reading": "Reading…",
  "common.dismiss": "Hide",
  "common.write": "Write",
  "common.read": "Read",
  "common.all": "All",
  "common.off": "Off",
  "common.unknown": "unknown",
  "common.notReported": "Not reported",
  "common.notSupported": "Not supported",
  "common.listSep": ", ",
  "common.chooseFile": "Choose a file",
  "common.openControls": "Open Controls",
  "common.openFirmware": "Open Firmware",
  "common.stepOf": "Step {n} of {total}",
  "common.clipboardBlocked": "Studio could not copy it",

  // Chipset display names
  "chipset.tigerbuilder": "TigerBuilder",
  "chipset.huilian": "Huilian",
  "chipset.hr": "HR",
  "chipset.tbFull": "TigerBuilder · YFY",
  "chipset.hlFull": "Huilian · StarFun",
  "chipset.hrFull": "HR · BullSuper",
  "chipset.bluetrum": "Bluetrum",
  "chipset.btFull": "Bluetrum · SPP",
  "chipset.short.tb": "TigerBuilder",
  "chipset.short.hl": "Huilian",
  "chipset.short.hr": "HR",
  "chipset.short.bt": "Bluetrum",
  "app.title": "AirReps Studio: Firmware, Sound & Controls for AirReps",

  // Header & navigation
  "header.homeAria": "AirReps Studio home",
  "header.connected": "Connected",
  "header.compatibleModels": "Supported models",
  "header.language": "Language",
  "header.languageFailed": "This language could not be loaded",
  "header.languageFailedBody": "Check your internet connection, then try again.",

  // Tabs
  "tabs.sectionsAria": "Sections",
  "tabs.controls": "Controls",
  "tabs.firmware": "Firmware",
  "tabs.lab": "Advanced Lab",
  "tabs.fotaLockHint": "Finish or cancel the firmware update first",
  "tabs.needsDeviceTitle": "{tab} needs your earbuds",
  "tabs.needsDeviceBody": "Connect them to use this page. Sound and Firmware also open without earbuds.",

  // Footer
  "footer.disclaimer":
    "AirReps Studio · built by the AirReps community. Not affiliated with Apple, Airoha, FlyCC, StarFun, BullSuper or Bluetrum.",
  "footer.sourceOnGithub": "Source on GitHub",
  "footer.version": "Version {version}",

  // Connect Panel (Home)
  "connect.supportedChipsetsAria": "Supported chips",
  "connect.supports": "Supports",
  "connect.headlineTop": "Your AirReps,",
  "connect.headlineAccent": "fully unlocked.",
  "connect.subtitle":
    "Bring back the iPhone popup, tune the sound, change what presses do and update your replica AirPods.",
  "connect.connectEarbuds": "Connect earbuds",
  "connect.browseFirmware": "Browse firmware",
  "connect.readyInBrowser": "Ready in this browser. Nothing to install.",
  "connect.readyInBleBrowser":
    "TigerBuilder earbuds can connect here. Huilian earbuds have not been tested this way yet. HR and Bluetrum earbuds need Chrome or Edge on a computer or an Android phone.",
  "connect.unsupportedBrowser":
    "To connect, open Studio in Chrome or Edge on a computer or an Android phone. Sound and Firmware open in any browser.",
  "connect.iosBluefyTitle": "No computer? Try Bluefy on your iPhone or iPad",
  "connect.couldntConnect": "Couldn’t connect",
  "connect.connectBle": "Connect via Bluetooth LE",
  "connect.connectBridge": "Connect via macOS Bridge",
  "connect.bridgeTitle": "Start the AirReps macOS Bridge",
  "connect.copiedCmd": "Command copied",
  "connect.copyCmd": "Copy command",
  "connect.chooseBridgeTitle": "Which earbuds do you want to connect?",
  "connect.beforeYouConnect": "Before you connect",
  "connect.cantFindBuds": "Can’t find your earbuds?",
  "connect.helpBody":
    "Studio finds out by itself which chip your earbuds have. From here you can connect in these ways:",
  "connect.helpMac":
    "On a Mac, the Bridge also reaches earbuds the browser can’t open, such as Huilian and some TigerBuilder ones.",
  "connect.filterTbOnly": "Show TigerBuilder only",
  "connect.bleTipMac":
    "Bluetooth LE on a Mac: first disconnect your earbuds in the Bluetooth settings, or put them in the case and open the lid. Then they show up in the browser’s list.",
  "connect.step1Title": "Pair with your computer",
  "connect.step1Body": "Connect your earbuds in Bluetooth settings first.",
  "connect.step2Title": "Take both earbuds out",
  "connect.step2Body": "Keep them out while you connect. AirPods Max: turn them on.",
  "connect.step3Title": "Close the maker’s app",
  "connect.step3Body": "Quit FlyCC, StarFun or BullSuper on your phone.",

  // Connect guidance: platform- and transport-specific next steps chosen by
  // lib/connectGuidance.ts. Kept together in one block on purpose.
  "guide.pickerTitle": "Earbuds not in the list?",
  "guide.whatToTry": "What to try",
  "guide.otherOptions": "Other things to try",
  "guide.details": "Technical details",
  "guide.stepBudsOut":
    "Take both earbuds out of the case so they stay awake and linked. Turn AirPods Max on.",
  "guide.stepCloseApps":
    "Close FlyCC, StarFun and BullSuper on your phone, or turn the phone’s Bluetooth off for a moment. Only one app can talk to the earbuds at a time.",
  "guide.phoneCloseApps":
    "Close FlyCC, StarFun and BullSuper on this phone, but leave its Bluetooth on. Only one app can talk to the earbuds at a time.",
  "guide.genericSummary": "The connection failed before Studio could talk to the earbuds.",
  "guide.handshakeSummary":
    "The connection opened, but the earbuds did not answer as TigerBuilder, Huilian, HR or Bluetrum.",
  "guide.handshakeWrongDevice":
    "Check that you picked your earbuds and not another Bluetooth device.",
  "guide.tryOtherEntry":
    "Are your earbuds in the list more than once? Pick the other one. Only one of them answers Studio.",
  // The standard serial entry (0x1101) was opened and stayed silent
  "guide.standardEntrySummary":
    "Your earbuds connected but did not answer. They may be in the list twice, and only one of the two answers.",
  "guide.standardEntryTb":
    "Press “Show TigerBuilder only” and pick your earbuds in that list. Not in it? Close the list, and Studio shows the next step.",
  "guide.unknownChip":
    "Still nothing? Then they are probably real AirPods, or they use a chip Studio does not support. That is common in very cheap replicas.",
  "guide.tbListSummary":
    "This list only shows earbuds with a TigerBuilder chip.",
  "guide.tbListEmpty":
    "Connected, but not in that list? Then they most likely have another chip. Press “Connect earbuds”: that list shows all of them.",
  "guide.unsupportedSummary": "This browser cannot connect to earbuds.",
  "guide.useChromeEdge":
    "Open Studio in Chrome or Edge on a computer or an Android phone.",
  // The browser has the API but ended the request before a list could open
  "guide.noListTitle": "Your browser did not show the device list",
  "guide.noListSummary":
    "It ended the search right away, so there was nothing to choose from. Your earbuds are not the problem.",
  "guide.noListChromeAndroid":
    "Open Studio in Google Chrome. Some Android browsers, such as Yandex Browser, do not show this list.",
  "guide.noListChrome":
    "Open Studio in Google Chrome or Microsoft Edge. Some other browsers do not show this list.",
  "guide.noListSettings":
    "Already in Chrome or Edge? Press the icon next to the address and open the site settings. Make sure Bluetooth and serial ports are not blocked for this page, then reload it.",
  // macOS: every browser-side failure leads to the Bridge
  "guide.macPickerTitle": "Earbuds not in the list? Use the macOS Bridge",
  "guide.macPickerSummary":
    "On a Mac, the browser’s list often leaves replicas out. With many of them, macOS also keeps the browser away from the right Bluetooth channel. The Bridge gets around both. It is a small helper that runs on this Mac.",
  "guide.macPortSummary":
    "macOS did not let the browser open the Bluetooth channel of your earbuds. That happens with many replicas on a Mac. The Bridge gets around it. It is a small helper that runs on this Mac.",
  "guide.macHandshakeSummary":
    "The connection opened, but the earbuds never answered. On a Mac this usually means the browser got the wrong Bluetooth channel. The Bridge opens the right one. It is a small helper that runs on this Mac.",
  "guide.macBleSummary":
    "Bluetooth LE did not find or reach the earbuds. On a Mac, the Bridge is more reliable. It is a small helper that talks to earbuds already connected to the Mac.",
  "guide.macGenericSummary":
    "On a Mac, the Bridge is the most reliable way to connect. It is a small helper that runs on this Mac.",
  "guide.macBtPermission":
    "Does the list say Bluetooth is off or not allowed? Open System Settings → Privacy & Security → Bluetooth and turn your browser on. Then quit the browser and open it again.",
  "guide.macBleAlt":
    "No Terminal? Try “Connect via Bluetooth LE”. First disconnect the earbuds in the Bluetooth settings of your Mac, or put them in the case and open the lid. Then they show up in the list. It works with TigerBuilder earbuds. Huilian earbuds have not been tested this way yet. HR and Bluetrum earbuds can’t connect this way.",
  "guide.macBleAltNoCase":
    "No Terminal? Try “Connect via Bluetooth LE”. First disconnect the earbuds in the Bluetooth settings of your Mac. Then they show up in the list. Huilian earbuds have not been tested this way yet.",
  "guide.bridgeWhy":
    "With many of these earbuds, macOS keeps the browser away from the right Bluetooth channel. The Bridge is a small helper that runs only on this Mac and passes the Bluetooth data to this page.",
  "guide.bridgeReady":
    "The macOS Bridge v{version} is already running on this Mac. Connect through it.",
  "guide.bridgeUpdateTitle": "Update the macOS Bridge",
  "guide.bridgeOutdated":
    "The Bridge on this Mac is an old version, v{version}. It can open the wrong Bluetooth channel. Version {latest} fixes that.",
  "guide.bridgeUpdateStep":
    "Go to the Terminal window where it is running and press Ctrl+C to stop it. Then paste this command:",
  "guide.bridgeStep1":
    "Connect the earbuds in the Bluetooth settings of your Mac. Take both out of the case, or turn your AirPods Max on.",
  "guide.bridgeStep2":
    "Open Terminal: press ⌘ Space, type Terminal and press Return. Then paste this command:",
  "guide.bridgeStep3":
    "Leave that Terminal window open. If macOS asks whether Terminal may use Bluetooth, choose Allow.",
  "guide.bridgeStep4": "Come back to this page and press “Connect via macOS Bridge”.",
  "guide.bridgeNoDevicesSummary":
    "The Bridge is running, but it found no earbuds connected to this Mac.",
  "guide.bridgeNoDevicesStep":
    "Open System Settings → Bluetooth and connect the earbuds there. They must show as “Connected”.",
  "guide.bridgeOtherChipStep":
    "Shown as “Connected” and still not found? Then they most likely use a chip Studio does not support. That is common in very cheap replicas.",
  "guide.bridgeFailedSummary":
    "The Bridge could not open a working connection to the earbuds.",
  "guide.bridgeRestartStep":
    "Press Ctrl+C in the Terminal window to stop the Bridge. Run the command again, then try again here.",
  // Windows / Linux over Web Serial
  "guide.winPickerSummary":
    "This list only shows earbuds that Windows has paired and connected.",
  "guide.winPair":
    "Open Windows Settings → Bluetooth & devices and pair or connect the earbuds there. Take both earbuds out of the case and wait until they show as “Connected”.",
  "guide.winRepair":
    "Choose “Remove device” in the Windows Bluetooth settings and pair the earbuds again. Then close the browser and open it again. This also helps when the list says “No compatible devices found”.",
  "guide.linuxPickerSummary":
    "This list only shows earbuds that are paired and connected in this computer’s Bluetooth settings.",
  "guide.linuxPair":
    "Pair or connect the earbuds in the Bluetooth settings of your computer. Take both earbuds out of the case and wait until they show as “Connected”.",
  "guide.linuxRepair":
    "Remove the earbuds in your Bluetooth settings and pair them again. Then close the browser and open it again. This also helps when the list stays empty.",
  // Android Chrome over Web Serial: the list holds only what the phone is connected to
  "guide.androidPickerSummary":
    "This list only shows earbuds that are connected in this phone’s Bluetooth settings.",
  "guide.androidPair":
    "Open Android’s Bluetooth settings and pair or connect the earbuds there. Take both earbuds out of the case and wait until they show as “Connected”.",
  "guide.androidRepair":
    "Forget the earbuds in Android’s Bluetooth settings and pair them again. Then close the browser and open it again. This also helps when the list stays empty.",
  "guide.androidOtherChip":
    "Connected in Android’s Bluetooth settings, and the list is still empty? Then they may be real AirPods, or they use a chip Studio does not support. That is common in very cheap replicas.",
  "guide.androidBleConnectSummary":
    "The Bluetooth LE connection did not complete. On Android, “Connect earbuds” works best.",
  "guide.androidPortBusy":
    "Close everything else that may be using the earbuds: other Studio tabs, other browsers, and FlyCC, StarFun and BullSuper on this phone.",
  "guide.androidSerialAlt":
    "“Connect earbuds” is faster and more reliable. Connect the earbuds in Android’s Bluetooth settings first.",
  "guide.pickEntry":
    "In the browser’s list, pick the entry with your earbuds’ Bluetooth name. Is it there twice? Try one, then the other. Only one of them answers. The long number tells them apart: with a TigerBuilder chip, it is the one that ends in 0099-aabbccddeeff.",
  "guide.portOpenSummary":
    "The browser found the earbuds but could not open the connection to them.",
  "guide.portBusy":
    "Close everything else that may be using the earbuds: other Studio tabs and browsers on this computer, and FlyCC, StarFun and BullSuper on your phone.",
  // Bluetooth LE (Web Bluetooth)
  "guide.blePickerSummary":
    "The Bluetooth LE list shows every device nearby. “Unknown or unsupported device” is a device that does not send a name, so nobody can tell which one it is.",
  "guide.bleStepName":
    "Look for the Bluetooth name of your earbuds. The list keeps searching while it is open, so give it a few seconds.",
  "guide.bleStepPairingMode":
    "Not there? Put both earbuds in the case, leave the lid open and open the list again. Still nothing? Disconnect them in this device’s Bluetooth settings and try once more.",
  "guide.bleStepChipsets":
    "Bluetooth LE works with TigerBuilder earbuds. Huilian earbuds have not been tested this way yet. HR and Bluetrum earbuds can’t connect this way: they need Chrome or Edge on a computer or an Android phone.",
  "guide.serialAlt":
    "“Connect earbuds” is faster and more reliable once the earbuds are paired with this computer.",
  "guide.androidPerms":
    "Turn on Bluetooth and location. When Android asks, allow the browser to find nearby devices.",
  "guide.androidBuds":
    "Take both earbuds out of the case and close FlyCC, StarFun and BullSuper on this phone.",
  "guide.iosBluefy":
    "On an iPhone or iPad, only the Bluefy browser can use Bluetooth. Safari and Chrome cannot.",
  "guide.iosNoSystemLink":
    "This page can’t use the connection your iPhone already has with the earbuds. Bluefy has to find them again by itself.",
  // From one owner's tests in #60: in the open case they are found at once, just taken out
  // usually, after three minutes of wearing not at all. Disconnecting them in iOS didn't help.
  "guide.iosCaseFirst":
    "Put both earbuds in the case and leave the lid open before you connect. Bluefy can usually find them there, and for a short time after you take them out.",
  "guide.iosTakeOutNext":
    "Still nothing? Take both earbuds out of the case and try again right away. After a few minutes they usually can’t be found anymore.",
  "guide.iosPickName":
    "In Bluefy’s list, pick the row with the name of your earbuds. Do not pick an “Unknown” row, a speaker, a phone or real AirPods.",
  "guide.iosHrComputer":
    "HR and Bluetrum earbuds need Chrome or Edge on a computer or an Android phone.",
  "guide.iosFirmwareComputer":
    "Firmware updates do not work on an iPhone or iPad, because the connection can stop partway. Use Chrome or Edge on a computer, or Chrome on an Android phone.",
  "guide.iosUseComputer":
    "Still no connection? iPhone support is experimental and does not work for everyone. Chrome or Edge on a computer is the reliable way.",
  "guide.iosNoBtBrowsers":
    "Safari, Chrome and Firefox can’t use Bluetooth on an iPhone or iPad. Only Bluefy can.",
  "guide.iosNothingFoundSummary":
    "Bluefy did not find your earbuds. It does not help that they are connected to your iPhone: Bluefy has to find them itself. Earbuds usually show up only while they are in the open case, and for a short time after you take them out.",
  "connect.iosPrepTitle": "Before you connect on iPhone or iPad",
  "connect.findBuds": "Find my earbuds",
  "connect.filteredHint": "Lists only devices that look like earbuds.",
  "connect.showAllDevices": "Show all devices",
  "connect.filteredMissed":
    "That list only showed devices that look like earbuds. If yours were not in it, open the full list and pick the row that is not a speaker, a phone or real AirPods.",
  "connect.iosGetBluefy": "Get Bluefy for free",
  "connect.iosBluefyBody":
    "Safari and Chrome on an iPhone can’t use Bluetooth. Install Bluefy and open this link in it to change settings and sound. TigerBuilder earbuds work there. Huilian earbuds have not been tested there yet. HR and Bluetrum earbuds can’t connect there: they need Chrome or Edge on a computer or an Android phone. So do all firmware updates.",
  "connect.iosTileBudsTitle": "Earbuds in the case",
  "connect.iosTileBudsBody": "Both in, lid open",
  "connect.iosTileGenuineTitle": "Real AirPods away",
  "connect.iosTileGenuineBody": "Real AirPods in their case",
  "connect.iosTileTakeOutTitle": "Still nothing?",
  "connect.iosTileTakeOutBody": "Take them out and try again right away",
  "connect.iosTilePickTitle": "Pick the right row",
  "connect.iosTilePickBody": "Not a speaker, a phone or real AirPods",
  "connect.iosWhy": "Why these steps?",
  "connect.step1AndroidTitle": "Turn on Bluetooth",
  "connect.step1AndroidBody": "Allow nearby devices and location when Android asks.",
  "connect.step1AndroidPairTitle": "Pair with this phone",
  "connect.step1AndroidPairBody": "Connect your earbuds in Android’s Bluetooth settings first.",
  "connect.step3AndroidBody": "Quit FlyCC, StarFun or BullSuper on this phone.",
  "tabs.mobileNavAria": "Studio pages",
  "guide.bleUnavailableSummary":
    "The browser could not use Bluetooth, so no device list was shown.",
  "guide.btOn": "Check that Bluetooth is on.",
  "guide.btPermission":
    "Allow the browser to use Bluetooth in the settings of this device. On Android, that is the permission for nearby devices. Also check the browser’s site settings for this page.",
  "guide.bleConnectSummary":
    "The earbuds were selected, but the Bluetooth LE connection did not complete.",
  "guide.bleKeepClose":
    "Keep the earbuds awake and close to this device, then try again.",
  "guide.bleNoServiceSummary":
    "The device you picked does not offer the connection that TigerBuilder and Huilian earbuds have. It may be something else, or HR or Bluetrum earbuds, which can’t connect over Bluetooth LE.",
  // Brave: Web Bluetooth is disabled by default
  "guide.braveTitle": "Brave has Web Bluetooth turned off",
  "guide.braveSummary":
    "Brave turns Web Bluetooth off, so the device list cannot open. Your earbuds are fine. To turn it on:",
  "guide.braveProactiveSummary":
    "Brave turns Web Bluetooth off, so this page cannot use Bluetooth right now. Turn on Web Bluetooth before you connect:",
  "guide.braveStep1": "Press “Copy address”, open a new tab and paste it: {flag}",
  "guide.braveStep2": "Set “Web Bluetooth API” to “Enabled”, then press “Relaunch”.",
  "guide.braveStep3": "Come back to this page and connect again.",
  "guide.braveAltSerial": "Or skip all this: “Connect earbuds” works in Brave as it is.",
  "guide.braveAltBridge": "Or use “Connect via macOS Bridge”. It does not need Web Bluetooth.",
  "guide.braveAltOther":
    "Or open Studio in Chrome or Edge, where Web Bluetooth is on from the start.",
  "guide.braveCopy": "Copy address",
  "guide.braveCopied": "Address copied",
  "guide.bleOffTitle": "Web Bluetooth is turned off in this browser",
  "guide.bleOffSummary":
    "Web Bluetooth is off in this browser, so the device list cannot open. Your earbuds are fine.",

  // Device Hero
  "hero.huilianUnknownModel": "Huilian earbuds ({code})",
  "hero.hrUnknownModel": "HR earbuds ({code})",

  // Models Drawer
  "models.title": "Supported models",
  "models.intro":
    "Studio recognizes these models when you connect them. It never changes anything on earbuds it does not recognize.",
  "models.statusSupported": "Supported",
  "models.statusBeta": "Experimental",
  "models.statusPlanned": "Coming soon",
  "models.capPopup": "iPhone popup",
  "models.capSerial": "Serial number",
  "models.capEq": "10-band EQ",
  "models.capEqSome": "10-band EQ on some firmware",
  "models.capMultipoint": "Two devices at once",
  "models.capAnc": "Noise control",
  "models.capStem": "Taps and presses",
  "models.capFota": "Firmware updates",
  "models.capFindMe": "Find my earbuds",
  "models.groupTbBlurb":
    "YFY firmware over Airoha RACE · must answer the 0x2100 settings channel",
  "models.groupHlBlurb":
    "StarFun 0xC0 protocol over SPP 0x1101 · must pass the LFSR handshake",
  "models.groupHrBlurb": "BullSuper AT protocol over SPP 0x1101 · serial numbers, ANC and sensors",
  "models.groupBtBlurb":
    "Bluetrum debug protocol over SPP 0x1101 · live EQ, ANC levels, call microphone and updates of both earbuds",
  "models.footerNote":
    "Is your model missing? Try to connect it, then press “Report a problem” and tell us which one you have. The report includes what your earbuds told Studio.",

  // QC Card Modal
  "qc.copySpecs": "Copy as text",
  "qc.copyImage": "Copy picture",
  "qc.downloadPng": "Save picture",
  "qc.demoNotice": "This is demo data. The card says so, so nobody can take it for real earbuds.",
  "qc.savedToast": "Picture saved",
  "qc.imageCopied": "Picture copied. Paste it into your chat.",
  "qc.useDownloadInstead": "Save the picture instead.",
  "qc.specsCopied": "Text copied. Paste it into your chat.",

  // Controls Tab
  "controls.ancOff": "Off",
  "controls.ancOn": "ANC",
  "controls.transparency": "Transparency",
  "controls.adaptive": "Adaptive",
  "controls.wind": "Wind",
  "controls.windHint": "There is no noise cancelling in wind mode.",

  "controls.popupTitle": "iPhone popup",
  "controls.popupIgnoredToast": "The popup setting did not change",
  "controls.popupRejectedTitle": "The earbuds kept the old setting",
  "controls.popupUnpatchedBody": "The recommended version under Firmware keeps what you choose.",

  "controls.noiseControl": "Noise control",
  "controls.noiseControlMode": "Noise mode",
  "controls.ancNotSwitched": "Your earbuds did not switch to {label}",
  "controls.ancNotSwitchedInEar":
    "Put at least one earbud in your ear, or turn off “Pause when removed” under “Listening and wearing”.",
  "controls.ancNotSwitchedKept": "They stayed in the old noise mode.",
  "controls.adaptiveAnc": "Adaptive ANC",
  "controls.adaptiveAncDesc": "Adjusts noise cancelling to your surroundings.",
  "controls.vividTransparency": "Vivid Transparency",
  "controls.vividTransparencyDesc": "Lets in more of the outside, so voices sound more natural.",
  "controls.windNoise": "Wind noise reduction",
  "controls.windNoiseDesc": "Reduces wind noise from the outer microphones.",
  "controls.conversationAwareness": "Conversation Awareness",
  // Both share one state, but the iPhone isn't told about a change made here (#74).
  "controls.conversationAwarenessDesc":
    "Turns the volume down when you start talking. Your iPhone has its own switch for this. It may not show a change you make here.",
  "controls.conversationAwarenessHlDesc": "Turns the volume down and makes voices clearer when you start talking.",
  "controls.conversationAwarenessHrDesc": "Turns the volume down when you start talking.",
  "controls.conversationAwarenessFailed": "Conversation Awareness did not change",
  "controls.conversationAwarenessKept": "This firmware kept the old setting.",
  "controls.personalizedVolume": "Personalized Volume",
  "controls.personalizedVolumeDesc": "Adjusts the volume to your surroundings.",
  "controls.loudSoundReduction": "Loud Sound Reduction",
  "controls.loudSoundReductionDesc": "Softens sudden loud sounds around you.",
  "controls.windSensitivity": "Strength of wind noise reduction",
  "controls.windSensLow": "Low",
  "controls.windSensMedium": "Medium",
  "controls.windSensHigh": "High",
  "controls.ancScene": "Noise cancelling type",
  "controls.ancSceneNotChanged": "The noise cancelling type did not change",
  "controls.ancSceneNotChangedBody": "Wear both earbuds, switch to ANC and try again. Some firmware does not allow this change.",
  "controls.ancSceneHint":
    "How the noise cancelling is tuned. Try which one suits the place you are in.",
  "controls.ancSceneDefault": "Standard",
  "controls.ancSceneDeep": "Deep",
  "controls.ancSceneBalanced": "Balanced",
  "controls.ancSceneMild": "Mild",
  "controls.ancSceneIndoor": "Indoor",
  "controls.ancSceneOutdoor": "Outdoor",

  "controls.multipoint": "Two devices at once",
  "controls.multipointDesc":
    "The earbuds stay connected to two devices, for example your phone and your laptop. This is not Apple’s automatic switching.",
  "controls.empAlwaysOn": "Always on",
  "controls.empBuiltInNotice":
    "This firmware always allows more than one device at once: two, and sometimes three. To add one, pair the earbuds in the Bluetooth settings of that device.",
  "controls.switchingSetupDesc":
    "One press turns on “Two devices at once” and lets the earbuds switch by themselves.",
  "controls.setUpSwitching": "Turn both on",
  "controls.empUnknownNotice":
    "This firmware does not say whether your earbuds can stay connected to two devices. The Bluetooth settings of your devices show which ones are connected.",
  "controls.switchingMode": "Switching between devices",
  "controls.smartEmp": "By itself",
  "controls.normalEmp": "After a pause",
  "controls.smartEmpHint": "The earbuds try to follow the device that starts playing.",
  "controls.normalEmpHint": "The earbuds stay with one device until you pause it.",

  "controls.remapCaveat":
    "Some firmware follows the press settings on your iPhone instead. If nothing changes here, open Settings → Bluetooth → your earbuds on your iPhone.",
  "controls.doubleTap": "Press twice",
  "controls.pressHold": "Press and hold",
  "controls.tripleTap": "Press 3 times",
  "controls.fiveTaps": "Press 5 times",
  "controls.actVoiceControl": "Siri or voice assistant",
  "controls.actPlayPause": "Play or pause",
  "controls.actNextTrack": "Next track",
  "controls.actPrevTrack": "Previous track",
  "controls.actAncTrans": "Noise mode: ANC, Transparency",
  "controls.actAncOffTrans": "Noise mode: ANC, Off, Transparency",
  "controls.actOffTransAdaptive": "Noise mode: Off, Transparency, Adaptive",
  "controls.actCycleAll4": "Noise mode: all four",
  "controls.actToggleGameMode": "Game mode on or off",

  "controls.spatialAudio": "Spatial audio",
  "controls.htHeadTracked": "Follows your head",
  "controls.htFixed": "Fixed",
  "controls.htBothBudsHint":
    "A simple effect of the earbuds, not Apple’s spatial audio. “Follows your head” makes one side louder when you turn your head, and only while no Apple device is connected. “Fixed” only changes the tone. An iPhone makes its own spatial audio: choose that on the iPhone. To change it here, wear both earbuds.",
  "controls.htNotSwitched": "Spatial audio did not switch to {label}",
  "controls.htNotSwitchedBody":
    "It is still set to “{kept}”. Put both earbuds in your ears and try again.",
  "controls.headGestures": "Answer calls with your head",
  "controls.headGesturesDesc": "Nod or shake your head to answer or decline a call.",
  "controls.gameMode": "Game mode",
  "controls.gameModeDesc": "Less delay between picture and sound.",
  "controls.inEarDetection": "Pause when removed",
  "controls.inEarDetectionDesc": "The music pauses when you take an earbud out.",
  "controls.inEarDetectionDesc.headset": "The music pauses when you take the headset off.",
  "controls.heySiri": "Hey Siri",
  "controls.heySiriDesc": "The earbuds listen for “Hey Siri”.",
  "controls.caseChime": "Case sounds",
  "controls.caseChimeDesc":
    "The case makes a sound when you open or charge it. After a change, put both earbuds in the case once so the case learns about it.",
  "controls.autoSwitchLr": "Either earbud can lead",
  "controls.autoSwitchLrDesc": "You can use the left or the right earbud on its own.",
  "controls.touchOnlyWhenWorn": "Presses only while worn",
  "controls.touchOnlyWhenWornDesc": "Ignores presses while the earbud is not in your ear.",
  "controls.answerCallsWith": "Answer with",
  "controls.nodAccepts": "A nod",
  "controls.shakeAccepts": "A shake",
  "controls.otherMotionDeclines": "The other movement declines the call.",

  "controls.pressSensTiming": "How hard to press",
  "controls.pressSensDesc": "Higher % = more sensitive, so a lighter press is enough. The standard is 75%.",
  "controls.pressNotApplied": "{side}: the press setting did not change",
  "controls.pressNotAppliedBody":
    "The earbuds still report {value}%. Check that both earbuds are connected, then try again.",
  "controls.light": "Light",
  "controls.firm": "Firm",
  "controls.pressSpeed": "Speed of repeated presses",
  "controls.pressSpeedHint": "How quickly the second and third press must follow.",
  "controls.pressHoldDuration": "How long to hold",
  "controls.speedDefault": "Standard",
  "controls.speedSlow": "Slow",
  "controls.speedSlowest": "Slowest",
  "controls.holdDefault": "Standard",
  "controls.holdShorter": "Shorter",
  "controls.holdShortest": "Shortest",
  "controls.updateFailed": "The setting did not change",

  // Hearing help, AirPods Max, in-ear sensor and HR settings
  "extras.hearingDesc": "Makes voices and quiet sounds around you louder, for each ear if you like. Works in Transparency.",
  "extras.hearingSplitLr": "Set each ear separately",
  "extras.hearingPutBothIn": "Put both earbuds in your ears to hear the changes.",
  "extras.hearingSwitchTrans": "Switch to Transparency",
  "extras.hearingConvBoost": "Conversation boost",
  "extras.hearingConvBoostDesc": "Focuses on the person in front of you.",
  "extras.hearingTuningProfile": "Sound character",
  "extras.hearingStrength": "How strong",
  "extras.hearingBalanced": "Balanced",
  "extras.hearingVocalRange": "Voices",
  "extras.hearingBrightness": "Bright",
  "extras.hearingSoft": "Soft",
  "extras.hearingMid": "Mid",
  "extras.hearingStrong": "Strong",
  "extras.hearingAmplification": "How loud",
  "extras.hearingBalance": "Left and right balance",
  "extras.hearingTone": "Tone",
  "extras.hearingAmbientNr": "Less background noise",
  "extras.hearingSofter": "Softer",
  "extras.hearingLouder": "Louder",
  "extras.hearingDarker": "Darker",
  "extras.hearingBrighter": "Brighter",
  "extras.hearingMax": "Max",
  "extras.inEarSensTitle": "How easily wearing is detected",
  "extras.endCallGesture": "End a call",
  "extras.hrAncStrength": "ANC strength",
  "extras.hrTransLevel": "Transparency strength",
  "extras.endCallOnce": "Press once",
  "extras.endCallTwice": "Press twice",
  "extras.endCallOnceDesc": "Press the stem once to hang up.",
  "extras.endCallTwiceDesc":
    "Press the stem twice to hang up. A touch by accident does not end the call.",
  "extras.inEarSensDesc":
    "Higher values notice more easily that you wear the earbud. The standard is {value}%.",
  "extras.inEarSensDesc.headset":
    "Higher values notice more easily that you wear the headset. The standard is {value}%.",
  "extras.lessSensitive": "Low",
  "extras.moreSensitive": "High",
  "extras.crownEyebrow": "Digital Crown direction",
  "extras.crownBackToFront": "Back to front",
  "extras.crownFrontToBack": "Front to back",
  "extras.crownDesc": "Turning it this way makes the sound louder.",
  "extras.ancBtnEyebrow": "Noise control button",
  "extras.ancBtnDesc": "The noise modes that one press switches between.",
  "extras.maxStyleEyebrow": "Headset color",
  "extras.maxStyleAria": "The color your iPhone shows in its pictures of the headset",
  "extras.hrKeepOneMode": "Keep at least one mode",
  "extras.hrKeepOneModeBody": "Press and hold needs a mode to switch to.",
  "extras.hrGentle": "Gentle",
  "extras.hrMaximum": "Maximum",
  "extras.hrSubtle": "Subtle",
  "extras.hrFullPassThrough": "Full",
  "extras.hrCycleModes": "Modes for press and hold",
  "extras.hrCycleDesc": "Press and hold the stem to go through the modes you tick here.",
  "extras.hrTapSens": "How hard to tap",
  "extras.hrSensDesc":
    "Higher values need less force. If a change does nothing, put the earbuds in the case and take them out again.",
  "extras.hearingNotSaved": "The hearing settings were not saved",
  "extras.hearingEarA": "Main earbud",
  "extras.hearingEarB": "Second earbud",

  // Expert settings (TigerBuilder)
  "dsp.gainTitle": "Fine level",
  "dsp.gainDesc":
    "Makes ANC and Transparency a little stronger or weaker. If you hear a hiss, turn Transparency down by 2 to 4 dB.",
  "dsp.transGain": "Transparency",
  "dsp.ancGain": "ANC",
  "dsp.gainFailed": "The fine level was not saved",
  "dsp.latencyTitle": "Sound delay",
  "dsp.latencyDesc":
    "How long the earbuds wait before they play. A shorter delay suits games and videos. The sound can then break up sooner when your phone is far away. Pause and play again to hear a change.",
  "dsp.presetStock": "Standard",
  "dsp.presetLowLatency": "Low",
  "dsp.presetUltraGaming": "Lowest",
  "dsp.normalLatency": "Normal",
  "dsp.gameLatency": "In game mode",
  "dsp.latencyFailed": "The delay was not saved",
  "dsp.chimeTitle": "Chime volume",
  "dsp.chimeDesc":
    "How loud the chimes of the earbuds are, for example when they connect. Switch the noise mode to hear the new level.",
  "dsp.chimeQuiet": "Quiet",
  "dsp.chimeLoud": "Loud",
  "dsp.chimeFailed": "The chime volume was not saved",
  "dsp.fitTitle": "Ear tip fit test",
  "dsp.fitDesc": "Checks whether the ear tips seal well. Wear both earbuds.",
  "dsp.testingSeal": "Testing the fit…",
  "dsp.runFitTest": "Start the fit test",
  "dsp.fitExperimental":
    "This test is experimental. On some firmware it ended the Bluetooth connection, and it may change a setting. Only start it if you can pair the earbuds again.",
  "dsp.fitRunAnyway": "Start anyway",
  "dsp.readAmbientWind": "Measure now",
  "dsp.goodSeal": "Good fit",
  "dsp.adjustFit": "Try another ear tip size",
  "dsp.notDetected": "No result",
  "dsp.fitStopped": "The fit test stopped",
  "dsp.envUnavailableBody": "Nothing to measure yet. Wear both earbuds and switch to ANC or Transparency.",
  "dsp.envFailed": "The microphones could not be read",
  "dsp.envLevel": "Noise level {level}",
  "dsp.ambientDb": "Microphone gain {db} dB",
  "dsp.windDetected": "Wind detected",
  "dsp.calmNoWind": "No wind",

  // Identity Tab
  "identity.firmware": "Firmware",
  "identity.sdk": "SDK",
  "identity.built": "Firmware date",
  "identity.btAddress": "Bluetooth address",
  "identity.battery": "Battery",
  "identity.storedName": "Name now",
  "identity.notSet": "No name of its own yet",
  "identity.anotherCopyReads": "Also stored: “{name}”",
  "identity.newName": "New name",
  "identity.rename": "Save name",
  "identity.reapply": "Save again",
  "identity.nameControlErr": "The name can’t contain line breaks or control characters.",
  "identity.nameTooLong":
    "Too long: {used} of {max} are used. Accents, emoji and Chinese characters count more than once.",
  "identity.forgetRepairHint":
    "Does your phone still show the old name? Forget the earbuds in its Bluetooth settings and pair them again.",
  "identity.nameMismatchNotice":
    "The earbuds store their name more than once, and the names differ. Your phone may show an older one. Save the name again to make them the same.",
  "identity.nameHelpBytes":
    "Up to {max} letters. Accents, emoji and Chinese characters count more than once.",
  "identity.nameHelpChars": "Up to {max} characters.",
  "identity.renameFailed": "The name was not saved",
  "identity.renameRefused": "The earbuds did not accept the new name.",
  "identity.nameKept":
    "The earbuds accepted the name, but still have the old one. On some models the name is built into the firmware, and settings can’t change it.",
  "identity.nameHalf":
    "Only one earbud took the new name. Check that both are connected, then save it again.",
  "identity.nameNeedsBoth":
    "Both earbuds have to be connected, because each of them stores the name.",
  "identity.nameUnread":
    "The earbuds did not report their current name, so nothing was changed. Try again.",
  "identity.hrReadbackDiffTitle": "The earbuds have a different name",
  "identity.hrReadbackDiffBody": "They are now called “{name}”.",
  "identity.driftNotice": "The last update changed the name or serial number",
  "identity.keepNew": "Keep it as it is",
  "identity.currentSerial": "Serial number now",
  "identity.newSerial": "New serial number",
  "identity.serialAsciiErr":
    "Only plain letters, digits and signs. No accents, emoji or Chinese characters.",
  "identity.serialTooLong": "Too long. The limit is {max} characters.",
  "identity.serialTooShort": "Too short. It needs at least {min} characters.",
  "identity.serialHelpYfy":
    "{min} to {max} characters: plain letters, digits and signs. On many models the iPhone shows only the first 10. Studio writes it to both earbuds and reads it back.",
  "identity.serialStoredTooLong":
    "This serial number has {count} characters, but the firmware takes no more than {max}. That is why the iPhone gets neither the model nor the serial number. Save one with 10 characters. Put both earbuds in the case, close the lid for 10 seconds, then connect them to the iPhone again.",
  "identity.serialHelpHr": "Up to {max} characters: plain letters, digits and signs.",
  "identity.serialSynced": "Saved on both earbuds: {serial}",
  "identity.serialNotSynced":
    "Saved on one earbud: {serial}. The other one did not confirm it. Take both out of the case and save again.",
  "identity.serialIosHint":
    "Does the iPhone still show the old one? Forget the earbuds in its Bluetooth settings and pair them again.",
  "identity.modelNumber": "Model number",
  "identity.serialBackupWarn": "Write down the original number before you change it: {serial}",
  "identity.caseSerialBackupWarn":
    "Write down the original case number before you change it: {serial}",
  "identity.serialWriteFailed": "The serial number was not saved",
  "identity.serialRestoreFailed": "The old serial number was not put back",
  "identity.hlSerialReadOnly":
    "Studio can read the serial number of these earbuds, but not change it.",
  "identity.chip": "Chip",
  "identity.productModel": "Product model",
  "identity.productType": "Product type",
  "identity.manufacturer": "Maker",
  "identity.earbudHw": "Earbud hardware",
  "identity.caseHw": "Case hardware",
  "identity.caseFw": "Case firmware",
  "identity.otaVersion": "Update version",
  "identity.hrSerialVerified": "Saved. {label}: {val}",
  "identity.hrSerialMismatch":
    "{label}: the earbuds still report {actual} instead of {expected}. Take both out of the case and try again.",
  "identity.copiedToast": "Copied: {label}",

  // iPhone identity check (Pro 3 V7 TB / S865 and Pro 2 V5.3 TB / S705)
  "identity.check.intro":
    "An iPhone hides some features and shows “Unknown” when the earbuds do not tell it who they are. Studio reads what both earbuds tell the iPhone and shows what is missing. This only reads. Nothing is changed.",
  "identity.check.run": "Check now",
  "identity.check.hint":
    "First take both earbuds out of the case and leave them out. The check takes a few seconds.",
  "identity.check.failed": "The check did not finish",
  "identity.check.colRecord": "Entry",
  "identity.check.colConnected": "Connected earbud",
  "identity.check.colPartner": "Other earbud",
  "identity.check.rec.mode": "Apple mode",
  "identity.check.rec.serial": "Serial number",
  "identity.check.rec.serialLeft": "Left serial number",
  "identity.check.rec.serialRight": "Right serial number",
  "identity.check.rec.model": "Model number",
  "identity.check.rec.maker": "Maker name",
  "identity.check.rec.build": "Build number",
  "identity.check.rec.extra": "Extra value with unknown purpose",
  "identity.check.cellBytes": "Bytes: {n}",
  "identity.check.cellStored": "Stored",
  "identity.check.cellMissing": "Missing",
  "identity.check.cellUnread": "Not read",
  "identity.check.cellModeOn": "On",
  "identity.check.cellModeOff": "Off",
  "identity.check.cellNotReached": "Not reached",
  "identity.check.valuesHidden":
    "Studio only checks whether the serial numbers and the build number are there and how long they are. It does not show them here, hides them in the packet console and never puts them into a report.",
  "identity.check.okTitle": "The earbuds tell the iPhone everything it needs",
  "identity.check.okBody":
    "All eight entries are stored on both earbuds and Apple mode is on, so the iPhone should show the model and the serial number.",
  "identity.check.okGapsTitle": "The iPhone should get the model and serial number",
  "identity.check.okGapsBody":
    "Everything this ULTRA version needs is stored, and Apple mode is on. If another entry is missing or too long, the earbuds send a standard value instead.",
  "identity.check.neededBody":
    "This ULTRA version needs Apple mode, the main serial number and the model number. When one of them is missing or too long, the iPhone shows “Unknown” and may hide features.",
  "identity.check.okStill":
    "Does the iPhone still show “Unknown”? Then the cause is something else. Please tell us:",
  "identity.check.okOneTitle": "The connected earbud is fine",
  "identity.check.okOneBody":
    "All eight entries are stored and Apple mode is on. The other earbud has entries of its own. It could not be reached, so it was not checked. Take both out of the case and check again.",
  "identity.check.missingTitle": "Something the iPhone needs is missing",
  "identity.check.missingBody":
    "If even one of the eight entries is missing, the earbuds tell the iPhone nothing. The iPhone then shows “Unknown” and may hide features.",
  "identity.check.modeOffTitle": "Apple mode is off",
  "identity.check.modeOffBody":
    "While it is off, the earbuds tell the iPhone nothing. The iPhone then shows “Unknown” and may hide features.",
  "identity.check.budMissing": "{bud}, missing: {list}",
  "identity.check.budTooLong": "{bud}, too long: {list}",
  "identity.check.cellTooLong": "Bytes: {n}, limit {max}",
  "identity.check.tooLongTitle": "Something the iPhone needs is too long",
  "identity.check.tooLongBody":
    "If one entry is longer than the firmware accepts, the earbuds drop all eight and tell the iPhone nothing. The iPhone then shows “Unknown” and may hide features.",
  "identity.check.tooLongFix":
    "To fix it, open Device → Serial number and save one with 10 characters. Put both earbuds in the case, close the lid for about 10 seconds, then connect them to the iPhone again.",
  "identity.check.budModeOff": "{bud}: Apple mode is off",
  "identity.check.noRepair":
    "Studio can’t repair this yet. Please send a report, so we can collect cases like yours. It contains this result, but no serial numbers.",
  "identity.check.enableAppleModeBtn": "Turn on Apple mode",
  "identity.check.enablingAppleMode": "Turning on…",
  "identity.check.enableAppleModeHint":
    "Everything else is fine on both earbuds. Only Apple mode is off or was never stored. Studio can turn it on for both. It does not touch your serial numbers or your name.",
  "identity.check.enableAppleModeDoneTitle": "Apple mode is on for both earbuds",
  "identity.check.enableAppleModeDoneBody":
    "Studio read it back from both. Now put both earbuds in the case, close the lid for about 10 seconds, then connect them to your iPhone. The model, the serial number and features such as Live Translation can take a while to appear. One owner had to wait about 20 minutes and connect once more. If nothing changes, choose “Forget This Device” on the iPhone and pair them again.",
  "identity.check.enableAppleModeNeedsUltra":
    "Studio can turn it on once {firmware} is installed on both earbuds. Install it first, then check again.",
  "identity.check.enableAppleModeNeedsPartner":
    "Studio has to reach both earbuds before it can turn it on. Take both out of the case and check again.",
  "identity.check.enableAppleModeFailed": "Apple mode was not turned on",
  "identity.check.inconclusiveTitle": "Not everything could be read",
  "identity.check.inconclusiveBody":
    "Some answers did not arrive, so there is no result yet. Missing answers: {count}. That does not mean something is missing on the earbuds. Take both earbuds out of the case, keep them close to this device and check again.",
  "identity.check.inconclusiveStill": "If the same thing happens again, please tell us:",
  "identity.check.partnerNotChecked":
    "The other earbud could not be reached, so only the connected one was checked.",

  // Advanced Lab Tab
  "lab.title": "Advanced Lab",
  "lab.subtitle":
    "For modders: read the firmware, look at raw settings and watch the packets. Writing here skips the usual checks, so only write what you understand.",
  "lab.dumperTitle": "Read the firmware",
  "lab.dumperDesc":
    "Saves part of the firmware, or all of it, as a file. This only reads. Nothing on the earbuds changes.",
  "lab.dumperNeedsYfy": "This works with TigerBuilder earbuds only.",
  "lab.dumperConnectFirst": "Connect TigerBuilder earbuds to read their firmware.",
  "lab.dumpCustomStart": "Start address (hex)",
  "lab.dumpCustomLength": "Length in bytes (hex)",
  "lab.dumpCustomSummary": "{start} to {end} · {size} · pages: {pages}",
  "lab.dumpSavePartial": "Save what was read ({size})",
  "lab.dumpPartialHint":
    "Studio stopped after page {read} of {total}. You can still save what was read as a file.",
  "lab.dumpBtn": "Save {size} to a file",
  "lab.readingRegion": "Reading: {label}",
  "lab.etaSec": "{sec} s left",
  "lab.etaMin": "About {min} min left",
  "lab.cancelDump": "Stop reading",
  "lab.dumpComplete": "Firmware saved",
  "lab.dumpCancelled": "Reading stopped",
  "lab.dumpCancelledBody": "Nothing on the earbuds was changed.",
  "lab.savedInSec": "Saved {size} in {sec} s",
  "lab.downloadAgain": "Save again",
  "lab.dumpSidesTitle": "Which cup to read",
  "lab.dumpSidesDesc":
    "This headset has a chip in each cup. The second one is read through the first, so both cups have to be linked.",
  "lab.dumpSideLeft": "Left cup",
  "lab.dumpSideRight": "Right cup",
  "lab.dumpSideAgent": "Connected directly",
  "lab.dumpSideRelay": "Read through the other cup",
  "lab.dumpSideChecking": "Checking the side…",
  "lab.dumpSideUnknown": "Side not confirmed",
  "lab.dumpSideUnresolved":
    "Studio could not tell which cup is left and which is right. Connect the headset again, then check once more.",
  "lab.dumpSelectAtLeastOne": "Choose at least one cup.",
  "lab.dumpSideNotLinked": "{side}: not linked. Connect the headset again, or leave this cup out.",
  "lab.dumpDoneBoth": "Both cups saved in {sec} s",
  "lab.nvkeyTitle": "NVKEY inspector",
  "lab.nvkeyAirohaOnly":
    "This works with TigerBuilder earbuds only. Yours have another maker: {maker}.",
  "lab.qkSerial": "Serial number",
  "lab.qkFwVersion": "Firmware version",
  "lab.qkAacCodec": "AAC codec",
  "lab.f204Notice":
    "0xF204 is the AAC codec switch. It is not the setting for two devices at once. If you turn it off, the earbuds use the SBC codec, which sounds worse, until you turn it back on. Reading it is safe. Note the current value before you change it. Every write here needs a second press on the Write button.",
  "lab.qkBtName": "Bluetooth name",
  "lab.qkModel": "Model",
  "lab.emptyBytes": "Empty (0 bytes)",
  "lab.bytesCount": "Bytes: {n}",
  "lab.hexCopied": "Bytes copied",
  "lab.writeValue": "New value",
  "lab.hexInvalid": "Use pairs of hex digits, for example 01 ff.",
  "lab.relayPartner": "Also write to the other earbud",
  "lab.clickAgainWrite": "Press again to write {key}",
  "lab.wroteBytes": "{key} was written (bytes: {n})",
  "lab.relayedPartner": "The other earbud has the new value too.",
  "lab.primaryOnly": "Only the connected earbud was written.",
  "lab.relayNoPartner":
    "The other earbud was not connected. Only the connected one has the new value.",
  "lab.relayMismatch":
    "The other earbud still has a different value, so it did not take the write. Only the connected one has the new value.",
  "lab.relayUnreadable":
    "Studio could not read the other earbud afterwards, so it can’t tell whether it took the write.",
  "lab.relayFailed":
    "The other earbud did not accept the write. Only the connected one has the new value.",
  "lab.identityKeyNotice":
    "0xFB00–0xFB24 hold what the earbuds tell the iPhone: serial numbers, model and the Apple mode switch. A wrong value here can stop the earbuds from pairing as AirPods and is hard to undo. Read the key first and note its value. “Also write to the other earbud” starts off for these keys. If the new value has a different length, type the key, such as 0xFB01, to confirm it. Do not write 0xFB00 by hand.",
  "lab.identityReadFirst": "Read {key} from these earbuds first. Only then can you write it.",
  "lab.identityLengthChange":
    "The length differs. Bytes in {key} before: {from}. Bytes in the new value: {to}. Type {key} to confirm the new length.",
  "lab.identityTypeKey": "Type {key} to confirm",
  "lab.nvkeyRejected": "The earbuds rejected the write to {key}",
  "lab.liveTransTitle": "New in 865.10 and not explained yet",
  "lab.liveTransBody":
    "Firmware 865.10 added setting {settingId} (now {hex}) and new keys around 0xFC08 and 0xFC0C. Nobody has confirmed what they do. Read the original bytes and keep a copy before you write. Please share what you find, together with a packet log.",
  "lab.consoleTitle": "Packet console",
  "lab.consoleEyebrow": "Packets: {count}",
  "lab.pause": "Pause",
  "lab.resume": "Resume",
  "lab.copyLog": "Copy log",
  "lab.clearLog": "Clear log",
  "lab.copiedFrames": "Copied packets: {n}",
  "lab.consoleEmpty": "Packets appear here as soon as Studio talks to the earbuds.",
  "lab.consolePaused": "Paused. New packets are still recorded.",

  // Copy of the firmware on Huilian earbuds, continued after a disconnect
  "huilianDump.partialTitle": "The copy stopped at {percent}%",
  "huilianDump.partialBody":
    "Studio keeps the {bytes} it has read until you close this page. Put the earbuds in the case for a moment to wake them, take them out, connect again and continue.",
  "huilianDump.resume": "Continue the copy",
  "huilianDump.startOver": "Start over",
  "huilianDump.resumedAt":
    "Continued at {percent}%. The last part before the break was read again and matched.",
  "huilianDump.discardedIdentity":
    "The unfinished copy was from other earbuds, so this one starts from the beginning.",
  "huilianDump.discardedLayout":
    "The memory of these earbuds is divided differently from before, so the copy starts from the beginning.",
  "huilianDump.discardedVerify":
    "The last part before the break was different this time, so the copy starts from the beginning.",
  "huilianDump.discardedNoIdentity":
    "These earbuds report no address and no serial number, so Studio cannot tell whether an unfinished copy is theirs. This one starts from the beginning.",
  "huilianDump.noResumeHint":
    "These earbuds report no address and no serial number, so a copy that stops partway cannot be continued.",

  // Firmware: Huilian earbuds
  "huilianFota.colPartition": "Partition",
  "huilianFota.colOffset": "Offset",
  "huilianFota.colLength": "Length",
  "huilianFota.versionMismatch":
    "The left and the right earbud have different versions. That is normal while only one of them is updated. Install the same version on the other earbud too.",
  "huilianFota.ackBody":
    "I understand that updating Huilian earbuds is experimental and riskier than updating TigerBuilder earbuds. A wrong file or an interrupted update can break my earbuds for good. I keep both earbuds out of the case unless Studio tells me otherwise, and I connect again if the second earbud still needs its update.",

  // Firmware: HR earbuds
  "hrFota.swappedWarn": "Going by their names, the left and the right file look swapped.",
  "hrFota.swapLr": "Swap left and right",
  "hrFota.checkSides": "Left and right recognized",
  "hrFota.sidesBlocked":
    "Studio could not tell which earbud is which. So it does not install two different files. Take both out of the case and check again.",
  "hrFota.chooseBothBins": "Choose a file for the left and one for the right earbud.",
  // Firmware: is the file made for these HR earbuds?
  "hrFota.boardTwoBoards":
    "The two files are made for different boards. Choose two that belong together.",
  "hrFota.boardNotHr":
    "This file is made for other earbuds, not for HR ones. It cannot be installed here.",
  "hrFota.boardOtherFamily":
    "This file is made for another line of HR earbuds. It cannot be installed on these.",
  "hrFota.protocolUnconfirmed":
    "Studio cannot update this kind of HR earbuds yet. Reading and settings still work.",
  "hrFota.boardNeedsConfirm":
    "Not confirmed for this board. Read the warning below.",
  "hrFota.boardConfirmedByYou": "Studio did not verify this. You confirmed it by typing {token}.",
  "hrFota.boardConfirmTitle": "Studio cannot confirm that this file fits your earbuds",
  "hrFota.boardOtherBoard":
    "This version is made for board {pkgBoard}, but your earbuds report {board}. These are different boards.",
  "hrFota.boardOtherBoardUnknown":
    "This version is made for board {pkgBoard}. Your earbuds did not report which board they have.",
  "hrFota.boardUnlisted":
    "This file is not in Studio’s list for your board ({board}). Studio cannot read from an HR file which board it is made for.",
  "hrFota.boardNothingKnown":
    "Your earbuds did not report a board, and this file is not in Studio’s list. So nothing shows that the two belong together.",
  "hrFota.boardConfirmRisk":
    "Firmware for another board can leave the earbuds unable to start. Continue only if you know that this exact file is for this exact model. You may need this, for example, when an update failed and the earbuds no longer report a version.",
  "hrFota.boardConfirmPrompt": "To continue anyway, type {token}",
  "hrFota.boardConfirmInputLabel": "Board confirmation",
  "hrFota.ackBody":
    "I understand that installing HR firmware is at my own risk. Studio first saves the name, the serial numbers, the picture on the iPhone and the EQ switch. I keep both earbuds out of the case until they have restarted.",

  // Firmware
  "firmware.officialNewerIosHint":
    "Can’t pair this Max with a newer iPhone? The maker’s version 152.6.230.5 adds support for newer iOS versions. You find it under “Check the maker’s server”.",
  "firmware.officialWipesSounds":
    "Studio doesn’t install updates on this model for now. An update erases the chimes and all other sounds on these earbuds, and Studio can’t put them back yet. Your earbuds keep working as they are.",
  "firmware.officialShownAs": "After the update, this version shows up here as {version}.",
  "firmware.unpatchedTitle": "Your version forgets the iPhone popup setting",
  "firmware.unpatchedBody":
    "The maker’s 865.10 turns the popup off again. The recommended version keeps it on.",
  "firmware.recommended": "Recommended",
  "firmware.officialStockRevert": "From the maker",
  "firmware.testerBuilds": "Experimental · testers wanted",
  "firmware.otherCommunityMods": "Other community versions",
  "firmware.badgeBeta": "Experimental",
  // Catalog advisories (what to know before choosing a build)
  "firmware.advisoryIcloudBeta":
    "Not confirmed on real hardware. Another version with the same iCloud part, the one for AirPods Max V3 (H25), is withdrawn until it has been checked. After installing it, the button, ANC and wearing detection stopped working on one headset. A community report later found the cause: every Max update resets what the headset knows about its Smart Case. Putting it in the Smart Case fixes that. The H25 version stays unavailable until it has been tested again on an H25 with this step.",
  "firmware.advisoryEmulationOnly":
    "Only tested in a simulation on a computer. Not yet confirmed on real earbuds.",
  "firmware.advisoryArcadeChimes":
    "This version is older than the fixes for the chimes. Its chimes start without a short silence and play about 7 dB louder than the original ones.",
  "firmware.advisoryPatchedFallback":
    "Use this if ULTRA causes problems. It only unlocks the popup and fixes the name. It does not include iCloud Connect.",
  "firmware.advisoryChimesAndNameOnly":
    "Contains new chimes and the fix for the default name, nothing else. It does not include iCloud Connect. “ULTRA” in the version only marks a community version.",
  "firmware.advisoryChimesOnly":
    "Contains new chimes, nothing else. It does not include iCloud Connect. “ULTRA” in the version only marks a community version.",
  "firmware.advisoryNameFixOnly":
    "Contains the fix for the default name, nothing else. It does not include iCloud Connect or new chimes. “ULTRA” in the version only marks a community version.",
  "firmware.advisoryPreviousRelease":
    "An older version, kept so that you can go back. The recommended version is newer. Installing either one resets the name and the settings of the earbuds to default. The pairing stays.",
  "firmware.advisoryTester":
    "Experimental: nobody has run this version on real earbuds yet. It has only been checked on a computer. Help us test it.",
  "firmware.advisoryTesterOne":
    "Experimental: so far only one or two owners have told us how it works on real earbuds. The notes say what they found. Help us confirm it.",
  "firmware.advisoryTesterMax":
    "Experimental: nobody has run this version on a real headset yet. It has only been checked on a computer. If an update fails, a Max can’t be recovered. Only test it if you can accept that.",
  "firmware.advisoryTesterMaxFew":
    "Experimental: only two real headsets run this version so far. Both pair with iOS 27 again, but neither switches automatically between an iPhone and a Mac. If an update fails, a Max can’t be recovered. Only test it if you can accept that.",
  "firmware.advisoryTesterRough":
    "Experimental: only four real pairs, from three owners, run this version so far. For one owner everything worked at once. The other two had problems right after the update: the earbuds played out of sync, the noise modes were mixed up, or Studio could not connect. A reset fixed it.",
  "firmware.advisoryAppleTv":
    "With an Apple TV, playback can start with a short moment at full volume. Start playing before you put the earbuds in.",
  "firmware.advisoryErasesChimes":
    "Installing it erases the chimes. Studio takes you through it step by step and puts them back at the end.",
  "firmware.advisoryBeforeFlash": "Good to know before you install it",
  "firmware.auditionChimes": "Listen to the chimes",
  "firmware.useDemoPkg": "Use a demo file",
  "firmware.version": "Version",
  "firmware.targetChip": "Target chip",
  "firmware.board": "Board",
  "firmware.colSource": "Source",
  "firmware.colLength": "Length",
  "firmware.colDestination": "Destination",
  "firmware.budsInCase":
    "At least one earbud is still charging in the case. Take both out and leave them out until the update is finished. In the case they fall asleep and the update stops.",
  "firmware.projectMismatch":
    "This file is made for another model. It cannot be installed on your earbuds.",
  "firmware.ackText":
    "I understand that installing firmware is at my own risk, especially when the community has changed it. I keep the earbuds out of the case and this page open until the update is finished.",
  "firmware.testerAck":
    "I understand that this is an experimental version and that nobody has tried it on real earbuds. I want to test it.",
  "firmware.testerAckOne":
    "I understand that this is an experimental version and that so far only one or two owners have said how it works on real earbuds. I want to test it.",
  "firmware.testerAckMax":
    "I understand that this is an experimental version, that nobody has tried it on a real headset, and that a Max can’t be recovered if the update fails. I want to test it.",
  "firmware.testerAckMaxFew":
    "I understand that this is an experimental version, that only two real headsets run it so far, and that a Max can’t be recovered if the update fails. I want to test it.",
  "firmware.testerVersionChange":
    "Your headset runs {from}. After the update it shows {to} and uses the default noise cancelling tuning of that version. There is no file from the maker to go back to {from}. So save a copy of your own tuning first.",
  "firmware.testerVersionChangeLink": "How to save it",
  "firmware.testerAckRough":
    "I understand that this is an experimental version, that only four real pairs run it so far, and that my earbuds may need a reset or two after the update. I want to test it.",
  "firmware.testerSendResult": "Send your result",
  "appleModeHint.title": "Your iPhone may be hiding features",
  "appleModeHint.body":
    "Apple mode is off on these earbuds. Your iPhone may then show the model and serial number as unknown and leave out features such as Live Translation. The iPhone check can turn it on.",
  "appleModeHint.open": "Open the check",
  "testerResult.title": "You installed a test build: {build}",
  "testerResult.body": "Tell us what works, what does not, and which phone you use.",

  // Firmware: why a file cannot be installed on TigerBuilder earbuds
  "firmware.projectUnknownDevice":
    "The earbuds did not report their model. So Studio cannot tell whether this file for {project} belongs on them. See below.",
  "firmware.recoveryActive":
    "You confirmed that these are {project}. The earbuds did not report a model.",
  "firmware.recoveryTitle": "The earbuds did not report their model",
  "firmware.recoveryBody":
    "Studio only installs a file on the model it is made for, and these earbuds did not say which model they are. That can happen after an interrupted or a wrong update. This file is for {project}{model}. Earbuds with the same chip also accept files for other models. If you install the wrong one, Studio usually cannot undo it.",
  "firmware.recoveryPrompt":
    "Continue only if you are recovering this exact model. To confirm, type {project}:",
  "firmware.recoveryInputLabel": "Model code of the earbuds you are recovering",
  "firmware.gateSideSpecificLeft":
    "This file is for the left earbud only. The right one would get the wrong version. Choose a version from the list, or download the maker’s left and right pair.",
  "firmware.gateSideSpecificRight":
    "This file is for the right earbud only. The left one would get the wrong version. Choose a version from the list, or download the maker’s left and right pair.",
  "firmware.gateDualCupNeedsPair":
    "The two ear cups of this headset need different files, and this is only one. Choose a version from the list, or download the maker’s left and right pair.",
  "firmware.gateDualCupNeedsPartner":
    "The second ear cup does not answer. Both have to be connected, so that each gets its own file.",
  "firmware.gatePairNeedsPartner":
    "There is one file for each earbud, but the other earbud does not answer. Both have to be connected, so that each gets its own file.",
  "firmware.checkTesterVersion": "Has {version}, the version this test build is made for",
  "firmware.gateTesterVersion":
    "This test build only goes on earbuds that already run {version}. Install {name} first and connect again. Then choose the test build once more.",
  "firmware.gateTesterVersionOnly": "This test build only goes on earbuds that already run {version}.",
  "firmware.gateTesterVersionMax":
    "This test build is only for {version}, and this headset runs {current}. Only use a test build made for your version. Don’t install another version just for this test.",
  "firmware.gateTesterUnread":
    "Studio could not read which version the earbuds run. Connect again, then choose the test build once more.",
  "firmware.gateWithheldBuild":
    "This version is not confirmed on real earbuds yet, so Studio does not install it. Choose another version for your model.",
  "firmware.gateBleIos":
    "An iPhone or iPad can’t update earbuds, because the connection can stop partway. Use Chrome or Edge on a computer, or Chrome on an Android phone.",
  "firmware.checkTransport": "The connection can carry an update",
  "firmware.transportBleIosDetail": "Not from an iPhone or iPad. Use a computer or an Android phone.",

  // After an update
  "postFlash.maxSmartCaseTitle": "AirPods Max: one more step",
  "postFlash.maxSmartCase":
    "Put the AirPods Max in its Smart Case for a few seconds, then take it out. Until you do, the button, ANC and wearing detection may not work.",
  "postFlash.yfyCase":
    "If the two earbuds do not come back together, put both in the case and close the lid for 5 seconds.",
  "postFlash.repair":
    "Do they still not connect, show the old name or miss a feature? Forget them in the Bluetooth settings of your phone or computer and pair them again. That resets the options you had turned on for them there, so turn them on again.",

  // Firmware: AirPods Max and messages
  "firmware.toastChimeFailed": "The chime could not be played",
  "firmware.errOfficialMissingSide":
    "In the download from the maker, the file for the left or the right earbud is missing.",
  "firmware.maxOverrideTitle": "Test build: {project} {version} from the maker",
  "firmware.maxOverrideIntro":
    "The maker did not list your version ({current}) for the update to {version}. So the normal check offers nothing. {version} is the maker’s own, unchanged version. Its notes say that it adds support for the new iOS. Studio offers it only to testers, and only after the memory layout of your headset matches the file.",
  "firmware.maxOverrideStep1": "1. Check the memory layout",
  "firmware.maxOverrideStep1Body":
    "Studio reads how the memory of the headset is divided. Nothing is written.",
  "firmware.maxOverrideRunCheck": "Check the memory layout",
  "firmware.maxOverrideChecking": "Checking…",
  "firmware.maxOverridePassed": "The memory layout matches the file",
  "firmware.maxOverrideFailed": "The memory layout does not match. Do not install this file.",
  "firmware.maxOverrideSendReport": "Send the report",
  "firmware.maxOverrideReportHint":
    "Send the report first and give us its ID (AR-…) before you install anything. The report includes this check. It has no serial numbers or Bluetooth addresses.",
  "firmware.maxCandidatePassedHint":
    "Your headset fits this update. You don’t need to send a report or wait for an answer. Go on with step 2.",
  "firmware.maxCandidateFailedHint":
    "Don’t install this update. Send the report, so we can see what is different. It has no serial numbers or Bluetooth addresses.",
  "firmware.maxOverrideStep2": "2. Confirm",
  "firmware.maxOverrideOptIn":
    "The maker did not list my version ({current}) for this update. I understand that this is a test build, and that a Max can’t be recovered if the update fails.",
  "firmware.maxOverrideStep3": "3. Download the maker’s file",
  "firmware.maxOverrideDownload": "Download {version}",
  "firmware.maxOverrideCheckRunning":
    "Wait until the iPhone check is finished. Then check the memory layout.",
  "firmware.maxCandidateTitle": "{project} {version} with the pairing fix for iOS 27",
  "firmware.maxCandidateBadge": "Check before installing",
  "firmware.maxCandidateIntro":
    "This is the maker’s {version} with one small change that fixes pairing with iOS 27. The maker uses the same change in a newer version. It is confirmed on 5 real H23 headsets. After the update, choose “Forget This Device” on the iPhone and the Mac. Then pair with the iPhone first and the Mac second, so that switching between them works. If the Mac can’t find the headset, turn off Bluetooth on the iPhone for a moment. The iPhone popup did not come back on every headset. Your headset runs {current}. Studio checks its memory layout before it installs anything.",
  "firmware.maxCandidateStep3": "3. Download the fix for iOS 27",
  "firmware.maxCandidateOptIn":
    "My headset runs {current}. I understand that the update resets the settings, that I then have to forget the headset on the iPhone and the Mac and pair it again, and that an AirPods Max can’t be recovered if the update fails.",
  "firmware.maxCandidateDownload": "Download {version} with the fix",
  "firmware.checkMaxLayout": "The memory layout matches {version} (test build)",
  "firmware.maxLayoutNeedsTester":
    "Your version is not on the maker’s list for this file. Install it through “Update for your headset” in Firmware.",
  "firmware.maxLayoutNeedsCheck":
    "First run the check under “Update for your headset” in Firmware.",
  "firmware.maxLayoutCheckHeaderIdentity": "Model and version in the firmware match this headset",
  "firmware.maxLayoutCheckHeaderRecords": "The memory sections match the file",
  "firmware.maxLayoutCheckExtTable": "The second list of memory sections matches",
  "firmware.maxLayoutCheckBootConfig": "Every part of the file has its place",
  "firmware.maxLayoutCheckFotaPartition": "The file fits in the memory for updates",
  "firmware.maxLayoutNeedsOptIn":
    "First confirm the step under “Update for your headset” in Firmware.",
  "firmware.maxLayoutReady":
    "The memory layout matches. Studio checks it again before it erases anything.",
  "firmware.toastShaCopied": "SHA-256 copied",
  "firmware.errLoadHttp":
    "The version could not be downloaded (HTTP {status}). Check your internet connection and try again.",
  "firmware.identityCheckRunningTitle": "The iPhone check is still running",
  "firmware.identityCheckRunningBody":
    "Wait a few seconds until it is finished. Then start the update again.",
  "firmware.continueHint":
    "What was already written is usually kept. Start the same update again, and Studio goes on from there if it can.",
  "firmware.statusCancelled": "The update was stopped. Nothing was installed.",
  "firmware.batteryLevel": "{label} {value}",

  // Pre-flash settings backup & restore
  // Restore settings after a firmware update (PostFlashRestore)
  "postFlashRestore.title": "Restore your settings",
  "postFlashRestore.resetList": "The update reset these settings: {items}.",
  "postFlashRestore.heySiriNote":
    "“Hey Siri” is off again. FlyCC calls it Voice Control. Apps that record through the microphone of the earbuds may need it on.",
  "postFlashRestore.unsupported":
    "This version does not support everything you had set. These settings will not come back: {items}.",
  "postFlashRestore.restoreBtn": "Restore your settings",
  "postFlashRestore.dismissBtn": "Keep the new settings",
  "postFlashRestore.restoreDone": "Settings restored",
  "postFlashRestore.restorePartial": "Some settings could not be restored",
  "postFlashRestore.restoreFailed": "The settings were not restored",
  "postFlashRestore.offerChanged":
    "The saved settings have changed, for example in another Studio tab. Nothing was written. Look at the list again.",
  "postFlashRestore.nameItem": "name (“{name}”)",
  "postFlashRestore.group.heySiri": "Hey Siri",
  "postFlashRestore.group.inEarDetection": "pause when removed",
  "postFlashRestore.group.popup": "iPhone popup",
  "postFlashRestore.group.gestures": "what each press does",
  "postFlashRestore.group.noiseControl": "noise mode",
  "postFlashRestore.group.eq": "equalizer",
  "postFlashRestore.group.savedSounds": "saved sounds",
  "postFlashRestore.group.gameMode": "game mode",
  "postFlashRestore.group.windNoise": "wind noise reduction",
  "postFlashRestore.group.pressFeel": "how hard and how long to press",
  "postFlashRestore.group.spatial": "spatial audio",
  "postFlashRestore.group.caseChime": "case sounds",
  "postFlashRestore.group.endCall": "how to end a call",
  "postFlashRestore.group.touchWhileWorn": "presses only while worn",
  "postFlashRestore.group.inEarSensitivity": "how easily wearing is detected",
  "postFlashRestore.group.leftRightAdapt": "either earbud can lead",
  "postFlashRestore.group.conversationAwareness": "Conversation Awareness",
  "postFlashRestore.group.headGestures": "answering calls with your head",
  "postFlashRestore.group.multipoint": "two devices at once",

  "backup.desc":
    "A file with your sound settings, taps and presses, chime volume, fine level, saved sounds and name. Save one before you install an update: some updates reset these.",
  "backup.exportBtn": "Save to a file",
  "backup.exportSuccess": "Backup saved",
  "backup.exportFailed": "The backup was not saved",
  "backup.restoreFailed": "The settings were not fully restored",
  "backup.loadedMeta": "Saved on {date} · Settings: {settings} · Saved sounds: {eqSlots}",
  "backup.restoreNameOption": "Also restore the name “{name}”",
  "backup.restoreBtn": "Write to the earbuds",
  "backup.fileTooLarge": "This file is too large for a backup. The limit is 256 KB.",

  // Report a problem (strings live in ./report/strings.ts)
  // Bluetrum (AirPods Pro 3 SE): hero, controls, identity
  "bt.capEq": "Parametric EQ",
  "bt.capDrc": "4-band DRC",
  "bt.capAnc": "ANC and Transparency",
  "bt.capAec": "Call mic (AEC)",
  "bt.twsLinked": "Both earbuds linked",
  "bt.twsNotLinked": "Other earbud not linked",
  "bt.ancFailed": "The noise mode did not change",
  "bt.ancNoReadback":
    "These earbuds cannot tell Studio their mode. You see the one that was last set here.",
  "bt.ancUnsupported": "These earbuds did not answer when Studio asked about noise control, so there is nothing to set here.",
  "bt.trimFf": "Outer microphones",
  "bt.trimFb": "Inner microphones",
  "bt.trimDesc":
    "Makes noise cancelling a little weaker or stronger than it was when the earbuds left the factory.",
  "bt.trimNeedsMode": "First choose ANC or Transparency under “Noise control”.",
  "bt.aecTitle": "Call microphone",
  "bt.aecDesc":
    "How your voice is picked up during a call. After you press “Apply”, Studio reads the values back.",
  "bt.aecAnalog": "Microphone volume, first stage",
  "bt.aecAnalogDesc": "0 to 31. Higher is louder.",
  "bt.aecDigital": "Microphone volume, second stage",
  "bt.aecDigitalDesc": "0 to 63. Higher is louder.",
  "bt.aecPost": "Volume after noise removal",
  "bt.aecPostDesc": "0 to 15. Higher is louder.",
  "bt.aecEcho": "Echo removal",
  "bt.aecEchoDesc": "0 to 31. Higher removes more echo.",
  "bt.aecFarOffset": "Echo timing",
  "bt.aecFarOffsetDesc": "0 to 255. Lines the echo removal up with the sound.",
  "bt.aecNoise": "Noise threshold",
  "bt.aecNoiseDesc": "0 to 65535. Anything quieter counts as noise.",
  "bt.aecRevert": "Undo changes",
  "bt.aecApply": "Apply",
  "bt.aecWriteFailed": "The microphone settings were not saved",
  "bt.aecUnsupported": "These earbuds did not answer when Studio asked for the microphone settings.",
  "bt.idVersionCode": "Version code",
  "bt.idEqProtocol": "EQ protocol",
  "bt.idBands": "{n} bands",
  "bt.idAncEq": "ANC EQ",
  "bt.idDrc": "Dynamic range control",
  "bt.idDualBudOta": "Updates both earbuds together",
  "bt.idUpdateWay": "Update method",
  "bt.idSingleBudOta": "Updates one earbud only",
  "bt.idTwsLink": "Link between the earbuds",
  "bt.idDocsLink": "Bluetrum protocol notes",

  // Firmware: Bluetrum earbuds
  "btFota.recheckFailed": "The earbuds could not be checked again",
  "btFota.riskTitle": "Read this before the update",
  "btFota.riskNoRollback":
    "There is no public file with the maker’s firmware yet. If a file causes trouble, you cannot simply go back.",
  "btFota.riskWriteOnly":
    "Studio cannot read the firmware from this model. So it cannot save a copy of what you have now.",
  "btFota.riskKeepLinked": "Leave both earbuds out of the case and close to this device until they restart.",
  "btFota.tooLarge": "This file is larger than 8 MB. Files for these earbuds are smaller.",
  "btFota.ack":
    "I understand that there is no public file with the maker’s Bluetrum firmware to go back to, and that Studio cannot back up the firmware I have now. I install this file at my own risk. I keep both earbuds linked until they restart.",
  "btFota.blockNoFot": "The earbuds did not answer the question about updates. Check again.",

  // Battery history
  "battHist.range24h": "24 h",
  "battHist.range7d": "7 days",
  "battHist.rangeAria": "History range",
  "battHist.charging": "Charging. How fast they drain shows once they run on battery again.",
  "battHist.noEstimate":
    "Not enough readings yet to say how fast they drain. Keep Studio connected while you listen.",
  "battHist.drainShort": "About {rate}% an hour, {time} left",
  "battHist.estimateNote":
    "An estimate from the latest readings. The earbud that runs out first counts.",
  "battHist.durHM": "{h} h {m} min",
  "battHist.durH": "{h} h",
  "battHist.durM": "{m} min",
  "battHist.chartAria": "Battery level over time",
  "battHist.chargingLegend": "Charging",
  "battHist.now": "Now",
  "battHist.time": "Time",
  "battHist.clear": "Clear history",
  "battHist.passiveNote":
    "Only stored on this device. Studio notes what the earbuds report by themselves, so it costs no extra battery.",

  // First-run capabilities overview
  "setup.cap.noiseDesc": "Switch between ANC, Transparency and the other noise modes.",
  "setup.cap.popupDesc": "Show or hide the popup on the iPhone when you open the case.",
  "setup.cap.gesturesDesc": "Choose what taps and presses do on each earbud.",
  "setup.cap.eq": "Equalizer",
  "setup.cap.eqDesc": "Change the sound with ready-made sounds or your own settings.",
  "setup.cap.findMeDesc": "Play a loud chime to find a lost earbud.",
  "setup.cap.batteryDesc": "See the level of each earbud and how fast it drains.",
  "setup.cap.firmwareDesc": "See what is installed and what is new for this model.",
  "setup.cap.personalSoundDesc": "A short listening test that sets the equalizer for you.",

  // A section crashed or could not be loaded
  "crash.title": "This page stopped working",
  "crash.body": "This is a fault in Studio, not in your earbuds. Try again, or open another page.",
  "crash.missingTitle": "This part of Studio could not be loaded",
  "crash.pageBody":
    "This is a fault in Studio, not in your earbuds. Try again. If that does not help, reload the page.",
  "crash.missingBody": "Studio may have been updated while this page was open. Try again, or reload the page.",
  "crash.offlineBody":
    "You are offline. Studio loads this part as soon as you have internet again.",
  "crash.updating":
    "The firmware update may still be running. Keep this page open and leave the earbuds out of the case. Then try again.",
  "crash.reload": "Reload page",
  "crash.disconnectReload": "Disconnect and reload",
  ...REPORT_EN,
  ...SHELL_EN,
  ...HOME_EN,
  ...CONTROLS2_EN,
  ...SOUND_EN,
  ...SOUNDS_EN,
  ...S52_EN,
  ...FIRMWARE2_EN,
  ...CONNECT2_EN,
  ...FLASH_EN,
  ...HELP_EN,
  ...DEVICE_EN,
  ...SETUPS_EN,
  ...OFFLINE_EN,
  ...REPORTS2_EN,
} as const;

export type MessageKey = keyof typeof EN;
