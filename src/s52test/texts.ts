/**
 * Every text of the S52 test. English only: the page is for a few volunteers and goes away
 * again, so it has no place in the texts that people translate.
 */
import type { CheckId, ChimesBlock, Note } from "./inspect";
import type { Side } from "./files";

export const NORMAL_ADDRESS = "https://studio.airpodsreplicas.com/";

export const TEXT = {
  banner: {
    title: "Test version for S52 volunteers",
    body: "This address is only for people who help to test a fix for one model: AirPods Pro 2 V5.2 TB with firmware S52. Everybody else, please use the normal address:",
    open: "Open the test page",
    back: "Back to the test",
  },
  title: "S52 test: iOS 27 and chimes",
  intro:
    "This page installs a test version that should make S52 earbuds pair with iOS 27 again, and then puts their chimes back. You go through it step by step and can stop before anything is changed.",
  step: (n: number, total: number) => `Step ${n} of ${total}`,
  state: { done: "Done", now: "Now", later: "Later" },
  steps: {
    check: "Check the earbuds",
    save: "Save a copy",
    agree: "Read this and decide",
    install: "Install the test version",
    chimes: "Put the chimes back",
    listen: "Listen for the chime",
    iphone: "Pair with the iPhone",
    report: "Send the result",
  },

  connect: {
    body: "Take both earbuds out of the case, keep them next to this device and connect them here.",
    again: "Connect the earbuds again. The page then asks them what is already done and goes on from there.",
    wrongModel:
      "The connected earbuds are not S52. This test is only for AirPods Pro 2 V5.2 TB with firmware S52. Please use the normal address for these.",
  },

  check: {
    before: "The page asks both earbuds about their firmware, memory, chimes and battery. It only reads. Nothing is changed.",
    time: "This takes up to two minutes. Keep both earbuds out of the case and close to this device.",
    start: "Check the earbuds",
    again: "Check again",
    files: "Getting the files for the test…",
    running: (bud: 1 | 2) => `Asking earbud ${bud} of 2…`,
    bad: "The test version can’t be installed right now",
    unchanged: "Nothing was changed on your earbuds. They work as before.",
    onlyRead: "This check has only read. It changed nothing.",
    sendWhy: "You can also stop here. Please send us the result in that case, so we can see what is in the way.",
    title: {
      model: "Both are S52 earbuds with the memory layout we know",
      sides: "It is clear which earbud is left and which is right",
      version: "Both run a version the test was made for (.29 or .128)",
      state: "No other update is waiting on them",
      space: "The space for the update is where we expect it",
      sounds: "The chimes are the ones we have a copy of",
      battery: "Both earbuds have at least 50% battery",
      case: "Both earbuds are out of the case",
      link: "The connection is good enough for an update",
    } satisfies Record<CheckId, string>,
    help: {
      model: "Something about the model or its memory is different from what we know. An update could break these earbuds.",
      sides: "Left and right need different files, so there is no guessing here. Put both in the case, take them out again and check again.",
      version: "The earbuds run another version. We don’t know whether the test version fits.",
      state: "An earbud has a note about an update that we don’t know, or did not answer when it was asked for it. We don’t know what it would do with another update.",
      space: "The earbuds would put the update in another place than expected. It could overwrite something important.",
      sounds: "These earbuds have a set of chimes that we don’t know. The test erases the chimes, and we could not bring these back.",
      battery: "Charge both earbuds in the case, then check again.",
      case: "Take both earbuds out of the case, then check again.",
      link: "An iPhone or iPad loses the connection during updates. Use a computer with Chrome or Edge, or an Android phone.",
    } satisfies Record<CheckId, string>,
    /** Instead of the help for `state`, when the note is one of these. */
    note: {
      copied:
        "An earbud has a complete update that is not from this test. It may install that by itself the next time it restarts. Please don’t start another update until you have an answer from us.",
      failed:
        "An earbud says that an update from another app failed. It still runs its old version. Please don’t start another update until you have an answer from us.",
      chimesBack:
        "An earbud says that an app has put its chimes back, but they are not all there. We don’t know how that happened, so this page leaves the earbuds as they are.",
    } satisfies Partial<Record<Note, string>>,
  },

  found: {
    begun: "An earlier try to install the test version was cut off. The chimes are partly erased already. Installing again goes on from there.",
    copied:
      "An earbud already has the complete test version. It may install it by itself the next time it restarts. Until it has, the chimes can’t be put back. If you go on with the installation, both get the same version.",
    failed:
      "An earbud says that installing the test version failed. It still runs its old version, and its chimes can’t be put back as long as it says so. You can try once more. If it fails again, please leave the earbuds as they are and send us the result.",
    one: "Only one earbud runs the test version so far. Both need the same version, so it is installed again on both.",
    missing: "The chimes on these earbuds are not complete.",
    version: (side: Side, version: string, test: boolean) =>
      `${side === "left" ? "Left" : "Right"}: ${version}${test ? ", test version" : ""}`,
    sounds: { present: "chimes there", missing: "chimes missing", damaged: "chimes damaged", other: "unknown chimes" },
    battery: (level: number | null) => (level === null ? "battery unknown" : `battery ${level}%`),
  },

  save: {
    why: "Before anything is erased, keep a copy of the memory with the chimes as it is now. Reading takes a few minutes. It changes nothing.",
    start: "Read both earbuds",
    running: "Reading the chimes of both earbuds…",
    notNeeded:
      "You need no copy of the chimes: both earbuds have exactly the maker’s chimes, and this page has the same file to put them back.",
    ready: "Two files are ready, one for each earbud. Save both and look in your downloads folder whether they are there.",
    file: { left: "Save the left file", right: "Save the right file" },
    tick: "I have both files.",
    dump: "Do you have a copy of the whole 2 MB memory of both earbuds?",
    dumpWhy:
      "You can go on without it. It is the best help we have if something goes wrong, because it also holds the start-up program, which is in none of our files. Keep it to yourself: it contains the serial number of your earbuds.",
    dumpYes: "Yes, of both",
    dumpNo: "No",
    dumpOpen: "Open the memory reader",
    dumpHow:
      "The memory reader reads one earbud at a time. Leave the right one in the case, connect the left one, choose “The whole 2 MB memory” and save the file. Then do the same with the right one alone. Both files get the same name, so rename them. After that, take both earbuds out and come back to this page.",
    next: "Next",
  },

  agree: {
    intro: "Please read all of this. Go on only if you can live with the worst case.",
    no: "A no is fine too, and you don’t have to explain it. Just close this page. Your earbuds stay as they are now.",
    noBegun:
      "You don’t have to go on, and you don’t have to explain it. Just close this page. The chimes that are erased stay away until you come back.",
    points: [
      "Nobody has installed this on real S52 earbuds yet. You may be the first.",
      "In the worst case an earbud no longer starts. We can’t repair that, and nobody else we know can.",
      "The installation erases the chimes. Without the step after it, your earbuds stay silent when they connect, when the battery is low and in the case.",
      "All settings of the earbuds go back to their defaults, and the name can change.",
      "Earbuds with version .29 show .128 afterwards. There is no way back to .29.",
      "It takes 15 to 30 minutes. Keep the page open, both earbuds out of the case and close to this device.",
    ],
    ticks: [
      { id: "worst", text: "I understand that nobody has tried this on real S52 earbuds and that it can break mine for good." },
      { id: "chimes", text: "I will do the step for the chimes afterwards. I know that they are gone without it." },
      { id: "ready", text: "Both earbuds are out of the case, and I can leave this page open until the end." },
    ],
    install: "Install the test version",
    continue: "Go on with the installation",
    instead: "Or stop here and only put the chimes back",
    insteadWhy: "Your earbuds keep the version they have now. You can install the test version later.",
  },

  install: {
    settings: "Saving your settings…",
    checking: "Looking at both earbuds once more…",
    keep: "Keep this page open. Leave both earbuds out of the case, close to this device, and don’t play anything.",
    stop: "Stop",
    stopAsk: "Stop the installation? The chimes are partly erased by now. You can go on later or put them back.",
    stopAskCopied:
      "Stop the installation? An earbud already has the complete test version. It may install it by itself the next time it restarts. Until it has, the chimes can’t be put back. You can go on later.",
    stopYes: "Yes, stop",
    stopNo: "Keep going",
    stopping: "Stopping…",
    sending: "Both earbuds have a correct copy. Telling them to install it…",
    restarting: "The earbuds install the test version now and restart. That takes about a minute. Leave them out of the case.",
    restartedConnect: "Then connect them again. The page checks what each earbud runs now.",
    reading: "The earbuds are back. Checking what they run now…",
    notInstalled: "The earbuds still run their old version. The test version was not installed.",
  },

  chimes: {
    after: "Both earbuds run the test version. Now the chimes come back.",
    alone: "This writes the maker’s own chimes to both earbuds and compares every part. It does not touch the firmware or the settings.",
    warn: "Nobody has done this on real S52 earbuds yet. If it stops halfway, the earbuds stay silent and you can start it again.",
    start: "Put the chimes back",
    orInstall: "Or install the test version now",
    orInstallWhy: "It would erase the chimes again anyway. You put them back right after it.",
    done: "Both earbuds have all their chimes again. Their own checksum matches the maker’s file.",
    state: "The earbuds report a different state than expected after the update. The chimes can still be written. Please mention it in your report.",
    blocked: "Both earbuds run the test version, but the chimes can’t be put back right now.",
    /** What is in the way, and what to do. With the last ones nothing safe is known. */
    help: {
      case: "Take both earbuds out of the case, then check again.",
      battery: "This needs at least 20% battery in both earbuds. Charge them in the case, then check again.",
      copied:
        "An earbud still says that it has an update to install, although it runs the test version already. It may install the same version once more the next time it restarts. Put both in the case, close it, wait 10 seconds, take them out and connect them again.",
      failed: "An earbud says that the installation failed, although it runs the test version. We don’t know why, so this page writes nothing to it.",
      chimesBack: "An earbud says that an app has put its chimes back, but they are not all there. We don’t know why, so this page writes nothing to it.",
      unknown: "An earbud has a note about an update that we don’t know, or did not answer when it was asked for it. This page writes nothing to it as long as that is so.",
      chimes: "The earbuds have a set of chimes that we don’t know. This page does not write over them.",
      board: "The earbuds answer differently than before. Put both in the case, take them out again and connect them.",
    } satisfies Record<ChimesBlock, string>,
    meanwhile:
      "Music and calls work without the chimes. You can already try to pair the earbuds with iOS 27 and tell us in the report how that went.",
    send: "If this does not change, please send us the result.",
    dont: "Please don’t install anything on these earbuds until you have an answer from us, not with another app either.",
  },

  listen: {
    steps: [
      "Put both earbuds in the case and close it.",
      "Wait 10 seconds.",
      "Take them out, put them in your ears and wait until they connect to your phone.",
    ],
    ask: "Do you hear the chime?",
    both: "Yes, in both ears",
    one: "Only in one ear",
    none: "No",
  },

  iphone: {
    steps: [
      "On the iPhone, open Settings, Bluetooth, tap the (i) next to the earbuds and choose Forget This Device.",
      "Put both earbuds in the case, leave it open and hold the button on the case until the light blinks white.",
      "Hold the case next to the iPhone and pair them again.",
    ],
    ask: "Do they pair and play sound with the iPhone?",
    yes: "Yes",
    no: "No, they still don’t",
    skip: "I have no iPhone with iOS 27",
  },

  report: {
    body: "Please send the result, also when everything works. It tells us whether other S52 owners can use this.",
    what: "This adds the versions, the memory layout, your answers and how long each step took to what every report from Studio contains. Serial numbers and addresses are left out.",
    send: "Send the result",
    sent: (id: string) => `Thank you. Your report has arrived. Its number is ${id}.`,
    again: "Send it again",
    change: "Change my answers",
    notInstalled: "test version not installed",
    description: (chime: string, iphone: string) => `S52 test. Chime: ${chime}. iPhone: ${iphone}.`,
    more: "Try the test version for iOS 27 too",
    moreWhy: "That is the rest of the test. It erases the chimes, and you put them back once more.",
    over: "Start over",
    overWhy: "To do the test again from the start. This only clears the answers on this page.",
    overDone:
      "To answer the questions again. This only clears the answers on this page. The test version stays on these earbuds, and the page does not install it a second time.",
    unanswered: "not answered",
  },

  failed: {
    check: "The check did not finish",
    copy: "The copy is not complete",
    install: "The installation stopped",
    sounds: "The chimes are not complete yet",
    nothingLost: "Nothing on the earbuds was changed.",
    goOn: "Check the earbuds again. The page finds out what is done and goes on from there.",
    report: "Report this",
  },

  error: {
    offline: "The files for the test did not arrive. Check your internet connection and try again.",
    wrongFile: (name: string) => `The file ${name} is not the one this test was made for. Nothing was installed.`,
    copyDiffers: "The copy is not the same as what is on the earbuds. Read them once more.",
    outside:
      "The page has stopped the installation by itself. The next command would have changed memory outside of the space for the update, so it was not sent. Please send us the result.",
    changed: "The earbuds answer differently than before. Nothing was installed. Check them again.",
    busy: "Studio is still reading from the earbuds. Wait a moment and try again.",
    noPeer: "One earbud does not answer. Take both out of the case, hold them close together and try again.",
    stopped: "You stopped it.",
  },
} as const;
