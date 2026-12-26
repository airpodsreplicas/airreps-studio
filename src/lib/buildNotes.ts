import { S865_ULTRA_V170_BUILD } from "./models";

/**
 * What every build changes, in full, by its id in the catalog. It is a lot of text and only
 * Firmware and Help show it, so it is not part of the catalog that everyone waits for.
 */
export interface BuildNotes {
  notes: string;
  features: string[];
  /** Grouped "What's new" list shown under the card. */
  releaseNotes?: { title: string; items: string[] }[];
}

const BUILD_NOTES: Record<string, BuildNotes> = {
  "s62-62.15-icloud-beta": {
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, Flash L2CAP InfoReq/InfoRsp wrapper, RFC 5297 AES-SIV, dual-bud AWS-MCE key sync, and BLE RPA rotation) plus 10 padded 48 kHz AirPods chimes and \"AirPods\" default name fix on AirPods 4 V2 TB (S62 / AB1563E). Host & static verified; flash at your own discretion or use the zero-code-edit Chimes Pack below.",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods 4 V2 TB (S62 / AB1563E) dual L+R",
      "Dual-bud AWS-MCE key sync",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
    ],
  },
  "s65-65.6-icloud-beta": {
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, Flash L2CAP InfoReq/InfoRsp wrapper, RFC 5297 AES-SIV, dual-bud AWS-MCE key sync, and BLE RPA rotation) plus 10 padded 48 kHz AirPods chimes and \"AirPods\" default name fix on AirPods 4 V2 TB (S65 / AB1562E). Host & static verified; flash at your own discretion or use the zero-code-edit Chimes Pack below.",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods 4 V2 TB (S65 / AB1562E) dual L+R",
      "Dual-bud AWS-MCE key sync",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
    ],
  },
  "s705-705.59-ultra": {
    notes:
      "ULTRA v1.7.0 for Pro 2 V5.3 TB (S705): full feature parity with Pro 3 V7 TB ULTRA v1.7.0. Quieter chimes with natural-decay Connect, Disconnect and Transparency tails (no cutoffs), AirPods-style volume swipe ticks, stem swipes that no longer jump to about 75 % on an iPhone connected through iCloud, a working Forget This Device, pairing that can start on a Mac, and several smaller fixes. Stock Pro 2 V5.3 TB DSP and ANC calibration remain bit-identical to official 705.59. Flashing resets the earbuds' name and settings to defaults; pairing stays. v1.5.0 stays in the catalog if you want to go back.",
    features: [
      "Apple iCloud Connect (MagicPairing)",
      "Pro 2 V5.3 TB (S705) native",
      "Quieter chimes & uncut tails",
      "AirPods-style volume swipe ticks",
      "Stem swipe volume fix for iCloud-connected iPhones",
      "Forget This Device works",
      "Pairing can start on a Mac",
      "Popup defaults ON",
    ],
    releaseNotes: [
      {
        title: "Sound",
        items: [
          "Connect, Disconnect and Transparency chimes now ring out naturally instead of being cut short.",
          "Quieter chimes that sound like the real AirPods ones: connect, disconnect, noise control, low battery, volume clicks, Find My and the other prompts (~9 dB quieter on average than v1.5.0).",
          "Volume swipe ticks that sound like real AirPods: swiping up and down now plays the same soft tick, with a slightly higher tick when the volume is already at max and a slightly lower one at min.",
          "Stock Pro 2 V5.3 TB DSP and ANC calibration remain 100% bit-identical to official 705.59.",
        ],
      },
      {
        title: "Volume",
        items: [
          "Stem swipes no longer jump to about 75 % on an iPhone that is connected through iCloud (paired on another of your Apple devices). A swipe now steps from the phone's current volume. The earbuds remember one such Apple device at a time, and the first swipe right after the earbuds restart can still jump until you change the volume on the phone.",
          "Intel Macs: when you connect the earbuds from the Mac's Bluetooth menu, the volume slider should now change the volume instead of acting like an on/off switch. If the earbuds reconnect on their own, connect them again from the Mac. Not confirmed: nobody has tested this on a real Intel Mac yet, and part of the problem may be on the Mac's side. Apple TV is not covered.",
          "Volume on Apple Silicon Macs, Android, Windows and normally paired iPhones works as before.",
        ],
      },
      {
        title: "Pairing & Identity",
        items: [
          "Forget This Device now gives the earbuds a fresh identity, so you can set them up again cleanly. Do it with both earbuds out of the case.",
          "iCloud pairing that starts on a Mac now completes when the Mac sends the pairing data in separate steps.",
          "After you re-pair with the case button, the earbuds use the new pairing key instead of an old cached one.",
          "Earbuds whose iPhone About page showed \"unknown\" for model and serial can now report them, on units that still have both stored and have Apple mode on (the iPhone identity check under Device shows both). Not confirmed: this has not been tested on an affected pair yet.",
          "Live Translation works on a Pro 2 V5.3 TB once Apple mode is on, confirmed by an owner. If your iPhone shows \"unknown\", open Device and run the iPhone identity check: it can switch Apple mode on without flashing.",
          "Stock AACP capability packet kept intact (0x24 & 0x25 enabled, standard HFP/SCO mic transport preserved for Live Translation), popup unlocked and defaults ON, and default name fixed to \"AirPods Pro\".",
        ],
      },
      {
        title: "Other fixes",
        items: [
          "Fixed a memory leak that built up while one earbud was in the case or out of range.",
          "Two leftover factory test commands that pointed at replaced code are now safely disabled.",
        ],
      },
      {
        title: "Install",
        items: [
          "Installs on both buds in one go with SHA-256 checks on each bud, then commits and reboots into V310.1.705.59.ULTRA.v1.7.0.",
          "Flashing resets the earbuds' name and settings to defaults. Pairing and iCloud keys stay. Rename the earbuds afterwards if you want.",
          "You can go back to v1.5.0 from this catalog at any time; the same name and settings reset applies.",
          "Targets S705 (AirPods Pro 2 V5.3 TB) only — Studio blocks flashing onto Pro 3 V7 TB (S865) and vice versa.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v180t9-tester": {
    notes:
      "Test build of the next ULTRA, and the candidate for the final v1.8.0: if it holds up, the final version gets exactly this code. It is Test 5, which runs on the earbuds of two owners, plus two fixes for people who have two devices connected. Nobody has run it on real earbuds yet. When you press play on your iPhone while another device plays, the sound should come at once. And a Mac should no longer go on with its old music after a short sound of its own. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. It replaces Test 5. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.8.0 Test 5",
      "Pressing play brings the sound at once, also while another device plays (untested)",
      "A Mac no longer goes on with its old music after a short sound (untested)",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Press play on a device that waits: when a PC or Mac had taken over the sound and you pressed play on the iPhone again, the iPhone could stay silent until about 10 seconds after the other device had stopped. The official firmware does the same. Now the iPhone should get the sound at once, and the other device pauses.",
          "Old music stays quiet: when the iPhone had paused the music of a Mac and the Mac then made a longer sound of its own, the Mac went on with its old music and kept the sound. The official firmware does this too. Now the iPhone should get the sound back. What it costs: the Mac's old music doesn't start again by itself later either, so press play there.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
          "One measurement for the log is gone: the earbuds no longer report how they sit in the ear.",
        ],
      },
      {
        title: "From Test 5, confirmed by owners",
        items: [
          "The earbuds follow the volume of an Apple TV and remember it. While they don't know it yet, also after a night in the case, an Apple TV starts at about half.",
          "On the iPhone, Messages, Voice Memos and Notes record from the first second, in call quality. On a Mac, Voice Memos and Notes do too, once you have forgotten the earbuds there and paired them again. If dictation on the iPhone's keyboard writes nothing, forget the earbuds on the iPhone and pair them again too. Messages on a Mac still doesn't record.",
          "Apple mode switches itself on once if that is why the iPhone shows no model or serial number, and Conversation Awareness stays in step between Studio and the iPhone.",
        ],
      },
      {
        title: "What stays as it is",
        items: [
          "A sound on a second device still pauses your music for a moment. The test build that lets short sounds wait is still in the list for that, but it won't be part of the final v1.8.0.",
          "Some apps never tell the earbuds that they are playing. Then the other device is not paused, and pressing play may not bring the sound back.",
        ],
      },
      {
        title: "Three devices at once",
        items: [
          "The earbuds hold three devices at the same time. When a fourth one connects, they disconnect another, often the Apple TV. It is the same with the official firmware. If a device keeps dropping out, turn off Bluetooth on one of the others, for example on an Apple Watch.",
        ],
      },
      {
        title: "Not supported by these earbuds",
        items: [
          "Personalized Volume and Pause Media When Falling Asleep (the iPhone's switches turn themselves off again), the Ear Tip Fit Test and the Hearing Test. It is the same with the official firmware, so there is no need to report them.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T9 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "Keep Studio connected for the next four checks, then press Send your result. The log comes with it.",
          "Play something on the iPhone, then on a PC or Mac. The iPhone pauses. Now press play on the iPhone while the other one still plays. Does its sound come at once, and does the other device pause?",
          "The same the other way round.",
          "Music on the Mac, then start music on the iPhone. Then let the Mac play something short, for about 3 seconds. Does the iPhone go on afterwards, and does the Mac's old music stay quiet?",
          "Start something on both in turn, five times quickly. Then a call on the device that waits. The ringing and the call must be there at once.",
          "Apple TV, if you have one: does the volume follow and stay, as with Test 5?",
          "With only one device: do music, calls, noise cancelling and swipes work as before for a whole day?",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, the music jumps to the other device by itself, it stays silent although the phone plays, a call comes late or loses the microphone, or a device no longer connects.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v180t8-tester": {
    notes:
      "Test build only for people whose iPhone doesn't recognise their nods. If nodding works for you, take Test 9 instead. It is Test 5, which runs on the earbuds of two owners, plus a correction for nods and shakes that you switch on and set in Studio. Until you do, everything is as in Test 5. It does not have the two fixes of Test 9 for two devices at once, and it is not a candidate for the final v1.8.0. Nobody has run it on real earbuds yet. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash v1.8.0 Test 9, ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.8.0 Test 5",
      "Lets you correct nods that your iPhone doesn't recognise (untested)",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "On some pairs a straight nod is not recognised, but a slanted one is, and each earbud needs a different slant. This build can turn the head movement that the earbuds send to the iPhone, so that a straight nod should count.",
          "Upright correction: the earbuds work out for themselves how they sit, also when you turn the stem forward. You set nothing.",
          "An angle for each earbud, from -60 to +60 degrees in steps of 5. It is the direction in which a nod works today: with a clock in front of your face, 12:30 to 6:30 is +15, and 10:30 to 4:30 is -45.",
          "Everything is off until you switch it on in Studio, under Device, Advanced Lab, Head gestures test. The earbuds forget it in the case. Studio remembers it and sends it again when they connect.",
        ],
      },
      {
        title: "What nobody knows yet",
        items: [
          "How the iPhone reads the movement. If the upright correction fixes one earbud but not the other, the angle is the better way.",
          "Whether plus and minus are the right way round. If an angle makes it worse, try the same number with the other sign once.",
        ],
      },
      {
        title: "From Test 5, confirmed by owners",
        items: [
          "The earbuds follow the volume of an Apple TV and remember it. While they don't know it yet, also after a night in the case, an Apple TV starts at about half.",
          "On the iPhone, Messages, Voice Memos and Notes record from the first second, in call quality. If dictation on the iPhone's keyboard writes nothing, forget the earbuds on the iPhone and pair them again.",
          "Apple mode switches itself on once if that is why the iPhone shows no model or serial number, and an iPhone and a Mac can connect at the same moment.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T8 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "Test one earbud at a time and leave the other in the case. On the iPhone, open Head Gestures in the settings of the earbuds, or let someone call you. In Studio, open Device, Advanced Lab.",
          "First the upright correction: switch it on, then nod and shake ten times each, straight and gently. Then the same with the stem turned forward.",
          "Change to the other earbud, press Send again, and do the same. If both work now, you are done.",
          "If not, switch the upright correction off and set the angles. Good values to start with are +15 on the right and -35 on the left. Then try 10 degrees more and 10 less.",
          "At the end press Ask the earbuds, then Send your result. Say what worked on which side: how many of ten nods and of ten shakes. The log comes with it.",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, head gestures get worse and stay so after Everything off, a call loses the microphone, or a device no longer connects.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v180t5-tester": {
    notes:
      "Test build of the next ULTRA: v1.8.0 Test 4, which runs on the earbuds of two owners, plus one change. The earbuds now remember the volume of an Apple TV. One owner tried it: the volume no longer jumps to about 85 % by itself, and swipes reach every level. Everything else is as in Test 4. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.8.0 Test 4",
      "Keeps the volume of an Apple TV",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Apple TV: with Test 4 the volume went back to about 85 % whenever the sound stopped and started again, for example in a game, and swipes only moved between 80 and 95 %. The earbuds had no stored volume for an Apple TV that pairs through iCloud, so they took a fixed one each time. Now they remember the last one. While they don't know it yet, also after a night in the case, an Apple TV starts at about half.",
          "For the log only: when a fourth device connects, the earbuds report which one they disconnect for it. That helps us when something keeps dropping out.",
          "From Test 4: on the iPhone, Messages, Voice Memos and Notes record from the first second, in call quality. On a Mac, forget the earbuds in the Bluetooth settings and pair them again: after that, Voice Memos and Notes record too. Messages on a Mac still doesn't. The same on the iPhone if dictation on the keyboard writes nothing: forget the earbuds there and pair them again.",
          "From Test 1: Apple mode switches itself on once if that is why the iPhone shows no model or serial number, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone.",
        ],
      },
      {
        title: "What one owner found",
        items: [
          "Apple TV: no loud moment at the start any more, the volume stayed for 30 minutes of a pinball game, and swipes cover the whole range.",
          "With one earbud in the case, the other one plays on as loud as before.",
        ],
      },
      {
        title: "Three devices at once",
        items: [
          "The earbuds hold three devices at the same time. When a fourth one connects, they disconnect another, often the Apple TV. It is the same with the official firmware. If a device keeps dropping out, turn off Bluetooth on one of the others, for example on an Apple Watch.",
        ],
      },
      {
        title: "Not supported by these earbuds",
        items: [
          "Personalized Volume and Pause Media When Falling Asleep (the iPhone's switches turn themselves off again), the Ear Tip Fit Test and the Hearing Test. It is the same with the official firmware, so there is no need to report them.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T5 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "Apple TV: turn its volume down first, then play something. Is there still a loud moment at the start?",
          "Set about 40 % and play a game or something with many short sounds for 20 minutes. Does the volume stay?",
          "Swipe down six times, then up again. Does each swipe change the volume a little, also below 80 % and up to 100 %?",
          "Take both earbuds out and put them back in, without the case. Is the volume the same?",
          "While the Apple TV plays, put one earbud into the case, and another time the other one. Does the sound stay in your ear, as loud as before?",
          "iPhone, iPad and Mac: is the volume as before?",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, the Apple TV goes silent, a call loses the microphone, or a device no longer connects.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v180t6-tester": {
    notes:
      "Test build of the next ULTRA: v1.8.0 Test 5, which runs on the earbuds of two owners, plus one change. A short sound on a second device, such as a message on the Mac, should no longer pause the music on your iPhone. For that, every sound from another device waits up to about 1.8 seconds while music plays. It runs on the earbuds of two owners. One has tried it with an iPhone and a Windows PC: a video on the PC gets the sound after 1 to 2 seconds, the iPhone pauses, and about 10 seconds after the PC is paused it goes on by itself. If you start something on the iPhone before that, it stays silent. The other owner tried short sounds from a Mac: most no longer pause the iPhone, but in 1 or 2 of 10 cases there is a short gap, and after a longer sound the Mac can go on with its own music. That is why this change will not be part of the final v1.8.0. Test 9 is newer and has two fixes this one doesn't have, but it doesn't let short sounds wait. If you don't need that, take Test 9 instead. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash v1.8.0 Test 9, ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.8.0 Test 5",
      "Music mostly plays on when another device makes a short sound",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "When music plays from one device and a sound starts on another, the earbuds used to switch at once and pause your music. Now the new sound waits up to about 1.8 seconds. If it is over by then, like a system sound, your music just plays on.",
          "It will most likely not help with Telegram and other apps that keep their sound open for some seconds after it has ended. The earbuds were meant to recognise that silence, but the first log from real earbuds shows that they can't. Your music then still pauses, just 1.8 seconds later than today.",
          "Calls and Siri don't wait. They switch at once, as before.",
          "For the log only: after each wait the earbuds report how it ended, without a name or address.",
        ],
      },
      {
        title: "What it costs",
        items: [
          "A short notification on the other device is not heard in the earbuds while your music plays.",
          "When you start a video on the other device on purpose, its sound comes about 1.8 seconds later.",
        ],
      },
      {
        title: "From Test 5",
        items: [
          "The earbuds follow the volume of an Apple TV and remember it. While they don't know it yet, also after a night in the case, an Apple TV starts at about half.",
          "On the iPhone, Messages, Voice Memos and Notes record from the first second, in call quality. On a Mac, Voice Memos and Notes do too, once you have forgotten the earbuds there and paired them again. If dictation on the iPhone's keyboard writes nothing, forget the earbuds on the iPhone and pair them again too.",
          "Apple mode switches itself on once if that is why the iPhone shows no model or serial number, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T6 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "Keep Studio connected for the first four checks, then press Send your result. The log comes with it.",
          "Music on the iPhone, then one Telegram message on the Mac. Does the music play on, or does it pause?",
          "The same with a short system sound of the Mac.",
          "Music on the iPhone, then start a video on the Mac. Does its sound come after about two seconds? When you stop the video, does the iPhone go on by itself?",
          "Three notifications quickly one after the other. Is the music still there at the end?",
          "Music on the Mac, then a call on the iPhone. The ringing and the call must be there at once.",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, the music stays silent although the phone plays, or a call comes late.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v180t4-tester": {
    notes:
      "Test build of the next ULTRA: v1.8.0 Test 2 plus two changes. It runs on the earbuds of two owners. On the iPhone, Messages, Voice Memos and Notes record from the first second, in call quality. The volume control of an Apple TV works, but the volume jumps to about 85 % again and again. Test 5 fixed that for one owner. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.8.0 Test 2",
      "Volume control on an Apple TV (works, but jumps to about 85 %)",
      "Recording in Voice Memos, Notes and Messages on the iPhone",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Apple TV: in Apple mode the earbuds play an Apple TV at full volume and expect it to lower the sound itself, which it doesn't. An Apple TV 4K (3rd generation) introduces itself differently than we thought, so Test 2 didn't recognise it. This build does, and follows its volume. It can only make the sound quieter, never louder. iPhone, iPad and Mac behave as before.",
          "Recording: the earbuds told the iPhone that they have Apple's high-quality microphone, and then didn't answer when it asked for it. Messages waited 5 seconds, and Voice Memos recorded nothing. They no longer promise it, so both record at once, in call quality.",
          "From Test 2: the iPhone gets head movement 25 times a second instead of 10, but only while it asks for it. This has not made nodding reliable.",
          "From Test 1: Apple mode switches itself on once if that is why the iPhone shows no model or serial number, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone.",
          "For the log only: when you switch Conversation Awareness in Studio, the earbuds also report how they sit in the ear and the strongest head movement since the last time.",
        ],
      },
      {
        title: "What two owners found",
        items: [
          "It runs on the earbuds of two owners.",
          "Recording: one owner confirmed Messages, Voice Memos and Notes on the iPhone. On a Mac, forget the earbuds in the Bluetooth settings and pair them again: after that, Voice Memos and Notes record too. Messages on a Mac still doesn't. The same on the iPhone if dictation on the keyboard writes nothing: forget the earbuds there and pair them again.",
          "Apple TV: the volume follows. But a start can begin at full volume, the volume goes back to about 85 % by itself, and swipes on the earbuds only move between 80 and 95 %. If that gets too loud, don't use this build with an Apple TV.",
          "Nodding differs from pair to pair. For one owner it works, for the other a straight nod is rarely recognised. Shaking works for both. We are looking for the cause.",
        ],
      },
      {
        title: "Three devices at once",
        items: [
          "The earbuds hold three devices at the same time. When a fourth one connects, they disconnect another, often the Apple TV. It is the same with the official firmware. If a device keeps dropping out, turn off Bluetooth on one of the others, for example on an Apple Watch.",
        ],
      },
      {
        title: "Not supported by these earbuds",
        items: [
          "Personalized Volume and Pause Media When Falling Asleep (the iPhone's switches turn themselves off again), the Ear Tip Fit Test and the Hearing Test. It is the same with the official firmware, so there is no need to report them.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T4 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "Recording: record 10 seconds in Voice Memos and a voice message in Messages. Is your voice there from the first second? If not, forget the earbuds on the iPhone, pair them again and try once more.",
          "iPhone and Mac: is the volume as before?",
          "Noise control, volume swipes and a short call work as before.",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, a call loses the microphone, or a device no longer connects.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v180t2-tester": {
    notes:
      "Test build of the next ULTRA: v1.8.0 Test 1 plus two changes. It runs on the earbuds of two owners. The iPhone gets head movement more often, which has not made nodding reliable. The volume control for the Apple TV does not work in this one: on the one it was tried with, everything still played at full volume. Test 4 and Test 5 change that. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.8.0 Test 1",
      "Head movement sent to the iPhone more often",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Apple TV: in Apple mode the earbuds play an iPhone or Apple TV at a fixed level and expect it to lower the sound itself. The Apple TV doesn't seem to do that, so everything plays at full volume. The earbuds now follow the volume of an Apple device that says it is a TV or audio device. An Apple TV 4K (3rd generation) does not say that, so nothing changes there yet. Test 4 and Test 5 cover it. iPhone, iPad and Mac behave as before.",
          "Nodding: the iPhone recognises a nod from the head movement the earbuds send. They now send it 25 times a second instead of 10, but only while the iPhone asks for it.",
          "From Test 1: Apple mode switches itself on once if that is why the iPhone shows no model or serial number, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone.",
        ],
      },
      {
        title: "What two owners found",
        items: [
          "It runs on the earbuds of two owners.",
          "Nodding differs from pair to pair. For one owner a straight nod is never recognised and only a diagonal one works. For the other it works when sitting still and is missed now and then while walking. Shaking always works. We are working on the cause.",
          "Apple TV: the volume bar moves, but the sound stays at full volume.",
          "Voice Memos on the iPhone records nothing from the earbuds, and Messages only after 5 seconds. Calls are fine. The owner sees the same with the official firmware. Test 4 changed it on the iPhone.",
        ],
      },
      {
        title: "Not supported by these earbuds",
        items: [
          "Personalized Volume and Pause Media When Falling Asleep (the iPhone's switches turn themselves off again), the Ear Tip Fit Test and the Hearing Test. It is the same with the official firmware, so there is no need to report them.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T2 in Studio after the update.",
          "iPhone: is music as loud as before, and does the volume follow?",
          "Nodding: with Head Gestures on, how many of ten nods and ten shakes are recognised? Try it looking straight ahead and looking down.",
          "Noise control, volume swipes and a short call work as before.",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, a switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v180t1-tester": {
    notes:
      "Test build of the next ULTRA: v1.7 Test 1, which works on one real pair, plus two changes. Earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, and an iPhone and a Mac can connect at the same moment. Sounds, noise cancelling and volume are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash v1.7 Test 1, ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.7 Test 1",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "From v1.7 Test 1: Conversation Awareness stays in step between Studio and the iPhone. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
        ],
      },
      {
        title: "What one owner found",
        items: [
          "It runs on one real pair, on both earbuds, and a Conversation Awareness change made on the iPhone reached Studio.",
          "Not supported by these earbuds, with any firmware we know: Personalized Volume and Pause Media When Falling Asleep (the iPhone's switches turn themselves off again), the Ear Tip Fit Test and the Hearing Test. The iPhone may show them, but the earbuds don't answer.",
          "Nodding to accept a call works for that owner when sitting still, but is often missed while walking. On an Apple TV the sound is always at full volume.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T1 in Studio after the update.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
          "Conversation Awareness still follows on both sides.",
          "Music, noise control, volume swipes and a short call work as before.",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, a switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v17t1-tester": {
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. One thing is new: when you switch Conversation Awareness in Studio, the earbuds tell the iPhone, and when you switch it on the iPhone, they tell Studio. Sounds, noise cancelling and volume are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.7.0",
      "Conversation Awareness stays in step between Studio and the iPhone",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Conversation Awareness has a switch in Studio and one on the iPhone. In v1.7.0 the earbuds tell neither side when the other one changes it, so one of them can show the wrong state until you reconnect. This build tells the other side right away.",
          "Works on one real pair: Studio follows the iPhone right away. The iPhone gets changes from Studio too, but if its earbud controls are already open in Control Center, the button only shows them after you close and reopen them.",
          "Known limits: a change made at the very moment the earbuds hand over from one to the other isn't reported to the iPhone, and two Apple devices that are connected at once don't hear about each other's changes.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.7T1 in Studio after the update.",
          "Switch Conversation Awareness in Studio, then open the earbud controls in the iPhone's Control Center. Does the button show the right state?",
          "Keep the Controls page open in Studio and switch it on the iPhone. Does Studio follow by itself?",
          "Put one earbud in the case, wait ten seconds and try both again. Then the same with the other earbud.",
          "Music, noise control, volume swipes and a short call work as before.",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, the switch flips by itself, or the iPhone no longer connects.",
        ],
      },
    ],
  },
  "s705-705.59-ultra-v150": {
    notes:
      "The previous ULTRA release for Pro 2 V5.3 TB (S705), kept so you can go back from v1.7.0. Built from official 705.59 with Apple iCloud Connect (MagicPairing CID 0x0030 with AES-SIV key ratcheting, L/R bud AWS key sync, and BLE RPA rotation), stock Pro 2 ANC/acoustic drivers untouched, 14 padded 48 kHz AirPods Pro chimes, directional up/down volume clicks, \"AirPods Pro\" default name, and popup default ON. Flashing resets the earbuds' name and settings to defaults; pairing stays.",
    features: [
      "Apple iCloud Connect (MagicPairing)",
      "Pro 2 V5.3 TB (S705) native",
      "Padded zero-cutoff 48 kHz chimes",
      "Directional up/down volume clicks",
      "Default name fixed (AirPods Pro)",
      "Popup defaults ON",
    ],
    releaseNotes: [
      {
        title: "Apple iCloud Connect (MagicPairing)",
        items: [
          "Native Apple MagicPairing over L2CAP Fixed Channel CID 0x0030 with RFC 5297 AES-SIV, key ratcheting, and dynamic BR/EDR Link Key injection — pair once on iPhone and your Mac/iPad syncs via iCloud Keychain for seamless switching.",
          "Per-unit random MagicAccIRK & MagicAccEncKey generated locally via hardware TRNG, synced Left ↔ Right over AWS-MCE (so role handovers keep iCloud keys in sync), with BLE privacy-address (RPA) rotation.",
        ],
      },
      {
        title: "Sound",
        items: [
          "14 chimes upgraded to 48 kHz AirPods Pro tones (connect, disconnect, ANC on/off, Adaptive, Transparency, low battery, mic mute, error, Find My), with Airoha-safe leading DAC pre-roll, trailing DSP EOF padding, and smooth fade-outs so chimes never cut off early. The build lowers the non-slider chimes by 1.5 dB as one of its steps; that is not a measured difference from stock, and the finished chimes play at close to stock level (some slightly louder, some quieter).",
          "Directional stem volume clicks: +1 semitone when swiping up, -1 semitone when swiping down, with distinct max and min clicks.",
          "Stock Pro 2 V5.3 TB DSP and ANC calibration remain 100% bit-identical to official 705.59.",
        ],
      },
      {
        title: "iPhone & Identity",
        items: [
          "Stock AACP capability packet kept intact (0x24 & 0x25 enabled, standard HFP/SCO mic transport preserved for Live Translation).",
          "Default Bluetooth name fixed from \"cc ultimate\" to \"AirPods Pro\" across all 4 firmware locations, with explicit V310.1.705.59.ULTRA.v1.5.0 revision tag in both FOTA header and NVDM 0xFC06.",
          "Popup card unlocked unconditionally (0xFC04 gate bypassed so NVDM resets never lock popup off) and defaults ON while preserving the FlyCC/Studio toggle.",
        ],
      },
      {
        title: "Install",
        items: [
          "Targets S705 (AirPods Pro 2 V5.3 TB) only — Studio blocks flashing onto Pro 3 V7 TB (S865) and vice versa.",
          "Both buds are SHA-256 verified and reboot automatically into V310.1.705.59.ULTRA.v1.5.0.",
        ],
      },
    ],
  },
  "s705-705.59-official": {
    notes:
      "Untouched official FlyCC/CloudCC release for AirPods Pro 2 V5.3 TB (S705). Keep as a one-click stock revert.",
    features: [
      "Untouched FlyCC S705 build",
      "One-click stock revert",
      "SHA-256 verified",
    ],
  },
  "s865-865.10-ultra": {
    notes:
      `ULTRA v1.7.0 for Pro 3 V7 TB: quieter chimes and volume swipe ticks that sound like the real ones, stem swipes that no longer jump to about 75 % on an iPhone connected through iCloud, a working Forget This Device, pairing that can start on a Mac, and several smaller fixes. iCloud Connect, the popup and audio are the same as v1.5.0. Flashing resets the earbuds' name and settings to defaults; pairing stays. v1.5.0 stays in the catalog if you want to go back. An earlier internal test build reported the same version, so Studio identifies this one by its header SHA-256 (${S865_ULTRA_V170_BUILD.headerSha256.slice(0, 8)}…).`,
    features: [
      "Apple iCloud Connect (MagicPairing)",
      "Quieter chimes",
      "AirPods-style volume swipe ticks",
      "Stem swipe volume fix for iCloud-connected iPhones",
      "Forget This Device works",
      "Pairing can start on a Mac",
      "Popup restored & defaults ON",
      "Default name fixed (AirPods Pro)",
    ],
    releaseNotes: [
      {
        title: "Sound",
        items: [
          "Volume swipe ticks that sound like real AirPods: swiping up and down now plays the same soft tick, with a slightly higher tick when the volume is already at max and a slightly lower one at min.",
          "Quieter chimes that sound like the real AirPods ones: connect, disconnect, noise control, low battery, volume clicks, Find My and the other prompts. On average the eight main chimes measure about 9 dB quieter than in v1.5.0. Tested on real earbuds.",
          "Connect, Disconnect and Transparency chimes now ring out naturally instead of being cut short.",
          "The audio path (DSP) is identical to v1.5.0 and stock 865.10.",
        ],
      },
      {
        title: "Volume",
        items: [
          "Stem swipes no longer jump to about 75 % on an iPhone that is connected through iCloud (paired on another of your Apple devices). A swipe now steps from the phone's current volume. The earbuds remember one such Apple device at a time, and the first swipe right after the earbuds restart can still jump until you change the volume on the phone.",
          "Intel Macs: when you connect the earbuds from the Mac's Bluetooth menu, the volume slider should now change the volume instead of acting like an on/off switch. If the earbuds reconnect on their own, connect them again from the Mac. Not confirmed: nobody has tested this on a real Intel Mac yet, and part of the problem may be on the Mac's side. If you have an Intel Mac, please report how it behaves. Apple TV is not covered.",
          "Volume on Apple Silicon Macs, Android, Windows and normally paired iPhones works as before. With an iPhone and a Mac connected at the same time, the Mac behaves as it already does next to a normally paired iPhone.",
        ],
      },
      {
        title: "Pairing & Identity",
        items: [
          "Forget This Device now gives the earbuds a fresh identity, so you can set them up again cleanly. Do it with both earbuds out of the case.",
          "iCloud pairing that starts on a Mac now completes when the Mac sends the pairing data in separate steps.",
          "After you re-pair with the case button, the earbuds use the new pairing key instead of an old cached one.",
          "Earbuds whose iPhone About page showed \"unknown\" for model and serial can now report them, on units that still have both stored and have Apple mode on (the iPhone identity check under Device shows both). Not confirmed: this has not been tested on an affected pair yet.",
          "iCloud Connect, the popup and the \"AirPods Pro\" default name are the same as v1.5.0. About still shows the model and serial on units that showed them before.",
        ],
      },
      {
        title: "Other fixes",
        items: [
          "Fixed a memory leak that built up while one earbud was in the case or out of range.",
          "Two leftover factory test commands that pointed at replaced code are now safely disabled.",
        ],
      },
      {
        title: "Install",
        items: [
          "Installs on both buds in one go with SHA-256 checks on each bud, then commits and reboots into V310.1.865.10.ULTRA.v1.7.0.",
          "Flashing resets the earbuds' name and settings to defaults. Pairing and iCloud keys stay. Rename the earbuds afterwards if you want.",
          "You can go back to v1.5.0 from this catalog at any time; the same name and settings reset applies.",
          "Targets S865 (AirPods Pro 3 V7 TB) only. Flashing onto another model is blocked.",
        ],
      },
    ],
  },
  "s865-865.10-ultra-v180t9-tester": {
    notes:
      "Test build of the next ULTRA, and the candidate for the final v1.8.0: if it holds up, the final version gets exactly this code. It is Test 6 plus two fixes for people who have two devices connected. Nobody has run it on these earbuds yet. The same code without the two fixes runs on the Pro 2 V5.3 TB of two owners. When you press play on your iPhone while another device plays, the sound should come at once. And a Mac should no longer go on with its old music after a short sound of its own. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. It replaces Test 6. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.7.0",
      "Pressing play brings the sound at once, also while another device plays (untested)",
      "A Mac no longer goes on with its old music after a short sound (untested)",
      "Follows and keeps the volume of an Apple TV (untested)",
      "Recording in Voice Memos and Messages on the iPhone (untested)",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
      "Conversation Awareness stays in step between Studio and the iPhone",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Press play on a device that waits: when a PC or Mac had taken over the sound and you pressed play on the iPhone again, the iPhone could stay silent until about 10 seconds after the other device had stopped. The official firmware does the same. Now the iPhone should get the sound at once, and the other device pauses.",
          "Old music stays quiet: when the iPhone had paused the music of a Mac and the Mac then made a longer sound of its own, the Mac went on with its old music and kept the sound. The official firmware does this too. Now the iPhone should get the sound back. What it costs: the Mac's old music doesn't start again by itself later either, so press play there.",
          "One measurement for the log is gone: the earbuds no longer report how they sit in the ear.",
        ],
      },
      {
        title: "From Test 6",
        items: [
          "Apple TV: in Apple mode the earbuds play an Apple TV at full volume and expect it to lower the sound itself, which it doesn't. They now follow its volume and should remember it. While they don't know it yet, also after a night in the case, an Apple TV starts at about half. This works on real Pro 2 V5.3 TB earbuds. iPhone, iPad and Mac behave as before.",
          "Recording: on the iPhone, Voice Memos and Messages should record from the first second, in call quality. On a Mac, Voice Memos and Notes should too, once you have forgotten the earbuds there and paired them again. If dictation on the iPhone's keyboard writes nothing, forget the earbuds on the iPhone and pair them again too. All of this works on real Pro 2 V5.3 TB earbuds, which have the same code. Messages on a Mac still doesn't record.",
          "Conversation Awareness: when you switch it in Studio, the earbuds tell the iPhone, and the other way round. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The iPhone gets head movement 25 times a second instead of 10, but only while it asks for it. On two pairs of Pro 2 V5.3 TB this did not make nodding reliable.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "What stays as it is",
        items: [
          "A sound on a second device still pauses your music for a moment. The test build that lets short sounds wait is still in the list for that, but it won't be part of the final v1.8.0.",
          "Some apps never tell the earbuds that they are playing. Then the other device is not paused, and pressing play may not bring the sound back.",
        ],
      },
      {
        title: "Three devices at once",
        items: [
          "The earbuds hold three devices at the same time. When a fourth one connects, they disconnect another, often the Apple TV. It is the same with the official firmware. If a device keeps dropping out, turn off Bluetooth on one of the others, for example on an Apple Watch.",
        ],
      },
      {
        title: "If the iPhone treats them as ordinary earbuds",
        items: [
          "The iPhone may still remember them from before the update. Tap Forget This Device in its Bluetooth settings, put both earbuds in the case, close the lid for 10 seconds, open it next to the unlocked iPhone and pair them again.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T9 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "Keep Studio connected for the next four checks, then press Send your result. The log comes with it.",
          "Play something on the iPhone, then on a PC or Mac. The iPhone pauses. Now press play on the iPhone while the other one still plays. Does its sound come at once, and does the other device pause?",
          "The same the other way round.",
          "Music on the Mac, then start music on the iPhone. Then let the Mac play something short, for about 3 seconds. Does the iPhone go on afterwards, and does the Mac's old music stay quiet?",
          "Start something on both in turn, five times quickly. Then a call on the device that waits. The ringing and the call must be there at once.",
          "Recording: record 10 seconds in Voice Memos and a voice message in Messages. Is your voice there from the first second?",
          "Apple TV, if you have one: set its volume low first, play something, then change the volume. Does the sound follow, and does it stay there when something new starts?",
          "With only one device: do music, calls, noise cancelling and swipes work as before for a whole day?",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, an Apple TV goes silent, the music jumps to the other device by itself, it stays silent although the phone plays, a call comes late or loses the microphone, or a device no longer connects.",
        ],
      },
    ],
  },
  "s865-865.10-ultra-v180t6-tester": {
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. Sounds and noise cancelling are the same. New: the volume should follow on an Apple TV and stay where you set it, Voice Memos and Messages should record from the first second, in call quality, earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone. Flashing resets the earbuds' name and settings to defaults; pairing stays. It replaces Test 5. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.7.0",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
      "Conversation Awareness stays in step between Studio and the iPhone",
      "Head movement sent to the iPhone more often",
      "Follows and keeps the volume of an Apple TV (untested)",
      "Recording in Voice Memos and Messages on the iPhone (untested)",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Apple TV: in Apple mode the earbuds play an Apple TV at full volume and expect it to lower the sound itself, which it doesn't. They now follow its volume, and new in Test 6, they should remember it. On a real Pro 2 V5.3 TB without that last part, the volume went back to about 85 % again and again. While the earbuds don't know the volume yet, also after a night in the case, an Apple TV starts at about half. iPhone, iPad and Mac behave as before.",
          "From Test 5, recording: the earbuds told the iPhone that they have Apple's high-quality microphone, and then didn't answer when it asked for it. They no longer promise it. On a real Pro 2 V5.3 TB, which has the same code, Messages, Voice Memos and Notes now record from the first second on the iPhone, in call quality. On a Mac, Voice Memos and Notes do too, and dictation on the iPhone's keyboard as well, once the earbuds were forgotten there and paired again. This has not been tried on these earbuds yet.",
          "For the log only: when a fourth device connects, the earbuds report which one they disconnect for it. That helps us when something keeps dropping out.",
          "For the log only: when you switch Conversation Awareness in Studio, the earbuds also report how they sit in the ear and the strongest head movement since the last time. This build changes nothing about nodding. It helps us find out why it works differently from pair to pair.",
          "From Test 3: the iPhone gets head movement 25 times a second instead of 10, but only while it asks for it. On two pairs of Pro 2 V5.3 TB this did not make nodding reliable.",
          "From Test 2, Conversation Awareness: when you switch it in Studio, the earbuds tell the iPhone, and when you switch it on the iPhone, they tell Studio. The same change works on a real Pro 2 V5.3 TB. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "Three devices at once",
        items: [
          "The earbuds hold three devices at the same time. When a fourth one connects, they disconnect another, often the Apple TV. It is the same with the official firmware. If a device keeps dropping out, turn off Bluetooth on one of the others, for example on an Apple Watch.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T6 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "iPhone and Mac: is music as loud as before, and does the volume follow?",
          "Recording: record 10 seconds in Voice Memos and a voice message in Messages. Is your voice there from the first second? If not, forget the earbuds on the iPhone, pair them again and try once more. Tell us which of the two helped, and whether a call and a WhatsApp voice message are as good as before.",
          "Apple TV: set its volume low first, play something, then change the volume. Does the sound follow, and does it stay there when something new starts? Do swipes on the earbuds change it step by step?",
          "Nodding, if you like: connect Studio and open Head Gestures on the iPhone. Wear one earbud, leave the other in the case, and sit still for 3 seconds. Nod ten times, then switch Conversation Awareness in Studio. Do the same with ten shakes. Then press Send your result and say how many counted and how you wear the earbuds.",
          "Conversation Awareness still follows on both sides, and it lowers your music when you start talking.",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
          "Noise cancelling, transparency, volume swipes and a short call work as before, without new hiss.",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, an Apple TV goes silent, a call loses the microphone, a switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  "s865-865.10-ultra-v180t7-tester": {
    notes:
      "Test build of the next ULTRA: v1.8.0 Test 6 plus one change. A short sound on a second device, such as a message on the Mac, should no longer pause the music on your iPhone. For that, every sound from another device waits up to about 1.8 seconds while music plays. Two owners of a Pro 2 V5.3 TB tried the same change. Most short sounds no longer pause the iPhone, but in 1 or 2 of 10 cases there is a short gap, and after a longer sound a Mac can go on with its own music. That is why this change will not be part of the final v1.8.0. Test 9 is newer and has two fixes this one doesn't have, but it doesn't let short sounds wait. If you don't need that, take Test 9 instead. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash v1.8.0 Test 9, ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.8.0 Test 6",
      "Music mostly plays on when another device makes a short sound",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "When music plays from one device and a sound starts on another, the earbuds used to switch at once and pause your music. Now the new sound waits up to about 1.8 seconds. If it is over by then, like a system sound, your music just plays on.",
          "It will most likely not help with Telegram and other apps that keep their sound open for some seconds after it has ended. The firmware was meant to recognise that silence, but a log from a real Pro 2 V5.3 TB with the same code shows that it can't, and it is probably the same here. Your music then still pauses, just 1.8 seconds later than today.",
          "Calls and Siri don't wait. They switch at once, as before.",
          "For the log only: after each wait the earbuds report how it ended, without a name or address.",
        ],
      },
      {
        title: "What it costs",
        items: [
          "A short notification on the other device is not heard in the earbuds while your music plays.",
          "When you start a video on the other device on purpose, its sound comes about 1.8 seconds later.",
        ],
      },
      {
        title: "From Test 6",
        items: [
          "The earbuds should follow the volume of an Apple TV and remember it. While they don't know it yet, also after a night in the case, an Apple TV starts at about half.",
          "On the iPhone, Voice Memos and Messages should record from the first second, in call quality. Both work on a real Pro 2 V5.3 TB with the same code, and nobody has told us yet how they do on these earbuds.",
          "Apple mode switches itself on once if that is why the iPhone shows no model or serial number, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T7 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "Keep Studio connected for the first four checks, then press Send your result. The log comes with it.",
          "Music on the iPhone, then one Telegram message on the Mac. Does the music play on, or does it pause?",
          "The same with a short system sound of the Mac.",
          "Music on the iPhone, then start a video on the Mac. Does its sound come after about two seconds? When you stop the video, does the iPhone go on by itself?",
          "Three notifications quickly one after the other. Is the music still there at the end?",
          "Music on the Mac, then a call on the iPhone. The ringing and the call must be there at once.",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, the music stays silent although the phone plays, or a call comes late.",
        ],
      },
    ],
  },
  "s865-865.10-ultra-v180t5-tester": {
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. Sounds and noise cancelling are the same. New: the volume should follow on an Apple TV, Voice Memos and Messages should record from the first second, in call quality, earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone. Flashing resets the earbuds' name and settings to defaults; pairing stays. It replaces Test 3. On a Pro 2 V5.3 TB with the same changes, recording on the iPhone works, but an Apple TV starts at full volume and disconnects now and then. So don't use this one with an Apple TV yet. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.7.0",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
      "Conversation Awareness stays in step between Studio and the iPhone",
      "Head movement sent to the iPhone more often",
      "Volume control on an Apple TV (untested)",
      "Recording in Voice Memos and Messages (untested)",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "New in Test 5, Apple TV: in Apple mode the earbuds play an Apple TV at full volume and expect it to lower the sound itself, which it doesn't. An Apple TV 4K (3rd generation) introduces itself differently than we thought, so Test 3 didn't recognise it. This build does, and follows its volume. It can only make the sound quieter, never louder. iPhone, iPad and Mac behave as before. On a real Pro 2 V5.3 TB with the same change, the volume follows, but almost every start begins with a short burst at full volume, and the Apple TV disconnects now and then. The next test build should fix both.",
          "New in Test 5, recording: the earbuds told the iPhone that they have Apple's high-quality microphone, and then didn't answer when it asked for it. On a Pro 2 V5.3 TB, which has the same code, Messages waited 5 seconds and Voice Memos recorded nothing. They no longer promise it, and on a real Pro 2 V5.3 TB both now record at once on the iPhone, in call quality. On a Mac, Voice Memos and Notes do too, and dictation on the iPhone's keyboard as well, once the earbuds were forgotten there and paired again. This has not been tried on these earbuds yet.",
          "For the log only: when you switch Conversation Awareness in Studio, the earbuds also report how they sit in the ear and the strongest head movement since the last time. This build changes nothing about nodding. It helps us find out why it works differently from pair to pair.",
          "From Test 3: the iPhone gets head movement 25 times a second instead of 10, but only while it asks for it. On two pairs of Pro 2 V5.3 TB this did not make nodding reliable.",
          "From Test 2, Conversation Awareness: when you switch it in Studio, the earbuds tell the iPhone, and when you switch it on the iPhone, they tell Studio. The same change works on a real Pro 2 V5.3 TB. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T5 in Studio after the update. Then put them in the case for 10 seconds and take them out again.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "iPhone and Mac: is music as loud as before, and does the volume follow?",
          "Recording: record 10 seconds in Voice Memos and a voice message in Messages. Is your voice there from the first second? If not, forget the earbuds on the iPhone, pair them again and try once more. Tell us which of the two helped, and whether a call and a WhatsApp voice message are as good as before.",
          "Apple TV, only if you want to help with it: start playing before you put the earbuds in, because the first moment can be at full volume. Then change the volume. Does the sound follow, and does it stay connected?",
          "Nodding, if you like: connect Studio and open Head Gestures on the iPhone. Wear one earbud, leave the other in the case, and sit still for 3 seconds. Nod ten times, then switch Conversation Awareness in Studio. Do the same with ten shakes. Then press Send your result and say how many counted and how you wear the earbuds.",
          "Conversation Awareness still follows on both sides, and it lowers your music when you start talking.",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
          "Noise cancelling, transparency, volume swipes and a short call work as before, without new hiss.",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, a call loses the microphone, a switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  "s865-865.10-ultra-v180t3-tester": {
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. Sounds and noise cancelling are the same. New: the iPhone gets head movement more often, which may help it recognise a nod, earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone. Flashing resets the earbuds' name and settings to defaults; pairing stays. It replaces Test 2. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.7.0",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
      "Conversation Awareness stays in step between Studio and the iPhone",
      "Head movement sent to the iPhone more often",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "New in Test 3, Apple TV: in Apple mode the earbuds play an iPhone or Apple TV at a fixed level and expect it to lower the sound itself. The Apple TV doesn't seem to do that, so everything plays at full volume. The earbuds now follow the volume of an Apple device that says it is a TV or audio device. An Apple TV 4K (3rd generation) does not say that, so nothing changes there yet. Test 5 covers it. iPhone, iPad and Mac behave as before.",
          "New in Test 3, nodding: the iPhone recognises a nod from the head movement the earbuds send. They now send it 25 times a second instead of 10, but only while the iPhone asks for it.",
          "From Test 2, Conversation Awareness: when you switch it in Studio, the earbuds tell the iPhone, and when you switch it on the iPhone, they tell Studio. The same change works on a real Pro 2 V5.3 TB. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T3 in Studio after the update.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "iPhone: is music as loud as before, and does the volume follow?",
          "Nodding: with Head Gestures on, how many of ten nods and ten shakes are recognised? Try it looking straight ahead and looking down.",
          "If you have another Apple TV than the 4K (3rd generation): connect the earbuds from its Bluetooth menu and play something. Then connect Studio, switch Conversation Awareness on and off and press Send your result. The log shows how it identifies itself.",
          "Conversation Awareness still follows on both sides, and it lowers your music when you start talking.",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
          "Noise cancelling, transparency, volume swipes and a short call work as before, without new hiss.",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, a switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  "s865-865.10-ultra-v180t2-tester": {
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. Sounds, noise cancelling and volume are the same. New: earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone. Flashing resets the earbuds' name and settings to defaults; pairing stays. It replaces Test 1. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.7.0",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
      "Conversation Awareness stays in step between Studio and the iPhone",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "New in Test 2, Conversation Awareness: when you switch it in Studio, the earbuds tell the iPhone, and when you switch it on the iPhone, they tell Studio. The same change works on a real Pro 2 V5.3 TB. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T2 in Studio after the update.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "Switch Conversation Awareness in Studio, then open the earbud controls in Control Center. Then switch it on the iPhone with Studio's Controls page open. Is it right on both sides?",
          "Music, volume swipes, noise cancelling, transparency and a short call work as before, without new hiss.",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, the switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  "s865-865.10-ultra-v180-tester": {
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. Sounds, noise cancelling and volume are the same. New: earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, and an iPhone and a Mac can connect at the same moment. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash ULTRA v1.7.0 or the official firmware.",
    features: [
      "Everything in ULTRA v1.7.0",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T1 in Studio after the update.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "Music, volume swipes, noise cancelling, transparency and a short call work as before, without new hiss.",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
        ],
      },
    ],
  },
  "s865-865.10-ultra-v150": {
    notes:
      "The previous ULTRA release, kept so you can go back from v1.7.0. Official 865.10 with Apple iCloud Connect (MagicPairing CID 0x0030 with AES-SIV key ratcheting, L/R bud AWS sync, and BLE RPA rotation), Live Translation verified working, popup restored (default ON), 14 padded zero-cutoff 48 kHz AirPods Pro chimes, directional up/down volume clicks, and the \"cc ultimate\" default name fixed to \"AirPods Pro\". Flashing resets the earbuds' name and settings to defaults; pairing stays.",
    features: [
      "Previous ULTRA release",
      "Apple iCloud Connect (MagicPairing)",
      "Live Translation verified",
      "Padded zero-cutoff 48 kHz chimes",
      "Directional up/down volume clicks",
      "Popup restored & defaults ON",
      "Default name fixed (AirPods Pro)",
    ],
    releaseNotes: [
      {
        title: "Apple iCloud Connect (MagicPairing)",
        items: [
          "Native Apple MagicPairing over L2CAP Fixed Channel CID 0x0030 with RFC 5297 AES-SIV, key ratcheting, and dynamic BR/EDR Link Key injection — pair once on iPhone and your Mac/iPad syncs via iCloud Keychain for smooth automatic switching.",
          "Per-unit random MagicAccIRK & MagicAccEncKey generated locally via hardware TRNG, synced Left ↔ Right over AWS-MCE (so role handovers keep iCloud keys in sync), with BLE privacy-address (RPA) rotation.",
        ],
      },
      {
        title: "Sound",
        items: [
          "New chime set that sounds like real AirPods Pro: connect, disconnect, ANC on/off, Adaptive, Transparency, low battery, mic mute, error and Find My.",
          "Every chime re-encoded at 48 kHz / 64–80 kbps (stock is 32 kbps), with Airoha-safe leading DAC pre-roll, trailing DSP EOF padding, and smooth fade-outs so chimes never cut off early. The build lowers the non-slider chimes by 1.5 dB as one of its steps; that is not a measured difference from stock, and the finished chimes play at close to stock level (some slightly louder, some quieter).",
          "Idle noise is whatever official 865.10 gives you: the DSP image is bit-identical to stock 865.10 and this build does not touch the idle path.",
          "Directional stem volume clicks: +1 semitone going up, -1 semitone going down, with distinct max and min clicks.",
        ],
      },
      {
        title: "iPhone & Identity",
        items: [
          "Stock AACP capability packet kept intact (0x24 & 0x25 enabled, Live Translation verified working on iOS).",
          "Popup card unlocked unconditionally on all stock FlyCC V7 TB units (0xFC04 gate bypassed + 0xFB03 default ON) while preserving the FlyCC/Studio toggle.",
          "Fixed default Bluetooth name from \"cc ultimate\" to \"AirPods Pro\" across all 4 firmware locations, with explicit V310.1.865.10.ULTRA.v1.5.0 revision tag in both FOTA header and NVDM 0xFC06.",
        ],
      },
      {
        title: "Install",
        items: [
          "Installs on both buds in one go (~8.5 min) with dual-bud SHA-256 verification and automatic commit & reboot.",
          "Flashing resets the earbuds' name and settings to defaults. Pairing and iCloud keys stay.",
          "Targets S865 (AirPods Pro 3 V7 TB) only — cross-model flashing onto S705 is blocked.",
        ],
      },
    ],
  },
  "s865-865.10-patched": {
    notes:
      "Minimal patch on top of official 865.10, without the iCloud Connect pairing module that ULTRA adds: unlocks the iOS popup unconditionally (0xFC04 gate bypassed + default ON), fixes the \"cc ultimate\" default name to \"AirPods Pro\", tags NVDM 0xFC06 as V310.1.865.10.PATCH, and keeps stock chimes untouched.",
    features: [
      "Unconditional popup unlock",
      "Default name fixed (AirPods Pro)",
      "Stock ROFS chimes",
      "No pairing module",
    ],
  },
  "s865-865.10-arcade": {
    notes:
      "Fun 8-bit retro arcade sound pack (coin connect, power-up ANC, retro disconnect) with unconditional popup unlock, default name fixed to \"AirPods Pro\", and NVDM 0xFC06 tagged as V310.1.865.10.ARCADE.",
    features: [
      "Unconditional popup unlock",
      "Default name fixed (AirPods Pro)",
      "Retro 8-bit sound pack",
      "Audition before flashing",
    ],
  },
  "s865-865.10-official": {
    notes:
      "Untouched official FlyCC/CloudCC release for Pro 3 V7 TB (S865). Note: stock 865.10 ignores popup writes until patched.",
    features: [
      "Untouched FlyCC build",
      "One-click in-app load",
      "SHA-256 verified",
    ],
  },
  "s605-605.27-ultra": {
    notes:
      "Built natively from official AirPods 4 V3 TB (S605) 605.27: adds real Apple iCloud Connect (MagicPairing CID 0x0030 with AES-SIV key ratcheting, L/R bud AWS sync, and BLE RPA rotation), unlocks iOS popup (default ON), upgrades 14 chimes to padded zero-cutoff 48 kHz AirPods tones, adds directional up/down volume clicks, fixes the default Bluetooth name to \"AirPods\", and keeps stock S605 DSP/ANC 100% bit-identical.",
    features: [
      "Apple iCloud Connect (MagicPairing)",
      "AirPods 4 V3 TB (S605) native",
      "Padded zero-cutoff 48 kHz chimes",
      "Directional up/down volume clicks",
      "Popup unlocked & defaults ON",
      "Default name fixed (AirPods)",
      "Stock S605 DSP & ANC untouched",
    ],
    releaseNotes: [
      {
        title: "Apple iCloud Connect (MagicPairing)",
        items: [
          "Native Apple MagicPairing over L2CAP Fixed Channel CID 0x0030 with RFC 5297 AES-SIV, key ratcheting, dynamic BR/EDR Link Key injection, L/R AWS-MCE sync, and BLE RPA rotation — pair once on iPhone and your Mac/iPad syncs via iCloud Keychain.",
        ],
      },
      {
        title: "Sound & Identity",
        items: [
          "14 chimes upgraded to 48 kHz AirPods tones with padded zero-cutoff tails. The build lowers the non-slider chimes by 1.5 dB as one of its steps; that is not a measured difference from stock.",
          "Directional stem volume clicks: +1 semitone going up, -1 semitone going down, with distinct max and min clicks.",
          "Default Bluetooth name fixed from \"cc ultimate\" to \"AirPods\" across rodata and NVDM, with popup unlocked & default ON and NVDM 0xFC06 tagged V310.1.605.27.ULTRA.v1.5.0.",
        ],
      },
    ],
  },
  "s605-605.27-chimes-tester": {
    notes:
      "Test build of ULTRA v1.5.0 above, with the sounds of ULTRA v1.7.0: quieter chimes, and Connect, Disconnect and Transparency ring out instead of stopping short. Only the sound partition differs, iCloud Connect and the popup are the same. ULTRA v1.5.0 itself is not confirmed on real AirPods 4 V3 TB yet either. The earbuds keep reporting v1.5.0 after this update. To go back, flash ULTRA v1.5.0 or the official firmware.",
    features: [
      "AirPods 4 V3 TB (S605) native",
      "Quieter chimes with a natural ending",
      "Zero code changes against ULTRA v1.5.0",
      "Includes iCloud Connect and the popup",
    ],
  },
  "s605-605.27-official": {
    notes:
      "Untouched official FlyCC/CloudCC release for AirPods 4 V3 TB (S605). Bundled for instant one-click flashing and stock revert.",
    features: [
      "Untouched FlyCC S605 build",
      "One-click in-app load",
      "SHA-256 verified",
    ],
  },
  "h25-25.13-ultra-chimes": {
    notes:
      "Chime & Identity Pack for AirPods Max V3 TB Metal (H25, dual AB1562AE): upgrades 10 YFY chimes to padded 48 kHz AirPods tones and fixes the default Bluetooth name from \"cc ultra max\" to \"AirPods Max\" with zero executable code edits.",
    features: [
      "AirPods Max V3 Metal (H25) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods Max)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "h230-230.5-icloud-beta": {
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, RFC 5297 AES-SIV, dynamic BR/EDR Link Key injection, NVKEY 0xFC20 persistence, and BLE RPA rotation) plus \"AirPods Max\" default name fix on AirPods Max V3P USB-C (H230, single-unit AB1561M). Pair with the standalone ROFS Chimes Pack below for upgraded chimes.",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods Max V3P (H230) single-unit OS",
      "Default name fixed (AirPods Max)",
    ],
  },
  "h230-230.5-ultra-chimes-fs": {
    notes:
      "Standalone ROFS chime pack for AirPods Max V3P USB-C (H230, single-unit AB1561M): upgrades 9 chimes (including gentle Digital Crown click) to padded 16 kHz 64 kbps AirPods tones without touching the headset OS.",
    features: [
      "AirPods Max V3P (H230) ROFS only",
      "9 padded 64 kbps AirPods chimes",
      "OS & calibration untouched",
      "Does not include iCloud Connect",
    ],
  },
  "h230-230.5-ultra-name": {
    notes:
      "OS FOTA for AirPods Max V3P (H230): fixes default Bluetooth name from \"cc pro max\" to \"AirPods Max\" across NVKEYs 0xF202/0x3900/0x3901 and rodata with zero Xtensa instruction edits.",
    features: [
      "AirPods Max V3P (H230) OS FOTA",
      "Default name fixed (AirPods Max)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "h20-20.126-icloud-beta": {
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, RFC 5297 AES-SIV, dynamic BR/EDR Link Key injection, and BLE RPA rotation) plus \"AirPods Max\" default name fix on AirPods Max V2 (H20 .126 branch). Pair with the standalone ROFS Chimes Pack below for upgraded chimes.",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods Max V2 (H20 .126 branch)",
      "Default name fixed (AirPods Max)",
    ],
  },
  "h20-20.125-icloud-beta": {
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, RFC 5297 AES-SIV, dynamic BR/EDR Link Key injection, and BLE RPA rotation) plus \"AirPods Max\" default name fix on AirPods Max V2 (H20 .125 branch). Pair with the standalone ROFS Chimes Pack below for upgraded chimes.",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods Max V2 (H20 .125 branch)",
      "Default name fixed (AirPods Max)",
    ],
  },
  "h20-20.126-ultra-chimes-fs": {
    notes:
      "Standalone ROFS chime pack for AirPods Max V2 Lightning (H20, works on both .125 & .126 branches): upgrades 9 chimes to padded 16 kHz 64 kbps AirPods tones without touching the headset OS.",
    features: [
      "AirPods Max V2 (H20 .125/.126) ROFS only",
      "9 padded 64 kbps AirPods chimes",
      "OS & calibration untouched",
      "Does not include iCloud Connect",
    ],
  },
  "h20-20.126-ultra-name": {
    notes:
      "OS FOTA for AirPods Max V2 (H20 .126 branch): fixes default Bluetooth name from \"cc pro max\" to \"AirPods Max\" in NVKEYs 0xF202/0x3900/0x3901 with 0 bytes changed in executable firmware.",
    features: [
      "AirPods Max V2 (H20 .126 branch)",
      "Default name fixed (AirPods Max)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "h20-20.125-ultra-name": {
    notes:
      "OS FOTA for AirPods Max V2 (H20 .125 branch): fixes default Bluetooth name from \"cc pro max\" to \"AirPods Max\" in NVKEYs 0xF202/0x3900/0x3901 with 0 bytes changed in executable firmware.",
    features: [
      "AirPods Max V2 (H20 .125 branch)",
      "Default name fixed (AirPods Max)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "h20-20.126-ios27-tester": {
    notes:
      "Test build for AirPods Max V2 (H20 .126 branch) that can't be found or paired by an iPhone on iOS 26 or 27. The headset turns newer iPhones away because of a version check; this build relaxes it the way the vendor did on newer models. Two code bytes differ from the Name Fix build above and nothing else. The same change fixed pairing on a real H22 (#36). Whether it does on this board is what this test is for.",
    features: [
      "AirPods Max V2 (H20 .126 branch)",
      "Accepts newer iPhones (iOS 26/27)",
      "Two code bytes changed",
      "Default name fixed (AirPods Max)",
      "Does not include iCloud Connect",
    ],
  },
  "h20-20.125-ios27-tester": {
    notes:
      "Test build for AirPods Max V2 (H20 .125 branch) that can't be found or paired by an iPhone on iOS 26 or 27. The headset turns newer iPhones away because of a version check; this build relaxes it the way the vendor did on newer models. Two code bytes differ from the Name Fix build above and nothing else. The same change fixed pairing on a real H22 (#36). Whether it does on this board is what this test is for.",
    features: [
      "AirPods Max V2 (H20 .125 branch)",
      "Accepts newer iPhones (iOS 26/27)",
      "Two code bytes changed",
      "Default name fixed (AirPods Max)",
      "Does not include iCloud Connect",
    ],
  },
  "h22-22.131-ios27-tester": {
    notes:
      "Test build for AirPods Max with the H22 board on 152.6.22.131 or 152.6.22.31 that can't be found or paired by an iPhone on iOS 26 or 27. The headset turns newer iPhones away because of a version check; this build relaxes it the way the vendor did on newer models. Two code bytes differ from the official 152.6.22.131 and nothing else, so sounds and Bluetooth name stay stock. 152.6.22.31 runs the same code under another number: afterwards the headset shows 152.6.22.131 and uses that version's default noise-cancelling tuning, and there is no official 152.6.22.31 file to go back to. Studio compares the headset's flash layout before it writes anything and stops if something doesn't match. GitHub issue #65 has the way back to the official file. Two owners confirmed that it pairs with iOS 27 again, one on each version (#36). Neither can switch automatically between an iPhone and a Mac: for one the Mac connects after the iPhone is disconnected, for the other it refuses while the headset is paired with the iPhone.",
    features: [
      "AirPods Max with the H22 board, .31 and .131",
      "Accepts newer iPhones (iOS 26/27)",
      "Two code bytes changed",
      "Flash layout checked before writing",
      "Stock sounds and name, no iCloud Connect",
    ],
  },
  "s505-505.190-ultra-chimes": {
    notes:
      "Chime & Identity Pack built from official latest Pro 2 V5.2 TB (S505) 505.190: upgrades 10 chimes to padded 48 kHz AirPods Pro tones and fixes default Bluetooth name from \"cc ultra\" to \"AirPods Pro\" with zero executable code edits.",
    features: [
      "Pro 2 V5.2 TB (S505) dual L+R",
      "10 padded 48 kHz AirPods Pro chimes",
      "Default name fixed (AirPods Pro)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s505-505.190-chimes-tester": {
    notes:
      "Test build of the Chimes + Name pack above. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from that pack and nothing else. To go back, flash that pack or the official firmware.",
    features: [
      "Pro 2 V5.2 TB (S505) dual L+R",
      "Three chimes with a natural ending",
      "Softer swipe ticks",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s505-505.190-icloud-tester": {
    notes:
      "Test build with Apple iCloud Connect, ten 48 kHz chimes and the \"AirPods Pro\" name. It was withdrawn in v1.10.1 and is back to find more testers. The newest result, from an iPhone 16 Pro and a Mac: everything worked at once. Head Gestures are the same as with the official firmware: the earbuds still send your head movement to the iPhone, but one owner says nodding stopped working with iOS 26. If the buds glitch after the update: forget them on every device, put both in the case with the lid open, hold the button until the light turns amber and then white, and pair again. If the iPhone popup stays away, turn on iOS Connect Popup under Controls. To go back, flash the Chimes + Name pack above or the official firmware.",
    features: [
      "Pro 2 V5.2 TB (S505) dual L+R",
      "Apple iCloud Connect (beta)",
      "10 padded 48 kHz AirPods Pro chimes",
      "Default name fixed (AirPods Pro)",
    ],
  },
  "s52-52.128-ios27-tester": {
    notes:
      "Test build for AirPods Pro 2 V5.2 TB with the S52 board on 130.6.52.128 or 130.6.52.29 that can't be paired by an iPhone on iOS 27. The earbuds turn newer iPhones away because of a version check; this build relaxes it the way the vendor did on newer models. One code byte differs from the official 130.6.52.128 and nothing else, so the tuning and the Bluetooth name stay stock. These earbuds have no room for an update and their sounds at the same time, so installing it erases every chime. The guided page checks both earbuds first, installs it, and then writes the maker's own chimes back. Earbuds on 130.6.52.29 show 130.6.52.128 afterwards, and there is no 130.6.52.29 file to go back to.",
    features: [
      "Pro 2 V5.2 TB with the S52 board, .29 and .128",
      "Accepts newer iPhones (iOS 26/27)",
      "One code byte changed",
      "Guided page with checks, and the chimes back at the end",
      "Does not include iCloud Connect",
    ],
    releaseNotes: [
      {
        title: "What one owner found (#78)",
        items: [
          "Started from 130.6.52.128, on a Windows computer. Both earbuds took the update at the first try, in 11 minutes.",
          "All chimes were written back in 6 minutes. A comparison found no difference to the maker's file, and the chime plays in both ears.",
          "The earbuds pair and play with an iPhone 17 Pro Max on iOS 27.2.1.",
        ],
      },
      {
        title: "Not confirmed yet",
        items: [
          "Nobody has started from 130.6.52.29.",
          "Nobody has gone on after an update that was cut off.",
          "Nobody has put chimes back that were lost to an earlier update.",
          "Nobody has done it from an Android phone.",
        ],
      },
    ],
  },
  "s62-62.15-ultra-chimes-long": {
    notes:
      "Chime & Identity Pack with longer chimes for AirPods 4 V2 TB (S62, AB1563E), confirmed on two real pairs. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from the pack below and nothing else. Owners tested these exact files, so the file itself still says TST1.",
    features: [
      "AirPods 4 V2 TB (S62 / AB1563E) dual L+R",
      "10 padded 48 kHz AirPods chimes, three with a natural ending",
      "Softer swipe ticks",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s62-62.15-ultra-chimes": {
    notes:
      "Chime & Identity Pack for AirPods 4 V2 TB (S62, AB1563E): upgrades 10 chimes to padded 48 kHz AirPods tones and fixes default Bluetooth name from \"cc pro\" to \"AirPods\" with zero executable code edits. The pack above is newer: its chimes ring out and its ticks are softer.",
    features: [
      "AirPods 4 V2 TB (S62 / AB1563E) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s65-65.6-ultra-chimes": {
    notes:
      "Chime & Identity Pack for AirPods 4 V2 TB (S65, AB1562E): upgrades 10 chimes to padded 48 kHz AirPods tones and fixes default Bluetooth name from \"cc ultra\" to \"AirPods\" with zero executable code edits.",
    features: [
      "AirPods 4 V2 TB (S65 / AB1562E) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s65-65.6-chimes-tester": {
    notes:
      "Test build of the Chimes + Name pack above. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from that pack and nothing else. To go back, flash that pack or the official firmware.",
    features: [
      "AirPods 4 V2 TB (S65) dual L+R",
      "Three chimes with a natural ending",
      "Softer swipe ticks",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s45-45.153-icloud-beta": {
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, Flash L2CAP InfoReq/InfoRsp wrapper, RFC 5297 AES-SIV, dual-bud AWS-MCE key sync, and BLE RPA rotation) plus 10 padded 48 kHz AirPods chimes and \"AirPods\" default name fix on AirPods 3 V1E TB (S45). Host & static verified; flash at your own discretion or use the zero-code-edit Chimes Pack below.",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods 3 V1E TB (S45) dual L+R",
      "Dual-bud AWS-MCE key sync",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
    ],
  },
  "s45-45.153-ultra-chimes": {
    notes:
      "Chime & Identity Pack for AirPods 3 V1E TB (S45, AB1562E): upgrades 10 chimes to padded 48 kHz AirPods tones and fixes default Bluetooth name from \"cc ultra\" to \"AirPods\" with zero executable code edits.",
    features: [
      "AirPods 3 V1E TB (S45) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s45-45.153-chimes-tester": {
    notes:
      "Test build of the Chimes + Name pack above. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from that pack and nothing else. To go back, flash that pack or the official firmware.",
    features: [
      "AirPods 3 V1E TB (S45) dual L+R",
      "Three chimes with a natural ending",
      "Softer swipe ticks",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s235-235.138-icloud-beta": {
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, Flash L2CAP InfoReq/InfoRsp wrapper, RFC 5297 AES-SIV, dual-bud AWS-MCE key sync, and BLE RPA rotation) plus 10 padded 48 kHz AirPods chimes and \"AirPods\" default name fix on Classic AirPods 2 V3E TB (S235). Host & static verified; flash at your own discretion or use the zero-code-edit Chimes Pack below.",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "Classic AirPods 2 V3E TB (S235) dual L+R",
      "Dual-bud AWS-MCE key sync",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
    ],
  },
  "s235-235.138-ultra-chimes": {
    notes:
      "Chime & Identity Pack for Classic AirPods 2 V3E TB (S235, AB1562E): upgrades 10 chimes to padded 48 kHz AirPods tones and fixes default Bluetooth name from \"cc ultra\" to \"AirPods\" with zero executable code edits.",
    features: [
      "Classic AirPods 2 V3E TB (S235) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "s235-235.138-chimes-tester": {
    notes:
      "Test build of the Chimes + Name pack above. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from that pack and nothing else. To go back, flash that pack or the official firmware.",
    features: [
      "AirPods 2 V3E TB (S235) dual L+R",
      "Three chimes with a natural ending",
      "Softer swipe ticks",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  "hr-m03-eq2-v012-ios27": {
    notes:
      "Community iOS 27 compatibility patch by DDDIABLE (ported from Niaktou / NoRiCKaB3) built on official BullSuper A5G_BY_G23_M03_EQ2_012_20250715. Applies a minimal 18-byte negotiation patch (accepts 0x80 alongside 0x00) to fix iOS 27 pairing & playback. Strictly profile-locked to exact board A5G_BY_G23_M03_EQ2 (V12) — NEVER flash onto M05 (HR+) or M03_ST units.",
    features: [
      "Fixes iOS 27 pairing & playback",
      "Exact profile lock: A5G_BY_G23_M03_EQ2",
      "18-byte minimal negotiation patch",
      "Community build by DDDIABLE",
    ],
    releaseNotes: [
      {
        title: "Compatibility & Safety",
        items: [
          "Targets ONLY HR earbuds reporting OTA profile A5G_BY_G23_M03_EQ2 (e.g. A5G_BY_G23_M03_EQ2_012_20250715_L). Studio blocks flashing onto M05 (HR+), M03_ST, or unknown HR boards.",
          "Confirmed working on iPhone 17 / iOS 27.1 and verified flashing directly through AirReps Studio. Firmware version remains V12 intentionally after flashing.",
        ],
      },
      {
        title: "Credits",
        items: [
          "Ported and packaged by DDDIABLE from Niaktou (HR+ V007) and NoRiCKaB3 (HR M03 ST V012).",
        ],
      },
    ],
  },
  "hrplus-v007-ios27": {
    notes:
      "Community iOS 27 compatibility patch by Niaktou built on official BullSuper A5G_BY_G23_M05_ST_007_20260122. Applies a minimal 18-byte negotiation patch (accepts 0x80 alongside 0x00) to fix iOS 27 pairing & playback. Strictly profile-locked to exact board A5G_BY_G23_M05_ST (V007) — NEVER flash onto M03_EQ2 or M03_ST units.",
    features: [
      "Fixes iOS 27 pairing & playback",
      "Exact profile lock: A5G_BY_G23_M05_ST",
      "18-byte minimal negotiation patch",
      "Community build by Niaktou",
    ],
    releaseNotes: [
      {
        title: "Compatibility & Safety",
        items: [
          "Targets ONLY Pro 2 V5.3 HR+ earbuds reporting OTA profile A5G_BY_G23_M05_ST (e.g. A5G_BY_G23_M05_ST_007_20260122_L). Studio blocks flashing onto M03_EQ2, M03_ST, or unknown HR boards.",
          "Validated on iPhone 17 / iOS 27.0 for initial pairing and stereo playback. Firmware version remains V007 intentionally after flashing.",
        ],
      },
      {
        title: "Credits",
        items: [
          "Created and published by Niaktou (github.com/Niaktou/hrplus-ios27-patch).",
        ],
      },
    ],
  },
  "huilian-h2sultra-ultra-chimes": {
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun H2S Ultra (2312191611, 6B34 / A3048, 2 MB SL6801). Replaces TONE chimes with padded 48 kHz AirPods Pro tones and mono 16-bit volume clicks while keeping FIRM, OTAP (0x1D2000), and PSMP (0x1FC000) strictly untouched. Preserves live EQ2P calibration automatically.",
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: H2S Ultra · SL6801 · 2 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
    releaseNotes: [
      {
        title: "Chimes & Safety",
        items: [
          "Replaces connect, disconnect, ANC on/off, Transparency, Adaptive, low battery, and stem slide clicks inside the Huilian TONE partition.",
          "FIRM, SENC, OTAP (0x1D2000), and PSMP (0x1FC000) remain bit-identical to official StarFun H2S Ultra 2312191611. Studio enforces live C0 83 OTAP/PSMP lock, product_mode lock, SL6801 chip lock, and >=50% battery before flashing.",
        ],
      },
    ],
  },
  "huilian-h2sultra-stock": {
    notes:
      "Untouched official StarFun release for Huilian H2S Ultra (6B34-A3048, 2 MB SL6801, OTAP 0x1D2000 / PSMP 0x1FC000). Keep as a one-click stock revert.",
    features: [
      "Official StarFun H2S Ultra stock .up",
      "2 MB SL6801 (OTAP 0x1D2000 / PSMP 0x1FC000)",
      "One-click stock revert",
    ],
  },
  "huilian-h2spro-ultra-chimes": {
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun H2SPro (2311131723, 6B32 / A2698, 2 MB SL6801). Upgrades TONE chimes while keeping FIRM, SENC, SEN2, OTAP (0x1D2000), and PSMP (0x1FC000) strictly untouched.",
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: H2SPro · SL6801 · 2 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
  },
  "huilian-h2spro-stock": {
    notes:
      "Untouched official StarFun release for Huilian H2SPro (6B32-A2698, 2 MB SL6801, OTAP 0x1D2000 / PSMP 0x1FC000). Keep as a one-click stock revert.",
    features: [
      "Official StarFun H2SPro stock .up",
      "2 MB SL6801 (OTAP 0x1D2000 / PSMP 0x1FC000)",
      "One-click stock revert",
    ],
  },
  "huilian-a10-ultra-chimes": {
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun A10 (2311090955, 1 MB SL6801). Upgrades TONE chimes and recomputes clean container CRCs while keeping FIRM, OTAP (0x0D2000), and PSMP (0x0FC000) strictly untouched.",
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: A10 · SL6801 · 1 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
  },
  "huilian-a10-stock": {
    notes:
      "Untouched official StarFun release for Huilian A10 (1 MB SL6801, OTAP 0x0D2000 / PSMP 0x0FC000). Keep as a one-click stock revert.",
    features: [
      "Official StarFun A10 stock .up",
      "1 MB SL6801 (OTAP 0x0D2000 / PSMP 0x0FC000)",
      "One-click stock revert",
    ],
  },
  "huilian-a8-ultra-chimes": {
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun A8 (2307011406, 1 MB SL6801). Upgrades TONE chimes while keeping FIRM, OTAP (0x0D2000), and PSMP (0x0FC000) strictly untouched.",
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: A8 · SL6801 · 1 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
  },
  "huilian-a8-stock": {
    notes:
      "Untouched official StarFun release for Huilian A8 (1 MB SL6801, OTAP 0x0D2000 / PSMP 0x0FC000). Keep as a one-click stock revert.",
    features: [
      "Official StarFun A8 stock .up",
      "1 MB SL6801 (OTAP 0x0D2000 / PSMP 0x0FC000)",
      "One-click stock revert",
    ],
  },
  "huilian-a6pro-ultra-chimes": {
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun A6 Pro (2307011406, 1 MB SL6801). Upgrades TONE chimes while keeping FIRM, OTAP (0x0D2000), and PSMP (0x0FC000) strictly untouched.",
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: A6 Pro · SL6801 · 1 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
  },
  "huilian-a6pro-stock": {
    notes:
      "Untouched official StarFun release for Huilian A6 Pro (1 MB SL6801, OTAP 0x0D2000 / PSMP 0x0FC000). Keep as a one-click stock revert.",
    features: [
      "Official StarFun A6 Pro stock .up",
      "1 MB SL6801 (OTAP 0x0D2000 / PSMP 0x0FC000)",
      "One-click stock revert",
    ],
  },
};

export const notesOf = (build: { id: string }): BuildNotes => BUILD_NOTES[build.id];
