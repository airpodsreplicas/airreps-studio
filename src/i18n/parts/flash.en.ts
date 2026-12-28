/**
 * What the firmware engines say while they work, and why they stopped. Used by the files in
 * `src/lib/` that flash, back up and read firmware, never directly by a component.
 */
export const FLASH_EN = {
  // Progress. One line per earbud: a sentence is never put together from parts.
  "flash.checkingFile": "Checking the firmware file…",
  "flash.prepare.left": "Getting the left earbud ready…",
  "flash.prepare.right": "Getting the right earbud ready…",
  "flash.prepare.first": "Getting the first earbud ready…",
  "flash.prepare.second": "Getting the second earbud ready…",
  "flash.prepare.both": "Getting the earbuds ready…",
  "flash.prepare.headset": "Getting the headset ready…",
  "flash.prepare.connected": "Getting the connected earbud ready…",
  "flash.scan.left": "Checking what is already on the left earbud ({percent}%)…",
  "flash.scan.right": "Checking what is already on the right earbud ({percent}%)…",
  "flash.scan.first": "Checking what is already on the first earbud ({percent}%)…",
  "flash.scan.second": "Checking what is already on the second earbud ({percent}%)…",
  "flash.resume.left":
    "{percent}% of this update is already on the left earbud. Continuing from there…",
  "flash.resume.right":
    "{percent}% of this update is already on the right earbud. Continuing from there…",
  "flash.resume.first":
    "{percent}% of this update is already on the first earbud. Continuing from there…",
  "flash.resume.second":
    "{percent}% of this update is already on the second earbud. Continuing from there…",
  "flash.resume.both":
    "{percent}% of this update is already on the earbuds. Continuing from there…",
  "flash.resume.headset":
    "{percent}% of this update is already on the headset. Continuing from there…",
  "flash.again.left":
    "The part that was already on the left earbud could not be used. Writing everything again…",
  "flash.again.right":
    "The part that was already on the right earbud could not be used. Writing everything again…",
  "flash.again.first":
    "The part that was already on the first earbud could not be used. Writing everything again…",
  "flash.again.second":
    "The part that was already on the second earbud could not be used. Writing everything again…",
  "flash.again.both":
    "The part that was already on the earbuds could not be used. Writing everything again…",
  "flash.again.headset":
    "The part that was already on the headset could not be used. Writing everything again…",
  "flash.clear.left": "Making room on the left earbud ({done} of {total})…",
  "flash.clear.right": "Making room on the right earbud ({done} of {total})…",
  "flash.clear.first": "Making room on the first earbud ({done} of {total})…",
  "flash.clear.second": "Making room on the second earbud ({done} of {total})…",
  "flash.clear.both": "Making room on both earbuds ({done} of {total})…",
  "flash.clear.headset": "Making room on the headset ({done} of {total})…",
  "flash.write.left": "Writing the update to the left earbud ({done} of {total})…",
  "flash.write.right": "Writing the update to the right earbud ({done} of {total})…",
  "flash.write.first": "Writing the update to the first earbud ({done} of {total})…",
  "flash.write.second": "Writing the update to the second earbud ({done} of {total})…",
  "flash.write.headset": "Writing the update to the headset ({done} of {total})…",
  "flash.write.both": "Writing the update to both earbuds ({done} of {total})…",
  "flash.write.connected": "Writing the update to the connected earbud ({done} of {total})…",
  "flash.busy.left": "The left earbud is busy. Trying again ({attempt} of {attempts})…",
  "flash.busy.right": "The right earbud is busy. Trying again ({attempt} of {attempts})…",
  "flash.busy.first": "The first earbud is busy. Trying again ({attempt} of {attempts})…",
  "flash.busy.second": "The second earbud is busy. Trying again ({attempt} of {attempts})…",
  "flash.busy.both": "The earbuds are busy. Trying again ({attempt} of {attempts})…",
  "flash.busy.headset": "The headset is busy. Trying again ({attempt} of {attempts})…",
  "flash.readBack.left": "Comparing the left earbud with the firmware file…",
  "flash.readBack.right": "Comparing the right earbud with the firmware file…",
  "flash.readBack.first": "Comparing the first earbud with the firmware file…",
  "flash.readBack.second": "Comparing the second earbud with the firmware file…",
  "flash.verify.left": "The left earbud is checking its copy of the update…",
  "flash.verify.right": "The right earbud is checking its copy of the update…",
  "flash.verify.first": "The first earbud is checking its copy of the update…",
  "flash.verify.second": "The second earbud is checking its copy of the update…",
  "flash.verify.both": "Both earbuds are checking their copy of the update…",
  "flash.verify.headset": "The headset is checking its copy of the update…",
  "flash.verify.connected": "The connected earbud is checking its copy of the update…",
  "flash.away.left":
    "The left earbud lost its connection. Take both earbuds out of the case and keep them close together. Waiting for it to come back…",
  "flash.away.right":
    "The right earbud lost its connection. Take both earbuds out of the case and keep them close together. Waiting for it to come back…",
  "flash.away.second":
    "The second earbud lost its connection. Take both earbuds out of the case and keep them close together. Waiting for it to come back…",
  "flash.away.headset":
    "One side of the headset lost its connection. Keep the headset near this device. Waiting for it to come back…",
  "flash.ready.both": "The update is on both earbuds and passed its check. Ready to install.",
  "flash.ready.headset": "The update is on the headset and passed its check. Ready to install.",
  "flash.installing.both":
    "Installing. The earbuds restart on their own. Keep them out of the case.",
  "flash.installing.headset": "Installing. The headset restarts on its own.",
  "flash.done.both": "The earbuds accepted the update and restarted.",
  "flash.done.headset": "The headset accepted the update and restarted.",
  "flash.doneUnconfirmed.both":
    "The update was sent, and the earbuds disconnected to restart. Connect again to check the version.",
  "flash.doneUnconfirmed.headset":
    "The update was sent, and the headset disconnected to restart. Connect again to check the version.",

  // Stopped before the install: nothing changed for the owner
  "flash.cancelled": "The update was cancelled. Nothing was installed.",
  "flash.linkDropped":
    "The Bluetooth connection was lost during the update. Nothing was installed. Connect again and start the same update again.",
  "flash.noAnswer.left":
    "The left earbud stopped answering. Nothing was installed. Take both earbuds out of the case, connect again and start the same update again.",
  "flash.noAnswer.right":
    "The right earbud stopped answering. Nothing was installed. Take both earbuds out of the case, connect again and start the same update again.",
  "flash.noAnswer.first":
    "The first earbud stopped answering. Nothing was installed. Take both earbuds out of the case, connect again and start the same update again.",
  "flash.noAnswer.second":
    "The second earbud stopped answering. Nothing was installed. Take both earbuds out of the case, connect again and start the same update again.",
  "flash.noAnswer.both":
    "The earbuds stopped answering. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the same update again.",
  "flash.noAnswer.headset":
    "The headset stopped answering. Nothing was installed. Connect again and start the same update again.",
  "flash.refused.left":
    "The left earbud refused a step of the update. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.refused.right":
    "The right earbud refused a step of the update. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.refused.first":
    "The first earbud refused a step of the update. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.refused.second":
    "The second earbud refused a step of the update. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.refused.both":
    "The earbuds refused a step of the update. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.refused.headset":
    "The headset refused a step of the update. Nothing was installed. Connect again and start the update again.",
  "flash.checkFailed.left":
    "The copy on the left earbud did not pass its check. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.checkFailed.right":
    "The copy on the right earbud did not pass its check. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.checkFailed.first":
    "The copy on the first earbud did not pass its check. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.checkFailed.second":
    "The copy on the second earbud did not pass its check. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.checkFailed.headset":
    "The copy on the headset did not pass its check. Nothing was installed. Connect again and start the update again.",
  "flash.gone.left":
    "The left earbud lost its connection and did not come back. Nothing was installed. Take both earbuds out of the case and wait until Studio shows both batteries. Then start the same update again.",
  "flash.gone.right":
    "The right earbud lost its connection and did not come back. Nothing was installed. Take both earbuds out of the case and wait until Studio shows both batteries. Then start the same update again.",
  "flash.gone.second":
    "The second earbud lost its connection and did not come back. Nothing was installed. Take both earbuds out of the case and wait until Studio shows both batteries. Then start the same update again.",
  "flash.gone.headset":
    "One side of the headset lost its connection and did not come back. Nothing was installed. Connect again and start the same update again.",
  "flash.buildRefused":
    "The copy on the earbuds is complete, but they do not accept this version. Nothing was installed. Choose another version.",
  "flash.notReady":
    "The earbuds did not get ready to install. Nothing was installed. Put both earbuds in the case for 5 seconds and take them out. Then connect again and start the update again.",
  "flash.swapped":
    "The earbuds switched roles during the update, so Studio stopped. Nothing was installed. Take both earbuds out of the case, connect again and start the update again.",
  "flash.unsure":
    "Studio could not confirm that the same earbud is still connected, so it stopped. Nothing was installed. Take both earbuds out of the case, connect again and start the update again.",
  "flash.swapped.headset":
    "The two sides of the headset switched roles during the update, so Studio stopped. Nothing was installed. Connect again and start the update again.",
  "flash.unsure.headset":
    "Studio could not confirm that the same side of the headset is still connected, so it stopped. Nothing was installed. Connect again and start the update again.",

  // Never started
  "flash.cancelledEarly": "The update was cancelled. Nothing was written.",
  "flash.needBoth":
    "Both earbuds must be connected. Take both out of the case, keep them close together and wait 10 seconds. Nothing was written.",
  "flash.needBoth.headset":
    "One side of the headset did not answer, and the update needs both. Nothing was written. Connect again and try again.",
  "flash.sideUnknown":
    "Studio could not read which earbud is connected, so it cannot tell which file goes where. Nothing was written. Take both earbuds out of the case, connect again and try again.",
  "flash.sideChanged":
    "The connected earbud is not the one that was checked before. Nothing was written. Connect again and start the update again.",
  "flash.sideUnknown.headset":
    "Studio could not read which side of the headset is connected, so it cannot tell which file goes where. Nothing was written. Connect again and try again.",
  "flash.sideChanged.headset":
    "The connected side of the headset is not the one that was checked before. Nothing was written. Connect again and start the update again.",
  // Where the two are updated one after the other, the second answers after the first is written.
  "flash.badReply.both":
    "Studio does not understand what the earbuds answered, so it stopped. Nothing was installed. Connect again and try again.",
  "flash.badReply.headset":
    "Studio does not understand what the headset answered, so it stopped. Nothing was installed. Connect again and try again.",
  "flash.batteryUnknown.both":
    "The battery level could not be read. Nothing was written. Take both earbuds out of the case, try again and press “Check again”.",
  "flash.batteryUnknown.headset":
    "The battery level could not be read. Nothing was written. Wake the headset, try again and press “Check again”.",
  "flash.batteryLow.both":
    "The battery is too low ({lowest}%). Nothing was written. Charge both earbuds to at least {needed}% and start again.",
  "flash.batteryLow.headset":
    "The battery is too low ({lowest}%). Nothing was written. Charge the headset to at least {needed}% and start again.",
  "flash.file.tooSmall": "This file is too small to be firmware for these earbuds.",
  "flash.file.withdrawn":
    "This test build with iCloud Connect was withdrawn after reports of problems with the earbuds. Choose another version from the list.",
  "flash.file.damaged":
    "The firmware file is damaged or incomplete. Nothing was written. Download it again.",
  "flash.file.wrongChip":
    "This firmware is for earbuds with a different chip. Nothing was written. Choose a version for your model.",
  "flash.file.tooBig.both":
    "This firmware is too big for these earbuds. Nothing was installed. Choose a version for your model.",
  "flash.file.tooBig.headset":
    "This firmware is too big for this headset. Nothing was installed. Choose a version for your model.",
  "flash.file.needsPair":
    "This headset needs a left file and a right file. Nothing was written.",
  "flash.file.notAPair":
    "These two files are not a left and a right file of the same version. Nothing was written.",
  "flash.model.bothUnknown":
    "Neither the earbuds nor this file name a model. So Studio cannot check that they belong together. Nothing was written.",
  "flash.model.deviceUnknown":
    "The earbuds did not report their model. So Studio cannot confirm that this file for {file} is for them. Nothing was written.",
  "flash.model.fileUnknown":
    "This file does not say which model it is for. So Studio cannot confirm that it fits your earbuds ({device}). Nothing was written.",
  "flash.model.wrong":
    "This firmware is for another model ({file}). Your earbuds are {device}. Installing it could leave them unusable. Nothing was written.",
  "flash.model.borrowed":
    "These earbuds use the version number of another model and don’t say which board they have. Installing this file could leave them unusable. Nothing was written.",
  "flash.model.wipesSounds":
    "Installing this file erases the chimes and all other sounds on these earbuds, so Studio does not install it. Nothing was written.",
  "flash.maxLayout.checking": "Checking that the update fits this headset. Nothing is written yet…",
  "flash.maxLayout.failed":
    "This headset did not pass the check for {version}. Nothing was written.",
  "flash.maxLayout.wrongRoute":
    "The check this update needs cannot run on this headset. Nothing was written.",

  // The install itself
  "flash.commit.notSent":
    "The connection was lost before the install started. Nothing was installed and your current firmware still runs. Connect again and start the same update again.",
  "flash.commit.unknown":
    "The connection was lost while the install was being started. Studio cannot tell whether it began. Connect again and check the installed version before you do anything else.",
  "flash.commit.oneOnly":
    "The connection was lost after only one earbud was told to install. The two earbuds may now run different versions. Take both out of the case, connect again and run the update again.",
  "flash.commit.oneUnknown":
    "The connection was lost while Studio told the first earbud to install. Studio cannot tell whether it began. The other earbud was not told. The two may now run different versions. Take both out of the case, connect again and run the update again.",
  "flash.commit.notPassedOn":
    "The connected earbud could not reach the other one to start the install. Nothing was installed and your current firmware still runs. Take both earbuds out of the case, connect again and run the update again.",
  "flash.commit.refused.both":
    "The earbuds refused to install the update. Your old firmware is untouched. Connect again and start the same update again.",
  "flash.commit.refused.headset":
    "The headset refused to install the update. Your old firmware is untouched. Connect again and start the same update again.",
  "flash.commit.refusedLater":
    "The earbuds refused to install the update. They waited too long or lost contact with each other. Your old firmware is untouched. Start the same update again.",
  "flash.commit.refusedOne":
    "One of the earbuds refused to install the update. The two may now run different versions. Take both out of the case, connect again and run the update again.",
  "flash.commit.refusedOneBattery":
    "The battery of one earbud is too low, so it refused to install the update. The other one may have installed it. The two may now run different versions. Charge both earbuds, connect again and run the update again.",
  "flash.commit.oneOnly.headset":
    "The connection was lost after only one side of the headset was told to install. The two sides may now run different versions. Connect again and run the update again.",
  "flash.commit.oneUnknown.headset":
    "The connection was lost while Studio told the first side of the headset to install. Studio cannot tell whether it began. The other side was not told. The two may now run different versions. Connect again and run the update again.",
  "flash.commit.notPassedOn.headset":
    "The connected side of the headset could not reach the other one to start the install. Nothing was installed and your current firmware still runs. Connect again and run the update again.",
  "flash.commit.refusedOne.headset":
    "One side of the headset refused to install the update. The two sides may now run different versions. Connect again and run the update again.",
  "flash.commit.refusedOneBattery.headset":
    "The battery of one side of the headset is too low, so it refused to install the update. The other side may have installed it. The two may now run different versions. Charge the headset, connect again and run the update again.",
  "flash.commit.batteryLow.both":
    "The battery is too low, so the earbuds refused to install the update. Your old firmware is untouched. Charge both earbuds and start the same update again.",
  "flash.commit.batteryLow.headset":
    "The battery is too low, so the headset refused to install the update. Your old firmware is untouched. Charge it and start the same update again.",
  "flash.commit.noRestart.both":
    "The earbuds accepted the update but did not restart within 10 minutes. Leave both out of the case and connect again. Check the installed version before you do anything else.",
  "flash.commit.noRestart.headset":
    "The headset accepted the update but did not restart within 10 minutes. Connect again. Check the installed version before you do anything else.",
  "flash.commit.noRestartUnconfirmed.both":
    "Studio told the earbuds to install the update, but they did not confirm it and did not restart within 10 minutes. Leave both out of the case and connect again. Check the installed version before you do anything else.",
  "flash.commit.noRestartUnconfirmed.headset":
    "Studio told the headset to install the update, but it did not confirm it and did not restart within 10 minutes. Connect again. Check the installed version before you do anything else.",
  "flash.commit.stuck":
    "10 minutes passed without a sign that the install started, so Studio cannot tell whether it did. Leave both earbuds out of the case and connect again. Check the installed version before you do anything else.",
  "flash.commit.stuck.headset":
    "10 minutes passed without a sign that the install started, so Studio cannot tell whether it did. Connect again and check the installed version before you do anything else.",

  // HR earbuds: does this file belong on this board?
  "flash.hr.notSupported":
    "Studio does not know yet how this HR board takes updates, so it cannot update it. Nothing was written. Settings still work.",
  "flash.hr.notFirmware":
    "Studio does not recognize this file as firmware for these earbuds. Nothing was written.",
  "flash.hr.notHr":
    "This file is {build}. It is not made for HR earbuds and cannot be installed on them.",
  "flash.hr.tigerBuilder":
    "This is TigerBuilder firmware ({file}). It is not made for HR earbuds and would leave them unusable.",
  "flash.hr.otherChip":
    "This firmware is made for the {fileChip} chip, but your earbuds have the {earbudChip} chip. Choose a version for your model.",
  "flash.hr.otherFamily":
    "This file is {build}, made for the board {fileBoard}. Your earbuds have a different kind of board ({earbudBoard}). It cannot be installed on them.",
  "flash.hr.twoBoards":
    "The two files are for different boards ({first} and {second}). Choose two files for the same board.",
  "flash.hr.otherBoard":
    "This file is for the board {fileBoard}, but your earbuds report {earbudBoard}.",
  "flash.hr.boardNotReported":
    "This file is for the board {fileBoard}. Your earbuds did not report which board they have.",
  "flash.hr.unlisted":
    "Studio does not know this file, so it cannot confirm that it is for your board ({earbudBoard}).",
  "flash.hr.nothingKnown":
    "Your earbuds did not report which board they have, and Studio does not know this file. Nothing shows that the two belong together.",
  "flash.hr.needsConfirmation":
    "Studio cannot confirm that this file is for your earbuds. The wrong one can leave them unusable. Nothing was written. Type the board confirmation first.",

  // Huilian earbuds: one earbud per pass, and no room for a second copy
  "flash.earbud.left": "Left earbud",
  "flash.earbud.right": "Right earbud",
  "flash.earbud.both": "Both earbuds",
  "flash.earbud.connected": "Connected earbud",
  "flash.hl.checking": "Checking the firmware file and the earbuds…",
  "flash.hl.restarting.left":
    "The update is on the left earbud and passed its check. Restarting it…",
  "flash.hl.restarting.right":
    "The update is on the right earbud and passed its check. Restarting it…",
  "flash.hl.restarting.connected":
    "The update is on the connected earbud and passed its check. Restarting it…",
  "flash.hl.restarting.both":
    "The update is on both earbuds and passed its check. Restarting them…",
  "flash.hl.done.left":
    "The update is on the left earbud, and it is restarting. Connect again when it is back, then install the same file on the right earbud.",
  "flash.hl.done.right":
    "The update is on the right earbud, and it is restarting. Connect again when it is back, then install the same file on the left earbud.",
  "flash.hl.done.connected":
    "The update is on the connected earbud, and it is restarting. Connect again when it is back, then install the same file on the other earbud.",
  "flash.hl.done.both":
    "The update is on both earbuds, and they are restarting. Put both in the case and close the lid for 5 seconds. Then take them out and connect again.",
  "flash.hl.doneUnconfirmed.left":
    "The update is on the left earbud and passed its check. The restart was not confirmed. Connect again to check the version, then install the same file on the right earbud.",
  "flash.hl.doneUnconfirmed.right":
    "The update is on the right earbud and passed its check. The restart was not confirmed. Connect again to check the version, then install the same file on the left earbud.",
  "flash.hl.doneUnconfirmed.connected":
    "The update is on the connected earbud and passed its check. The restart was not confirmed. Connect again to check the version, then install the same file on the other earbud.",
  "flash.hl.doneUnconfirmed.both":
    "The update is on both earbuds and passed its check. The restart was not confirmed. Connect again to check the version.",

  // Huilian earbuds: why an update did not start or stopped
  "flash.hl.partway.left":
    "The update stopped partway. The left earbud may not start normally until the update is finished. Keep both earbuds out of the case, connect again and install the same file again.",
  "flash.hl.partway.right":
    "The update stopped partway. The right earbud may not start normally until the update is finished. Keep both earbuds out of the case, connect again and install the same file again.",
  "flash.hl.partway.connected":
    "The update stopped partway. The connected earbud may not start normally until the update is finished. Keep both earbuds out of the case, connect again and install the same file again.",
  "flash.hl.partway.both":
    "The update stopped partway. The earbuds may not start normally until the update is finished. Keep both out of the case, connect again and install the same file again.",
  "flash.hl.checkFailed.left":
    "The copy on the left earbud did not pass its check. It may not start normally until the update is finished. Keep both earbuds out of the case, connect again and install the same file again.",
  "flash.hl.checkFailed.right":
    "The copy on the right earbud did not pass its check. It may not start normally until the update is finished. Keep both earbuds out of the case, connect again and install the same file again.",
  "flash.hl.checkFailed.connected":
    "The copy on the connected earbud did not pass its check. It may not start normally until the update is finished. Keep both earbuds out of the case, connect again and install the same file again.",
  "flash.hl.checkFailed.both":
    "The copy on the earbuds did not pass its check. They may not start normally until the update is finished. Keep both out of the case, connect again and install the same file again.",
  "flash.hl.notRestarted.left":
    "The update is on the left earbud and passed its check, but Studio could not restart it. Put it in the case and close the lid for 5 seconds. Then take it out, connect again and check the version.",
  "flash.hl.notRestarted.right":
    "The update is on the right earbud and passed its check, but Studio could not restart it. Put it in the case and close the lid for 5 seconds. Then take it out, connect again and check the version.",
  "flash.hl.notRestarted.connected":
    "The update is on the connected earbud and passed its check, but Studio could not restart it. Put it in the case and close the lid for 5 seconds. Then take it out, connect again and check the version.",
  "flash.hl.notRestarted.both":
    "The update is on both earbuds and passed its check, but Studio could not restart them. Put both in the case and close the lid for 5 seconds. Then take them out, connect again and check the version.",
  "flash.hl.otherDevice":
    "The earbuds are also connected to another phone or computer, so they do not accept an update. Nothing was written. Disconnect them there and try again.",
  "flash.hl.finishLow":
    "The battery is too low to finish the update: {lowest}%, and it takes at least {needed}%. Nothing was written this time. Earbuds only charge in the case. Once in the case, the one whose update was interrupted may not start again. If you charge them, take both out afterwards, connect again and install the same file again. If that earbud no longer answers, report the problem.",
  "flash.hl.otherLow.left":
    "The left earbud answered, but the interrupted update is on the right one. Nothing was written. Updating the left earbud takes at least {needed}% battery, and the lowest level is {lowest}%. Put the left earbud in the case, leave the right one out and connect again. Once the right one is connected, take the left one out again and try again.",
  "flash.hl.otherLow.right":
    "The right earbud answered, but the interrupted update is on the left one. Nothing was written. Updating the right earbud takes at least {needed}% battery, and the lowest level is {lowest}%. Put the right earbud in the case, leave the left one out and connect again. Once the left one is connected, take the right one out again and try again.",
  "flash.hl.otherLow.connected":
    "An update was interrupted, but the connected earbud does not seem to be the one that waits for it. Nothing was written. Updating the connected earbud takes at least {needed}% battery, and the lowest level is {lowest}%. Put the connected earbud in the case, leave the other one out and connect again. Once the other one is connected, take the first one out again and try again.",
  "flash.hl.missing.left":
    "The left earbud is not connected. Nothing was written. Take both earbuds out of the case and wait until Studio shows both batteries.",
  "flash.hl.missing.right":
    "The right earbud is not connected. Nothing was written. Take both earbuds out of the case and wait until Studio shows both batteries.",
  "flash.hl.missing.both":
    "Neither earbud reports its battery. Nothing was written. Take both earbuds out of the case and wait until Studio shows both batteries.",
  "flash.hl.inCase":
    "An earbud is still charging in the case. Nothing was written. Take both earbuds out and start again.",
  "flash.hl.noUpdates":
    "These earbuds report that they do not take updates over Bluetooth. Nothing was written.",
  "flash.hl.noUpdateReply":
    "The earbuds did not say whether they take updates over Bluetooth, so the update did not start. Nothing was written. Connect again and try again.",
  "flash.hl.notAnUpFile":
    "This is not a firmware file for Huilian earbuds. Choose a file that ends in .up.",

  // Huilian earbuds: does this file belong on these earbuds?
  "flash.hl.layout.ok": "The memory layout of your earbuds matches this file.",
  "flash.hl.layout.other":
    "This file is for earbuds with a different memory layout. Installing it would leave yours unusable. Choose a version for your model.",
  "flash.hl.layoutUnreadable":
    "Studio could not read the memory layout of your earbuds, so it cannot check that this file fits. Nothing was written. Keep both earbuds out of the case, connect again and try again. If it keeps happening, report the problem.",
  "flash.hl.model.ok": "This file is for your model ({model}).",
  "flash.hl.chip.ok": "This file is for the chip in your earbuds ({chip}).",
  "flash.hl.chip.notReported":
    "This file is for the {chip} chip. Your earbuds did not report which chip they have.",
  "flash.hl.chip.other":
    "This file is for the {chip} chip. Your earbuds only report the product code {earbudChip}.",
  "flash.hl.file.ok": "The file is complete and undamaged.",
  "flash.hl.version.ok": "The firmware on your earbuds ({version}) can take this update.",
  "flash.hl.version.tooOld":
    "The firmware on your earbuds ({version}) is too old for this update. Nothing was written.",
  "flash.hl.version.unknown":
    "Studio cannot tell whether the firmware on your earbuds can take this update. Nothing was written.",

  // Huilian earbuds: the EQ calibration the factory stored on them
  "flash.hl.eq.saving": "Reading the factory tuning of your earbuds, so the update can keep it…",
  "flash.hl.eq.interrupted":
    "The factory tuning cannot be kept, because the earbuds are still waiting for an interrupted update. The tuning in the file will be used.",
  "flash.hl.eq.notOnEarbuds":
    "Studio found no factory tuning on the earbuds, so there is none to keep. The tuning in the file will be used.",
  "flash.hl.eq.notInFile":
    "This file has no place for a factory tuning, so the one on your earbuds cannot be kept.",
  "flash.hl.eq.noFit":
    "The factory tuning of your earbuds does not fit into this file. Nothing was written. Install without keeping it, or choose another version.",
  "flash.hl.eq.unreadable":
    "The factory tuning on the earbuds could not be read without errors. Nothing was written. Try again, or install without keeping it.",

  // Reading firmware from the earbuds. This never writes.
  "flash.read.layout": "Reading the memory layout of the earbuds…",
  "flash.read.layoutDone": "The memory layout was read.",
  "flash.read.sounds": "Reading the voice prompts and the factory tuning…",
  "flash.read.everything": "Reading the whole firmware…",
  "flash.read.cancelled": "Reading was cancelled. Nothing on the earbuds was changed.",
  "flash.read.linkDropped":
    "The Bluetooth connection was lost while Studio was reading. Nothing on the earbuds was changed. Connect again and try again.",
  "flash.read.noAnswer":
    "The earbuds stopped answering while Studio was reading. Nothing on them was changed. Connect again and try again.",
  "flash.read.badReply":
    "The earbuds sent an answer Studio does not understand, so it stopped reading. Nothing on them was changed. Connect again and try again.",
  "flash.read.noSounds":
    "The earbuds do not list a separate area for voice prompts and factory tuning. Read the whole firmware instead.",
  "flash.read.refused": "The earbuds refused to read this part. Nothing on them was changed.",
  "flash.read.end": "These earbuds only have {size} of memory, so there is nothing more to read.",
  "flash.read.part.chimes": "Chimes and voice prompts",
  "flash.read.part.chimesDesc":
    "{address} · {size}, about {time} seconds. Every sound the earbuds play themselves.",
  "flash.read.part.settings": "Settings and ANC",
  "flash.read.part.settingsDesc":
    "{address} · {size}, about {time} seconds. The serial numbers, ANC, EQ and other settings.",
  "flash.read.part.boot": "Bootloader and partition table",
  "flash.read.part.bootDesc":
    "{address} · {size}, about {time} seconds. The memory layout and the part that starts the earbuds.",
  "flash.read.part.full": "The whole {size} memory",
  "flash.read.part.fullDesc":
    "{address} · {size}, about {time} min. A complete copy of the firmware.",
  "flash.read.range.start": "The start address must be a hex number, for example 0x1A6000.",
  "flash.read.range.length": "The length must be a hex number above zero, for example 0x5A000.",
  "flash.read.range.startStep": "The start address must be on a 256-byte step, so it has to end in 00.",
  "flash.read.range.lengthStep": "The length must be in 256-byte steps, so it has to end in 00.",
  "flash.read.range.tooLong": "The range must end within the first {size}.",

  // Bluetrum earbuds
  "flash.bt.checkingLink": "Checking that both earbuds are connected…",
  "flash.bt.writing": "Writing the update to both earbuds ({percent}%)…",
  "flash.bt.done": "Both earbuds checked the update and are restarting.",
  "flash.bt.notAFotFile":
    "This is not a firmware file for Bluetrum earbuds. Choose a file that ends in .fot.",
  "flash.bt.sameVersion":
    "This version is already on your earbuds, so there is nothing to install.",
  "flash.bt.wrongFile":
    "The earbuds refused this file, because it is not made for them. Choose a file for your model.",
  "flash.bt.badFile":
    "The earbuds refused this file, because they cannot use its contents. Choose another file.",
  "flash.bt.damaged":
    "A part of the update arrived damaged, so the earbuds stopped. Take both out of the case, connect again and install the same file again.",
  "flash.bt.partnerLost":
    "The earbuds lost contact with each other, so the update stopped. Take both out of the case, connect again and install the same file again.",
  "flash.bt.paused": "The earbuds paused the update. Connect again and start the update again.",
  "flash.bt.stopped":
    "The earbuds stopped the update. Take both out of the case, connect again and install the same file again.",
  "flash.bt.cancelled":
    "The update was stopped partway. To finish it, take both earbuds out of the case, connect again and install the same file again.",
  "flash.bt.linkDropped":
    "The Bluetooth connection was lost partway through the update. Take both earbuds out of the case, connect again and install the same file again.",
  "flash.bt.noAnswer":
    "The earbuds stopped answering partway through the update. Take both out of the case, connect again and install the same file again.",
  "flash.bt.unsure":
    "Everything was sent, but the earbuds did not confirm the update. Connect again. Check the installed version before you do anything else.",

  // Which build is installed?
  "flash.installed.latest": "The recommended version is installed: {version}.",
  "flash.installed.older":
    "A community version is installed: {version}. The recommended version is {latest}.",
  "flash.installed.community": "A community version is installed: {version}.",
  "flash.installed.stock": "The maker’s version is installed: {version}.",
  "flash.installed.stockUpdate":
    "The maker’s version is installed: {version}. The recommended community version is {latest}.",
  "flash.installed.tester": "A test build is installed: {version}.",
  "flash.installed.testerBack":
    "A test build is installed: {version}. To go back, install {latest}.",
  "flash.installed.testerNewer":
    "A test build is installed: {version}. {newer} has taken its place.",
  "flash.installed.testerNewerBack":
    "A test build is installed: {version}. {newer} has taken its place. To go back, install {latest}.",
  "flash.installed.otherChimes":
    "The firmware is {version}, but it has other chimes than the ones it came with. Someone may have changed them.",
  "flash.installed.unknownBuild":
    "The firmware on the earbuds is not one of the {model} versions Studio knows.",
  "flash.installed.notListed":
    "Studio has no list of versions for this model, so it cannot tell which one is installed.",
  "flash.installed.noAnswer":
    "The earbuds did not answer this check, so Studio cannot tell which version is installed. Not every version supports it.",
  "flash.installed.bothMatch": "Both earbuds have the same firmware.",
  "flash.installed.differ":
    "The other earbud has different firmware. Install the update again, so both have the same.",
  "flash.installed.oneChecked": "Only the connected earbud was checked.",

  // Official updates over the internet
  "flash.online.unreachable":
    "Studio could not reach the update server. Check your internet connection and try again.",
  "flash.online.interrupted":
    "The download was interrupted. Check your internet connection and try again.",
  "flash.online.busy": "The update server got too many requests. Wait a minute, then try again.",
  "flash.online.checkFailed":
    "The update server has no answer for these earbuds right now. Try again later, or choose a version from the list in “Firmware”.",
  "flash.online.downloadFailed": "The firmware could not be downloaded. Try again later.",

  // Settings backups: reading a file
  "flash.backup.otherFile":
    "This is not a settings backup from Studio. Choose a file whose name starts with “airreps-settings”.",
  "flash.backup.incomplete":
    "This backup file is damaged or incomplete. Download or export it again, then load the new file.",
  "flash.backup.otherFamily":
    "This backup is from another kind of earbuds, so it does not fit these.",
  "flash.backup.damaged":
    "This backup file is damaged, so Studio did not use any of it. Choose another file or save a new backup.",
  "flash.backup.notRead":
    "The earbuds did not answer, so Studio could not read their settings. Keep both earbuds out of the case and try again.",

  "flash.soundsNotSaved":
    "Studio could not save all of your own sounds before the update, because the earbuds did not answer in time. Save the missing ones again in “Sound”.",

  // A saved name or serial number that may belong to other earbuds of the same model
  "flash.whose.name": "Are these the earbuds that were called “{name}”?",
  "flash.whose.serial": "Are these the earbuds with the serial number {serial}?",
  "flash.whose.why":
    "Studio saved this before the last update. It cannot tell by itself whether these are the same earbuds.",
  "flash.whose.yes": "Yes, the same earbuds",
  "flash.whose.no": "No, other earbuds",

  // Restoring settings: what each item is called
  "flash.setting.popupEnabled": "iPhone popup",
  "flash.setting.caseChime": "Case sounds",
  "flash.setting.inEarDetection": "Pause when removed",
  "flash.setting.heySiri": "Hey Siri",
  "flash.setting.gameMode": "Game mode",
  "flash.setting.windNoiseReduction": "Wind noise reduction",
  "flash.setting.windSensitivity": "Strength of wind noise reduction",
  "flash.setting.conversationAwareness": "Conversation Awareness",
  "flash.setting.touchWhileWorn": "Presses only while worn",
  "flash.setting.inEarSensitivityL": "How easily wearing is detected, left",
  "flash.setting.inEarSensitivityR": "How easily wearing is detected, right",
  "flash.setting.leftRightAdapt": "Either earbud can lead",
  "flash.setting.adaptiveAnc": "Adaptive ANC",
  "flash.setting.vividTransparency": "Vivid Transparency",
  "flash.setting.headTracking": "Spatial audio",
  "flash.setting.headGestures": "Answer calls with your head",
  "flash.setting.headGestureAcceptShake": "Answer with a nod or a shake",
  "flash.setting.pressSensitivityL": "How hard to press, left",
  "flash.setting.pressSensitivityR": "How hard to press, right",
  "flash.setting.pressSpeed": "Speed of repeated presses and how long to hold",
  "flash.setting.endCall": "End a call",
  "flash.setting.doubleTapL": "Press twice, left",
  "flash.setting.doubleTapR": "Press twice, right",
  "flash.setting.pressL": "Press and hold, left",
  "flash.setting.pressR": "Press and hold, right",
  "flash.setting.tripleTapL": "Press 3 times, left",
  "flash.setting.tripleTapR": "Press 3 times, right",
  "flash.setting.fiveTapL": "Press 5 times, left",
  "flash.setting.fiveTapR": "Press 5 times, right",
  "flash.setting.ancFilter": "Noise cancelling type",
  "flash.setting.ancMode": "Noise mode",
  "flash.setting.empEnabled": "Two devices at once",
  "flash.setting.empMode": "Switching between devices",
  "flash.setting.activeSound": "The sound that was on",
  "flash.setting.slot": "Saved sound in slot {slot}",
  "flash.setting.sounds": "Your saved sounds",
  "flash.setting.latency": "Sound delay",
  "flash.setting.chimeVolume": "Chime volume",
  "flash.setting.ancGain": "Fine level of ANC and transparency",
  "flash.setting.expert": "Expert sound settings",
  "flash.setting.bluetoothName": "Bluetooth name",

  // Restoring settings: why something is not back
  "flash.restore.line": "{item}: {reason}",
  "flash.restore.notOffered": "The firmware on the earbuds does not have this setting.",
  "flash.restore.notKept":
    "The earbuds did not keep the saved value, or did not confirm it. Restore it again, or set it yourself.",
  "flash.restore.unconfirmed":
    "The earbuds did not confirm it. Keep both earbuds out of the case and restore again.",
  "flash.restore.oneEarbud":
    "Saved on the connected earbud only. Take both earbuds out of the case and restore again.",
  "flash.restore.otherChip":
    "The backup is from earbuds with another chip, so this part does not fit here.",
  "flash.restore.slotUsed": "Another sound is saved there now, so Studio did not replace it.",
  "flash.restore.earlierSlot": "Studio stopped at the sound before this one. Restore again.",
  "flash.restore.soundGone": "It could not be put back, so the sound that is on now stays on.",
  "flash.restore.notInBackup":
    "This backup does not have all of them, because the earbuds did not answer when it was made. Save the missing ones again in “Sound”.",
  "flash.restore.disconnected":
    "The earbuds disconnected before everything was restored. Connect them and restore again.",
  "postFlashRestore.savedList": "Studio saved this before an earlier update, and your earbuds report something else now: {items}.",
} as const;
