/** The Firmware section: choosing a version, the update itself, and what comes after it. */
export const FIRMWARE2_EN = {
  "fw.continue": "Continue",

  // First page
  "fw.status.now": "Now on your earbuds",
  "fw.status.recommended": "Recommended for your earbuds",
  "fw.status.fullVersions": "Show the full version numbers",
  "fw.status.notAsked": "Not read yet",
  "fw.status.askedLater": "Studio asks these earbuds for their version right before an update.",
  "fw.channel.official": "The maker’s firmware",
  "fw.channel.community": "AirReps community version",
  "fw.status.gets": "What you get",
  "fw.status.have": "What you have",
  "fw.status.get": "Get this update",
  "fw.status.getAnyway": "Install it anyway",
  "fw.status.again": "Install it again",
  "fw.status.listen": "Hear the chimes",
  "fw.status.resets": "The name and settings can go back to default. Studio keeps a copy and offers to put them back.",
  "fw.status.resetsNoCopy":
    "The name and settings can go back to default. These earbuds report no serial number of their own, so Studio cannot keep a copy. Write down your settings first.",
  "fw.status.notHere": "To install it, open Studio in Chrome on a computer or an Android phone.",
  "fw.status.everything": "Everything in this version",
  "fw.status.latest": "You have the recommended version",
  "fw.status.latestBody":
    "There is nothing to do. If you want to try another version, you find them below.",
  "fw.status.testing": "You are testing {name}",
  "fw.status.testingBody": "This is a test build. If something does not work, go back to {recommended}.",
  "fw.status.goBack": "Go back to {name}",
  "fw.status.noted": "You installed this version",
  "fw.status.notedBody":
    "Studio installed it on these earbuds on {date}. They report {version} before and after it. So this is a note from this browser, not read from the earbuds.",
  "fw.status.found": "These earbuds had this version",
  "fw.status.foundBody":
    "Studio found it on {date}, when it compared what is stored on these earbuds. They report {version} with and without it. So this is a note from this browser, not a new reading.",
  "fw.status.lastFound": "Studio found {name} on these earbuds on {date}.",
  "fw.status.lastInstalled": "Studio last installed {name} on these earbuds, on {date}.",
  "fw.status.none": "There is no AirReps version for these earbuds yet",
  "fw.status.noneBody": "Studio only offers versions made for exactly your model.",
  "fw.status.noneAnywhere":
    "The maker’s server has no update for exactly these earbuds either. Nothing is missing: Controls and Sound work without one.",
  "fw.status.boardUnknown":
    "These earbuds use the version number of a TigerBuilder model, but they don’t say which board they have. TigerBuilder earbuds do. Firmware for that model could leave them unusable, so Studio offers none.",
  "fw.status.noneBodyMaker":
    "Studio only offers versions made for exactly your model. The maker may have an update of its own. Check the maker’s server.",
  "fw.unread.title": "Studio could not read which model this is",
  "fw.unread.body": "The version on the earbuds tells Studio the model. Without it, Studio recommends nothing.",
  "fw.unread.list": "Studio could not read which model you have. Firmware for another model can break your earbuds, so choose a version only when you are sure of yours.",
  "fw.status.choose": "No version is recommended for these earbuds",
  "fw.status.chooseBody":
    "There are versions for your model. Look at what each one does before you choose.",
  "fw.status.ble":
    "You are connected via Bluetooth LE. Settings and sound work well this way. For an update, connect with a computer over normal Bluetooth if you can. It is faster and more reliable.",
  "fw.older.note":
    "Your earbuds run {from}. This version is made from the older {to}, so fixes from the newer version may be lost.",
  "fw.older.ack":
    "I understand that my earbuds run {from}, that the version I picked is made from the older {to}, and that fixes from the newer version may be lost.",

  // What a build does for an owner
  "fw.benefit.icloud": "Pairs through iCloud like real AirPods",
  "fw.benefit.popup": "The iPhone popup works and is on from the start",
  "fw.benefit.chimesQuieter": "Quieter chimes that sound like the ones of real AirPods",
  "fw.benefit.chimesRingOut": "Quieter chimes that ring out instead of stopping short",
  "fw.benefit.chimesLonger": "Chimes that ring out instead of stopping short",
  "fw.benefit.chimesAirPods": "The chimes of real AirPods",
  "fw.benefit.chimesAirPodsPro": "The chimes of AirPods Pro",
  "fw.benefit.chimesUnchanged": "The chimes stay as they are",
  "fw.benefit.retroSounds": "Sounds from an 8-bit arcade game",
  "fw.benefit.volumeTicks": "A soft tick with every volume swipe",
  "fw.benefit.ticksSofter": "Softer ticks when you swipe the volume",
  "fw.benefit.namePro": "The default name is AirPods Pro",
  "fw.benefit.nameAirPods": "The default name is AirPods",
  "fw.benefit.nameMax": "The default name is AirPods Max",
  "fw.benefit.tuningUnchanged": "Sound and noise cancelling stay as they are",
  "fw.benefit.calibrationKept": "Keeps the factory tuning of your earbuds",
  "fw.benefit.appleModeRepair":
    "Turns on Apple mode when nothing else hides the model and serial number on the iPhone",
  "fw.benefit.twoAppleDevices": "An iPhone and a Mac can be connected at the same time",
  "fw.benefit.conversationInStep": "Conversation Awareness shows the same in Studio and on the iPhone",
  "fw.benefit.appleTvVolume": "Should let an Apple TV control the volume",
  "fw.benefit.recordsAtOnce": "Voice Memos and Messages should record from the first second",
  "fw.benefit.appleTvFollows": "An Apple TV can control the volume",
  "fw.benefit.recordsWell": "Voice Memos and Messages record from the first second",
  "fw.benefit.musicPlaysOn": "Should keep your music playing when another device makes a short sound",
  "fw.benefit.playTakesOver":
    "Pressing play should get you the sound at once, also while another device plays",
  "fw.benefit.nodCorrection": "Lets you correct nods that your iPhone doesn’t recognise",
  "fw.benefit.nodsKept": "Keeps that correction in the earbuds, also after the case",
  "fw.benefit.twoDevicesLog": "Records how two devices take turns, to find a fault",
  "fw.benefit.iosPairing": "Fixes pairing and playback with iOS 27",
  "fw.benefit.newerIphonesTest": "Should let iPhones with iOS 26 and 27 pair",
  "fw.benefit.previousUltra": "The previous ULTRA, if you want to go back",
  "fw.benefit.makersOwn": "The maker’s own firmware, unchanged",

  // Rows on the first page, and the pages behind them
  "fw.row.all": "All versions for your earbuds",
  "fw.row.allSub": "Recommended, older, the maker’s and test builds",
  "fw.row.anyModel": "Versions for all models",
  "fw.row.anyModelSub": "Each one names the model it is for",
  "fw.row.maker": "Check the maker’s server",
  "fw.row.makerSub": "Updates from {maker}",
  "fw.row.file": "Use my own file",
  "fw.row.check": "Check what is installed",
  "fw.row.checkSub": "Compares your earbuds with the versions Studio knows",
  "fw.row.headset": "Update for your headset",
  "fw.row.headsetSub": "Version {version}, after a short check",
  "fw.row.copy": "Save a copy of the firmware",
  "fw.row.copySub": "Keep a copy of what is on your earbuds now",
  "fw.build.choose": "Choose",
  "fw.build.chooseName": "Choose {name}",
  "fw.build.chooseFor": "Choose {name} for {model}",
  "fw.build.community": "Community versions",
  "fw.build.details": "Details",
  "fw.build.more": "Read more",
  "fw.build.english": "The notes below are in English.",
  "fw.build.installed": "Installed",
  "fw.build.maker": "The maker’s file",
  "fw.build.source": "Where it comes from",
  "fw.chime.play": "Play the chime “{name}”",
  "fw.chime.stop": "Stop the chime “{name}”",
  "fw.chime.name.connect": "Connected",
  "fw.chime.name.disconnect": "Disconnected",
  "fw.chime.name.ancOn": "ANC on",
  "fw.chime.name.ancOff": "ANC off",
  "fw.chime.name.lowBattery": "Low battery",
  "fw.chime.name.findMy": "Find my earbuds",
  "fw.chime.name.volumeUp": "Volume up",
  "fw.chime.name.volumeDown": "Volume down",
  "fw.chime.name.volumeMax": "Volume max",
  "fw.chime.name.volumeMin": "Volume min",
  "fw.chime.name.volumeClick": "Volume click",
  "fw.chime.name.coinConnect": "Coin connect",
  "fw.chime.name.powerUpAnc": "Power-up ANC",
  "fw.models.title": "Which earbuds do you have?",
  "fw.models.body": "See what is new for your model. To install a version, connect your earbuds first.",
  "fw.models.look": "Connect your earbuds to install one of these versions.",
  "fw.models.other": "My model is not here",
  "fw.models.otherBody":
    "The list only shows models that have a version to install. Studio still works with many others. Connect your earbuds to see what they can do, or find your model by its firmware number.",

  "fw.server.before":
    "Studio asks {maker} for updates. To do that, it sends the version of your earbuds. Nothing is installed.",
  "fw.server.cannot":
    "Your earbuds did not report what the server of {maker} needs to know. Connect again and try again.",
  "fw.server.ask": "Check for updates",
  "fw.server.newer": "The maker has a newer version",
  "fw.server.same": "You have the maker’s latest version",
  "fw.server.other": "The maker offers this version",
  "fw.server.nothing": "The maker lists no update for these earbuds",
  "fw.server.get": "Get this version",
  "fw.server.getting": "Downloading…",
  "fw.server.copyAddress": "Copy the server address",
  "fw.server.answer": "Open the server’s answer",

  "fw.file.intro": "The file stays on this device. Studio checks it before anything is written.",
  "fw.file.drop": "Drop a {kind} file here, or choose one.",
  "fw.file.reading": "Reading the file…",
  "fw.file.howMany": "Number of files",
  "fw.file.one": "One file for both",
  "fw.file.two": "One file for each earbud",
  "fw.file.none": "No file chosen",
  "fw.file.name": "File",
  "fw.look.title": "Look inside a firmware file",
  "fw.look.intro": "The file stays on this device, and nothing is installed.",
  "fw.look.known": "Studio knows it as",
  "fw.look.notFirmware": "Studio does not know this kind of file. It opens firmware files that end in .bin, .up or .fot.",
  "fw.look.damaged":
    "This file is damaged or incomplete, so Studio would not install it. Download it again.",
  "fw.look.connect": "Connect your earbuds to install this file. Studio then checks whether it is made for them.",
  "fw.sides.title": "Which file goes where",
  "fw.sides.unclear":
    "At least one of the two files does not say which earbud it is for. Check that each file is with the correct earbud.",
  "fw.sides.confirm": "I checked it: {left} is for the left earbud and {right} is for the right earbud.",

  "fw.verify.intro":
    "Studio reads data from the earbuds and compares it with the versions it knows. Nothing is changed.",
  "fw.verify.start": "Check now",
  "fw.verify.running": "Reading from your earbuds. This takes a moment.",
  "fw.verify.latest": "This is {name}, the recommended version",
  "fw.verify.latestBody": "Your earbuds hold exactly this version.",
  "fw.verify.older": "This is {name}",
  "fw.verify.olderBody": "It is a known AirReps version. There is a newer one for your earbuds.",
  "fw.verify.stock": "This is the maker’s firmware",
  "fw.verify.stockBody": "Your earbuds hold exactly the maker’s version.",
  "fw.verify.tester": "This is {name}, a test build",
  "fw.verify.unknown": "Studio does not know this version",
  "fw.verify.unknownBody":
    "It can be a version from someone else, or one that Studio has no record of. That alone is no fault.",
  "fw.verify.unsupported": "Studio could not compare your version",
  "fw.verify.unsupportedBody": "Some versions cannot be compared this way. Everything else in Studio works.",
  "fw.verify.match": "The left and the right earbud have the same version.",
  "fw.verify.differ":
    "The left and the right earbud have different versions. Install the version you want once more, so that both have the same.",
  "fw.verify.get": "Get {name}",
  "fw.verify.copyHash": "Copy the fingerprint: {label}",

  "fw.copy.body":
    "Studio reads the firmware from your earbuds and saves it as a file. Keep this file. It is the only way back to what you have now.",
  "fw.copy.all": "Save everything",
  "fw.copy.sounds": "Save only chimes and factory tuning",
  "fw.copy.layout": "Save only the memory layout",
  "fw.copy.running": "Reading from your earbuds",
  "fw.copy.keepOut": "Leave both earbuds out of the case and keep this page open.",
  "fw.copy.stopped": "You stopped it. No file was saved.",
  "fw.copy.done": "Saved as {file} ({size}).",

  // Get ready
  "fw.ready.title": "Install {name}",
  "fw.ready.titleFile": "Install a version",
  "fw.ready.loading": "Getting the file…",
  "fw.ready.install": "Install now",
  "fw.ready.checkNow": "Run the checks",
  "fw.ready.otherVersion": "Choose another version",
  "fw.ready.waiting": "Studio is still checking.",
  "fw.ready.openFirst": "Open the update connection first.",
  "fw.ready.tickFirst": "Tick the box above to go on.",
  "fw.ready.fixFirst": "One of the checks above needs your attention.",
  "fw.check.title": "Checks before the update",
  "fw.check.allPassed": "Checks passed: {n}",
  "fw.check.state.ok": "Passed",
  "fw.check.state.waiting": "Not checked yet",
  "fw.check.state.warning": "Look at this",
  "fw.check.state.failed": "Not passed",
  "fw.check.buds": "Both earbuds out of the case",
  "fw.check.linked": "Both earbuds answer",
  "fw.check.headset": "Headset connected",
  "fw.check.battery": "Battery {min}% or more",
  "fw.check.model": "The file is made for your model",
  "fw.check.file": "The file is complete",
  "fw.check.notFirmware": "This is not a firmware file for your earbuds, or it is damaged. Choose another file.",
  "fw.check.supported": "Your earbuds accept updates",
  "fw.check.oneBud": "Only one earbud answers. Take both out of the case and keep them close together.",
  "fw.check.charging": "An earbud is still charging. Take both out of the case.",
  "fw.check.otherChip": "This file is made for another chip. It would not run on your earbuds.",
  "fw.check.batteryUnread": "The battery level is not read yet.",
  "fw.check.batteryOneMissing":
    "{levels}. Studio needs both levels, and both must be {min}% or more. Take both earbuds out of the case.",
  "fw.check.batteryLow": "{levels}. Charge to at least {min}% first.",
  "fw.check.batteryFinish":
    "{levels}. Finishing the update takes at least {min}%. Earbuds only charge in the case. Once in the case, the one whose update was interrupted may not start again. If you charge them, take both out afterwards, connect again and finish the update. If that earbud no longer answers, report the problem.",
  "fw.check.batteryOther":
    "{levels}. An update was interrupted, but the connected earbud does not seem to be the one that waits for it. Updating this one takes at least {min}%. To finish the other one first, put this one in the case, leave the other one out and connect again. Once the other one is connected, take this one out again.",
  "fw.oneBud.why": "Why is this blocked?",
  "fw.oneBud.interrupted":
    "This try wrote nothing. An earlier try was interrupted. Connect both earbuds again and continue the update.",
  "fw.oneBud.asleep": "The other earbud is in the case or asleep. Take both out and wait 10 seconds. Then check again.",
  "fw.oneBud.unlinked":
    "The two earbuds lost each other. Forget them on every device. Put both in the case and leave the lid open. Hold the button on the case until the light turns amber and then white. Then pair them again.",
  "fw.oneBud.lost":
    "One earbud is missing, or both say “left” or both say “right”. Studio cannot update such a pair. Both have to get the same version, or they may stop working together.",
  "fw.problem.damaged": "The file is damaged or not the one Studio expects. Download it again.",
  "fw.problem.otherModel": "This version is made for another model.",
  "fw.problem.offline":
    "The version could not be downloaded. Check your internet connection and try again.",
  "fw.problem.noMakerFile": "The maker’s server lists an update, but has no file for it.",

  "fw.hr.connectTitle": "Open the update connection",
  "fw.hr.connectBody":
    "These earbuds take updates over a second Bluetooth connection. Leave both out of the case and choose the same earbuds again in the list.",
  "fw.hr.connect": "Open the connection",
  "fw.hr.connectBle": "Use Bluetooth LE instead",
  "fw.hr.connectBridge": "Use the macOS Bridge",
  "fw.hr.bridgeNoChannel":
    "The macOS Bridge does not find the update connection of these earbuds. Take both out of the case and try again.",
  "fw.hr.item.serials": "serial numbers",
  "fw.hr.item.icon": "picture on the iPhone",
  "fw.hr.item.eq": "EQ switch",

  "fw.huilian.riskTitle": "Experimental, and riskier than on other models",
  "fw.huilian.risk":
    "These earbuds have no room for a second copy. The new version replaces the old one while it is written, one earbud after the other. A wrong file, a lost connection or an empty battery can leave an earbud without working firmware.",
  "fw.huilian.tip":
    "Disconnect the earbuds from all other devices. Leave both out of the case and keep this page open until both are done.",
  "fw.huilian.layoutUnread":
    "Studio could not read the memory layout of your earbuds. So it cannot tell whether this file fits. Connect again, then check again.",
  "fw.huilian.otherLayout":
    "This file has another memory layout than your earbuds. It cannot be installed on them.",
  "fw.huilian.tooOld": "The version on your earbuds is too old to be updated this way.",
  "fw.huilian.noUpdates": "Your earbuds report that they do not take updates.",
  "fw.huilian.noAnswer":
    "Your earbuds did not say whether they take updates. Connect again, then check again.",
  "fw.huilian.keepTuning": "Keep the factory tuning of my earbuds",
  "fw.huilian.keepTuningHelp":
    "It was measured for your earbuds at the factory. Without it, they use the tuning in the file.",
  "fw.huilian.tuningLostTitle": "The factory tuning of this earbud cannot be read",
  "fw.huilian.tuningLost":
    "An earlier update was interrupted. In this state the earbud cannot report its factory tuning, and this browser has no copy of it. If you started that update in another browser or on another computer, finish it there. If you finish it here, the earbud uses the tuning in the file.",
  "fw.huilian.tuningUnsure":
    "An earlier update was interrupted. In this state the earbud cannot report its factory tuning. This browser has a copy of a factory tuning, but nothing shows that it is from this earbud, so Studio does not use it. If you started that update in another browser or on another computer, finish it there. If you finish it here, the earbud uses the tuning in the file.",
  "fw.huilian.onlyAsked":
    "The connected earbud still waits for an update. Studio told it to, but then wrote nothing. A few seconds in the case restart it.",
  "fw.huilian.tuningNotThere":
    "Studio found no factory tuning on these earbuds. They use the tuning in the file.",
  "fw.huilian.dropTuning":
    "I understand that this earbud gets the tuning in the file, because its factory tuning can no longer be read.",
  "fw.bluetrum.notAsked": "Studio has not asked them yet.",
  "fw.bluetrum.battery": "Studio cannot read the battery of this model. Charge both earbuds fully first.",

  // The update itself
  "fw.install.title": "Installing {name}",
  "fw.step.check": "Check the file",
  "fw.step.prepare": "Prepare",
  "fw.step.copy": "Copy",
  "fw.step.compare": "Compare",
  "fw.step.restart": "Restart",
  "fw.install.spoken": "{step}, {percent} percent",
  "fw.install.first": "First earbud",
  "fw.install.second": "Second earbud",
  "fw.install.next": "Comes next",
  "fw.install.writing": "Being written",
  "fw.install.written": "Written",
  "fw.install.checked": "Written and checked",
  "fw.install.updated": "Updated",
  "fw.install.minutes": "About {n} min left",
  "fw.install.oneMinute": "About 1 min left",
  "fw.install.lessThanMinute": "Less than 1 min left",
  "fw.install.which": "Earbud {n} of 2",
  "fw.install.minutesEach": "About {n} min left for this earbud",
  "fw.install.oneMinuteEach": "About 1 min left for this earbud",
  "fw.install.lessThanMinuteEach": "Less than 1 min left for this earbud",
  "fw.install.elapsed": "Installing for {time}",
  "fw.install.longWait":
    "This can take a few minutes. If nothing has restarted after 10 minutes, Studio tells you what to do.",
  "fw.install.keepOut": "Leave both earbuds out of the case",
  "fw.install.keepNear": "Keep the headset close and turned on",
  "fw.install.keepOpen": "Keep this page open and the screen on",
  "fw.install.stop": "Stop the update",
  "fw.install.stopping": "Stopping…",
  "fw.install.stopRisk":
    "If you stop now, this earbud may have no working firmware until an update is finished. Keep going?",
  "fw.install.keepGoing": "Keep going",
  "fw.install.stopAnyway": "Stop anyway",

  // Restart
  "fw.restart.title": "Your earbuds are restarting",
  "fw.restart.ready": "Ready to connect again",
  "fw.restart.oneEarbud": "This earbud is restarting",
  "fw.restart.headset": "Your headset is restarting",
  "fw.restart.sent":
    "{name} was sent. Studio reads the version as soon as you are connected again.",
  "fw.restart.unconfirmed":
    "{name} was sent, but the restart was not confirmed. Connect again to see which version runs.",
  "fw.restart.nextLeft": "The right earbud has the update. Connect again to update the left one.",
  "fw.restart.nextRight": "The left earbud has the update. Connect again to update the right one.",
  "fw.restart.nextOther": "One earbud has the update. Connect again to update the other one.",
  "fw.restart.caseIn": "Put both earbuds in the case and close the lid for 5 seconds.",
  "fw.restart.caseOut": "Take them out again.",
  "fw.restart.thenConnect": "Connect again.",
  "fw.restart.stuck": "Get help with connecting",
  "fw.restart.later": "I will do this later",
  "fw.restart.helpNext": "That did not help",
  "fw.restart.helpOut":
    "Leave both earbuds out of the case for half a minute, close together. Then connect again.",
  "fw.paused.sent": "{name} was sent to your earbuds",
  "fw.paused.sentBody": "Connect again to see whether the update worked.",
  "fw.paused.help": "Show details",
  "fw.paused.failedBody": "{name} is not installed. You can go on from here.",

  // Receipt
  "fw.receipt.finished": "Update finished",
  "fw.receipt.confirmed": "Your earbuds run {name}.",
  "fw.receipt.changed": "Your earbuds report a new version: {version}.",
  "fw.receipt.back": "Your earbuds are back",
  "fw.receipt.sameNumber":
    "{name} was sent. Your earbuds show the same version number before and after it. So the number alone cannot confirm it.",
  "fw.receipt.listen": "Listen for the new chimes. They tell you that it worked.",
  "fw.receipt.compare":
    "To be sure, press “Check” below. Studio then compares what is stored on the earbuds with the versions it knows.",
  "fw.receipt.unread":
    "{name} was sent. Studio has no version number to compare. So it cannot confirm the update.",
  "fw.receipt.old": "The old version still runs",
  "fw.receipt.oldBody":
    "{name} was sent, but your earbuds still report {version}. They work as before, and you can try again.",
  "fw.receipt.other": "Your earbuds report another version",
  "fw.receipt.otherBody":
    "Studio expected {name}, but your earbuds report {version}. Check that these are the earbuds you updated.",
  "fw.receipt.firmware": "Firmware",
  "fw.receipt.to": "now",
  "fw.receipt.sides": "Do left and right match?",
  "fw.receipt.sidesYes": "They match",
  "fw.receipt.sidesNo": "They differ. Install the update again.",
  "fw.receipt.sidesUnknown": "Could not be compared",
  "fw.receipt.check": "Check",
  "fw.receipt.name": "Name",
  "fw.receipt.nameReset": "Back to default",
  "fw.receipt.isBack": "Put back",
  "fw.receipt.settings": "Settings",
  "fw.receipt.serial": "Serial number",
  "fw.receipt.putItBack": "Put it back",
  "fw.receipt.noCopy":
    "Studio could not keep a copy of your settings, so it cannot put them back. Set them again in “Controls”.",
  "fw.receipt.tuningFile":
    "The earbud now uses the tuning in the file. Its factory tuning was not kept.",
  "fw.receipt.tester":
    "This is a test build. Tell us how it went, good or bad: what works, what does not, and which phone you use.",
  "fw.receipt.putBack": "Put my name and settings back",
  "fw.receipt.putNameBack": "Put my name back",
  "fw.receipt.putSettingsBack": "Put my settings back",
  "fw.receipt.keep": "Keep the defaults",

  // One earbud after the other
  "fw.second.title": "One earbud is done",
  "fw.second.leftBody": "The right earbud has {name}. The left one needs the same version now.",
  "fw.second.rightBody": "The left earbud has {name}. The right one needs the same version now.",
  "fw.second.left": "Update the left earbud",
  "fw.second.right": "Update the right earbud",
  "fw.second.otherBody":
    "One earbud has {name}. The other one needs the same version now. These earbuds do not report which of the two is connected, so make sure that it is the one that still needs the update.",
  "fw.second.other": "Update the other earbud",
  "fw.second.later": "Not now",
  "fw.second.leftWaits": "The left earbud still needs the update",
  "fw.second.rightWaits": "The right earbud still needs the update",
  "fw.second.otherWaits": "The other earbud still needs the update",
  "fw.second.waitsBody":
    "One earbud got {name} on {date}. Both need the same version to work together.",
  "fw.second.cutOffLeft": "An update of the left earbud was interrupted",
  "fw.second.cutOffRight": "An update of the right earbud was interrupted",
  "fw.second.cutOffBoth": "An update of both earbuds was interrupted",
  "fw.second.cutOffOne": "An update of one earbud was interrupted",
  "fw.second.cutOffBody": "{name} was being written on {date}. The earbud may not work until that is finished.",
  "fw.second.cutOffBothBody": "{name} was being written on {date}. The earbuds may not work until that is finished.",
  "fw.second.reportedBody":
    "The earbud may not work until that is finished. Keep both earbuds out of the case and install the same version again. If you started the update in another browser or on another device, finish it there. The copy of its factory tuning is there.",
  "fw.second.chooseFile": "Choose the file {file} again to finish.",
  "fw.second.finish": "Finish the interrupted update",
  "fw.second.askedTitle": "One earbud needs a restart",

  // When it did not work
  "fw.fail.title": "The update did not finish",
  "fw.fail.stopped": "You stopped the update",
  "fw.fail.nothingWritten": "Your earbuds were not changed. They work as before.",
  "fw.fail.oldVersionRuns": "Your earbuds still work with the old version.",
  "fw.fail.partlyWritten":
    "This earbud may not work until the update is finished. Leave both out of the case, connect again and install the same version.",
  "fw.fail.halfLeft":
    "The left earbud may not work until its update is finished. Leave it out of the case, connect again and install the same version on it.",
  "fw.fail.halfRight":
    "The right earbud may not work until its update is finished. Leave it out of the case, connect again and install the same version on it.",
  "fw.fail.halfBoth":
    "Your earbuds may not work until the update is finished. Leave both out of the case, connect again and install the same version.",
  "fw.fail.updateMode":
    "Nothing was written this time. The earbud may still be waiting for an update. A few seconds in the case restart it.",
  "fw.fail.unknown":
    "Studio cannot tell whether the new version was installed. Connect again, and Studio reads the version.",
  "fw.fail.incomplete": "The update is not complete. The new version is not installed.",
  "fw.fail.oneOfTwo":
    "One of the two may already run the new version. Both need the same version to work together, so install this one again.",
  "fw.fail.askVersion": "Studio cannot tell whether the new version was installed. Your earbuds can say which version they run.",
  "fw.fail.nowReports": "Your earbuds now report {version}.",
  "fw.fail.anyway": "Update this earbud again",
  "fw.fail.otherFile": "Choose another file",
  "fw.fail.showVersion": "Show the version",
  "fw.fail.sameSide": "This is the same earbud again",
  "fw.fail.sameLeft":
    "The left earbud already has this update. Put it in the case, leave the right one out and connect again. Once the right one is connected, take the left one out again and go on.",
  "fw.fail.sameRight":
    "The right earbud already has this update. Put it in the case, leave the left one out and connect again. Once the left one is connected, take the right one out again and go on.",
  "fw.fail.sameBack": "You are connected again",
  "fw.fail.sameLeftBack":
    "If the left earbud was in the case and the right one was out, take the left one out again now. Then continue with the right one.",
  "fw.fail.sameRightBack":
    "If the right earbud was in the case and the left one was out, take the right one out again now. Then continue with the left one.",
} as const;
